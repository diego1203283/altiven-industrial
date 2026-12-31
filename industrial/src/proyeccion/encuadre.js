// Encuadre común del calco, la vista en vivo y la mesa: tamaño y posición del área dentro de
// la ventana, patrón de esquinas y regla de escala. Sin cámara, la persona mide la regla
// proyectada con una cinta métrica y ajusta hasta que coincida.
//
// El encuadre clásico usa escala y desplazamiento. Una mesa delimitada guarda
// además sus cuatro esquinas en fracciones de la ventana física del proyector.
import { applyHomography, computeHomography, isConvexQuad } from '../../../aplicacion/src/calibration.js';
import { invert3 } from '../percepcion/enderezar.js';

export const FULL_FRAME = Object.freeze({ k: 1, dx: 0, dy: 0 });
export const FRAME_KEY = 'stark.industrial.encuadre';

// Mantener las claves de los encuadres ya ajustados. Las medidas son píxeles CSS del proyector.
export function frameKey(station, w, h) {
  return `${station.nombre}|${station.anchoCm}x${station.alto}|${w}x${h}`;
}

function storedFrames() {
  try {
    return JSON.parse(localStorage.getItem(FRAME_KEY)) ?? {};
  } catch {
    return {};
  }
}

export function loadFrame(station, w, h) {
  return storedFrames()[frameKey(station, w, h)] ?? FULL_FRAME;
}

export function saveFrame(station, w, h, frame) {
  localStorage.setItem(FRAME_KEY, JSON.stringify({ ...storedFrames(), [frameKey(station, w, h)]: frame }));
}

export function projectorView(station, w, h, frame) {
  const alto = station.alto;
  const v = { w, h, alto, ...frameView(w, h, alto, frame), warp: null, unwarp: null };
  if (validArea(frame?.area)) {
    const rect = frameCorners(v);
    const warp = computeHomography(rect, frame.area);
    const unwarp = warp && invert3(warp);
    if (unwarp) Object.assign(v, { warp, unwarp });
  }
  return v;
}

export function validArea(area) {
  return Array.isArray(area) && area.length === 4 &&
    area.every((p) => Array.isArray(p) && p.length === 2 && p.every((x) => Number.isFinite(x) && x >= 0 && x <= 1)) &&
    isConvexQuad(area) && area.every(([x, y], i) => {
      const [a, b] = area[(i + 1) % 4], [c, d] = area[(i + 2) % 4];
      return Math.hypot(a - x, b - y) >= 0.06 && (a - x) * (d - y) - (b - y) * (c - x) > 0.005;
    });
}

export function frameCorners(v) {
  return [[0, 0], [1, 0], [1, v.alto], [0, v.alto]].map(([x, y]) => tableToWindow(v, x, y));
}

// El navegador transforma la capa completa (formas, vídeos, botones y marcas).
// La imagen interna del canvas sigue en coordenadas lógicas para el sensor.
export function projectCanvas(canvas, v) {
  const style = canvas.style;
  if (!v.warp) {
    style.transform = style.clipPath = style.transformOrigin = '';
    return;
  }
  const { w, h, ox, oy, s, alto, warp } = v;
  const [a, b, c, d, e, f, g, j, k] = warp;
  const sign = Math.sign(g * 0.5 + j * 0.5 + k);
  // D · H · D⁻¹ con D = diag(w,h,1). CSS usa columnas y píxeles CSS.
  const matrix = [a, d * h / w, 0, g / w, b * w / h, e, 0, j / h, 0, 0, 1, 0, c * w, f * h, 0, k];
  style.transformOrigin = '0 0';
  style.clipPath = `inset(${oy}px ${w - ox - s}px ${h - oy - s * alto}px ${ox}px)`;
  style.transform = `matrix3d(${matrix.map((n) => n * sign).join(',')})`;
}

// La homografía usa fracciones de ventana. En la mesa ambos ejes se miden en anchos.
export function tableToWindow(v, x, y) {
  const u = (x * v.s + v.ox) / v.w, t = (y * v.s + v.oy) / v.h;
  return v.warp ? applyHomography(v.warp, u, t) : [u, t];
}

export function windowToTable(v, u, y) {
  if (v.unwarp) [u, y] = applyHomography(v.unwarp, u, y);
  return [(u * v.w - v.ox) / v.s, (y * v.h - v.oy) / v.s];
}

