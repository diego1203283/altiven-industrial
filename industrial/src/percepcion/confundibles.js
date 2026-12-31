// Sin marcadores, dos piezas casi iguales en color, tamaño y forma no se pueden distinguir.
// Esto las señala al enseñarlas, para cambiarlas antes y no descubrirlo en producción.

import { distance } from './detectores/color-forma.js';

// Pares de piezas aprendidas en los que una podría pasar por la otra. Con distancia ≤ 2,
// una mancha a medio camino entra en la tolerancia de las dos.
export function confundibles(aprendido, tolerancia) {
  const ids = Object.keys(aprendido);
  return ids.flatMap((a, i) => ids.slice(i + 1).filter((b) => distance(aprendido[a], aprendido[b], tolerancia) <= 2).map((b) => [a, b]));
}
