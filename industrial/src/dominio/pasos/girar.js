// Apretar o girar: pellizcar sobre el punto y girar la mano. Comprueba el gesto, no que
// el tornillo haya quedado apretado.
//
// objetivo: { x, y, grados }  (+ horario, − antihorario)

import { RAD, cmToTable, wrap } from '../unidades.js';
import { error } from '../errores.js';
import { needsPosition } from './comun.js';

export const label = 'Apretar o girar';

export const validate = (step) => [...needsPosition(step), ...(step.objetivo?.grados ? [] : ['el giro no puede ser 0'])];

export function create(step, ctx) {
  const o = step.objetivo;
  const radius = cmToTable(ctx.rules.buttonRadiusCm, ctx.station.anchoCm);
  const goal = Math.abs(o.grados) * RAD;
  const sign = Math.sign(o.grados);
  let turned = 0;
  let last = null; // { id, angle } de la mano que está girando

  return ({ hands }) => {
    if (last && !hands.some((h) => h.id === last.id && h.pinching)) last = null;
    const hand = last
      ? hands.find((h) => h.id === last.id)
      : hands.find((h) => h.seen && h.pinching && Math.hypot(h.point[0] - o.x, h.point[1] - o.y) < radius);
    if (hand) {
      // Se acumula cuadro a cuadro: soltar y volver a pellizcar permite girar en partes.
      if (last) turned += wrap(hand.angle - last.angle) * sign;
      last = { id: hand.id, angle: hand.angle };
    }
    if (turned >= goal) return { done: 'gesto' };
    return {
      progress: Math.max(0, turned / goal),
      hint: 'Pellizca en el círculo y gira la mano',
      error: turned < -25 * RAD ? error('giro', `Vas al revés: gira en sentido ${sign > 0 ? 'horario' : 'antihorario'}`) : null,
    };
  };
}
