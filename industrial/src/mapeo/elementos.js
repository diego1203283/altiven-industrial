// Mapeo: los elementos que la persona dibuja encima de la mesa en cada paso. Sin DOM.
//
// paso.mapeo (opcional; un proyecto sin él sigue igual):
//   { visual?: true     paso creado solo para proyectar (es un «confirmar» sin pieza)
//     guia?: boolean    proyectar también la guía normal (contenedores, destino, franja)
//     elementos: [elemento] }   el orden de la lista es el de dibujo: el último queda encima
// secuencia.recursos?:    { id: 'medio:<tipo>:<sha256>' }  archivos usados por los elementos o el calco, guardados
//                          aparte (src/almacen/medios.js). Proyectos viejos o exportados: 'data:image/… | data:video/…'.
// secuencia.calco?:       { recurso, x, y, w, h, opacidad, visible, proyectar }
// secuencia.mapeoLimpio?: true proyecta sin letras ni etiquetas (los textos se conservan)
//
// Zona de detección (tipo 'deteccion'): ver dominio/zona.js. Un círculo o elipse dibujado se puede
// convertir en zona sin volver a dibujarlo (zonaDesdeElipse): conserva centro, tamaño y giro.
//
// elemento: { id, tipo, x, y, w, h, giro, ... }. x, y es el centro. Todo va normalizado al
// ancho de la mesa (x de 0 a 1; y de 0 a estacion.alto), así no depende de la pantalla.
// linea, flecha, poligono y deteccion guardan `puntos`: desplazamientos [dx, dy] desde el centro.
// grosor va en milésimas del ancho de la mesa; giro, en grados.

import { esRefMedio, tipoDeRef } from '../almacen/medios.js';
import { leerReceta } from './receta.js';

export const TIPOS = {
  rect: { nombre: 'Rectángulo', grupo: 'Formas', w: 0.16, h: 0.1 },
  elipse: { nombre: 'Círculo', grupo: 'Formas', w: 0.1, h: 0.1 },
  linea: { nombre: 'Línea', grupo: 'Formas', w: 0.18, h: 0 },
  flecha: { nombre: 'Flecha', grupo: 'Formas', w: 0.18, h: 0 },
  poligono: { nombre: 'Polígono', grupo: 'Formas', w: 0.14, h: 0.12 },
  deteccion: { nombre: 'Zona de detección', grupo: 'Formas', w: 0.2, h: 0.14 },
  texto: { nombre: 'Texto', grupo: 'Formas', w: 0.28, h: 0.05 },
  imagen: { nombre: 'Imagen', grupo: 'Formas', w: 0.2, h: 0.15 },
  video: { nombre: 'Video', grupo: 'Formas', w: 0.24, h: 0.135 },
  boton: { nombre: 'Botón', grupo: 'Formas', w: 0.11, h: 0.11 },
  diana: { nombre: 'Punto de apriete', grupo: 'Taller', w: 0.08, h: 0.08 },
  pieza: { nombre: 'Tornillo y piezas', grupo: 'Taller', w: 0.07, h: 0.07 },
  icono: { nombre: 'Señal', grupo: 'Taller', w: 0.08, h: 0.08 },
  zona: { nombre: 'Zona rayada', grupo: 'Taller', w: 0.2, h: 0.13 },
  contador: { nombre: 'Contador', grupo: 'Taller', w: 0.15, h: 0.1 },
  barra: { nombre: 'Progreso', grupo: 'Taller', w: 0.26, h: 0.045 },
  cronometro: { nombre: 'Cronómetro', grupo: 'Taller', w: 0.12, h: 0.12 },
  semaforo: { nombre: 'Semáforo', grupo: 'Taller', w: 0.065, h: 0.16 },
};

