// La mesa es la autoridad sobre el proceso. El operador presenta su estado y envía
// órdenes únicamente a la instancia que contestó en esta sesión.
import { separarMedios } from '../almacen/medios.js';
import { openChannel } from '../canal.js';
import { loadActiveProject, saveProject, listProjects, listRuns, getRetention, setRetention, previewRetention, applyRetention } from '../almacen/almacen.js';
import { validateProject, versionKey } from '../dominio/modelo.js';
import { $, el, setText, setHidden, setAttr, setClass, setDisabled, plural, download } from '../ui/dom.js';
import { icon, paintIcons } from '../ui/iconos.js';
import { openDialog, confirmDialog } from '../ui/dialogos.js';
import { renderPreview } from '../ui/preview.js';
import { createHistory, countText } from '../ui/historial.js';
import { createMonitor } from '../ui/camara.js';
import { createStation } from '../ui/estacion.js';
import { createDashboard } from '../ui/tablero.js';
import { createAssembly } from '../ui/ensamblaje.js';
import { createGuide } from '../ui/guia.js';
import { createLabels } from '../ui/etiqueta.js';
import { ENVIRONMENTS, MODES, cameraSteps, environmentOf, modeOf, placeSearch, readPlace, usedParts } from '../ui/puesto.js';
import { productionProblem } from '../dominio/controles.js';
import { forVariant } from '../dominio/variantes.js';
import { instructionsHtml } from '../dominio/instrucciones.js';

paintIcons(document);
let view = 'home';
let state = null;
let last = 0;
let popup;
// mode: 'camara' | 'manual' | 'simulado'. Con la mesa conectada, mandan los que ella reporta.
let { mode, entorno } = readPlace(location.search);
let project, shown, shownVariant, finished, toastTimer;
const connected = () => !!state && performance.now() - last < 1500;
const complete = s => !!s && !s.demo && s.index === s.pasos.length;
const historyView = createHistory($('history'));
const dashboard = createDashboard($('dashboard'), () => (connected() ? state : null));
const monitor = createMonitor(send);
const station = createStation(send, toast);
const guide = createGuide(document.querySelector('#run .stage'));
const printLabel = createLabels();
const assembly = createAssembly({
  open: () => openTable(mode),
  confirm: (target) => send('confirm-manual', target),
  area: () => station.open('sect-area'),
  camera: () => station.open('sect-camera'),
  recognition: () => station.open('sect-recog'),
  viewer: station.viewer,
});

function toast(text) {
  setText($('toast'), text);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').hidden = true, 4500);
}

function go(next) {
  view = next;
  document.body.dataset.view = next;
  for (const node of document.querySelectorAll('.view')) node.hidden = node.id !== next;
  $('topnav').hidden = next === 'run';
  $('run-head').hidden = next !== 'run';
  for (const b of document.querySelectorAll('.topnav-item[data-go]')) {
    const current = b.dataset.go === next;
    b.classList.toggle('is-current', current);
    setAttr(b, 'aria-current', current ? 'page' : null);
  }
  setMenu(false);
  if (next === 'history') historyView.refresh();
  if (next === 'dashboard') dashboard.refresh();
  if (next === 'home') renderHome();
  if (next === 'run' || next === 'done') assembly(connected() ? state : null);
}
for (const b of document.querySelectorAll('[data-go]')) b.onclick = () => go(b.dataset.go);
$('brand').onclick = e => { e.preventDefault(); go('home'); };

