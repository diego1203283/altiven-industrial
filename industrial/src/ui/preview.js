// Vista previa del producto para la portada del operador.
//
// renderPreview(element, project) dibuja en un canvas las piezas reales del proyecto
// armándose en el orden de la secuencia: forma, medidas, posición final, giro y color
// salen de los datos. Solo se inventa el grosor (el modelo no guarda alturas) y la luz.
//
// Decisiones:
// - Proyección ortográfica oblicua (tipo isométrico, 30° de giro y 38° de elevación):
//   no deforma proporciones y cada pieza es un prisma convexo, así que el orden de
//   dibujo se resuelve de forma exacta por pares (apilada → abajo primero; separadas
//   en planta → la más cercana a la cámara después).
// - Se prueban dos cámaras. Si el orden no es resoluble o una pieza queda tapada por
//   otra que no está encima, se usa una vista cenital, que conserva la geometría.
// - Las piezas se apilan en el orden de los pasos: una pieza que pisa a otra en planta
//   descansa sobre ella.
// - Sin pasos de colocar: se muestran las piezas del catálogo como un kit ordenado.
//   Solo gestos y sin piezas: la mesa vista desde arriba con sus puntos de acción.
// - Datos importados: solo se leen números finitos (acotados) y colores #rgb/#rrggbb;
//   nunca se escribe HTML ni se usan cadenas del proyecto como estilos.
// - Animación breve de despiece vertical y ensamblaje; estática con reduced motion.

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
// Límite de seguridad contra archivos enormes. Por debajo no se pierde ninguna pieza; si un
// proyecto lo supera, la cuenta queda en canvas.dataset (piezas/total) y en el controlador.
const MAX_ITEMS = 240;
const OBLIQUE_MAX = 14;  // más piezas: vista cenital, que no se tapa
const ANIMATE_MAX = 60;  // más piezas: fotograma final estático
const FALLBACK = ['#2f6fd6', '#35a853', '#d93a2b', '#e0a43a', '#7a5bd6', '#6b7686'];
const INK = [18, 24, 38];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const finite = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const norm = ([x, y, z]) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Luz de estudio: principal arriba a la izquierda y algo al frente, relleno suave a la derecha.
const KEY = norm([-0.5, 0.18, 0.86]);
const FILL = norm([0.75, 0.55, 0.35]);
const SHADOW_DIR = (() => { const l = Math.hypot(KEY[0], KEY[1]); return [-KEY[0] / l, -KEY[1] / l]; })();

const live = new WeakMap();

