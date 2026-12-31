// Historial de unidades armadas: resumen, lista y detalle paso por paso.
//
//   const history = createHistory(document.getElementById('history'));
//   history.refresh();        // al mostrar la pantalla o al llegar una unidad nueva
//   history.detail(record);   // abre el detalle aunque la pantalla esté oculta
//
// Los resultados se separan por origen (cámara, manual, simulación o desconocido) y por entorno
// (producción, ensayo o legado) ANTES de resumir: un ensayo no cuenta como producción y los
// registros anteriores, que no guardaron esos datos, nunca se mezclan con los nuevos.

import { listRuns, listAudit } from '../almacen/almacen.js';
import { verifyChain, auditCsv } from '../dominio/auditoria.js';
import {
  summarize, reportCsv, summaryCsv, evidenceCsv, groupOf, originOf, environmentOf, scopeRuns, groupOptions,
  stepFacts, readingsOf, evidenceLabel, unitOf, simulatedText, PAR_LABELS, RESULTS,
} from '../dominio/reporte.js';

// ---------- Lógica (sin DOM; se prueba en pruebas/historial.mjs) ----------

export const ORIGINS = [
  { id: 'camara', label: 'Cámara', note: 'Unidades armadas en la estación con la cámara.' },
  { id: 'manual', label: 'Manual', note: 'Unidades guiadas sin cámara: la persona declaró cada paso.' },
  { id: 'simulado', label: 'Simulación', note: 'Unidades de prueba hechas sin cámara. No son producción real.' },
  { id: 'desconocido', label: 'Origen desconocido', note: 'Registros anteriores que no guardaron si fueron con cámara o simulados. Se muestran aparte para no mezclarlos.' },
];
const ORIGIN_BY_ID = Object.fromEntries(ORIGINS.map((o) => [o.id, o]));

export const ENVIRONMENTS = [
  { id: 'produccion', label: 'Producción', note: '' },
  { id: 'ensayo', label: 'Ensayo', note: 'Ensayo: no cuenta como producción.' },
  { id: 'legado', label: 'Legado', note: 'Legado: no se guardó si era producción o ensayo.' },
];
const ENV_BY_ID = Object.fromEntries(ENVIRONMENTS.map((o) => [o.id, o]));

export { originOf, environmentOf };
// Igual que la agrupación de summarize(): secuencia, versión y variante.
export const groupKey = groupOf;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export function countText(records) {
  const done = records.filter((r) => r.estado === 'terminada').length;
  return `${plural(records.length, 'unidad registrada', 'unidades registradas')}, ${plural(done, 'terminada', 'terminadas')}`;
}

// Un registro guardado por una versión anterior o a medias no debe tumbar la pantalla.
export function normalize(record) {
  if (!record || typeof record !== 'object' || !Array.isArray(record.pasos)) return null;
  return {
    ...record,
    pasos: record.pasos.map((p) => ({
      ...p,
      texto: p?.texto ?? '',
      ms: Number.isFinite(p?.ms) ? p.ms : null,
      resultado: p?.resultado ?? null,
      errores: Array.isArray(p?.errores) ? p.errores : [],
    })),
  };
}

export function tally(record) {
  let errores = 0;
  let forzados = 0;
  for (const p of record.pasos) {
    errores += p.errores.length;
    if (p.resultado === 'forzado') forzados += 1;
  }
  return { errores, forzados };
}

export const unitSeconds = (r) => (r.estado === 'terminada' && r.inicio && r.fin ? (r.fin - r.inicio) / 1000 : null);

// Cómo terminó una unidad, en palabras: { text, tone: 'ok' | 'warn' | 'bad' | 'muted' }.
export function outcome(record) {
  if (record.estado === 'abandonada') return { text: 'Abandonada', tone: 'muted' };
  if (record.estado !== 'terminada') return { text: 'Sin terminar', tone: 'muted' };
  const { errores, forzados } = tally(record);
  if (!errores && !forzados) return { text: 'Sin errores', tone: 'ok' };
  const parts = [];
  if (forzados) parts.push(plural(forzados, 'forzado', 'forzados'));
  if (errores) parts.push(plural(errores, 'error', 'errores'));
  return { text: parts.join(' · '), tone: forzados ? 'bad' : 'warn' };
}

