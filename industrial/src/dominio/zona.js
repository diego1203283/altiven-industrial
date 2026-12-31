// Zona de detección: un polígono dibujado en el mapeo donde la cámara comprueba que la pieza
// quedó completa adentro, centrada y con la orientación pedida. Sin DOM ni cámara: trabaja
// con la huella (celdas de la imagen enderezada) que entrega el sensor.
//
// elemento 'deteccion': { puntos, giro, desvioX, desvioY, desvioGrados, tolMm, tolGrados,
//   estableMs, minArea }. El centro y el ángulo pedidos salen del polígono; los desvíos los
//   corrigen en los ejes del elemento, así siguen al polígono al moverlo o girarlo.
//   tolGrados 0: el giro no se revisa. minArea: fracción del polígono.
//   Alerta (opcional; sin ella valen los valores de abajo): tolSobreMm cuánto puede salirse la
//   pieza del contorno, alerta (false la apaga), alertaTexto, alertaColor, alertaMs cuánto debe
//   verse mal puesta antes de avisar, alertaCercaCm hasta qué distancia por fuera del contorno una
//   pieza que no lo toca cuenta como mal puesta (0: solo la que toca la franja del borde).

import { aMesa, zonaDe } from '../mapeo/elementos.js';
import { RAD, axisDiff } from './unidades.js';

export const ALARGADA = 1.15; // con menos, el eje largo no se distingue
export const CELDAS = 400; // ancho de la imagen del sensor (ver percepcion/ajustes.js)
const MIN_CM2 = 12;
// La línea de colocación conserva su posición. Durante la medición, la franja
// libre crece con el saliente permitido para que también se vea lo que lo excede.
export const LIBRE = 0.0105;
export const SOBRESALE_MM = 3;
export const MAX_SALIENTE_MM = 100;
export const tolSobresale = (el) => Math.min(el.tolSobreMm ?? SOBRESALE_MM, MAX_SALIENTE_MM);
const MIN_FRANJA = 6 / CELDAS;
export function franjaDeLectura(el, anchoCm) {
  if (!(anchoCm > 0)) return MIN_FRANJA;
  // La máscara de luz ocupa hasta tres celdas en diagonal. Dos más
  // permiten detectar un borde que ya rebasa la tolerancia.
  return Math.max(MIN_FRANJA, tolSobresale(el) / (anchoCm * 10) + 5 / CELDAS);
}
export const margenDeGuia = (el, midiendo, anchoCm) => Math.max(el.margenGuia ?? 0, midiendo ? franjaDeLectura(el, anchoCm) : 0);
export const ALERTA = { texto: 'AJUSTA PIEZA', color: '#ff2d2d', ms: 700, maxMs: 5000, cercaCm: 4 };
const MIN_FUERA = 3; // celdas fuera del contorno para dar por saliente (menos es ruido)
const JUNTA_CM = 0.8; // trozos más cerca que esto son la misma pieza (una pieza clara se ve a pedazos)
const MAX_ZONAS = 3; // una mancha de afuera más grande que esto (en áreas de la zona) no es la pieza
const MIN_MOV_CM = 0.2; // menos no es una corrección que se pueda pedir

export const alertaDe = (el) => ({
  activa: el.alerta !== false,
  texto: (typeof el.alertaTexto === 'string' && el.alertaTexto.trim()) || ALERTA.texto,
  color: /^#[0-9a-f]{6}$/i.test(el.alertaColor ?? '') ? el.alertaColor : ALERTA.color,
  ms: Number.isFinite(el.alertaMs) ? el.alertaMs : ALERTA.ms,
  cercaCm: Number.isFinite(el.alertaCercaCm) && el.alertaCercaCm >= 0 ? el.alertaCercaCm : ALERTA.cercaCm,
});

// ---------- Polígonos ----------

