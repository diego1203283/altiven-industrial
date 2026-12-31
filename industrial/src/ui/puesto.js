// Reglas del puesto del operador, sin DOM (se prueban en pruebas/puesto.mjs): modo de la mesa,
// entorno, dirección con la que se abre y textos de cada situación.

import { forVariant } from '../dominio/variantes.js';
import { CONTROL_TYPES } from '../dominio/controles.js';

export const MODES = {
  camara: { label: 'Con cámara', start: 'Iniciar ensamblaje', pill: 'En curso' },
  manual: { label: 'Proyector sin cámara', start: 'Proyectar sin cámara', pill: 'Sin cámara · confirma la persona' },
  simulado: { label: 'Simulación', start: 'Iniciar simulación', pill: 'Simulación' },
};
export const ENVIRONMENTS = { prueba: 'Ensayo', produccion: 'Producción' };

// Una mesa anterior no manda entorno: cuenta como ensayo, nunca como producción.
export const environmentOf = (s) => (s?.entorno === 'produccion' ? 'produccion' : 'prueba');
export const modeOf = (s) => (Object.hasOwn(MODES, s?.mode ?? '') ? s.mode : 'camara');

// Producción nunca es simulación, aunque la dirección traiga los dos.
export function readPlace(search) {
  const q = new URLSearchParams(search);
  const entorno = q.has('produccion') ? 'produccion' : 'prueba';
  const mode = q.has('simulado') && entorno === 'prueba' ? 'simulado' : q.has('manual') ? 'manual' : 'camara';
  return { mode, entorno };
}

// '?simulado', '?manual&produccion&proyecto=…'. La mesa ya sabe leer el proyecto activo; la clave
// se manda salvo en la simulación simple, que conserva su dirección de siempre.
export function placeSearch({ mode, entorno, key = null, variante = null }) {
  const parts = [];
  if (mode !== 'camara') parts.push(mode);
  if (entorno === 'produccion') parts.push('produccion');
  if (key && (mode !== 'simulado' || variante)) parts.push('proyecto=' + encodeURIComponent(key));
  if (variante) parts.push('variante=' + encodeURIComponent(variante));
  return parts.length ? '?' + parts.join('&') : '';
}

// Números de los pasos que solo puede dar por buenos la cámara.
export const cameraSteps = (project, variante) => forVariant(project, variante || null).secuencia.pasos
  .flatMap((step, i) => (step.verificacion?.metodo === 'camara' ? [i + 1] : []));

// Piezas distintas que de verdad usa la variante.
export const usedParts = (project, variante) => new Set(forVariant(project, variante || null).secuencia.pasos
  .map((step) => step.objetivo?.pieza).filter(Boolean)).size;

// Qué se puede hacer con el paso en una mesa sin cámara: 'confirmar', 'control', 'camara' o null.
export function manualStatus(s) {
  if (!s || s.mode !== 'manual' || s.phase !== 'run' || s.demo || s.index >= s.pasos.length) return null;
  if (s.method === 'camara') return 'camara';
  return s.controlPending ? 'control' : 'confirmar';
}

// «Par de apriete 2.4 Nm (simulado)»
export function evidenceText(e) {
  if (!e || e.valor === undefined || e.valor === null) return '';
  const type = Object.hasOwn(CONTROL_TYPES, e.tipo ?? '') ? CONTROL_TYPES[e.tipo] : null;
  return [type?.label ?? 'Lectura', String(e.valor), type?.unit, e.simulado && '(simulado)'].filter(Boolean).join(' ');
}