// Todo lo que muestra la pantalla para la selección dada ({ origin, entorno, group } o, en vez de
// group, { secuencia, version, variante }); si ya no existe, se elige lo más reciente.
export function buildView(rawRecords, selection = {}) {
  const records = rawRecords.map(normalize).filter(Boolean);
  const scope = scopeRuns(records, selection);
  const counts = { camara: 0, simulado: 0, desconocido: 0, ...scope.counts };
  const envCounts = { produccion: 0, ensayo: 0, legado: 0, ...scope.envCounts };
  const origin = scope.origin ?? (ORIGIN_BY_ID[selection.origin] ? selection.origin : 'camara');
  const entorno = scope.entorno ?? (ENV_BY_ID[selection.entorno] ? selection.entorno : 'produccion');
  const { scoped, groups } = scope;
  const query = String(selection.query ?? '').trim();
  const matches = (r) => !query || [r.serie, r.orden, r.operador, r.id].some((v) => String(v ?? '').toLowerCase().includes(query.toLowerCase()));
  let { group } = scope;
  // Buscando una serie que está en otro producto, se pasa a ese producto. Nunca a otro origen o
  // entorno: de eso solo se avisa (elsewhere).
  if (query && !scoped.some((r) => groupKey(r) === group && matches(r))) {
    const hit = scoped.find(matches);
    if (hit) group = groupKey(hit);
  }
  const elsewhere = query ? records.filter((r) => matches(r) && (originOf(r) !== origin || environmentOf(r) !== entorno)).length : 0;
  const inGroup = scoped.filter((r) => groupKey(r) === group);
  const units = inGroup.filter(matches);
  const summary = units.length ? summarize(units)[0] : null;
  const totals = units.reduce((t, r) => {
    const x = tally(r);
    return { errores: t.errores + x.errores, forzados: t.forzados + x.forzados };
  }, { errores: 0, forzados: 0 });
  // Tiempo de las últimas 30 unidades terminadas del producto, de la más vieja a la más nueva.
  const trend = inGroup.filter((r) => r.estado === 'terminada' && r.inicio && r.fin).slice(0, 30).reverse().map((r) => (r.fin - r.inicio) / 1000);
  return { total: records.length, counts, envCounts, origin, entorno, groups, options: groupOptions(groups, group), group, elsewhere, units, summary, totals, trend, query };
}

export function formatSeconds(s) {
  if (s === null || s === undefined || !Number.isFinite(s)) return '—';
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
  const total = Math.round(s);
  return `${Math.floor(total / 60)} min ${String(total % 60).padStart(2, '0')} s`;
}

const dateFormat = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const formatDate = (ms) => (ms ? dateFormat.format(new Date(ms)) : 'Sin fecha');

const timeFormat = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const formatReadingTime = (ms) => (Number.isFinite(ms) ? timeFormat.format(new Date(ms)) : 'Sin hora');

const slug = (text) => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export function fileNames(view) {
  const g = view.groups.find((x) => x.key === view.group);
  // Sin entorno en el nombre = legado, como siempre se llamaron. El CSV lo dice en su columna.
  const env = view.entorno === 'legado' ? null : view.entorno;
  const tag = [view.origin, env, g && slug(g.producto), g && `v${slug(g.version)}`, g?.variante && slug(g.variante)].filter(Boolean).join('-');
  return { report: `reporte-ensambles-${tag}.csv`, summary: `resumen-ensambles-${tag}.csv` };
}

// Una lectura en palabras: qué se midió, con su unidad, y si fue real o simulada.
export function readingText({ evidencia: e, estado, mensaje }) {
  const value = e.valor === null || e.valor === undefined || e.valor === '' ? 'sin valor' : [e.valor, unitOf(e)].filter(Boolean).join(' ');
  const sim = simulatedText(e);
  return {
    title: `${evidenceLabel(e)}: ${value}`,
    kind: sim === 'sí' ? 'Simulada' : sim === 'no' ? 'Lectura de dispositivo' : 'Sin registrar si fue simulada',
    simulated: sim !== 'no',
    state: estado === 'vigente' ? 'Cumple' : estado === 'no cumple' ? 'No cumple' : 'Anulada',
    facts: [e.dispositivo && `Dispositivo ${e.dispositivo}`, `Zona ${e.zona || 'sin registrar'}`, Number.isFinite(e.confianza) && `Confianza ${e.confianza}`, formatReadingTime(e.hora)].filter(Boolean).join(' · '),
    message: estado === 'no cumple' ? mensaje : '',
  };
}

// ---------- Interfaz ----------