const cruz = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const enSegmento = (a, b, p) => Math.min(a[0], b[0]) - 1e-9 <= p[0] && p[0] <= Math.max(a[0], b[0]) + 1e-9 && Math.min(a[1], b[1]) - 1e-9 <= p[1] && p[1] <= Math.max(a[1], b[1]) + 1e-9;
function seTocan(a, b, c, d) {
  const [p, q, r, s] = [cruz(a, b, c), cruz(a, b, d), cruz(c, d, a), cruz(c, d, b)];
  if (((p > 0 && q < 0) || (p < 0 && q > 0)) && ((r > 0 && s < 0) || (r < 0 && s > 0))) return true;
  const cero = (v) => Math.abs(v) < 1e-12;
  return (cero(p) && enSegmento(a, b, c)) || (cero(q) && enSegmento(a, b, d)) || (cero(r) && enSegmento(c, d, a)) || (cero(s) && enSegmento(c, d, b));
}
export function seCruza(puntos) {
  const n = puntos.length;
  for (let i = 0; i < n; i++) {
    const a = puntos[i], b = puntos[(i + 1) % n], c = puntos[(i + 2) % n];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-7) return true;
    // Un lado que regresa sobre el anterior
    if (Math.abs(cruz(a, b, c)) < 1e-12 && (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]) > 0) return true;
    for (let j = i + 2; j < n; j++) if ((j + 1) % n !== i && seTocan(a, b, puntos[j], puntos[(j + 1) % n])) return true;
  }
  return false;
}

// Área (con signo), centro y eje largo del polígono, por integración.
export function propiedades(puntos) {
  const [ox, oy] = puntos[0];
  let a = 0, cx = 0, cy = 0, xx = 0, yy = 0, xy = 0;
  puntos.forEach(([px, py], i) => {
    const [qx, qy] = puntos[(i + 1) % puntos.length];
    const [x0, y0, x1, y1] = [px - ox, py - oy, qx - ox, qy - oy];
    const k = x0 * y1 - x1 * y0;
    a += k / 2;
    cx += ((x0 + x1) * k) / 6;
    cy += ((y0 + y1) * k) / 6;
    xx += ((x0 * x0 + x0 * x1 + x1 * x1) * k) / 12;
    yy += ((y0 * y0 + y0 * y1 + y1 * y1) * k) / 12;
    xy += ((x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * k) / 24;
  });
  if (Math.abs(a) < 1e-12) return null;
  cx /= a;
  cy /= a;
  xx = xx / a - cx * cx;
  yy = yy / a - cy * cy;
  xy = xy / a - cx * cy;
  const media = (xx + yy) / 2, dif = Math.hypot((xx - yy) / 2, xy);
  return { area: a, x: cx + ox, y: cy + oy, angulo: 0.5 * Math.atan2(2 * xy, xx - yy), alargamiento: Math.sqrt((media + dif) / Math.max(media - dif, 1e-12)) };
}

// Corre cada lado hacia afuera (d > 0) o hacia adentro.
export function desplazar(puntos, d) {
  const signo = (propiedades(puntos)?.area ?? 1) > 0 ? 1 : -1;
  const n = puntos.length;
  const normal = (a, b) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(signo * (b[1] - a[1])) / l, (-signo * (b[0] - a[0])) / l];
  };
  return puntos.map((p, i) => {
    const u = normal(puntos[(i + n - 1) % n], p), v = normal(p, puntos[(i + 1) % n]);
    const m = [u[0] + v[0], u[1] + v[1]];
    const k = Math.min(2.5 / (Math.hypot(...m) || 1), 2 / Math.max(m[0] ** 2 + m[1] ** 2, 1e-6));
    return [p[0] + m[0] * k * d, p[1] + m[1] * k * d];
  });
}