export function renderPreview(element, project) {
  if (!element) return null;
  live.get(element)?.destroy();
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
  element.replaceChildren(canvas);
  const ctx = canvas.getContext('2d');
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  let scene = null;
  try { scene = buildScene(project); } catch { scene = null; }
  const animated = !reduced && scene?.kind === 'pieces' && scene.items.length <= ANIMATE_MAX;
  let layout = null;
  let raf = 0;
  let timer = 0;
  let start = 0;
  let done = true;
  canvas.dataset.piezas = String(scene?.shown ?? 0);
  canvas.dataset.total = String(scene?.total ?? 0);
  canvas.dataset.vista = scene?.cam ? (scene.cam.top ? 'cenital' : 'oblicua') : scene?.kind ?? 'vacia';

  function size() {
    const box = element.getBoundingClientRect();
    const dpr = clamp(globalThis.devicePixelRatio || 1, 1, 3);
    const w = Math.max(1, Math.round((box.width || 560) * dpr));
    const h = Math.max(1, Math.round((box.height || 340) * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    layout = scene ? fit(scene, w, h) : null;
  }

  // Siempre síncrono: el lienzo nunca queda transparente esperando a requestAnimationFrame.
  function paint(t) {
    if (!layout) return;
    draw(ctx, scene, layout, scene.kind === 'pieces' ? liftsAt(scene, t, layout.k) : null, canvas.width, canvas.height);
    canvas.dataset.estado = Number.isFinite(t) ? 'animando' : 'final';
  }

  function finish() {
    done = true;
    cancelAnimationFrame(raf); raf = 0;
    clearTimeout(timer); timer = 0;
    paint(Infinity);
  }

  function tick(now) {
    raf = 0;
    if (done) return;
    if (!start) start = now;
    const t = now - start;
    if (t >= scene.duration) return finish();
    paint(t);
    raf = requestAnimationFrame(tick);
  }

  // Respaldo: si los fotogramas no llegan (pestaña o panel en segundo plano), queda el final.
  function watchdog() {
    if (done) return;
    if (!start) return finish();
    const left = scene.duration - (performance.now() - start);
    if (left <= 0) return finish();
    timer = setTimeout(watchdog, left + 400);
  }

  function play() {
    cancelAnimationFrame(raf); clearTimeout(timer);
    if (!animated) return finish();
    done = false; start = 0;
    paint(0);
    raf = requestAnimationFrame(tick);
    timer = setTimeout(watchdog, scene.duration + 800);
  }

  // Al cambiar de tamaño se recalcula el encuadre y se repinta en el mismo instante.
  function resize() {
    size();
    paint(done ? Infinity : start ? performance.now() - start : 0);
  }

  const motion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const onMotion = (e) => { if (e.matches) finish(); };
  motion?.addEventListener?.('change', onMotion);
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  observer?.observe(element);
  size();
  play();

  const controller = {
    get shown() { return scene?.shown ?? 0; },
    get total() { return scene?.total ?? 0; },
    get view() { return canvas.dataset.vista; },
    replay: play,
    finish,
    destroy() {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      observer?.disconnect();
      motion?.removeEventListener?.('change', onMotion);
      canvas.remove();
      if (live.get(element) === controller) live.delete(element);
    },
  };
  live.set(element, controller);
  return controller;
}

// ---------- Datos → escena ----------

function parseColor(value, i) {
  const s = typeof value === 'string' ? value.trim() : '';
  let m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) return [0, 2, 4].map((k) => parseInt(m[1].slice(k, k + 2), 16));
  m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) return [...m[1]].map((c) => parseInt(c + c, 16));
  return parseColor(FALLBACK[i % FALLBACK.length], 0);
}

function readPart(p, i) {
  const size = (v) => clamp(finite(v, 0) > 0 ? v : 5, 0.5, 500);
  return { disc: p.forma === 'disc', length: size(p.largoCm), width: size(p.anchoCm), rgb: parseColor(p.color, i) };
}

function buildScene(project) {
  const station = project && typeof project === 'object' ? project.estacion ?? {} : {};
  const tableCm = clamp(finite(station?.anchoCm, 100), 10, 2000);
  const list = Array.isArray(project?.piezas) ? project.piezas.filter((p) => p && typeof p === 'object') : [];
  const parts = new Map();
  list.forEach((p, i) => { if (typeof p.id === 'string' && !parts.has(p.id)) parts.set(p.id, readPart(p, i)); });
  const steps = Array.isArray(project?.secuencia?.pasos) ? project.secuencia.pasos.filter((s) => s && typeof s === 'object') : [];

  const placed = [];
  let wanted = 0;
  for (const step of steps) {
    if (step.tipo !== 'colocar') continue;
    const o = step.objetivo ?? {};
    const part = parts.get(o.pieza);
    const x = finite(o.x, NaN), y = finite(o.y, NaN);
    if (!part || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (++wanted > MAX_ITEMS) continue;
    placed.push({ part, x: clamp(x, -5, 5) * tableCm, y: clamp(y, -5, 5) * tableCm, angle: (finite(o.angulo, 0) % 360) * RAD });
  }
  let items = placed;
  let total = wanted;
  if (!items.length && parts.size) { total = parts.size; items = kitLayout([...parts.values()].slice(0, MAX_ITEMS)); }
  if (!items.length) return actionScene(station, steps);
  const scene = pieceScene(items);
  scene.shown = items.length;
  scene.total = total;
  return scene;
}

// Piezas sin colocar: un kit ordenado en filas, de mayor a menor.
function kitLayout(parts) {
  const sorted = [...parts].sort((a, b) => b.length * b.width - a.length * a.width);
  const area = sorted.reduce((s, p) => s + (p.length + 2) * (p.width + 2), 0);
  const rowMax = Math.max(sorted[0].length, Math.sqrt(area) * 1.8);
  const gap = Math.max(1.5, 0.18 * Math.sqrt(area / sorted.length));
  const items = [];
  let x = 0, y = 0, rowDepth = 0;
  for (const part of sorted) {
    if (x > 0 && x + part.length > rowMax) { x = 0; y += rowDepth + gap; rowDepth = 0; }
    items.push({ part, x: x + part.length / 2, y: y + part.width / 2, angle: 0, rowY: y });
    x += part.length + gap;
    rowDepth = Math.max(rowDepth, part.width);
  }
  return items;
}

// Proyectos sin piezas que mostrar: mesa cenital con los puntos de acción de cada paso.
function actionScene(station, steps) {
  const ratio = clamp(finite(station?.alto, 0.625), 0.2, 2);
  const points = [];
  let total = 0;
  for (const s of steps) {
    const x = finite(s.objetivo?.x, NaN), y = finite(s.objetivo?.y, NaN);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (++total <= MAX_ITEMS) points.push([clamp(x, 0, 1), clamp(y, 0, ratio)]);
  }
  return points.length ? { kind: 'actions', ratio, points, shown: points.length, total } : null;
}

// ---------- Geometría ----------

function roundedRect(a, b, r, seg) {
  const pts = [];
  const corners = [[a - r, b - r, 0], [-a + r, b - r, 90], [-a + r, -b + r, 180], [a - r, -b + r, 270]];
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= seg; i++) {
      const t = (start + (90 * i) / seg) * RAD;
      pts.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
    }
  }
  return pts;
}

