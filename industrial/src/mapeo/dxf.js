// Lee un DXF ASCII y lo convierte en elementos editables. Sin red ni bibliotecas, sin DOM.
//
// LINE, LWPOLYLINE, POLYLINE (con arcos «bulge»), ARC, ELLIPSE y SPLINE → línea o polígono
// CIRCLE → círculo · TEXT, MTEXT, ATTRIB → texto · HATCH → contorno · SOLID, TRACE, 3DFACE → polígono
// INSERT → se abre el bloque (traslado, escala, giro, arreglos y bloques anidados)
// El resto (cotas, 3D, imágenes…) se cuenta y se informa.
//
// El eje Y del DXF crece hacia arriba y el de la mesa hacia abajo: se invierte al convertir.

import { crearElemento, crearTrazo, cajaDePuntos, LIMITES } from './elementos.js';

const MAX_BYTES = 12_000_000;
const MAX_FORMAS = 20_000;
const MAX_HONDO = 8;
const TAU = Math.PI * 2;

// $INSUNITS → milímetros por unidad.
export const UNIDADES = { 1: ['pulgadas', 25.4], 2: ['pies', 304.8], 4: ['milímetros', 1], 5: ['centímetros', 10], 6: ['metros', 1000], 8: ['micropulgadas', 0.0000254], 9: ['milésimas de pulgada', 0.0254], 13: ['micras', 0.001], 14: ['decímetros', 100] };
const ACI = { 1: '#ff5448', 2: '#ffe14d', 3: '#48e280', 4: '#40d6ff', 5: '#3d7bff', 6: '#ff5fb4', 7: '#ecf1f5', 8: '#8a94a3', 9: '#c3cad3', 30: '#ff7a2e', 40: '#ffb547' };

// ---------- Lectura ----------

function pares(texto) {
  if (texto.startsWith('AutoCAD Binary DXF')) throw new Error('Es un DXF binario. Guárdalo en tu CAD como DXF ASCII y vuelve a importarlo.');
  if (texto.startsWith('AC10')) throw new Error('Es un archivo DWG, no DXF. Expórtalo como DXF ASCII.');
  const filas = texto.split(/\r\n|\n|\r/);
  const salida = [];
  for (let i = 0; i + 1 < filas.length; i += 2) {
    const codigo = filas[i].trim();
    if (codigo === '' && i + 2 >= filas.length) break;
    if (!/^-?\d+$/.test(codigo)) throw new Error(`El archivo está dañado cerca de la línea ${i + 1}: se esperaba un código y dice «${codigo.slice(0, 20)}».`);
    salida.push([Number(codigo), filas[i + 1]]);
  }
  if (!salida.some(([c, v]) => c === 0 && v.trim() === 'SECTION')) throw new Error('No parece un DXF: no tiene secciones.');
  return salida;
}

const num = (v) => {
  const n = Number(String(v).trim());
  if (!Number.isFinite(n)) throw new Error(`Hay una coordenada que no es un número («${String(v).trim().slice(0, 20)}»).`);
  return n;
};
const valor = (e, c, def) => {
  const p = e.pares.find(([k]) => k === c);
  return p ? (c < 10 || (c >= 100 && c < 110) ? p[1].trim() : num(p[1])) : def;
};
const todos = (e, c) => e.pares.filter(([k]) => k === c).map(([, v]) => num(v));

