// Tablero en vivo: estado de la estación, producción de hoy, tiempos de ciclo y duración del
// paso en curso. refresh() relee los registros; draw() repinta con el estado más reciente de
// la mesa (varias veces por segundo, así que se limita a una vez por segundo). Sigue a la mesa,
// o muestra la combinación de origen, entorno, secuencia, versión y variante que se elija.

import { listRuns } from '../almacen/almacen.js';
import { buildDashboard } from '../dominio/tablero.js';
import { groupOptions, environmentOf } from '../dominio/reporte.js';
import { el, plural } from './dom.js';
import { formatSeconds, ORIGINS, ENVIRONMENTS } from './historial.js';

const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs) => Object.entries(attrs).reduce((n, [k, v]) => (n.setAttribute(k, v), n), document.createElementNS(SVG, tag));

function bars(values) {
  const W = 288, H = 56, max = Math.max(1, ...values);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Unidades terminadas por hora, hoy' });
  values.forEach((v, i) => root.append(svg('rect', { x: i * 12 + 1, width: 10, y: H - (v / max) * (H - 4) - 1, height: Math.max(v ? 2 : 0, (v / max) * (H - 4)), fill: 'currentColor', rx: 2 })));
  return root;
}

function line(values, median) {
  const W = 288, H = 56, max = Math.max(...values), min = Math.min(...values), span = max - min || 1;
  const y = (v) => H - 4 - ((v - min) / span) * (H - 8);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Tiempo por unidad: de ${formatSeconds(values[0])} a ${formatSeconds(values.at(-1))}` });
  if (median !== null) root.append(svg('line', { x1: 0, x2: W, y1: y(median), y2: y(median), stroke: 'currentColor', 'stroke-dasharray': '3 4', opacity: '.45' }));
  root.append(svg('polyline', { points: values.map((v, i) => `${((i / Math.max(1, values.length - 1)) * W).toFixed(1)},${y(v).toFixed(1)}`).join(' '), fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }));
  return root;
}

const labelOf = (list, id) => list.find((x) => x.id === id)?.label ?? null;

// Solo se llama producción a lo armado en producción y sin simular.
export function todayTitle({ origin, entorno }) {
  if (origin === 'simulado') return 'Simulaciones de hoy';
  if (entorno === 'produccion') return origin === 'desconocido' ? 'Unidades de hoy, origen desconocido' : 'Producción de hoy';
  return entorno === 'ensayo' ? 'Ensayos de hoy' : 'Unidades de hoy, entorno sin registrar';
}

export function createDashboard(root, getState) {
  let records = [];
  let drawn = 0;
  let selection = null; // null: lo mismo que arma la mesa
  root.classList.add('db');

  // Los filtros no se vuelven a crear en cada repintado: se perdería el foco y la lista abierta.
  const selects = {};
  const field = (key, text) => {
    selects[key] = el('select', { id: `dashboard-${key}` });
    selects[key].addEventListener('change', () => choose(key));
    return el('label', { className: 'db-field', htmlFor: `dashboard-${key}` }, el('span', { textContent: text }), selects[key]);
  };
  const follow = el('button', { type: 'button', id: 'dashboard-follow', className: 'db-follow', textContent: 'Seguir a la mesa' });
  follow.addEventListener('click', () => {
    selection = null;
    draw(true);
  });
  const scopeText = el('p', { className: 'db-sub', id: 'dashboard-scope' });
  const grid = el('div', { className: 'db-grid' });
  root.replaceChildren(
    el('div', { className: 'db-top' }, el('h2', { textContent: 'Tablero' }), scopeText),
    el('div', { className: 'db-filters' }, field('origin', 'Origen'), field('entorno', 'Entorno'), field('secuencia', 'Secuencia'), field('version', 'Versión'), field('variante', 'Variante'), follow),
    grid,
  );

  const ORDER = ['origin', 'entorno', 'secuencia', 'version', 'variante'];
  // Al cambiar un filtro se conservan los anteriores; los siguientes caen en lo más reciente.
  function choose(key) {
    const keep = key === 'version' ? ORDER.length : ORDER.indexOf(key) + 1; // la misma variante en otra versión
    selection = Object.fromEntries(ORDER.slice(0, keep).map((k) => [k, selects[k].value]));
    draw(true);
  }

  function fill(select, options, value) {
    const signature = JSON.stringify([options, value]);
    if (select.dataset.options === signature) return;
    select.dataset.options = signature;
    select.replaceChildren(...options.map((o) => new Option(o.label, o.value, false, o.value === value)));
    select.disabled = options.length < 2;
  }

  function drawFilters(d, state) {
    const { alcance: a, filtros: f } = d;
    const named = (list, counts) => list.filter((x) => counts[x.id]).map((x) => ({ value: x.id, label: x.label }));
    // Siguiendo a la mesa puede no haber registros iguales: se muestra su combinación de todos modos.
    const ensure = (options, value, label) => (options.some((o) => o.value === value) ? options : [{ value, label: label ?? 'Sin datos' }, ...options]);
    const o = groupOptions(f.groups, f.group);
    const plain = (list) => list.map(({ value, label }) => ({ value, label }));
    const sequence = a.sigueMesa ? String(state.secuenciaId) : String(o.current?.secuenciaId ?? '');
    const version = String(a.version ?? '');
    fill(selects.origin, ensure(named(ORIGINS, f.counts), a.origin ?? '', labelOf(ORIGINS, a.origin)), a.origin ?? '');
    fill(selects.entorno, ensure(named(ENVIRONMENTS, f.envCounts), a.entorno ?? '', labelOf(ENVIRONMENTS, a.entorno)), a.entorno ?? '');
    fill(selects.secuencia, ensure(plain(o.secuencias), sequence, a.producto), sequence);
    fill(selects.version, ensure(plain(o.versiones), version, a.version === null ? null : `v${a.version}`), version);
    fill(selects.variante, ensure(plain(o.variantes), a.variante ?? '', a.variante ?? 'Sin variante'), a.variante ?? '');
    follow.hidden = !state || a.sigueMesa;
    scopeText.textContent = a.sigueMesa ? `Sigue a la mesa y se actualiza solo. ${plural(a.unidades, 'unidad comparable', 'unidades comparables')}.`
      : a.unidades ? `${state ? 'Vista elegida, no es lo que arma la mesa.' : 'Sin mesa conectada.'} ${plural(a.unidades, 'unidad registrada', 'unidades registradas')} con estos filtros.` : 'Aún no hay unidades registradas.';
  }

  function card(title, ...children) {
    return el('section', { className: 'db-card' }, el('h3', { textContent: title }), ...children);
  }

  function draw(force = false) {
    if (root.hidden || (!force && Date.now() - drawn < 1000)) return;
    drawn = Date.now();
    const state = getState();
    const d = buildDashboard(records, state, Date.now(), selection);
    drawFilters(d, state);
    const e = d.estacion;
    const p = d.paso;
    grid.replaceChildren(
        card('Estación', el('p', { className: `db-big is-${e.tono}`, textContent: e.texto }),
          el('p', { className: 'db-note', textContent: [e.nombre, e.producto, e.variante, labelOf(ORIGINS, e.modo), state && labelOf(ENVIRONMENTS, environmentOf(state))].filter(Boolean).join(' · ') || 'Abre la mesa desde Ensamblar.' })),
        card('Paso en curso', p
          ? el('div', { className: 'db-stack' }, el('p', { className: `db-big${p.lento ? ' is-warn' : ''}`, textContent: formatSeconds(p.transcurridoS) }),
            el('p', { className: 'db-note', textContent: `Paso ${p.numero} de ${p.de}: ${p.texto}` }),
            el('p', { className: `db-note${p.lento ? ' is-warn' : ''}`, textContent: p.tipicoS === null ? 'Aún no hay un tiempo típico para este paso.' : p.lento ? `Va más lento de lo normal (típico ${formatSeconds(p.tipicoS)})` : `Típico: ${formatSeconds(p.tipicoS)}` }))
          : el('p', { className: 'db-note', textContent: 'No hay una unidad en curso.' })),
        card(todayTitle(d.alcance),
          el('p', { className: 'db-big', textContent: String(d.hoy.terminadas) }),
          el('p', { className: 'db-note', textContent: `${plural(d.hoy.terminadas, 'unidad terminada', 'unidades terminadas')}${d.hoy.abandonadas ? `, ${plural(d.hoy.abandonadas, 'abandonada', 'abandonadas')}` : ''}${d.hoy.sinErroresPct === null ? '' : ` · ${d.hoy.sinErroresPct} % sin errores`}` }),
          bars(d.hoy.porHora)),
        card('Tiempo de ciclo',
          el('p', { className: 'db-big', textContent: formatSeconds(d.ciclo.ultimo) }),
          el('p', { className: 'db-note', textContent: d.ciclo.mediana === null ? 'Aún no hay unidades terminadas.' : `Última unidad · típico ${formatSeconds(d.ciclo.mediana)} (línea punteada)` }),
          d.ciclo.ultimos.length >= 2 ? line(d.ciclo.ultimos, d.ciclo.mediana) : null),
    );
  }

  async function refresh() {
    try {
      records = await listRuns();
    } catch (error) {
      console.error(error);
    }
    draw(true);
  }

  // El tiempo del paso avanza aunque la mesa no mande nada nuevo.
  setInterval(() => draw(), 1000);
  return { refresh, draw };
}