// Desplazar o escalar las cuatro esquinas juntas sin recortar un lado.
export function moveArea(area, dx, dy, scale = 1) {
  const xs = area.map(([x]) => x), ys = area.map(([, y]) => y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const rx = (Math.max(...xs) - cx) * scale, ry = (Math.max(...ys) - cy) * scale;
  if (rx > 0.5 || ry > 0.5) return area;
  const tx = clamp(cx + dx, rx, 1 - rx), ty = clamp(cy + dy, ry, 1 - ry);
  const next = area.map(([x, y]) => [clamp((x - cx) * scale + tx, 0, 1), clamp((y - cy) * scale + ty, 0, 1)]);
  return validArea(next) ? next : area;
}
const MIN_K = 0.3;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const finite = (v, fallback) => (Number.isFinite(v) ? v : fallback);

// Área de trabajo en píxeles de la ventana. Nunca se sale de ella.
export function frameView(w, h, alto, frame = FULL_FRAME) {
  const s = Math.min(w, h / alto) * clamp(finite(frame.k, 1), MIN_K, 1);
  const freeX = (w - s) / 2;
  const freeY = (h - s * alto) / 2;
  return { s, ox: freeX + clamp(finite(frame.dx, 0) * w, -freeX, freeX), oy: freeY + clamp(finite(frame.dy, 0) * h, -freeY, freeY) };
}

// Ajuste con una tecla, o null si la tecla no ajusta nada. fine: mover menos (Mayús).
export function adjustFrame(frame, key, { w, h, alto, fine = false }) {
  const size = 0.0025; // en muchos teclados + lleva Mayús: aquí fine no cambia nada
  const move = fine ? 0.001 : 0.005;
  if (validArea(frame.area) && key !== '0') {
    const delta = { ArrowLeft: [-move, 0], ArrowRight: [move, 0], ArrowUp: [0, -move], ArrowDown: [0, move],
      '+': [0, 0, 1 + size], '=': [0, 0, 1 + size], '*': [0, 0, 1 + size], '-': [0, 0, 1 - size], _: [0, 0, 1 - size] }[key];
    return Array.isArray(delta) ? { ...frame, area: moveArea(frame.area, ...delta) } : null;
  }
  const next = { k: finite(frame.k, 1), dx: finite(frame.dx, 0), dy: finite(frame.dy, 0) };
  if (key === '+' || key === '=' || key === '*') next.k += size;
  else if (key === '-' || key === '_') next.k -= size;
  else if (key === 'ArrowLeft') next.dx -= move;
  else if (key === 'ArrowRight') next.dx += move;
  else if (key === 'ArrowUp') next.dy -= move;
  else if (key === 'ArrowDown') next.dy += move;
  else if (key === '0') return { ...FULL_FRAME };
  else return null;
  next.k = clamp(next.k, MIN_K, 1);
  // Se guarda el desplazamiento ya limitado: así la tecla contraria responde a la primera.
  const { s, ox, oy } = frameView(w, h, alto, next);
  return { k: next.k, dx: (ox - (w - s) / 2) / w, dy: (oy - (h - s * alto) / 2) / h };
}

// Largo de la regla: el mayor múltiplo de 10 cm que cabe en el 80 % del ancho de la mesa.
export const rulerLength = (anchoCm) => (anchoCm * 0.8 >= 10 ? Math.floor((anchoCm * 0.8) / 10) * 10 : Math.max(1, Math.floor(anchoCm * 0.8)));

const WHITE = 'rgb(236,241,245)';
const CYAN = 'rgb(64,214,255)';
const FONT = '"Source Sans 3", system-ui, sans-serif';

// Regla centrada en y (unidades de mesa): marcas cada centímetro y números cada 10.
export function drawRuler(ctx, s, station, y) {
  const length = rulerLength(station.anchoCm);
  const cm = s / station.anchoCm;
  const x0 = s / 2 - (length * cm) / 2;
  const base = y * s;
  ctx.setLineDash([]);
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x0, base);
  ctx.lineTo(x0 + length * cm, base);
  for (let i = 0; i <= length; i++) {
    if (cm < 4 && i % 5) continue; // ventana pequeña: marcas cada 5 cm
    ctx.moveTo(x0 + i * cm, base);
    ctx.lineTo(x0 + i * cm, base - s * (i % 10 === 0 ? 0.018 : i % 5 === 0 ? 0.012 : 0.007));
  }
  ctx.stroke();
  ctx.fillStyle = WHITE;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.round(s * 0.014)}px ${FONT}`;
  for (let i = 0; i <= length; i += 10) ctx.fillText(i === length ? `${i} cm` : String(i), x0 + i * cm, base + s * 0.014);
}

// Patrón: esquinas y borde exactos del área de trabajo, centro y medidas. Fondo negro.
export function drawFraming(ctx, s, { station, frame, ruler }) {
  const w = s;
  const h = s * station.alto;
  const arm = s * 0.06;
  ctx.setLineDash([]);
  ctx.strokeStyle = CYAN;
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = 6;
  ctx.beginPath();
  for (const [x, y, dx, dy] of [[3, 3, 1, 1], [w - 3, 3, -1, 1], [w - 3, h - 3, -1, -1], [3, h - 3, 1, -1]]) {
    ctx.moveTo(x + dx * arm, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + dy * arm);
  }
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(w / 2 - arm / 2, h / 2);
  ctx.lineTo(w / 2 + arm / 2, h / 2);
  ctx.moveTo(w / 2, h / 2 - arm / 2);
  ctx.lineTo(w / 2, h / 2 + arm / 2);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const line = (text, y, size, color, weight = 500) => {
    ctx.font = `${weight} ${Math.round(s * size)}px ${FONT}`;
    ctx.fillStyle = color;
    ctx.fillText(text, w / 2, y * s, w * 0.8);
  };
  const decimal = (v) => String(Math.round(v * 10) / 10).replace('.', ',');
  line(`${station.nombre}: ${decimal(station.anchoCm)} × ${decimal(station.anchoCm * station.alto)} cm`, station.alto * 0.14, 0.024, WHITE, 650);
  line('Las esquinas deben caer en las esquinas de la mesa.', station.alto * 0.22, 0.018, WHITE);
  if (ruler) {
    drawRuler(ctx, s, station, station.alto * 0.7);
    line(`Mide la regla con una cinta métrica: debe medir ${rulerLength(station.anchoCm)} cm.`, station.alto * 0.8, 0.018, WHITE);
  }
  const size = frame.area ? 'tamaño del área' : `tamaño, ${decimal(finite(frame.k, 1) * 100)} %`;
  line(`Flechas: mover (Mayús: fino) · + y −: ${size} · 0: restablecer · L: regla · C: terminar`, station.alto * 0.9, 0.015, CYAN);
}
