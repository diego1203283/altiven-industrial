// Diagrama del paso activo para la mesa sin cámara. No hay imagen que mostrar, así que se
// dibuja la mesa con las medidas reales del proyecto: de dónde se toma, dónde va y qué sigue.
// Los datos importados solo entran como números, colores validados o texto.

import { forVariant } from '../dominio/variantes.js';
import { versionKey } from '../dominio/modelo.js';

const NS = 'http://www.w3.org/2000/svg';
const S = 1000; // ancho de la mesa en unidades del dibujo
const num = (v, d = 0) => (Number.isFinite(v) ? v : d);
const color = (v) => (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v ?? '') ? v : '#8fa3bd');
const short = (v, n) => { const t = String(v ?? ''); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children.filter(Boolean));
  return node;
}

function partNode(project, step, className) {
  const part = project.piezas.find((p) => p.id === step.objetivo?.pieza);
  if (!part) return null;
  const { x, y, angulo } = step.objetivo;
  const cm = S / project.estacion.anchoCm;
  const w = num(part.largoCm, 5) * cm;
  const h = num(part.anchoCm, 5) * cm;
  const at = `translate(${num(x) * S} ${num(y) * S}) rotate(${num(angulo)})`;
  const shape = part.forma === 'disc'
    ? svg('ellipse', { rx: w / 2, ry: h / 2 })
    : svg('rect', { x: -w / 2, y: -h / 2, width: w, height: h, rx: 5 });
  return svg('g', { class: className, transform: at, style: `--part:${color(part.color)}` }, shape);
}

function build(project, index) {
  const { estacion, secuencia } = project;
  const H = num(estacion.alto, 0.625) * S;
  const step = secuencia.pasos[index];
  const root = svg('svg', { viewBox: `0 0 ${S} ${H}`, role: 'img', 'aria-label': `Diagrama del paso ${index + 1}: ${step.instruccion?.texto ?? ''}` });
  root.append(
    svg('defs', {}, svg('marker', { id: 'guia-punta', viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 5, markerHeight: 5, orient: 'auto-start-reverse' }, svg('path', { d: 'M0 0 10 5 0 10z', class: 'gd-tip' }))),
    svg('rect', { class: 'gd-table', x: 2, y: 2, width: S - 4, height: H - 4, rx: 18 }),
  );
  const target = step.objetivo ?? {};
  for (const bin of estacion.contenedores) {
    const now = step.tipo === 'colocar' && bin.id === target.contenedor;
    root.append(svg('g', { class: now ? 'gd-bin is-now' : 'gd-bin' },
      svg('rect', { x: (bin.x - bin.w / 2) * S, y: (bin.y - bin.h / 2) * S, width: bin.w * S, height: bin.h * S, rx: 10 }),
      svg('text', { x: bin.x * S, y: bin.y * S + 9 }, short(bin.nombre, 12))));
  }
  for (const past of secuencia.pasos.slice(0, index)) if (past.tipo === 'colocar') root.append(partNode(project, past, 'gd-part is-done') ?? '');
  if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) return root;
  const x = target.x * S;
  const y = target.y * S;
  if (step.tipo === 'colocar') {
    root.append(partNode(project, step, 'gd-part is-now') ?? '');
    const bin = estacion.contenedores.find((b) => b.id === target.contenedor);
    if (bin) root.append(svg('path', { class: 'gd-way', d: `M${bin.x * S} ${(bin.y + bin.h / 2) * S + 8} Q${(bin.x * S + x) / 2} ${Math.min(H - 20, Math.max(y, bin.y * S) + 170)} ${x} ${y}`, 'marker-end': 'url(#guia-punta)' }));
  } else if (step.tipo === 'girar') {
    const left = num(target.grados) < 0;
    root.append(svg('path', { class: 'gd-way', d: left ? `M${x + 62} ${y} A62 62 0 1 0 ${x} ${y + 62}` : `M${x - 62} ${y} A62 62 0 1 1 ${x} ${y + 62}`, 'marker-end': 'url(#guia-punta)' }),
      svg('text', { class: 'gd-note', x, y: y + 112 }, `${Math.abs(num(target.grados))}° a la ${left ? 'izquierda' : 'derecha'}`));
  } else root.append(svg('circle', { class: 'gd-spot', cx: x, cy: y, r: 46 }), svg('text', { class: 'gd-note', x, y: y + 88 }, 'Revisa aquí'));
  return root;
}

export function createGuide(stage) {
  const box = document.createElement('div');
  box.className = 'stage-guide';
  box.id = 'stage-guide';
  box.hidden = true;
  const note = document.createElement('p');
  note.textContent = 'Diagrama de la guía. No es una imagen de la mesa.';
  stage.append(box);
  let drawn = null;
  return (s, project) => {
    // Durante el encuadre interesa lo que proyecta la mesa, que ella manda como imagen.
    // Solo con el mismo proyecto que ejecuta la mesa: un diagrama de otra versión engañaría.
    const usable = s?.mode === 'manual' && s.phase === 'run' && !s.framing && !s.demo && s.index < s.pasos.length && project && versionKey(project) === s.projectKey;
    const key = usable ? JSON.stringify([s.projectKey, s.variante, s.index]) : null;
    if (key === drawn) return;
    drawn = key;
    const run = usable && forVariant(project, s.variante ?? null);
    const ok = Boolean(run && run.secuencia.pasos.length === s.pasos.length);
    box.hidden = !ok;
    stage.classList.toggle('is-guide', ok);
    if (ok) box.replaceChildren(build(run, s.index), note);
    else box.replaceChildren();
  };
}
