// Dibuja el mapeo. Es el mismo código para el editor, la mesa y la vista en vivo: lo que se ve
// al editar es lo que se proyecta. Los tiradores del editor se dibujan aparte (lienzo.js).
//
// dibujarMapeo(ctx, s, elementos, vista). s: píxeles por unidad de mesa.
// vista: { t, inicio, limpio, quieto, imagen(id), botones, avance: { hechos, total }, estado }
//   limpio   sin etiquetas ni letras de los objetos; los textos se conservan
//   quieto   sin animación (la cámara está comparando imágenes de la mesa)
//   estado   'bien' | 'error' | 'listo' para el semáforo automático

import { datosDeZona, desplazar, margenDeGuia } from '../dominio/zona.js';
import { esAbierto, esTrazo, esVideo, esquinasRedondas, admiteCapas } from './elementos.js';
import { esRefMedio, leerMedio } from '../almacen/medios.js';
import { componer } from './receta.js';

const FONT = '"Source Sans 3", system-ui, -apple-system, "Segoe UI", sans-serif';
const TAU = Math.PI * 2;
const NEGRO = '#0b0d10';

const rgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
};

// ---------- Animación ----------

// Cambios de un elemento en el instante t (segundos desde que empezó el paso).
// El parpadeo nunca pasa de 2,5 veces por segundo, para no molestar a personas fotosensibles.
export function efecto(anim, t) {
  const fx = { escala: 1, escalaX: 1, alfa: 1, giro: 0, dx: 0, dy: 0, tono: 0, fase: 0, revelar: null };
  if (!anim || anim.tipo === 'ninguna') return fx;
  const { tipo, vel, int } = anim;
  const w = t * vel;
  const seno = Math.sin(w * TAU * 0.8);
  fx.fase = w;
  if (tipo === 'pulso') fx.escala = 1 + 0.16 * int * (0.5 + 0.5 * seno);
  else if (tipo === 'parpadeo') fx.alfa = (t * Math.min(2.5, vel * 1.2)) % 1 < 0.55 ? 1 : 1 - int;
  else if (tipo === 'respiracion') fx.alfa = 1 - int * 0.85 * (0.5 - 0.5 * Math.cos(w * TAU * 0.4));
  else if (tipo === 'giro') fx.giro = w * 90;
  else if (tipo === 'vaiven') fx.giro = Math.sin(w * TAU * 0.5) * 24 * int;
  else if (tipo === 'rebote') fx.dy = -Math.abs(Math.sin(w * Math.PI * 1.1)) * 0.035 * int;
  else if (tipo === 'flotar') {
    fx.dx = Math.sin(w * 1.3) * 0.008 * int;
    fx.dy = Math.cos(w * 1.7) * 0.008 * int;
  } else if (tipo === 'aparicion') {
    const k = Math.min(1, w / 0.8);
    fx.alfa = k;
    fx.escala = 1 - 0.3 * int * (1 - k) ** 2;
  } else if (tipo === 'arcoiris') fx.tono = (w * 70) % 360;
  // Traídas de Aura Map. Los destellos duros tampoco pasan de 2,5 por segundo.
  else if (tipo === 'rotacion') fx.giro = w * 120;
  else if (tipo === 'estrobo') fx.alfa = (t * Math.min(2.5, 2.2 * vel)) % 1 < 0.1 + 0.15 * int ? 1 : 1 - int;
  else if (tipo === 'latido') {
    const ph = (w * 0.9) % 1;
    const bum = (c) => { const x = (ph - c) / 0.12; return x >= 0 && x <= 1 ? Math.sin(Math.PI * x) : 0; };
    fx.escala = 1 + 0.22 * int * Math.max(bum(0), bum(0.2));
  } else if (tipo === 'caida') {
    const ph = (w * 0.7) % 1;
    const y = ph < 0.45 ? 1 - (ph / 0.45) ** 2 : Math.abs(Math.sin(((ph - 0.45) / 0.55) * Math.PI * 2.5)) * 0.18 * (1 - (ph - 0.45) / 0.55);
    fx.dy = -y * 0.06 * int;
  } else if (tipo === 'sacudida') fx.dx = Math.sin(w * TAU * 0.9 * 6) * 0.005 * int;
  else if (tipo === 'glitch') {
    const h1 = azar('g', Math.floor(t * 12 * Math.max(0.2, vel)));
    if (h1 % 7 === 0) {
      fx.dx = (((h1 >> 3) % 13) - 6) * 0.0011 * int;
      fx.dy = (((h1 >> 7) % 9) - 4) * 0.0008 * int;
      fx.tono = (h1 >> 11) % 360;
      fx.escalaX = 1 + (((h1 >> 5) % 5) - 2) * 0.05;
    }
    if (h1 % 23 === 0) fx.alfa = 0.35;
  } else if (tipo === 'neon') {
    const q = w * TAU * 0.9;
    const n = (Math.sin(q * 3.1) + Math.sin(q * 7.7 + 1.3) + Math.sin(q * 13.9 + 0.7)) / 3;
    fx.alfa = 1 - int * 0.75 * Math.max(0, Math.min(1, 0.5 - n));
  } else if (tipo === 'volteo') fx.escalaX = Math.max(0.06, Math.abs(Math.cos(w * TAU * 0.9)));
  else if (tipo === 'elastico') fx.escalaX = 1 + 0.28 * int * Math.sin(w * TAU * 0.9 * 1.4);
  else if (tipo === 'pendulo') fx.giro = 16 * int * Math.sin(w * TAU * 0.9 * 0.8);
  else if (tipo === 'orbita') {
    fx.dx = 0.006 * int * Math.cos(w * TAU * 0.9);
    fx.dy = 0.006 * int * Math.sin(w * TAU * 0.9);
  } else if (tipo === 'crecer' || tipo === 'encoger') {
    const ph = (w * 0.6) % 1, k = tipo === 'crecer' ? ph : 1 - ph;
    fx.escala = Math.max(0.04, k);
    fx.alfa = Math.min(1, k * 4);
  } else if (tipo === 'color_aleatorio') fx.tono = azar('c', Math.floor(t * 2 * Math.max(0.2, vel))) % 360;
  else if (tipo === 'alerta') {
    const ph = (w * 0.8) % 1;
    if (ph < 0.18) fx.escala = 1 + 0.35 * int * Math.sin((ph / 0.18) * Math.PI);
    else if ((ph >= 0.26 && ph < 0.33) || (ph >= 0.41 && ph < 0.48)) fx.alfa = 0.25;
  } else if (tipo === 'soldadura') {
    const flash = azar('s', Math.floor(t * Math.min(2.5, 9 * Math.max(0.2, vel)))) % 5 === 0;
    fx.alfa = flash ? 1 : 0.8;
    fx.escala = flash ? 1.03 : 1;
  } else if (tipo === 'persiana') fx.revelar = Math.min(1, ((w * 0.55) % 1) * 1.25);
  // Receta del Animador: lleva su propio ritmo en cada bloque.
  else if (tipo === 'personalizada') componer(anim.receta, t, fx);
  return fx;
}