function ellipse(a, b, n) {
  const pts = [];
  for (let i = 0; i < n; i++) pts.push([a * Math.cos((i / n) * TAU), b * Math.sin((i / n) * TAU)]);
  return pts;
}

const area = (pts) => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;

function buildItem(item, index, many) {
  const { part } = item;
  const minD = Math.min(part.length, part.width), maxD = Math.max(part.length, part.width);
  const height = part.disc ? clamp(0.4 * minD, 0.5, 8) : clamp(Math.min(0.42 * minD, 0.055 * maxD + 0.7), 0.5, 6);
  const bevel = Math.min(height * 0.32, minD * 0.12, 0.9);
  const radius = Math.max(bevel * 1.15, Math.min(minD * 0.09, 1.4));
  const local = part.disc ? ellipse(part.length / 2, part.width / 2, many ? 40 : 96)
    : roundedRect(part.length / 2, part.width / 2, Math.min(radius, minD / 2 - 0.01), 8);
  const c = Math.cos(item.angle), s = Math.sin(item.angle);
  let outline = local.map(([x, y]) => [item.x + x * c - y * s, item.y + x * s + y * c]);
  if (area(outline) < 0) outline.reverse();
  const n = outline.length;
  const edgeNormals = outline.map((p, i) => {
    const q = outline[(i + 1) % n];
    const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1;
    return [dy / l, -dx / l];
  });
  const vertexNormals = outline.map((_, i) => {
    const a = edgeNormals[(i - 1 + n) % n], b = edgeNormals[i];
    const x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1;
    const nx = x / l, ny = y / l;
    const k = Math.max(0.3, nx * b[0] + ny * b[1]);
    return [nx / k, ny / k];
  });
  // Anillos del bisel: 0 = arranque del canto (z = alto − bisel), último = cara superior.
  const STEPS = 5;
  const rings = [];
  for (let k = 0; k <= STEPS; k++) {
    const a = (k / STEPS) * (Math.PI / 2);
    const inset = bevel * (1 - Math.cos(a));
    rings.push({
      z: height - bevel + bevel * Math.sin(a),
      pts: outline.map((p, i) => [p[0] - vertexNormals[i][0] * inset, p[1] - vertexNormals[i][1] * inset]),
    });
  }
  const cx = outline.reduce((s, p) => s + p[0], 0) / n, cy = outline.reduce((s, p) => s + p[1], 0) / n;
  const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  return { index, part, outline, box, edgeNormals, rings, height, bevel, center: [cx, cy], base: 0, lift: 0, supports: [] };
}

// SAT entre polígonos convexos. Devuelve el eje que los separa o null si se solapan.
function separatingAxis(a, b, eps = 0.05) {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      let nx = q[1] - p[1], ny = p[0] - q[0];
      const l = Math.hypot(nx, ny); if (!l) continue;
      nx /= l; ny /= l;
      let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
      for (const v of a) { const d = v[0] * nx + v[1] * ny; amin = Math.min(amin, d); amax = Math.max(amax, d); }
      for (const v of b) { const d = v[0] * nx + v[1] * ny; bmin = Math.min(bmin, d); bmax = Math.max(bmax, d); }
      if (amax <= bmin + eps) return [nx, ny];
      if (bmax <= amin + eps) return [-nx, -ny];
    }
  }
  return null;
}

