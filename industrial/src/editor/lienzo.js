// La mesa vista desde arriba: dibujo y detección de qué hay bajo el mouse. Las posiciones
// van en unidades de mesa (1 = ancho); px = píxeles del lienzo por unidad.

import { RULES } from '../dominio/reglas.js';
import { RAD, cmToTable, inside } from '../dominio/unidades.js';

export const COLORS = {
  table: '#ffffff', ink: '#151619', muted: '#56616a', line: '#d7dbd7', soft: '#f5f6f4', blue: '#626b17',
  blueSoft: '#f0f3d2', green: '#087f57', danger: '#c93636',
};
const bandTop = alto => Math.max(alto * .65, alto - .125);
const FONT = '"Source Sans 3", system-ui, sans-serif';

const pieceOf = (project, step) => project.piezas.find((p) => p.id === step.objetivo.pieza);
const controlRadius = (project) => cmToTable(RULES.buttonRadiusCm, project.estacion.anchoCm);
const sizeOf = (project, piece) => ({
  w: cmToTable(piece.largoCm || 1, project.estacion.anchoCm),
  h: cmToTable(piece.anchoCm || 1, project.estacion.anchoCm),
});

export const needsButton = (project) => project.secuencia.pasos.some((s) => s.tipo === 'colocar' && s.verificacion?.metodo === 'persona');

// Punto del que se tira para girar la pieza del paso.
export function rotationHandle(project, step) {
  if (step?.tipo !== 'colocar') return null;
  const piece = pieceOf(project, step);
  if (!piece) return null;
  const reach = sizeOf(project, piece).w / 2 + 0.035;
  const { x, y, angulo = 0 } = step.objetivo;
  return { x: x + Math.cos(angulo * RAD) * reach, y: y + Math.sin(angulo * RAD) * reach };
}

function onStep(project, step, x, y) {
  const o = step.objetivo;
  const dx = x - o.x;
  const dy = y - o.y;
  const piece = step.tipo === 'colocar' ? pieceOf(project, step) : null;
  if (!piece) return Math.hypot(dx, dy) <= controlRadius(project);
  const a = (o.angulo ?? 0) * RAD;
  const along = dx * Math.cos(a) + dy * Math.sin(a);
  const across = -dx * Math.sin(a) + dy * Math.cos(a);
  const { w, h } = sizeOf(project, piece);
  const min = 0.018; // las piezas angostas también se tienen que poder agarrar
  return Math.abs(along) <= Math.max(w / 2, min) && Math.abs(across) <= Math.max(h / 2, min);
}

// El paso elegido va primero: puede haber varios destinos encimados.
export function hitTest(project, selected, x, y) {
  const steps = project.secuencia.pasos;
  const current = steps.find((s) => s.id === selected);
  const handle = rotationHandle(project, current);
  if (handle && Math.hypot(handle.x - x, handle.y - y) <= 0.02) return { kind: 'giro', id: current.id };
  if (current && onStep(project, current, x, y)) return { kind: 'paso', id: current.id };
  const step = [...steps].reverse().find((s) => onStep(project, s, x, y));
  if (step) return { kind: 'paso', id: step.id };
  const { boton, contenedores } = project.estacion;
  if (needsButton(project) && Math.hypot(boton.x - x, boton.y - y) <= controlRadius(project)) return { kind: 'boton', id: 'boton' };
  const bin = contenedores.find((b) => inside(b, x, y));
  return bin ? { kind: 'contenedor', id: bin.id } : null;
}

