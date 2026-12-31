// Dedos: qué dedos están estirados, qué postura hace la mano y qué dedo toca el pulgar.
//
// Trabaja con la forma 3D de la mano (track.shape, ver motion.js). Los ángulos de las
// articulaciones no cambian con la distancia ni con el ángulo de la cámara; por eso no se
// usa la imagen plana, donde un dedo que apunta hacia la cámara parece doblado.
//
// Puntos de MediaPipe: 0 muñeca; pulgar 1-4; índice 5-8; medio 9-12; anular 13-16;
// meñique 17-20 (base, dos articulaciones y punta).
//
// Salida de update(shape, t):
//   { dedos: { pulgar, indice, medio, anular, menique } (true = estirado),
//     estirados: cuántos,
//     pose: 'palma' | 'puno' | 'senalar' | 'dos' | 'tres' | 'cuatro' | 'pulgar' |
//           'meñique' | 'cuernos' | 'otra'   (estable: sostenida CONFIG.fingers.poseMs),
//     poseStarted: la postura cambió en este cuadro,
//     toque: dedo cuya punta toca la punta del pulgar ('indice' … 'menique') o null,
//     toqueStarted: empezó a tocar en este cuadro }

import { CONFIG } from './config.js';

export const FINGERS = ['pulgar', 'indice', 'medio', 'anular', 'menique'];
export const FINGER_NAMES = { pulgar: 'pulgar', indice: 'índice', medio: 'medio', anular: 'anular', menique: 'meñique' };
export const POSE_NAMES = {
  palma: 'mano abierta',
  puno: 'puño',
  senalar: 'señalar',
  dos: 'dos dedos',
  tres: 'tres dedos',
  cuatro: 'cuatro dedos',
  pulgar: 'pulgar arriba',
  meñique: 'meñique',
  cuernos: 'índice y meñique',
  otra: 'otra',
};
const BASE = { indice: 5, medio: 9, anular: 13, menique: 17 };
const TIP = { pulgar: 4, indice: 8, medio: 12, anular: 16, menique: 20 };

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], (a[2] ?? 0) - (b[2] ?? 0)];
const len = (v) => Math.hypot(v[0], v[1], v[2]);
export const dist3 = (a, b) => len(sub(a, b));
function angle(u, v) {
  const d = len(u) * len(v);
  if (!d) return 0;
  const c = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / d;
  return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
}

// Cuánto se dobla un dedo: la suma de los ángulos entre sus huesos, en grados. 0 = recto.
export function bend(shape, finger) {
  if (finger === 'pulgar') {
    const [a, b, c, d] = [1, 2, 3, 4].map((i) => shape[i]);
    return angle(sub(b, a), sub(c, b)) + angle(sub(c, b), sub(d, c));
  }
  const m = BASE[finger];
  const chain = [shape[0], shape[m], shape[m + 1], shape[m + 2], shape[m + 3]];
  let total = 0;
  for (let i = 1; i < chain.length - 1; i++) total += angle(sub(chain[i], chain[i - 1]), sub(chain[i + 1], chain[i]));
  return total;
}

export const palmLength = (shape) => dist3(shape[0], shape[9]) || 1;

// Postura a partir de los dedos estirados. El pulgar solo cuenta en «palma», «puño» y
// «pulgar»: en las demás da igual, porque es el dedo que peor se ve desde arriba.
export function poseOf(d) {
  const four = ['indice', 'medio', 'anular', 'menique'].map((f) => d[f]);
  const n = four.filter(Boolean).length;
  const is = (...pattern) => pattern.every((v, i) => v === four[i]);
  if (n === 4) return d.pulgar ? 'palma' : 'cuatro';
  if (n === 0) return d.pulgar ? 'pulgar' : 'puno';
  if (is(true, false, false, false)) return 'senalar';
  if (is(true, true, false, false)) return 'dos';
  if (is(true, true, true, false)) return 'tres';
  if (is(false, false, false, true)) return 'meñique';
  if (is(true, false, false, true)) return 'cuernos';
  return 'otra';
}

export function createFingers(options = CONFIG.fingers) {
  const state = { dedos: null, toque: null, pose: null, candidate: null, since: 0 };

  function update(shape, t) {
    const palm = palmLength(shape);
    const previous = state.dedos;
    const dedos = {};
    for (const f of FINGERS) {
      const [straight, bent] = f === 'pulgar' ? [options.thumbStraight, options.thumbBent] : [options.straight, options.bent];
      let b = bend(shape, f);
      // El pulgar recto pero pegado a la palma (cruzado sobre ella) no está estirado.
      if (f === 'pulgar' && dist3(shape[4], shape[5]) / palm < 0.35) b = Math.max(b, bent + 1);
      if (b < straight) dedos[f] = true;
      else if (b > bent) dedos[f] = false;
      else dedos[f] = previous ? previous[f] : b < (straight + bent) / 2;
    }
    state.dedos = dedos;

    // Toque: la punta de algún dedo contra la del pulgar. Se suelta más lejos (release).
    const ratios = FINGERS.slice(1).map((f) => [f, dist3(shape[4], shape[TIP[f]]) / palm]);
    const held = state.toque && ratios.find(([f]) => f === state.toque)[1] < options.release;
    const closest = ratios.reduce((a, b) => (b[1] < a[1] ? b : a));
    const toque = held ? state.toque : closest[1] < options.touch ? closest[0] : null;
    const toqueStarted = Boolean(toque) && toque !== state.toque;
    state.toque = toque;

    // La postura cambia solo después de sostenerla un momento.
    const seen = poseOf(dedos);
    if (seen !== state.candidate) {
      state.candidate = seen;
      state.since = t;
    }
    let poseStarted = false;
    if (state.pose !== seen && (state.pose === null || t - state.since >= options.poseMs)) {
      state.pose = seen;
      poseStarted = true;
    }
    return {
      dedos,
      estirados: FINGERS.filter((f) => dedos[f]).length,
      pose: state.pose,
      poseStarted,
      toque,
      toqueStarted,
    };
  }

  return { update };
}

// Texto corto para los paneles: «puño», «señalar · 1 dedo», «pulgar toca medio».
export function describeFingers(f) {
  if (!f) return '';
  if (f.toque) return `pulgar toca ${FINGER_NAMES[f.toque]}`;
  const pose = POSE_NAMES[f.pose] ?? '';
  return `${pose} · ${f.estirados} ${f.estirados === 1 ? 'dedo' : 'dedos'}`;
}

// Versión compacta para mandar por el canal (BroadcastChannel copia objetos).
export const compactFingers = (f) =>
  f && { dedos: FINGERS.map((x) => (f.dedos[x] ? 1 : 0)), estirados: f.estirados, pose: f.pose, toque: f.toque };
