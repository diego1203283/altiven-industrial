// Colocar una pieza: tomarla de su contenedor y dejarla en el destino.
//
// verificacion.metodo
//   'persona'  la persona confirma con el botón proyectado (no comprueba la posición)
//   'camara'   se comprueba pieza, posición y giro con lo que detecta la cámara
//
// detections: lo que cambió en la mesa desde que empezó el paso,
//   [{ partId | null, x, y, angle, emptyLike }]

import { RAD, distance, axisDiff, inside, cmToTable, tableToCm } from '../unidades.js';
import { error, SENSOR_PROBLEMS } from '../errores.js';
import { createTimers, createButton, needsPosition } from './comun.js';

export const label = 'Colocar pieza';

export function validate(step, ctx) {
  const o = step.objetivo ?? {};
  const v = step.verificacion ?? {};
  const problems = needsPosition(step);
  if (!ctx.part(o.pieza)) problems.push('falta elegir la pieza');
  if (o.contenedor && !ctx.bin(o.contenedor)) problems.push('el contenedor no existe en la estación');
  if (!['persona', 'camara'].includes(v.metodo)) problems.push('método de verificación desconocido');
  if (v.metodo === 'camara' && !(v.tolCm > 0)) problems.push('la tolerancia debe ser mayor que 0');
  return problems;
}

export function create(step, ctx) {
  const { rules, station } = ctx;
  const cm = (v) => cmToTable(v, station.anchoCm);
  const o = step.objetivo;
  const v = step.verificacion;
  const target = { x: o.x, y: o.y };
  const name = (id) => ctx.part(id)?.nombre ?? 'pieza';
  const timers = createTimers();
  const button = createButton(station.boton, cm(rules.buttonRadiusCm), rules.holdMs);
  let ignore = null; // contenedores donde ya había una mano al empezar el paso
  let taken = !o.contenedor;
  let missing = false; // se pulsó "listo" sin haber tomado la pieza

  function watchBins(t, hands) {
    const occupied = station.contenedores.filter((bin) => hands.some((h) => h.seen && inside(bin, ...h.point))).map((b) => b.id);
    ignore = new Set(ignore === null ? occupied : [...ignore].filter((id) => occupied.includes(id)));
    let wrong = null;
    let justTaken = false;
    for (const bin of station.contenedores) {
      const here = occupied.includes(bin.id);
      if (bin.id === o.contenedor) {
        if (here && !taken) taken = justTaken = true;
      } else if (timers.held(`bin-${bin.id}`, Boolean(o.contenedor) && here && !ignore.has(bin.id), t, rules.wrongBinMs)) {
        wrong = error('contenedor', `Contenedor equivocado: es ${ctx.bin(o.contenedor).nombre}, no ${bin.nombre}`);
      }
    }
    return { wrong, justTaken };
  }

  function byPerson(t, hands) {
    const { pressed, progress } = button(t, hands);
    if (pressed && taken) return { done: 'persona' };
    if (pressed) missing = true;
    if (taken) missing = false;
    return {
      progress,
      error: missing ? error('sin-tomar', `Primero toma «${name(o.pieza)}» del contenedor ${ctx.bin(o.contenedor).nombre}`) : null,
      hint: taken ? 'Colócala y pellizca LISTO' : `Toma la pieza de ${ctx.bin(o.contenedor).nombre}`,
    };
  }

  function byCamera(t, hands, detections) {
    const loose = detections.filter((d) => !d.emptyLike && !station.contenedores.some((b) => inside(b, d.x, d.y)));
    const clear = (p) => !hands.some((h) => h.seen && h.points.some(([x, y]) => Math.hypot(x - p.x, y - p.y) < cm(rules.handClearCm)));
    const mine = loose.filter((d) => d.partId === o.pieza).sort((a, b) => distance(a, target) - distance(b, target))[0];
    const off = mine ? tableToCm(distance(mine, target), station.anchoCm) : Infinity;
    const turn = mine && v.tolGrados > 0 ? axisDiff(o.angulo * RAD, mine.angle) / RAD : 0;
    const fits = Boolean(mine) && off <= v.tolCm && Math.abs(turn) <= (v.tolGrados || 180);
    const still = v.quietoMs ?? rules.settleMs;

    if (timers.held('fits', fits && clear(target) && clear(mine), t, still)) return { done: 'camara' };

    if (timers.held('misplaced', Boolean(mine) && !fits && clear(mine), t, still)) {
      const moves = [];
      if (off > v.tolCm) {
        const dx = tableToCm(o.x - mine.x, station.anchoCm);
        const dy = tableToCm(o.y - mine.y, station.anchoCm);
        if (Math.abs(dx) > v.tolCm / 2) moves.push(`muévela ${Math.abs(dx).toFixed(0)} cm a la ${dx > 0 ? 'derecha' : 'izquierda'}`);
        if (Math.abs(dy) > v.tolCm / 2) moves.push(`${Math.abs(dy).toFixed(0)} cm ${dy > 0 ? 'hacia ti' : 'hacia el fondo'}`);
      }
      if (Math.abs(turn) > (v.tolGrados || 180)) moves.push(`gírala ${Math.abs(turn).toFixed(0)}° en sentido ${turn > 0 ? 'horario' : 'antihorario'}`);
      return { error: error('posicion', `«${name(o.pieza)}» mal puesta: ${moves.join(', ') || 'acomódala'}`) };
    }

    const near = loose.filter((d) => d.partId !== o.pieza && distance(d, target) < cm(rules.nearCm) && clear(d));
    const wrong = near.find((d) => d.partId);
    if (timers.held('wrong', Boolean(wrong) && !mine, t, still)) {
      return { error: error('pieza', `Pieza equivocada: eso es «${name(wrong.partId)}», va «${name(o.pieza)}»`) };
    }
    if (timers.held('unknown', near.length > 0 && !wrong && !mine, t, still * 2)) {
      return { error: error('desconocida', `No reconozco eso. Aquí va «${name(o.pieza)}»`) };
    }
    return { hint: fits ? 'Retira la mano para verificar' : '' };
  }

  return ({ t, hands, detections, sensor }) => {
    const { wrong, justTaken } = watchBins(t, hands);
    let result;
    if (v.metodo === 'persona') result = byPerson(t, hands);
    else if (sensor !== 'ok') {
      result = { error: error('sensor', `Verificación detenida. ${SENSOR_PROBLEMS[sensor] ?? SENSOR_PROBLEMS['no-disponible']}`) };
    } else if (!detections) {
      // Todavía no hay imagen de cómo estaba la mesa al empezar el paso.
      result = { hint: 'Retira las manos un momento para que la cámara vea la mesa' };
    } else result = byCamera(t, hands, detections);
    if (result.done) return result;
    // Lo que la mano hace ahora pesa más que un aviso anterior; un sensor caído, más que todo.
    if (wrong) missing = false;
    const shown = result.error?.code === 'sensor' ? result.error : (wrong ?? result.error);
    return { ...result, error: shown, taken: justTaken, picked: taken };
  };
}