// Descarte barato antes del SAT: cajas que no se tocan en planta.
const boxesApart = (a, b, eps = 0.05) =>
  a.box[2] <= b.box[0] + eps || b.box[2] <= a.box[0] + eps || a.box[3] <= b.box[1] + eps || b.box[3] <= a.box[1] + eps;
const planApart = (a, b) => boxesApart(a, b) || Boolean(separatingAxis(a.outline, b.outline));

function hull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const v of p) { while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), v) <= 0) lower.pop(); lower.push(v); }
  for (const v of p.reverse()) { while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), v) <= 0) upper.pop(); upper.push(v); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function insideConvex(poly, [x, y]) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const c = (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
    if (Math.abs(c) < 1e-9) continue;
    if (sign && Math.sign(c) !== sign) return false;
    sign = Math.sign(c);
  }
  return true;
}

// ---------- Cámara ----------

function camera(theta, phi, top) {
  const ct = Math.cos(theta), st = Math.sin(theta), cp = Math.cos(phi), sp = Math.sin(phi);
  const view = [-cp * st, cp * ct, sp];
  // El brillo usa siempre la cámara de estudio para que el material no cambie en cenital.
  const studio = top ? [-0.5 * Math.cos(0.66), 0.87 * Math.cos(0.66), Math.sin(0.66)] : view;
  const half = norm([KEY[0] + studio[0], KEY[1] + studio[1], KEY[2] + studio[2]]);
  return {
    top, view, half,
    // Mundo (cm, z hacia arriba) → plano de la imagen, sin escala.
    project(x, y, z) {
      const xr = x * ct + y * st, yr = -x * st + y * ct;
      return [xr, yr * sp - z * cp];
    },
  };
}

// En vista cenital la altura se insinúa con una leve perspectiva alrededor de cada pieza.
function point(cam, item, x, y, z, persp) {
  if (cam.top && persp) {
    const k = 1 + z / persp;
    x = item.center[0] + (x - item.center[0]) * k;
    y = item.center[1] + (y - item.center[1]) * k;
  }
  return cam.project(x, y, z);
}

function silhouette(cam, item, lift, persp) {
  const z0 = item.base + lift;
  const pts = [];
  for (const p of item.outline) pts.push(point(cam, item, p[0], p[1], z0, persp));
  for (const p of item.rings[0].pts) pts.push(point(cam, item, p[0], p[1], z0 + item.rings[0].z, persp));
  for (const p of item.rings.at(-1).pts) pts.push(point(cam, item, p[0], p[1], z0 + item.height, persp));
  return hull(pts);
}

// Orden de dibujo exacto para prismas convexos; null si hay un ciclo.
function drawOrder(items, cam, explode) {
  const n = items.length;
  const before = items.map(() => new Set());
  const shapes = items.map((it) => hull([...silhouette(cam, it, 0, 0), ...silhouette(cam, it, explode[it.index], 0)]));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = items[i], b = items[j];
      const stacked = !planApart(a, b);
      if (!stacked && cam.top) continue;
      if (!stacked && separatingAxis(shapes[i], shapes[j], 0)) continue;
      let first;
      if (stacked) first = a.base <= b.base ? a : b;
      else {
        const axis = separatingAxis(a.outline, b.outline);
        const g = axis[0] * cam.view[0] + axis[1] * cam.view[1];
        if (Math.abs(g) < 1e-6) continue;
        first = g > 0 ? a : b;
      }
      const second = first === a ? b : a;
      before[second.index].add(first.index);
    }
  }
  const order = [];
  const placed = new Set();
  while (order.length < n) {
    const next = items.find((it) => !placed.has(it.index) && [...before[it.index]].every((k) => placed.has(k)));
    if (!next) return null;
    placed.add(next.index); order.push(next);
  }
  return order;
}

