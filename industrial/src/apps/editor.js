// Editor de secuencias: une el historial, los paneles, el plano, la bandeja, el asistente,
// la animación y el simulador.

import { validateProject, publish, requestReview, approve, needsApproval, versionKey } from '../dominio/modelo.js';
import { STEP_TYPES } from '../dominio/pasos/index.js';
import { RAD } from '../dominio/unidades.js';
import { loadActiveProject, saveProject, listProjects, audit } from '../almacen/almacen.js';
import { openChannel } from '../canal.js';
import { createHistory } from '../editor/historial.js';
import {
  edit, readProject, blankProject, clampPoint, locateProblems, addPlaceStep, freeSpot, rotateStep,
  duplicateStep, removeStep, addPieces, stepPerPiece,
} from '../editor/operaciones.js';
import { refreshTexts, autoText } from '../editor/textos.js';
import { snap } from '../editor/iman.js';
import { CATALOG } from '../editor/catalogo.js';
import { loadDraft, saveDraft, savePrevious, loadPrevious } from '../editor/borrador.js';
import { crearMapeo } from '../mapeo/editor.js';
import { proyectables, conGuia } from '../mapeo/elementos.js';
import { crearBotones, faltaConfirmar } from '../mapeo/botones.js';
import { crearImagenes, dibujarMapeo } from '../mapeo/dibujar.js';
import { dibujarAlerta } from '../mapeo/alerta.js';
import { el, button, pieceIcon } from '../editor/dom.js';
import { renderSteps, renderAdd } from '../editor/pasos-panel.js';
import { renderStep, renderPieces, renderStation } from '../editor/propiedades.js';
import { draw, hitTest, drawPieceIcon } from '../editor/lienzo.js';
import { createSimulation } from '../editor/simulacion.js';
import { icon, iconButton } from '../editor/iconos.js';
import { createProjector } from '../editor/proyectar.js';
import { createDraftPanel } from '../editor/borrador-rapido-panel.js';
import { createTranslationsPanel } from '../editor/traducciones-panel.js';
import { syntheticEvidence } from '../editor/controles-paso.js';

import { separarMedios, incrustarMedios, mediosFaltantes } from '../almacen/medios.js';

const $ = (id) => document.getElementById(id);
const canvas = $('table');
const g = canvas.getContext('2d');
const PX = 1000; // unidades del lienzo por unidad de mesa (la resolución real sigue a la pantalla)

const example = async () => (await fetch(new URL('../../ejemplos/soporte-motor.json', import.meta.url))).json();

const history = createHistory(loadDraft() ?? readProject(await loadActiveProject().catch(example)));
const project = () => history.current;
let selected = project().secuencia.pasos[0]?.id ?? null;
let problems = [];
let sim = null;
let drag = null;
let play = null; // animación en curso
let guides = [];
let ghost = null; // pieza que se arrastra desde la bandeja
let hover = null;
const advanced = { open: false };
let demo = false; // la mesa está creando pasos por demostración
let demoTimer = null;
let mesa = null; // último estado que mandó la mesa
let mesaAt = 0;
let grid = false;
let statusTimer = null;
let mapping = null; // espacio «Mapeo del paso»
const MESA_TIMEOUT_MS = 1500;
const channel = openChannel(onTableMessage);

for (const node of document.querySelectorAll('[data-icon]')) node.prepend(icon(node.dataset.icon));

// Aviso breve sobre el plano; el texto se queda en el elemento para lectores de pantalla.
function status(text, bad = false) {
  const box = $('status');
  box.textContent = text;
  box.classList.toggle('is-bad', bad);
  box.classList.toggle('is-on', Boolean(text));
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => box.classList.remove('is-on'), bad ? 8000 : 4500);
}

function savedState(ok) {
  $('saved').textContent = ok ? 'Guardado' : 'Sin guardar';
  $('saved').classList.toggle('is-bad', !ok);
}

// Pregunta antes de reemplazar algo. Devuelve true si la persona acepta.
let answer = null;
function ask(title, text, accept, publishOnly = false) {
  $('ask-save').hidden = !publishOnly;
  answer?.(false);
  $('ask-title').textContent = title;
  $('ask-text').textContent = text;
  $('ask-ok').textContent = accept;
  $('ask').showModal();
  $('ask-cancel').focus();
  return new Promise((resolve) => (answer = resolve));
}
function reply(value) {
  const resolve = answer;
  answer = null;
  if ($('ask').open) $('ask').close();
  resolve?.(value);
}
// Pide el nombre de quien envía a revisión o aprueba. Devuelve el nombre o null.
const WHO_KEY = 'stark.industrial.editor.persona';
function who(title, text) {
  $('who-title').textContent = title;
  $('who-text').textContent = text;
  $('who-error').hidden = true;
  $('who-name').value = localStorage.getItem(WHO_KEY) ?? '';
  $('who').showModal();
  $('who-name').focus();
  return new Promise((resolve) => {
    const done = (value) => {
      $('who-form').onsubmit = $('who-cancel').onclick = $('who').onclose = null;
      if ($('who').open) $('who').close();
      resolve(value);
    };
    $('who-form').onsubmit = (e) => {
      e.preventDefault();
      const name = $('who-name').value.trim();
      if (!name) return;
      localStorage.setItem(WHO_KEY, name);
      done(name);
    };
    $('who-cancel').onclick = () => done(null);
    // El aviso de cierre anterior puede llegar con el diálogo ya abierto otra vez: no cuenta.
    $('who').onclose = () => !$('who').open && done(null);
  });
}
$('ask-save').addEventListener('click', () => reply('save'));
$('ask-ok').addEventListener('click', () => reply(true));
$('ask-cancel').addEventListener('click', () => reply(false));
$('ask').addEventListener('close', () => !$('ask').open && reply(false)); // el cierre puede llegar tarde, con otra pregunta ya abierta

// ---------- Cambios ----------

// Aplica un cambio si de verdad cambia algo. key agrupa lo que se deshace junto. Los
// textos automáticos se actualizan solos.
function change(apply, key = null, typing = false) {
  if (sim || play) return;
  const full = (p) => {
    const before = structuredClone(p);
    apply(p);
    refreshTexts(before, p);
  };
  const probe = structuredClone(project());
  full(probe);
  if (JSON.stringify(probe) === JSON.stringify(project())) return;
  history.push(edit(project(), full), key);
  commit(typing);
}

function commit(typing = false) {
  const saved = saveDraft(project());
  savedState(saved);
  if (!saved) status('No pude guardar el borrador: exporta el proyecto para no perderlo', true);
  render(typing);
}

function select(id) {
  selected = id;
  history.seal();
  render();
}

// ---------- Dibujo de los paneles ----------

