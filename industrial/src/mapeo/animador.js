// Animador: crea y edita la receta de la animación «Personalizada» (ver receta.js).
// Bloques con propiedad, onda, velocidad, intensidad y fase; reloj por bloque (empieza, dura,
// repite, color de destino); línea de tiempo; plantillas para empezar; biblioteca del proyecto
// (secuencia.recetas) y archivos .anim. La vista previa es el propio plano, que ya anima.

import { el, button, field } from '../editor/dom.js';
import { MAX_BLOQUES, PROPS, ONDAS, TONOS, PLANTILLAS, bloqueNuevo, leerReceta, rotuloReloj } from './receta.js';

const opciones = (o) => Object.entries(o);
const coma = (v) => String(Math.round(v * 100) / 100).replace('.', ',');

function rango(titulo, clave, valor, set, { min = 0, max = 1, step = 0.05, texto = (v) => `${Math.round(v * 100)} %` } = {}) {
  const dato = el('output', { textContent: texto(valor) });
  const input = el('input', { type: 'range', min, max, step, value: valor });
  input.dataset.key = clave;
  input.setAttribute('aria-label', titulo);
  input.addEventListener('input', () => { dato.textContent = texto(Number(input.value)); set(Number(input.value), true); });
  input.addEventListener('change', () => set(Number(input.value), false));
  return el('label', { className: 'field map-range' }, el('span', {}, titulo, dato), input);
}

// Línea de tiempo: una barra por bloque; sin reloj ocupa todo («está siempre»).
function lineaDeTiempo(receta) {
  const fin = Math.max(6, ...receta.map((b) => (b.desde || 0) + (b.dura || (b.veces ? b.veces / (0.9 * b.vel) : 0)) + 1));
  return el('div', { className: 'map-timeline', style: 'display:grid;gap:3px;margin:6px 0' }, ...receta.map((b, i) => {
    const desde = b.desde || 0;
    const largo = b.dura || (b.veces ? b.veces / (0.9 * b.vel) : fin - desde);
    return el('div', { title: `${i + 1}. ${PROPS[b.prop]} · ${rotuloReloj(b)}`, style: 'position:relative;height:10px;background:rgba(127,127,127,.15);border-radius:3px' },
      el('div', { style: `position:absolute;left:${(desde / fin) * 100}%;width:${Math.max(2, (Math.min(largo, fin - desde) / fin) * 100)}%;top:0;bottom:0;border-radius:3px;background:hsl(${(Object.keys(PROPS).indexOf(b.prop) * 47) % 360} 70% 55%)` }));
  }), el('div', { className: 'hint', textContent: `0 s — ${coma(fin)} s` }));
}