const contienePunto = (puntos, x, y) => {
  let si = false;
  for (let i = 0, j = puntos.length - 1; i < puntos.length; j = i++) {
    const [xi, yi] = puntos[i], [xj, yj] = puntos[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) si = !si;
  }
  return si;
};
// Punto del contorno más cercano a (x, y) y su distancia.
function cercano(puntos, x, y) {
  let d = Infinity, qx = x, qy = y;
  puntos.forEach(([ax, ay], i) => {
    const [bx, by] = puntos[(i + 1) % puntos.length];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    const e = Math.hypot(x - ax - t * dx, y - ay - t * dy);
    if (e < d) [d, qx, qy] = [e, ax + t * dx, ay + t * dy];
  });
  return { d, x: qx, y: qy };
}
const alContorno = (puntos, x, y) => cercano(puntos, x, y).d;
// Distancia entre dos polígonos (0 si se enciman).
function entrePoligonos(a, b) {
  if (!a.length || !b.length) return Infinity;
  if (a.some(([x, y]) => contienePunto(b, x, y)) || b.some(([x, y]) => contienePunto(a, x, y))) return 0;
  return Math.min(...a.map(([x, y]) => alContorno(b, x, y)), ...b.map(([x, y]) => alContorno(a, x, y)));
}
// Distancia de un punto a la zona, 0 si está adentro.
export const distanciaAZona = (zona, x, y) => (contienePunto(zona.puntos, x, y) ? 0 : alContorno(zona.puntos, x, y));

// ---------- La zona de un paso ----------

// Lo que se pide, en unidades de mesa y radianes.
export function datosDeZona(el) {
  const puntos = el.puntos.map((p) => aMesa(el, ...p));
  const b = propiedades(puntos);
  if (!b) return null;
  const [dx, dy] = aMesa({ x: 0, y: 0, giro: el.giro }, el.desvioX, el.desvioY);
  // Casi cuadrado no tiene eje largo: se parte del giro del propio elemento.
  const propio = b.alargamiento < ALARGADA ? el.giro * RAD : b.angulo;
  return { puntos, area: Math.abs(b.area), centro: { x: b.x, y: b.y }, alargamiento: b.alargamiento, x: b.x + dx, y: b.y + dy, anguloPropio: propio, angulo: propio + el.desvioGrados * RAD };
}

// estacion es opcional: sin ella no se revisan el tamaño real ni el borde de la mesa.
export function problemasDeZona(el, estacion = null) {
  if (!Array.isArray(el?.puntos) || el.puntos.length < 3) return ['la zona de detección necesita al menos 3 vértices'];
  if (seCruza(el.puntos)) return ['los lados de la zona de detección se cruzan o se enciman'];
  const z = datosDeZona(el);
  if (!z) return ['la zona de detección no tiene área'];
  const malos = [];
  if (!(el.tolMm > 0) || !(el.tolGrados >= 0) || !(el.estableMs > 0) || !(el.minArea > 0)) malos.push('las tolerancias de la zona de detección no son válidas');
  if ((el.tolSobreMm !== undefined && !(el.tolSobreMm >= 0)) || (el.alertaMs !== undefined && !(el.alertaMs >= 0)) || (el.alertaCercaCm !== undefined && !(el.alertaCercaCm >= 0))) malos.push('la alerta de la zona de detección no es válida');
  if (estacion) {
    if (z.area * estacion.anchoCm ** 2 < MIN_CM2) malos.push(`la zona de detección es muy chica: necesita al menos ${MIN_CM2} cm²`);
    if (z.puntos.some(([x, y]) => x < 0 || y < 0 || x > 1 || y > estacion.alto)) malos.push('la zona de detección se sale de la mesa');
  }
  if (!contienePunto(z.puntos, z.x, z.y) && (el.desvioX || el.desvioY)) malos.push('el centro pedido queda fuera de la zona de detección');
  return malos;
}

