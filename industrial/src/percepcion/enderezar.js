// Cámara → mesa: convierte la imagen de la cámara en una vista desde arriba.

export function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
}

// Para cada píxel de la imagen enderezada, qué píxel de la cámara le toca (−1 = fuera).
// toCamera(x, y) recibe unidades de mesa y devuelve [u, v] de 0 a 1 en la cámara.
export function buildMap(width, height, camWidth, camHeight, toCamera) {
  const map = new Int32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [u, v] = toCamera((x + 0.5) / width, (y + 0.5) / width);
      const cx = Math.floor(u * camWidth);
      const cy = Math.floor(v * camHeight);
      map[y * width + x] = cx >= 0 && cy >= 0 && cx < camWidth && cy < camHeight ? cy * camWidth + cx : -1;
    }
  }
  return map;
}

export function rectify(source, map, out) {
  for (let i = 0; i < map.length; i++) {
    const j = map[i] * 4;
    const k = i * 4;
    if (j < 0) {
      out.data[k] = out.data[k + 1] = out.data[k + 2] = 0;
    } else {
      out.data[k] = source[j];
      out.data[k + 1] = source[j + 1];
      out.data[k + 2] = source[j + 2];
    }
    out.data[k + 3] = 255;
  }
  return out;
}
