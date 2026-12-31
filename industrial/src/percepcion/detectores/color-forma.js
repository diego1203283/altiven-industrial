// Detector por color, tamaño y forma: compara una mancha con lo aprendido de cada pieza.
// Todo detector ofrece learn(blob) y classify(blob, aprendido, tolerancia), para poder
// cambiarlo (marcadores, parecido visual) sin tocar el resto.
// No distingue dos piezas iguales en color, tamaño y forma.

export const learn = ({ areaCm2, elongation, chroma }) => ({ areaCm2, elongation, chroma });

// Distancia entre una mancha y una pieza enseñada: ≤ 1 cuenta como la misma.
export function distance(features, blob, tolerance) {
  const color = Math.hypot(...features.chroma.map((c, i) => c - blob.chroma[i])) / tolerance.chroma;
  const area = Math.abs(Math.log(blob.areaCm2 / features.areaCm2)) / Math.log(tolerance.area);
  const shape = Math.abs(Math.log(blob.elongation / features.elongation)) / Math.log(1 + tolerance.elongation);
  return Math.max(color, area, shape);
}

export function classify(blob, taught, tolerance) {
  let partId = null;
  let best = 1;
  for (const [id, features] of Object.entries(taught)) {
    const d = distance(features, blob, tolerance);
    if (d <= best) {
      best = d;
      partId = id;
    }
  }
  return partId;
}
