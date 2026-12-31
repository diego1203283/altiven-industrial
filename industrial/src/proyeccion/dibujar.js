// Lo que se proyecta. Se dibuja en unidades de mesa sobre un canvas transparente; s son
// los píxeles que mide una unidad. Fuera de lo dibujado todo queda negro (sin luz).
//
// Reglas:
// - No pintar encima de donde va a quedar una pieza: el contorno del destino lleva un
//   margen por fuera y nunca se rellena, para que el reconocimiento la vea sin luz encima.
// - Nada de destellos de pantalla completa: las confirmaciones (verde) y las correcciones
//   (rojo) son pulsos localizados alrededor de lo que se hizo o de lo que hay que corregir,
//   siempre por fuera del contorno.
// - Colores con significado: ámbar el contenedor de donde se toma, cian el destino, verde
//   lo confirmado, rojo lo que hay que corregir. Lo inactivo se atenúa.
// - La franja de texto se coloca donde no tape ningún objetivo de la secuencia.

import { cmToTable, RAD } from '../dominio/unidades.js';
import { RULES } from '../dominio/reglas.js';
import { avanzaConBoton, conGuia, elementosDe, limites, zonaDe } from '../mapeo/elementos.js';
import { controlText, helpText, instructionText, textsFor } from './textos.js';
import { sinBotonOk, usaBotonOk } from '../dominio/pasos/visual.js';

const AMBER = '255,181,71';
const CYAN = '64,214,255';
const GREEN = '72,226,128';
const RED = '255,84,72';
const WHITE = '236,241,245';
const FONT = '"Source Sans 3", system-ui, -apple-system, "Segoe UI", sans-serif';
const MARGIN_CM = 2.2;
// Cuadro donde se pone una pieza para enseñarla (unidades de mesa).
export const TEACH_AREA = { x: 0.5, y: 0.3, size: 0.3 };

const rgba = (c, a = 1) => `rgba(${c},${a})`;
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// ---------- Geometría de los objetivos ----------

// Contorno del destino de una pieza, con el margen por fuera (unidades de mesa).
export function partShape(project, step) {
  const o = step.objetivo;
  const part = project.piezas.find((p) => p.id === o.pieza);
  if (!part) return null;
  const cm = (v) => cmToTable(v, project.estacion.anchoCm);
  return {
    type: part.forma === 'disc' ? 'ellipse' : 'rect',
    x: o.x,
    y: o.y,
    w: cm(part.largoCm + MARGIN_CM * 2),
    h: cm(part.anchoCm + MARGIN_CM * 2),
    angle: (o.angulo ?? 0) * RAD,
  };
}

const buttonRadius = (project) => cmToTable(RULES.buttonRadiusCm, project.estacion.anchoCm);
const binShape = (bin) => ({ type: 'rect', x: bin.x, y: bin.y, w: bin.w, h: bin.h, angle: 0 });

// Dónde se hace un paso: el destino de la pieza o el círculo del gesto o del botón.
function stepShape(project, step) {
  if (!step || zonaDe(step)) return null; // la zona de detección muestra su estado en el contorno
  if (step.tipo === 'colocar') return partShape(project, step);
  if (Number.isFinite(step.objetivo?.x)) return { type: 'circle', x: step.objetivo.x, y: step.objetivo.y, r: buttonRadius(project) };
  return null;
}

// Dónde mostrar una confirmación o una corrección. event: { kind: 'done' | 'error',
// index, code, key }. Devuelve una forma en unidades de mesa, o null si el aviso no tiene
// lugar en la mesa (por ejemplo, un sensor caído: basta la franja de texto).
export function feedbackShape(project, event, hands = []) {
  const steps = project.secuencia.pasos;
  const station = project.estacion;
  const step = steps[event.index] ?? null;
  if (event.kind === 'done') return stepShape(project, step);
  switch (event.code) {
    case 'contenedor': {
      const target = step?.objetivo?.contenedor;
      const hit = station.contenedores.find((b) => b.id !== target && hands.some((h) => h.seen !== false && Math.abs(h.point[0] - b.x) <= b.w / 2 && Math.abs(h.point[1] - b.y) <= b.h / 2));
      return hit ? binShape(hit) : null;
    }
    case 'sin-tomar': {
      const bin = station.contenedores.find((b) => b.id === step?.objetivo?.contenedor);
      return bin ? binShape(bin) : null;
    }
    case 'retirada': {
      const i = Number(String(event.key ?? '').split('-')[1]);
      return Number.isInteger(i) ? stepShape(project, steps[i]) : null;
    }
    case 'sensor':
      return null;
    default:
      return stepShape(project, step);
  }
}