function render(typing = false) {
  const p = project();
  const steps = p.secuencia.pasos;
  if (!steps.some((s) => s.id === selected)) selected = steps[0]?.id ?? null;
  problems = locateProblems(validateProject(p), steps);
  const broken = new Set(problems.map((x) => x.stepId));

  // Mientras se escribe en un panel no se vuelve a armar, para no mover el cursor.
  const busy = (node) => typing && node.contains(document.activeElement);
  renderSteps($('steps'), { project: p, selected, broken, select, change });
  const props = { project: p, selected, advanced, edit: (key, apply, live) => change(apply, key, live) };
  if (!busy($('props'))) renderStep($('props'), props);
  if (!busy($('pieces'))) renderPieces($('pieces'), props);
  if (!busy($('station'))) renderStation($('station'), props);
  renderTray();

  if (document.activeElement !== $('product')) $('product').value = p.secuencia.producto;
  const published = p.secuencia.estado === 'publicada';
  $('version').textContent = published ? `v${p.secuencia.version} publicada` : p.secuencia.estado === 'revision' ? `v${p.secuencia.version} en revisión` : `v${p.secuencia.version} borrador`;
  $('version').title = published ? `Al cambiarla se crea la v${p.secuencia.version + 1}` : '';
  $('version').classList.toggle('is-published', published);
  $('stats').textContent = `${steps.length} ${steps.length === 1 ? 'paso' : 'pasos'} · ${p.piezas.length} ${p.piezas.length === 1 ? 'pieza' : 'piezas'}`;
  $('count').textContent = steps.length ? `${steps.length}` : '';
  const index = steps.findIndex((s) => s.id === selected);
  $('props-title').textContent = index < 0 ? 'Propiedades' : `Paso ${index + 1} de ${steps.length}`;
  $('undo').disabled = !history.canUndo;
  $('redo').disabled = !history.canRedo;

  renderProblems();
  if (mapping?.activo) mapping.render(typing);
  else drawEditor();
}

function renderProblems() {
  const count = problems.length;
  $('problems-title').textContent = count ? `${count} ${count === 1 ? 'problema' : 'problemas'}` : 'Sin problemas';
  $('problems-title').classList.toggle('is-bad', count > 0);
  $('problems').replaceChildren(
    ...problems.map(({ text, stepId }) =>
      el('li', {}, button(text, () => {
        $('problems-box').open = false;
        if (stepId) return select(stepId);
        $('pieces-box').open = true;
        $('station-box').open = true;
      }))),
  );
  renderActions();
}

function renderActions() {
  const bad = problems.length > 0;
  const published = project().secuencia.estado === 'publicada';
  $('play').disabled = bad && !play;
  $('simulate').disabled = demo || (bad && !sim);
  $('to-table').disabled = bad;
  const state = project().secuencia.estado;
  $('publish').disabled = bad || published;
  $('publish').textContent = published ? 'Publicada' : state === 'revision' ? 'Aprobar y publicar' : needsApproval(project()) ? 'Enviar a revisión' : 'Publicar';
  $('demo').disabled = Boolean(sim || play);
}

function drawEditor() {
  if (sim || play) return;
  const p = project();
  const step = p.secuencia.pasos.find((s) => s.id === selected);
  paint(p, { selected, instruction: step?.instruccion.texto ?? '', guides, ghost, hover: hover?.id });
  placeFloat();
}

// El lienzo toma la resolución de la pantalla; las coordenadas siguen siendo de 0 a 1000.
function paint(p, view) {
  const height = p.estacion.alto * PX;
  const ratio = (100 / p.estacion.alto) + 'cqh';
  if (canvas.parentElement.style.getPropertyValue('--fit') !== ratio) canvas.parentElement.style.setProperty('--fit', ratio);
  canvas.style.aspectRatio = `${PX} / ${height}`; // el tamaño en pantalla no depende de la resolución
  const css = canvas.clientWidth || PX;
  const width = Math.round(css * (window.devicePixelRatio || 1));
  const pixels = Math.round((width * height) / PX);
  if (canvas.width !== width || canvas.height !== pixels) {
    canvas.width = width;
    canvas.height = pixels;
  }
  g.setTransform(width / PX, 0, 0, width / PX, 0, 0);
  draw(g, p, PX, { ...view, grid, unit: Math.min(1.8, Math.max(0.8, PX / css)) });
}
new ResizeObserver(() => requestAnimationFrame(drawEditor)).observe(canvas);
document.fonts?.ready.then(() => drawEditor());

// Las rutas de los contenedores se mueven solas: se redibuja con calma mientras se edita.
let lastIdle = 0;
function idle(t) {
  requestAnimationFrame(idle);
  if (sim || play || mapping?.activo || document.hidden || t - lastIdle < 50) return;
  lastIdle = t;
  const p = project();
  const step = p.secuencia.pasos.find((s) => s.id === selected);
  if (step?.tipo === 'colocar' && step.objetivo.contenedor) drawEditor();
}
requestAnimationFrame(idle);

const HINT = 'Arrastra piezas, contenedores y el botón LISTO. El imán alinea los destinos (Alt para soltar libre).';

// ---------- Barra flotante del paso elegido ----------

function placeFloat() {
  const box = $('float');
  const p = project();
  const step = p.secuencia.pasos.find((s) => s.id === selected);
  if (!step || drag || sim || play) {
    box.hidden = true;
    return;
  }
  const scale = canvas.clientWidth;
  const x = step.objetivo.x * scale;
  const y = step.objetivo.y * scale;
  box.hidden = false;
  const half = (step.tipo === 'colocar' ? 84 : 46);
  const part = p.piezas.find(piece => piece.id === step.objetivo.pieza);
  const angle = (step.objetivo.angulo ?? 0) * Math.PI / 180;
  const reach = part ? (Math.abs(Math.sin(angle)) * part.largoCm + Math.abs(Math.cos(angle)) * part.anchoCm) / 2 : 6;
  const offset = reach * scale / p.estacion.anchoCm + 11;
  const above = y - offset - 44;
  box.style.left = Math.max(half, Math.min(scale - half, x)) + 'px';
  box.style.top = Math.max(0, Math.min(canvas.clientHeight - 44, above < 0 ? y + offset : above)) + 'px';
  if (box.dataset.step === `${step.id}:${step.tipo}`) return;
  box.dataset.step = `${step.id}:${step.tipo}`;
  const tools = [];
  if (step.tipo === 'colocar') {
    tools.push(
      iconButton('turnLeft', 'Girar 90° a la izquierda (Mayús + R)', () => change((q) => rotateStep(q, selected, -90))),
      iconButton('turnRight', 'Girar 90° a la derecha (R)', () => change((q) => rotateStep(q, selected, 90))),
    );
  }
  tools.push(
    iconButton('copy', 'Duplicar (Ctrl + D)', duplicateSelected),
    iconButton('trash', 'Quitar (Supr)', removeSelected, { className: 'is-danger' }),
  );
  box.replaceChildren(...tools);
}

function duplicateSelected() {
  if (!selected) return;
  let id;
  change((p) => (id = duplicateStep(p, selected)));
  if (id) {
    change((p) => {
      const o = p.secuencia.pasos.find((s) => s.id === id).objetivo;
      Object.assign(o, clampPoint(p.estacion, o.x + 0.03, o.y + 0.03));
    }, null);
    select(id);
  }
}

function removeSelected() {
  if (!selected) return;
  let next;
  change((p) => (next = removeStep(p, selected)));
  select(next);
  status('Paso quitado. Ctrl + Z lo regresa.');
}

// ---------- Bandeja de piezas ----------

