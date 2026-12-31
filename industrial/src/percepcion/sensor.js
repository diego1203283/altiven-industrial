// Probado con la mesa simulada y con imágenes dibujadas; no con una cámara real.
//
// Sensor: convierte lo que ve la cámara (o la mesa simulada) en una imagen enderezada de
// la mesa, mantiene las imágenes de referencia y entrega las piezas detectadas.

import { createImage, foreground, findBlobs, dilate } from './segmentar.js';
import { learn, classify } from './detectores/color-forma.js';
import { buildMap, rectify } from './enderezar.js';
import { gananciaDeLuz, compensar } from './luz.js';
import { RADIO_MANO_CM, RECONOCIMIENTO as R } from './ajustes.js';

const SOURCE_WIDTH = R.anchoFuente;

// station: { anchoCm, alto } de la estación.
export function createSensor(station) {
  const CONFIG = {
    tableCm: station.anchoCm,
    sensor: { width: R.ancho, height: Math.round(R.ancho * station.alto), threshold: R.umbral, minAreaCm2: R.minAreaCm2, maxAreaCm2: R.maxAreaCm2 },
    match: R.tolerancia,
  };
  const cm = (v) => v / CONFIG.tableCm;
  const { width: W, height: H } = CONFIG.sensor;
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  const cam = document.createElement('canvas');
  const camCtx = cam.getContext('2d', { willReadFrequently: true });
  let map = null;
  let mapKey = '';
  let empty = null; // mesa completa, para los pasos que reconocen piezas enseñadas
  const fondosZona = new Map(); // referencias locales por paso de esta calibración
  let taughtOn = null; // la mesa vacía con la que se enseñaron las piezas (para la luz)
  const gains = new WeakMap(); // referencia del paso → ganancia de luz
  const refs = []; // refs[i] = cómo estaba la mesa al empezar el paso i
  let light = { vsPaso: null, vsEnsenada: null }; // ganancias de la última detección

  // source: { video, key, toCamera } o { canvas } (mesa simulada, ya vista desde arriba).
  function capture(source) {
    if (source.canvas) {
      outCtx.drawImage(source.canvas, 0, 0, W, H);
      return outCtx.getImageData(0, 0, W, H);
    }
    const { video, key, toCamera } = source;
    if (!video.videoWidth) return null;
    const cw = SOURCE_WIDTH;
    const ch = Math.round((cw * video.videoHeight) / video.videoWidth);
    if (cam.width !== cw || cam.height !== ch) {
      cam.width = cw;
      cam.height = ch;
      mapKey = '';
    }
    if (mapKey !== key) {
      map = buildMap(W, H, cw, ch, toCamera);
      mapKey = key;
    }
    camCtx.drawImage(video, 0, 0, cw, ch);
    return rectify(camCtx.getImageData(0, 0, cw, ch).data, map, createImage(W, H));
  }

  // Qué píxeles está iluminando el proyector (más un borde por el error de calibración)
  // y cuáles tapan las manos.
  function maskFrom(projection, hands) {
    outCtx.clearRect(0, 0, W, H);
    outCtx.drawImage(projection.canvas, projection.x, projection.y, projection.w, projection.h, 0, 0, W, H);
    const data = outCtx.getImageData(0, 0, W, H).data;
    let mask = new Uint8Array(W * H);
    for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > 40 ? 1 : 0;
    mask = dilate(mask, W, H, 2);
    const r = Math.round(cm(RADIO_MANO_CM) * W);
    for (const hand of hands) {
      for (const [x, y] of hand.points) {
        const px = Math.round(x * W);
        const py = Math.round(y * W);
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const nx = px + dx;
            const ny = py + dy;
            if (nx >= 0 && ny >= 0 && nx < W && ny < H && dx * dx + dy * dy <= r * r) mask[ny * W + nx] = 1;
          }
        }
      }
    }
    return mask;
  }

  const union = (a, b) => (b ? a.map((v, i) => v | b[i]) : a);
  const options = () => ({ tableCm: CONFIG.tableCm, ...CONFIG.sensor });

  return {
    size: { width: W, height: H },
    clearBackgrounds() {
      empty = null;
      fondosZona.clear();
      refs.length = 0;
      light = { vsPaso: null, vsEnsenada: null };
    },
    hasBackground: () => Boolean(empty),
    hasZoneBackground: () => Boolean(empty || fondosZona.size),
    // Una foto local nunca vuelve «vacía» toda la mesa. La referencia del
    // paso conserva las piezas previas fuera del recorte para vigilar retiradas.
    setZoneBackground(index, id, toma, fuera) {
      const anterior = refs[index];
      const local = { image: createImage(W, H), mask: new Uint8Array(fuera) };
      for (let i = 0; i < fuera.length; i++) {
        if (fuera[i] && !anterior) continue;
        const origen = fuera[i] ? anterior : toma;
        local.mask[i] = origen.mask?.[i] ?? 0;
        const j = i * 4;
        for (let k = j; k < j + 4; k++) local.image.data[k] = origen.image.data[k];
      }
      refs[index] = local;
      fondosZona.set(id, local);
      light = { vsPaso: null, vsEnsenada: null };
    },
    setBackground(image, mask) {
      this.clearBackgrounds();
      empty = { image, mask };
      refs[0] = empty;
    },
    setReference(index, image, mask) {
      refs[index] = { image, mask };
    },
    hasReference: (index) => Boolean(refs[index]),
    restart(pasoId = null, index = 0) {
      refs.length = 0;
      if (empty) refs[0] = empty;
      if (fondosZona.has(pasoId)) refs[index] = fondosZona.get(pasoId);
    },
    capture,
    maskFrom,

    // Mesa vacía con la que se enseñaron las piezas. teach() la fija sola; si lo aprendido
    // se guardó en otra sesión, hay que dársela aquí junto con lo aprendido.
    setLightReference(reference) {
      taughtOn = reference;
    },
    get lightReference() {
      return taughtOn;
    },
    // Cuánto cambió la luz en la última detección (ver estadoDeLuz en luz.js).
    get light() {
      return light;
    },

    // Lo que cambió desde que empezó el paso `index`. El color de cada mancha se compensa
    // por el cambio de luz desde que se enseñaron las piezas.
    // emptyLike: la mancha volvió a verse como al empezar algún paso anterior (o como la
    // mesa vacía), es decir, de ahí se quitó algo. Con piezas apiladas, quitar la de
    // arriba deja ver la de abajo, no la mesa: por eso se compara con cada paso anterior.
    // limits: cambia los límites de tamaño, por ejemplo { maxAreaCm2 }.
    detect(index, image, mask, taught, limits = {}) {
      const ref = refs[index];
      if (!ref || (!empty && !fondosZona.size)) return null;
      if (!gains.has(ref)) gains.set(ref, taughtOn ? gananciaDeLuz(ref.image, taughtOn.image, union(union(mask, ref.mask), taughtOn.mask)) : [1, 1, 1]);
      const gain = gains.get(ref);
      const hidden = union(mask, ref.mask);
      light = { vsPaso: gananciaDeLuz(image, ref.image, hidden), vsEnsenada: taughtOn ? gain : null };
      const changed = foreground(image, ref.image, hidden, CONFIG.sensor.threshold);
      const earlier = refs.slice(0, index).filter(Boolean).reverse();
      const diffs = new Map();
      const diffTo = (r) => {
        if (!diffs.has(r)) diffs.set(r, foreground(image, r.image, union(mask, r.mask), CONFIG.sensor.threshold));
        return diffs.get(r);
      };
      const restored = (blob) => earlier.some((r) => {
        const seen = blob.pixels.filter((i) => !r.mask?.[i]);
        if (seen.length < blob.pixels.length * 0.5) return false;
        const d = diffTo(r);
        return seen.reduce((n, i) => n + d[i], 0) / seen.length < 0.3;
      });
      return findBlobs(changed, image, { ...options(), ...limits }, hidden).map((blob) => ({
        partId: classify(compensar(blob, gain), taught, CONFIG.match),
        x: blob.x,
        y: blob.y,
        angle: blob.angle,
        areaCm2: blob.areaCm2,
        elongation: blob.elongation,
        celdas: blob.shape, // la huella completa, para las zonas de detección
        emptyLike: restored(blob),
      }));
    },

    // Zonas de detección (ver dominio/zona.js). mapa: celdas de la zona y su borde, distintas
    // de 0. Qué parte de ella no se puede mirar: proyección, manos o fuera de la cámara.
    oculto(index, mask, mapa) {
      const ref = refs[index];
      let total = 0;
      let tapadas = 0;
      for (let i = 0; i < mapa.length; i++) {
        if (!mapa[i]) continue;
        total++;
        if (mask?.[i] || ref?.mask?.[i] || map?.[i] < 0) tapadas++;
      }
      return total ? tapadas / total : 1;
    },
    // Con la zona libre, completa lo que la referencia no alcanzó a ver por la proyección del
    // paso anterior. Devuelve true si cambió.
    completarReferencia(index, image, mask, mapa) {
      const ref = refs[index];
      if (!ref?.mask) return false;
      let next = null;
      for (let i = 0; i < mapa.length; i++) {
        if (!mapa[i] || !ref.mask[i] || mask?.[i]) continue;
        next ??= { image: { ...ref.image, width: W, height: H, data: new Uint8ClampedArray(ref.image.data) }, mask: new Uint8Array(ref.mask) };
        for (let k = 0; k < 3; k++) next.image.data[i * 4 + k] = image.data[i * 4 + k];
        next.mask[i] = 0;
      }
      if (next) refs[index] = next;
      return Boolean(next);
    },

    // La mancha más grande dentro del cuadro de enseñanza, para aprender una pieza.
    teach(image, mask, area) {
      if (!empty) return null;
      const hidden = union(mask, empty.mask);
      const changed = foreground(image, empty.image, hidden, CONFIG.sensor.threshold);
      const blobs = findBlobs(changed, image, options(), hidden)
        .filter((b) => Math.abs(b.x - area.x) < area.size / 2 && Math.abs(b.y - area.y) < area.size / 2)
        .sort((a, b) => b.areaCm2 - a.areaCm2);
      if (!blobs.length) return null;
      taughtOn = empty;
      return learn(blobs[0]);
    },
  };
}