// Fracción de la cara superior de cada pieza que la cámara no deja ver y que nada cubre en planta.
function worstOcclusion(order, cam) {
  let worst = 0;
  const shapes = order.map((it) => silhouette(cam, it, 0, 0));
  order.forEach((a, i) => {
    const top = a.rings.at(-1).pts;
    const samples = [a.center];
    for (let k = 0; k < top.length; k += Math.max(1, Math.floor(top.length / 16))) {
      for (const f of [0.45, 0.85]) samples.push([a.center[0] + (top[k][0] - a.center[0]) * f, a.center[1] + (top[k][1] - a.center[1]) * f]);
    }
    const z = a.base + a.height;
    let hidden = 0;
    for (const s of samples) {
      const q = cam.project(s[0], s[1], z);
      for (let j = i + 1; j < order.length; j++) {
        // Lo que otra pieza cubre de verdad en planta está tapado con razón.
        if (insideConvex(order[j].outline, s)) continue;
        if (insideConvex(shapes[j], q)) { hidden++; break; }
      }
    }
    worst = Math.max(worst, hidden / samples.length);
  });
  return worst;
}

function pieceScene(raw) {
  const many = raw.length > 40;
  const items = raw.map((item, i) => buildItem(item, i, many));
  // Apilar en el orden de los pasos.
  items.forEach((it, i) => {
    for (let j = 0; j < i; j++) {
      const below = items[j];
      if (planApart(it, below)) continue;
      const top = below.base + below.height;
      if (top > it.base + 1e-6) { it.base = top; it.supports = []; }
      if (Math.abs(top - it.base) < 1e-6) it.supports.push(below);
    }
  });
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const it of items) for (const [x, y] of it.outline) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const span = Math.max(maxX - minX, maxY - minY, 1);
  const tallest = Math.max(...items.map((it) => it.base + it.height));
  // Despiece: la primera pieza queda en su sitio y cada una de las demás flota un nivel más.
  // La torre del despiece se limita para que el encuadre no encoja con secuencias largas.
  const spacing = Math.min(Math.max(0.12 * span, 1.25 * Math.max(...items.map((it) => it.height))),
    (0.9 * span) / Math.max(1, items.length - 1));
  const explode = items.map((_, i) => spacing * i);

  let chosen = null;
  if (items.length <= OBLIQUE_MAX) {
    for (const theta of [30, -30, 52]) {
      const cam = camera(theta * RAD, 38 * RAD, false);
      const order = drawOrder(items, cam, explode);
      if (!order) continue;
      const occ = worstOcclusion(order, cam);
      if (!chosen || occ < chosen.occ - 0.02) chosen = { cam, order, occ };
      if (occ < 0.12) break;
    }
  }
  if (!chosen || chosen.occ > 0.3) {
    const cam = camera(0, 90 * RAD, true);
    chosen = { cam, order: drawOrder(items, cam, explode) ?? items };
  }
  const n = items.length;
  const stagger = clamp(1100 / Math.max(1, n - 1), 30, 300);
  const hold = 240, travel = 720;
  return {
    kind: 'pieces', items, order: chosen.order, cam: chosen.cam, span, tallest, explode,
    persp: 3.2 * span, hold, stagger, travel, duration: hold + stagger * Math.max(0, n - 1) + travel + 30,
  };
}

const smooth = (x) => x * x * (3 - 2 * x);
const easeDrop = (x) => 1 - Math.pow(1 - smooth(x), 2.2);

function liftsAt(scene, t, k = 1) {
  return scene.items.map((it, i) => {
    if (!Number.isFinite(t)) return 0;
    const local = clamp((t - scene.hold - i * scene.stagger) / scene.travel, 0, 1);
    return k * scene.explode[i] * (1 - easeDrop(local));
  });
}

