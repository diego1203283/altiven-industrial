// Motion: sigue cada mano entre cuadros (le da un número fijo) y suaviza sus puntos.
//
// Entrada: un cuadro de Vision o del simulador
//   { t, width, height, hands: [{ landmarks: 21 × { x, y, z }, world?, handedness, score }] }
// Salida: lista de manos seguidas
//   { id, label, handedness, score, seen, lastSeen, width, height,
//     image: 21 × [x, y] en píxeles de la cámara (para medir el pellizco sin deformarlo),
//     table: 21 × [x, y] en unidades de mesa (para agarrar y dibujar),
//     shape: 21 × [x, y, z] la forma de la mano en 3D (para los dedos, ver dedos.js) }
//   shape son los puntos en metros que da MediaPipe (world) si los hay; si no, los de la
//   imagen con su profundidad z. Solo importan las proporciones, no la escala.
//   seen = false si la mano no apareció en este cuadro pero sigue dentro del margen
//   CONFIG.lostGraceMs (MediaPipe a veces pierde la mano uno o dos cuadros).
//   label = 1 o 2, el número que ve la gente ("Mano 1"). id es interno y nunca se repite.
//
// Suavizado: filtro One Euro (Casiez y otros, 2012). Con la mano quieta filtra fuerte (no
// tiembla); al moverla rápido filtra poco (no se queda atrás). Ajustes en CONFIG.filter.

import { CONFIG } from './config.js';
import { dist } from './geom.js';

const alphaFor = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

// Filtro de un conjunto de puntos que se mueve junto (una mano). La velocidad se mide en
// tamaños de palma por segundo, así funciona igual en píxeles, en unidades de mesa o en
// metros, y a cualquier distancia de la cámara.
export function createPointsFilter(options = CONFIG.filter) {
  let value = null;
  let speed = 0; // palmas por segundo, suavizada
  let lastT = null;
  return {
    get value() {
      return value;
    },
    update(points, t) {
      if (!value || lastT === null || t <= lastT || value[0].length !== points[0].length) {
        value = points.map((p) => [...p]);
        lastT = t;
        speed = 0;
        return value;
      }
      const dt = Math.min(0.2, (t - lastT) / 1000);
      lastT = t;
      const palm = dist(points[0], points[9]) || 1;
      // Velocidad: cuánto se movió la muñeca y la base del medio, en palmas por segundo.
      const moved = (dist(points[0], value[0]) + dist(points[9], value[9])) / 2 / palm / dt;
      speed += alphaFor(options.dCutoff, dt) * (moved - speed);
      const a = alphaFor(options.minCutoff + options.beta * speed, dt);
      value = points.map((p, i) => p.map((v, k) => value[i][k] + a * (v - value[i][k])));
      return value;
    },
  };
}

export function createMotion() {
  let tracks = [];
  let nextId = 1;

  function update(frame, toTable) {
    const now = frame.t;
    const incoming = frame.hands.map((hand) => ({
      handedness: hand.handedness,
      score: hand.score,
      image: hand.landmarks.map((p) => [p.x * frame.width, p.y * frame.height]),
      table: hand.landmarks.map((p) => toTable(p.x, p.y)),
      shape: hand.world?.length === 21
        ? hand.world.map((p) => [p.x, p.y, p.z])
        : hand.landmarks.map((p) => [p.x * frame.width, p.y * frame.height, (p.z ?? 0) * frame.width]),
    }));

    // Empareja cada mano detectada con la mano seguida más cercana (por la muñeca).
    const pairs = [];
    incoming.forEach((hand, i) => {
      for (const track of tracks) pairs.push({ i, track, d: dist(hand.table[0], track.table[0]) });
    });
    pairs.sort((a, b) => a.d - b.d);

    const usedHands = new Set();
    const usedTracks = new Set();
    for (const { i, track, d } of pairs) {
      if (d > CONFIG.matchDistance || usedHands.has(i) || usedTracks.has(track.id)) continue;
      usedHands.add(i);
      usedTracks.add(track.id);
      const hand = incoming[i];
      track.image = track.filters.image.update(hand.image, now);
      track.table = track.filters.table.update(hand.table, now);
      track.shape = track.filters.shape.update(hand.shape, now);
      track.handedness = hand.handedness;
      track.score = hand.score;
      track.seen = true;
      track.lastSeen = now;
    }

    for (const track of tracks) if (!usedTracks.has(track.id)) track.seen = false;
    tracks = tracks.filter((track) => track.seen || now - track.lastSeen <= CONFIG.lostGraceMs);

    incoming.forEach((hand, i) => {
      if (usedHands.has(i)) return;
      const filters = { image: createPointsFilter(), table: createPointsFilter(), shape: createPointsFilter() };
      for (const key of ['image', 'table', 'shape']) filters[key].update(hand[key], now);
      tracks.push({ id: nextId++, label: freeLabel(), ...hand, filters, seen: true, lastSeen: now });
    });

    for (const track of tracks) {
      track.width = frame.width;
      track.height = frame.height;
    }
    return tracks;
  }

  // El número más bajo que no esté en uso: así casi siempre se ven "Mano 1" y "Mano 2".
  function freeLabel() {
    const used = new Set(tracks.map((t) => t.label));
    let label = 1;
    while (used.has(label)) label++;
    return label;
  }

  return {
    update,
    reset() {
      tracks = [];
    },
  };
}