function renderTray() {
  const p = project();
  const tiles = p.piezas.map((piece) => {
    const tile = button('', () => {
      let id;
      change((q) => {
        const at = freeSpot(q);
        id = addPlaceStep(q, piece.id, at.x, at.y, selected);
      });
      select(id);
    }, { className: 'tile', draggable: true, title: `${piece.nombre}: arrástrala a la mesa o haz clic para agregarla` });
    const uses = p.secuencia.pasos.filter((s) => s.objetivo.pieza === piece.id).length;
    tile.append(
      pieceIcon(piece, 44, drawPieceIcon),
      el('strong', { textContent: piece.nombre }),
      el('small', { textContent: uses ? `En ${uses} ${uses === 1 ? 'paso' : 'pasos'}` : 'Sin usar' }),
      el('span', { className: 'tile-add' }, icon('plus')),
    );
    tile.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/stark-pieza', piece.id);
      e.dataTransfer.effectAllowed = 'copy';
      const img = el('canvas', { width: 1, height: 1 });
      e.dataTransfer.setDragImage(img, 0, 0);
    });
    tile.addEventListener('dragend', () => {
      ghost = null;
      guides = [];
      drawEditor();
    });
    return tile;
  });
  const add = button('', () => {
    $('pieces-box').open = true;
    $('pieces-box').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, { className: 'tile is-add', title: 'Agregar piezas' });
  add.append(icon('plus'), el('span', { textContent: 'Pieza' }));
  $('tray').replaceChildren(...tiles, add);
}

const pointerAt = (e) => {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left - canvas.clientLeft) / canvas.clientWidth, y: (e.clientY - r.top - canvas.clientTop) / canvas.clientWidth };
};

canvas.addEventListener('dragover', (e) => {
  if (!e.dataTransfer.types.includes('text/stark-pieza') || sim || play) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  const { x, y } = pointerAt(e);
  const p = project();
  // El id solo se puede leer al soltar: se muestra la pieza que se arrastra si se conoce.
  const id = dragPiece ?? p.piezas[0]?.id;
  const piece = p.piezas.find((q) => q.id === id);
  const at = e.altKey ? { ...clampPoint(p.estacion, x, y), guides: [] } : snap(p, x, y);
  guides = at.guides;
  ghost = piece ? { piece, x: at.x, y: at.y, angle: piece.largoCm < piece.anchoCm ? 90 : 0 } : null;
  drawEditor();
});
canvas.addEventListener('dragleave', () => {
  ghost = null;
  guides = [];
  drawEditor();
});
canvas.addEventListener('drop', (e) => {
  const pieceId = e.dataTransfer.getData('text/stark-pieza');
  if (!pieceId) return;
  e.preventDefault();
  const at = ghost ?? pointerAt(e);
  ghost = null;
  guides = [];
  let id;
  change((p) => (id = addPlaceStep(p, pieceId, at.x, at.y, selected)));
  select(id);
  canvas.focus();
});
// Qué pieza se arrastra (dragover no deja leer los datos).
let dragPiece = null;
$('tray').addEventListener('dragstart', (e) => {
  const tiles = [...$('tray').children];
  dragPiece = project().piezas[tiles.indexOf(e.target.closest('.tile'))]?.id ?? null;
});
$('tray').addEventListener('dragend', () => (dragPiece = null));

// ---------- Plano: arrastrar y girar ----------

const thingAt = (p, { kind, id }) =>
  kind === 'boton' ? p.estacion.boton
    : kind === 'contenedor' ? p.estacion.contenedores.find((b) => b.id === id)
      : p.secuencia.pasos.find((s) => s.id === id).objetivo;

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || play) return;
  canvas.setPointerCapture(e.pointerId);
  const { x, y } = pointerAt(e);
  if (sim) {
    sim.move(x, y);
    sim.press();
    simTouch = [x, y];
    return;
  }
  const hit = hitTest(project(), selected, x, y);
  if (!hit) return;
  if (hit.kind === 'paso' && hit.id !== selected) select(hit.id);
  const thing = thingAt(project(), hit);
  history.seal();
  drag = { hit, dx: thing.x - x, dy: thing.y - y };
  $('float').hidden = true;
});

canvas.addEventListener('pointermove', (e) => {
  const { x, y } = pointerAt(e);
  if (sim) return sim.move(x, y);
  if (play) return;
  if (!drag) {
    const hit = hitTest(project(), selected, x, y);
    canvas.style.cursor = hit ? (hit.kind === 'giro' ? 'crosshair' : 'grab') : 'default';
    if (hit?.id !== hover?.id) {
      hover = hit;
      drawEditor();
    }
    return;
  }
  canvas.style.cursor = 'grabbing';
  change((p) => {
    const thing = thingAt(p, drag.hit);
    if (drag.hit.kind === 'giro') {
      const degrees = Math.atan2(y - thing.y, x - thing.x) / RAD;
      const step = e.shiftKey ? 1 : 15;
      thing.angulo = ((Math.round(degrees / step) * step) % 360 + 360) % 360;
      guides = [];
    } else if (drag.hit.kind === 'paso' && !e.altKey) {
      const at = snap(p, x + drag.dx, y + drag.dy, { ignore: drag.hit.id });
      guides = at.guides;
      Object.assign(thing, { x: at.x, y: at.y });
    } else {
      guides = [];
      Object.assign(thing, clampPoint(p.estacion, x + drag.dx, y + drag.dy));
    }
  }, `drag-${drag.hit.id}`);
});

function endDrag() {
  drag = null;
  guides = [];
  history.seal();
  sim?.release();
  if (!sim && !play) drawEditor();
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('pointerleave', () => {
  sim?.leave();
  if (hover) {
    hover = null;
    drawEditor();
  }
});
canvas.addEventListener('wheel', (e) => {
  if (!sim) return;
  e.preventDefault();
  sim.turn(Math.max(-8, Math.min(8, e.deltaY * 0.15)));
}, { passive: false });

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', (e) => {
  if (sim) {
    const turn = { q: -10, e: 10 }[e.key.toLowerCase()];
    if (turn) sim.turn(turn);
    return;
  }
  const arrow = ARROWS[e.key];
  if (!arrow || !selected) return;
  e.preventDefault();
  change((p) => {
    const o = p.secuencia.pasos.find((s) => s.id === selected).objetivo;
    const d = (e.shiftKey ? 2 : 0.5) / p.estacion.anchoCm;
    Object.assign(o, clampPoint(p.estacion, o.x + arrow[0] * d, o.y + arrow[1] * d));
  }, `flechas-${selected}`);
});

// Atajos que no aplican mientras se escribe.
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
    if (sim) return stopSimulation();
    if (play) return stopPlay();
    closeMenus();
  }
  if (sim || play || mapping?.activo || typing() || document.querySelector('dialog[open]')) return;
  const key = e.key.toLowerCase();
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
    e.preventDefault();
    removeSelected();
  } else if ((e.ctrlKey || e.metaKey) && key === 'd') {
    e.preventDefault();
    duplicateSelected();
  } else if (key === 'r' && !e.ctrlKey && !e.metaKey && selected) {
    change((p) => rotateStep(p, selected, e.shiftKey ? -90 : 90));
  } else if (key === '?') $('help-dialog').showModal();
});

// ---------- Ver animación ----------

const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);

function timeline(p) {
  let at = 0;
  return p.secuencia.pasos.map((step, index) => {
    const length = step.tipo === 'colocar' ? 1100 : 800;
    const item = { step, index, start: at, length };
    at += length + 150;
    return item;
  });
}

function startPlay() {
  if (sim || play || !project().secuencia.pasos.length) return;
  play = { t0: performance.now(), items: timeline(project()) };
  document.body.classList.add('is-playing');
  showRunBar(false);
  $('float').hidden = true;
  renderActions();
  requestAnimationFrame(playFrame);
}

