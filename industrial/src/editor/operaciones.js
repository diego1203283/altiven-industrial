// Cambios que el editor hace sobre un proyecto (ver dominio/modelo.js). Sin DOM.
// Las funciones add/remove/move modifican la copia que entrega edit().

import { SCHEMA, newVersion, backToDraft } from '../dominio/modelo.js';
import { STEP_TYPES } from '../dominio/pasos/index.js';
import { RULES } from '../dominio/reglas.js';
import { cmToTable } from '../dominio/unidades.js';
import { autoText } from './textos.js';
import { PRECISION } from './catalogo.js';
import { leerMapeo, crearElemento } from '../mapeo/elementos.js';
import { sincronizarZona } from '../dominio/zona.js';

// Una versión publicada no se modifica: el primer cambio crea la siguiente.
export function edit(project, change) {
  const next = project.secuencia.estado === 'publicada' ? newVersion(project) : project.secuencia.estado === 'revision' ? backToDraft(project) : structuredClone(project);
  change(next);
  next.secuencia.pasos.forEach(sincronizarZona);
  return next;
}

export const newId = (prefix) => `${prefix}-${Math.random().toString(36).slice(2, 8)}`;

const round = (v) => Math.round(v * 1000) / 1000;
export const clampPoint = (station, x, y) => ({
  x: round(Math.min(1, Math.max(0, x))),
  y: round(Math.min(station.alto, Math.max(0, y))),
});

function defaults(project, tipo) {
  const center = { x: 0.5, y: round(project.estacion.alto * 0.4) };
  if (tipo === 'colocar') {
    return {
      objetivo: { pieza: project.piezas[0]?.id ?? '', contenedor: project.estacion.contenedores[0]?.id ?? '', ...center, angulo: 0 },
      verificacion: { metodo: 'persona', tolCm: 2.5, tolGrados: 12, quietoMs: RULES.settleMs },
    };
  }
  if (tipo === 'girar') return { objetivo: { ...center, grados: 90 } };
  return { objetivo: { x: 0.72, y: center.y } };
}

export function addStep(project, tipo, after = null) {
  const step = {
    id: newId('s'),
    tipo,
    instruccion: { texto: STEP_TYPES[tipo].label, imagen: null },
    ...defaults(project, tipo),
    alFallar: { permiteForzar: true },
  };
  return insertStep(project, step, after);
}

function insertStep(project, step, after) {
  const steps = project.secuencia.pasos;
  const at = steps.findIndex((s) => s.id === after);
  steps.splice(at < 0 ? steps.length : at + 1, 0, step);
  step.instruccion.texto = autoText(step, project);
  return step.id;
}

// Paso que solo proyecta lo dibujado: no pide pieza ni contenedor. Es un «confirmar», así que
// reportes, operador y versiones anteriores del archivo lo entienden. Trae un botón para seguir.
export function addVisualStep(project, after = null) {
  const steps = project.secuencia.pasos;
  const names = new Set(steps.map((s) => s.instruccion?.texto));
  let n = 1;
  while (names.has(`Paso visual ${n}`)) n++;
  const { alto } = project.estacion;
  const boton = crearElemento('boton', 0.9, round(alto - 0.1), undefined, undefined, { texto: 'SIGUIENTE' });
  const step = {
    id: newId('s'),
    tipo: 'confirmar',
    instruccion: { texto: `Paso visual ${n}`, imagen: null },
    objetivo: { x: 0.9, y: round(alto - 0.1) },
    alFallar: { permiteForzar: true },
    mapeo: { visual: true, sinOk: true, elementos: [boton] },
  };
  const at = steps.findIndex((s) => s.id === after);
  steps.splice(at < 0 ? steps.length : at + 1, 0, step);
  return step.id;
}

// El contenedor de una pieza: el que ya usa en otro paso, o el primero libre.
export function binFor(project, pieceId) {
  const steps = project.secuencia.pasos.filter((s) => s.tipo === 'colocar' && s.objetivo.contenedor);
  const own = steps.find((s) => s.objetivo.pieza === pieceId);
  if (own) return own.objetivo.contenedor;
  const taken = new Set(steps.map((s) => s.objetivo.contenedor));
  return project.estacion.contenedores.find((b) => !taken.has(b.id))?.id ?? '';
}

// Paso «colocar» de una pieza en un punto (al soltarla desde la bandeja).
export function addPlaceStep(project, pieceId, x, y, after = null) {
  const piece = project.piezas.find((p) => p.id === pieceId);
  const step = {
    id: newId('s'),
    tipo: 'colocar',
    instruccion: { texto: '', imagen: null },
    objetivo: { pieza: pieceId, contenedor: binFor(project, pieceId), ...clampPoint(project.estacion, x, y), angulo: piece && piece.largoCm < piece.anchoCm ? 90 : 0 },
    verificacion: { metodo: 'persona', tolCm: 2.5, tolGrados: 12, quietoMs: RULES.settleMs },
    alFallar: { permiteForzar: true },
  };
  return insertStep(project, step, after);
}

