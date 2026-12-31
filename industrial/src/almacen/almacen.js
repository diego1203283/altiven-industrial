// Lo que se guarda en este navegador (IndexedDB): proyectos, por secuencia y versión, el
// registro de cada unidad armada y lo aprendido de las piezas en cada estación. No se sube nada a ningún lado.

import { validateProject, versionKey } from '../dominio/modelo.js';
import { nextEntry } from '../dominio/auditoria.js';
import { cleanRules, expiredRuns, NO_LIMIT } from '../dominio/retencion.js';

const ACTIVE = 'stark.industrial.activo';
const EXAMPLE = new URL('../../ejemplos/soporte-motor.json', import.meta.url);

let database = null;
function open() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('stark-industrial', 3);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (event.oldVersion < 1) {
        db.createObjectStore('proyectos', { keyPath: 'key' });
        db.createObjectStore('ejecuciones', { keyPath: 'id' });
      }
      if (event.oldVersion < 2) db.createObjectStore('aprendizaje', { keyPath: 'estacion' });
      if (event.oldVersion < 3) db.createObjectStore('auditoria', { keyPath: 'n' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function run(store, mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

// activate: false guarda la versión sin cambiar cuál es el proyecto en uso.
export async function saveProject(project, { activate = true } = {}) {
  const problems = validateProject(project);
  if (problems.length) throw new Error(problems[0]);
  const key = versionKey(project);
  const stored = (await run('proyectos', 'readonly', (s) => s.get(key)))?.project;
  if (stored?.secuencia.estado === 'publicada' && JSON.stringify(stored) !== JSON.stringify(project)) {
    throw new Error(`La versión ${project.secuencia.version} ya está publicada y no se puede cambiar. Sube el número de versión.`);
  }
  await run('proyectos', 'readwrite', (s) => s.put({ key, project }));
  const changed = !stored || JSON.stringify(stored) !== JSON.stringify(project);
  if (changed) {
    const estado = project.secuencia.estado;
    await audit(estado === 'publicada' ? 'publicar' : 'guardar', `${project.secuencia.producto} v${project.secuencia.version} (${estado})`).catch(console.error);
  }
  if (activate) localStorage.setItem(ACTIVE, key);
}

// Todas las versiones guardadas en este navegador, como proyectos completos.
export async function listProjects() {
  const all = await run('proyectos', 'readonly', (s) => s.getAll());
  return all.map((entry) => entry?.project).filter(Boolean);
}

// El proyecto en uso; si no hay ninguno, el de ejemplo. key: el que acaba de guardar otra
// ventana. Conviene pasarlo: localStorage puede tardar en verse cambiado en otra ventana y
// el aviso por el canal llegar antes.
export async function loadActiveProject(key = localStorage.getItem(ACTIVE)) {
  const stored = key ? (await run('proyectos', 'readonly', (s) => s.get(key)))?.project : null;
  return stored ?? (await fetch(EXAMPLE)).json();
}

export const saveRun = async (record) => {
  await run('ejecuciones', 'readwrite', (s) => s.put(structuredClone(record)));
  // Solo si la persona configuró un límite. Por defecto no se borra nada.
  const rules = getRetention();
  if (rules.dias || rules.unidades) await applyRetention(rules).catch(console.error);
};

// Conservación del historial: sin límite hasta que la persona lo configure.
const RETENTION = 'stark.industrial.retencion';
export function getRetention() {
  try {
    return cleanRules(JSON.parse(localStorage.getItem(RETENTION)));
  } catch {
    return { ...NO_LIMIT };
  }
}
export function setRetention(rules) {
  const clean = cleanRules(rules);
  localStorage.setItem(RETENTION, JSON.stringify(clean));
  return clean;
}
// Qué se borraría con estas reglas, sin borrar nada.
export const previewRetention = async (rules = getRetention()) => expiredRuns(await listRuns(), rules);
export async function applyRetention(rules = getRetention()) {
  const ids = await previewRetention(rules);
  if (!ids.length) return 0;
  const db = await open();
  await new Promise((resolve, reject) => {
    const tx = db.transaction('ejecuciones', 'readwrite');
    for (const id of ids) tx.objectStore('ejecuciones').delete(id);
    tx.oncomplete = resolve;
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
  await audit('conservación', `Se borraron ${ids.length} unidades del historial (límite: ${rules.dias ? `${rules.dias} días` : 'sin límite de días'}, ${rules.unidades ? `${rules.unidades} unidades` : 'sin límite de unidades'})`).catch(console.error);
  return ids.length;
}
export async function listRuns() {
  const all = await run('ejecuciones', 'readonly', (s) => s.getAll());
  return all.sort((a, b) => (a.inicio ?? 0) - (b.inicio ?? 0));
}

// Lo aprendido en una estación: { estacion, piezas: { id: rasgos }, luz: { image, mask } }.
// luz es la mesa vacía con la que se enseñó: sirve para compensar los cambios de luz.
export const saveLearning = (record) => run('aprendizaje', 'readwrite', (s) => s.put(record));
export const loadLearning = async (estacion) => (await run('aprendizaje', 'readonly', (s) => s.get(estacion))) ?? { estacion, piezas: {}, luz: null };

// Bitácora de cambios (ver dominio/auditoria.js). Solo se agrega: nada la borra. Si otra
// ventana agregó una entrada al mismo tiempo, add() falla y se reintenta con la nueva última.
export const listAudit = async () => (await run('auditoria', 'readonly', (s) => s.getAll())).sort((a, b) => a.n - b.n);
export async function audit(accion, detalle) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const last = (await listAudit()).at(-1);
    const entry = await nextEntry(last, accion, detalle);
    try {
      return await run('auditoria', 'readwrite', (s) => s.add(entry));
    } catch {
      /* otra ventana ganó el turno: reintentar */
    }
  }
  throw new Error('No se pudo registrar en la bitácora');
}
