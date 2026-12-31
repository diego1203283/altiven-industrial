// Control de calidad de un paso en el editor: valores iniciales, campos y una lectura de
// ensayo. Las reglas y la validación son las de dominio/controles.js. Sin DOM.

import { CONTROL_TYPES } from '../dominio/controles.js';

const byRange = (tipo) => CONTROL_TYPES[tipo]?.rule === 'rango';

// Cambia el tipo conservando lo que sigue teniendo sentido. '' quita el control.
export function setControlType(step, tipo) {
  if (!tipo) {
    delete step.control;
    return;
  }
  if (!Object.hasOwn(CONTROL_TYPES, tipo) || step.control?.tipo === tipo) return;
  const old = step.control ?? {};
  const next = { tipo, dispositivo: old.dispositivo ?? '' };
  if (!byRange(tipo)) next.esperado = old.esperado ?? '';
  if (tipo === 'vision') next.min = 0.8;
  if (old.zona) next.zona = old.zona;
  step.control = next; // par y profundidad quedan sin rango: lo tiene que escribir la persona
}

const TEXTS = {
  codigo: 'Código esperado',
  plc: 'Valor esperado de la señal',
  luz: 'Estado esperado del sensor',
  vision: 'Etiqueta esperada',
};

// Campos que necesita cada tipo: [{ name, label, number? }]
export function controlFields(control) {
  const { unit } = CONTROL_TYPES[control.tipo] ?? {};
  const fields = [{ name: 'dispositivo', label: 'Dispositivo que lo mide' }];
  if (byRange(control.tipo)) fields.push({ name: 'min', label: `Mínimo (${unit})`, number: true }, { name: 'max', label: `Máximo (${unit})`, number: true });
  else fields.push({ name: 'esperado', label: TEXTS[control.tipo] ?? 'Valor esperado' });
  if (control.tipo === 'vision') fields.push({ name: 'min', label: 'Confianza mínima (0 a 1)', number: true });
  fields.push({ name: 'zona', label: 'Zona (opcional)' });
  return fields;
}

export function setControlField(step, name, value) {
  if (!step.control) return;
  if (name === 'zona' && !String(value).trim()) delete step.control.zona;
  else step.control[name] = value;
}

export function controlSummary(control) {
  const type = CONTROL_TYPES[control?.tipo];
  if (!type) return '';
  const target = type.rule === 'rango' ? `${control.min ?? '?'} a ${control.max ?? '?'} ${type.unit}` : control.esperado || '?';
  return `${type.label}: ${target}`;
}

// Lectura inventada que cumple, solo para el simulador del editor. Va marcada como simulada
// y el motor la rechaza en producción.
export function syntheticEvidence(control, { unitId, index, eventoId }) {
  return {
    unitId, index, eventoId, tipo: control.tipo, dispositivo: control.dispositivo, simulado: true,
    valor: byRange(control.tipo) ? (control.min + control.max) / 2 : control.esperado,
    ...(control.zona && { zona: control.zona }),
    ...(control.tipo === 'vision' && { confianza: 1 }),
  };
}