// Caja que ocupa una forma, con holgura para anillos y etiquetas.
function boxOf(shape, pad) {
  if (shape.type === 'circle') return { x0: shape.x - shape.r - pad, x1: shape.x + shape.r + pad, y0: shape.y - shape.r - pad, y1: shape.y + shape.r + pad };
  const c = Math.abs(Math.cos(shape.angle ?? 0));
  const sn = Math.abs(Math.sin(shape.angle ?? 0));
  const hw = (shape.w * c + shape.h * sn) / 2;
  const hh = (shape.w * sn + shape.h * c) / 2;
  return { x0: shape.x - hw - pad, x1: shape.x + hw + pad, y0: shape.y - hh - pad, y1: shape.y + hh + pad };
}

// ---------- Franja de texto ----------

// Alto de la franja según el alto real de la estación.
const bandHeight = (alto) => Math.max(0.07, Math.min(0.12, alto * 0.19));
const BAND_PAD = 0.018;

// Todo lo que la franja no debe tapar en ningún paso: así no salta de sitio entre pasos.
function occupied(project) {
  const station = project.estacion;
  const cm = (v) => cmToTable(v, station.anchoCm);
  const boxes = station.contenedores.map((b) => boxOf(binShape(b), cm(1.5)));
  const r = buttonRadius(project);
  for (const step of project.secuencia.pasos) {
    const shape = stepShape(project, step);
    // Anillos de progreso, flecha de giro y etiquetas quedan por fuera del círculo.
    if (shape) boxes.push(boxOf(shape, shape.type === 'circle' ? cm(5) : cm(3)));
    // Lo dibujado que convive con la guía tampoco se tapa.
    const zona = zonaDe(step);
    if (zona) boxes.push(limites(zona), limites(zona));
    if (conGuia(step)) for (const e of elementosDe(step)) if (!e.oculto) boxes.push(limites(e));
    if (step.tipo === 'colocar' && step.verificacion?.metodo === 'persona' && station.boton) {
      boxes.push(boxOf({ type: 'circle', x: station.boton.x, y: station.boton.y, r }, cm(3)));
    }
  }
  return boxes;
}

const bands = new WeakMap();
// Busca, de abajo hacia arriba, el primer hueco sin objetivos; si no hay, el que menos tape.
export function bandLayout(project) {
  const cached = bands.get(project);
  const alto = project.estacion.alto;
  if (cached && cached.alto === alto) return cached;
  const h = Math.min(bandHeight(alto), alto - BAND_PAD * 2);
  const boxes = occupied(project);
  const overlap = (y0) => boxes.reduce((sum, b) => sum + Math.max(0, Math.min(b.y1, y0 + h) - Math.max(b.y0, y0)) * (b.x1 - b.x0), 0);
  let best = { y0: alto - BAND_PAD - h, cost: Infinity };
  for (let y0 = alto - BAND_PAD - h; y0 >= BAND_PAD - 1e-9; y0 -= 0.0025) {
    const cost = overlap(y0);
    if (cost < best.cost - 1e-9) best = { y0, cost };
    if (cost === 0) break;
  }
  const layout = { alto, y0: best.y0, h, clear: best.cost === 0 };
  bands.set(project, layout);
  return layout;
}

