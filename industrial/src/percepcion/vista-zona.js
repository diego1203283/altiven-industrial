// Prepara la lectura de una zona de detección en la mesa: qué parte no se puede mirar y
// cuándo renovar la imagen de referencia del paso.

import { DENTRO, alertaDe, datosDeZona, distanciaAZona, franjaDeLectura, mapaDeZona } from '../dominio/zona.js';
import { cajaDePuntos, zonaDe } from '../mapeo/elementos.js';
import { RULES } from '../dominio/reglas.js';
import { RADIO_MANO_CM } from './ajustes.js';

const ASENTAR_MS = 700; // la cámara todavía puede estar viendo la proyección anterior

// Solo se pide despejar el contorno. Guardamos también su entorno inmediato
// tal como está para distinguir una pieza que sobresale de las que ya estaban ahí.
export function zonaParaCaptura(el, estacion, { width, height }) {
  const zona = el && datosDeZona(el);
  if (!zona) return null;
  const b = cajaDePuntos(zona.puntos);
  const margen = Math.max(14 / width, franjaDeLectura(el, estacion.anchoCm),
    alertaDe(el).cercaCm / estacion.anchoCm + Math.sqrt(zona.area * el.minArea));
  const x0 = Math.max(0, Math.floor((b.x0 - margen) * width));
  const x1 = Math.min(width, Math.ceil((b.x1 + margen) * width));
  const y0 = Math.max(0, Math.floor((b.y0 - margen) * width));
  const y1 = Math.min(height, Math.ceil((b.y1 + margen) * width));
  const fuera = new Uint8Array(width * height).fill(1);
  for (let y = y0; y < y1; y++) fuera.fill(0, y * width + x0, y * width + x1);
  return {
    zona, fuera,
    // El sensor enmascara un radio de 3,5 cm alrededor de cada punto de la mano.
    // Al tomar la foto basta con que esa huella no tape la zona.
    tapada: (manos) => manos.some((h) => (h.points?.length ? h.points : [h.point])
      .some(([x, y]) => distanciaAZona(zona, x, y) <= RADIO_MANO_CM / estacion.anchoCm)),
  };
}

export function crearVistaZona() {
  let clave = null;
  let zona = null;
  let mapa = null;
  let fuera = null;
  let desde = 0;
  let quitada = null; // desde cuándo se ve que retiraron lo que ya estaba

  return {
    // → { zona, fuera, maxAreaCm2 } del paso, o null si no tiene zona.
    entrar(paso, index, unidad, estacion, size, t) {
      const el = zonaDe(paso);
      if (!el) {
        clave = zona = null;
        return null;
      }
      const k = `${unidad}:${index}`;
      if (clave !== k) {
        clave = k;
        desde = t;
        quitada = null;
        const region = zonaParaCaptura(el, estacion, size);
        zona = region?.zona;
        fuera = region?.fuera;
        mapa = zona && mapaDeZona(zona, size.width, size.height);
      }
      return zona && { zona, fuera, maxAreaCm2: Infinity };
    },
    libreDeManos: (hands, anchoCm) => !hands.some((h) => h.points.some(([x, y]) => distanciaAZona(zona, x, y) < (RULES.handClearCm * 1.5) / anchoCm)),
    // verificadas: centros de lo que la cámara ya dio por bueno en pasos anteriores.
    // → { vista, renovada }: si la referencia se renovó, la lectura ya no vale.
    leer({ sensor, index, shot, detections, hands, estacion, verificadas, t }) {
      const manos = !this.libreDeManos(hands, estacion.anchoCm);
      const encima = (detections ?? []).filter((d) => d.celdas.some((i) => mapa[i] === DENTRO));
      let renovada = false;
      if (!manos && t - desde >= ASENTAR_MS) {
        const nuestras = encima.length && encima.every((d) => d.emptyLike && !verificadas.some((v) => Math.hypot(v.x - d.x, v.y - d.y) < RULES.nearCm / 2 / estacion.anchoCm));
        quitada = nuestras ? (quitada ?? t) : null;
        if (quitada !== null && t - quitada >= ASENTAR_MS) {
          // Había algo desde antes del paso y lo quitaron: la zona limpia es la de ahora.
          sensor.setReference(index, shot.image, shot.mask);
          quitada = null;
          renovada = true;
        } else if (!encima.length) renovada = sensor.completarReferencia(index, shot.image, shot.mask, mapa);
      }
      return { vista: { oculto: sensor.oculto(index, shot.mask, mapa) }, renovada };
    },
  };
}
