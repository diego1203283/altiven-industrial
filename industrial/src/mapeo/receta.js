// Recetas del Animador (animación «Personalizada»), traídas de Aura Map.
// Una receta es una lista de hasta MAX_BLOQUES bloques; cada bloque modula UNA propiedad con
// UNA onda. Es pura en t: el editor, la mesa y la vista en vivo ven lo mismo en el mismo instante.
// Las recetas son datos, nunca código: lo que no está en las listas se descarta al leer.
//
// bloque: { prop, onda, vel, int, fase, desde?, dura?, veces?, hacia? }

export const MAX_BLOQUES = 12;
export const MAX_DESDE = 60;
export const MAX_DURA = 600;
export const MAX_VECES = 99;

export const PROPS = {
  escala: 'Tamaño', opacidad: 'Opacidad', giro: 'Giro', despl_x: 'Movimiento X', despl_y: 'Movimiento Y', color: 'Color',
  trazo: 'Trazo (rayitas)', revelar: 'Revelar', anillo: 'Anillo de carga', aura: 'Aura (brillo)', estirar: 'Estirar',
  relleno: 'Relleno', destellos: 'Destellos', luz_giratoria: 'Luz giratoria', ondas: 'Ondas', escaner: 'Escáner',
  luz_fondo: 'Luz de fondo', flujo: 'Flujo', cometa: 'Cometa', contorno: 'Contorno (yoyo)', tam_texto: 'Tamaño de letra',
  aura_llama: 'Aura de llama',
};
export const ONDAS = {
  seno: 'Suave', triangulo: 'Va y viene', pulso: 'Golpes', una_vez: 'Una vez', aleatorio: 'Nervioso', continua: 'Continua',
};
export const TONOS = { rojo: 0, naranja: 25, ambar: 40, amarillo: 55, lima: 80, verde: 120, esmeralda: 150, cian: 180, azul: 215, morado: 265, magenta: 300, rosa: 330 };
// Segundos por vuelta a velocidad 1 (para «repite N veces»).
const PERIODO = { seno: 1 / 0.9, triangulo: 1 / 0.9, pulso: 1 / 0.9, aleatorio: 1 / 2.4 };

const num = (v, def, a, b) => { const n = Number(v); return Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : def; };

export const bloqueNuevo = (prop = 'escala', onda = 'seno') => ({ prop, onda, vel: 1, int: 0.6, fase: 0 });

// Normaliza un bloque leído de un archivo; null si no sirve.
export function leerBloque(b) {
  if (!b || typeof b !== 'object' || !(b.prop in PROPS) || !(b.onda in ONDAS)) return null;
  const n = { prop: b.prop, onda: b.onda, vel: num(b.vel, 1, 0.05, 8), int: num(b.int, 0.6, 0, 1), fase: num(b.fase, 0, 0, 1) };
  const desde = num(b.desde, 0, 0, MAX_DESDE), dura = num(b.dura, 0, 0, MAX_DURA), veces = Math.round(num(b.veces, 0, 0, MAX_VECES));
  if (desde) n.desde = desde;
  if (dura) n.dura = dura;
  if (veces) n.veces = veces;
  if (b.prop === 'color' && b.hacia !== undefined && b.hacia !== null && b.hacia !== '') {
    const h = tonoPedido(b.hacia);
    if (h !== null) n.hacia = typeof b.hacia === 'string' && b.hacia.toLowerCase() in TONOS ? b.hacia.toLowerCase() : h;
  }
  return n;
}
export const leerReceta = (r) => (Array.isArray(r) ? r.map(leerBloque).filter(Boolean).slice(0, MAX_BLOQUES) : []);

function tonoPedido(h) {
  if (typeof h === 'string' && h.trim().toLowerCase() in TONOS) return TONOS[h.trim().toLowerCase()];
  const n = Number(h);
  return Number.isFinite(n) ? ((n % 360) + 360) % 360 : null;
}