// Deja el paso de acuerdo con su dibujo: con zona lo verifica la cámara; sin ella vuelve a
// ser el paso visual de antes. `antes` guarda dónde estaba su botón.
export function sincronizarZona(paso) {
  const el = zonaDe(paso);
  const v = paso.verificacion;
  if (el) {
    const z = datosDeZona(el) ?? el;
    const r = (n) => Math.round(n * 1000) / 1000;
    const antes = v?.zona ? v.antes : { x: paso.objetivo?.x, y: paso.objetivo?.y };
    paso.verificacion = { metodo: 'camara', zona: el.id, antes };
    paso.objetivo = { ...paso.objetivo, x: r(z.x), y: r(z.y) };
  } else if (v?.zona) {
    if (Number.isFinite(v.antes?.x) && paso.tipo === 'confirmar') Object.assign(paso.objetivo, v.antes);
    delete paso.verificacion;
  }
  return paso;
}

// ---------- Medición ----------

export const FUERA = 0, DENTRO = 1, BORDE = 2, CERCA = 3;
// Qué es cada celda de la imagen: adentro, en el borde (a menos de una celda: no se puede
// distinguir) o en la franja de afuera que debe verse para notar si la pieza sobresale.
export function mapaDeZona(zona, ancho, alto) {
  const mapa = new Uint8Array(ancho * alto);
  const xs = zona.puntos.map((p) => p[0] * ancho), ys = zona.puntos.map((p) => p[1] * ancho);
  const entre = (v, a, b) => Math.max(a, Math.min(b, v));
  const [x0, x1] = [entre(Math.floor(Math.min(...xs)) - 3, 0, ancho), entre(Math.ceil(Math.max(...xs)) + 3, 0, ancho)];
  const [y0, y1] = [entre(Math.floor(Math.min(...ys)) - 3, 0, alto), entre(Math.ceil(Math.max(...ys)) + 3, 0, alto)];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const px = (x + 0.5) / ancho, py = (y + 0.5) / ancho;
      if (contienePunto(zona.puntos, px, py)) mapa[y * ancho + x] = DENTRO;
      else {
        const d = alContorno(zona.puntos, px, py) * ancho;
        if (d <= 2) mapa[y * ancho + x] = d <= 1 ? BORDE : CERCA;
      }
    }
  }
  return mapa;
}