function renderHome() {
  if (!project) return;
  const hour = new Date().getHours();
  const s = connected() ? state : null;
  const seq = project.secuencia;
  const ready = s && s.phase !== 'idle';
  showUnit(s);
  // Pasos y piezas de la variante elegida, no de todo el producto.
  const variante = unitFields.variante.value;
  const same = s && !complete(s) && variante === (s.variante ?? '');
  const total = same ? s.pasos.length : forVariant(project, variante || null).secuencia.pasos.length;
  const pieces = variante ? usedParts(project, variante) : s?.sensor.piezas.length ?? project.piezas.length;
  setText($('hello'), (hour < 6 || hour >= 19 ? 'Buenas noches' : hour < 12 ? 'Buenos días' : 'Buenas tardes') + ',');
  setText($('hero-title'), s?.producto || seq.producto);
  setAttr($('hero-title'), 'title', s?.producto || seq.producto);
  setText($('hero-eyebrow'), 'Secuencia activa · v' + (s?.version ?? seq.version));
  setText($('hero-meta'), plural(total, 'paso', 'pasos') + '  ·  ' +
    plural(pieces, 'pieza', 'piezas'));
  setText($('start-label'), !s ? MODES[mode].start :
    !ready ? 'Ir a la mesa' : complete(s) ? 'Ensamblar otra unidad' : 'Continuar ensamblaje');
  setHidden($('hero-resume'), !ready);
  if (ready) setText($('hero-resume'), complete(s) ? 'Unidad terminada' : s.demo ? 'Demostración en curso' :
    'Paso ' + (s.index + 1) + ' de ' + s.pasos.length + ' · ' + s.pasos[s.index].texto);
  // Con la mesa abierta pero sin empezar todavía se puede cambiar de modo, por ejemplo si no hay
  // cámara. Solo si la ventana la abrió esta página: si no, no hay forma segura de cambiarla.
  const choose = !s || (!ready && popup && !popup.closed);
  const other = mode === 'camara' ? 'simulado' : 'camara';
  setHidden($('project-manual'), !choose || mode === 'manual');
  setHidden($('try-sim'), !choose || (other === 'simulado' && entorno === 'produccion'));
  setText($('try-sim'), other === 'camara' ? 'Usar cámara' : 'Simular');
  showEnvironment(s);
  setText($('link'), !s ? 'Mesa sin abrir' : !ready ? 'Mesa sin iniciar' : MODES[mode].label);
  setText($('foot-station'), s?.stationName ?? project.estacion.nombre);
  setText($('station-name'), s?.stationName ?? project.estacion.nombre);
  setClass($('foot-dot'), 'is-on', ready);
  if (view === 'home' && (shown !== project || shownVariant !== variante)) {
    renderPreview($('preview'), forVariant(project, variante || null));
    shown = project;
    shownVariant = variante;
    previewLimit();
  }
}

// La vista previa dibuja como máximo un número de piezas (ver preview.js). Si lo recorta,
// se dice aquí; fuera de #preview porque renderPreview reemplaza su contenido.
function previewLimit() {
  const data = $('preview').querySelector('canvas')?.dataset ?? {};
  const shownCount = Number(data.piezas) || 0;
  const total = Number(data.total) || 0;
  let note = $('preview-limit');
  if (!note) {
    note = el('p', { id: 'preview-limit', className: 'preview-limit', hidden: true });
    $('preview').after(note);
  }
  setHidden(note, !(total > shownCount));
  setText(note, total > shownCount ? 'Vista previa de ' + shownCount + ' de ' + total + ' elementos' : '');
}

// Ensayo o producción. La mesa tiene la última palabra; aquí se explica antes de abrirla.
function showEnvironment(s) {
  for (const b of $('environment').children) setAttr(b, 'aria-pressed', String(b.dataset.env === entorno));
  const problem = s?.problema || (entorno === 'produccion' ? productionProblem(project) : '');
  setHidden($('env-note'), !problem);
  setText($('env-note'), problem);
  setDisabled($('start'), !s && !!problem);
  setDisabled($('project-manual'), !!problem);
}
function rememberPlace() {
  window.history.replaceState(null, '', location.pathname + placeSearch({ mode, entorno }));
}
async function setEnvironment(next) {
  if (next === entorno || !project) return;
  if (!connected()) {
    entorno = next;
    if (next === 'produccion' && mode === 'simulado') mode = 'camara';
    rememberPlace();
    station.update(null, mode);
    return readProject(versionKey(project)); // pudo publicarse en otra ventana
  }
  if (next === 'produccion') {
    if (state.mode === 'simulado') return toast('Una simulación no puede ser producción. Cierra la mesa y ábrela con cámara o sin cámara.');
    await readProject(state.projectKey);
    const problem = productionProblem(project);
    if (problem) return toast(problem);
  }
  const target = await authorize('Cambiar a ' + ENVIRONMENTS[next].toLowerCase());
  if (target?.to) load(project, target, next);
}
for (const b of $('environment').children) b.onclick = () => setEnvironment(b.dataset.env).catch(e => toast(e.message));