const SVG = 'http://www.w3.org/2000/svg';
const ICONS = {
  camara: '<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7H8l1.5-2h5L16 7h2.5A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.25"/>',
  manual: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5.5 19.5a6.5 6.5 0 0 1 13 0"/>',
  simulado: '<rect x="3.5" y="4.5" width="17" height="12" rx="1.5"/><path d="M9 20h6M12 16.5V20"/>',
  desconocido: '<circle cx="12" cy="12" r="8.5"/><path d="M9.75 9.5a2.25 2.25 0 1 1 3.2 2.04c-.6.28-.95.86-.95 1.52v.44"/><path d="M12 16.6v.1"/>',
  check: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.2 2.3 2.3 4.7-4.9"/>',
  persona: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5.5 19.5a6.5 6.5 0 0 1 13 0"/>',
  gesto: '<path d="M19 12a7 7 0 1 1-2.05-4.95"/><path d="M19.5 4.5v3.5H16"/>',
  alerta: '<path d="M10.3 4.6 3.4 17a2 2 0 0 0 1.75 3h13.7a2 2 0 0 0 1.75-3L13.7 4.6a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4M12 16.6v.1"/>',
  reloj: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  descarga: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>',
  cerrar: '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>',
  pendiente: '<circle cx="12" cy="12" r="8.5" stroke-dasharray="2.5 3"/>',
  lista: '<path d="M9 6.5h10M9 12h10M9 17.5h10M5 6.5h.01M5 12h.01M5 17.5h.01"/>',
  recargar: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v3.5H16"/>',
  flecha: '<path d="m9.5 6 6 6-6 6"/>',
};
function icon(name, size = 20) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.classList.add('hx-icon');
  svg.innerHTML = ICONS[name]; // constantes de este archivo, nunca datos
  return svg;
}