function stopPlay() {
  play = null;
  document.body.classList.remove('is-playing');
  hideRunBar();
  render();
}

function playFrame(now) {
  if (!play) return;
  const p = project();
  const t = now - play.t0;
  const items = play.items;
  const last = items.at(-1);
  if (t > last.start + last.length + 1200) return stopPlay();
  const item = [...items].reverse().find((x) => t >= x.start) ?? items[0];
  const k = Math.min(1, (t - item.start) / item.length);
  const { step } = item;
  const total = items.length;
  let flying = null;
  let pulse = 0;
  if (step.tipo === 'colocar') {
    const piece = p.piezas.find((x) => x.id === step.objetivo.pieza);
    const bin = p.estacion.contenedores.find((b) => b.id === step.objetivo.contenedor);
    const from = bin ?? { x: 0.02, y: step.objetivo.y };
    const fly = ease(Math.min(1, k / 0.8));
    if (piece && k < 1) {
      flying = {
        piece,
        x: from.x + (step.objetivo.x - from.x) * fly,
        y: from.y + (step.objetivo.y - from.y) * fly - Math.sin(fly * Math.PI) * 0.04,
        angle: (step.objetivo.angulo ?? 0) * fly,
      };
    }
  } else pulse = k;
  const finished = t > last.start + last.length;
  paint(p, {
    selected: finished ? null : step.id,
    instruction: finished ? 'Secuencia completa' : `Paso ${item.index + 1} de ${total}: ${step.instruccion.texto}`,
    note: finished ? `${total} pasos · ${p.secuencia.producto}` : '',
    tone: 'green',
    play: { index: finished ? total : item.index, flying, pulse },
  });
  requestAnimationFrame(playFrame);
}

$('play').addEventListener('click', () => {
  closeMenus();
  if (play) stopPlay();
  else startPlay();
});

// ---------- Simular ----------

// La barra de prueba ocupa el lugar de la bandeja; la simulación corre en esta ventana.
function showRunBar(simulation) {
  $('tray-box').hidden = true;
  $('run-bar').hidden = false;
  $('sim-bar').hidden = !simulation;
  $('sim-log').hidden = !simulation;
  $('run-exit').textContent = simulation ? 'Salir de la simulación' : 'Detener recorrido';
  for (const node of lockable()) node.inert = true;
}
function hideRunBar() {
  $('tray-box').hidden = false;
  $('run-bar').hidden = true;
  for (const node of lockable()) node.inert = false;
}
const lockable = () => [$('left'), $('right'), document.querySelector('.title'), $('undo'), $('redo'), $('file-menu'), $('wizard-open'), $('to-table'), $('publish'), $('project-open')];

function startSimulation() {
  if (demo || play) return;
  sim = createSimulation(structuredClone(project()));
  document.body.classList.add('is-simulating');
  showRunBar(true);
  $('float').hidden = true;
  $('simulate-label').textContent = 'Salir de la simulación';
  $('sim-log').replaceChildren();
  $('table-hint').textContent = 'El mouse es la mano: presionar es pellizcar; la rueda (o Q y E) gira. En los pasos con cámara, un clic deja la pieza; aparta el mouse para que la revise.';
  renderActions();
  canvas.focus();
  requestAnimationFrame(frame);
}

function stopSimulation() {
  sim = null;
  document.body.classList.remove('is-simulating');
  hideRunBar();
  $('simulate-label').textContent = 'Simular con mouse';
  $('table-hint').textContent = HINT;
  canvas.style.cursor = 'default';
  render();
}

function simLog(text, className = '') {
  $('sim-log').prepend(el('li', { textContent: text, className }));
  while ($('sim-log').children.length > 5) $('sim-log').lastChild.remove();
}

function report(events) {
  for (const e of events) {
    if (e.type === 'error') simLog(e.text, 'is-error');
    else if (e.type === 'done') simLog(`Paso ${e.index + 1} ${e.result === 'forzado' ? 'dado por bueno sin verificar' : 'completado'}`, 'is-done');
    else if (e.type === 'finished') simLog('Ensamble terminado', 'is-done');
  }
}

function frame(t) {
  if (!sim) return;
  report(sim.update(t));
  const { engine } = sim;
  pressSimulated(t);
  const step = engine.step;
  const total = project().secuencia.pasos.length;
  $('sim-evidence').hidden = !engine.controlPending;
  paint(project(), {
    selected: step?.id ?? null,
    instruction: step ? `Paso ${engine.index + 1} de ${total}: ${step.instruccion.texto}` : 'Ensamble terminado',
    note: step ? engine.view.error?.text || engine.view.hint || STEP_TYPES[step.tipo].label : 'Presiona Reiniciar para recorrerla otra vez.',
    tone: engine.view.error ? 'danger' : 'amber',
    sim: { pointer: sim.pointer, placed: sim.placed, progress: engine.view.progress },
  });
  paintMapped(t);
  requestAnimationFrame(frame);
}

// Lo dibujado y sus botones dentro de la simulación, con las mismas guardas que en la mesa.
const simButtons = crearBotones();
const simImages = crearImagenes(() => project().secuencia.recursos);
let simTouch = null;
let simStep = null;
function pressSimulated(t) {
  const { engine } = sim;
  const pointer = sim.pointer;
  const at = `${engine.record.id}:${engine.index}`;
  simButtons.entrar(at, t);
  if (simStep !== at) simImages.reiniciar();
  simStep = at;
  if (!engine.step) return;
  const fingers = [...(pointer?.down ? [[pointer.x, pointer.y]] : []), ...(simTouch ? [simTouch] : [])];
  simTouch = null;
  for (const b of simButtons.actualizar(engine.step, t, fingers)) {
    if (b.accion === 'anterior') return report(sim.back());
    if (b.accion === 'reiniciar') {
      sim.restart();
      simLog('Secuencia reiniciada: otra unidad desde el primer paso.');
      return;
    }
    if (b.accion !== 'avanzar') {
      simButtons.marcar(b);
      continue;
    }
    const problem = faltaConfirmar(simButtons.pendientes(engine.step)) || engine.buttonProblem();
    if (problem) simLog(problem, 'is-error');
    else return report(engine.confirmButton(t));
  }
}
function paintMapped(t) {
  const { engine } = sim;
  const drawn = proyectables(engine.step);
  if (!drawn.length) return;
  const p = project();
  g.save();
  // La proyección es luz: se ve sobre oscuro. Si el paso conserva su guía no se tapa; un borde
  // oscuro deja ver lo claro sobre el plano blanco.
  if (conGuia(engine.step)) {
    g.shadowColor = 'rgba(7,8,10,.75)';
    g.shadowBlur = 5;
  } else {
    g.fillStyle = '#07080a';
    g.fillRect(0, 0, PX, PX * p.estacion.alto);
  }
  dibujarMapeo(g, PX, drawn, { t, midiendo: Boolean(engine.view.alerta), anchoCm: p.estacion.anchoCm, inicio: simButtons.inicio, limpio: Boolean(p.secuencia.mapeoLimpio), imagen: simImages, botones: simButtons, avance: { hechos: engine.index, total: p.secuencia.pasos.length }, estado: engine.view.error ? 'error' : 'bien', progreso: engine.view.progress, alertaZona: engine.view.alerta });
  if (sim.forma) {
    g.fillStyle = 'rgba(201,139,74,.85)';
    g.beginPath();
    sim.forma.forEach(([x, y], i) => (i ? g.lineTo(x * PX, y * PX) : g.moveTo(x * PX, y * PX)));
    g.fill();
  }
  if (engine.view.alerta) dibujarAlerta(g, PX, p.estacion.alto, engine.view.alerta, { t });
  const at = sim.pointer;
  if (at) {
    g.strokeStyle = at.down ? '#ffb547' : '#ffffff';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(at.x * PX, at.y * PX, 12, 0, Math.PI * 2);
    g.stroke();
  }
  g.restore();
}