// Encuadre: la composición final centrada y llena; el despiece cabe sin cortar.
function fit(scene, W, H) {
  if (scene.kind === 'actions') {
    const pad = Math.min(W, H) * 0.1;
    const s = Math.min((W - pad * 2) / 1, (H - pad * 2) / scene.ratio);
    return { s, ox: (W - s) / 2, oy: (H - s * scene.ratio) / 2 };
  }
  const { cam, items, explode, persp } = scene;
  const box = (lifts) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    items.forEach((it, i) => {
      for (const [x, y] of silhouette(cam, it, lifts[i], cam.top ? persp : 0)) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    });
    return { x0, x1, y0, y1 };
  };
  const final = box(items.map(() => 0));
  const exploded = box(explode);
  const padX = W * 0.06, padTop = H * 0.07, padBottom = H * 0.1;
  const shadowRoom = 0.06 * scene.span;
  const fw = final.x1 - final.x0 + shadowRoom, fh = final.y1 - final.y0 + shadowRoom;
  let s = Math.min((W - padX * 2) / fw, (H - padTop - padBottom) / fh);
  const ew = Math.max(exploded.x1, final.x1) - Math.min(exploded.x0, final.x0);
  const eh = Math.max(exploded.y1, final.y1) - Math.min(exploded.y0, final.y0);
  s = Math.min(s, Math.max(s * 0.9, Math.min((W - padX) / ew, (H - padTop * 0.6) / (eh + shadowRoom))));
  let ox = W / 2 - s * (final.x0 + final.x1) / 2;
  let oy = (padTop + H - padBottom) / 2 - s * (final.y0 + final.y1) / 2;
  // Si el despiece se sale por arriba, bajar la composición sin cortar la base.
  const topNeeded = padTop * 0.5 - (oy + s * exploded.y0);
  if (topNeeded > 0) oy += Math.min(topNeeded, H - padBottom * 0.5 - (oy + s * final.y1));
  // Si aun así no cabe, se acorta el despiece en lugar de cortar piezas contra el borde.
  let k = 1;
  const fits = (b) => oy + s * b.y0 >= padTop * 0.45 && ox + s * b.x0 >= 2 && ox + s * b.x1 <= W - 2;
  while (k > 0.05 && !fits(box(explode.map((e) => e * k)))) k -= 0.05;
  return { s, ox, oy, k: Math.max(0, k) };
}

// ---------- Color y luz ----------

const toLin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const toSrgb = (l) => { l = clamp(l, 0, 1); return Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055)); };
const css = (rgb, a = 1) => (a >= 1 ? `rgb(${rgb[0]},${rgb[1]},${rgb[2]})` : `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`);

// Material satinado: difusa + cielo + relleno + brillo ancho y suave.
function shade(base, n, cam, gain = 1) {
  const lin = base.map(toLin);
  const diffuse = 0.1 + 0.22 * (n[2] * 0.5 + 0.5) + 0.82 * Math.max(0, dot(n, KEY)) + 0.2 * Math.max(0, dot(n, FILL));
  const spec = 0.16 * Math.max(0, dot(n, cam.half)) ** 22 + 0.05 * Math.max(0, dot(n, cam.half)) ** 4;
  return lin.map((c) => toSrgb((c * diffuse + spec) * gain));
}

function palette(scene) {
  const { cam } = scene;
  for (const it of scene.items) {
    const base = it.part.rgb;
    it.sideColors = it.edgeNormals.map(([x, y]) => shade(base, [x, y, 0], cam));
    it.sideLow = it.edgeNormals.map(([x, y]) => shade(base, [x, y, 0], cam, 0.72));
    it.bandColors = [];
    for (let k = 0; k < it.rings.length - 1; k++) {
      const a = ((k + 0.5) / (it.rings.length - 1)) * (Math.PI / 2);
      it.bandColors.push(it.edgeNormals.map(([x, y]) => shade(base, [x * Math.cos(a), y * Math.cos(a), Math.sin(a)], cam)));
    }
    it.topColor = shade(base, [0, 0, 1], cam);
    it.topLight = shade(base, norm([-0.06, -0.03, 1]), cam, 1.05);
    it.topDark = shade(base, norm([0.05, 0.04, 1]), cam, 0.93);
    it.underColor = shade(base, norm([0, 1, 0.4]), cam, 0.85);
  }
  scene.colored = true;
}

// ---------- Dibujo ----------