// La orden de carga empieza otra unidad. Lo escrito para ella espera hasta que exista.
let loading = null;
function load(next, target, env = entorno, variante = unitFields.variante.value) {
  loading = { unitId: state.unitId, until: performance.now() + 3000 };
  send('load', { ...target, key: versionKey(next), entorno: env, ...(variante && { variante }) });
}

// Trazabilidad de la unidad: serie, orden, operador y variante. Lo escrito se guarda como
// borrador hasta que la mesa lo confirma en su estado, así no se pierde si todavía no está
// abierta, si está arrancando o si la unidad anterior ya terminó.
//   draftFor null: para la próxima unidad libre (nunca pisa una unidad en curso)
//   draftFor id:   corrección de esa unidad
const UNIT_KEY = 'stark.industrial.operador';
const DRAFT_KEY = 'stark.industrial.unidad';
const unitFields = { serie: $('unit-serie'), orden: $('unit-orden'), operador: $('unit-operador'), variante: $('unit-variant') };
const clean = v => String(v ?? '').trim().slice(0, 60);
let draft = {}, draftFor = null, recovered = null, tries = 0, tried = 0;
try {
  const saved = JSON.parse(sessionStorage.getItem(DRAFT_KEY)) ?? {};
  draft = Object.fromEntries(Object.entries(saved.draft ?? {}).filter(([k, v]) => k in unitFields && typeof v === 'string'));
  draftFor = saved.draftFor ?? null;
} catch { /* borrador ilegible: se empieza vacío */ }
unitFields.operador.value = localStorage.getItem(UNIT_KEY) ?? '';
const hasDraft = () => Object.keys(draft).length > 0;
const held = s => !!s && hasDraft() && draftFor === null && (complete(s) || s.activeUnit);
function keepDraft() {
  if (hasDraft()) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ draft, draftFor }));
  else sessionStorage.removeItem(DRAFT_KEY);
}
function clearDraft() {
  draft = {};
  draftFor = recovered = null;
  tries = 0;
  keepDraft();
}

async function editUnit(key) {
  const value = clean(unitFields[key].value);
  if (key === 'operador') localStorage.setItem(UNIT_KEY, value);
  const s = connected() && !state.demo ? state : null;
  const next = !s || complete(s) || held(s);
  // Cambiar la variante de una unidad empezada la reemplaza: se pregunta antes.
  if (key === 'variante' && s && !next && s.activeUnit) {
    if (value === (s.variante ?? '')) return;
    const target = await authorize('Cambiar variante');
    if (target) send('unit', { serie: s.serie, orden: s.orden, operador: s.operador, variante: value, ...target });
    else unitFields.variante.value = s.variante ?? '';
    return;
  }
  recovered = null;
  tries = tried = 0;
  draftFor = next ? null : s.unitId;
  draft[key] = value;
  keepDraft();
  syncUnit();
  renderHome();
}
for (const key of Object.keys(unitFields)) unitFields[key].addEventListener('change', () => editUnit(key));
$('unit-form').addEventListener('submit', e => {
  e.preventDefault(); // un lector de códigos termina con Enter
  for (const key of ['serie', 'orden', 'operador']) {
    if (clean(unitFields[key].value) !== (draft[key] ?? (connected() && !complete(state) ? state[key] : null) ?? '')) editUnit(key);
  }
});
$('unit-discard').onclick = () => { clearDraft(); document.activeElement?.blur?.(); renderHome(); };