// Para la bandeja y la lista: la pieza dibujada en un canvas pequeño.
export function drawPieceIcon(canvas, piece) {
  const g = canvas.getContext('2d');
  const size = canvas.width;
  g.clearRect(0, 0, size, size);
  const scale = (size * 0.76) / Math.max(piece.largoCm || 1, piece.anchoCm || 1);
  const w = (piece.largoCm || 1) * scale;
  const h = (piece.anchoCm || 1) * scale;
  g.save();
  g.translate(size / 2, size / 2 - size * 0.02);
  g.beginPath();
  if (piece.forma === 'disc') g.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
  else g.roundRect(-w / 2, -h / 2, w, h, Math.min(w, h) * 0.18);
  const fill = g.createLinearGradient(0, -h / 2, 0, h / 2);
  fill.addColorStop(0, lighten(piece.color, 0.22));
  fill.addColorStop(1, piece.color);
  g.fillStyle = fill;
  g.shadowColor = 'rgba(21,23,26,0.22)';
  g.shadowBlur = size * 0.08;
  g.shadowOffsetY = size * 0.04;
  g.fill();
  g.shadowColor = 'transparent';
  g.strokeStyle = 'rgba(21,23,26,0.14)';
  g.lineWidth = 1.5;
  g.stroke();
  g.restore();
}