export const PIEZAS = {
  tornillo: 'Tornillo (cruz)', allen: 'Tornillo Allen', hexagonal: 'Tornillo hexagonal', perno: 'Perno (de lado)',
  tuerca: 'Tuerca', arandela: 'Arandela', resorte: 'Resorte', pasador: 'Pasador', engrane: 'Engrane', escuadra: 'Escuadra',
};
export const ICONOS = {
  advertencia: 'Advertencia', prohibido: 'Prohibido', check: 'Correcto', cruz: 'Incorrecto', info: 'Información',
  rayo: 'Energía eléctrica', ojo: 'Inspección visual', mano: 'Usar la mano', llave: 'Herramienta', horario: 'Girar a la derecha',
  antihorario: 'Girar a la izquierda', abajo: 'Colocar aquí',
};
export const ANIMACIONES = {
  ninguna: 'Ninguna', pulso: 'Pulso', parpadeo: 'Parpadeo', respiracion: 'Respiración', flujo: 'Flujo (dirección)', giro: 'Giro',
  barrido: 'Barrido de luz', halo: 'Halo giratorio', onda: 'Onda', trazo: 'Trazo que avanza', vaiven: 'Vaivén', rebote: 'Rebote',
  flotar: 'Flotar', aparicion: 'Aparición', arcoiris: 'Cambio de color',
  // Traídas de Aura Map
  rotacion: 'Rotación', cometa: 'Cometa', doble_cometa: 'Cometa doble', yoyo: 'Yoyo (contorno)', degradado: 'Degradado en movimiento',
  scanner: 'Escáner', persiana: 'Persiana', destellos: 'Destellos', estrobo: 'Estrobo', latido: 'Latido de corazón', caida: 'Caída',
  sacudida: 'Sacudida', glitch: 'Glitch', neon: 'Neón', volteo: 'Volteo 3D', elastico: 'Elástico', pendulo: 'Péndulo', orbita: 'Órbita',
  crecer: 'Crecer', encoger: 'Encoger', color_aleatorio: 'Color aleatorio', alerta: 'Alerta', radar: 'Radar', soldadura: 'Soldadura',
  carga: 'Carga', personalizada: 'Personalizada (Animador)',
};
// Animaciones por capa: una al borde y otra al relleno, independientes y además de la general.
// Solo en las formas que pintan borde y relleno por separado.
export const CAPAS_ANIM = { borde: 'animBorde', relleno: 'animRelleno' };
const CON_CAPAS = new Set(['rect', 'elipse', 'poligono']);
export const admiteCapas = (el) => CON_CAPAS.has(el?.tipo);
export const ACCIONES = {
  alternar: 'Alternar encendido y apagado', confirmar: 'Confirmar (queda en OK)', avanzar: 'Avanzar al paso siguiente', anterior: 'Volver al paso anterior',
  reiniciar: 'Reiniciar secuencia (volver al primer paso)',
};
export const FUENTES_VALOR = { fijo: 'Valor escrito', secuencia: 'Avance de la secuencia' };
export const FUENTES_SEMAFORO = { fijo: 'Luz elegida', estado: 'Estado de la mesa' };

export const LIMITES = { elementos: 600, puntos: 400, recurso: 900_000, video: 2_000_000, recursos: 2_800_000, incrustado: 280_000_000, texto: 400 };
const TRAZOS = new Set(['linea', 'flecha', 'poligono', 'deteccion']);
export const esTrazo = (el) => TRAZOS.has(el.tipo);
export const esAbierto = (el) => el.tipo === 'linea' || el.tipo === 'flecha';
export const MIN = 0.006;

const AMBAR = '#ffb547';
const CIAN = '#40d6ff';
const BLANCO = '#ecf1f5';
const VERDE = '#48e280';
const ROJO = '#ff5448';
export const PALETA = [BLANCO, CIAN, '#3d7bff', VERDE, '#d4ff3d', '#ffe14d', AMBAR, '#ff7a2e', ROJO, '#ff5fb4', '#a06bff', '#8a94a3'];

const COMUN = { giro: 0, color: CIAN, relleno: CIAN, rellenoOp: 0, grosor: 4, opacidad: 1, etiqueta: '', anim: { tipo: 'ninguna', vel: 1, int: 0.6 } };
const PROPIOS = {
  rect: { redondeo: 0.1 },
  linea: { color: BLANCO },
  flecha: { color: '#ffe14d', grosor: 6 },
  poligono: { rellenoOp: 0.18, redondeo: 0 },
  deteccion: {
    color: BLANCO, grosor: 4, desvioX: 0, desvioY: 0, desvioGrados: 0, tolMm: 15, tolGrados: 10, estableMs: 1000, minArea: 0.2,
    tolSobreMm: 3, margenGuia: 0, alerta: true, alertaFlechas: true, alertaCercaCm: 4, alertaTexto: 'AJUSTA PIEZA', alertaColor: '#ff2d2d', alertaMs: 700,
  },
  texto: { color: BLANCO, texto: 'Escribe la instrucción', tam: 0.03, alinear: 'centro' },
  imagen: { recurso: '', grosor: 0 },
  video: { recurso: '', grosor: 0 },
  boton: { color: BLANCO, relleno: '#46465f', rellenoOp: 0.8, texto: 'OK', forma: 'circulo', accion: 'avanzar', permanencia: 1000, colorOn: VERDE, colorOff: ROJO },
  diana: { numero: 1, color: CIAN, relleno: '#ffe14d', rellenoOp: 1, grosor: 3 },
  pieza: { pieza: 'tornillo', color: BLANCO, relleno: '#8a94a3', rellenoOp: 0.35, grosor: 3 },
  icono: { icono: 'advertencia', color: '#ffe14d', relleno: '#ffe14d', rellenoOp: 0, grosor: 5 },
  zona: { texto: 'NO TOCAR', color: AMBAR, relleno: AMBAR, rellenoOp: 0.35, grosor: 4 },
  contador: { valor: 0, total: 6, fuente: 'fijo', color: CIAN, relleno: CIAN, grosor: 2 },
  barra: { valor: 30, fuente: 'fijo', color: BLANCO, relleno: VERDE, rellenoOp: 0.9, grosor: 2 },
  cronometro: { duracion: 60, cuenta: 'regresiva', color: BLANCO, grosor: 4 },
  semaforo: { valor: 1, fuente: 'fijo', color: '#8a94a3', grosor: 2 },
};

