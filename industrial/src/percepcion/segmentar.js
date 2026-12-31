// Qué cambió en la mesa y dónde. Sin librerías ni DOM: trabaja sobre imágenes
// { data (RGBA), width, height } ya enderezadas, donde cada píxel es un punto de la mesa.
//
//   foreground: píxeles que cambiaron respecto a la referencia, sin contar los que
//   ilumina el propio proyector (mask).
//   findBlobs: los agrupa y mide cada mancha (área, largo, ancho, ángulo, color).

export const createImage = (width, height) => ({ data: new Uint8ClampedArray(width * height * 4), width, height });

const luma = (d, j) => 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];

// Cambio de brillo general (la cámara ajusta sola la exposición): mediana de una muestra.
function brightnessShift(cur, ref, mask) {
  const samples = [];
  const n = cur.width * cur.height;
  for (let i = 0; i < n; i += 37) {
    if (!mask?.[i]) samples.push(luma(cur.data, i * 4) - luma(ref.data, i * 4));
  }
  samples.sort((a, b) => a - b);
  return samples[samples.length >> 1] ?? 0;
}

export function foreground(cur, ref, mask, threshold) {
  const n = cur.width * cur.height;
  const out = new Uint8Array(n);
  const shift = brightnessShift(cur, ref, mask);
  const a = cur.data;
  const b = ref.data;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    if (mask?.[i]) continue;
    const d = Math.abs(a[j] - b[j] - shift) + Math.abs(a[j + 1] - b[j + 1] - shift) + Math.abs(a[j + 2] - b[j + 2] - shift);
    if (d > threshold) out[i] = 1;
  }
  return out;
}

// Erosión (grow = false) o dilatación (grow = true) con vecindad de 3×3.
function morph(bin, w, h, grow) {
  const out = new Uint8Array(bin.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = grow ? 0 : 1;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          const p = nx >= 0 && ny >= 0 && nx < w && ny < h ? bin[ny * w + nx] : 0;
          v = grow ? v | p : v & p;
        }
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

export function dilate(bin, w, h, times = 1) {
  let out = bin;
  for (let i = 0; i < times; i++) out = morph(out, w, h, true);
  return out;
}

// Cuántos píxeles puede saltar una mancha a través de lo que tapa el proyector: lo justo
// para cruzar una línea proyectada (la línea más el borde de seguridad de la máscara).
const BRIDGE_PX = 5;

// tableCm = ancho real que cubre la imagen.
// mask (opcional): píxeles que no se pudieron mirar. Si una línea proyectada cruza una
// pieza, la parte una en dos; los píxeles tapados que quedan pegados a la mancha la
// vuelven a unir y cuentan para la forma, pero no para el color (no se ven).
export function findBlobs(bin, image, { tableCm, minAreaCm2, maxAreaCm2 }, mask = null) {
  const { width: w, height: h, data } = image;
  const pxCm = tableCm / w;
  const clean = morph(morph(bin, w, h, false), w, h, true); // quita puntos sueltos
  let bridge = null;
  if (mask) {
    const near = dilate(clean, w, h, BRIDGE_PX);
    bridge = new Uint8Array(clean.length);
    for (let i = 0; i < clean.length; i++) bridge[i] = !clean[i] && mask[i] && near[i] ? 1 : 0;
  }
  const inside = (j) => clean[j] || (bridge && bridge[j]);
  const seen = new Uint8Array(clean.length);
  const blobs = [];
  const stack = [];
  for (let start = 0; start < clean.length; start++) {
    if (!clean[start] || seen[start]) continue;
    const pixels = []; // vistos: dan el color
    const shape = []; // vistos y tapados: dan la forma
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop();
      shape.push(i);
      if (clean[i]) pixels.push(i);
      const x = i % w;
      const y = (i - x) / w;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        const j = ny * w + nx;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h && inside(j) && !seen[j]) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    // Lo que sobra del puente fuera de la pieza (el halo de BRIDGE_PX) infla un poco el
    // área; solo se cuentan los píxeles tapados que tienen mancha a ambos lados.
    const solid = bridge ? shape.filter((i) => clean[i] || bridged(clean, i, w, h)) : shape;
    const areaCm2 = solid.length * pxCm * pxCm;
    if (areaCm2 < minAreaCm2 || areaCm2 > maxAreaCm2) continue;
    blobs.push(measure(solid, pixels, w, data, pxCm, areaCm2));
  }
  return blobs;
}

// ¿Hay mancha a los dos lados de este píxel (en horizontal, vertical o diagonal)?
function bridged(clean, i, w, h) {
  const x = i % w;
  const y = (i - x) / w;
  const hit = (dx, dy) => {
    for (let k = 1; k <= 2 * BRIDGE_PX + 2; k++) {
      const nx = x + dx * k;
      const ny = y + dy * k;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) return false;
      if (clean[ny * w + nx]) return true;
    }
    return false;
  };
  return (hit(1, 0) && hit(-1, 0)) || (hit(0, 1) && hit(0, -1)) || (hit(1, 1) && hit(-1, -1)) || (hit(1, -1) && hit(-1, 1));
}

function measure(shape, pixels, w, data, pxCm, areaCm2) {
  let sx = 0;
  let sy = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  for (const i of pixels) {
    r += data[i * 4];
    g += data[i * 4 + 1];
    b += data[i * 4 + 2];
  }
  for (const i of shape) {
    sx += i % w;
    sy += Math.floor(i / w);
  }
  const n = shape.length;
  const mx = sx / n;
  const my = sy / n;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const i of shape) {
    const dx = (i % w) - mx;
    const dy = Math.floor(i / w) - my;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  xx = xx / n + 1 / 12;
  yy = yy / n + 1 / 12;
  xy /= n;
  const mean = (xx + yy) / 2;
  const diff = Math.hypot((xx - yy) / 2, xy);
  const long = Math.sqrt(12 * (mean + diff)) * pxCm;
  const short = Math.sqrt(12 * Math.max(mean - diff, 1 / 12)) * pxCm;
  const sum = r + g + b || 1;
  return {
    pixels,
    shape,
    x: (mx + 0.5) / w, // unidades de mesa
    y: (my + 0.5) / w,
    areaCm2,
    longCm: long,
    shortCm: short,
    elongation: long / short,
    angle: 0.5 * Math.atan2(2 * xy, xx - yy), // eje largo, de −90° a 90°
    chroma: [r / sum, g / sum, b / sum],
  };
}
