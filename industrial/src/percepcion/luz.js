// Compensa el color de la luz sin marcadores. Si la luz se volvió más cálida o más fría
// desde que se enseñaron las piezas, la mesa también cambió en la misma proporción: se mide
// en la mesa y se le descuenta al color de cada mancha antes de clasificarla.
//
//   const ganancia = gananciaDeLuz(referenciaDelPaso, vaciaAlEnsenar, mascara);
//   classify(compensar(mancha, ganancia), aprendido, tolerancia);
//
// Las dos imágenes deben estar enderezadas y sin contar lo que ilumina el proyector (mask).
// Con una mesa casi negra no hay de dónde medir: la ganancia queda en 1 (sin corrección).

const MIN_LEVEL = 30; // canal demasiado oscuro para dar una proporción fiable
const STEP = 23; // muestra 1 de cada 23 píxeles
const MIN_SAMPLES = 100;

export function gananciaDeLuz(actual, ensenada, mask) {
  const ratios = [[], [], []];
  const n = actual.width * actual.height;
  for (let i = 0; i < n; i += STEP) {
    if (mask?.[i]) continue;
    for (let k = 0; k < 3; k++) {
      const base = ensenada.data[i * 4 + k];
      if (base >= MIN_LEVEL) ratios[k].push(actual.data[i * 4 + k] / base);
    }
  }
  // La mediana ignora las piezas que ya estén puestas.
  return ratios.map((r) => (r.length < MIN_SAMPLES ? null : r.sort((a, b) => a - b)[r.length >> 1])).map((g, _, all) => (all.includes(null) ? 1 : g));
}

export function compensar(blob, ganancia) {
  const raw = blob.chroma.map((c, k) => c / (ganancia[k] || 1));
  const sum = raw[0] + raw[1] + raw[2] || 1;
  return { ...blob, chroma: raw.map((c) => c / sum) };
}

// Cuánto cambió la luz según una ganancia [r, g, b]: brillo (promedio) y tinte (el canal
// que más se aparta del promedio, en proporción).
export function cambioDeLuz(ganancia) {
  const mean = (ganancia[0] + ganancia[1] + ganancia[2]) / 3;
  return { brillo: Math.abs(mean - 1), tinte: Math.max(...ganancia.map((g) => Math.abs(g / mean - 1))) };
}

// 'ok', 'luz' (cambió durante el paso: hay que capturar de nuevo la mesa vacía) o
// 'luz-ensenada' (demasiado distinta a la de la enseñanza: hay que volver a enseñar).
export function estadoDeLuz({ vsPaso, vsEnsenada }, limites) {
  const paso = vsPaso && cambioDeLuz(vsPaso);
  if (paso && (paso.brillo > limites.pasoBrillo || paso.tinte > limites.pasoTinte)) return 'luz';
  if (vsEnsenada && cambioDeLuz(vsEnsenada).tinte > limites.ensenadaTinte) return 'luz-ensenada';
  return 'ok';
}