// Un lugar libre cerca del centro de la zona de armado, para agregar con un clic.
export function freeSpot(project) {
  const used = project.secuencia.pasos.map((s) => s.objetivo);
  const gap = cmToTable(6, project.estacion.anchoCm);
  const cy = Math.min(0.3, project.estacion.alto * 0.45);
  for (let ring = 0; ring < 6; ring++) {
    for (let k = 0; k < Math.max(1, ring * 6); k++) {
      const a = (k / Math.max(1, ring * 6)) * Math.PI * 2;
      const p = { x: 0.5 + Math.cos(a) * ring * gap, y: cy + Math.sin(a) * ring * gap * 0.8 };
      if (!used.some((o) => Math.hypot(o.x - p.x, o.y - p.y) < gap * 0.9)) return clampPoint(project.estacion, p.x, p.y);
    }
  }
  return clampPoint(project.estacion, 0.5, cy);
}

export function rotateStep(project, stepId, degrees) {
  const step = project.secuencia.pasos.find((s) => s.id === stepId);
  if (step?.tipo !== 'colocar') return;
  step.objetivo.angulo = ((((step.objetivo.angulo ?? 0) + degrees) % 360) + 360) % 360;
}

export function setPrecision(project, stepId, level) {
  const step = project.secuencia.pasos.find((s) => s.id === stepId);
  const p = PRECISION[level];
  if (!p || !step?.verificacion) return;
  Object.assign(step.verificacion, { tolCm: p.tolCm, tolGrados: p.tolGrados });
}

// Agrega piezas (del catálogo u otras) sin repetir identificadores. Devuelve sus ids.
export function addPieces(project, pieces) {
  return pieces.map((piece) => {
    const existing = project.piezas.find((p) => p.id === piece.id);
    if (existing) return existing.id;
    const copy = { numero: '', ...structuredClone(piece), id: piece.id ?? newId('p') };
    project.piezas.push(copy);
    return copy.id;
  });
}

// Asistente: un paso por pieza, en el orden elegido, y una revisión al final. Agrega
// contenedores si faltan.
// Los destinos quedan en fila, uno junto a otro según su tamaño (sin encimarse), dentro
// de la zona central; si no caben, en varias filas.
export function stepPerPiece(project, pieceIds) {
  const n = pieceIds.length;
  const cy = Math.min(0.3, project.estacion.alto * 0.45);
  const cm = (v) => cmToTable(v, project.estacion.anchoCm);
  const gap = cm(4);
  const maxRow = 0.48;
  const size = (id) => {
    const piece = project.piezas.find((p) => p.id === id);
    const w = cm(piece?.largoCm ?? 10);
    const h = cm(piece?.anchoCm ?? 10);
    return piece && piece.largoCm < piece.anchoCm ? { w: h, h: w } : { w, h };
  };
  const rows = [];
  for (const id of pieceIds) {
    const { w, h } = size(id);
    const row = rows.at(-1);
    if (row && row.width + gap + w <= maxRow) {
      row.items.push({ id, w });
      row.width += gap + w;
      row.height = Math.max(row.height, h);
    } else rows.push({ items: [{ id, w }], width: w, height: h });
  }
  const total = rows.reduce((t, r) => t + r.height, 0) + gap * (rows.length - 1);
  let y = cy - total / 2;
  const at = new Map();
  for (const row of rows) {
    let x = 0.5 - row.width / 2;
    for (const item of row.items) {
      at.set(item.id, { x: x + item.w / 2, y: y + row.height / 2 });
      x += item.w + gap;
    }
    y += row.height + gap;
  }
  for (const id of pieceIds) {
    if (!binFor(project, id)) addBin(project);
    addPlaceStep(project, id, at.get(id).x, at.get(id).y);
  }
  if (n) addStep(project, 'confirmar');
}

// Cambiar de tipo conserva la instrucción y la posición.
export function setStepType(project, stepId, tipo) {
  const step = project.secuencia.pasos.find((s) => s.id === stepId);
  if (!step || step.tipo === tipo || !STEP_TYPES[tipo]) return;
  const next = defaults(project, tipo);
  const { x, y } = step.objetivo;
  Object.assign(next.objetivo, { x, y });
  const auto = [STEP_TYPES[step.tipo]?.label, autoText(step, project)].includes(step.instruccion.texto);
  delete step.verificacion;
  // Con pieza o giro ya no es un paso solo visual: vuelve a proyectarse su guía.
  if (step.mapeo?.visual) {
    delete step.mapeo.visual;
    step.mapeo.elementos = step.mapeo.elementos.filter((e) => e.tipo !== 'deteccion');
  }
  Object.assign(step, { tipo, ...next });
  if (auto) step.instruccion.texto = autoText(step, project);
}