function lighten(hex, amount) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  if (!Number.isFinite(n)) return hex;
  const mix = (c) => Math.round(c + (255 - c) * amount);
  return `rgb(${mix((n >> 16) & 255)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
}

const font = (weight, size) => `${weight} ${size}px ${FONT}`;

function circle(g, x, y, r, stroke, width = 2, fill = null) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  g.strokeStyle = stroke;
  g.lineWidth = width;
  g.stroke();
}

function shape(g, project, piece, at, angle, px, pad = 0) {
  const { w, h } = sizeOf(project, piece);
  g.translate(at.x * px, at.y * px);
  g.rotate(angle);
  g.beginPath();
  if (piece.forma === 'disc') g.ellipse(0, 0, (w * px) / 2 + pad, (h * px) / 2 + pad, 0, 0, Math.PI * 2);
  else g.roundRect((-w * px) / 2 - pad, (-h * px) / 2 - pad, w * px + pad * 2, h * px + pad * 2, Math.min(w, h) * px * 0.1 + pad);
}

function solidPiece(g, project, piece, at, angle, px, { alpha = 1, lift = false, dashed = false, outline = 'rgba(21,23,26,0.16)', width = 1, ring = null } = {}) {
  g.save();
  shape(g, project, piece, at, angle, px);
  g.globalAlpha = alpha;
  g.shadowColor = `rgba(21,23,26,${lift ? 0.26 : 0.14})`;
  g.shadowBlur = lift ? 26 : 12;
  g.shadowOffsetY = lift ? 10 : 4;
  const { h } = sizeOf(project, piece);
  const fill = g.createLinearGradient(0, (-h * px) / 2, 0, (h * px) / 2);
  fill.addColorStop(0, lighten(piece.color, 0.2));
  fill.addColorStop(1, piece.color);
  g.fillStyle = fill;
  g.fill();
  g.shadowColor = 'transparent';
  g.globalAlpha = 1;
  if (dashed) g.setLineDash([9, 6]);
  g.strokeStyle = outline;
  g.lineWidth = width;
  g.stroke();
  g.restore();
  if (ring) {
    g.save();
    shape(g, project, piece, at, angle, px, 5);
    g.strokeStyle = ring;
    g.lineWidth = 2;
    g.stroke();
    g.restore();
  }
}

function wrapText(g, text, x, y, width, lineHeight) {
  const lines = [''];
  for (const word of String(text).split(/\s+/)) {
    const last = lines.length - 1;
    const joined = lines[last] ? `${lines[last]} ${word}` : word;
    if (g.measureText(joined).width > width && lines[last]) lines.push(word);
    else lines[last] = joined;
  }
  lines.slice(0, 2).forEach((line, i) => g.fillText(line, x, y + i * lineHeight, width));
}

// La cuadrícula (cada 5 cm) solo aparece si se pide.
function background(g, project, px, height, grid, u) {
  g.fillStyle = COLORS.table;
  g.fillRect(0, 0, px, height);
  if (grid) {
    const step = cmToTable(5, project.estacion.anchoCm) * px;
    g.fillStyle = '#eceef2';
    for (let x = step; x < px; x += step) g.fillRect(Math.round(x), 0, 1, height);
    for (let y = step; y < height; y += step) g.fillRect(0, Math.round(y), px, 1);
  }
  g.fillStyle = 'rgba(245,246,248,0.7)';
  g.fillRect(0, bandTop(project.estacion.alto) * px, px, height - bandTop(project.estacion.alto) * px);
  g.fillStyle = COLORS.line;
  g.fillRect(0, bandTop(project.estacion.alto) * px, px, 1);
  g.fillStyle = '#8a929e';
  g.font = font(500, 10.5 * u);
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillText(`Mesa ${project.estacion.anchoCm} cm`, 12 * u, height - 10 * u);
}

// view: { selected, instruction, note, tone, guides, ghost, hover, grid, unit,
//         sim: { pointer, placed, progress }, play: { index, flying, pulse } }
// unit: unidades del lienzo por píxel en pantalla, para que los textos no se encojan.
export function draw(g, project, px, view) {
  const { estacion } = project;
  const height = estacion.alto * px;
  const steps = project.secuencia.pasos;
  const radius = controlRadius(project) * px;
  const u = view.unit ?? 1;
  const current = steps.find((s) => s.id === view.selected);
  const currentIndex = steps.indexOf(current);
  const running = Boolean(view.sim || view.play);

  g.clearRect(0, 0, px, height);
  background(g, project, px, height, view.grid, u);
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  for (const bin of estacion.contenedores) {
    const origin = current?.objetivo.contenedor === bin.id;
    const x = (bin.x - bin.w / 2) * px;
    const y = (bin.y - bin.h / 2) * px;
    g.beginPath();
    g.roundRect(x, y, bin.w * px, bin.h * px, 14);
    g.fillStyle = origin ? COLORS.blueSoft : COLORS.soft;
    g.fill();
    g.strokeStyle = origin ? '#c4d143' : view.hover === bin.id ? '#b7bdc7' : COLORS.line;
    g.lineWidth = origin ? 2 : 1.5;
    g.stroke();
    g.fillStyle = origin ? COLORS.blue : COLORS.muted;
    g.font = font(600, 13 * u);
    g.fillText(bin.nombre, bin.x * px, bin.y * px);
    const used = new Set(steps.filter((s) => s.objetivo.contenedor === bin.id).map((s) => s.objetivo.pieza));
    let dot = 0;
    for (const id of used) {
      const piece = project.piezas.find((p) => p.id === id);
      if (!piece) continue;
      g.fillStyle = piece.color;
      g.beginPath();
      g.arc((bin.x - bin.w / 2) * px + 14 + dot++ * 14, (bin.y + bin.h / 2) * px - 12, 5, 0, Math.PI * 2);
      g.fill();
    }
  }

  if (needsButton(project)) {
    const { x, y } = estacion.boton;
    circle(g, x * px, y * px, radius, COLORS.green, 1.5, '#eefaf5');
    g.fillStyle = COLORS.green;
    g.font = font(700, 11 * u);
    g.fillText('LISTO', x * px, y * px);
  }

  // Ruta del contenedor al destino del paso elegido.
  if (current?.tipo === 'colocar' && !running) {
    const bin = estacion.contenedores.find((b) => b.id === current.objetivo.contenedor);
    if (bin) route(g, bin.x * px, bin.y * px, current.objetivo.x * px, current.objetivo.y * px);
  }

  // En el editor se ven todos los destinos; al simular o animar, lo ya armado y el actual.
  const upTo = view.play ? view.play.index : currentIndex;
  const visible = running ? steps.slice(0, upTo + 1) : steps;
  const ordered = [...visible.filter((s) => s !== current), ...(current ? [current] : [])];
  for (const step of ordered) {
    const on = step === current;
    const hover = step.id === view.hover && !on;
    const o = step.objetivo;
    const piece = step.tipo === 'colocar' ? pieceOf(project, step) : null;
    if (running && !on && !piece) continue;
    if (view.play && on && view.play.flying) continue; // se dibuja volando
    if (piece) {
      const angle = (o.angulo ?? 0) * RAD;
      if (running) solidPiece(g, project, piece, o, angle, px, on ? { alpha: 0.18, dashed: true, outline: COLORS.blue, width: 2 } : {});
      else solidPiece(g, project, piece, o, angle, px, on ? { lift: true, ring: COLORS.blue } : { alpha: hover ? 0.85 : 0.55 });
    } else {
      circle(g, o.x * px, o.y * px, radius, on ? COLORS.blue : hover ? COLORS.muted : '#b7bdc7', on ? 2 : 1.5, on ? 'rgba(98,107,23,0.08)' : null);
      if (step.tipo === 'girar') turnArrow(g, o.x * px, o.y * px, radius + 9, Math.sign(o.grados || 1), on ? COLORS.blue : '#8a929e');
    }
    badge(g, steps.indexOf(step) + 1, o, px, on, u);
  }

  const handle = running ? null : rotationHandle(project, current);
  if (handle) {
    g.beginPath();
    g.moveTo(current.objetivo.x * px, current.objetivo.y * px);
    g.lineTo(handle.x * px, handle.y * px);
    g.strokeStyle = 'rgba(98,107,23,0.45)';
    g.lineWidth = 1.5;
    g.stroke();
    circle(g, handle.x * px, handle.y * px, 7.5 * u, COLORS.blue, 2, '#fff');
    circle(g, handle.x * px, handle.y * px, 2.5 * u, COLORS.blue, 1, COLORS.blue);
  }

  for (const guide of view.guides ?? []) {
    g.save();
    g.strokeStyle = 'rgba(98,107,23,0.7)';
    g.setLineDash([4, 4]);
    g.lineWidth = 1;
    g.beginPath();
    if (guide.axis === 'x') {
      g.moveTo(guide.at * px, 0);
      g.lineTo(guide.at * px, bandTop(project.estacion.alto) * px);
    } else {
      g.moveTo(0, guide.at * px);
      g.lineTo(px, guide.at * px);
    }
    g.stroke();
    g.restore();
  }

  if (view.ghost) {
    const { piece, x, y, angle = 0 } = view.ghost;
    solidPiece(g, project, piece, { x, y }, angle * RAD, px, { alpha: 0.6, lift: true, dashed: true, outline: COLORS.blue, width: 2 });
  }

  if (view.play?.flying) {
    const { piece, x, y, angle } = view.play.flying;
    solidPiece(g, project, piece, { x, y }, angle * RAD, px, { lift: true });
  }
  if (view.play?.pulse && current && current.tipo !== 'colocar') {
    const { x, y } = current.objetivo;
    const k = view.play.pulse;
    g.save();
    g.globalAlpha = 1 - k;
    circle(g, x * px, y * px, radius * (1 + k), current.tipo === 'girar' ? COLORS.blue : COLORS.green, 3);
    g.restore();
  }

  if (view.sim) drawSimulation(g, project, px, view.sim, current, radius);

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (!steps.length && !view.ghost) {
    g.fillStyle = COLORS.ink;
    g.font = font(600, 17 * u);
    g.fillText('Arrastra una pieza aquí', px / 2, bandTop(project.estacion.alto) * px * 0.48);
    g.fillStyle = COLORS.muted;
    g.font = font(400, 12.5 * u);
    g.fillText('Cada pieza que sueltes se vuelve un paso.', px / 2, bandTop(project.estacion.alto) * px * 0.48 + 24 * u);
  }

  g.fillStyle = COLORS.ink;
  const size = Math.max(22, 15 * u);
  g.font = font(600, size);
  wrapText(g, view.instruction ?? '', px / 2, bandTop(project.estacion.alto) * px + size + 12, px - 80, size * 1.25);
  if (view.note) {
    g.fillStyle = view.tone === 'danger' ? COLORS.danger : view.tone === 'green' ? COLORS.green : COLORS.muted;
    g.font = font(500, 12 * u);
    wrapText(g, view.note, px / 2, height - 14 * u, px - 220, 15 * u);
  }
}

function badge(g, n, o, px, on, u) {
  const r = (on ? 10 : 9) * u;
  g.save();
  circle(g, o.x * px, o.y * px, r, on ? '#fff' : COLORS.line, 1.5, on ? COLORS.blue : '#fff');
  g.fillStyle = on ? '#fff' : COLORS.ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = font(700, 10.5 * u);
  g.fillText(String(n), o.x * px, o.y * px + 0.5 * u);
  g.restore();
}

function route(g, x1, y1, x2, y2) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length < 40) return;
  const dx = (x2 - x1) / length;
  const dy = (y2 - y1) / length;
  g.save();
  g.strokeStyle = 'rgba(98,107,23,0.5)';
  g.lineWidth = 1.5;
  g.setLineDash([3, 7]);
  g.lineDashOffset = -((performance?.now?.() ?? 0) / 40) % 10;
  g.beginPath();
  g.moveTo(x1, y1);
  g.lineTo(x2 - dx * 22, y2 - dy * 22);
  g.stroke();
  g.setLineDash([]);
  const ex = x2 - dx * 22;
  const ey = y2 - dy * 22;
  g.beginPath();
  g.moveTo(ex - dx * 10 - dy * 6, ey - dy * 10 + dx * 6);
  g.lineTo(ex, ey);
  g.lineTo(ex - dx * 10 + dy * 6, ey - dy * 10 - dx * 6);
  g.stroke();
  g.restore();
}

function turnArrow(g, x, y, r, sign, color) {
  g.save();
  g.strokeStyle = color;
  g.lineWidth = 2;
  g.lineCap = 'round';
  const start = -Math.PI / 2;
  const end = start + sign * Math.PI * 1.4;
  g.beginPath();
  g.arc(x, y, r, start, end, sign < 0);
  g.stroke();
  const ax = x + Math.cos(end) * r;
  const ay = y + Math.sin(end) * r;
  const tx = -Math.sin(end) * sign;
  const ty = Math.cos(end) * sign;
  g.beginPath();
  g.moveTo(ax + tx * 8 - ty * 5, ay + ty * 8 + tx * 5);
  g.lineTo(ax, ay);
  g.lineTo(ax + tx * 8 + ty * 5, ay + ty * 8 - tx * 5);
  g.stroke();
  g.restore();
}

function drawSimulation(g, project, px, sim, current, radius) {
  const { pointer, placed, progress } = sim;
  const piece = current?.tipo === 'colocar' ? pieceOf(project, current) : null;
  if (placed && piece) solidPiece(g, project, piece, placed, placed.angle, px, { lift: true });
  if (progress > 0 && current) {
    const at = current.tipo === 'colocar' ? project.estacion.boton : current.objetivo;
    g.beginPath();
    g.arc(at.x * px, at.y * px, radius + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, progress));
    g.strokeStyle = COLORS.blue;
    g.lineWidth = 5;
    g.stroke();
  }
  if (!pointer) return;
  const color = pointer.down ? COLORS.blue : COLORS.ink;
  g.save();
  circle(g, pointer.x * px, pointer.y * px, pointer.down ? 10 : 15, color, 2.5, 'rgba(255,255,255,0.6)');
  g.beginPath();
  g.moveTo(pointer.x * px, pointer.y * px);
  g.lineTo(pointer.x * px + Math.cos(pointer.angle) * 28, pointer.y * px + Math.sin(pointer.angle) * 28);
  g.stroke();
  g.restore();
}
