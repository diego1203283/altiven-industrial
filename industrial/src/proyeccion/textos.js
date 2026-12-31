// Textos que se proyectan. La instrucción sale del proyecto (traducciones por idioma); las
// frases de la guía están en español e inglés. Otro idioma usa la guía en español.

import { STEP_TYPES } from '../dominio/pasos/index.js';
import { controlHint } from '../dominio/controles.js';

export function instructionText(step, idioma = 'es') {
  const all = step?.instruccion?.traducciones;
  const from = step?.instruccion?.traduccionesDe; // original que se tradujo, si el editor lo anotó
  for (const key of [idioma, String(idioma).split('-')[0]]) {
    const text = all && Object.hasOwn(all, key) ? all[key] : null;
    // Una traducción de un texto que ya cambió sería una orden equivocada: mejor el original.
    const stale = from && Object.hasOwn(from, key) && from[key] !== step.instruccion.texto;
    if (typeof text === 'string' && text.trim() && !stale) return text;
  }
  return step?.instruccion?.texto ?? '';
}

const ES = {
  part: 'la pieza',
  take: (part, bin) => `Toma «${part}» del contenedor ${bin}`,
  drop: (part) => `Deja «${part}» dentro del contorno cian`,
  turnHand: (deg, right) => `Pellizca en el círculo y gira ${deg}° en sentido ${right ? 'horario' : 'antihorario'}`,
  manualPlace: (part, bin) => `Toma «${part}»${bin ? ` de ${bin}` : ''} y déjala dentro del contorno cian`,
  manualTurn: (deg, right) => `Gira ${deg}° en sentido ${right ? 'horario' : 'antihorario'}, como marca la flecha`,
  manualCheck: 'Revisa la zona marcada',
  confirm: 'Al terminar: Espacio, Enter o Confirmar en el operador',
  needsCamera: 'Este paso pide verificación por cámara: no se puede confirmar en modo manual.',
  at: (zone) => ` en ${zone}`,
  control: {
    codigo: (c) => `Falta leer el código ${c.esperado ?? ''}`,
    par: (c) => `Falta el par de apriete: de ${c.min} a ${c.max} Nm`,
    plc: (c) => `Falta la señal del PLC: ${c.esperado ?? ''}`,
    profundidad: (c) => `Falta medir la profundidad: de ${c.min} a ${c.max} mm`,
    vision: (c) => `Falta la inspección de visión: ${c.esperado ?? ''}`,
    luz: (c) => `Falta la señal de luz: ${c.esperado ?? ''}`,
  },
  device: (name) => ` (${name})`,
  next: 'Presiona R para la siguiente unidad.',
  finished: 'Ensamble terminado',
};

const EN = {
  part: 'the part',
  take: (part, bin) => `Take “${part}” from bin ${bin}`,
  drop: (part) => `Place “${part}” inside the cyan outline`,
  turnHand: (deg, right) => `Pinch in the circle and turn ${deg}° ${right ? 'clockwise' : 'counterclockwise'}`,
  manualPlace: (part, bin) => `Take “${part}”${bin ? ` from ${bin}` : ''} and place it inside the cyan outline`,
  manualTurn: (deg, right) => `Turn ${deg}° ${right ? 'clockwise' : 'counterclockwise'}, following the arrow`,
  manualCheck: 'Check the marked area',
  confirm: 'When done: Space, Enter or Confirm on the operator screen',
  needsCamera: 'This step requires camera verification: it cannot be confirmed in manual mode.',
  at: (zone) => ` at ${zone}`,
  control: {
    codigo: (c) => `Waiting for code ${c.esperado ?? ''}`,
    par: (c) => `Waiting for torque: ${c.min} to ${c.max} Nm`,
    plc: (c) => `Waiting for PLC signal: ${c.esperado ?? ''}`,
    profundidad: (c) => `Waiting for depth: ${c.min} to ${c.max} mm`,
    vision: (c) => `Waiting for vision inspection: ${c.esperado ?? ''}`,
    luz: (c) => `Waiting for light signal: ${c.esperado ?? ''}`,
  },
  device: (name) => ` (${name})`,
  next: 'Press R for the next unit.',
  finished: 'Assembly complete',
};

export const textsFor = (idioma = 'es') => (String(idioma).split('-')[0] === 'en' ? EN : ES);

// Lo que falta para cumplir el control del paso.
export function controlText(control, idioma) {
  const t = textsFor(idioma);
  const text = t.control[control?.tipo]?.(control);
  if (!text) return '';
  return `${text.trim()}${control.zona ? t.at(control.zona) : ''}${control.dispositivo ? t.device(control.dispositivo) : ''}`;
}

// Ayuda del paso cuando no hay error ni aviso. state: engine.view.
export function helpText(project, step, state, { idioma = 'es', manual = false, controlPending = false } = {}) {
  const t = textsFor(idioma);
  const o = step.objetivo ?? {};
  const part = project.piezas.find((x) => x.id === o.pieza)?.nombre ?? t.part;
  const bin = project.estacion.contenedores.find((b) => b.id === o.contenedor);
  const right = o.grados > 0;
  const degrees = Math.abs(o.grados);
  if (manual) {
    const action = step.tipo === 'colocar' ? t.manualPlace(part, bin?.nombre) : step.tipo === 'girar' ? t.manualTurn(degrees, right) : t.manualCheck;
    if (step.verificacion?.metodo === 'camara') return `${action}. ${t.needsCamera}`;
    return `${action}. ${controlPending ? controlText(step.control, idioma) : t.confirm}`;
  }
  const pending = controlPending ? controlText(step.control, idioma) : '';
  // El motor agrega a su pista la del control; aquí se dice aparte, en el idioma de la guía.
  const hint = pending ? (state.hint ?? '').split(' · ').filter((x) => x !== controlHint(step.control)).join(' · ') : state.hint;
  const base = () => {
    if (hint) return hint;
    if (step.tipo === 'colocar') return bin && !state.picked ? t.take(part, bin.nombre) : t.drop(part);
    if (step.tipo === 'girar') return t.turnHand(degrees, right);
    return STEP_TYPES[step.tipo]?.label ?? '';
  };
  return [pending, base()].filter(Boolean).join('. ');
}