// deps: { e (elemento), proyecto, editar(clave, fn(el, proyecto), escribiendo), avisar?(texto) }
// campo: dónde vive la animación ('anim', 'animBorde' o 'animRelleno'); prefijo: de las claves de foco.
export function animador({ e, proyecto, editar, campo = 'anim', prefijo = 'map', titulo = 'Animador' }) {
  const receta = leerReceta(e[campo].receta);
  const cambiar = (clave, fn, typing) => editar(clave, (x) => { x[campo].receta = leerReceta(x[campo].receta); fn(x[campo].receta, x); }, typing);
  const biblioteca = proyecto.secuencia.recetas ?? {};
  const nodos = [];

  nodos.push(field('Nombre de la receta', `${prefijo}-receta-nombre`, e[campo].nombre ?? '', (v, t) => editar(`${prefijo}-receta-nombre`, (x) => (x[campo].nombre = v.slice(0, 60)), t)));

  // Empezar desde una plantilla o desde la biblioteca del proyecto
  const desde = el('select', { 'aria-label': 'Empezar desde' }, new Option('Empezar desde…', ''),
    ...opciones(PLANTILLAS).map(([k, p]) => new Option(`Plantilla: ${p.nombre}`, `p:${k}`)),
    ...Object.keys(biblioteca).map((n) => new Option(`Mi receta: ${n}`, `b:${n}`)));
  desde.dataset.key = `${prefijo}-receta-desde`;
  desde.addEventListener('change', () => {
    const [tipo, k] = [desde.value.slice(0, 2), desde.value.slice(2)];
    const r = tipo === 'p:' ? PLANTILLAS[k] && { nombre: PLANTILLAS[k].nombre, receta: PLANTILLAS[k].receta } : tipo === 'b:' ? biblioteca[k] && { nombre: k, receta: biblioteca[k] } : null;
    if (r) editar(null, (x) => { x[campo].receta = leerReceta(structuredClone(r.receta)); x[campo].nombre = r.nombre; });
  });
  nodos.push(el('label', { className: 'field' }, el('span', { textContent: 'Plantillas y mis recetas' }), desde));

  // Bloques
  receta.forEach((b, i) => {
    const k = `${prefijo}-rb${i}`;
    const poner = (prop) => (v, t) => cambiar(`${k}-${prop}`, (r) => { r[i][prop] = v; }, t);
    const reloj = el('details', { className: 'fine' }, el('summary', { textContent: `⏱ ${rotuloReloj(b)}` }),
      el('div', { className: 'pair' },
        field('Empieza (s)', `${k}-desde`, b.desde ?? 0, (v, t) => cambiar(`${k}-desde`, (r) => { r[i].desde = v; }, t), { type: 'number', min: 0, step: 0.25 }),
        field('Dura (s, 0 = siempre)', `${k}-dura`, b.dura ?? 0, (v, t) => cambiar(`${k}-dura`, (r) => { r[i].dura = v; }, t), { type: 'number', min: 0, step: 0.25 })),
      field('Repite (veces, 0 = sin fin)', `${k}-veces`, b.veces ?? 0, (v, t) => cambiar(`${k}-veces`, (r) => { r[i].veces = v; }, t), { type: 'number', min: 0, step: 1 }),
      b.prop === 'color' && field('Color de destino', `${k}-hacia`, b.hacia === undefined ? '' : String(b.hacia), (v) => cambiar(null, (r) => { if (v === '') delete r[i].hacia; else r[i].hacia = v; }), { options: [['', 'Girar el tono (sin destino)'], ...Object.keys(TONOS).map((t) => [t, t[0].toUpperCase() + t.slice(1)])] }));
    nodos.push(el('div', { className: 'map-bloque', style: 'border:1px solid rgba(127,127,127,.3);border-radius:6px;padding:6px;margin:6px 0' },
      el('div', { className: 'pair' },
        field(`${i + 1}. Propiedad`, `${k}-prop`, b.prop, poner('prop'), { options: opciones(PROPS) }),
        field('Onda', `${k}-onda`, b.onda, poner('onda'), { options: opciones(ONDAS) })),
      el('div', { className: 'pair' },
        rango('Velocidad', `${k}-vel`, b.vel, poner('vel'), { min: 0.05, max: 8, step: 0.05, texto: (v) => `${coma(v)}×` }),
        rango('Intensidad', `${k}-int`, b.int, poner('int'))),
      rango('Fase', `${k}-fase`, b.fase, poner('fase')),
      reloj,
      el('div', { className: 'map-row-actions' },
        button('↑', () => cambiar(null, (r) => { if (i) [r[i - 1], r[i]] = [r[i], r[i - 1]]; }), { title: 'Subir', disabled: i === 0 }),
        button('↓', () => cambiar(null, (r) => { if (i < r.length - 1) [r[i + 1], r[i]] = [r[i], r[i + 1]]; }), { title: 'Bajar', disabled: i === receta.length - 1 }),
        button('Duplicar', () => cambiar(null, (r) => { if (r.length < MAX_BLOQUES) r.splice(i + 1, 0, structuredClone(r[i])); }), { disabled: receta.length >= MAX_BLOQUES }),
        button('Quitar', () => cambiar(null, (r) => { r.splice(i, 1); }), { title: 'Quitar bloque' }))));
  });
  if (!receta.length) nodos.push(el('p', { className: 'hint', textContent: 'Receta vacía: agrega un bloque o empieza desde una plantilla.' }));
  else nodos.push(lineaDeTiempo(receta));
  nodos.push(button(`+ Bloque (${receta.length}/${MAX_BLOQUES})`, () => cambiar(null, (r) => { if (r.length < MAX_BLOQUES) r.push(bloqueNuevo()); }), { disabled: receta.length >= MAX_BLOQUES }));

  // Biblioteca del proyecto y archivos .anim
  const nombre = () => (e[campo].nombre || '').trim() || `Receta ${Object.keys(biblioteca).length + 1}`;
  const archivo = el('input', { type: 'file', accept: '.anim,.json,application/json', hidden: true });
  archivo.addEventListener('change', async () => {
    const f = archivo.files?.[0];
    if (!f || f.size > 200_000) return;
    try {
      const d = JSON.parse(await f.text());
      const r = leerReceta(Array.isArray(d) ? d : d.receta);
      if (!r.length) throw new Error('sin bloques válidos');
      editar(null, (x) => { x[campo].receta = r; x[campo].nombre = String(d.nombre ?? f.name.replace(/\.(anim|json)$/i, '')).slice(0, 60); });
    } catch (err) { alert(`No se pudo importar la receta: ${err.message}`); }
  });
  nodos.push(el('div', { className: 'map-row-actions', style: 'flex-wrap:wrap' },
    button('Guardar en mis recetas', () => editar(null, (x, p) => { p.secuencia.recetas = { ...(p.secuencia.recetas ?? {}), [nombre()]: leerReceta(x[campo].receta) }; x[campo].nombre = nombre(); }), { disabled: !receta.length }),
    Object.hasOwn(biblioteca, e[campo].nombre ?? '') && button('Quitar de mis recetas', () => editar(null, (x, p) => { const b = { ...(p.secuencia.recetas ?? {}) }; delete b[x[campo].nombre]; p.secuencia.recetas = b; })),
    button('Exportar .anim', () => {
      const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify({ formato: 'altiven-anim', version: 1, nombre: nombre(), receta }, null, 2)], { type: 'application/json' })), download: `${nombre().replace(/[^\w\-áéíóúñ ]+/gi, '_')}.anim` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, { disabled: !receta.length }),
    button('Importar .anim', () => archivo.click()),
    archivo));
  return el('div', { className: 'map-animador' }, el('p', { className: 'map-name', textContent: titulo }), ...nodos);
}