// Corta un texto en renglones sin perder nada: reduce la letra hasta que cabe en maxLines;
// si ni así cabe, usa más renglones (los datos de una corrección no se recortan).
function fit(ctx, str, size, minSize, maxWidth, maxLines, weight) {
  for (let px = size; ; px = Math.max(minSize, px * 0.92)) {
    ctx.font = `${weight} ${Math.round(px)}px ${FONT}`;
    const lines = [];
    let line = '';
    for (const word of str.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    if (lines.length <= maxLines || px <= minSize) return { lines, px };
  }
}

// ---------- Dibujo ----------

function painter(ctx, s) {
  const u = (v) => v * s;
  const p = {
    u,
    stroke(color, width, dash = []) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash);
      ctx.stroke();
      ctx.setLineDash([]);
    },
    // Traza el contorno de una forma, agrandado grow (unidades de mesa) hacia fuera.
    path(shape, grow = 0) {
      ctx.beginPath();
      if (shape.type === 'circle') {
        ctx.arc(u(shape.x), u(shape.y), u(shape.r + grow), 0, Math.PI * 2);
        return;
      }
      ctx.save();
      ctx.translate(u(shape.x), u(shape.y));
      ctx.rotate(shape.angle ?? 0);
      const w = u(shape.w + grow * 2);
      const h = u(shape.h + grow * 2);
      if (shape.type === 'ellipse') ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
      else if (grow > 0 && ctx.roundRect) ctx.roundRect(-w / 2, -h / 2, w, h, u(grow));
      else ctx.rect(-w / 2, -h / 2, w, h);
      ctx.restore();
    },
    text(str, x, y, size, color, { align = 'center', weight = 600, width = 0.94 } = {}) {
      ctx.font = `${weight} ${Math.round(u(size))}px ${FONT}`;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      ctx.fillStyle = color;
      ctx.fillText(str, u(x), u(y), u(width));
    },
  };
  return p;
}

// Pulso localizado: verde al confirmar (se expande y se apaga), rojo al corregir (dos
// latidos). Siempre por fuera del contorno, nunca rellena.
function drawFeedback(ctx, p, feedback, now, cm) {
  if (!feedback?.shape || now >= feedback.until) return;
  const k = clamp01((now - feedback.since) / Math.max(1, feedback.until - feedback.since));
  const shape = feedback.shape;
  if (feedback.kind === 'done') {
    p.path(shape, cm(0.6));
    p.stroke(rgba(GREEN, 1 - k), 4);
    p.path(shape, cm(1) + k * cm(3.5));
    p.stroke(rgba(GREEN, 0.85 * (1 - k)), 6 * (1 - k) + 1);
  } else {
    const beat = 0.5 + 0.5 * Math.cos(k * Math.PI * 4);
    p.path(shape, cm(1.2));
    p.stroke(rgba(RED, (0.35 + 0.65 * beat) * (1 - k * 0.5)), 6);
    p.path(shape, cm(2.4));
    p.stroke(rgba(RED, 0.4 * beat * (1 - k)), 3);
  }
}