export const nuevoId = (prefijo = 'm') => `${prefijo}-${Math.random().toString(36).slice(2, 9)}`;
export const redondear = (v) => Math.round(v * 1e5) / 1e5;
const limitar = (v, a, b) => Math.max(a, Math.min(b, v));
const TAU = Math.PI * 2;

export const elementosDe = (paso) => paso?.mapeo?.elementos ?? [];
export const mapeoDe = (paso) => {
  paso.mapeo ??= { elementos: [] };
  paso.mapeo.elementos ??= [];
  return paso.mapeo;
};
export const esVisual = (paso) => Boolean(paso?.mapeo?.visual);
// ¿Se proyecta la guía normal del paso? Los pasos visuales solo proyectan lo dibujado.
export const conGuia = (paso) => paso?.mapeo?.guia ?? !esVisual(paso);
// Zona de detección del paso (una por paso visual). Aunque esté oculta, la cámara la revisa.
export const zonaDe = (paso) => (paso?.tipo === 'confirmar' && esVisual(paso) && elementosDe(paso).find((e) => e.tipo === 'deteccion')) || null;
// Lo que se proyecta: con zona de detección avanza la cámara, así que el botón «Avanzar» no
// aparece ni funciona. Vuelve solo al borrar la zona.
export const proyectables = (paso) => (zonaDe(paso) ? elementosDe(paso).filter((e) => !(e.tipo === 'boton' && e.accion === 'avanzar')) : elementosDe(paso));
export const botonesDe = (paso) => proyectables(paso).filter((e) => e.tipo === 'boton' && !e.oculto);
// El paso visual trae su propio botón para seguir: no hace falta el botón OK de la mesa.
export const avanzaConBoton = (paso) => esVisual(paso) && botonesDe(paso).some((b) => b.accion === 'avanzar');

export function crearElemento(tipo, x, y, w, h, extra = {}) {
  const t = TIPOS[tipo];
  if (!t) throw new Error(`No existe la herramienta «${tipo}»`);
  const el = { id: nuevoId(), tipo, x, y, w: w ?? t.w, h: h ?? t.h, ...structuredClone(COMUN), ...structuredClone(PROPIOS[tipo] ?? {}), ...extra };
  if (TRAZOS.has(tipo) && !el.puntos) {
    el.puntos = tipo === 'poligono' || tipo === 'deteccion'
      ? [[-el.w / 2, el.h / 2], [0, -el.h / 2], [el.w / 2, el.h / 2]]
      : [[-el.w / 2, 0], [el.w / 2, 0]];
  }
  return ajustarCaja(el);
}

// ---------- Círculo o elipse ↔ zona de detección ----------

const VERTICES_ELIPSE = 48; // múltiplo de 4: los extremos del polígono caen justo en el ancho y el alto

// Zona de detección con la misma posición, tamaño y giro que un círculo o elipse. No cambia el id:
// el elemento sigue elegido y en su lugar de la lista. Un círculo es simétrico: no tiene giro que
// medir, así que su orientación no se revisa (tolGrados 0); una elipse alargada sí.
export function zonaDesdeElipse(e) {
  if (e?.tipo !== 'elipse') throw new Error('Solo un círculo o una elipse se puede convertir en zona de detección');
  const a = e.w / 2, b = e.h / 2;
  const redonda = Math.max(e.w, e.h) < Math.min(e.w, e.h) * 1.15;
  const zona = {
    ...structuredClone(PROPIOS.deteccion), ...structuredClone(e), tipo: 'deteccion', desdeElipse: true,
    puntos: Array.from({ length: VERTICES_ELIPSE }, (_, i) => [Math.cos((i * TAU) / VERTICES_ELIPSE) * a, Math.sin((i * TAU) / VERTICES_ELIPSE) * b]),
    desvioX: 0, desvioY: 0, desvioGrados: 0, tolGrados: redonda ? 0 : PROPIOS.deteccion.tolGrados,
  };
  zona.anim = { tipo: 'ninguna', vel: 1, int: 0.6 };
  for (const k of Object.values(CAPAS_ANIM)) delete zona[k]; // la zona no lleva luz animada
  return ajustarCaja(zona);
}

// Lo contrario: vuelve a ser el círculo o la elipse, del tamaño y el giro que tiene la zona ahora.
export function elipseDesdeZona(z) {
  const { puntos, desvioX, desvioY, desvioGrados, tolMm, tolGrados, estableMs, minArea, tolSobreMm, margenGuia, alerta, alertaFlechas, alertaCercaCm, alertaTexto, alertaColor, alertaMs, desdeElipse, ...resto } = structuredClone(z);
  return ajustarCaja({ ...resto, tipo: 'elipse' });
}

