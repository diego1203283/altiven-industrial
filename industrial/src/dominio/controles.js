// Controles de calidad de un paso: una lectura de un dispositivo que hace falta ADEMÁS de lo
// que ya verifica el paso. Sin DOM ni conexiones: aquí solo se decide si una lectura cumple.
//
// paso.control (opcional):
//   { tipo: 'codigo'|'par'|'plc'|'profundidad'|'vision'|'luz', dispositivo,
//     esperado?, min?, max?, zona? }
//   codigo, plc, luz    el valor es igual a `esperado`
//   par, profundidad    el valor (Nm, mm) está entre `min` y `max`, incluidos
//   vision              la etiqueta es `esperado` y la confianza (0..1) llega a `min`
//   zona                si se define, la lectura tiene que venir de esa zona
//
// evidencia: { unitId, index, tipo, dispositivo, valor, zona?, confianza?, simulado?, eventoId }

import { validateProject, needsApproval } from './modelo.js';

const TEXT = 'texto';
const RANGE = 'rango';
const LABEL = 'etiqueta';

export const CONTROL_TYPES = {
  codigo: { label: 'Código', rule: TEXT },
  par: { label: 'Par de apriete', rule: RANGE, unit: 'Nm' },
  plc: { label: 'Señal de PLC', rule: TEXT },
  profundidad: { label: 'Profundidad', rule: RANGE, unit: 'mm' },
  vision: { label: 'Visión', rule: LABEL },
  luz: { label: 'Sensor de luz', rule: TEXT },
};

const typeOf = (control) => (Object.hasOwn(CONTROL_TYPES, control?.tipo ?? '') ? CONTROL_TYPES[control.tipo] : null);
const filled = (v) => typeof v === 'string' && v.trim() !== '';
const absent = (v) => v === undefined || v === null || v === '';

// Texto comparable de una lectura, o null si no hay dato. Un PLC puede mandar 0, 1 o true.
function asText(v) {
  if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return String(v);
  return filled(v) ? v.trim() : null;
}

// Número de una lectura, o null. Number('') y Number(null) valen 0: un dato vacío pasaría por
// una medición. Tampoco se acepta la coma, porque «1,250» puede ser 1.25 o 1250.
function asNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string' || !/^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(v.trim())) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export const hasControl = (step) => step?.control !== undefined && step?.control !== null;

// Problemas de definición, en palabras para la persona.
export function controlProblems(step) {
  if (!hasControl(step)) return [];
  const c = step.control;
  const type = typeOf(c);
  if (!type) return ['el tipo de control de calidad es desconocido'];
  const name = type.label.toLowerCase();
  const problems = [];
  if (!filled(c.dispositivo)) problems.push(`el control de ${name} no dice qué dispositivo lo mide`);
  if (type.rule !== RANGE && !filled(c.esperado)) problems.push(`el control de ${name} no tiene el valor esperado`);
  if (type.rule === RANGE) {
    if (!Number.isFinite(c.min) || !Number.isFinite(c.max)) problems.push(`el control de ${name} necesita mínimo y máximo en ${type.unit}`);
    else if (c.min > c.max) problems.push(`el control de ${name} tiene el mínimo mayor que el máximo`);
    else if (c.tipo === 'par' && c.min < 0) problems.push('el par mínimo no puede ser negativo');
  }
  if (type.rule === LABEL && !(Number.isFinite(c.min) && c.min >= 0 && c.min <= 1)) problems.push('el control de visión necesita una confianza mínima entre 0 y 1');
  if (!absent(c.zona) && !filled(c.zona)) problems.push(`la zona del control de ${name} no es válida`);
  if (c.avanzaSolo !== undefined && c.avanzaSolo !== true) problems.push('«avanzar solo» no es válido');
  if (c.avanzaSolo === true && (c.tipo !== 'plc' || (step.tipo !== undefined && step.tipo !== 'confirmar') || step.mapeo?.elementos?.some((e) => e.tipo === 'deteccion'))) problems.push('solo un paso de inspección sin zona de detección puede avanzar solo con una señal del PLC');
  return problems;
}

// Qué falta, para la guía de la mesa.
export function controlHint(control) {
  const type = typeOf(control);
  if (!type) return 'El control de calidad de este paso está mal definido';
  const target = type.rule === RANGE ? `${control.min} a ${control.max} ${type.unit}` : control.esperado;
  return `Falta ${type.label.toLowerCase()}: ${target} (${control.dispositivo}${absent(control.zona) ? '' : `, zona ${control.zona}`})`;
}

// Si la lectura es de este control: mismo tipo, dispositivo y zona. '' o por qué no.
export function mismatch(control, evidence) {
  if (controlProblems({ control }).length) return 'El control de calidad de este paso está mal definido';
  if (evidence.tipo !== control.tipo) return `Este paso espera ${CONTROL_TYPES[control.tipo].label.toLowerCase()}, no esa lectura`;
  if (asText(evidence.dispositivo) !== control.dispositivo.trim()) return `La lectura no viene de «${control.dispositivo}»`;
  if (!absent(control.zona) && asText(evidence.zona) !== control.zona.trim()) return `La lectura no es de la zona «${control.zona}»`;
  return '';
}

// Compara una lectura que ya es de este control. { ok, mensaje, valor, confianza? }
export function evaluate(control, evidence) {
  const type = CONTROL_TYPES[control.tipo];
  if (type.rule === RANGE) {
    const valor = asNumber(evidence.valor);
    if (valor === null) return { ok: false, mensaje: `${type.label}: la lectura no trae un número`, valor };
    const ok = valor >= control.min && valor <= control.max;
    const range = `${control.min} a ${control.max} ${type.unit}`;
    return { ok, mensaje: ok ? `${type.label} correcto: ${valor} ${type.unit}` : `${type.label} fuera de rango: ${valor} ${type.unit}, va de ${range}`, valor };
  }
  const valor = asText(evidence.valor);
  if (valor === null) return { ok: false, mensaje: `${type.label}: la lectura llegó vacía`, valor };
  const same = valor === control.esperado.trim();
  const wrong = `${type.label}: se leyó «${valor}», va «${control.esperado.trim()}»`;
  if (type.rule === TEXT) return { ok: same, mensaje: same ? `${type.label} correcto: ${valor}` : wrong, valor };
  const confianza = asNumber(evidence.confianza);
  if (confianza === null || confianza < 0 || confianza > 1) return { ok: false, mensaje: 'Visión: la lectura no trae una confianza entre 0 y 1', valor, confianza: null };
  if (!same) return { ok: false, mensaje: wrong, valor, confianza };
  const ok = confianza >= control.min;
  return { ok, mensaje: ok ? `Visión correcta: ${valor}` : `Visión: confianza ${confianza}, hace falta ${control.min}`, valor, confianza };
}

// '' si el proyecto se puede usar en producción, o la explicación de por qué no.
export function productionProblem(project) {
  const [problem] = validateProject(project);
  if (problem) return problem;
  const { estado, aprobacion } = project.secuencia;
  if (estado !== 'publicada') return 'Producción solo usa versiones publicadas. Publica esta secuencia o usa el modo de prueba.';
  if (!needsApproval(project)) return '';
  const { solicito, aprobo, horaAprobacion } = aprobacion ?? {};
  if (!filled(solicito) || !filled(aprobo) || !Number.isFinite(horaAprobacion)) return 'Esta secuencia exige aprobación y no consta quién la aprobó.';
  if (solicito.trim().toLowerCase() === aprobo.trim().toLowerCase()) return 'Quien envió la secuencia a revisión no puede ser quien la aprobó.';
  return '';
}