function el(tag, props = {}, ...children) {
  const { className, text, attrs, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  for (const [k, v] of Object.entries(attrs ?? {})) node.setAttribute(k, v);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([`﻿${text}`], { type: 'text/csv;charset=utf-8' })); // BOM: acentos bien en Excel
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const RESULT_ICON = { camara: 'camara', persona: 'persona', gesto: 'gesto', forzado: 'alerta' };
const helpLabel = (ayuda) => (ayuda === 'experto' ? 'Ayuda experta' : ayuda === 'principiante' ? 'Ayuda principiante' : null);
const stateLabel = (estado) => (estado === 'terminada' ? 'Terminada' : estado === 'abandonada' ? 'Abandonada' : 'Sin terminar');

export function createHistory(root) {
  let selection = { origin: null, entorno: null, group: null, query: '' };
  let view = null;
  let token = 0;
  let dialog = null;

  // Esqueleto: se arma una vez y se rellena en cada refresh.
  const count = el('p', { className: 'hx-count', attrs: { role: 'status' } });
  const originBar = el('div', { className: 'hx-segmented', attrs: { role: 'radiogroup', 'aria-label': 'Origen de las unidades' } });
  const originNote = el('p', { className: 'hx-note' });
  const envBar = el('div', { className: 'hx-segmented hx-env', attrs: { role: 'radiogroup', 'aria-label': 'Entorno de las unidades' } });
  const picker = (id, text) => {
    const select = el('select', { className: 'hx-select', id });
    return [select, el('label', { className: 'hx-field', htmlFor: id }, el('span', { text }), select)];
  };
  const [sequenceSelect, sequenceLabel] = picker('history-group', 'Secuencia');
  const [versionSelect, versionLabel] = picker('history-version', 'Versión');
  const [variantSelect, variantLabel] = picker('history-variant', 'Variante');
  const search = el('input', { className: 'hx-select', id: 'history-search', type: 'search', placeholder: 'Serie, orden u operador', autocomplete: 'off', maxLength: 60 });
  const searchLabel = el('label', { className: 'hx-field', htmlFor: 'history-search' }, el('span', { text: 'Buscar' }), search);
  const auditBtn = el('button', { className: 'hx-button', id: 'audit', type: 'button' }, icon('descarga'), el('span', { text: 'Bitácora' }));
  const auditNote = el('p', { className: 'hx-export-note', id: 'audit-note', role: 'status' });
  const trend = el('div', { className: 'hx-trend' });
  const reportBtn = el('button', { className: 'hx-button', id: 'report', type: 'button' }, icon('descarga'), el('span', { text: 'Reporte por paso' }));
  const summaryBtn = el('button', { className: 'hx-button', id: 'summary-csv', type: 'button' }, icon('descarga'), el('span', { text: 'Resumen' }));
  const evidenceBtn = el('button', { className: 'hx-button', id: 'evidence-csv', type: 'button' }, icon('descarga'), el('span', { text: 'Evidencias' }));
  const exportNote = el('p', { className: 'hx-export-note', id: 'history-export-note' });
  reportBtn.setAttribute('aria-describedby', exportNote.id);
  summaryBtn.setAttribute('aria-describedby', exportNote.id);
  evidenceBtn.setAttribute('aria-describedby', exportNote.id);

  const kpis = el('div', { className: 'hx-kpis' });
  const unitsList = el('ul', { className: 'hx-units', attrs: { 'aria-label': 'Unidades' } });
  const stepsList = el('ol', { className: 'hx-steps' });
  const unitsPanel = el('section', { className: 'hx-panel', attrs: { 'aria-labelledby': 'history-units-title' } },
    el('header', { className: 'hx-panel-head' }, el('h3', { id: 'history-units-title', text: 'Unidades' }), el('p', { className: 'hx-panel-hint', text: 'Más recientes primero. Abre una para ver cada paso.' })),
    el('div', { className: 'hx-units-head', attrs: { 'aria-hidden': 'true' } }, el('span', { text: 'Fecha' }), el('span', { text: 'Producto' }), el('span', { text: 'Tiempo' }), el('span', { text: 'Resultado' })),
    el('div', { className: 'hx-scroll' }, unitsList),
  );
  const stepsPanel = el('section', { className: 'hx-panel', attrs: { 'aria-labelledby': 'history-steps-title' } },
    el('header', { className: 'hx-panel-head' }, el('h3', { id: 'history-steps-title', text: 'Por paso' }), el('p', { className: 'hx-panel-hint', text: 'Tiempo típico, errores y pasos forzados.' })),
    el('div', { className: 'hx-scroll' }, stepsList),
  );
  const body = el('div', { className: 'hx-body' }, unitsPanel, stepsPanel);
  const message = el('div', { className: 'hx-message', hidden: true });

  root.classList.add('hx');
  root.replaceChildren(
    el('div', { className: 'hx-top' },
      el('div', { className: 'hx-title' }, el('h2', { text: 'Historial' }), count, originNote),
      el('div', { className: 'hx-export' },
        el('div', { className: 'hx-export-buttons' }, reportBtn, evidenceBtn, summaryBtn, auditBtn),
        exportNote,
        auditNote,
      ),
    ),
    el('div', { className: 'hx-filters' },
      el('div', { className: 'hx-scope' }, originBar, envBar),
      el('div', { className: 'hx-fields' }, sequenceLabel, versionLabel, variantLabel, searchLabel)),
    kpis,
    trend,
    body,
    message,
  );

  for (const o of ORIGINS) {
    const b = el('button', { className: 'hx-seg', type: 'button', attrs: { role: 'radio', 'data-origin': o.id } }, icon(o.id, 18), el('span', { text: o.label }), el('span', { className: 'hx-seg-count' }));
    b.addEventListener('click', () => pick({ origin: o.id, entorno: view?.entorno, query: selection.query }));
    originBar.append(b);
  }
  for (const o of ENVIRONMENTS) {
    const b = el('button', { className: 'hx-seg', type: 'button', attrs: { role: 'radio', 'data-env': o.id } }, el('span', { text: o.label }), el('span', { className: 'hx-seg-count' }));
    b.addEventListener('click', () => pick({ origin: view?.origin, entorno: o.id, query: selection.query }));
    envBar.append(b);
  }
  // Flechas para moverse entre opciones, como en un grupo de radios.
  for (const bar of [originBar, envBar]) {
    bar.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      const buttons = [...bar.querySelectorAll('.hx-seg:not(:disabled)')];
      const i = buttons.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      const next = buttons[(i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length];
      next.focus();
      next.click();
    });
  }
  const pickGroup = (next) => pick({ origin: view?.origin, entorno: view?.entorno, query: selection.query, ...next });
  sequenceSelect.addEventListener('change', () => pickGroup({ secuencia: sequenceSelect.value }));
  versionSelect.addEventListener('change', () => pickGroup({ secuencia: sequenceSelect.value, version: versionSelect.value, variante: variantSelect.value }));
  variantSelect.addEventListener('change', () => pickGroup({ secuencia: sequenceSelect.value, version: versionSelect.value, variante: variantSelect.value }));
  search.addEventListener('input', () => pick({ origin: view?.origin, entorno: view?.entorno, group: view?.group, query: search.value }));
  auditBtn.addEventListener('click', async () => {
    try {
      const entries = await listAudit();
      const check = await verifyChain(entries);
      auditNote.textContent = !entries.length ? 'La bitácora está vacía.' : check.ok
        ? `Bitácora íntegra: ${plural(check.entradas, 'entrada', 'entradas')}.`
        : `La bitácora no cuadra en la entrada ${check.n}: ${check.motivo}.`;
      auditNote.classList.toggle('is-warn', !check.ok);
      if (entries.length) download('bitacora-cambios.csv', auditCsv(entries));
    } catch (error) {
      console.error(error);
      auditNote.textContent = 'No se pudo leer la bitácora.';
    }
  });
  reportBtn.addEventListener('click', () => view?.units.length && download(fileNames(view).report, reportCsv(view.units)));
  summaryBtn.addEventListener('click', () => view?.units.length && download(fileNames(view).summary, summaryCsv(view.units)));

  evidenceBtn.addEventListener('click', () => view?.units.length && download(fileNames(view).report.replace(/^reporte-ensambles/, 'evidencias'), evidenceCsv(view.units)));

  let records = [];
  function pick(next) {
    selection = next;
    render();
  }

  async function refresh() {
    const mine = ++token;
    root.setAttribute('aria-busy', 'true');
    try {
      const list = await listRuns();
      if (mine !== token) return;
      records = list;
      render();
    } catch (error) {
      if (mine !== token) return;
      console.error(error);
      showError();
    } finally {
      if (mine === token) root.removeAttribute('aria-busy');
    }
  }

  function showError() {
    view = null;
    count.textContent = 'No se pudo leer el historial';
    root.classList.add('is-empty');
    reportBtn.disabled = summaryBtn.disabled = evidenceBtn.disabled = true;
    exportNote.textContent = 'No hay nada que descargar.';
    const retry = el('button', { className: 'hx-button', type: 'button' }, icon('recargar'), el('span', { text: 'Intentar de nuevo' }));
    retry.addEventListener('click', refresh);
    message.replaceChildren(
      icon('alerta', 28),
      el('h3', { text: 'No pude leer el historial de este navegador' }),
      el('p', { text: 'Los registros siguen guardados donde estaban. Si el problema sigue, cierra otras pestañas de Altiven Industrial y vuelve a intentar.' }),
      retry,
    );
    message.hidden = false;
  }

  function render() {
    view = buildView(records, selection);
    selection = { origin: view.origin, entorno: view.entorno, group: view.group, query: selection.query ?? '' };
    const empty = view.total === 0;
    root.classList.toggle('is-empty', empty);
    message.hidden = !empty;
    if (empty) {
      message.replaceChildren(
        icon('lista', 28),
        el('h3', { text: 'Aún no hay unidades registradas' }),
        el('p', { text: 'Cuando se arme una unidad en la mesa aparecerá aquí, con su tiempo y el resultado de cada paso.' }),
      );
    }

    count.textContent = view.units.length ? countText(view.units) : empty ? '0 unidades registradas' : 'Sin unidades con este filtro';

    const paint = (bar, key, active, counts) => {
      for (const b of bar.children) {
        const id = b.dataset[key];
        const n = counts[id] ?? 0;
        b.setAttribute('aria-checked', String(id === active));
        b.tabIndex = id === active ? 0 : -1;
        b.disabled = !n && id !== active;
        b.querySelector('.hx-seg-count').textContent = n;
      }
    };
    paint(originBar, 'origin', view.origin, view.counts);
    paint(envBar, 'env', view.entorno, view.envCounts);
    originNote.textContent = [ORIGIN_BY_ID[view.origin].note, ENV_BY_ID[view.entorno].note].filter(Boolean).join(' ');
    originNote.classList.toggle('is-warn', view.entorno !== 'produccion' || view.origin === 'simulado' || view.origin === 'desconocido');

    const { current: g, secuencias, versiones, variantes } = view.options;
    const fill = (select, options, value) => {
      select.replaceChildren(...(options.length ? options.map((o) => new Option(`${o.label} · ${plural(o.unidades, 'unidad', 'unidades')}`, o.value, false, o.value === value)) : [new Option('Sin datos', '')]));
      select.disabled = options.length < 2;
    };
    // Dos secuencias pueden llamarse igual: entonces se distinguen por su identificador.
    const repeated = (label) => secuencias.filter((o) => o.label === label).length > 1;
    fill(sequenceSelect, secuencias.map((o) => (repeated(o.label) ? { ...o, label: `${o.label} (${o.value})` } : o)), String(g?.secuenciaId ?? ''));
    fill(versionSelect, versiones, String(g?.version ?? ''));
    fill(variantSelect, variantes, g?.variante ?? '');

    reportBtn.disabled = summaryBtn.disabled = !view.units.length;
    evidenceBtn.disabled = !view.units.some((r) => r.pasos.some((p, i) => readingsOf(r, i).length));
    exportNote.textContent = view.units.length
      ? `Descarga solo lo filtrado: ${plural(view.units.length, 'unidad', 'unidades')} de ${ORIGIN_BY_ID[view.origin].label.toLowerCase()}, ${ENV_BY_ID[view.entorno].label.toLowerCase()}, ${g.producto} v${g.version}${g.variante ? `, ${g.variante}` : ''}.`
      : 'No hay unidades que descargar con este filtro.';

    renderKpis();
    renderTrend();
    renderUnits();
    renderSteps();
  }

  function kpi(label, value, hint, tone = '') {
    return el('div', { className: `hx-kpi ${tone}` }, el('p', { className: 'hx-kpi-label', text: label }), el('p', { className: 'hx-kpi-value', text: value }), el('p', { className: 'hx-kpi-hint', text: hint }));
  }

  // Tiempo por unidad de las últimas terminadas: una línea para ver si el ciclo mejora.
  function renderTrend() {
    const t = view.trend;
    trend.hidden = t.length < 3;
    if (trend.hidden) return trend.replaceChildren();
    const W = 300, H = 48, max = Math.max(...t), min = Math.min(...t), span = max - min || 1;
    const pts = t.map((v, i) => `${((i / (t.length - 1)) * W).toFixed(1)},${(H - 4 - ((v - min) / span) * (H - 8)).toFixed(1)}`).join(' ');
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Tiempo por unidad en las últimas ${t.length}: de ${formatSeconds(t[0])} a ${formatSeconds(t.at(-1))}`);
    const line = document.createElementNS(SVG, 'polyline');
    line.setAttribute('points', pts);
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', 'currentColor');
    line.setAttribute('stroke-width', '2');
    svg.append(line);
    trend.replaceChildren(el('p', { className: 'hx-kpi-label', text: `Tiempo por unidad · últimas ${t.length}` }), svg,
      el('p', { className: 'hx-kpi-hint', text: `Mejor ${formatSeconds(min)} · peor ${formatSeconds(max)}` }));
  }

  function renderKpis() {
    const s = view.summary;
    const { errores, forzados } = view.totals;
    kpis.replaceChildren(
      kpi('Terminadas', s ? String(s.terminadas) : '0', s ? `de ${plural(s.unidades, 'unidad', 'unidades')}${s.abandonadas ? `, ${plural(s.abandonadas, 'abandonada', 'abandonadas')}` : ''}` : 'Sin unidades'),
      kpi('Tiempo típico', formatSeconds(s?.segundosPorUnidad ?? null), 'Mediana por unidad terminada'),
      kpi('Sin errores', s?.sinErroresPct === null || !s ? '—' : `${s.sinErroresPct} %`, 'Terminadas sin errores ni pasos forzados'),
      kpi('Errores y forzados', `${errores} · ${forzados}`, `${plural(errores, 'error', 'errores')}, ${plural(forzados, 'paso forzado', 'pasos forzados')}`, forzados ? 'is-bad' : ''),
    );
  }

  function renderUnits() {
    if (!view.units.length) {
      unitsList.replaceChildren(el('li', { className: 'hx-empty-row', text: view.elsewhere ? `No hay unidades con este filtro. Hay ${plural(view.elsewhere, 'coincidencia', 'coincidencias')} en otro origen o entorno.` : 'No hay unidades con este filtro.' }));
      return;
    }
    unitsList.replaceChildren(...view.units.map((r) => {
      const o = outcome(r);
      const old = originOf(r) === 'desconocido';
      const button = el('button', { className: 'hx-unit', type: 'button', attrs: { 'aria-label': `${formatDate(r.inicio ?? r.fin)}, ${r.producto} v${r.version}${old ? ', registro anterior de origen desconocido' : ''}, ${formatSeconds(unitSeconds(r))}, ${o.text}. Ver detalle` } },
        el('span', { className: 'hx-unit-date', text: formatDate(r.inicio ?? r.fin) }),
        el('span', { className: 'hx-unit-product' }, el('strong', { text: r.producto ?? 'Producto sin nombre' }), el('span', { text: `v${r.version}` }), r.serie && el('span', { className: 'hx-tag', text: `Serie ${r.serie}` }), r.operador && el('span', { className: 'hx-tag', text: r.operador }), old && el('span', { className: 'hx-tag', text: 'Registro anterior' })),
        el('span', { className: 'hx-unit-time', text: formatSeconds(unitSeconds(r)) }),
        el('span', { className: `hx-badge is-${o.tone}`, text: o.text }),
        icon('flecha', 16),
      );
      button.addEventListener('click', () => detail(r));
      return el('li', {}, button);
    }));
  }

  function renderSteps() {
    const pasos = view.summary?.pasos ?? [];
    if (!pasos.length) {
      stepsList.replaceChildren(el('li', { className: 'hx-empty-row', text: 'Sin datos por paso.' }));
      return;
    }
    const max = Math.max(1, ...pasos.map((p) => p.errores + p.forzados));
    stepsList.replaceChildren(...pasos.map((p) => {
      const issues = p.errores + p.forzados;
      return el('li', { className: `hx-step${issues ? ' has-issues' : ''}` },
        el('span', { className: 'hx-step-num', text: String(p.paso) }),
        el('div', { className: 'hx-step-main' },
          el('p', { className: 'hx-step-text', text: p.texto }),
          el('p', { className: 'hx-step-meta' },
            el('span', {}, icon('reloj', 14), formatSeconds(p.segundos)),
            el('span', { className: p.errores ? 'is-warn' : '', text: plural(p.errores, 'error', 'errores') }),
            el('span', { className: p.forzados ? 'is-bad' : '', text: plural(p.forzados, 'forzado', 'forzados') }),
            p.manuales > 0 && el('span', { text: `${p.manuales} a mano` }),
            p.parMedido > 0 && el('span', { text: `${p.parMedido} con par medido` }),
            p.parSimulado > 0 && el('span', { className: 'is-warn', text: `${p.parSimulado} con par simulado` }),
            p.parSinMedir > 0 && el('span', { className: 'is-warn', text: `${p.parSinMedir} sin medir el par` }),
          ),
          el('span', { className: 'hx-meter', attrs: { 'aria-hidden': 'true' } }, el('span', { style: `width:${Math.round((100 * issues) / max)}%` })),
        ),
      );
    }));
  }

  // ---------- Detalle de una unidad ----------

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = el('dialog', { className: 'hx-modal', attrs: { 'aria-labelledby': 'hx-modal-title' } });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close(); // clic fuera de la tarjeta
    });
    document.body.append(dialog);
    return dialog;
  }

  function detail(input) {
    const d = ensureDialog();
    const r = normalize(input);
    const close = el('button', { className: 'hx-modal-close', type: 'button', attrs: { 'aria-label': 'Cerrar' } }, icon('cerrar'));
    close.addEventListener('click', () => d.close());
    if (!r) {
      d.replaceChildren(el('div', { className: 'hx-modal-card' },
        el('header', { className: 'hx-modal-head' }, el('h2', { id: 'hx-modal-title', text: 'Unidad sin datos' }), close),
        el('p', { className: 'hx-modal-empty', text: 'Este registro no tiene pasos que mostrar.' }),
      ));
      open(d);
      return;
    }

    const origin = ORIGIN_BY_ID[originOf(r)];
    const env = ENV_BY_ID[environmentOf(r)];
    const { errores, forzados } = tally(r);
    const counts = {};
    for (const p of r.pasos) if (p.resultado) counts[p.resultado] = (counts[p.resultado] ?? 0) + 1;
    const chips = [
      el('span', { className: 'hx-chip' }, icon(origin.id, 16), origin.id === 'desconocido' ? 'Origen desconocido (registro anterior)' : origin.label),
      el('span', { className: `hx-chip${env.id === 'produccion' ? '' : ' is-warn'}`, text: env.id === 'legado' ? 'Entorno sin registrar (legado)' : env.label }),
      el('span', { className: 'hx-chip' }, icon('reloj', 16), r.estado === 'terminada' ? formatSeconds(unitSeconds(r)) : stateLabel(r.estado)),
      helpLabel(r.ayuda) && el('span', { className: 'hx-chip', text: helpLabel(r.ayuda) }),
      el('span', { className: `hx-badge is-${outcome(r).tone}`, text: outcome(r).text }),
    ];
    const labels = { camara: 'Cámara', persona: 'Persona', gesto: 'Gesto', forzado: 'Sin verificar' };
    const breakdown = Object.keys(labels).filter(k => counts[k]).map(k => labels[k] + ' ' + counts[k]).join(' · ');

    const warnings = [];
    if (forzados) {
      warnings.push(el('div', { className: 'hx-alert', attrs: { role: 'note' } }, icon('alerta'),
        el('p', {}, el('strong', { text: `${plural(forzados, 'paso se completó', 'pasos se completaron')} sin verificar. ` }), 'Revisa la unidad antes de continuar.')));
    }
    if (origin.id === 'simulado') warnings.push(el('p', { className: 'hx-modal-note', text: 'Unidad simulada: se armó sin cámara ni piezas reales.' }));
    if (origin.id === 'desconocido') warnings.push(el('p', { className: 'hx-modal-note', text: 'Registro anterior: no se guardó si fue con cámara o simulado.' }));

    const steps = el('ol', { className: 'hx-modal-steps' }, ...r.pasos.map((p, i) => {
      const result = p.resultado;
      const facts = stepFacts(p, r);
      const readings = readingsOf(r, i).map(readingText);
      const listed = new Set(p.errores.map((e) => e?.text)); // el motivo ya sale en la lista de errores
      const label = RESULTS[result] ?? (result ? String(result) : 'sin completar');
      return el('li', { className: `hx-mstep is-${result ?? 'pendiente'}` },
        el('span', { className: 'hx-step-num', text: String(i + 1) }),
        el('div', { className: 'hx-mstep-main' },
          el('p', { className: 'hx-mstep-text', text: p.texto || `Paso ${i + 1}` }),
          el('p', { className: 'hx-mstep-meta' },
            el('span', { className: `hx-result is-${result ?? 'pendiente'}` }, icon(RESULT_ICON[result] ?? 'pendiente', 16), label),
            el('span', { className: 'hx-mstep-time', text: p.ms === null ? '—' : formatSeconds(p.ms / 1000) }),
          ),
          result === 'forzado' && el('p', { className: 'hx-mstep-warn', text: 'Dado por bueno sin verificar: el sistema no comprobó este paso.' }),
          el('p', { className: 'hx-mstep-hint', text: `Resultado real: ${facts.real}${facts.par ? ` · ${PAR_LABELS[facts.par]}` : ''}` }),
          result === 'gesto' && facts.par !== 'medido' && el('p', { className: 'hx-mstep-hint', text: 'Se detectó el movimiento de la mano. El apriete requiere una comprobación aparte.' }),
          readings.length > 0 && el('ul', { className: 'hx-readings', attrs: { 'aria-label': 'Evidencias del paso' } }, ...readings.map((x) => el('li', {},
            el('p', { className: 'hx-reading-head' }, el('strong', { text: x.title }), el('span', { className: `hx-reading-state${x.state === 'Cumple' ? '' : ' is-warn'}`, text: x.state }), el('span', { className: x.simulated ? 'is-warn' : '', text: x.kind })),
            el('p', { text: x.facts }),
            x.message && !listed.has(x.message) && el('p', { className: 'is-warn', text: x.message }),
          ))),
          p.errores.length > 0 && el('ul', { className: 'hx-mstep-errors' }, ...p.errores.map((e) => el('li', { text: e?.text ?? String(e?.code ?? 'Error') }))),
        ),
      );
    }));

    d.replaceChildren(el('div', { className: 'hx-modal-card' },
      el('header', { className: 'hx-modal-head' },
        el('div', {},
          el('p', { className: 'hx-modal-eyebrow', text: formatDate(r.inicio ?? r.fin) }),
          el('h2', { id: 'hx-modal-title', text: `${r.producto ?? 'Producto sin nombre'} · v${r.version ?? '?'}${r.serie ? ` · serie ${r.serie}` : ''}` }),
        ),
        close,
      ),
      el('div', { className: 'hx-chips' }, ...chips),
      el('p', { className: 'hx-modal-summary', text: `${plural(r.pasos.length, 'paso', 'pasos')} · ${plural(errores, 'error', 'errores')}${breakdown ? ` · ${breakdown}` : ''}` }),
      ...warnings,
      el('div', { className: 'hx-modal-scroll' }, steps),
    ));
    open(d);
  }

  function open(d) {
    if (d.open) d.close();
    d.showModal();
    d.querySelector('.hx-modal-close')?.focus();
  }

  return { refresh, detail };
}