$('simulate').addEventListener('click', () => {
  closeMenus();
  if (sim) stopSimulation();
  else startSimulation();
});
$('run-exit').addEventListener('click', () => (sim ? stopSimulation() : stopPlay()));
$('sim-back').addEventListener('click', () => report(sim.back()));
$('sim-force').addEventListener('click', () => {
  const events = sim.force();
  if (!events.length && sim.engine.step) simLog(sim.engine.controlPending ? 'Falta la lectura del control de calidad: usa «Simular lectura»' : 'Este paso no se puede saltar', 'is-error');
  report(events);
});
// Lectura inventada para probar el paso sin el dispositivo; solo existe en este simulador.
$('sim-evidence').addEventListener('click', () => {
  const { engine } = sim;
  if (!engine.controlPending) return;
  const { ok, mensaje } = engine.acceptEvidence(syntheticEvidence(engine.step.control, { unitId: engine.record.id, index: engine.index, eventoId: crypto.randomUUID() }));
  simLog(`${mensaje} (simulado)`, ok ? 'is-done' : 'is-error');
});
$('sim-restart').addEventListener('click', () => {
  sim.restart();
  $('sim-log').replaceChildren();
});

// ---------- Demostrar en la mesa (fase 5) ----------
// La mesa recibe la estación y las piezas del borrador; cada pieza que se deja y se suelta
// vuelve como un paso «colocar» verificado por cámara, que se agrega aquí (y se deshace
// como cualquier cambio).

const connected = () => Boolean(mesa) && performance.now() - mesaAt < MESA_TIMEOUT_MS;
const command = (name, data = {}) => channel.send('command', { name, ...data, to: mesa.instance });

// ¿Se puede enseñar con las manos ahora? Si no, qué falta.
function readiness(pieces = project().piezas) {
  const no = (reason) => ({ ready: false, reason });
  if (!connected()) return no('Mesa sin conexión: ábrela desde el operador');
  if (mesa.phase !== 'run') return no('Presiona «Empezar» en la mesa');
  if (!mesa.calibration) return no('Calibra la mesa');
  if (mesa.mode !== 'simulado') {
    if (mesa.cameraLost) return no('La mesa perdió la cámara');
    if (!(mesa.sensor?.mesaCompleta ?? mesa.sensor?.background)) return no('Para enseñar piezas, captura la mesa completa vacía.');
    if (!pieces.some((p) => mesa.sensor.taught?.includes(p.id))) return no('Enseña al menos una pieza desde el operador');
  }
  return { ready: true, reason: mesa.mode === 'simulado' ? 'Mesa simulada lista' : 'Estación lista' };
}

let stationText = '';
function renderStationState() {
  const { ready, reason } = readiness();
  $('back').href = mesa?.mode === 'simulado' ? 'operador.html?simulado' : 'operador.html';
  if (reason !== stationText) {
    stationText = reason;
    $('station-state').textContent = $('station-state').title = reason;
  }
  $('station-state').classList.toggle('is-ready', ready);
  if (wizard.stage === 2 && $('wizard').open && readiness(chosenPieces()).ready !== wizard.ready) renderWizard();
}

function setDemo(active) {
  demo = active;
  clearTimeout(demoTimer);
  demoTimer = null;
  $('demo-label').textContent = active ? 'Terminar demostración' : 'Enseñar con las manos';
  $('demo').classList.toggle('is-on', active);
  renderActions();
}

function stopDemo() {
  if (!demo) return;
  if (connected()) command('demo-stop');
  setDemo(false);
  status('Demostración terminada.');
}

// Con una unidad en curso se pregunta antes de abandonarla (misma confirmación que al
// enviar). Si se cancela, la mesa no recibe nada y la unidad sigue íntegra.
function startDemo() {
  if (sim || play || demo || demoTimer) return; // demoTimer: ya hay una petición esperando respuesta
  return once(async () => {
    const p = project();
    if (!p.piezas.length) return status('Agrega primero las piezas (en Propiedades → Piezas).', true);
    if (!connected()) return status('La mesa no está conectada. Ábrela desde el operador, presiona «Empezar» y vuelve a intentar.', true);
    if (mesa.demo) return status('La mesa ya tiene una demostración en curso. Termínala antes de empezar otra.', true);
    let target;
    try {
      target = await tableTarget('Abandonar y enseñar', false, 'La mesa tiene una unidad empezada. Si empiezas a enseñar con las manos, esa unidad se abandona.');
    } catch (error) {
      return status(error.message, true);
    }
    if (target === false) return status('No se empezó la demostración: la mesa sigue con su unidad.');
    // Mientras se preguntaba, la mesa pudo cerrarse o empezar otra demostración.
    if (!target || !connected() || mesa.instance !== target.to) return status('La mesa cambió o se desconectó. Revisa la estación y vuelve a intentar.', true);
    if (mesa.demo) return status('La mesa ya tiene una demostración en curso. Termínala antes de empezar otra.', true);
    channel.send('command', { name: 'demo-start', estacion: p.estacion, piezas: p.piezas, ...target });
    status('Pidiendo a la mesa que empiece la demostración…');
    clearTimeout(demoTimer);
    demoTimer = setTimeout(() => {
      demoTimer = null;
      status('La mesa no respondió. Revisa que siga abierta y con «Empezar» y vuelve a intentar.', true);
    }, 2500);
  });
}

function onTableMessage(msg) {
  if (msg.type === 'state') {
    if (connected() && msg.instance !== mesa.instance) return;
    mesa = msg;
    mesaAt = performance.now();
    renderStationState();
    projector.refresh();
    return;
  }
  if (mesa && msg.instance && msg.instance !== mesa.instance) return;
  // La mesa puede rechazar lo enviado (por ejemplo, un borrador en producción).
  if (msg.type === 'command-result') {
    if (msg.name === 'load' && !projector.result(msg) && !msg.ok) status(`La mesa no aceptó la secuencia: ${msg.mensaje}`, true);
    return;
  }
  if (msg.type === 'bye') {
    mesa = null;
    if (demo) {
      setDemo(false);
      status('La mesa se cerró: demostración terminada.', true);
    }
    renderStationState();
  } else if (msg.type === 'demo') {
    if (msg.error) {
      // Con active: true la mesa rechazó otra petición pero sigue demostrando: no se corta
      // la demostración real; solo se deja de esperar la respuesta.
      if (msg.active) {
        clearTimeout(demoTimer);
        demoTimer = null;
        status(demo ? `La demostración sigue en curso: ${msg.error}` : `La mesa ya tiene una demostración en curso: ${msg.error}`, true);
      } else {
        setDemo(false);
        status(`La mesa no pudo empezar la demostración: ${msg.error}`, true);
      }
    } else if (msg.active !== demo) {
      setDemo(msg.active);
      status(msg.active ? 'Demostrando: arma la unidad en la mesa. Cada pieza que dejes y sueltes se vuelve un paso.' : 'Demostración terminada.');
    } else {
      clearTimeout(demoTimer);
      demoTimer = null;
    }
  } else if (msg.type === 'demo-step' && demo) {
    change((p) => {
      p.secuencia.pasos.push(msg.step);
      msg.step.instruccion.texto = autoText(msg.step, p);
    });
    select(msg.step.id);
    status(`Paso ${project().secuencia.pasos.length} creado por demostración: ${msg.step.instruccion.texto}.`);
  }
}