// Manda el borrador cuando corresponde y lo da por guardado solo al verlo en el estado.
function syncUnit() {
  if (!connected() || state.demo || complete(state)) return;
  const s = state;
  const now = performance.now();
  if (loading && loading.unitId === s.unitId && now < loading.until) return;
  loading = null;
  if (recovered === s.unitId || (draftFor && draftFor !== s.unitId)) clearDraft();
  if (!s.activeUnit) recovered = null;
  const mine = draftFor === s.unitId || (draftFor === null && !s.activeUnit);
  if (!mine || !hasDraft()) return;
  for (const key of Object.keys(draft)) {
    if (draft[key] === (s[key] ?? '') || (key === 'variante' && !s.variantes?.some(v => v.id === draft[key]))) delete draft[key];
  }
  if (!hasDraft()) return clearDraft();
  keepDraft();
  if (now - tried < 400) return;
  if (++tries > 12) {
    clearDraft();
    return toast('La mesa no guardó los datos de la unidad. Vuelve a escribirlos.');
  }
  tried = now;
  send('unit', { serie: s.serie, orden: s.orden, operador: s.operador, ...draft });
}

// Rellena el formulario con lo que sabe la mesa, sin pisar lo que la persona está escribiendo.
function showUnit(s) {
  const list = s?.variantes ?? project?.secuencia.variantes ?? [];
  setHidden($('unit-variant-box'), !list.length);
  const sig = list.map(v => v.id + v.nombre).join('|');
  const before = unitFields.variante.value;
  if (unitFields.variante.dataset.sig !== sig) {
    unitFields.variante.dataset.sig = sig;
    unitFields.variante.replaceChildren(...list.map(v => new Option(v.nombre, v.id)));
  }
  const known = id => list.some(v => v.id === id);
  const variante = [draft.variante, s?.variante, before].find(known) ?? list[0]?.id ?? '';
  if (document.activeElement !== unitFields.variante || !known(before)) unitFields.variante.value = variante;
  const next = !s || complete(s) || held(s);
  for (const key of ['serie', 'orden']) {
    if (document.activeElement !== unitFields[key]) unitFields[key].value = draft[key] ?? (next ? '' : s[key]) ?? '';
  }
  if (document.activeElement !== unitFields.operador && (draft.operador ?? s?.operador)) unitFields.operador.value = draft.operador ?? s.operador;
  const waiting = held(s) && !complete(s);
  setHidden($('unit-note'), !waiting);
  if (waiting) setText($('unit-note-text'), 'Hay una unidad en curso' + (s.serie ? ' (serie ' + s.serie + ')' : '') + '. Estos datos son para la siguiente.');
}

// Conservación del historial. Sin límite por defecto; borrar siempre pide confirmación.
const keep = { days: $('keep-days'), units: $('keep-units'), msg: $('keep-msg') };
function showRetention() {
  const r = getRetention();
  keep.days.value = r.dias ?? '';
  keep.units.value = r.unidades ?? '';
  setText(keep.msg, r.dias || r.unidades ? 'Límite activo: ' + [r.dias && r.dias + ' días', r.unidades && r.unidades + ' unidades'].filter(Boolean).join(' y ') + '.' : 'Sin límite: se guarda todo.');
}
showRetention();
$('keep-save').onclick = () => {
  setRetention({ dias: keep.days.value, unidades: keep.units.value });
  showRetention();
};
$('keep-apply').onclick = async () => {
  const rules = { dias: keep.days.value, unidades: keep.units.value };
  try {
    const count = (await previewRetention(rules)).length;
    if (!count) return setText(keep.msg, 'Con ese límite no sobra ninguna unidad.');
    const yes = await confirmDialog({ title: '¿Borrar unidades del historial?', text: 'Se borrarán ' + plural(count, 'unidad', 'unidades') + ' registradas. No se puede deshacer; descarga el reporte antes si lo necesitas.', confirm: 'Borrar ' + count, danger: true });
    if (!yes) return;
    setRetention(rules);
    const removed = await applyRetention(rules);
    showRetention();
    setText(keep.msg, 'Se borraron ' + plural(removed, 'unidad', 'unidades') + '.');
    renderRuns();
  } catch (error) { toast(error.message); }
};