// Botón circular para pellizcar y sostener: anillo de progreso por fuera.
function drawButton(ctx, p, at, r, label, progress, enabled, cm) {
  const color = enabled ? CYAN : WHITE;
  p.path({ type: 'circle', x: at.x, y: at.y, r });
  p.stroke(rgba(color, enabled ? 1 : 0.25), enabled ? 4 : 2);
  if (enabled) {
    p.path({ type: 'circle', x: at.x, y: at.y, r }, cm(1.5));
    p.stroke(rgba(color, 0.18), 2);
  }
  if (progress > 0) {
    ctx.beginPath();
    ctx.arc(p.u(at.x), p.u(at.y), p.u(r + cm(1.5)), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
    p.stroke(rgba(GREEN), 8);
  }
  p.text(label, at.x, at.y, label.length > 2 ? 0.019 : 0.028, rgba(color, enabled ? 1 : 0.35), { weight: 700 });
}

// view.experto: nivel de ayuda experto. Solo se proyecta el objetivo (destino, botones,
// giro) y los errores: sin instrucción, sin flecha y sin iluminar el contenedor. Mostrar
// la instrucción siempre perjudica a quien ya se sabe el proceso (ver PLAN.md, sección 1).
//
// view.feedback: { kind: 'done' | 'error', shape, since, until } (ver feedbackShape).
//
// view.manual: proyector sin cámara. No se dibujan manos ni botones de pellizco, porque nada
// los detectaría: se marcan a la vez el contenedor y el destino, y la franja dice cómo confirmar.
// view.controlError: última lectura que no cumplió el control del paso (manda como error).
// view.idioma: idioma de la instrucción y de la guía (ver textos.js).
export function drawProjection(ctx, s, view) {
  const { project, engine, now } = view;
  const expert = Boolean(view.experto);
  const manual = Boolean(view.manual);
  // Solo el plano de mapeo pide sinContenedores; la franja conserva su sitio real.
  const shown = view.sinContenedores ? { ...project, estacion: { ...project.estacion, contenedores: [] } } : project;
  const station = shown.estacion;
  const p = painter(ctx, s);
  const { u } = p;
  const cm = (v) => cmToTable(v, station.anchoCm);
  const step = engine.step;
  const state = engine.view;
  const error = state.error;
  const breathe = 0.5 + 0.5 * Math.sin(now / 260);

  // Paso con solo lo dibujado: sin borde, contenedores ni instrucción. Los errores, los avisos
  // y el botón OK (si el paso no trae el suyo) sí se proyectan.
  if (step && !conGuia(step) && !view.teaching) {
    if (!manual && usaBotonOk(step)) drawButton(ctx, p, step.objetivo, buttonRadius(project), 'OK', state.progress, true, cm);
    drawFeedback(ctx, p, view.feedback, now, cm);
    // Con zona de detección la persona necesita saber qué falta, aunque no haya error.
    const notice = view.notice || (zonaDe(step) ? state.hint : '');
    if (error || notice || view.controlError) drawBand(ctx, p, { ...view, notice, experto: true }, bandLayout(project));
    return;
  }

  // Borde del área de trabajo, apenas visible.
  ctx.beginPath();
  ctx.rect(2, 2, u(1) - 4, u(station.alto) - 4);
  p.stroke(rgba(WHITE, 0.12), 2);

  if (view.teaching) {
    const a = TEACH_AREA;
    ctx.beginPath();
    ctx.rect(u(a.x - a.size / 2), u(a.y - a.size / 2), u(a.size), u(a.size));
    p.stroke(rgba(AMBER), 3, [12, 8]);
    p.text(`Pon «${view.teaching}» dentro del cuadro y retira las manos`, 0.5, Math.min(station.alto - 0.04, a.y + a.size / 2 + 0.04), 0.024, rgba(AMBER));
    return;
  }

  const placing = step?.tipo === 'colocar' ? step : null;
  const picked = Boolean(state.picked);

  // Contenedores: el del paso en ámbar mientras falta tomar la pieza; los demás, atenuados.
  // Solo contorno: no se ilumina el interior, donde están las piezas.
  for (const bin of station.contenedores) {
    const active = placing?.objetivo.contenedor === bin.id;
    const wrong = error?.code === 'contenedor' && view.hands.some((h) => Math.abs(h.point[0] - bin.x) <= bin.w / 2 && Math.abs(h.point[1] - bin.y) <= bin.h / 2);
    if (expert && !wrong) continue;
    const shape = binShape(bin);
    const lit = wrong || (active && !picked);
    const color = wrong ? RED : active ? AMBER : WHITE;
    const alpha = wrong ? 1 : active ? (picked ? 0.35 : 0.75 + 0.25 * breathe) : 0.18;
    p.path(shape);
    p.stroke(rgba(color, alpha), lit ? 5 : 2);
    if (lit) {
      p.path(shape, cm(1.2));
      p.stroke(rgba(color, wrong ? 0.5 : 0.25 * breathe), 2);
    }
    p.text(bin.nombre, bin.x - bin.w / 2 + 0.012, bin.y - bin.h / 2 + 0.02, 0.02, rgba(color, lit ? 1 : alpha + 0.12), { align: 'left', width: bin.w - 0.02 });
  }

  if (placing) {
    const o = placing.objetivo;
    const shape = partShape(project, placing);
    const blocked = error?.severity === 'bloquea' && error.code !== 'sensor' && error.code !== 'retirada' && error.code !== 'sin-tomar';
    const color = blocked ? RED : CYAN;
    const firm = picked || blocked || manual; // en manual nadie sabe si ya tomó la pieza
    if (shape) {
      // Destino: contorno discontinuo con el margen por fuera, sin relleno.
      p.path(shape);
      p.stroke(rgba(color, firm ? 1 : 0.55), firm ? 4 : 3, [12, 8]);
      // Marcas del eje largo, fuera del contorno: dicen hacia dónde va la pieza.
      ctx.save();
      ctx.translate(u(o.x), u(o.y));
      ctx.rotate(shape.angle);
      ctx.beginPath();
      for (const side of [-1, 1]) {
        ctx.moveTo(side * u(shape.w / 2 + cm(0.8)), 0);
        ctx.lineTo(side * u(shape.w / 2 + cm(3)), 0);
      }
      p.stroke(rgba(color, firm ? 1 : 0.55), 3);
      ctx.restore();
    }

    // Flecha del contenedor al destino: firme antes de tomar, atenuada después.
    const bin = station.contenedores.find((b) => b.id === o.contenedor);
    if (bin && shape && !expert) {
      const size = Math.max(shape.w, shape.h) / 2;
      arrow(ctx, u(bin.x), u(bin.y), u(o.x), u(o.y), u(Math.hypot(bin.w, bin.h) / 2 + 0.012), u(size + cm(4.5)), rgba(AMBER, picked ? 0.22 : 0.85));
    }
    if (!manual && placing.verificacion?.metodo === 'persona' && station.boton) {
      drawButton(ctx, p, station.boton, buttonRadius(project), 'LISTO', state.progress, picked, cm);
    }
  }

  if (step?.tipo === 'girar') {
    const o = step.objetivo;
    const r = buttonRadius(project);
    const sign = Math.sign(o.grados) || 1;
    const wrongWay = error?.code === 'giro';
    // Anillo del giro.
    p.path({ type: 'circle', x: o.x, y: o.y, r });
    p.stroke(rgba(CYAN, 0.9), 3, [8, 8]);
    // Dirección: arco con punta de flecha por fuera del anillo.
    const R = u(r + cm(3.2));
    const start = -Math.PI / 2 - sign * 0.9;
    const end = start + sign * Math.PI * 1.1;
    ctx.beginPath();
    ctx.arc(u(o.x), u(o.y), R, start, end, sign < 0);
    p.stroke(rgba(wrongWay ? RED : CYAN, 0.9), 4);
    const tip = [u(o.x) + R * Math.cos(end), u(o.y) + R * Math.sin(end)];
    const tangent = end + (sign * Math.PI) / 2;
    const head = u(cm(1.6));
    ctx.beginPath();
    ctx.moveTo(tip[0] + head * Math.cos(tangent), tip[1] + head * Math.sin(tangent));
    ctx.lineTo(tip[0] + head * Math.cos(tangent + 2.5), tip[1] + head * Math.sin(tangent + 2.5));
    ctx.lineTo(tip[0] + head * Math.cos(tangent - 2.5), tip[1] + head * Math.sin(tangent - 2.5));
    ctx.closePath();
    ctx.fillStyle = rgba(wrongWay ? RED : CYAN, 0.9);
    ctx.fill();
    // Progreso, en verde, entre el anillo y la dirección.
    if (state.progress > 0) {
      ctx.beginPath();
      ctx.arc(u(o.x), u(o.y), u(r + cm(1.4)), -Math.PI / 2, -Math.PI / 2 + sign * Math.PI * 2 * state.progress, sign < 0);
      p.stroke(rgba(GREEN), 8);
    }
    p.text(`${Math.abs(o.grados)}°`, o.x, o.y, 0.022, rgba(CYAN), { weight: 700 });
  }

  if (step?.tipo === 'confirmar' && !zonaDe(step)) {
    if (manual && !sinBotonOk(step)) {
      p.path({ type: 'circle', x: step.objetivo.x, y: step.objetivo.y, r: buttonRadius(project) });
      p.stroke(rgba(CYAN), 4, [12, 8]);
    } else if (!manual && usaBotonOk(step)) drawButton(ctx, p, step.objetivo, buttonRadius(project), 'OK', state.progress, true, cm);
  }

  // Zona del control pendiente, cuando es un contenedor de la estación.
  const zone = engine.controlPending ? station.contenedores.find((b) => [b.id, b.nombre].includes(step?.control?.zona)) : null;
  if (zone) {
    p.path(binShape(zone), cm(2));
    p.stroke(rgba(AMBER, 0.6 + 0.4 * breathe), 4, [6, 6]);
  }

  drawFeedback(ctx, p, view.feedback, now, cm);

  for (const hand of manual ? [] : view.hands) {
    if (!hand.seen) continue;
    ctx.beginPath();
    ctx.arc(u(hand.point[0]), u(hand.point[1]), u(0.016), 0, Math.PI * 2);
    p.stroke(rgba(hand.pinching ? AMBER : WHITE, hand.pinching ? 1 : 0.6), hand.pinching ? 4 : 2);
  }

  // Tecla D: lo que ve la cámara, como una línea de texto en el borde de arriba. No se
  // dibuja sobre las piezas: lo proyectado tapa a la cámara y partiría la pieza que marca.
  if (view.detections) {
    const seen = view.detections.map((d) => {
      const name = d.emptyLike ? 'vacío' : (project.piezas.find((x) => x.id === d.partId)?.nombre ?? '?');
      return `${name} (${Math.round(d.x * 100)}, ${Math.round(d.y * 100)}) ${Math.round(d.areaCm2)} cm²`;
    });
    p.text(`Cámara: ${seen.join(' · ') || 'nada nuevo'}`, 0.5, 0.022, 0.014, rgba(CYAN), { weight: 500 });
  }

  drawBand(ctx, p, { ...view, project: shown }, bandLayout(project));
}

// Franja de instrucciones: instrucción principal arriba, ayuda concreta debajo. Los
// errores mandan sobre los avisos y los avisos sobre la ayuda.
function drawBand(ctx, p, view, band) {
  const { project, engine } = view;
  const expert = Boolean(view.experto);
  const step = engine.step;
  const state = engine.view;
  const error = state.error?.text || view.controlError || '';
  const notice = view.notice ?? '';
  const { y0, h } = band;
  const width = 0.9;
  const { u } = p;
  const maxPx = u(width);

  const lines = (str, size, color, top, maxLines, weight = 600, minSize = size * 0.7) => {
    const { lines: rows, px } = fit(ctx, str, p.u(size), p.u(minSize), maxPx, maxLines, weight);
    const lh = px * 1.22;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    rows.forEach((row, i) => ctx.fillText(row, p.u(0.5), p.u(top) + lh * (i + 0.5)));
    return top + (lh * rows.length) / p.u(1);
  };

  if (engine.finished) {
    const summary = finalSummary(engine.record);
    let y = lines(textsFor(view.idioma).finished, h * 0.26, rgba(GREEN), y0, 1, 700);
    y = lines(summary.main, h * 0.17, rgba(WHITE, 0.85), y + h * 0.04, 2, 500);
    if (summary.forced) y = lines(summary.forced, h * 0.16, rgba(AMBER), y + h * 0.02, 2, 600);
    lines(error || notice || textsFor(view.idioma).next, h * 0.15, rgba(error ? RED : WHITE, error ? 1 : 0.6), y + h * 0.03, 2, 500);
    return;
  }

  const secondary = error || notice;
  const secondaryColor = error ? rgba(RED) : rgba(AMBER);

  if (expert) {
    // Solo los errores, los avisos y el control pendiente, centrados en la franja.
    const pending = engine.controlPending ? controlText(step?.control, view.idioma) : '';
    if (secondary || pending) lines(secondary || pending, h * 0.24, secondaryColor, y0 + h * 0.25, 3, 600, h * 0.14);
    return;
  }
  if (!step) return;

  // Avance: un segmento por paso.
  const total = project.secuencia.pasos.length;
  const seg = Math.min(0.03, 0.6 / total);
  for (let i = 0; i < total; i++) {
    const result = engine.record.pasos[i]?.resultado;
    ctx.fillStyle = i < engine.index ? rgba(result === 'forzado' ? AMBER : GREEN, 0.9) : i === engine.index ? rgba(CYAN) : rgba(WHITE, 0.18);
    ctx.fillRect(u(0.5 - (total * seg) / 2 + i * seg), u(y0), u(seg * 0.8), u(0.005));
  }

  const main = `${engine.index + 1}/${total}  ${instructionText(step, view.idioma)}`;
  const y = lines(main, h * 0.32, rgba(WHITE), y0 + h * 0.1, 1, 650);
  const help = secondary || helpText(project, step, state, { idioma: view.idioma, manual: view.manual, controlPending: engine.controlPending });
  lines(help, h * 0.21, secondary ? secondaryColor : rgba(CYAN, 0.9), y + h * 0.04, 3, secondary ? 600 : 500, h * 0.13);
}

// Resumen de la unidad. Solo la cámara verifica: lo confirmado por la persona y los
// gestos se cuentan aparte, y los pasos forzados van en su propia línea.
export function finalSummary(record) {
  const count = (r) => record.pasos.filter((x) => x.resultado === r).length;
  const errors = record.pasos.reduce((n, x) => n + x.errores.length, 0);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const parts = [];
  const camera = count('camara');
  const person = count('persona');
  const gesture = count('gesto');
  const forced = count('forzado');
  if (camera) parts.push(plural(camera, 'verificado por cámara', 'verificados por cámara'));
  if (person) parts.push(plural(person, 'confirmado por la persona', 'confirmados por la persona'));
  if (gesture) parts.push(plural(gesture, 'gesto hecho (no verifica el apriete)', 'gestos hechos (no verifican el apriete)'));
  parts.push(plural(errors, 'error', 'errores'));
  return {
    main: parts.join(' · '),
    forced: forced ? `${plural(forced, 'paso dado por bueno', 'pasos dados por buenos')} sin verificar (N)` : '',
    camera,
    person,
    gesture,
    forcedCount: forced,
    errors,
  };
}

// Flecha del contenedor al destino, sin entrar en ninguno de los dos.
function arrow(ctx, x1, y1, x2, y2, gapStart, gapEnd, color) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length <= gapStart + gapEnd) return;
  const dx = (x2 - x1) / length;
  const dy = (y2 - y1) / length;
  const ex = x2 - dx * gapEnd;
  const ey = y2 - dy * gapEnd;
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x1 + dx * gapStart, y1 + dy * gapStart);
  ctx.lineTo(ex, ey);
  ctx.moveTo(ex - dx * 14 - dy * 9, ey - dy * 14 + dx * 9);
  ctx.lineTo(ex, ey);
  ctx.lineTo(ex - dx * 14 + dy * 9, ey - dy * 14 - dx * 9);
  ctx.stroke();
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
}

