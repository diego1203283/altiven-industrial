// Instrucciones escritas solas a partir del paso. Mientras la persona no reescriba el
// texto, se actualizan cuando cambia la pieza, el ángulo o el giro.

import { STEP_TYPES } from '../dominio/pasos/index.js';
import { tableToCm } from '../dominio/unidades.js';

const elongated = (piece) => piece && piece.largoCm / piece.anchoCm > 1.2;

export function orientation(piece, degrees) {
  if (!elongated(piece)) return '';
  const a = (((Math.round(degrees ?? 0) % 180) + 180) % 180);
  if (a === 0) return 'en horizontal';
  if (a === 90) return 'en vertical';
  return `inclinada ${a > 90 ? 180 - a : a}°`;
}

export function turnAmount(degrees) {
  const n = Math.abs(degrees ?? 0);
  return { 90: 'un cuarto de vuelta', 180: 'media vuelta', 360: 'una vuelta completa', 720: 'dos vueltas' }[n] ?? `${n}°`;
}

// La pieza colocada antes, más cercana al punto del paso (para nombrarla al girar).
function pieceUnder(project, step) {
  const steps = project.secuencia.pasos;
  const before = steps.slice(0, steps.indexOf(step)).filter((s) => s.tipo === 'colocar').reverse();
  const near = before.find((s) => tableToCm(Math.hypot(s.objetivo.x - step.objetivo.x, s.objetivo.y - step.objetivo.y), project.estacion.anchoCm) < 8);
  return near ? project.piezas.find((p) => p.id === near.objetivo.pieza) : null;
}

export function autoText(step, project) {
  const o = step.objetivo ?? {};
  if (step.tipo === 'colocar') {
    const piece = project.piezas.find((p) => p.id === o.pieza);
    if (!piece) return 'Coloca la pieza';
    return [`Coloca «${piece.nombre}»`, orientation(piece, o.angulo)].filter(Boolean).join(' ');
  }
  if (step.tipo === 'girar') {
    const piece = pieceUnder(project, step);
    const way = (o.grados ?? 0) < 0 ? 'a la izquierda' : 'a la derecha';
    return `${piece ? `Aprieta «${piece.nombre}»` : 'Gira'}: ${turnAmount(o.grados)} ${way}`;
  }
  if (step.tipo === 'confirmar') return 'Revisa el ensamble y pellizca OK';
  return STEP_TYPES[step.tipo]?.label ?? '';
}

const isAuto = (step, project) => {
  const text = step.instruccion?.texto ?? '';
  return text === autoText(step, project) || text === STEP_TYPES[step.tipo]?.label;
};

// Tras un cambio: los pasos con texto automático (y que el cambio no reescribió) se
// actualizan. Modifica `after`.
export function refreshTexts(before, after) {
  for (const step of after.secuencia.pasos) {
    const old = before.secuencia.pasos.find((s) => s.id === step.id);
    if (!old || old.instruccion?.texto !== step.instruccion?.texto) continue;
    if (!isAuto(old, before)) continue;
    step.instruccion.texto = autoText(step, after);
  }
}