// Contorno convexo de una huella de celdas, en unidades de mesa. Sirve para señalar la pieza.
export function cascoDeCeldas(celdas, ancho = CELDAS) {
  const filas = new Map();
  for (const i of celdas) {
    const y = Math.floor(i / ancho), x = i % ancho;
    const f = filas.get(y);
    if (!f) filas.set(y, [x, x]);
    else {
      if (x < f[0]) f[0] = x;
      if (x > f[1]) f[1] = x;
    }
  }
  const pts = [];
  for (const [y, [a, b]] of filas) pts.push([a, y], [b + 1, y], [a, y + 1], [b + 1, y + 1]);
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const mitad = (lista) => {
    const h = [];
    for (const p of lista) {
      while (h.length > 1 && cruz(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
      h.push(p);
    }
    return h;
  };
  if (pts.length < 3) return [];
  const abajo = mitad(pts), arriba = mitad([...pts].reverse());
  return [...abajo.slice(0, -1), ...arriba.slice(0, -1)].map(([x, y]) => [x / ancho, y / ancho]);
}

// Forma de una huella de celdas, medida igual que el sensor (percepcion/segmentar.js).
function medirCeldas(celdas, anchoCm, ancho = CELDAS) {
  const n = celdas.length;
  let sx = 0, sy = 0;
  for (const i of celdas) {
    sx += i % ancho;
    sy += Math.floor(i / ancho);
  }
  const mx = sx / n, my = sy / n;
  let xx = 0, yy = 0, xy = 0;
  for (const i of celdas) {
    const dx = (i % ancho) - mx, dy = Math.floor(i / ancho) - my;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  xx = xx / n + 1 / 12;
  yy = yy / n + 1 / 12;
  xy /= n;
  const media = (xx + yy) / 2, dif = Math.hypot((xx - yy) / 2, xy);
  const celda = anchoCm / ancho;
  return {
    x: (mx + 0.5) / ancho, y: (my + 0.5) / ancho, angle: 0.5 * Math.atan2(2 * xy, xx - yy),
    elongation: Math.sqrt((media + dif) / Math.max(media - dif, 1 / 12)), areaCm2: n * celda * celda, celdas,
  };
}

const redondo = (v) => Math.round(v * 10) / 10;
const vector = (x, y) => {
  const dx = redondo(x), dy = redondo(y);
  return Math.hypot(dx, dy) >= MIN_MOV_CM ? { dx: dx || 0, dy: dy || 0 } : null;
};

// Celdas de la pieza más allá de la tolerancia del contorno (las del borde, a menos de una celda,
// no se distinguen y nunca cuentan). empuje: cuánto mover la pieza (cm) para meter esas celdas; en
// un eje donde sobresale por los dos lados no cabe y moverla no sirve: ahí queda 0.
function saliente(el, zona, celdas, cx, cy, mapa, anchoCm) {
  const ancho = CELDAS;
  const tol = tolSobresale(el);
  const umbral = 1 / ancho; // una celda: menos es ruido de la medición
  let fuera = 0, fx = 0, fy = 0, maxMm = 0, masX = 0, menosX = 0, masY = 0, menosY = 0;
  for (const i of celdas) {
    if (mapa[i] === DENTRO || mapa[i] === BORDE) continue;
    const px = ((i % ancho) + 0.5) / ancho, py = (Math.floor(i / ancho) + 0.5) / ancho;
    const q = cercano(zona.puntos, px, py);
    const mm = q.d * anchoCm * 10;
    if (mm <= tol) continue;
    fuera++;
    fx += px;
    fy += py;
    if (mm > maxMm) maxMm = mm;
    const ex = q.x - px, ey = q.y - py;
    masX = Math.max(masX, ex);
    menosX = Math.min(menosX, ex);
    masY = Math.max(masY, ey);
    menosY = Math.min(menosY, ey);
  }
  if (fuera < MIN_FUERA) return { sobresale: null, empuje: null };
  const eje = (mas, menos) => (mas > umbral && menos < -umbral ? 0 : mas + menos);
  return {
    sobresale: { x: (fx / fuera - cx) * anchoCm, y: (fy / fuera - cy) * anchoCm, mm: maxMm },
    empuje: vector(eje(masX, menosX) * anchoCm, eje(masY, menosY) * anchoCm),
  };
}

// Una pieza tocando la zona: centrada, orientada y sin salirse.
function evaluar(el, zona, d, mapa, anchoCm) {
  const dx = (zona.x - d.x) * anchoCm, dy = (zona.y - d.y) * anchoCm;
  const errorMm = Math.hypot(dx, dy) * 10;
  const revisaGiro = el.tolGrados > 0;
  const indeterminado = revisaGiro && d.elongation < ALARGADA;
  const giro = revisaGiro && !indeterminado ? axisDiff(zona.angulo, d.angle) / RAD : 0;
  const { sobresale, empuje } = saliente(el, zona, d.celdas, d.x, d.y, mapa, anchoCm);
  const causas = [];
  if (sobresale) causas.push('sobresale');
  if (errorMm > el.tolMm) causas.push('centro');
  if (revisaGiro && !indeterminado && Math.abs(giro) > el.tolGrados) causas.push('giro');
  const bien = !causas.length && !indeterminado;
  // Corrección para la persona, solo con lo que se midió: descentrada → al centro pedido; centrada
  // pero saliéndose → girarla si es alargada y está chueca, o correrla hacia donde cabe (nada si no
  // cabe por ningún lado: es más grande que la zona). Una pieza redonda nunca recibe giro.
  let movimiento = null, giroGrados = 0;
  if (causas.includes('giro')) giroGrados = redondo(giro);
  if (causas.includes('centro')) movimiento = vector(dx, dy);
  else if (sobresale && !giroGrados) movimiento = empuje;
  return {
    estado: bien ? 'bien' : 'mal', x: d.x, y: d.y, angulo: d.angle, dx, dy, errorMm, giro, indeterminado, sobresale, revisaGiro, causas, alerta: causas.length > 0,
    movimiento: bien ? null : movimiento, giroGrados: bien ? 0 : giroGrados || 0,
    casco: bien ? null : cascoDeCeldas(d.celdas),
  };
}

// Qué hay en la zona. detecciones: las del sensor, con `celdas` (índices de la huella).
// → { estado: 'vacia' | 'lejos' | 'chica' | 'varias' | 'mal' | 'bien', ... }
// En 'mal': causas ('sobresale', 'centro', 'giro') dice qué se midió mal; alerta es true solo si
// hay una causa medible (una orientación que no se puede medir no es una pieza mal puesta).
// Con alerta: movimiento { dx, dy } (cm, ejes de la mesa, +y hacia abajo: lo que hay que mover la
// pieza hacia lo pedido) o null, y giroGrados (+ horario) o 0.
// Los trozos chicos y juntos (pieza clara, o partida por una línea de luz) se miden como una sola
// pieza solo para avisar: nunca hacen avanzar un paso que sin juntarlos no avanzaría.
export function medirZona(el, zona, detecciones, mapa, anchoCm) {
  const minima = el.minArea * zona.area * anchoCm ** 2;
  const maxima = Math.max(MAX_ZONAS * zona.area * anchoCm ** 2, 2 * minima);
  const junta = JUNTA_CM / anchoCm;
  const vistas = detecciones.filter((d) => d.celdas?.length && !d.emptyLike).map((d) => {
    let dentro = 0;
    for (const i of d.celdas) if (mapa[i] === DENTRO) dentro++;
    let casco = null;
    return { d, dentro, get casco() { return (casco ??= cascoDeCeldas(d.celdas)); } };
  });
  // La pieza `base` con los trozos chicos que tiene pegados (sin pasar de la máxima).
  const juntar = (base) => {
    const grupo = [base];
    for (let cambio = true; cambio;) {
      cambio = false;
      for (const v of vistas) {
        if (grupo.includes(v) || v.d.areaCm2 >= minima) continue;
        if (grupo.some((g) => entrePoligonos(g.casco, v.casco) <= junta)) {
          grupo.push(v);
          cambio = true;
        }
      }
    }
    if (grupo.length === 1) return null;
    const celdas = grupo.flatMap((g) => g.d.celdas);
    const d = medirCeldas(celdas, anchoCm);
    return d.areaCm2 <= maxima ? { ...d, grupo } : null;
  };
  const conAlerta = (m) => m.estado === 'mal' && m.alerta;

  const tocan = vistas.filter((v) => v.dentro > 0).sort((a, b) => b.d.areaCm2 - a.d.areaCm2);
  const p = tocan[0];
  if (!p) {
    // Pieza al lado, sin tocar la zona: se avisa si está cerca por fuera. Lo lejano puede ser de
    // otro paso o de otra cosa: solo se orienta, sin alerta.
    const alcance = Math.max(alertaDe(el).cercaCm / anchoCm, 2.5 / CELDAS); // al menos la franja del borde
    const cercanas = vistas.map((v) => ({ v, dist: entrePoligonos(v.casco, zona.puntos) })).filter((c) => c.dist <= alcance).sort((a, b) => a.dist - b.dist);
    for (const { v } of cercanas) {
      const d = juntar(v) ?? v.d;
      if (d.areaCm2 < minima || d.areaCm2 > maxima) continue;
      const dx = (zona.x - d.x) * anchoCm, dy = (zona.y - d.y) * anchoCm;
      return { estado: 'lejos', dx, dy, alerta: true, causas: ['centro'], x: d.x, y: d.y, casco: cascoDeCeldas(d.celdas), movimiento: vector(dx, dy), giroGrados: 0 };
    }
    const otras = vistas.filter((v) => v.d.areaCm2 >= minima);
    if (otras.length !== 1) return { estado: 'vacia' };
    const { d } = otras[0];
    return { estado: 'lejos', dx: (zona.x - d.x) * anchoCm, dy: (zona.y - d.y) * anchoCm };
  }
  if (p.d.areaCm2 < minima) {
    const g = juntar(p);
    if (g && g.areaCm2 >= minima) {
      const m = evaluar(el, zona, g, mapa, anchoCm);
      if (conAlerta(m)) return m;
    }
    // Un trozo que cruza el contorno: el resto de la pieza está afuera (o tapado por la luz).
    const d = g ?? p.d;
    const { sobresale, empuje } = saliente(el, zona, d.celdas, d.x, d.y, mapa, anchoCm);
    if (sobresale && d.areaCm2 >= minima / 4) {
      return { estado: 'chica', alerta: true, causas: ['sobresale'], sobresale, x: d.x, y: d.y, casco: cascoDeCeldas(d.celdas), movimiento: empuje, giroGrados: 0 };
    }
    return { estado: 'chica' };
  }
  const estorban = tocan.slice(1).filter((v) => v.d.areaCm2 >= Math.min(minima, p.d.areaCm2 * 0.2));
  if (estorban.length) {
    // Solo si todo lo que estorba son trozos pegados a la pieza; dos piezas siguen siendo 'varias'.
    const g = juntar(p);
    if (g && estorban.every((v) => g.grupo.includes(v))) {
      const m = evaluar(el, zona, g, mapa, anchoCm);
      if (conAlerta(m)) return m;
    }
    return { estado: 'varias' };
  }
  return evaluar(el, zona, p.d, mapa, anchoCm);
}

const cm = (v) => `${Math.abs(v) < 10 ? Math.abs(v).toFixed(1).replace('.', ',').replace(',0', '') : Math.abs(v).toFixed(0)} cm`;
function movimiento(dx, dy, minimo) {
  const m = [];
  if (Math.abs(dx) >= minimo) m.push(`${cm(dx)} a la ${dx > 0 ? 'derecha' : 'izquierda'}`);
  if (Math.abs(dy) >= minimo) m.push(`${cm(dy)} hacia ${dy > 0 ? 'ti' : 'el fondo'}`);
  return m.length ? `mueve ${m.join(' y ')}` : '';
}

// Cómo corregirlo, en palabras para la persona.
export function indicacion(el, m) {
  if (m.estado === 'varias') return 'Hay más de una pieza en la zona. Deja solo la que va.';
  if (m.estado === 'chica') return 'Lo que hay en la zona es muy chico. Pon la pieza completa.';
  if (m.estado === 'lejos') return `Lleva la pieza a la zona: ${movimiento(m.dx, m.dy, 1) || 'acércala'}.`;
  if (m.estado !== 'mal') return '';
  const pasos = [];
  if (Math.abs(m.giro) > el.tolGrados) pasos.push(`gira ${Math.abs(m.giro).toFixed(0)}° en sentido ${m.giro > 0 ? 'horario' : 'antihorario'}`);
  if (m.movimiento || m.errorMm > el.tolMm) {
    const { dx, dy } = m.movimiento ?? m;
    const mover = movimiento(dx, dy, Math.min(0.2, el.tolMm / 20));
    if (mover) pasos.push(mover);
  }
  if (m.indeterminado) pasos.push('no distingo su orientación; acomódala o pide que no se revise el giro');
  let inicio = 'Corrige la pieza';
  if (m.sobresale) {
    const { x, y } = m.sobresale;
    inicio = `Sobresale ${Math.abs(x) > Math.abs(y) ? `por la ${x > 0 ? 'derecha' : 'izquierda'}` : y > 0 ? 'de tu lado' : 'hacia el fondo'}`;
    if (!pasos.length) pasos.push('acomódala completa dentro del contorno');
  }
  return `${inicio}: ${pasos.join(', ')}.`;
}