$('demo').addEventListener('click', () => (demo ? stopDemo() : startDemo()));
window.addEventListener('pagehide', () => demo && connected() && command('demo-stop'));
// El editor necesita saber si se puede enviar, incluso antes del primer cuadro.
channel.send('hello', { sync: true });
setInterval(renderStationState, 1000);

// ---------- Barra de arriba y de abajo ----------

$('product').addEventListener('input', (e) => change((p) => (p.secuencia.producto = e.target.value), 'producto', true));

function travel(move) {
  if (sim || play || !move()) return;
  commit();
}
$('undo').addEventListener('click', () => travel(history.undo));
$('redo').addEventListener('click', () => travel(history.redo));
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  if (typing() && document.activeElement !== $('product')) return; // deshacer del propio campo
  e.preventDefault();
  travel(key === 'y' || e.shiftKey ? history.redo : history.undo);
});

// Cambiar de proyecto se puede deshacer, así que no se pierde lo que había.
function open(next, message) {
  stopDemo();
  savePrevious(project());
  history.push(next);
  selected = next.secuencia.pasos[0]?.id ?? null;
  commit();
  status(`${message}. Ctrl + Z regresa a lo anterior.`);
  migrarMedios();
}

// Proyectos viejos o importados traen imágenes y videos incrustados: se pasan al almacén de medios
// (la versión guardada original no se toca). Avisa si faltan archivos en este navegador.
async function migrarMedios() {
  const antes = project();
  let r = { separados: 0 };
  try {
    // Una versión publicada no cambia: sus archivos siguen incrustados hasta que se edite.
    if (antes.secuencia.estado !== 'publicada') r = await separarMedios(antes);
  } catch (error) {
    return status(`No pude guardar aparte las imágenes y videos (${error.message}). Siguen dentro del proyecto.`, true);
  }
  if (r.separados) {
    if (project() !== antes) return migrarMedios();
    change((p) => (p.secuencia.recursos = r.proyecto.secuencia.recursos));
  }
  const faltan = await mediosFaltantes(project()).catch(() => []);
  if (faltan.length) status(`Faltan ${faltan.length} ${faltan.length === 1 ? 'imagen o video' : 'imágenes o videos'} en este navegador. Importa el JSON exportado desde el navegador donde se crearon.`, true);
}

// Si hay un borrador guardado con trabajo sin publicar, se pregunta antes de reemplazarlo.
async function canReplace() {
  const s = project().secuencia;
  if (!loadDraft() || s.estado === 'publicada') return true;
  return ask('¿Reemplazar el borrador?', `«${s.producto}» tiene ${s.pasos.length} ${s.pasos.length === 1 ? 'paso' : 'pasos'} sin publicar. Podrás recuperarlo con Deshacer mientras no cierres el editor.`, 'Reemplazar');
}

const menus = ['file-menu', 'try-menu', 'add-menu', 'problems-box'];
function closeMenus(except) {
  for (const id of menus) if ($(id) !== except) $(id).open = false;
}
document.addEventListener('click', (e) => closeMenus(e.target.closest?.('details')), true);

$('grid-toggle').addEventListener('click', () => {
  grid = !grid;
  $('grid-toggle').setAttribute('aria-pressed', String(grid));
  drawEditor();
});