function azar(n) {
  let h = Math.imul(2166136261 ^ n, 16777619);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return (h ^ (h >>> 15)) >>> 0;
}

// Valor de la onda: seno/triangulo/aleatorio → [-1, 1] · pulso/una_vez → [0, 1] · continua crece.
export function onda(tipo, t, vel, fase) {
  const w = t * vel + fase;
  if (tipo === 'seno') return Math.sin(2 * Math.PI * 0.9 * w);
  if (tipo === 'triangulo') { const ph = (((0.9 * w) % 1) + 1) % 1; return ph < 0.5 ? ph * 4 - 1 : 3 - ph * 4; }
  if (tipo === 'pulso') return (((0.9 * w) % 1) + 1) % 1 < 0.15 ? 1 : 0;
  if (tipo === 'una_vez') { const x = Math.max(0, Math.min(1, w * 0.8)); return 1 - (1 - x) ** 3; }
  if (tipo === 'aleatorio') return (azar(Math.floor(w * 2.4)) % 2001) / 1000 - 1;
  if (tipo === 'continua') return w;
  return 0;
}

// Aplica la receta sobre fx (ver efecto en dibujar.js). Escala y opacidad multiplican; giro,
// movimiento y color suman. Los adornos (anillos, destellos…) van a fx.extras.
// mesa: ancho de la mesa en las mismas unidades que dx/dy (1 = todo el ancho).
export function componer(receta, t, fx, base = {}) {
  const bloques = leerReceta(receta);
  let dx = 0, dy = 0;
  fx.extras ??= [];
  for (const b of bloques) {
    const { prop, vel, int } = b;
    const tipo = b.onda;
    let tb = t;
    if (b.desde || b.dura || b.veces) {
      tb = t - (b.desde || 0);
      if (tb < 0) continue;
      if (b.veces && PERIODO[tipo] && tb >= (b.veces * PERIODO[tipo]) / vel) continue;
      if (b.dura) tb = Math.min(tb, b.dura);
    }
    const v = onda(tipo, tb, vel, b.fase);
    const cont = tipo === 'continua';
    const vs = cont ? Math.sin(v) : v; // oscilación −1..1 (o 0..1)
    const v01 = tipo === 'pulso' || tipo === 'una_vez' ? v : (1 + vs) / 2;
    // Fase para los adornos: avanza sola con «continua» y va y viene con las otras.
    const faseAdorno = cont ? v : v01 / 0.6;
    if (prop === 'escala') fx.escala *= 1 + 0.35 * int * vs;
    else if (prop === 'opacidad') fx.alfa *= tipo === 'pulso' || tipo === 'una_vez' ? 1 - 0.9 * int * (1 - v) : 1 - 0.45 * int * (1 + vs) / 2 * 1.9;
    else if (prop === 'giro') fx.giro += cont ? v * 120 * int : 25 * int * v;
    else if (prop === 'despl_x') dx += 0.03 * int * vs;
    else if (prop === 'despl_y') dy += 0.03 * int * vs;
    else if (prop === 'color') {
      const destino = b.hacia !== undefined ? tonoPedido(b.hacia) : null;
      if (destino !== null) {
        const m = Math.max(0, Math.min(1, v01)) * int;
        let d = (((destino - (base.tono ?? 0) - fx.tono) % 360) + 360) % 360;
        if (d > 180) d -= 360;
        fx.tono = (((fx.tono + d * m) % 360) + 360) % 360;
      } else fx.tono = ((((fx.tono + (cont ? v * 80 * int : 180 * int * v)) % 360) + 360) % 360);
    } else if (prop === 'revelar') fx.revelar = Math.max(0, Math.min(1, v01));
    else if (prop === 'estirar') fx.escalaX *= 1 + 0.35 * int * vs;
    else if (prop === 'relleno') fx.relleno = Math.max(0, Math.min(1, (fx.relleno ?? 1) * (1 - int * v01)));
    else if (prop === 'tam_texto') fx.letra = (fx.letra ?? 1) * (1 + 0.5 * int * vs);
    else {
      const adorno = { trazo: 'trazo', anillo: 'carga', destellos: 'destellos', luz_giratoria: 'halo', ondas: 'onda', escaner: 'scanner', luz_fondo: 'degradado', flujo: 'flujo', cometa: 'cometa', contorno: 'yoyo', aura: 'aura', aura_llama: 'llama' }[prop];
      fx.extras.push({ tipo: adorno, int, fase: faseAdorno, v: vs, v01 });
    }
  }
  fx.escala = Math.max(0.02, Math.min(4, fx.escala));
  fx.escalaX = Math.max(0.02, Math.min(4, fx.escalaX));
  fx.alfa = Math.max(0, Math.min(1, fx.alfa));
  if (fx.letra !== undefined) fx.letra = Math.max(0.05, Math.min(4, fx.letra));
  fx.dx = Math.max(-0.2, Math.min(0.2, fx.dx + dx));
  fx.dy = Math.max(-0.2, Math.min(0.2, fx.dy + dy));
  return fx;
}