// Número seudoaleatorio fijo para (semilla, paso): el mismo instante se ve igual en el editor y la mesa.
function azar(semilla, n) {
  let h = 2166136261 ^ semilla.charCodeAt(0);
  h = Math.imul(h ^ n, 16777619);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return (h ^ (h >>> 15)) >>> 0;
}

// ---------- Contornos ----------

function rectRedondo(c, x, y, w, h, r) {
  c.beginPath();
  if (c.roundRect) c.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
  else c.rect(x, y, w, h);
}
const elipse = (c, a, b) => {
  c.beginPath();
  c.ellipse(0, 0, Math.max(0.1, a), Math.max(0.1, b), 0, 0, TAU);
};
function poli(c, puntos, cerrado) {
  c.beginPath();
  puntos.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  if (cerrado) c.closePath();
}
const regular = (n, r, giro = 0) => Array.from({ length: n }, (_, i) => [Math.cos(giro + (i * TAU) / n) * r, Math.sin(giro + (i * TAU) / n) * r]);

// Contorno principal del elemento, centrado en 0,0 y en píxeles.
function contorno(c, el, w, h, s) {
  if (el.tipo === 'poligono' && el.redondeo > 0) {
    c.beginPath();
    esquinasRedondas(el.puntos, el.redondeo).forEach(({ entra, vertice, sale }, i) => {
      if (i) c.lineTo(entra[0] * s, entra[1] * s);
      else c.moveTo(entra[0] * s, entra[1] * s);
      c.quadraticCurveTo(vertice[0] * s, vertice[1] * s, sale[0] * s, sale[1] * s);
    });
    return c.closePath();
  }
  if (esTrazo(el)) return poli(c, el.puntos.map(([x, y]) => [x * s, y * s]), !esAbierto(el));
  if (['elipse', 'diana', 'cronometro'].includes(el.tipo) || (el.tipo === 'boton' && el.forma === 'circulo')) return elipse(c, w / 2, h / 2);
  const r = el.tipo === 'rect' ? (el.redondeo * Math.min(w, h)) / 2 : el.tipo === 'barra' ? h / 2 : el.tipo === 'zona' || el.tipo === 'imagen' || el.tipo === 'video' ? 0 : Math.min(w, h) * 0.18;
  return rectRedondo(c, -w / 2, -h / 2, w, h, r);
}

function pintar(c, el, g) {
  if (el.rellenoOp > 0) {
    c.fillStyle = rgba(el.relleno, el.rellenoOp);
    c.fill();
  }
  if (g > 0) {
    c.strokeStyle = el.color;
    c.lineWidth = g;
    c.stroke();
  }
}

