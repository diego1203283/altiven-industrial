// Enseñar por demostración (fase 5): el ingeniero arma una unidad en la mesa y cada pieza
// que deja y suelta se vuelve un paso «colocar», con su pieza, posición, ángulo y el
// contenedor del que la tomó. Sin DOM ni cámara: recibe lo mismo que el motor.
//
//   const demo = createDemo({ estacion, piezas });
//   demo.update({ t, hands, detections }) → null | { paso } | { aviso }
//
// detections: lo que cambió desde el último paso creado (como en el motor). Quien llama
// debe guardar una referencia nueva de la mesa después de cada paso, para que la pieza
// recién puesta deje de contar como cambio.

import { RULES } from './reglas.js';
import { RAD, inside, cmToTable, distance } from './unidades.js';

const round = (v) => Math.round(v * 1000) / 1000;
const SAME_CM = 1.5; // la mancha se movió menos que esto: es la misma, quieta

// Paso «colocar» a partir de una detección. El ángulo solo importa en piezas alargadas.
export function stepFrom(detection, part, binId, rules = RULES, id = () => `s-${Math.random().toString(36).slice(2, 8)}`) {
  const elongated = part.largoCm / part.anchoCm > 1.2;
  const degrees = elongated ? (((Math.round(detection.angle / RAD / 5) * 5) % 180) + 180) % 180 : 0;
  return {
    id: id(),
    tipo: 'colocar',
    instruccion: { texto: `Coloca «${part.nombre}»`, imagen: null },
    objetivo: { pieza: part.id, contenedor: binId ?? '', x: round(detection.x), y: round(detection.y), angulo: degrees },
    verificacion: { metodo: 'camara', tolCm: 2.5, tolGrados: elongated ? 12 : 0, quietoMs: rules.settleMs },
    alFallar: { permiteForzar: true },
  };
}

export function createDemo({ estacion, piezas }, { rules = RULES, id } = {}) {
  const cm = (v) => cmToTable(v, estacion.anchoCm);
  let lastBin = null; // último contenedor donde entró una mano
  let candidate = null; // { partId, x, y, angle, since, warned }
  const made = []; // pasos creados

  const binAt = (x, y) => estacion.contenedores.find((b) => inside(b, x, y)) ?? null;

  return {
    get steps() {
      return made;
    },
    get lastBin() {
      return lastBin;
    },
    update({ t, hands, detections }) {
      for (const h of hands) {
        const bin = h.seen && binAt(...h.point);
        if (bin) lastBin = bin.id;
      }
      if (!detections) return null;
      const clear = (p) => !hands.some((h) => h.seen && h.points.some(([x, y]) => Math.hypot(x - p.x, y - p.y) < cm(rules.handClearCm)));
      // Piezas fuera de los contenedores, sin manos cerca y que no sean un paso ya creado.
      const loose = detections.filter((d) => !d.emptyLike && !binAt(d.x, d.y) && clear(d) && !made.some((s) => s.objetivo.pieza === d.partId && distance(s.objetivo, d) < cm(SAME_CM * 2)));
      // Primero las reconocidas; entre ellas, la más cercana a la anterior candidata.
      const sorted = loose.sort((a, b) => Number(Boolean(b.partId)) - Number(Boolean(a.partId)) || (candidate ? distance(a, candidate) - distance(b, candidate) : 0));
      const seen = sorted[0];
      if (!seen) {
        candidate = null;
        return null;
      }
      if (!candidate || candidate.partId !== seen.partId || distance(candidate, seen) > cm(SAME_CM)) {
        candidate = { ...seen, since: t, warned: false };
        return null;
      }
      if (!seen.partId) {
        if (!candidate.warned && t - candidate.since >= rules.settleMs * 2) {
          candidate.warned = true;
          return { aviso: 'No reconozco la pieza que dejaste. Enséñala desde el operador o quítala.' };
        }
        return null;
      }
      if (t - candidate.since < rules.settleMs) return null;
      const part = piezas.find((p) => p.id === seen.partId);
      candidate = null;
      if (!part) return null;
      const paso = stepFrom(seen, part, lastBin, rules, id);
      made.push(paso);
      lastBin = null;
      return { paso };
    },
  };
}