export function moveStep(project, stepId, to) {
  const steps = project.secuencia.pasos;
  const from = steps.findIndex((s) => s.id === stepId);
  if (from < 0) return;
  const [step] = steps.splice(from, 1);
  steps.splice(Math.min(steps.length, Math.max(0, to)), 0, step);
}

export function duplicateStep(project, stepId) {
  const steps = project.secuencia.pasos;
  const at = steps.findIndex((s) => s.id === stepId);
  if (at < 0) return null;
  const copy = { ...structuredClone(steps[at]), id: newId('s') };
  steps.splice(at + 1, 0, copy);
  return copy.id;
}

// Devuelve el id del paso que queda elegido.
export function removeStep(project, stepId) {
  const steps = project.secuencia.pasos;
  const at = steps.findIndex((s) => s.id === stepId);
  if (at < 0) return stepId;
  steps.splice(at, 1);
  return steps[Math.min(at, steps.length - 1)]?.id ?? null;
}

export function addPiece(project) {
  const n = project.piezas.length + 1;
  const piece = { id: newId('p'), nombre: `Pieza ${n}`, numero: '', forma: 'rect', largoCm: 8, anchoCm: 5, color: '#e0b020' };
  project.piezas.push(piece);
  return piece.id;
}

export const stepsUsingPiece = (project, id) => project.secuencia.pasos.filter((s) => s.objetivo.pieza === id).length;
export const stepsUsingBin = (project, id) => project.secuencia.pasos.filter((s) => s.objetivo.contenedor === id).length;

export function removePiece(project, id) {
  project.piezas = project.piezas.filter((p) => p.id !== id);
}

const BIN_SLOTS = [[0.13, 0.12], [0.13, 0.3], [0.87, 0.12], [0.87, 0.3], [0.13, 0.46], [0.87, 0.46], [0.33, 0.1], [0.67, 0.1]];

export function addBin(project) {
  const list = project.estacion.contenedores;
  const names = new Set(list.map((b) => b.nombre));
  let n = 1;
  while (names.has(`B${n}`)) n++;
  const free = BIN_SLOTS.find(([x, y]) => !list.some((b) => Math.abs(b.x - x) < 0.15 && Math.abs(b.y - y) < 0.12)) ?? [0.87, 0.12 + ((n - 1) % 3) * 0.17];
  const bin = { id: newId('c'), nombre: `B${n}`, x: free[0], y: round(Math.min(free[1], project.estacion.alto - 0.08)), w: 0.2, h: 0.15 };
  list.push(bin);
  return bin.id;
}

export function removeBin(project, id) {
  project.estacion.contenedores = project.estacion.contenedores.filter((b) => b.id !== id);
}

export function blankProject(base) {
  return {
    formato: 'stark-industrial',
    schema: SCHEMA,
    estacion: structuredClone(base.estacion),
    piezas: structuredClone(base.piezas),
    secuencia: { id: newId('sec'), producto: 'Producto nuevo', version: 1, estado: 'borrador', pasos: [] },
  };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Para importar: acepta un borrador incompleto, pero no un archivo que rompería el editor.
export function readProject(data) {
  if (data?.formato !== 'stark-industrial') throw new Error('No es un proyecto de Altiven Industrial');
  if (data.schema > SCHEMA) throw new Error('Es de una versión más nueva de Altiven Industrial');
  const { estacion, piezas, secuencia } = data;
  const lists = [estacion?.contenedores, piezas, secuencia?.pasos];
  if (!lists.every((list) => Array.isArray(list) && list.every(isObject))) {
    throw new Error('Le falta la estación, las piezas o la secuencia');
  }
  const project = structuredClone(data);
  project.estacion.alto ??= 0.625;
  project.estacion.boton ??= { x: 0.88, y: 0.4 };
  project.secuencia.id ||= newId('sec');
  project.secuencia.version ||= 1;
  project.secuencia.estado = ['publicada', 'revision'].includes(project.secuencia.estado) ? project.secuencia.estado : 'borrador';
  for (const step of project.secuencia.pasos) {
    step.id ||= newId('s');
    step.objetivo ??= {};
    step.instruccion ??= { texto: '', imagen: null };
    step.alFallar ??= { permiteForzar: true };
    if (step.tipo === 'colocar') step.verificacion ??= { metodo: 'persona', tolCm: 2.5, tolGrados: 12, quietoMs: RULES.settleMs };
  }
  leerMapeo(project).secuencia.pasos.forEach(sincronizarZona);
  return project;
}

// Separa «Paso 3: …» para poder saltar al paso y marcarlo en la lista.
export function locateProblems(problems, steps) {
  return problems.map((text) => {
    const found = /^Paso (\d+):/.exec(text);
    return { text, stepId: found ? (steps[Number(found[1]) - 1]?.id ?? null) : null };
  });
}