function path(ctx, pts) {
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

// Sombra difusa: se dibuja la forma fuera del lienzo y solo cae su sombra desenfocada.
function softShadow(ctx, polys, blur, alpha, W) {
  if (alpha <= 0.002 || !polys.length) return;
  const off = W + 4000;
  ctx.save();
  ctx.shadowColor = css(INK, clamp(alpha, 0, 1));
  ctx.shadowBlur = Math.max(0, blur);
  ctx.shadowOffsetX = off;
  ctx.fillStyle = '#000';
  ctx.beginPath();
  for (const poly of polys) path(ctx, poly.map(([x, y]) => [x - off, y]));
  ctx.fill();
  ctx.restore();
}

function draw(ctx, scene, layout, lifts, W, H) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (scene.kind === 'actions') return drawActions(ctx, scene, layout, W);
  if (!scene.colored) palette(scene);
  const { cam, order, persp } = scene;
  const { s, ox, oy } = layout;
  const P = cam.top ? persp : 0;
  const screen = (it, x, y, z) => { const [u, v] = point(cam, it, x, y, z, P); return [ox + s * u, oy + s * v]; };
  const groundVec = (d) => { const [a, b] = cam.project(SHADOW_DIR[0] * d, SHADOW_DIR[1] * d, 0); const [c0, c1] = cam.project(0, 0, 0); return [s * (a - c0), s * (b - c1)]; };

  const geo = new Map();
  for (const it of scene.items) {
    const lift = lifts[it.index];
    const z0 = it.base + lift;
    geo.set(it, {
      lift, z0,
      bottom: it.outline.map(([x, y]) => screen(it, x, y, z0)),
      rings: it.rings.map((r) => r.pts.map(([x, y]) => screen(it, x, y, z0 + r.z))),
      sil: silhouette(cam, it, lift, P).map(([u, v]) => [ox + s * u, oy + s * v]),
    });
  }
  const footprint = (it, z, shift) => {
    const [dx, dy] = groundVec(shift);
    return it.outline.map(([x, y]) => { const [u, v] = screen(it, x, y, z); return [u + dx, v + dy]; });
  };

  // Sombra ambiental de todo el conjunto sobre el blanco.
  const cm = s;
  softShadow(ctx, scene.items.map((it) => footprint(it, 0, 0.4 + 0.1 * scene.tallest)), cm * 0.11 * scene.span, 0.13, W);
  softShadow(ctx, scene.items.map((it) => footprint(it, 0, 0.15)), cm * 0.035 * scene.span, 0.1, W);
  // Contacto en el suelo de las piezas de la base.
  for (const it of scene.items) {
    if (it.base > 0) continue;
    const { lift } = geo.get(it);
    const fade = 1 / (1 + lift / (0.25 * scene.span));
    softShadow(ctx, [footprint(it, 0, 0.2 + lift * 0.35)], cm * (0.5 + lift * 0.35), 0.28 * fade, W);
    softShadow(ctx, [footprint(it, 0, 0.04)], cm * (0.14 + lift * 0.2), 0.42 * fade * fade, W);
  }

  const drawn = [];
  for (const it of order) {
    const g = geo.get(it);
    // Sombras sobre las piezas que la sostienen, recortadas a su cara superior.
    for (const sup of it.supports) {
      const sg = geo.get(sup);
      const height = g.z0 - (sup.base + geo.get(sup).lift + sup.height);
      const fade = 1 / (1 + Math.max(0, height) / (0.2 * scene.span));
      const plane = sup.base + sg.lift + sup.height;
      ctx.save();
      ctx.beginPath(); path(ctx, sg.rings.at(-1)); ctx.clip();
      const after = drawn.slice(drawn.indexOf(sup) + 1);
      for (const other of after) {
        ctx.beginPath(); ctx.rect(0, 0, W, H); path(ctx, geo.get(other).sil); ctx.clip('evenodd');
      }
      softShadow(ctx, [footprint(it, plane, 0.15 + Math.max(0, height) * 0.4)], cm * (0.45 + Math.max(0, height) * 0.3), 0.32 * fade, W);
      softShadow(ctx, [footprint(it, plane, 0.03)], cm * (0.12 + Math.max(0, height) * 0.2), 0.4 * fade * fade, W);
      ctx.restore();
    }
    drawItem(ctx, it, g, cam);
    drawn.push(it);
  }
}