let request = 0;
async function readProject(key) {
  const token = ++request;
  try {
    const selected = await loadActiveProject(key);
    if (token === request && JSON.stringify(selected) !== JSON.stringify(project)) project = selected;
  } catch {
    if (!project) project = await loadActiveProject(null);
    toast('No se pudo consultar el almacenamiento local.');
  }
  renderHome();
}
// Al volver de «Diseñar» la versión pudo publicarse o aprobarse.
window.addEventListener('focus', () => {
  if (project && view === 'home' && !connected()) readProject(versionKey(project));
});
window.addEventListener('storage', e => {
  if (e.key === 'stark.industrial.activo' && !connected()) readProject();
});

async function openTable(next) {
  const idle = connected() && state.phase === 'idle' && state.mode !== next;
  if (connected() && !idle) {
    popup?.focus();
    if (complete(state)) send('restart');
    else go('run');
    return;
  }
  if (entorno === 'produccion') {
    const problem = next === 'simulado' ? 'Producción nunca usa la simulación.' : productionProblem(project);
    if (problem) return toast(problem);
  }
  const variante = unitFields.variante.value || null;
  const blocked = next === 'manual' ? cameraSteps(project, variante) : [];
  if (blocked.length) {
    const yes = await confirmDialog({ title: 'Hay pasos que exigen cámara',
      text: (blocked.length === 1 ? 'El paso ' + blocked[0] + ' solo lo puede verificar la cámara y no se podrá' : 'Los pasos ' + blocked.join(', ') + ' solo los puede verificar la cámara y no se podrán') + ' confirmar a mano. Para terminar la unidad, usa la cámara.',
      confirm: 'Proyectar de todos modos' });
    if (!yes) return;
  }
  const search = placeSearch({ mode: next, entorno, key: versionKey(project), variante });
  // Reutilizar una ventana viva incluso cuando está arrancando o en segundo plano.
  if (popup && !popup.closed) {
    try {
      const open = readPlace(popup.location.search);
      if (popup.location.href !== 'about:blank' && (open.mode !== next || open.entorno !== entorno)) {
        // Solo una mesa que se sabe sin empezar se recarga; las demás pueden tener una unidad.
        if (!idle || state.activeUnit) return toast('La mesa ya está abierta en otro modo. Cierra su ventana y vuelve a intentarlo.');
        popup.location.replace('mesa.html' + search);
      }
      popup.focus();
    } catch {
      return toast('Cierra la ventana anterior de la mesa y vuelve a intentarlo.');
    }
  } else {
    if (idle) return toast('Cierra la ventana de la mesa y ábrela de nuevo en este modo.');
    popup = window.open('', 'stark-industrial-mesa', 'popup=yes,width=1280,height=800');
    if (!popup) return toast('Permite las ventanas emergentes y vuelve a abrir la mesa.');
    try {
      if (popup.location.href === 'about:blank') popup.location.replace('mesa.html' + search);
      popup.focus();
    } catch {
      return toast('Cierra la ventana anterior de la mesa y vuelve a intentarlo.');
    }
  }
  mode = next;
  station.update(connected() ? state : null, mode);
  rememberPlace();
  setText($('hero-note'), 'Presiona Empezar en la ventana de la mesa.');
  renderHome();
}

$('start').onclick = () => openTable(mode);
$('project-manual').onclick = () => openTable('manual');
$('try-sim').onclick = () => openTable(mode === 'camara' ? 'simulado' : 'camara');
$('again').onclick = () => send('restart');
$('done-label').onclick = () => finished && printLabel(finished);
$('done-detail').onclick = () => historyView.detail(finished);

function setMenu(open) {
  $('options-menu').hidden = !open;
  setAttr($('options'), 'aria-expanded', String(open));
  if (open) $('options-menu').querySelector('button:not([hidden]):enabled')?.focus();
}
$('options').onclick = () => setMenu($('options-menu').hidden);
document.addEventListener('click', e => {
  if (!$('options-menu').hidden && !e.target.closest('#options')) setMenu(false);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('options-menu').hidden) { setMenu(false); $('options').focus(); }
});
$('btn-back').onclick = () => send('back');