// Letra que cabe en el ancho; nunca se sale de su objeto.
function letra(c, texto, x, y, px, ancho, color, peso = 650) {
  c.font = `${peso} ${Math.max(1, px)}px ${FONT}`;
  const mide = c.measureText(texto).width;
  if (mide > ancho && mide > 0) c.font = `${peso} ${Math.max(1, (px * ancho) / mide)}px ${FONT}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = color;
  c.fillText(texto, x, y);
}

function renglones(c, texto, ancho) {
  const salida = [];
  for (const parrafo of texto.split('\n')) {
    let linea = '';
    for (const palabra of parrafo.split(' ')) {
      const prueba = linea ? `${linea} ${palabra}` : palabra;
      if (linea && c.measureText(prueba).width > ancho) {
        salida.push(linea);
        linea = palabra;
      } else linea = prueba;
    }
    salida.push(linea);
  }
  return salida;
}

// ---------- Objetos ----------

function flecha(c, el, s, g) {
  const p = el.puntos.map(([x, y]) => [x * s, y * s]);
  const [bx, by] = p.at(-1);
  let [ax, ay] = p.at(-2);
  const largo = Math.hypot(bx - ax, by - ay) || 1;
  const punta = Math.min(Math.max(g * 3.4, 0.016 * s), largo);
  const ux = (bx - ax) / largo, uy = (by - ay) / largo;
  const cuerpo = [...p.slice(0, -1), [bx - ux * punta * 0.8, by - uy * punta * 0.8]];
  c.strokeStyle = c.fillStyle = el.color;
  c.lineWidth = g;
  poli(c, cuerpo, false);
  c.stroke();
  poli(c, [[bx, by], [bx - ux * punta - uy * punta * 0.55, by - uy * punta + ux * punta * 0.55], [bx - ux * punta + uy * punta * 0.55, by - uy * punta - ux * punta * 0.55]], true);
  c.fill();
}

function pieza(c, el, w, h, g) {
  const r = Math.min(w, h) / 2 - g / 2;
  const trazo = (fn) => {
    c.beginPath();
    fn();
    c.stroke();
  };
  c.strokeStyle = el.color;
  c.lineWidth = g;
  c.lineJoin = 'round';
  const hueco = (fn) => {
    // El hueco se deja negro: ahí no cae luz y se ve la pieza real.
    c.save();
    fn();
    c.globalCompositeOperation = 'destination-out';
    c.globalAlpha = 1;
    c.fillStyle = '#000';
    c.fill();
    c.restore();
    c.stroke();
  };
  switch (el.pieza) {
    case 'tuerca':
      poli(c, regular(6, r), true);
      pintar(c, el, g);
      hueco(() => elipse(c, r * 0.5, r * 0.5));
      break;
    case 'arandela':
      elipse(c, r, r);
      pintar(c, el, g);
      hueco(() => elipse(c, r * 0.5, r * 0.5));
      break;
    case 'hexagonal':
      elipse(c, r, r);
      pintar(c, el, g);
      poli(c, regular(6, r * 0.72), true);
      c.stroke();
      break;
    case 'allen':
      elipse(c, r, r);
      pintar(c, el, g);
      poli(c, regular(6, r * 0.45), true);
      c.stroke();
      break;
    case 'engrane': {
      const puntos = [];
      for (let i = 0; i < 10; i++) {
        for (const [d, k] of [[-0.3, 0.76], [-0.2, 1], [0.2, 1], [0.3, 0.76]]) {
          const a = ((i + d) * TAU) / 10;
          puntos.push([Math.cos(a) * r * k, Math.sin(a) * r * k]);
        }
      }
      poli(c, puntos, true);
      pintar(c, el, g);
      hueco(() => elipse(c, r * 0.32, r * 0.32));
      break;
    }
    case 'perno': {
      const a = w / 2 - g / 2, b = h / 2 - g / 2, cab = w * 0.22;
      rectRedondo(c, -a, -b, cab, b * 2, b * 0.2);
      pintar(c, el, g);
      rectRedondo(c, -a + cab, -b * 0.5, a * 2 - cab, b, b * 0.15);
      pintar(c, el, g);
      trazo(() => {
        for (let x = -a + cab * 1.8; x < a - g; x += Math.max(g * 2.2, w * 0.07)) {
          c.moveTo(x, -b * 0.5);
          c.lineTo(x + w * 0.03, b * 0.5);
        }
      });
      break;
    }
    case 'pasador':
      rectRedondo(c, -w / 2 + g / 2, -h * 0.2, w - g, h * 0.4, h * 0.2);
      pintar(c, el, g);
      break;
    case 'resorte':
      trazo(() => {
        for (let i = 0; i <= 120; i++) {
          const k = i / 120;
          const x = -w / 2 + g + k * (w - g * 2);
          const y = Math.sin(k * TAU * 6) * (h / 2 - g);
          if (i) c.lineTo(x, y);
          else c.moveTo(x, y);
        }
      });
      break;
    case 'escuadra': {
      const a = w / 2 - g / 2, b = h / 2 - g / 2, e = Math.min(w, h) * 0.32;
      poli(c, [[-a, -b], [-a + e, -b], [-a + e, b - e], [a, b - e], [a, b], [-a, b]], true);
      pintar(c, el, g);
      break;
    }
    default: // tornillo de cruz
      elipse(c, r, r);
      pintar(c, el, g);
      c.lineWidth = Math.max(g, r * 0.2);
      c.lineCap = 'round';
      trazo(() => {
        c.moveTo(-r * 0.5, 0);
        c.lineTo(r * 0.5, 0);
        c.moveTo(0, -r * 0.5);
        c.lineTo(0, r * 0.5);
      });
  }
}

function icono(c, el, w, h, g) {
  const r = Math.min(w, h) / 2 - g / 2;
  c.strokeStyle = el.color;
  c.lineWidth = g;
  c.lineCap = c.lineJoin = 'round';
  const linea = (...tramos) => {
    c.beginPath();
    for (const t of tramos) t.forEach(([x, y], i) => (i ? c.lineTo(x * r, y * r) : c.moveTo(x * r, y * r)));
    c.stroke();
  };
  const punto = (x, y, k = 0.09) => {
    c.beginPath();
    c.arc(x * r, y * r, r * k, 0, TAU);
    c.fillStyle = el.color;
    c.fill();
  };
  const circulo = () => {
    elipse(c, r, r);
    pintar(c, el, g);
  };
  const vuelta = (sentido) => {
    const a0 = -Math.PI / 2 + sentido * 0.5, a1 = a0 + sentido * 4.9, q = 0.78;
    c.beginPath();
    c.arc(0, 0, r * q, a0, a1, sentido < 0);
    c.stroke();
    const x = Math.cos(a1) * q, y = Math.sin(a1) * q, d = a1 + (sentido * Math.PI) / 2;
    linea([[x + Math.cos(d + 2.4) * 0.42, y + Math.sin(d + 2.4) * 0.42], [x + Math.cos(d) * 0.12, y + Math.sin(d) * 0.12], [x + Math.cos(d - 2.4) * 0.42, y + Math.sin(d - 2.4) * 0.42]]);
  };
  switch (el.icono) {
    case 'prohibido': circulo(); linea([[-0.68, -0.68], [0.68, 0.68]]); break;
    case 'check': circulo(); linea([[-0.45, 0.03], [-0.12, 0.36], [0.48, -0.34]]); break;
    case 'cruz': circulo(); linea([[-0.38, -0.38], [0.38, 0.38]], [[0.38, -0.38], [-0.38, 0.38]]); break;
    case 'info': circulo(); linea([[0, -0.05], [0, 0.5]]); punto(0, -0.42); break;
    case 'rayo': poli(c, [[0.2, -1], [-0.55, 0.12], [-0.05, 0.12], [-0.2, 1], [0.55, -0.22], [0.06, -0.22]].map(([x, y]) => [x * r, y * r]), true); pintar(c, el, g); break;
    case 'ojo':
      c.beginPath();
      c.moveTo(-r, 0);
      c.quadraticCurveTo(0, -r * 1.15, r, 0);
      c.quadraticCurveTo(0, r * 1.15, -r, 0);
      c.closePath();
      pintar(c, el, g);
      elipse(c, r * 0.28, r * 0.28);
      c.stroke();
      break;
    case 'mano':
      linea([[-0.5, 0.95], [-0.5, 0.45], [-0.82, 0.02], [-0.6, -0.14], [-0.32, 0.12], [-0.32, -0.7], [-0.1, -0.7], [-0.1, -0.08]], [[-0.1, -0.2], [-0.1, -0.95], [0.12, -0.95], [0.12, -0.08]], [[0.12, -0.2], [0.12, -0.78], [0.34, -0.78], [0.34, -0.02]], [[0.34, -0.1], [0.34, -0.48], [0.56, -0.48], [0.56, 0.35], [0.4, 0.95], [-0.5, 0.95]]);
      break;
    case 'llave':
      linea([[-0.75, 0.75], [0.2, -0.2]]);
      c.beginPath();
      c.arc(r * 0.45, -r * 0.45, r * 0.38, -0.25, 4.95);
      c.stroke();
      break;
    case 'horario': vuelta(1); break;
    case 'antihorario': vuelta(-1); break;
    case 'abajo': linea([[0, -0.9], [0, 0.35]], [[-0.42, -0.05], [0, 0.4], [0.42, -0.05]], [[-0.8, 0.85], [0.8, 0.85]]); break;
    default: // advertencia
      poli(c, [[0, -0.92], [0.98, 0.8], [-0.98, 0.8]].map(([x, y]) => [x * r, y * r]), true);
      pintar(c, el, g);
      linea([[0, -0.3], [0, 0.25]]);
      punto(0, 0.52);
  }
}

const reloj = (seg) => {
  const n = Math.max(0, Math.ceil(seg));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
};

function objeto(c, el, w, h, g, s, v, seg) {
  const lado = Math.min(w, h);
  const limpio = v.limpio;
  switch (el.tipo) {
    case 'linea':
      contorno(c, el, w, h, s);
      c.strokeStyle = el.color;
      c.lineWidth = g;
      c.stroke();
      return;
    case 'flecha':
      flecha(c, el, s, g);
      return;
    case 'texto': {
      const px = el.tam * s;
      c.font = `650 ${px}px ${FONT}`;
      const filas = renglones(c, el.texto, w);
      if (el.rellenoOp > 0) {
        rectRedondo(c, -w / 2 - px * 0.3, -h / 2 - px * 0.2, w + px * 0.6, h + px * 0.4, px * 0.3);
        c.fillStyle = rgba(el.relleno, el.rellenoOp);
        c.fill();
      }
      c.fillStyle = el.color;
      c.textBaseline = 'middle';
      c.textAlign = { izquierda: 'left', derecha: 'right' }[el.alinear] ?? 'center';
      const x = { izquierda: -w / 2, derecha: w / 2 }[el.alinear] ?? 0;
      filas.forEach((f, i) => c.fillText(f, x, (i - (filas.length - 1) / 2) * px * 1.2));
      return;
    }
    case 'imagen':
    case 'video': {
      const img = v.imagen?.(el.recurso, v.quieto);
      if (img) c.drawImage(img, -w / 2, -h / 2, w, h);
      else if (v.editor) {
        rectRedondo(c, -w / 2, -h / 2, w, h, 0);
        c.setLineDash([6, 5]);
        c.strokeStyle = '#8a94a3';
        c.lineWidth = 1.5;
        c.stroke();
        c.setLineDash([]);
        letra(c, el.recurso ? 'Cargando…' : `Elige ${el.tipo === 'video' ? 'un video' : 'una imagen'}`, 0, 0, lado * 0.14, w * 0.9, '#8a94a3');
      }
      if (g > 0) {
        contorno(c, el, w, h, s);
        c.strokeStyle = el.color;
        c.lineWidth = g;
        c.stroke();
      }
      return;
    }
    case 'boton': {
      const on = v.botones?.encendido(el.id);
      const fondo = on === true ? el.colorOn : on === false ? el.colorOff : el.relleno;
      contorno(c, el, w, h, s);
      pintar(c, { ...el, relleno: fondo, rellenoOp: on === undefined ? el.rellenoOp : Math.max(0.6, el.rellenoOp) }, g);
      const confirmado = on === true && el.accion === 'confirmar';
      if (!limpio || confirmado) letra(c, confirmado ? 'OK ✓' : el.texto, 0, 0, lado * 0.3, w * 0.8, '#ffffff', 700);
      const k = v.botones?.progreso(el, v.t) ?? 0;
      if (k > 0) {
        c.beginPath();
        c.ellipse(0, 0, w / 2 + g + lado * 0.07, h / 2 + g + lado * 0.07, 0, -Math.PI / 2, -Math.PI / 2 + TAU * k);
        c.strokeStyle = el.colorOn;
        c.lineWidth = Math.max(4, lado * 0.06);
        c.stroke();
      }
      return;
    }
    case 'diana': {
      const a = w / 2, b = h / 2;
      c.strokeStyle = el.color;
      c.lineWidth = g;
      elipse(c, a - g / 2, b - g / 2);
      c.stroke();
      elipse(c, a * 0.62, b * 0.62);
      c.stroke();
      c.beginPath();
      for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        c.moveTo(i * a * 0.8, j * b * 0.8);
        c.lineTo(i * a * 1.18, j * b * 1.18);
      }
      c.stroke();
      if (limpio) {
        elipse(c, a * 0.12, b * 0.12);
        c.fillStyle = el.relleno;
        c.fill();
      } else letra(c, String(el.numero), 0, lado * 0.02, lado * 0.42, w * 0.5, el.relleno, 750);
      return;
    }
    case 'pieza':
      pieza(c, el, w, h, g);
      return;
    case 'icono':
      icono(c, el, w, h, g);
      return;
    case 'zona': {
      c.save();
      contorno(c, el, w, h, s);
      c.clip();
      c.strokeStyle = rgba(el.relleno, el.rellenoOp);
      c.lineWidth = 0.011 * s;
      c.beginPath();
      for (let x = -w / 2 - h; x < w / 2 + 0.03 * s; x += 0.03 * s) {
        c.moveTo(x, h / 2);
        c.lineTo(x + h, -h / 2);
      }
      c.stroke();
      c.restore();
      contorno(c, el, w, h, s);
      c.strokeStyle = el.color;
      c.lineWidth = g;
      c.stroke();
      if (el.texto && !limpio) {
        const px = Math.min(h * 0.26, 0.032 * s);
        c.font = `750 ${px}px ${FONT}`;
        const ancho = Math.min(w * 0.92, c.measureText(el.texto).width + px);
        c.fillStyle = NEGRO;
        c.fillRect(-ancho / 2, -px * 0.75, ancho, px * 1.5);
        letra(c, el.texto, 0, 0, px, ancho - px * 0.4, el.color, 750);
      }
      return;
    }
    case 'contador': {
      const sec = el.fuente === 'secuencia' && v.avance;
      const total = sec ? Math.max(1, sec.total) : el.total;
      const valor = Math.min(total, sec ? sec.hechos : el.valor);
      const tono = valor >= total ? '#48e280' : el.color;
      contorno(c, el, w, h, s);
      pintar(c, { ...el, color: tono }, g);
      letra(c, `${valor} / ${total}`, 0, total <= 12 ? -h * 0.08 : 0, h * 0.42, w * 0.84, tono, 700);
      if (total <= 12) {
        const paso = (w * 0.8) / total;
        for (let i = 0; i < total; i++) {
          c.beginPath();
          c.arc(-w * 0.4 + paso * (i + 0.5), h * 0.3, Math.min(paso * 0.32, h * 0.07), 0, TAU);
          c.fillStyle = i < valor ? tono : rgba(el.color, 0.25);
          c.fill();
        }
      }
      return;
    }
    case 'barra': {
      const sec = el.fuente === 'secuencia' && v.avance;
      const k = Math.max(0, Math.min(1, sec ? sec.hechos / Math.max(1, sec.total) : el.valor / 100));
      c.save();
      contorno(c, el, w, h, s);
      c.clip();
      c.fillStyle = rgba(el.relleno, el.rellenoOp);
      c.fillRect(-w / 2, -h / 2, w * k, h);
      c.restore();
      contorno(c, el, w, h, s);
      c.strokeStyle = el.color;
      c.lineWidth = g;
      c.stroke();
      if (!limpio) letra(c, `${Math.round(k * 100)} %`, 0, 0, h * 0.56, w * 0.8, '#ffffff', 700);
      return;
    }
    case 'cronometro': {
      const pasado = v.quieto ? Math.floor(seg) : seg;
      const k = Math.min(1, pasado / el.duracion);
      const tono = k >= 0.9 ? '#ff5448' : k >= 0.7 ? '#ffe14d' : '#48e280';
      const a = w / 2 - g, b = h / 2 - g;
      elipse(c, a, b);
      c.strokeStyle = rgba(el.color, 0.25);
      c.lineWidth = g;
      c.stroke();
      c.beginPath();
      if (el.cuenta === 'regresiva') c.ellipse(0, 0, a, b, 0, -Math.PI / 2 + TAU * k, -Math.PI / 2 + TAU);
      else c.ellipse(0, 0, a, b, 0, -Math.PI / 2, -Math.PI / 2 + TAU * k);
      c.strokeStyle = tono;
      c.lineWidth = g * 1.6;
      c.stroke();
      letra(c, reloj(el.cuenta === 'regresiva' ? el.duracion - pasado : Math.floor(pasado)), 0, 0, lado * 0.3, w * 0.66, k >= 0.9 ? tono : el.color, 700);
      return;
    }
    case 'semaforo': {
      const auto = { error: 3, listo: 1, bien: 1 }[v.estado] ?? 2;
      const valor = el.fuente === 'estado' ? auto : el.valor;
      contorno(c, el, w, h, s);
      pintar(c, el, g);
      const r = Math.min(w * 0.34, h * 0.13);
      [['#ff5448', 3], ['#ffe14d', 2], ['#48e280', 1]].forEach(([tono, n], i) => {
        c.beginPath();
        c.arc(0, (i - 1) * h * 0.3, r, 0, TAU);
        c.fillStyle = rgba(tono, valor === n ? 1 : 0.16);
        c.fill();
      });
      return;
    }
    case 'deteccion': {
      // Al colocar, el borde interior sigue exactamente el contorno más el margen pedido.
      // Al medir, la línea punteada deja libre la tolerancia y el borde de la máscara.
      const grosor = Math.max(g, 0.002 * s);
      const pedido = el.margenGuia ?? 0;
      const margen = margenDeGuia(el, v.midiendo, v.anchoCm);
      if (margen > pedido) c.setLineDash([0.013 * s, 0.004 * s]);
      poli(c, desplazar(el.puntos, margen + grosor / (2 * s)).map(([x, y]) => [x * s, y * s]), true);
      pintar(c, { ...el, rellenoOp: 0, color: v.alertaZona?.color ?? (v.progreso > 0 ? '#48e280' : el.color) }, grosor);
      c.setLineDash([]);
      if (!v.editor) return;
      // Solo en el plano: lo que se pide
      contorno(c, el, w, h, s);
      pintar(c, { color: el.color, relleno: el.color, rellenoOp: 0.12 }, 1.5);
      const z = datosDeZona({ ...el, x: 0, y: 0, giro: 0 });
      if (!z) return;
      const eje = Math.max(0.02, Math.sqrt(z.area) * 0.35) * s;
      const [dx, dy] = [Math.cos(z.angulo) * eje, Math.sin(z.angulo) * eje];
      c.beginPath();
      c.arc(z.x * s, z.y * s, 4, 0, TAU);
      if (el.tolGrados > 0) {
        c.moveTo(z.x * s - dx, z.y * s - dy);
        c.lineTo(z.x * s + dx, z.y * s + dy);
      }
      c.strokeStyle = '#ffe14d';
      c.lineWidth = 2;
      c.stroke();
      return;
    }
    default: // rect, elipse, poligono
      contorno(c, el, w, h, s);
      pintar(c, el, g);
  }
}

// Efectos que se dibujan además del objeto.
function adornos(c, el, w, h, g, s, fase) {
  const { tipo, int } = el.anim;
  const ancho = Math.max(g, 0.002 * s);
  if (tipo === 'halo') {
    const r = Math.hypot(w, h) / 2 + 0.014 * s;
    c.strokeStyle = el.color;
    c.lineWidth = ancho * (0.6 + int);
    for (const d of [0, Math.PI]) {
      c.beginPath();
      c.arc(0, 0, r, fase * 2.6 + d, fase * 2.6 + d + 1.1 + int);
      c.stroke();
    }
  } else if (tipo === 'onda') {
    for (const d of [0, 0.5]) {
      const k = (fase * 0.6 + d) % 1;
      c.strokeStyle = rgba(el.color, (1 - k) * int);
      c.lineWidth = ancho;
      elipse(c, w / 2 + k * 0.05 * s, h / 2 + k * 0.05 * s);
      c.stroke();
    }
  } else if (tipo === 'barrido') {
    c.save();
    if (esAbierto(el) || ['texto', 'pieza', 'icono', 'diana'].includes(el.tipo)) rectRedondo(c, -w / 2 - g, -h / 2 - g, w + g * 2, h + g * 2, 0);
    else contorno(c, el, w, h, s);
    c.clip();
    const banda = Math.max(w * 0.35, 0.02 * s);
    const x = -w / 2 - banda + ((fase * 0.6) % 1) * (w + banda * 2);
    const luz = c.createLinearGradient(x - banda / 2, 0, x + banda / 2, 0);
    luz.addColorStop(0, 'rgba(255,255,255,0)');
    luz.addColorStop(0.5, `rgba(255,255,255,${0.75 * int})`);
    luz.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = luz;
    c.fillRect(x - banda / 2, -h / 2 - g, banda, h + g * 2);
    c.restore();
  } else if (tipo === 'trazo') {
    contorno(c, el, w, h, s);
    const largo = Math.max(0.05, 0.12 + 0.2 * int) * Math.max(w, h, 0.02 * s);
    const vuelta = Math.max(largo * 2, (w + h) * 1.6);
    c.setLineDash([largo, vuelta - largo]);
    c.lineDashOffset = -(fase * vuelta * 0.4) % vuelta;
    c.strokeStyle = '#ffffff';
    c.lineWidth = ancho * 1.5;
    c.lineCap = 'round';
    c.stroke();
    c.setLineDash([]);
  } else if (tipo === 'flujo') flujo(c, el, w, h, g, s, fase, int);
  else if (tipo === 'cometa' || tipo === 'doble_cometa' || tipo === 'yoyo') {
    contorno(c, el, w, h, s);
    const vuelta = Math.max(0.02 * s, perimetro(el, w, h, s));
    c.strokeStyle = '#ffffff';
    c.lineWidth = ancho * 1.6;
    c.lineCap = 'round';
    if (tipo === 'yoyo') {
      const ph = (fase * 0.5) % 1, k = 0.04 + 0.96 * (ph < 0.5 ? ph * 2 : (1 - ph) * 2) * Math.max(0.05, int);
      c.setLineDash([vuelta * k, vuelta]);
      c.lineDashOffset = 0;
    } else {
      const largo = vuelta * (0.12 + 0.18 * int);
      c.setLineDash(tipo === 'cometa' ? [largo, vuelta - largo] : [largo, vuelta / 2 - largo]);
      c.lineDashOffset = -((fase * 0.45) % 1) * vuelta;
    }
    c.stroke();
    c.setLineDash([]);
  } else if (tipo === 'degradado' || tipo === 'scanner') {
    c.save();
    if (esAbierto(el) || ['texto', 'pieza', 'icono', 'diana'].includes(el.tipo)) rectRedondo(c, -w / 2 - g, -h / 2 - g, w + g * 2, h + g * 2, 0);
    else contorno(c, el, w, h, s);
    c.clip();
    const ph = (fase * (tipo === 'scanner' ? 0.55 : 0.5)) % 1, k = ph < 0.5 ? ph * 2 : (1 - ph) * 2;
    if (tipo === 'scanner') {
      const y = -h / 2 + k * h, banda = Math.max(h * 0.12, 0.006 * s);
      const luz = c.createLinearGradient(0, y - banda, 0, y + banda);
      luz.addColorStop(0, rgba(el.color, 0));
      luz.addColorStop(0.5, `rgba(255,255,255,${0.85 * int})`);
      luz.addColorStop(1, rgba(el.color, 0));
      c.fillStyle = luz;
      c.fillRect(-w / 2 - g, y - banda, w + g * 2, banda * 2);
    } else {
      const luz = c.createLinearGradient(-w / 2, 0, w / 2, 0);
      luz.addColorStop(0, rgba(el.color, 0.05));
      luz.addColorStop(Math.max(0.01, Math.min(0.99, k)), rgba(el.color, 0.25 + 0.6 * int));
      luz.addColorStop(1, rgba(el.color, 0.05));
      c.fillStyle = luz;
      c.fillRect(-w / 2 - g, -h / 2 - g, w + g * 2, h + g * 2);
    }
    c.restore();
  } else if (tipo === 'destellos' || tipo === 'soldadura') {
    const n = tipo === 'soldadura' ? 10 : 7, paso = Math.floor(fase * (tipo === 'soldadura' ? 9 : 4));
    c.fillStyle = tipo === 'soldadura' ? '#fff3c4' : '#ffffff';
    for (let i = 0; i < n; i++) {
      const a = azar('d', paso * 31 + i), vida = ((fase * 4 + i / n) % 1);
      const x = ((a % 1000) / 1000 - 0.5) * (w + 0.02 * s), y = (((a >> 10) % 1000) / 1000 - 0.5) * (h + 0.02 * s);
      const r = Math.max(1.5, 0.004 * s * int * (1 - vida));
      c.beginPath();
      c.moveTo(x - r * 2, y); c.lineTo(x, y - r * 0.4); c.lineTo(x + r * 2, y); c.lineTo(x, y + r * 0.4); c.closePath();
      c.moveTo(x, y - r * 2); c.lineTo(x + r * 0.4, y); c.lineTo(x, y + r * 2); c.lineTo(x - r * 0.4, y); c.closePath();
      c.fill();
    }
  } else if (tipo === 'radar') {
    adornos(c, { ...el, anim: { ...el.anim, tipo: 'halo' } }, w, h, g, s, fase * 0.75);
    adornos(c, { ...el, anim: { ...el.anim, tipo: 'onda' } }, w, h, g, s, fase * 0.6);
  } else if (tipo === 'carga') {
    const r = Math.min(w, h) / 2 + 0.012 * s, a = ((fase * 0.45) % 1) * TAU;
    c.lineCap = 'round';
    c.strokeStyle = rgba(el.color, 0.22);
    c.lineWidth = ancho * 1.4;
    c.beginPath();
    c.arc(0, 0, r, 0, TAU);
    c.stroke();
    c.strokeStyle = el.color;
    c.beginPath();
    c.arc(0, 0, r, a, a + 1.2 + int);
    c.stroke();
  }
}

// Aura de una receta: el contorno con resplandor; la de llama, cálida y titilante.
function brillo(c, el, w, h, g, s, x) {
  const llama = x.tipo === 'llama';
  const tit = llama ? 0.6 + 0.4 * ((azar('l', Math.floor(x.fase * 14)) % 1000) / 1000) : 1;
  c.save();
  contorno(c, el, w, h, s);
  c.shadowColor = llama ? '#ff7a2e' : el.color;
  c.shadowBlur = Math.max(2, 0.012 * s * (1 + 0.45 * x.int * x.v) * tit * (llama ? 1.6 : 1));
  c.strokeStyle = llama ? `rgba(255,${Math.round(150 + 80 * x.int * tit)},80,${0.5 + 0.5 * tit})` : rgba(el.color, Math.max(0.15, 0.72 + 0.28 * x.v));
  c.lineWidth = Math.max(g, 0.002 * s) * (1 + x.int);
  c.stroke();
  c.restore();
}

// Largo aproximado del contorno, en píxeles.
function perimetro(el, w, h, s) {
  if (esTrazo(el)) {
    const p = el.puntos.map(([x, y]) => [x * s, y * s]);
    if (!esAbierto(el)) p.push(p[0]);
    return p.slice(1).reduce((l, q, i) => l + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0);
  }
  if (['elipse', 'diana', 'cronometro'].includes(el.tipo) || (el.tipo === 'boton' && el.forma === 'circulo')) return Math.PI * (Math.abs(w) + Math.abs(h)) / 2;
  return 2 * (Math.abs(w) + Math.abs(h));
}

// Puntas que corren por la línea o por el contorno: dicen hacia dónde.
function flujo(c, el, w, h, g, s, fase, int) {
  const puntos = esTrazo(el) ? el.puntos.map(([x, y]) => [x * s, y * s])
    : ['elipse', 'diana', 'cronometro', 'boton', 'pieza', 'icono'].includes(el.tipo) ? Array.from({ length: 49 }, (_, i) => [Math.cos((i * TAU) / 48) * w / 2, Math.sin((i * TAU) / 48) * h / 2])
      : [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2], [-w / 2, -h / 2]];
  if (el.tipo === 'poligono') puntos.push(puntos[0]);
  const tramos = [];
  let total = 0;
  for (let i = 1; i < puntos.length; i++) {
    const l = Math.hypot(puntos[i][0] - puntos[i - 1][0], puntos[i][1] - puntos[i - 1][1]);
    if (l > 0) tramos.push({ a: puntos[i - 1], b: puntos[i], desde: total, l });
    total += l;
  }
  if (!total) return;
  const tam = Math.max(g * 1.6, 0.008 * s);
  const n = Math.max(1, Math.min(60, Math.floor(total / (tam * 4))));
  c.strokeStyle = `rgba(255,255,255,${0.35 + 0.65 * int})`;
  c.lineWidth = Math.max(2, tam * 0.45);
  c.lineCap = c.lineJoin = 'round';
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const d = ((i / n) * total + fase * 0.09 * s) % total;
    const t = tramos.findLast((q) => q.desde <= d) ?? tramos[0];
    const ux = (t.b[0] - t.a[0]) / t.l, uy = (t.b[1] - t.a[1]) / t.l;
    const x = t.a[0] + ux * (d - t.desde), y = t.a[1] + uy * (d - t.desde);
    c.moveTo(x - ux * tam - uy * tam, y - uy * tam + ux * tam);
    c.lineTo(x, y);
    c.lineTo(x - ux * tam + uy * tam, y - uy * tam - ux * tam);
  }
  c.stroke();
}

export function dibujarElemento(c, s, el, v) {
  const seg = Math.max(0, (v.t - (v.inicio ?? 0)) / 1000);
  const fx = efecto(v.quieto ? null : el.anim, seg);
  // Lo que una receta cambia del propio elemento (solo para este cuadro).
  if (fx.relleno !== undefined) el = { ...el, rellenoOp: el.rellenoOp * fx.relleno };
  if (fx.letra !== undefined && el.tam) el = { ...el, tam: el.tam * fx.letra };
  const w = el.w * s, h = el.h * s, g = (el.grosor / 1000) * s;
  c.save();
  c.translate((el.x + fx.dx) * s, (el.y + fx.dy) * s);
  c.rotate((((el.giro || 0) + fx.giro) * Math.PI) / 180);
  c.scale(fx.escala * fx.escalaX, fx.escala);
  c.globalAlpha *= el.opacidad * fx.alfa;
  if (fx.revelar !== null) {
    const ancho = Math.abs(w) + Math.abs(h) + g * 4;
    c.beginPath();
    c.rect(-ancho / 2, -ancho / 2, ancho * fx.revelar, ancho);
    c.clip();
  }
  if (fx.tono) c.filter = `hue-rotate(${Math.round(fx.tono)}deg)`;
  c.lineJoin = 'round';
  c.lineCap = esAbierto(el) ? 'round' : 'butt';
  // La pieza recorta su hueco: va en su propia capa para no borrar lo que hay debajo.
  if (el.tipo === 'pieza' && ['tuerca', 'arandela', 'engrane'].includes(el.pieza)) conHueco(c, el, w, h, g, s);
  else if (!v.quieto && conCapas(el)) {
    // Borde y relleno con su propia animación, cada uno sobre lo que ya hace la general.
    capaAnimada(c, el, el.animRelleno, 'relleno', w, h, g, s, seg);
    capaAnimada(c, el, el.animBorde, 'borde', w, h, g, s, seg);
  } else objeto(c, el, w, h, g, s, v, seg);
  if (!v.quieto && el.anim && el.anim.tipo !== 'ninguna') adornos(c, el, w, h, g, s, fx.fase);
  for (const x of fx.extras ?? []) {
    if (x.tipo === 'aura' || x.tipo === 'llama') brillo(c, el, w, h, g, s, x);
    else adornos(c, { ...el, anim: { ...el.anim, tipo: x.tipo, int: x.int } }, w, h, g, s, x.fase);
  }
  c.restore();
  if (el.etiqueta && !v.limpio) {
    const px = 0.018 * s;
    const abajo = Math.abs(Math.sin((el.giro * Math.PI) / 180)) * w / 2 + Math.abs(Math.cos((el.giro * Math.PI) / 180)) * h / 2;
    c.save();
    c.globalAlpha *= el.opacidad;
    letra(c, el.etiqueta, el.x * s, el.y * s + abajo + g + px, px, 0.5 * s, el.color === NEGRO ? '#ffffff' : el.color, 600);
    c.restore();
  }
}

const activa = (a) => Boolean(a) && (a.tipo !== 'ninguna');
const conCapas = (el) => admiteCapas(el) && (activa(el.animBorde) || activa(el.animRelleno));

// Una capa (solo borde o solo relleno) con su animación, dentro del sistema del elemento.
// El relleno toma su color para los adornos; el borde, el del trazo.
function capaAnimada(c, el, anim, parte, w, h, g, s, seg) {
  const fx = efecto(activa(anim) ? anim : null, seg);
  let e = parte === 'relleno' ? { ...el, color: el.relleno } : el;
  if (fx.relleno !== undefined) e = { ...e, rellenoOp: e.rellenoOp * fx.relleno };
  if (!activa(anim) && (parte === 'relleno' ? e.rellenoOp <= 0 : g <= 0)) return;
  c.save();
  c.translate(fx.dx * s, fx.dy * s);
  c.rotate((fx.giro * Math.PI) / 180);
  c.scale(fx.escala * fx.escalaX, fx.escala);
  c.globalAlpha *= fx.alfa;
  if (fx.revelar !== null) {
    const ancho = Math.abs(w) + Math.abs(h) + g * 4;
    c.beginPath();
    c.rect(-ancho / 2, -ancho / 2, ancho * fx.revelar, ancho);
    c.clip();
  }
  if (fx.tono) c.filter = `${c.filter && c.filter !== 'none' ? `${c.filter} ` : ''}hue-rotate(${Math.round(fx.tono)}deg)`;
  contorno(c, el, w, h, s);
  if (parte === 'relleno') pintar(c, e, 0);
  else pintar(c, { ...e, rellenoOp: 0 }, g);
  if (activa(anim)) {
    const ge = parte === 'relleno' ? 0 : g;
    adornos(c, { ...e, anim }, w, h, ge, s, fx.fase);
    for (const x of fx.extras ?? []) {
      if (x.tipo === 'aura' || x.tipo === 'llama') brillo(c, e, w, h, ge, s, x);
      else adornos(c, { ...e, anim: { ...anim, tipo: x.tipo, int: x.int } }, w, h, ge, s, x.fase);
    }
  }
  c.restore();
}

let capa = null;
function conHueco(c, el, w, h, g, s) {
  const k = Math.max(1, Math.abs(c.getTransform().a) + Math.abs(c.getTransform().b));
  const lado = Math.ceil((Math.max(w, h) + g * 2) * k) + 4;
  if (lado > 4096) return pieza(c, { ...el, rellenoOp: 0 }, w, h, g);
  capa ??= document.createElement('canvas');
  capa.width = capa.height = lado;
  const q = capa.getContext('2d');
  q.setTransform(k, 0, 0, k, lado / 2, lado / 2);
  pieza(q, el, w, h, g);
  c.drawImage(capa, -lado / 2 / k, -lado / 2 / k, lado / k, lado / k);
}

export function dibujarMapeo(ctx, s, elementos, vista) {
  for (const el of elementos) if (!el.oculto) dibujarElemento(ctx, s, el, vista);
}

// Calco de referencia. Solo se proyecta si la persona lo pide.
export function dibujarCalco(ctx, s, calco, imagen) {
  const img = calco?.visible && imagen(calco.recurso);
  if (!img) return;
  ctx.save();
  ctx.globalAlpha = calco.opacidad;
  ctx.drawImage(img, (calco.x - calco.w / 2) * s, (calco.y - calco.h / 2) * s, calco.w * s, calco.h * s);
  ctx.restore();
}

const aBlob = (url) => {
  const [cabeza, datos] = url.split(',');
  return new Blob([Uint8Array.from(atob(datos), (c) => c.charCodeAt(0))], { type: cabeza.slice(5, cabeza.indexOf(';')) });
};

// Imágenes y videos ya decodificados. recursos() devuelve secuencia.recursos del proyecto en uso.
// Un video corre en silencio y en bucle mientras se dibuja. Si su paso deja de verse se detiene,
// y al volver empieza desde el principio; reiniciar() hace lo mismo al cambiar de paso.
export function crearImagenes(recursos, alCargar = () => {}) {
  const listas = new Map();
  const soltar = (e) => {
    if (!e) return;
    if (e.video) {
      e.img.pause();
      e.img.removeAttribute('src');
      e.img.load();
    }
    if (e.blob) URL.revokeObjectURL(e.blob);
  };
  const correr = (v) => v.play().catch(() => {}); // sin permiso para animar queda el primer cuadro
  let reloj = null;
  const vigilar = () => {
    const ahora = performance.now();
    const vivos = recursos() ?? {};
    let videos = 0;
    for (const [id, e] of listas) {
      if (e.url !== vivos[id]) {
        soltar(e);
        listas.delete(id);
      } else if (e.video) {
        videos++;
        if (ahora - e.visto > 400 && !e.img.paused) {
          e.img.pause();
          e.img.currentTime = 0;
        }
      }
    }
    if (!videos) {
      clearInterval(reloj);
      reloj = null;
    }
  };
  function imagen(id, quieto = false) {
    const url = recursos()?.[id];
    if (!url) return null;
    let e = listas.get(id);
    if (!e || e.url !== url) {
      soltar(e);
      e = { url, video: esVideo(url), ok: false, visto: 0 };
      listas.set(id, e);
      const listo = () => {
        e.ok = true;
        alCargar();
      };
      e.img = e.video
        ? Object.assign(document.createElement('video'), { muted: true, loop: true, playsInline: true, preload: 'auto', onloadeddata: listo })
        : Object.assign(new Image(), { onload: listo });
      if (e.video) reloj ??= setInterval(vigilar, 250);
      const poner = (blob) => {
        if (listas.get(id) !== e || !blob) return;
        e.blob = URL.createObjectURL(blob);
        e.img.src = e.blob;
      };
      // Guardado aparte: se busca en el almacén de medios. Incrustado (proyecto viejo): como antes.
      if (esRefMedio(url)) leerMedio(url).then(poner);
      else if (e.video) poner(aBlob(url));
      else e.img.src = url;
    }
    e.visto = performance.now();
    if (e.video && e.ok) {
      if (quieto) e.img.pause();
      else if (e.img.paused) correr(e.img);
    }
    return e.ok ? e.img : null;
  }
  imagen.reiniciar = () => {
    for (const e of listas.values()) if (e.video && e.ok) e.img.currentTime = 0;
  };
  return imagen;
}