function drawItem(ctx, it, g, cam) {
  const { bottom, rings, sil } = g;
  const n = it.outline.length;
  // Base continua para que no se vean costuras entre caras.
  ctx.beginPath(); path(ctx, sil);
  ctx.fillStyle = css(it.underColor); ctx.fill();

  // Cantos verticales visibles con una leve oclusión hacia abajo.
  const r0 = rings[0];
  for (let i = 0; i < n; i++) {
    const [nx, ny] = it.edgeNormals[i];
    if (nx * cam.view[0] + ny * cam.view[1] <= 1e-4) continue;
    const j = (i + 1) % n;
    const grad = ctx.createLinearGradient((bottom[i][0] + bottom[j][0]) / 2, (bottom[i][1] + bottom[j][1]) / 2, (r0[i][0] + r0[j][0]) / 2, (r0[i][1] + r0[j][1]) / 2);
    grad.addColorStop(0, css(it.sideLow[i]));
    grad.addColorStop(0.55, css(it.sideColors[i]));
    grad.addColorStop(1, css(it.sideColors[i]));
    ctx.beginPath();
    ctx.moveTo(bottom[i][0], bottom[i][1]); ctx.lineTo(bottom[j][0], bottom[j][1]);
    ctx.lineTo(r0[j][0], r0[j][1]); ctx.lineTo(r0[i][0], r0[i][1]); ctx.closePath();
    ctx.fillStyle = grad; ctx.fill();
    ctx.strokeStyle = grad; ctx.lineWidth = 0.6; ctx.stroke();
  }

  // Bisel redondeado: bandas con la normal inclinándose de canto a cara.
  for (let k = 0; k < rings.length - 1; k++) {
    const a = rings[k], b = rings[k + 1];
    const zN = Math.sin(((k + 0.5) / (rings.length - 1)) * (Math.PI / 2));
    const cz = Math.cos(Math.asin(zN));
    for (let i = 0; i < n; i++) {
      const [nx, ny] = it.edgeNormals[i];
      if ((nx * cam.view[0] + ny * cam.view[1]) * cz + zN * cam.view[2] <= 1e-4) continue;
      const j = (i + 1) % n;
      ctx.beginPath();
      ctx.moveTo(a[i][0], a[i][1]); ctx.lineTo(a[j][0], a[j][1]);
      ctx.lineTo(b[j][0], b[j][1]); ctx.lineTo(b[i][0], b[i][1]); ctx.closePath();
      const c = css(it.bandColors[k][i]);
      ctx.fillStyle = c; ctx.fill();
      ctx.strokeStyle = c; ctx.lineWidth = 0.6; ctx.stroke();
    }
  }

  // Cara superior: degradado de estudio y un brillo satinado amplio.
  const top = rings.at(-1);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of top) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  ctx.beginPath(); path(ctx, top);
  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  grad.addColorStop(0, css(it.topLight));
  grad.addColorStop(0.5, css(it.topColor));
  grad.addColorStop(1, css(it.topDark));
  ctx.fillStyle = grad; ctx.fill();
  const w = x1 - x0, h = y1 - y0;
  const sheen = ctx.createRadialGradient(x0 + w * 0.3, y0 + h * 0.28, 0, x0 + w * 0.3, y0 + h * 0.28, Math.max(w, h) * 0.75);
  sheen.addColorStop(0, 'rgba(255,255,255,0.16)');
  sheen.addColorStop(0.6, 'rgba(255,255,255,0.04)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen; ctx.fill();
}

function drawActions(ctx, scene, layout, W) {
  const { s, ox, oy } = layout;
  const w = s, h = s * scene.ratio, r = Math.min(w, h) * 0.04;
  const table = [[ox, oy], [ox + w, oy], [ox + w, oy + h], [ox, oy + h]];
  softShadow(ctx, [table], w * 0.05, 0.12, W);
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(ox, oy, w, h, r); else ctx.rect(ox, oy, w, h);
  const grad = ctx.createLinearGradient(ox, oy, ox + w, oy + h);
  grad.addColorStop(0, '#ffffff'); grad.addColorStop(1, '#eef1f6');
  ctx.fillStyle = grad; ctx.fill();
  ctx.strokeStyle = '#e1e5ec'; ctx.lineWidth = Math.max(1, s * 0.002); ctx.stroke();
  const dot = Math.max(5, s * 0.03);
  for (const [x, y] of scene.points) {
    const cx = ox + x * s, cy = oy + y * s;
    softShadow(ctx, [ellipse(dot, dot, 24).map(([u, v]) => [cx + u, cy + v + dot * 0.2])], dot * 0.6, 0.25, W);
    ctx.beginPath(); ctx.arc(cx, cy, dot, 0, TAU);
    ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.lineWidth = dot * 0.32; ctx.strokeStyle = '#626B17'; ctx.stroke();
  }
}