async function authorize(confirm) {
  if (!connected()) return state ? false : {};
  const { instance, unitId, activeUnit } = state;
  if (!activeUnit) return { to: instance };
  const yes = await confirmDialog({ title: '¿Reemplazar la unidad en curso?',
    text: state.demo ? 'Se detendrá la demostración actual.' : 'La unidad actual quedará registrada como abandonada.',
    confirm, danger: true });
  if (!yes) return false;
  if (!connected() || state.instance !== instance || state.unitId !== unitId) {
    toast('La mesa cambió. Revisa la unidad antes de continuar.');
    return false;
  }
  return { to: instance, confirmedUnit: unitId };
}
$('opt-restart').onclick = async () => {
  const target = await authorize('Reiniciar');
  if (target) send('restart', target);
};
$('opt-force').onclick = async () => {
  const { unitId, index } = state;
  const ok = await confirmDialog({ title: '¿Confirmar sin verificar?', text: 'El paso quedará identificado como forzado en el registro.',
    confirm: 'Confirmar paso', danger: true });
  if (ok && connected() && state.unitId === unitId && state.index === index && state.canForce && !state.controlPending) send('force', { unitId, index });
};

// Proyectos locales. El borrador de diseño permanece independiente.
function message(text) {
  setText($('project-msg'), text);
  if (!$('picker').open) toast(text);
}
async function selectProject(next) {
  const problems = validateProject(next);
  if (problems.length) throw new Error(problems.join('. '));
  if (connected() && entorno === 'produccion') {
    const problem = productionProblem(next);
    if (problem) throw new Error(problem);
  }
  const target = await authorize('Cargar secuencia');
  if (!target) return;
  await saveProject(next);
  // La variante elegida era de la secuencia anterior.
  const list = next.secuencia.variantes ?? [];
  const variante = list.some(v => v.id === unitFields.variante.value) ? unitFields.variante.value : list[0]?.id;
  delete draft.variante;
  keepDraft();
  if (target.to) load(next, target, entorno, variante);
  request++;
  project = next;
  if ($('picker').open) $('picker').close();
  renderHome();
  message('Cargado «' + next.secuencia.producto + '».');
}
$('change-seq').onclick = async () => {
  setText($('project-msg'), '');
  try {
    const stored = await listProjects();
    const example = await loadActiveProject(null);
    if (!stored.some(p => versionKey(p) === versionKey(example))) stored.unshift(example);
    $('picker-list').replaceChildren(...stored.map(p => {
      const seq = p.secuencia;
      const b = el('button', { type: 'button' },
        el('span', {}, el('strong', {}, seq.producto),
          el('small', {}, 'v' + seq.version + ' · ' + seq.estado + ' · ' + plural(seq.pasos.length, 'paso', 'pasos'))),
        el('span', { innerHTML: icon(versionKey(project) === versionKey(p) ? 'check' : 'chevron') }));
      b.setAttribute('aria-current', String(versionKey(project) === versionKey(p)));
      b.onclick = () => selectProject(p).catch(e => message(e.message));
      return el('li', {}, b);
    }));
    openDialog($('picker'));
  } catch (err) { toast(err.message); }
};
$('import').onclick = $('picker-import').onclick = () => $('import-file').click();
$('import-file').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    await selectProject((await separarMedios(JSON.parse(await file.text()))).proyecto);
  } catch (error) {
    message('No pude importar «' + file.name + '»' + ' · ' + error.message);
  }
};
$('picker-print').onclick = () => {
  const page = window.open('', '_blank');
  if (!page) return message('Permite las ventanas emergentes para imprimir.');
  page.document.write(instructionsHtml(project));
  page.document.close();
  page.focus();
  page.print();
};
$('export').onclick = $('picker-export').onclick = () =>
  download(project.secuencia.id + '-v' + project.secuencia.version + '.json', JSON.stringify(project, null, 2), 'application/json');