// Recetas para empezar (como «Empezar desde…» de Aura Map).
export const PLANTILLAS = {
  latido: { nombre: 'Latido', receta: [{ prop: 'escala', onda: 'pulso', vel: 1, int: 0.6, fase: 0 }, { prop: 'escala', onda: 'pulso', vel: 1, int: 0.4, fase: 0.22 }] },
  alerta_ambar_rojo: { nombre: 'Ámbar → rojo que late', receta: [{ prop: 'color', onda: 'seno', vel: 0.8, int: 1, fase: 0, hacia: 'rojo' }, { prop: 'escala', onda: 'seno', vel: 1.6, int: 0.3, fase: 0 }] },
  entra_y_gira: { nombre: 'Entra y luego gira', receta: [{ prop: 'opacidad', onda: 'una_vez', vel: 1, int: 1, fase: 0, dura: 1.5 }, { prop: 'giro', onda: 'continua', vel: 1, int: 0.6, fase: 0, desde: 1.5 }] },
  tres_avisos: { nombre: 'Parpadea 3 veces', receta: [{ prop: 'opacidad', onda: 'pulso', vel: 1.5, int: 1, fase: 0, veces: 3 }] },
  radar: { nombre: 'Radar', receta: [{ prop: 'luz_giratoria', onda: 'continua', vel: 1, int: 0.8, fase: 0 }, { prop: 'ondas', onda: 'continua', vel: 1, int: 0.7, fase: 0 }] },
  carga: { nombre: 'Cargando', receta: [{ prop: 'anillo', onda: 'continua', vel: 1, int: 0.8, fase: 0 }, { prop: 'opacidad', onda: 'seno', vel: 0.6, int: 0.3, fase: 0 }] },
  flujo_aura: { nombre: 'Flujo con aura', receta: [{ prop: 'flujo', onda: 'continua', vel: 1, int: 0.8, fase: 0 }, { prop: 'aura', onda: 'seno', vel: 0.8, int: 0.6, fase: 0 }] },
  flota: { nombre: 'Flotar', receta: [{ prop: 'despl_x', onda: 'seno', vel: 0.35, int: 0.3, fase: 0 }, { prop: 'despl_y', onda: 'seno', vel: 0.5, int: 0.25, fase: 0.3 }, { prop: 'giro', onda: 'seno', vel: 0.4, int: 0.1, fase: 0 }] },
};

// Texto corto del reloj de un bloque («3 s→ 2 s ×3»), como el botón ⏱ de Aura Map.
export const rotuloReloj = (b) => [b.desde ? `${b.desde} s→` : '', b.dura ? `${b.dura} s` : '', b.veces ? `×${b.veces}` : '', b.hacia !== undefined ? `→${b.hacia}` : ''].filter(Boolean).join(' ') || 'siempre';