$('new').addEventListener('click', async () => {
  closeMenus();
  if (!(await canReplace())) return;
  open(blankProject(project()), 'Secuencia en blanco, con las mismas piezas y mesa');
  if (mapping.activo) mapping.nombrar();
});
$('active-project').addEventListener('click', async () => {
  closeMenus();
  try {
    const next = readProject(await loadActiveProject());
    if (await canReplace()) open(next, 'Secuencia activa cargada');
  } catch (error) {
    status(error.message, true);
  }
});
$('example').addEventListener('click', async () => {
  closeMenus();
  const next = readProject(await example());
  if (await canReplace()) open(next, 'Ejemplo cargado');
});
// El JSON descargado lleva incrustados sus imágenes y videos: se abre en cualquier navegador.
$('export').addEventListener('click', async () => {
  closeMenus();
  let p;
  try {
    p = await incrustarMedios(project());
  } catch (error) {
    return status(`No pude exportar: ${error.message}.`, true);
  }
  const url = URL.createObjectURL(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }));
  el('a', { href: url, download: `${p.secuencia.id}-v${p.secuencia.version}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
});
$('import').addEventListener('click', () => {
  closeMenus();
  $('import-file').click();
});
$('import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const next = readProject((await separarMedios(JSON.parse(await file.text()))).proyecto);
    if (await canReplace()) open(next, `Importado «${file.name}»`);
  } catch (error) {
    status(`No pude importar «${file.name}»: ${error.message}`, true);
  }
});
$('help').addEventListener('click', () => {
  closeMenus();
  $('help-dialog').showModal();
});

// Si la mesa tiene una unidad empezada, se pregunta antes de reemplazarla. Devuelve null si
// no hay mesa conectada; si no, a quién mandar la orden (y qué unidad se aceptó perder).
async function tableTarget(accept, publishOnly = false, text = null) {
  if (!connected()) return null;
  const { instance, unitId, activeUnit } = mesa;
  if (!activeUnit) return { to: instance };
  const warning = text ?? (mesa.demo ? 'Cargar esta secuencia detendrá la demostración.' : 'Cargar esta secuencia abandonará la unidad en curso.');
  const ok = await ask('¿Reemplazar la unidad en curso?', warning + (publishOnly ? ' Elige «Solo publicar» para mantener la mesa como está.' : ''), accept, publishOnly);
  if (ok === 'save') return 'save';
  if (ok && (!connected() || mesa.instance !== instance || mesa.unitId !== unitId)) {
    throw new Error('La mesa cambió. Revisa la unidad y vuelve a intentarlo.');
  }
  return ok ? { to: instance, confirmedUnit: unitId } : false;
}
// La mesa abierta recarga el proyecto en uso.
const reloadTable = (p, target) => channel.send('command', { name: 'load', key: versionKey(p), ...target });

const projector = createProjector({
  project,
  table: () => (connected() ? mesa : null),
  ping: () => channel.send('hello', { sync: true }),
  tableTarget,
  save: saveProject,
  list: listProjects,
  send: (order) => channel.send('command', order),
  change,
  translate: (idioma) => translations.open(idioma),
});
const translations = createTranslationsPanel({ project, change, done: status });
createDraftPanel({
  project,
  add(apply, count) {
    let id;
    change((p) => (id = apply(p)));
    select(id);
    status(`${count} ${count === 1 ? 'paso agregado' : 'pasos agregados'} al borrador. Ctrl + Z los quita.`);
  },
  async create(apply) {
    if (!(await canReplace())) return false;
    const next = blankProject(project());
    apply(next);
    open(next, 'Secuencia creada desde el texto: ponle nombre arriba');
  },
});
for (const id of ['draft-open', 'translate-open', 'project-open']) $(id).addEventListener('click', () => closeMenus());

// ---------- Guardar ----------

// Guarda la versión que se edita sin cambiar cuál usa la mesa: la unidad en curso no se entera.
async function saveNow() {
  document.activeElement?.blur?.(); // termina lo que se estaba escribiendo
  const p = project();
  const kept = saveDraft(p);
  savedState(kept);
  const [problem, ...rest] = validateProject(p);
  if (problem) {
    return status(kept ? `Borrador guardado. Para poder proyectarlo falta: ${problem}${rest.length ? ` (y ${rest.length} más)` : ''}.` : 'No pude guardar el borrador: expórtalo para no perderlo.', !kept);
  }
  try {
    await saveProject(p, { activate: false });
    status(`Guardado: ${p.secuencia.producto} v${p.secuencia.version}. La mesa sigue con lo que tenía.`);
  } catch (error) {
    status(`No pude guardar la versión: ${error.message}${kept ? ' El borrador sí está guardado.' : ''}`, true);
  }
}
$('save').addEventListener('click', () => {
  closeMenus();
  saveNow();
});
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return;
  e.preventDefault();
  if (!document.querySelector('dialog[open]')) saveNow();
});

async function openStored(key) {
  const next = (await listProjects()).find((p) => versionKey(p) === key);
  if (!next) return status('Esa versión ya no está guardada.', true);
  try {
    const clean = readProject(next);
    if (await canReplace()) open(clean, `Abierto «${clean.secuencia.producto}» v${clean.secuencia.version}`);
  } catch (error) {
    status(`No pude abrirla: ${error.message}`, true);
  }
}

let sending = false;
async function once(action) {
  if (sending) return;
  sending = true;
  try {
    await action();
  } finally {
    sending = false;
  }
}

$('to-table').addEventListener('click', () => once(async () => {
  closeMenus();
  try {
    const target = await tableTarget('Reemplazar y enviar');
    if (target === false) return status('No se envió nada: la mesa sigue con su unidad.');
    const p = project();
    await saveProject(p);
    if (!target) return status('La mesa no está conectada. La secuencia quedó guardada y se cargará al abrirla.');
    reloadTable(p, target);
    status('Enviada a la mesa.');
  } catch (error) {
    status(error.message, true);
  }
}));

$('publish').addEventListener('click', () => once(async () => {
  try {
    const source = project();
    if (needsApproval(source) && source.secuencia.estado === 'borrador') {
      const name = await who('Enviar a revisión', 'Otra persona tendrá que aprobar esta versión para publicarla. Si cambias algo antes, vuelve a borrador.');
      if (!name) return status('Se canceló el envío a revisión.');
      const pending = requestReview(source, name);
      history.push(pending);
      commit();
      await audit('revisión', `${pending.secuencia.producto} v${pending.secuencia.version} enviada a revisión por ${name}`).catch(console.error);
      return status(`Enviada a revisión por ${name}. Falta que otra persona la apruebe.`);
    }
    let next;
    if (source.secuencia.estado === 'revision') {
      const name = await who('Aprobar y publicar', `Pidió la revisión ${source.secuencia.aprobacion?.solicito ?? 'otra persona'}. Quien la pidió no puede aprobarla.`);
      if (!name) return status('Se canceló la aprobación.');
      next = approve(source, name);
    } else next = publish(source);
    const target = await tableTarget('Publicar y reemplazar', true);
    if (target === false) return status('Se canceló la publicación.');
    // No sobrescribir ni siquiera un borrador que esté usando la mesa.
    if (target === 'save' && versionKey(next) === mesa?.projectKey) next.secuencia.version++;
    // Con la unidad en curso conservada, se publica sin cambiar la secuencia en uso.
    const options = target === 'save' ? { activate: false } : undefined;
    // Si ese número ya se publicó con otro contenido (por ejemplo, tras deshacer), sigue el próximo.
    for (let tries = 0; ; tries++) {
      try {
        await saveProject(next, options);
        break;
      } catch (error) {
        if (tries >= 50 || !error.message.includes('ya está publicada')) throw error;
        next.secuencia.version += 1;
      }
    }
    // Si el borrador cambió mientras se guardaba, se conserva lo nuevo.
    if (project() === source) {
      history.push(next);
      commit();
    }
    const v = next.secuencia.version;
    if (next.secuencia.aprobacion?.aprobo) await audit('aprobación', `${next.secuencia.producto} v${v} aprobada por ${next.secuencia.aprobacion.aprobo} (revisión pedida por ${next.secuencia.aprobacion.solicito})`).catch(console.error);
    if (target === 'save') status(`Versión ${v} publicada. La mesa sigue con su unidad.`);
    else if (!target) status(`Versión ${v} publicada. La mesa la cargará al abrirse.`);
    else {
      reloadTable(next, target);
      status(`Versión ${v} publicada y enviada a la mesa.`);
    }
  } catch (error) {
    status(`No pude publicar: ${error.message}`, true);
  }
}));

// ---------- Mapeo del paso ----------

mapping = crearMapeo({
  project, change, status,
  selected: () => selected,
  select,
  seal: () => history.seal(),
  preguntar: ask,
  rotos: () => new Set(problems.map((x) => x.stepId)),
  guardar: saveNow,
  async listarGuardadas(box) {
    const all = await listProjects().catch(() => []);
    box.replaceChildren(...all.map((p) => new Option(`${p.secuencia.producto} v${p.secuencia.version}${p.secuencia.estado === 'publicada' ? ' · publicada' : ''}`, versionKey(p))));
    if (!all.length) box.append(new Option('Nada guardado todavía', ''));
    $('map-stored-go').disabled = !all.length;
  },
  abrirGuardada: openStored,
  recuperar() {
    const previous = loadPrevious();
    if (!previous) return status('No hay un trabajo anterior que recuperar. El borrador actual se recupera solo al abrir el editor.');
    open(previous, 'Trabajo anterior recuperado');
  },
  antes() {
    if (sim) stopSimulation();
    if (play) stopPlay();
    $('map-stage').append($('status'));
  },
  alSalir() {
    document.querySelector('.stage-box').append($('status'));
    render();
  },
});
// Mapeo es la vista de entrada; el convencional queda en editor.html#convencional (o ?vista=convencional).
const VISTA_CONV = '#convencional';
const pideConvencional = () => location.hash === VISTA_CONV || /[?&]vista=convencional/.test(location.search);
function entrarMapeo() {
  if (location.hash === VISTA_CONV) window.history.replaceState(null, '', location.pathname + location.search);
  mapping.entrar();
}
function irConvencional() {
  mapping.salir();
  if (location.hash !== VISTA_CONV) window.history.replaceState(null, '', location.pathname + location.search + VISTA_CONV);
}
$('map-enter').addEventListener('click', entrarMapeo);
$('map-exit').addEventListener('click', irConvencional);

// ---------- Asistente: nueva secuencia en tres pasos ----------

const IDEAS = ['Soporte de motor', 'Caja de control', 'Kit de demostración', 'Tablero frontal'];
const START = {
  demo: { icon: 'hand', title: 'Enseñar con las manos', sub: 'Armas una unidad en la mesa y cada pieza que dejes se vuelve un paso.' },
  rapido: { icon: 'bolt', title: 'Creación rápida', sub: 'Un paso por pieza, en el orden que elegiste. Después los acomodas.' },
  mano: { icon: 'pencil', title: 'Diseñar desde cero', sub: 'Empiezas con la mesa vacía y arrastras cada pieza a su lugar.' },
};
const wizard = { stage: 0, name: '', order: [], start: null, pool: [], ready: false };
const chosenPieces = () => wizard.order.map((id) => wizard.pool.find((p) => p.id === id));

function openWizard() {
  if (sim || play) return;
  const own = project().piezas;
  wizard.pool = [...own, ...CATALOG.filter((c) => !own.some((p) => p.id === c.id))].map((p) => structuredClone(p));
  Object.assign(wizard, { stage: 0, name: '', order: [], start: null });
  renderWizard();
  $('wizard').showModal();
  setTimeout(() => $('wizard-name')?.focus(), 50);
}

function renderWizard() {
  const { stage } = wizard;
  $('wizard-dots').replaceChildren(...['Producto', 'Piezas', 'Proceso'].map((text, i) =>
    el('span', { className: i === stage ? 'is-on' : i < stage ? 'is-done' : '', textContent: `${i + 1} ${text}` })));
  const body = $('wizard-body');
  if (stage === 0) {
    $('wizard-title').textContent = '¿Qué vas a ensamblar?';
    $('wizard-sub').textContent = 'El nombre del producto aparece en la mesa y en los reportes.';
    const input = el('input', { id: 'wizard-name', className: 'big', value: wizard.name, placeholder: 'Por ejemplo: Soporte de motor', autocomplete: 'off' });
    input.addEventListener('input', () => {
      wizard.name = input.value;
      $('wizard-next').disabled = !wizard.name.trim();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('wizard-next').click();
      }
    });
    body.replaceChildren(input, el('div', { className: 'quick' }, ...IDEAS.map((idea) => button(idea, () => {
      input.value = wizard.name = idea;
      $('wizard-next').disabled = false;
      input.focus();
    }, { className: 'chip' }))));
  } else if (stage === 1) {
    $('wizard-title').textContent = 'Elige tus piezas';
    $('wizard-sub').textContent = 'Tócalas en el orden en que se ponen. El número es el orden.';
    body.replaceChildren(el('div', { className: 'pick-grid' }, ...wizard.pool.map((piece) => {
      const n = wizard.order.indexOf(piece.id);
      const b = button('', () => {
        wizard.order = n >= 0 ? wizard.order.filter((id) => id !== piece.id) : [...wizard.order, piece.id];
        renderWizard();
      }, { className: `pick${n >= 0 ? ' is-on' : ''}` });
      b.setAttribute('aria-pressed', String(n >= 0));
      b.append(pieceIcon(piece, 56, drawPieceIcon), el('strong', { textContent: piece.nombre }),
        el('small', { textContent: `${piece.largoCm} × ${piece.anchoCm} cm` }));
      if (n >= 0) b.append(el('span', { className: 'order', textContent: n + 1 }));
      return b;
    })));
  } else {
    const { ready, reason } = readiness(chosenPieces());
    wizard.ready = ready;
    // Mientras la persona no elija, se sugiere lo mejor para la estación de este momento.
    const current = wizard.start && (ready || wizard.start !== 'demo') ? wizard.start : ready ? 'demo' : 'rapido';
    $('wizard-title').textContent = '¿Cómo quieres enseñar el proceso?';
    $('wizard-sub').textContent = `${wizard.order.length} ${wizard.order.length === 1 ? 'pieza' : 'piezas'} para «${wizard.name.trim()}».${ready ? '' : ` Para enseñar con las manos: ${reason.toLowerCase()}.`}`;
    body.replaceChildren(el('div', { className: 'start-grid' }, ...Object.entries(START).map(([key, s]) => {
      const b = button('', () => {
        wizard.start = key;
        renderWizard();
      }, { className: `start${current === key ? ' is-on' : ''}` });
      b.setAttribute('aria-pressed', String(current === key));
      b.append(el('span', { className: 'start-icon' }, icon(s.icon)), el('strong', { textContent: s.title }), el('small', { textContent: s.sub }));
      if (key === 'demo') {
        b.disabled = !ready;
        b.append(el('em', { textContent: ready ? reason : 'Requiere preparar la mesa' }));
      }
      return b;
    })));
  }
  $('wizard-back').hidden = stage === 0;
  $('wizard-next').textContent = stage === 2 ? 'Crear secuencia' : 'Siguiente';
  $('wizard-next').disabled = (stage === 0 && !wizard.name.trim()) || (stage === 1 && !wizard.order.length);
}

async function finishWizard() {
  const start = wizard.start && (wizard.ready || wizard.start !== 'demo') ? wizard.start : wizard.ready ? 'demo' : 'rapido';
  const next = blankProject(project());
  next.secuencia.producto = wizard.name.trim();
  next.piezas = [];
  addPieces(next, chosenPieces());
  if (start === 'rapido') stepPerPiece(next, wizard.order);
  if (!(await canReplace())) return;
  $('wizard').close();
  // Enseñar con las manos y arrastrar piezas a la mesa solo existen en el convencional.
  if (start !== 'rapido' && mapping.activo) irConvencional();
  open(next, `«${next.secuencia.producto}» creada`);
  if (start === 'rapido') status(`«${next.secuencia.producto}» lista con ${next.secuencia.pasos.length} pasos. Arrastra cada pieza a su lugar o mira el recorrido.`);
  if (start === 'mano') status('Arrastra las piezas de la bandeja a la mesa, en orden.');
  if (start === 'demo') startDemo();
}

$('wizard-open').addEventListener('click', openWizard);
$('wizard-cancel').addEventListener('click', () => $('wizard').close());
$('wizard-back').addEventListener('click', () => {
  wizard.stage = Math.max(0, wizard.stage - 1);
  renderWizard();
});
$('wizard-next').addEventListener('click', () => {
  if ($('wizard-next').disabled) return;
  if (wizard.stage === 2) return finishWizard();
  wizard.stage += 1;
  renderWizard();
});

// ---------- Arranque ----------

window.addEventListener('hashchange', openFromHash);
function openFromHash() {
  if (location.hash === VISTA_CONV) return irConvencional();
  if (location.hash === '#mapeo') return entrarMapeo();
  if (location.hash !== '#nueva') return;
  window.history.replaceState(null, '', location.pathname + location.search);
  if (!pideConvencional()) mapping.entrar();
  if (!$('wizard').open) openWizard();
}

savedState(true);
$('table-hint').textContent = HINT;
renderAdd($('add'), { selected: () => selected, select, change });
const visualCard = button('', () => {
  $('add-menu').open = false;
  mapping.entrar();
  mapping.crearPaso();
}, { className: 'add-card', id: 'add-visual' });
visualCard.append(el('span', { className: 'type-glyph' }, icon('layers')), el('span', {}, el('strong', { textContent: 'Paso visual' }), el('small', { textContent: 'Dibujar lo que se proyecta, sin pieza' })));
$('add').append(visualCard);
render();
renderStationState();
if (!project().secuencia.pasos.length) status('Empieza con «Nueva secuencia» o arrastra una pieza a la mesa.');
if (!pideConvencional()) mapping.entrar();
openFromHash();
migrarMedios();
