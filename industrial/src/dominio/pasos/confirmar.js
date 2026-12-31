// Inspección visual: mantener el pellizco sobre el botón.
//
// objetivo: { x, y }
// Con una zona de detección (mapeo) lo termina solo la cámara: ver zona.js.
// Un paso visual con su propio botón «Avanzar» no tiene botón OK: lo termina confirmButton.

import { cmToTable } from '../unidades.js';
import { createButton, needsPosition } from './comun.js';
import { avanzaConBoton, elementosDe, zonaDe } from '../../mapeo/elementos.js';
import { problemasDeZona } from '../zona.js';
import { createZona } from './zona.js';
import { sinBotonOk } from './visual.js';

export const label = 'Inspección';
export function validate(step, ctx) {
  const problems = needsPosition(step);
  const zona = zonaDe(step);
  if (zona) {
    if (step.verificacion?.metodo !== 'camara') problems.push('la zona de detección no está conectada a la cámara');
    if (elementosDe(step).filter((e) => e.tipo === 'deteccion').length > 1) problems.push('solo puede tener una zona de detección');
    problems.push(...problemasDeZona(zona, ctx.station));
  } else if (step.verificacion?.zona) problems.push('le falta su zona de detección');
  return problems;
}

export function create(step, ctx) {
  const zona = zonaDe(step);
  if (zona) return createZona(zona, ctx);
  if (avanzaConBoton(step) || sinBotonOk(step)) return () => ({ progress: 0, hint: avanzaConBoton(step) ? 'Mantén el dedo sobre el botón proyectado' : '' });
  const button = createButton(step.objetivo, cmToTable(ctx.rules.buttonRadiusCm, ctx.station.anchoCm), ctx.rules.holdMs);
  return ({ t, hands }) => {
    const { pressed, progress } = button(t, hands);
    return pressed ? { done: 'persona' } : { progress, hint: 'Pellizca OK y sostén' };
  };
}