async function renderRuns() {
  try {
    const records = await listRuns();
    setText($('runs'), countText(records.filter(r => r.origen === state?.mode)));
    if (view === 'history') historyView.refresh();
    if (view === 'dashboard') dashboard.refresh();
  } catch { setText($('runs'), 'No se pudo leer el historial.'); }
}
function send(name, data = {}) {
  if (!connected() || (data.to && data.to !== state.instance)) return toast('La mesa está desconectada.');
  channel.send('command', { name, to: state.instance, ...data });
}
function disconnect() {
  // Serie y orden de una unidad sin terminar sirven para repetirla si la mesa se cerró. Si lo que
  // vuelve es la misma unidad, syncUnit los descarta.
  if (state && !complete(state) && !state.demo && !hasDraft() && (state.serie || state.orden)) {
    draft = Object.fromEntries(['serie', 'orden'].filter(k => state[k]).map(k => [k, state[k]]));
    draftFor = null;
    recovered = state.unitId;
    keepDraft();
  }
  state = null;
  guide(null);
  monitor.update(null);
  assembly(null);
  station.update(null, mode);
  setText($('hero-note'), '');
  renderHome();
}

const unitKey = s => s && [s.phase, s.mode, s.entorno, s.problema, s.activeUnit, s.serie, s.orden, s.operador, s.variante].join('|');
function update(next) {
  const previous = state;
  state = next;
  last = performance.now();
  if (view === 'dashboard') dashboard.draw();
  mode = modeOf(next);
  entorno = environmentOf(next);
  monitor.update(next);
  station.update(next, mode);
  if (previous?.unitId !== next.unitId) {
    readProject(next.projectKey);
    // El operador se recuerda: la unidad nueva lo hereda aunque la mesa acabe de abrirse.
    const operador = clean(localStorage.getItem(UNIT_KEY));
    if (operador && operador !== next.operador && !complete(next) && !next.demo) {
      if (next.activeUnit) send('unit', { serie: next.serie, orden: next.orden, operador });
      else if (!draftFor) draft.operador ??= operador;
    }
  }
  syncUnit();
  guide(next, project);
  const ending = complete(next);
  const changed = previous?.unitId !== next.unitId || ending !== complete(previous) ||
    (previous.phase === 'idle' && next.phase !== 'idle');
  if (ending && changed) {
    finished = { id: next.unitId, producto: next.producto, version: next.version, estadoSecuencia: next.estado,
      estado: 'terminada', ayuda: next.ayuda, serie: next.serie, orden: next.orden, operador: next.operador, variante: next.variante,
      varianteNombre: next.variantes?.find(v => v.id === next.variante)?.nombre, entorno: environmentOf(next), origen: next.mode, pasos: next.pasos, inicio: next.inicio, fin: next.fin };
    renderRuns();
  }
  if (changed && next.phase !== 'idle' && view !== 'history') {
    setText($('hero-note'), '');
    go(ending ? 'done' : 'run');
  } else if (view === 'run' || view === 'done') assembly(next);
  else if (view === 'home' && (changed || unitKey(previous) !== unitKey(next) || previous.index !== next.index || next.demo?.pasos !== previous.demo?.pasos)) renderHome();
}

const channel = openChannel(msg => {
  if (msg.type === 'state') {
    if (connected() && state.instance !== msg.instance) return;
    update(msg);
  } else if (connected() && msg.instance === state.instance) {
    if (msg.type === 'frame') monitor.frame(msg.blob);
    if (msg.type === 'hands') monitor.track(msg);
    if (msg.type === 'bye') disconnect();
    if (msg.type === 'run') renderRuns();
    if (msg.type === 'command-result' && msg.name === 'load' && !msg.ok) {
      loading = null;
      toast(msg.mensaje);
    }
    if (msg.type === 'event') {
      station.log(msg.text, msg.at);
      if (/^(No pude|La mesa cambió)/.test(msg.text)) toast(msg.text);
    }
  }
});

station.update(null, mode);
await readProject();
channel.send('hello', { sync: true });
setInterval(() => {
  if (state && !connected()) disconnect();
  channel.send('hello', { live: monitor.ready });
}, 500);