export function leerDxf(texto) {
  if (texto.length > MAX_BYTES) throw new Error('El DXF pesa más de 12 MB. Exporta solo lo que vas a proyectar.');
  const lista = pares(texto.replace(/^﻿/, ''));
  const doc = { unidad: 0, capas: new Map(), bloques: new Map(), entidades: [] };
  let seccion = '';
  let bloque = null;
  let entidad = null;
  let variable = '';
  let esperaNombre = false;
  const destino = () => (bloque ? bloque.entidades : doc.entidades);
  for (const [c, crudo] of lista) {
    const v = crudo.trim();
    if (c === 0) {
      entidad = null;
      variable = '';
      esperaNombre = v === 'SECTION';
      if (esperaNombre) continue;
      if (v === 'ENDSEC') seccion = '';
      else if (seccion === 'BLOCKS' && v === 'BLOCK') {
        bloque = { base: [0, 0], entidades: [], nombre: '' };
        entidad = { tipo: 'BLOCK', pares: [] };
      } else if (seccion === 'BLOCKS' && v === 'ENDBLK') {
        if (bloque) doc.bloques.set(bloque.nombre, bloque);
        bloque = null;
      } else if (seccion === 'ENTITIES' || (seccion === 'BLOCKS' && bloque)) {
        entidad = { tipo: v, pares: [] };
        // Los vértices y atributos van dentro de la entidad anterior, hasta SEQEND.
        const previa = destino().at(-1);
        if (v === 'VERTEX' && previa?.tipo === 'POLYLINE') (previa.vertices ??= []).push(entidad);
        else if (v !== 'SEQEND') destino().push(entidad);
      } else if (seccion === 'TABLES' && v === 'LAYER') entidad = { tipo: 'LAYER', pares: [] };
      continue;
    }
    if (esperaNombre && c === 2) {
      seccion = v;
      esperaNombre = false;
      continue;
    }
    if (seccion === 'HEADER') {
      if (c === 9) variable = v;
      else if (variable === '$INSUNITS' && c === 70) doc.unidad = Number(v) || 0;
      continue;
    }
    if (!entidad) continue;
    entidad.pares.push([c, crudo]);
    if (entidad.tipo === 'BLOCK') {
      if (c === 2) bloque.nombre = v;
      if (c === 10) bloque.base[0] = num(v);
      if (c === 20) bloque.base[1] = num(v);
    } else if (entidad.tipo === 'LAYER') {
      if (c === 2) entidad.nombre = v;
      if (c === 62 && entidad.nombre) doc.capas.set(entidad.nombre, Math.abs(Number(v)) || 7);
    }
  }
  if (!doc.entidades.length) throw new Error('El DXF no tiene entidades en el espacio de modelo.');
  return doc;
}

// ---------- Curvas ----------

// Muchos puntos en lo muy curvo y pocos en lo suave: un círculo completo usa 72.
function arco(cx, cy, a, b, giro, t0, t1) {
  const n = Math.max(2, Math.ceil(Math.abs(t1 - t0) / (TAU / 72)));
  const c = Math.cos(giro), s = Math.sin(giro);
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = t0 + ((t1 - t0) * i) / n;
    const x = a * Math.cos(t), y = b * Math.sin(t);
    return [cx + x * c - y * s, cy + x * s + y * c];
  });
}

function conBulge(vertices, cerrada) {
  const salida = [];
  const n = vertices.length;
  for (let i = 0; i < n; i++) {
    const { p, bulge } = vertices[i];
    salida.push(p);
    const q = vertices[(i + 1) % n]?.p;
    if (!bulge || (i === n - 1 && !cerrada)) continue;
    const dx = q[0] - p[0], dy = q[1] - p[1];
    const cuerda = Math.hypot(dx, dy);
    if (cuerda < 1e-12) continue;
    const angulo = 4 * Math.atan(bulge);
    const radio = cuerda / 2 / Math.sin(angulo / 2);
    const d = radio * Math.cos(angulo / 2);
    const cx = (p[0] + q[0]) / 2 - (dy / cuerda) * d, cy = (p[1] + q[1]) / 2 + (dx / cuerda) * d;
    const t0 = Math.atan2(p[1] - cy, p[0] - cx);
    salida.push(...arco(cx, cy, Math.abs(radio), Math.abs(radio), 0, t0, t0 + angulo).slice(1, -1));
  }
  return salida;
}