// Elemento de trazo a partir de puntos de la mesa.
export function crearTrazo(tipo, absolutos, extra = {}) {
  const caja = cajaDePuntos(absolutos);
  return crearElemento(tipo, caja.x, caja.y, caja.w, caja.h, { ...extra, puntos: absolutos.map(([x, y]) => [x - caja.x, y - caja.y]) });
}

export function cajaDePuntos(puntos) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of puntos) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0, x0, y0, x1, y1 };
}

// ---------- Geometría ----------

const girar = ([x, y], grados) => {
  const a = (grados * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};
export const aLocal = (el, x, y) => girar([x - el.x, y - el.y], -(el.giro || 0));
export const aMesa = (el, dx, dy) => {
  const [x, y] = girar([dx, dy], el.giro || 0);
  return [el.x + x, el.y + y];
};

// En un trazo, la caja sale de sus puntos y el centro es el de la caja (en ejes del elemento).
export function ajustarCaja(el) {
  if (TRAZOS.has(el.tipo)) {
    const c = cajaDePuntos(el.puntos);
    if (Math.abs(c.x) > 1e-9 || Math.abs(c.y) > 1e-9) {
      [el.x, el.y] = aMesa(el, c.x, c.y);
      el.puntos = el.puntos.map(([x, y]) => [x - c.x, y - c.y]);
    }
    el.puntos = el.puntos.map((p) => p.map(redondear));
    el.w = c.w;
    el.h = c.h;
  }
  for (const k of ['x', 'y', 'w', 'h']) el[k] = redondear(el[k]);
  return el;
}

// Esquinas de la caja girada, en la mesa.
export const esquinas = (el) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => aMesa(el, (i * el.w) / 2, (j * el.h) / 2));
export const limites = (el) => cajaDePuntos(esquinas(el));

// Mantiene el centro sobre la mesa: un elemento nunca se pierde fuera.
export function dentro(el, alto) {
  el.x = redondear(limitar(el.x, 0, 1));
  el.y = redondear(limitar(el.y, 0, alto));
  return el;
}

export function mover(el, dx, dy, alto) {
  el.x += dx;
  el.y += dy;
  return dentro(el, alto);
}

// Nuevo tamaño tirando de un lado o esquina (sx, sy en -1, 0 o 1) hasta un punto de la mesa.
// El lado contrario se queda quieto. proporcional: conserva la relación de aspecto.
export function redimensionar(el, original, sx, sy, x, y, proporcional = false) {
  const [lx, ly] = aLocal(original, x, y);
  const fijoX = (-sx * original.w) / 2;
  const fijoY = (-sy * original.h) / 2;
  let w = sx ? Math.max(MIN, (lx - fijoX) * sx) : original.w;
  let h = sy ? Math.max(MIN, (ly - fijoY) * sy) : original.h;
  if (proporcional && original.w > 0 && original.h > 0) {
    const k = sx && sy ? Math.max(w / original.w, h / original.h) : sx ? w / original.w : h / original.h;
    w = original.w * k;
    h = original.h * k;
  }
  if (TRAZOS.has(original.tipo)) {
    const kx = original.w > 1e-6 ? w / original.w : 1;
    const ky = original.h > 1e-6 ? h / original.h : 1;
    if (original.w <= 1e-6) w = original.w;
    if (original.h <= 1e-6) h = original.h;
    el.puntos = original.puntos.map(([px, py]) => [px * kx, py * ky]);
  }
  if (original.tipo === 'texto' && sy && original.h > 0) el.tam = redondear(limitar(original.tam * (h / original.h), 0.008, 0.3));
  const [cx, cy] = aMesa(original, sx ? fijoX + (sx * w) / 2 : 0, sy ? fijoY + (sy * h) / 2 : 0);
  Object.assign(el, { x: cx, y: cy, w, h });
  return ajustarCaja(el);
}

// Cambia el tamaño desde Propiedades, sin mover el centro.
export function ponerTamano(el, w, h) {
  const antes = structuredClone(el);
  const nw = Math.max(esTrazo(el) && antes.w < 1e-6 ? 0 : MIN, w);
  const nh = Math.max(esTrazo(el) && antes.h < 1e-6 ? 0 : MIN, h);
  if (esTrazo(el)) {
    el.puntos = antes.puntos.map(([x, y]) => [antes.w > 1e-6 ? (x * nw) / antes.w : x, antes.h > 1e-6 ? (y * nh) / antes.h : y]);
  }
  el.w = nw;
  el.h = nh;
  return ajustarCaja(el);
}

export function moverVertice(el, i, x, y) {
  el.puntos[i] = aLocal(el, x, y);
  return ajustarCaja(el);
}
export function agregarVertice(el, despuesDe, x, y) {
  if (el.puntos.length >= LIMITES.puntos) return el;
  el.puntos.splice(despuesDe + 1, 0, aLocal(el, x, y));
  return ajustarCaja(el);
}
export function quitarVertice(el, i) {
  if (el.puntos.length <= (esAbierto(el) ? 2 : 3)) return false;
  el.puntos.splice(i, 1);
  ajustarCaja(el);
  return true;
}

