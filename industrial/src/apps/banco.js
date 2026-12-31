// Mesa de trabajo simulada: piezas virtuales en sus contenedores, que se toman y se mueven
// con las manos simuladas. Sirve para practicar sin montaje; no verifica nada.

import { cmToTable } from '../dominio/unidades.js';
import { zonaDe } from '../mapeo/elementos.js';
import { datosDeZona, desplazar } from '../dominio/zona.js';

// Color de la mesa simulada, como la vería la cámara.
export const TABLE_COLOR = '#3a342e';

export function drawPart(ctx, part, x, y, angle, s, widthCm) {
  const w = cmToTable(part.largoCm, widthCm) * s;
  const h = cmToTable(part.anchoCm, widthCm) * s;
  ctx.save();
  ctx.translate(x * s, y * s);
  ctx.rotate(angle);
  ctx.fillStyle = part.color;
  ctx.beginPath();
  if (part.puntos) part.puntos.forEach(([px, py], i) => (i ? ctx.lineTo(px * s, py * s) : ctx.moveTo(px * s, py * s)));
  else if (part.forma === 'disc') ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
  else ctx.rect(-w / 2, -h / 2, w, h);
  ctx.fill();
  ctx.restore();
}

// Pieza de ensayo para una zona de detección: la misma forma, un poco más chica, con el
// centro y el ángulo pedidos en 0.
export function piezaDeZona(el) {
  const z = datosDeZona(el);
  if (!z) return null;
  const xs = z.puntos.map((p) => p[0]), ys = z.puntos.map((p) => p[1]);
  const lado = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const c = Math.cos(-z.angulo), n = Math.sin(-z.angulo);
  const puntos = desplazar(z.puntos, -Math.min(0.01, lado * 0.12)).map(([x, y]) => [(x - z.centro.x) * c - (y - z.centro.y) * n, (x - z.centro.x) * n + (y - z.centro.y) * c]);
  return { part: { id: `zona-${el.id}`, nombre: 'Pieza de ensayo', forma: 'poligono', color: '#c98b4a', puntos }, x: z.centro.x, y: z.centro.y, angulo: z.angulo };
}
const dentroDe = (puntos, x, y) => {
  let si = false;
  for (let i = 0, j = puntos.length - 1; i < puntos.length; j = i++) {
    const [xi, yi] = puntos[i], [xj, yj] = puntos[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) si = !si;
  }
  return si;
};

// todas: una de cada pieza del proyecto, repartidas en los contenedores (para la
// demostración, cuando todavía no hay pasos).
export function createBench(project, { todas = false } = {}) {
  const cm = (v) => cmToTable(v, project.estacion.anchoCm);
  const grabbed = new Map(); // id de mano → { piece, dx, dy, turn }
  let pieces = [];

  function reset() {
    grabbed.clear();
    const bins = project.estacion.contenedores;
    if (todas) {
      pieces = bins.length ? project.piezas.map((part, i) => ({ part, x: bins[i % bins.length].x, y: bins[i % bins.length].y, angle: 0 })) : [];
      return;
    }
    pieces = project.secuencia.pasos
      .filter((s) => s.tipo === 'colocar')
      .flatMap((s) => {
        const bin = project.estacion.contenedores.find((b) => b.id === s.objetivo.contenedor);
        const part = project.piezas.find((p) => p.id === s.objetivo.pieza);
        return bin && part ? [{ part, x: bin.x, y: bin.y, angle: 0 }] : [];
      });
    // La pieza de cada zona espera en la esquina más lejana.
    for (const s of project.secuencia.pasos) {
      const p = zonaDe(s) && piezaDeZona(zonaDe(s));
      if (!p) continue;
      const r = Math.max(...p.part.puntos.map(([x, y]) => Math.hypot(x, y)));
      const { alto } = project.estacion;
      const lejos = [[r, r], [1 - r, r], [r, alto - r], [1 - r, alto - r]].sort((a, b) => Math.hypot(b[0] - p.x, b[1] - p.y) - Math.hypot(a[0] - p.x, a[1] - p.y))[0];
      pieces.push({ part: p.part, x: lejos[0], y: lejos[1], angle: p.angulo });
    }
  }
  reset();

  const under = (x, y) =>
    [...pieces].reverse().find((p) => {
      const c = Math.cos(p.angle);
      const s = Math.sin(p.angle);
      if (p.part.puntos) return dentroDe(p.part.puntos, (x - p.x) * c + (y - p.y) * s, (y - p.y) * c - (x - p.x) * s);
      return Math.abs((x - p.x) * c + (y - p.y) * s) <= cm(p.part.largoCm) / 2 && Math.abs((y - p.y) * c - (x - p.x) * s) <= cm(p.part.anchoCm) / 2;
    });

  // La pieza agarrada se mueve rígida con la mano: su posición se guarda en el marco de la
  // mano (anclada al centro de la palma, que no se mueve al abrir los dedos), así al girar
  // la mano la pieza gira con ella, como una pieza real.
  function update(gestures) {
    for (const g of gestures) {
      if (g.ended) grabbed.delete(g.id);
      if (g.started) {
        const piece = under(...g.point);
        if (!piece) continue;
        pieces.splice(pieces.indexOf(piece), 1);
        pieces.push(piece); // queda encima
        const c = Math.cos(-g.angle);
        const s = Math.sin(-g.angle);
        const dx = piece.x - g.grip[0];
        const dy = piece.y - g.grip[1];
        grabbed.set(g.id, { piece, lx: dx * c - dy * s, ly: dx * s + dy * c, turn: piece.angle - g.angle });
      }
      const hold = grabbed.get(g.id);
      if (hold && g.grip) {
        const c = Math.cos(g.angle);
        const s = Math.sin(g.angle);
        hold.piece.x = g.grip[0] + hold.lx * c - hold.ly * s;
        hold.piece.y = g.grip[1] + hold.lx * s + hold.ly * c;
        hold.piece.angle = g.angle + hold.turn;
      }
    }
  }

  // table: pinta también la mesa (para la cámara simulada).
  function draw(ctx, s, { table = false } = {}) {
    if (table) {
      ctx.fillStyle = TABLE_COLOR;
      ctx.fillRect(0, 0, s, s * project.estacion.alto);
    }
    for (const { part, x, y, angle } of pieces) drawPart(ctx, part, x, y, angle, s, project.estacion.anchoCm);
  }

  return { update, draw, reset, get pieces() { return pieces; } };
}