// B-spline (racional si trae pesos) por el algoritmo de De Boor.
function spline(grado, nudos, control, pesos) {
  const n = control.length - 1;
  if (n < grado || grado < 1 || nudos.length < n + grado + 2) return control;
  const h = control.map(([x, y], i) => [x * (pesos[i] ?? 1), y * (pesos[i] ?? 1), pesos[i] ?? 1]);
  const desde = nudos[grado], hasta = nudos[n + 1];
  const pasos = Math.min(360, Math.max(24, control.length * 8));
  const salida = [];
  for (let i = 0; i <= pasos; i++) {
    const t = desde + ((hasta - desde) * i) / pasos;
    let k = grado;
    while (k < n && t >= nudos[k + 1]) k++;
    const d = Array.from({ length: grado + 1 }, (_, j) => [...h[j + k - grado]]);
    for (let r = 1; r <= grado; r++) {
      for (let j = grado; j >= r; j--) {
        const a0 = nudos[j + k - grado], a1 = nudos[j + 1 + k - r];
        const a = a1 === a0 ? 0 : (t - a0) / (a1 - a0);
        for (let m = 0; m < 3; m++) d[j][m] = (1 - a) * d[j - 1][m] + a * d[j][m];
      }
    }
    const [x, y, w] = d[grado];
    salida.push([x / (w || 1), y / (w || 1)]);
  }
  return salida;
}

// Quita puntos que no cambian el dibujo (Douglas-Peucker, sin recursión).
export function simplificar(puntos, tol) {
  if (puntos.length < 3) return puntos;
  const queda = new Uint8Array(puntos.length);
  queda[0] = queda[puntos.length - 1] = 1;
  const pila = [[0, puntos.length - 1]];
  while (pila.length) {
    const [a, b] = pila.pop();
    const [ax, ay] = puntos[a], [bx, by] = puntos[b];
    const l = Math.hypot(bx - ax, by - ay);
    let peor = 0, en = -1;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = puntos[i];
      const d = l < 1e-12 ? Math.hypot(x - ax, y - ay) : Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / l;
      if (d > peor) [peor, en] = [d, i];
    }
    if (en >= 0 && peor > tol) {
      queda[en] = 1;
      pila.push([a, en], [en, b]);
    }
  }
  return puntos.filter((_, i) => queda[i]);
}

// ---------- Entidades → formas ----------

const IDENTIDAD = [1, 0, 0, 1, 0, 0]; // [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f
const por = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const aplicar = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