const aSegmento = (px, py, [ax, ay], [bx, by]) => {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? limitar(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
};
// Segmento más cercano a un punto de la mesa: { i, d }.
export function segmentoCercano(el, x, y) {
  const [lx, ly] = aLocal(el, x, y);
  const n = el.puntos.length;
  let mejor = { i: -1, d: Infinity };
  for (let i = 0; i < (esAbierto(el) ? n - 1 : n); i++) {
    const d = aSegmento(lx, ly, el.puntos[i], el.puntos[(i + 1) % n]);
    if (d < mejor.d) mejor = { i, d };
  }
  return mejor;
}

export function contiene(el, x, y, holgura = 0) {
  const [lx, ly] = aLocal(el, x, y);
  if (esTrazo(el)) {
    const distancia = segmentoCercano(el, x, y).d;
    if (distancia <= holgura + (el.grosor ?? 0) / 2000) return true;
    if (el.tipo === 'deteccion' && Math.abs(distancia - (el.margenGuia ?? 0)) <= holgura + Math.max(0.002, el.grosor / 1000)) return true;
    if (esAbierto(el)) return false;
    let dentroDe = false;
    for (let i = 0, j = el.puntos.length - 1; i < el.puntos.length; j = i++) {
      const [xi, yi] = el.puntos[i], [xj, yj] = el.puntos[j];
      if (yi > ly !== yj > ly && lx < ((xj - xi) * (ly - yi)) / (yj - yi) + xi) dentroDe = !dentroDe;
    }
    return dentroDe;
  }
  const a = el.w / 2 + holgura, b = el.h / 2 + holgura;
  const redondo = ['elipse', 'diana', 'cronometro'].includes(el.tipo) || (el.tipo === 'boton' && el.forma === 'circulo');
  return redondo ? (lx / a) ** 2 + (ly / b) ** 2 <= 1 : Math.abs(lx) <= a && Math.abs(ly) <= b;
}

// Contorno de un polígono con esquinas redondeadas: por vértice, dónde empieza y termina la
// curva. redondeo 1 llega a la mitad del lado más corto.
export function esquinasRedondas(puntos, redondeo) {
  const n = puntos.length;
  return puntos.map((p, i) => {
    const a = puntos[(i + n - 1) % n], b = puntos[(i + 1) % n];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const d = (redondeo * Math.min(la, lb)) / 2;
    const hacia = (q, l) => (l ? [p[0] + ((q[0] - p[0]) * d) / l, p[1] + ((q[1] - p[1]) * d) / l] : p);
    return { entra: hacia(a, la), vertice: p, sale: hacia(b, lb) };
  });
}

// El elemento de más arriba bajo un punto. Los ocultos y los bloqueados no se eligen.
export const elementoEn = (elementos, x, y, holgura = 0) => elementos.findLast((e) => !e.oculto && !e.bloqueado && contiene(e, x, y, holgura)) ?? null;

// ---------- Lista ----------

export function ordenar(lista, ids, a) {
  const set = new Set(ids);
  const suyos = lista.filter((e) => set.has(e.id));
  if (!suyos.length) return lista;
  if (a === 'frente') return [...lista.filter((e) => !set.has(e.id)), ...suyos];
  if (a === 'fondo') return [...suyos, ...lista.filter((e) => !set.has(e.id))];
  const copia = [...lista];
  const paso = a === 'subir' ? 1 : -1;
  const indices = copia.map((e, i) => (set.has(e.id) ? i : -1)).filter((i) => i >= 0);
  if (paso > 0) indices.reverse();
  for (const i of indices) {
    const j = i + paso;
    if (j < 0 || j >= copia.length || set.has(copia[j].id)) continue;
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}

// Copias con identificadores nuevos. desvio las corre un poco para que se vean.
export function copiar(elementos, alto, desvio = 0) {
  return elementos.map((e) => {
    const c = structuredClone(e);
    c.id = nuevoId();
    return desvio ? mover(c, desvio, desvio, alto) : c;
  });
}

export function cabe(paso, cuantos) {
  if (elementosDe(paso).length + cuantos > LIMITES.elementos) {
    throw new Error(`Un paso admite hasta ${LIMITES.elementos} elementos. Reparte el dibujo en más pasos o quita detalle.`);
  }
}

export const siguienteNumero = (paso) => elementosDe(paso).reduce((n, e) => (e.tipo === 'diana' ? Math.max(n, Number(e.numero) || 0) : n), 0) + 1;

export function nombreDe(el) {
  if (el.etiqueta) return el.etiqueta;
  if (el.tipo === 'diana') return `Punto ${el.numero ?? ''}`.trim();
  if (el.tipo === 'pieza') return PIEZAS[el.pieza] ?? 'Pieza';
  if (el.tipo === 'icono') return ICONOS[el.icono] ?? 'Señal';
  if (['texto', 'boton', 'zona'].includes(el.tipo) && el.texto) return `${TIPOS[el.tipo].nombre}: ${el.texto}`.slice(0, 60);
  return TIPOS[el.tipo]?.nombre ?? el.tipo;
}

// Recursos que ya no usa ningún paso ni el calco.
export function limpiarRecursos(secuencia) {
  if (!secuencia.recursos) return;
  const usados = new Set([secuencia.calco?.recurso, ...secuencia.pasos.flatMap((p) => elementosDe(p).map((e) => e.recurso))]);
  for (const id of Object.keys(secuencia.recursos)) if (!usados.has(id)) delete secuencia.recursos[id];
  if (!Object.keys(secuencia.recursos).length) delete secuencia.recursos;
}

// valor: referencia «medio:…» (lo normal: sin tope acumulado) o, por compatibilidad, un data: con
// los topes de antes.
export function agregarRecurso(secuencia, dataUrl) {
  const video = esVideo(dataUrl);
  if (!video && !esImagen(dataUrl)) throw new Error('Solo se pueden guardar imágenes PNG, JPG o WebP y videos MP4 o WebM.');
  const ref = esRefMedio(dataUrl);
  if (!ref && dataUrl.length > (video ? LIMITES.video : LIMITES.recurso)) throw new Error(`${video ? 'El video' : 'La imagen'} es demasiado grande.`);
  secuencia.recursos ??= {};
  const igual = Object.entries(secuencia.recursos).find(([, v]) => v === dataUrl);
  if (igual) return igual[0];
  const incrustados = Object.values(secuencia.recursos).filter((v) => !esRefMedio(v)).reduce((n, v) => n + v.length, 0);
  if (!ref && incrustados + dataUrl.length > LIMITES.recursos) throw new Error('El proyecto ya tiene demasiadas imágenes o videos. Quita alguno antes de agregar otro');
  const id = nuevoId('img');
  secuencia.recursos[id] = dataUrl;
  return id;
}

// ---------- Lectura y validación ----------

export const esImagen = (v) => (esRefMedio(v) && tipoDeRef(v).startsWith('image/')) || (typeof v === 'string' && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(v));
export const esVideo = (v) => (esRefMedio(v) && tipoDeRef(v).startsWith('video/')) || (typeof v === 'string' && /^data:video\/(mp4|webm);base64,[a-z0-9+/]+=*$/i.test(v));
const color = (v, def) => (/^#[0-9a-f]{6}$/i.test(v ?? '') ? v : def);
const numero = (v, def, a, b) => (Number.isFinite(v) ? limitar(v, a, b) : def);
const uno = (v, lista, def) => (Object.hasOwn(lista, v ?? '') ? v : def);
const texto = (v, def = '') => (typeof v === 'string' ? v.slice(0, LIMITES.texto) : def);

// Elemento leído de un archivo. La geometría que falta es un error (no se inventa una
// posición); un adorno inválido toma su valor normal.
export function leerElemento(dato, recursos = {}) {
  if (!dato || typeof dato !== 'object' || Array.isArray(dato)) throw new Error('no es un elemento');
  if (!Object.hasOwn(TIPOS, dato.tipo ?? '')) throw new Error(`tipo «${String(dato.tipo).slice(0, 30)}» desconocido`);
  for (const k of ['x', 'y', 'w', 'h']) if (!Number.isFinite(dato[k]) || Math.abs(dato[k]) > 20) throw new Error(`«${k}» no es un número válido`);
  if (dato.w < 0 || dato.h < 0) throw new Error('el tamaño es negativo');
  const base = { ...structuredClone(COMUN), ...structuredClone(PROPIOS[dato.tipo] ?? {}) };
  const el = { ...base, ...structuredClone(dato) };
  if (typeof el.id !== 'string' || !el.id) el.id = nuevoId();
  if (TRAZOS.has(el.tipo)) {
    const minimo = esAbierto(el) ? 2 : 3;
    if (!Array.isArray(el.puntos) || el.puntos.length < minimo) throw new Error(`necesita al menos ${minimo} puntos`);
    if (el.puntos.length > LIMITES.puntos) throw new Error(`tiene más de ${LIMITES.puntos} puntos`);
    if (!el.puntos.every((p) => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(v) && Math.abs(v) <= 20))) throw new Error('tiene un punto inválido');
  } else delete el.puntos;
  el.giro = numero(el.giro, 0, -36000, 36000) % 360;
  el.color = color(el.color, base.color);
  el.relleno = color(el.relleno, base.relleno);
  el.rellenoOp = numero(el.rellenoOp, base.rellenoOp, 0, 1);
  el.grosor = numero(el.grosor, base.grosor, 0, 60);
  el.opacidad = numero(el.opacidad, 1, 0, 1);
  el.etiqueta = texto(el.etiqueta);
  el.anim = { tipo: uno(el.anim?.tipo, ANIMACIONES, 'ninguna'), vel: numero(el.anim?.vel, 1, 0.1, 4), int: numero(el.anim?.int, 0.6, 0, 1) };
  // La receta del Animador se conserva aunque el elemento use otra animación (volver a elegirla no la pierde).
  if (dato.anim?.receta !== undefined) el.anim.receta = leerReceta(dato.anim.receta);
  if (typeof dato.anim?.nombre === 'string') el.anim.nombre = dato.anim.nombre.slice(0, 60);
  // Capas de borde y relleno: opcionales; sin ellas el elemento se lee como siempre.
  for (const k of Object.values(CAPAS_ANIM)) {
    const a = dato[k];
    delete el[k];
    if (!admiteCapas(el) || !a || typeof a !== 'object' || Array.isArray(a)) continue;
    const capa = { tipo: uno(a.tipo, ANIMACIONES, 'ninguna'), vel: numero(a.vel, 1, 0.1, 4), int: numero(a.int, 0.6, 0, 1) };
    if (a.receta !== undefined) capa.receta = leerReceta(a.receta);
    if (typeof a.nombre === 'string') capa.nombre = a.nombre.slice(0, 60);
    if (capa.tipo !== 'ninguna' || capa.receta?.length) el[k] = capa;
  }
  for (const k of ['oculto', 'bloqueado']) if (el[k] !== undefined) el[k] = Boolean(el[k]);
  if ('texto' in base) el.texto = texto(el.texto, base.texto);
  if ('redondeo' in base) el.redondeo = numero(el.redondeo, base.redondeo, 0, 1);
  if (el.tipo === 'deteccion') {
    for (const k of ['desvioX', 'desvioY']) el[k] = numero(el[k], 0, -1, 1);
    el.desvioGrados = numero(el.desvioGrados, 0, -180, 180);
    el.tolMm = numero(el.tolMm, base.tolMm, 1, 500);
    el.tolGrados = numero(el.tolGrados, base.tolGrados, 0, 90);
    el.estableMs = numero(el.estableMs, base.estableMs, 300, 10000);
    el.minArea = numero(el.minArea, base.minArea, 0.02, 1);
    el.tolSobreMm = numero(el.tolSobreMm, base.tolSobreMm, 0, 100);
    el.margenGuia = numero(el.margenGuia, 0, 0, 0.2);
    el.alerta = el.alerta !== false;
    el.alertaFlechas = el.alertaFlechas !== false;
    el.alertaCercaCm = numero(el.alertaCercaCm, base.alertaCercaCm, 0, 20);
    el.alertaTexto = texto(el.alertaTexto, base.alertaTexto).slice(0, 40).trim() || base.alertaTexto;
    el.alertaColor = color(el.alertaColor, base.alertaColor);
    el.alertaMs = numero(el.alertaMs, base.alertaMs, 0, 5000);
    if (el.desdeElipse !== undefined) el.desdeElipse = el.desdeElipse === true;
  }
  if (el.tipo === 'texto') {
    el.tam = numero(el.tam, base.tam, 0.008, 0.3);
    if (!['izquierda', 'centro', 'derecha'].includes(el.alinear)) el.alinear = 'centro';
  }
  if (el.tipo === 'imagen' && el.recurso && !Object.hasOwn(recursos, el.recurso)) throw new Error('le falta su imagen');
  if (el.tipo === 'imagen' && el.recurso && !esImagen(recursos[el.recurso])) throw new Error('su archivo no es una imagen');
  if (el.tipo === 'video' && el.recurso && !esVideo(recursos[el.recurso])) throw new Error('le falta su video');
  if (el.tipo === 'boton') {
    el.accion = uno(el.accion, ACCIONES, 'alternar');
    el.permanencia = numero(el.permanencia, 1000, 0, 10000);
    el.forma = el.forma === 'rect' ? 'rect' : 'circulo';
    el.colorOn = color(el.colorOn, base.colorOn);
    el.colorOff = color(el.colorOff, base.colorOff);
  }
  if (el.tipo === 'pieza') el.pieza = uno(el.pieza, PIEZAS, 'tornillo');
  if (el.tipo === 'icono') el.icono = uno(el.icono, ICONOS, 'advertencia');
  if (el.tipo === 'diana') el.numero = numero(el.numero, 1, 0, 999);
  if (['contador', 'barra', 'semaforo'].includes(el.tipo)) {
    el.valor = numero(el.valor, base.valor, 0, el.tipo === 'barra' ? 100 : el.tipo === 'semaforo' ? 3 : 9999);
    el.fuente = uno(el.fuente, el.tipo === 'semaforo' ? FUENTES_SEMAFORO : FUENTES_VALOR, 'fijo');
  }
  if (el.tipo === 'contador') el.total = numero(el.total, base.total, 1, 9999);
  if (el.tipo === 'cronometro') {
    el.duracion = numero(el.duracion, base.duracion, 1, 36000);
    el.cuenta = el.cuenta === 'ascendente' ? 'ascendente' : 'regresiva';
  }
  return ajustarCaja(el);
}

// Revisa y normaliza el mapeo de un proyecto recién leído. Modifica la copia o explica en
// qué paso y elemento está el problema.
export function leerMapeo(proyecto) {
  const s = proyecto.secuencia;
  if (s.recursos !== undefined) {
    if (!s.recursos || typeof s.recursos !== 'object' || Array.isArray(s.recursos)) throw new Error('Las imágenes del mapeo están dañadas');
    for (const v of Object.values(s.recursos)) {
      if (!esImagen(v) && !esVideo(v)) throw new Error('Un archivo del mapeo no es PNG, JPG, WebP, GIF, BMP, SVG, AVIF, MP4 o WebM');
      // Exportado portátil: los archivos van incrustados y pueden ser grandes (hasta 200 MB por video).
      if (v.length > LIMITES.incrustado) throw new Error('Una imagen o un video del mapeo es demasiado grande');
    }
  }
  const recursos = s.recursos ?? {};
  if (s.calco !== undefined) {
    const c = s.calco;
    if (!c || !esImagen(recursos[c.recurso])) delete s.calco; // sin su foto no hay nada que calcar
    else {
      for (const k of ['x', 'y', 'w', 'h']) if (!Number.isFinite(c[k])) throw new Error('El calco no tiene posición o tamaño');
      c.opacidad = numero(c.opacidad, 0.5, 0.05, 1);
      c.visible = c.visible !== false;
      c.proyectar = c.proyectar === true;
    }
  }
  s.pasos.forEach((paso, i) => {
    if (paso.mapeo === undefined) return;
    const m = paso.mapeo;
    if (!m || typeof m !== 'object' || !Array.isArray(m.elementos ?? [])) throw new Error(`Paso ${i + 1}: el mapeo está dañado`);
    m.elementos ??= [];
    if (m.elementos.length > LIMITES.elementos) throw new Error(`Paso ${i + 1}: tiene más de ${LIMITES.elementos} elementos`);
    const vistos = new Set();
    m.elementos = m.elementos.map((e, j) => {
      let el;
      try {
        el = leerElemento(e, recursos);
      } catch (error) {
        throw new Error(`Paso ${i + 1}, elemento ${j + 1}: ${error.message}`);
      }
      if (vistos.has(el.id)) el.id = nuevoId();
      vistos.add(el.id);
      return el;
    });
    const zonas = m.elementos.filter((e) => e.tipo === 'deteccion').length;
    if (zonas > 1) throw new Error(`Paso ${i + 1}: solo puede tener una zona de detección`);
    if (zonas && !zonaDe(paso)) throw new Error(`Paso ${i + 1}: la zona de detección solo va en un paso visual`);
  });
  return proyecto;
}

// Problemas que impiden proyectar o publicar un paso.
export function problemasDeMapeo(paso, secuencia) {
  if (paso.mapeo === undefined) return [];
  if (!Array.isArray(paso.mapeo?.elementos)) return ['el mapeo está dañado'];
  const problemas = [];
  if (paso.mapeo.elementos.length > LIMITES.elementos) problemas.push(`el mapeo tiene más de ${LIMITES.elementos} elementos`);
  for (const e of paso.mapeo.elementos) {
    if (!Object.hasOwn(TIPOS, e?.tipo ?? '') || ![e.x, e.y, e.w, e.h].every(Number.isFinite)) {
      problemas.push('el mapeo tiene un elemento dañado');
      break;
    }
    if (e.tipo === 'imagen' && !e.oculto && !secuencia.recursos?.[e.recurso]) problemas.push('una imagen del mapeo no tiene archivo');
    if (e.tipo === 'video' && !e.oculto && !secuencia.recursos?.[e.recurso]) problemas.push('un video del mapeo no tiene archivo');
  }
  return problemas;
}

// Pasa el mapeo a una mesa de otro ancho conservando centímetros y la distancia al centro.
export function escalarMapeo(secuencia, k, altoAntes, altoDespues) {
  const punto = (o) => {
    o.x = redondear(0.5 + (o.x - 0.5) * k);
    o.y = redondear(altoDespues / 2 + (o.y - altoAntes / 2) * k);
    o.w = redondear(o.w * k);
    o.h = redondear(o.h * k);
  };
  if (secuencia.calco) punto(secuencia.calco);
  for (const paso of secuencia.pasos) {
    for (const el of elementosDe(paso)) {
      punto(el);
      if (el.puntos) el.puntos = el.puntos.map((p) => p.map((v) => redondear(v * k)));
      if (el.tam) el.tam = redondear(el.tam * k);
      if (el.tipo === 'deteccion') {
        el.desvioX = redondear(el.desvioX * k);
        el.desvioY = redondear(el.desvioY * k);
        if (el.margenGuia) el.margenGuia = redondear(el.margenGuia * k);
      }
      el.grosor = redondear(el.grosor * k);
    }
  }
}