// Modo demostración (fase 5): contenedores, manos y cuántos pasos se han creado. No se
// pinta en el centro de la mesa, donde se arma la unidad.
export function drawDemo(ctx, s, { project, hands, count, last, lastBin, notice, now, feedback = null }) {
  const p = painter(ctx, s);
  const { u } = p;
  const station = project.estacion;
  const cm = (v) => cmToTable(v, station.anchoCm);
  ctx.beginPath();
  ctx.rect(3, 3, u(1) - 6, u(station.alto) - 6);
  p.stroke(rgba(AMBER, 0.35 + 0.25 * Math.sin(now / 400)), 3, [14, 10]);
  for (const bin of station.contenedores) {
    const active = bin.id === lastBin;
    p.path(binShape(bin));
    p.stroke(rgba(active ? AMBER : WHITE, active ? 1 : 0.25), active ? 4 : 2);
    p.text(bin.nombre, bin.x, bin.y - bin.h / 2 - 0.015, 0.02, rgba(active ? AMBER : WHITE, active ? 1 : 0.5));
  }
  drawFeedback(ctx, p, feedback, now, cm);
  for (const hand of hands) {
    if (!hand.seen) continue;
    ctx.beginPath();
    ctx.arc(u(hand.point[0]), u(hand.point[1]), u(0.016), 0, Math.PI * 2);
    p.stroke(rgba(hand.pinching ? AMBER : WHITE, hand.pinching ? 1 : 0.6), 2);
  }
  const y = station.alto - 0.05;
  p.text(`DEMOSTRACIÓN · ${count} ${count === 1 ? 'paso creado' : 'pasos creados'}${last ? ` · último: ${last}` : ''}`, 0.5, y - 0.035, 0.024, rgba(AMBER), { weight: 650 });
  p.text(notice || 'Toma cada pieza de su contenedor, déjala en su lugar y retira las manos.', 0.5, y, 0.02, rgba(notice ? AMBER : WHITE, notice ? 1 : 0.75), { weight: 500 });
}