const textoLimpio = (t) => t
  .replace(/\\U\+([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/\\P/g, '\n').replace(/\\~/g, ' ')
  .replace(/\\[ACcFfHQTWpKkLlOo][^;\\{}]*;/g, '').replace(/\\[KkLlOo]/g, '')
  .replace(/\\S([^;]*);/g, (_, f) => f.replace(/[#^]/, '/'))
  .replace(/[{}]/g, '').replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[uUoO]/g, '')
  .replace(/\\\\/g, '\\').trim();

// Contornos de un HATCH: [puntos].
function contornos(e) {
  const p = e.pares;
  const salida = [];
  let i = p.findIndex(([c]) => c === 91);
  if (i < 0) return salida;
  const rutas = num(p[i][1]);
  i++;
  const toma = (c) => {
    while (i < p.length && p[i][0] !== c) i++;
    return i < p.length ? num(p[i++][1]) : 0;
  };
  for (let r = 0; r < rutas && i < p.length; r++) {
    const bandera = toma(92);
    const pts = [];
    if (bandera & 2) {
      const conArcos = toma(72);
      toma(73);
      const n = toma(93);
      const v = [];
      for (let k = 0; k < n && i < p.length; k++) {
        const q = { p: [toma(10), toma(20)], bulge: 0 };
        if (conArcos && p[i]?.[0] === 42) q.bulge = num(p[i++][1]);
        v.push(q);
      }
      pts.push(...conBulge(v, true));
    } else {
      const n = toma(93);
      for (let k = 0; k < n && i < p.length; k++) {
        const tipo = toma(72);
        if (tipo === 1) pts.push([toma(10), toma(20)], [toma(11), toma(21)]);
        else if (tipo === 2) {
          const [x, y, radio, a, b, anti] = [toma(10), toma(20), toma(40), toma(50), toma(51), toma(73)];
          const s = anti ? 1 : -1;
          pts.push(...arco(x, y, radio, radio, 0, (s * a * Math.PI) / 180, (s * b * Math.PI) / 180));
        } else if (tipo === 3) {
          const [x, y, ex, ey, rel, a, b, anti] = [toma(10), toma(20), toma(11), toma(21), toma(40), toma(50), toma(51), toma(73)];
          const s = anti ? 1 : -1, m = Math.hypot(ex, ey);
          pts.push(...arco(x, y, m, m * rel, Math.atan2(ey, ex), (s * a * Math.PI) / 180, (s * b * Math.PI) / 180));
        } else break; // borde spline: poco común
      }
    }
    if (pts.length >= 3) salida.push(pts);
  }
  return salida;
}

// Formas en unidades del dibujo: { clase: 'trazo'|'circulo'|'texto', capa, color, ... }.
export function formasDe(doc) {
  const formas = [];
  const omitidas = new Map();
  const omitir = (t) => omitidas.set(t, (omitidas.get(t) ?? 0) + 1);
  const agregar = (f) => {
    if (formas.length >= MAX_FORMAS) throw new Error(`El DXF tiene más de ${MAX_FORMAS} trazos. Exporta solo las capas que vas a proyectar.`);
    formas.push(f);
  };

  const recorrer = (lista, matriz, capaPadre, hondo) => {
    for (const e of lista) {
      if (valor(e, 67, 0) === 1) continue; // espacio de papel: la lámina, no la pieza
      const suya = valor(e, 8, '0');
      const capa = suya === '0' && capaPadre ? capaPadre : suya;
      const aci = e.pares.find(([c]) => c === 62);
      const color = ACI[aci && Number(aci[1]) !== 256 && Number(aci[1]) !== 0 ? Number(aci[1]) : doc.capas.get(capa)] ?? ACI[7];
      // Extrusión hacia abajo: las coordenadas vienen en espejo.
      const m = valor(e, 230, 1) < 0 && e.tipo !== 'LINE' && e.tipo !== 'SPLINE' && e.tipo !== 'ELLIPSE' ? por(matriz, [-1, 0, 0, 1, 0, 0]) : matriz;
      const comun = { capa, color };
      const trazo = (pts, cerrado) => {
        const puntos = pts.map((p) => aplicar(m, p));
        if (puntos.length >= 2) agregar({ clase: 'trazo', ...comun, puntos, cerrado });
      };
      switch (e.tipo) {
        case 'LINE':
          trazo([[valor(e, 10, 0), valor(e, 20, 0)], [valor(e, 11, 0), valor(e, 21, 0)]], false);
          break;
        case 'CIRCLE': {
          const c = [valor(e, 10, 0), valor(e, 20, 0)], r = valor(e, 40, 0);
          if (!(r > 0)) break;
          const ex = Math.hypot(m[0], m[1]), ey = Math.hypot(m[2], m[3]);
          const recta = Math.abs(m[0] * m[2] + m[1] * m[3]) < 1e-9 * ex * ey;
          if (recta && Math.abs(ex - ey) < 1e-6 * ex) agregar({ clase: 'circulo', ...comun, centro: aplicar(m, c), radio: r * ex });
          else trazo(arco(...c, r, r, 0, 0, TAU).slice(0, -1), true);
          break;
        }
        case 'ARC': {
          const a = (valor(e, 50, 0) * Math.PI) / 180;
          let b = (valor(e, 51, 360) * Math.PI) / 180;
          while (b <= a) b += TAU;
          const r = valor(e, 40, 0);
          if (r > 0) trazo(arco(valor(e, 10, 0), valor(e, 20, 0), r, r, 0, a, b), false);
          break;
        }
        case 'ELLIPSE': {
          const [ex, ey] = [valor(e, 11, 1), valor(e, 21, 0)];
          const mayor = Math.hypot(ex, ey);
          const a = valor(e, 41, 0);
          let b = valor(e, 42, TAU);
          while (b <= a + 1e-9) b += TAU;
          const completa = b - a > TAU - 1e-4;
          const pts = arco(valor(e, 10, 0), valor(e, 20, 0), mayor, mayor * valor(e, 40, 1) * (valor(e, 230, 1) < 0 ? -1 : 1), Math.atan2(ey, ex), a, b);
          trazo(completa ? pts.slice(0, -1) : pts, completa);
          break;
        }
        case 'LWPOLYLINE': {
          const v = [];
          for (const [c, crudo] of e.pares) {
            if (c === 10) v.push({ p: [num(crudo), 0], bulge: 0 });
            else if (c === 20 && v.length) v.at(-1).p[1] = num(crudo);
            else if (c === 42 && v.length) v.at(-1).bulge = num(crudo);
          }
          const cerrada = Boolean(valor(e, 70, 0) & 1);
          trazo(conBulge(v, cerrada), cerrada);
          break;
        }
        case 'POLYLINE': {
          const bandera = valor(e, 70, 0);
          if (bandera & (16 | 64)) {
            omitir('malla 3D');
            break;
          }
          const v = (e.vertices ?? []).filter((x) => !(valor(x, 70, 0) & 16)).map((x) => ({ p: [valor(x, 10, 0), valor(x, 20, 0)], bulge: valor(x, 42, 0) }));
          trazo(conBulge(v, Boolean(bandera & 1)), Boolean(bandera & 1));
          break;
        }
        case 'SPLINE': {
          const xs = todos(e, 10), ys = todos(e, 20);
          const cerrada = Boolean(valor(e, 70, 0) & 1);
          if (xs.length) trazo(spline(valor(e, 71, 3), todos(e, 40), xs.map((x, i) => [x, ys[i] ?? 0]), todos(e, 41)), cerrada);
          else {
            const fy = todos(e, 21);
            trazo(todos(e, 11).map((x, i) => [x, fy[i] ?? 0]), cerrada);
          }
          break;
        }
        case 'SOLID': case 'TRACE': case '3DFACE': {
          const q = [0, 1, 2, 3].map((i) => [valor(e, 10 + i, null), valor(e, 20 + i, null)]).filter(([x, y]) => x !== null && y !== null);
          const pts = e.tipo === '3DFACE' || q.length < 4 ? q : [q[0], q[1], q[3], q[2]];
          const unicos = pts.filter((p, i) => !pts.slice(0, i).some((o) => Math.hypot(o[0] - p[0], o[1] - p[1]) < 1e-9));
          if (unicos.length >= 3) trazo(unicos, true);
          break;
        }
        case 'HATCH': {
          const lista2 = contornos(e);
          if (!lista2.length) omitir('HATCH');
          for (const pts of lista2) trazo(pts, true);
          break;
        }
        case 'TEXT': case 'MTEXT': case 'ATTRIB': {
          const multi = e.tipo === 'MTEXT';
          const contenido = textoLimpio(e.pares.filter(([c]) => c === 1 || (multi && c === 3)).map(([, v]) => v).join(''));
          if (!contenido) break;
          const ajuste = multi ? valor(e, 71, 1) : 0;
          const h = valor(e, 72, 0), v = valor(e, 73, 0);
          const alineado = !multi && (h || v) && e.pares.some(([c]) => c === 11);
          const en = alineado ? [valor(e, 11, 0), valor(e, 21, 0)] : [valor(e, 10, 0), valor(e, 20, 0)];
          const giro = multi && e.pares.some(([c]) => c === 11) ? Math.atan2(valor(e, 21, 0), valor(e, 11, 1)) : (valor(e, 50, 0) * Math.PI) / 180;
          const ux = [m[0] * Math.cos(giro) + m[2] * Math.sin(giro), m[1] * Math.cos(giro) + m[3] * Math.sin(giro)];
          agregar({
            clase: 'texto', ...comun, en: aplicar(m, en), texto: contenido.slice(0, LIMITES.texto), alto: valor(e, 40, 2.5) * Math.hypot(m[2], m[3]), giro: Math.atan2(ux[1], ux[0]),
            // Dónde queda el punto de inserción dentro del texto: 0 izquierda/abajo, 1 derecha/arriba.
            ax: multi ? ((ajuste - 1) % 3) / 2 : alineado && h !== 3 && h !== 5 ? (h === 1 || h === 4 ? 0.5 : h === 2 ? 1 : 0) : 0,
            ay: multi ? 1 - Math.floor((ajuste - 1) / 3) / 2 : v === 2 || h === 4 ? 0.5 : v === 3 ? 1 : 0,
          });
          break;
        }
        case 'INSERT': {
          const b = doc.bloques.get(valor(e, 2, ''));
          if (!b || hondo >= MAX_HONDO) {
            omitir(b ? 'bloque demasiado anidado' : 'bloque sin definición');
            break;
          }
          const a = (valor(e, 50, 0) * Math.PI) / 180, sx = valor(e, 41, 1), sy = valor(e, 42, 1);
          const [cols, filas] = [Math.max(1, valor(e, 70, 1)), Math.max(1, valor(e, 71, 1))];
          if (cols * filas > 2500) throw new Error('Un bloque del DXF se repite demasiadas veces.');
          for (let i = 0; i < cols; i++) {
            for (let j = 0; j < filas; j++) {
              const giro = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), valor(e, 10, 0), valor(e, 20, 0)];
              const local = por(por(giro, [1, 0, 0, 1, i * valor(e, 44, 0), j * valor(e, 45, 0)]), [sx, 0, 0, sy, -b.base[0] * sx, -b.base[1] * sy]);
              recorrer(b.entidades, por(m, local), capa, hondo + 1);
            }
          }
          break;
        }
        case 'ATTDEF': case 'VIEWPORT': case 'POINT':
          if (e.tipo === 'POINT') omitir('POINT');
          break;
        default:
          omitir(e.tipo);
      }
    }
  };
  recorrer(doc.entidades, IDENTIDAD, null, 0);
  return { formas, omitidas };
}

const puntosDe = (f) => (f.clase === 'trazo' ? f.puntos
  : f.clase === 'circulo' ? [[f.centro[0] - f.radio, f.centro[1] - f.radio], [f.centro[0] + f.radio, f.centro[1] + f.radio]]
    : [f.en, [f.en[0] + Math.cos(f.giro) * f.alto * 0.6 * f.texto.length * (1 - f.ax), f.en[1] + Math.sin(f.giro) * f.alto * 0.6 * f.texto.length * (1 - f.ax) + f.alto]]);

// Capas con cuántas formas tiene cada una.
export function capasDe(formas) {
  const capas = new Map();
  for (const f of formas) {
    const c = capas.get(f.capa) ?? { nombre: f.capa, color: f.color, total: 0 };
    c.total++;
    capas.set(f.capa, c);
  }
  return [...capas.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
}

// Junta líneas y arcos sueltos de la misma capa que se tocan por los extremos. Donde se
// encuentran tres o más no se elige un camino: ahí se cortan.
export function unirTrazos(formas, tol) {
  const sueltos = formas.filter((f) => f.clase === 'trazo' && !f.cerrado);
  const clave = (f, [x, y]) => `${f.capa}|${f.color}|${Math.round(x / tol)}|${Math.round(y / tol)}`;
  const nodos = new Map();
  for (const f of sueltos) {
    for (const p of [f.puntos[0], f.puntos.at(-1)]) {
      const k = clave(f, p);
      if (!nodos.has(k)) nodos.set(k, []);
      nodos.get(k).push(f);
    }
  }
  const usados = new Set();
  const crecer = (pts, f) => {
    for (;;) {
      const k = clave(f, pts.at(-1));
      const vecinos = nodos.get(k) ?? [];
      const otro = vecinos.length === 2 ? vecinos.find((v) => !usados.has(v)) : null;
      if (!otro) return;
      usados.add(otro);
      pts.push(...(clave(otro, otro.puntos[0]) === k ? otro.puntos : [...otro.puntos].reverse()).slice(1));
    }
  };
  const salida = [];
  for (const f of formas) {
    if (f.clase !== 'trazo' || f.cerrado) salida.push(f);
    else if (!usados.has(f)) {
      usados.add(f);
      const pts = [...f.puntos];
      crecer(pts, f);
      pts.reverse();
      crecer(pts, f);
      const cerrado = pts.length > 3 && clave(f, pts[0]) === clave(f, pts.at(-1));
      salida.push({ ...f, puntos: cerrado ? pts.slice(0, -1) : pts, cerrado });
    }
  }
  return salida;
}

// Plan de importación. estacion: { anchoCm, alto }. modo: 'mm' (tamaño real) o 'ajustar'.
// mmPorUnidad: cuánto mide una unidad del dibujo. Devuelve { elementos, mm: [w, h], factor, aviso }.
export function convertirDxf(formas, { estacion, capas = null, modo = 'mm', mmPorUnidad = 1, color = null, margen = 0.04, unir = false }) {
  let usadas = formas.filter((f) => !capas || capas.includes(f.capa));
  if (!usadas.length) throw new Error('Elige al menos una capa con dibujo.');
  if (!(mmPorUnidad > 0)) throw new Error('La unidad del dibujo no es válida.');
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of usadas) {
    const c = cajaDePuntos(puntosDe(f));
    x0 = Math.min(x0, c.x0); x1 = Math.max(x1, c.x1); y0 = Math.min(y0, c.y0); y1 = Math.max(y1, c.y1);
  }
  const w = x1 - x0, h = y1 - y0;
  if (![w, h].every(Number.isFinite) || Math.max(w, h) <= 0) throw new Error('El dibujo no tiene tamaño.');
  if (unir) usadas = unirTrazos(usadas, Math.max(w, h) * 1e-6);
  const real = mmPorUnidad / (estacion.anchoCm * 10); // unidades de mesa por unidad del dibujo
  const encaja = Math.min((1 - margen * 2) / Math.max(w, 1e-12), (estacion.alto - margen * 2) / Math.max(h, 1e-12));
  const noCabe = w * real > 1 + 1e-9 || h * real > estacion.alto + 1e-9;
  const k = modo === 'ajustar' || noCabe ? encaja : real;
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  const a = ([x, y]) => [0.5 + (x - cx) * k, estacion.alto / 2 - (y - cy) * k];
  const elementos = [];
  const recortados = [];
  for (const f of usadas) {
    const tono = color ?? f.color;
    const base = { color: tono, relleno: tono, etiqueta: '' , capaDxf: f.capa.slice(0, 60) };
    if (f.clase === 'circulo') {
      const [x, y] = a(f.centro);
      elementos.push(crearElemento('elipse', x, y, f.radio * 2 * k, f.radio * 2 * k, { ...base, grosor: 3 }));
    } else if (f.clase === 'texto') {
      const tam = Math.max(0.008, Math.min(0.3, f.alto * k * 1.35));
      const filas = f.texto.split('\n');
      const ancho = Math.max(...filas.map((r) => r.length)) * tam * 0.62 + tam * 0.4;
      const alto = filas.length * tam * 1.2;
      const giro = -f.giro;
      const [x, y] = a(f.en);
      const dx = (0.5 - f.ax) * ancho, dy = (f.ay - 0.5) * alto;
      elementos.push(crearElemento('texto', x + dx * Math.cos(giro) - dy * Math.sin(giro), y + dx * Math.sin(giro) + dy * Math.cos(giro), ancho, alto, { ...base, texto: f.texto, tam, giro: (giro * 180) / Math.PI, alinear: 'centro' }));
    } else {
      let pts = f.puntos.map(a);
      let cerrado = f.cerrado;
      // Una polilínea abierta cuyo final toca su inicio es un contorno.
      if (pts.length > 3 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 1e-5) {
        pts = pts.slice(0, -1);
        cerrado = true;
      }
      let tol = 0.0003;
      let corto = simplificar(cerrado ? [...pts, pts[0]] : pts, tol);
      while (corto.length > LIMITES.puntos) corto = simplificar(corto, (tol *= 2));
      if (cerrado) corto = corto.slice(0, -1);
      if (cerrado && corto.length < 3) cerrado = false;
      if (corto.length < 2) corto = pts.slice(0, 2);
      if (corto.length < 2 || Math.max(cajaDePuntos(corto).w, cajaDePuntos(corto).h) < 1e-5) {
        recortados.push(f);
        continue;
      }
      elementos.push(crearTrazo(cerrado ? 'poligono' : 'linea', corto, { ...base, grosor: 3, rellenoOp: 0 }));
    }
  }
  const mm = [w * mmPorUnidad, h * mmPorUnidad];
  const escala = k / real;
  return {
    elementos, mm, factor: escala, reducido: modo === 'mm' && noCabe,
    aviso: modo === 'mm' && noCabe ? `Mide ${mm.map(Math.round).join(' × ')} mm y la mesa ${Math.round(estacion.anchoCm * 10)} × ${Math.round(estacion.anchoCm * estacion.alto * 10)}: se reducirá al ${Math.round(escala * 1000) / 10} %, ya no a escala real.` : '',
    vacios: recortados.length,
  };
}
