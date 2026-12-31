// Columna derecha: el paso elegido, las piezas y la estación. Lo común se elige con
// botones; la precisión y las medidas exactas quedan en «Más opciones».

import { el, button, field, chips, pieceIcon, replaceKeepingFocus } from './dom.js';
import { zonaDe } from '../mapeo/elementos.js';
import { setStepType, clampPoint, addPiece, addPieces, removePiece, addBin, removeBin, stepsUsingPiece, stepsUsingBin, setPrecision } from './operaciones.js';
import { drawPieceIcon } from './lienzo.js';
import { TYPE_INFO, typeGlyph } from './pasos-panel.js';
import { icon } from './iconos.js';
import { PRECISION, precisionOf, CATALOG, SHAPES } from './catalogo.js';
import { turnAmount } from './textos.js';
import { CONTROL_TYPES, controlProblems } from '../dominio/controles.js';
import { setControlType, setControlField, controlFields } from './controles-paso.js';
import { LANGUAGES, TRANSLATED, translationOf, translationState, setTranslation } from './traducciones.js';

const ANGLES = [[0, '—', 'Horizontal'], [45, '⟋', '45°'], [90, '|', 'Vertical'], [135, '⟍', '135°']];
const TURNS = [90, 180, 360];

// edit(key, cambio, escribiendo): los cambios seguidos con la misma clave se deshacen juntos.
export function renderStep(container, { project, selected, edit, advanced }) {
  const step = project.secuencia.pasos.find((s) => s.id === selected);
  if (!step) {
    replaceKeepingFocus(container, el('div', { className: 'empty' },
      el('strong', { textContent: 'Ningún paso elegido' }),
      el('p', { textContent: 'Arrastra una pieza de la bandeja a la mesa, o agrega un paso a la izquierda.' })));
    return;
  }
  const { estacion, piezas } = project;
  const o = step.objetivo;
  const stepIn = (p) => p.secuencia.pasos.find((s) => s.id === step.id);
  const key = (name) => `${step.id}.${name}`;
  const input = (label, name, value, apply, options) => field(label, key(name), value, (v, typing) => edit(key(name), (p) => apply(stepIn(p), v, p), typing), options);
  const pick = (label, name, value, options, apply, extra) => chips(label, key(name), value, options, (v) => edit(null, (p) => apply(stepIn(p), v, p)), extra);

  const rows = [
    pick('Qué se hace', 'tipo', step.tipo, Object.entries(TYPE_INFO).map(([value, t]) => ({ value, text: t.short, icon: typeGlyph(value) })),
      (s, v, p) => setStepType(p, s.id, v), { segmented: true }),
    input('Lo que lee la persona en la mesa', 'texto', step.instruccion.texto, (s, v) => (s.instruccion.texto = v), { rows: 2 }),
  ];

  if (step.tipo === 'colocar') {
    const v = step.verificacion;
    rows.push(
      pick('Pieza', 'pieza', o.pieza, piezas.map((piece) => ({ value: piece.id, text: piece.nombre, icon: pieceIcon(piece, 22, drawPieceIcon), color: piece.color })), (s, val) => (s.objetivo.pieza = val)),
      pick('Se toma de', 'contenedor', o.contenedor ?? '', [...estacion.contenedores.map((b) => ({ value: b.id, text: b.nombre })), { value: '', text: 'Ninguno' }], (s, val) => (s.objetivo.contenedor = val)),
      pick('Orientación', 'angulo', ANGLES.some(([a]) => a === ((o.angulo ?? 0) % 180 + 180) % 180) ? ((o.angulo ?? 0) % 180 + 180) % 180 : null,
        ANGLES.map(([a, glyph, text]) => ({ value: a, text, icon: el('span', { className: 'angle-glyph', textContent: glyph }) })), (s, val) => (s.objetivo.angulo = val), { segmented: true }),
      pick('¿Cómo se confirma?', 'metodo', v.metodo, [
        { value: 'persona', text: 'La persona toca LISTO', sub: 'Sin cámara' },
        { value: 'camara', text: 'La cámara lo revisa', sub: 'Pieza, lugar y giro' },
      ], (s, val) => (s.verificacion.metodo = val), { wide: true }),
    );
  }
  if (step.tipo === 'girar') {
    const sign = (o.grados ?? 0) < 0 ? -1 : 1;
    const amount = Math.abs(o.grados ?? 0);
    rows.push(
      pick('Hacia dónde', 'sentido', sign, [{ value: -1, text: 'Izquierda', icon: icon('turnLeft') }, { value: 1, text: 'Derecha', icon: icon('turnRight') }],
        (s, val) => (s.objetivo.grados = Math.abs(s.objetivo.grados || 90) * val), { segmented: true }),
      pick('Cuánto', 'cuanto', TURNS.includes(amount) ? amount : null, TURNS.map((n) => ({ value: n, text: turnAmount(n).replace(/^un[a]? /, '1 ').replace('1 cuarto', '¼') })),
        (s, val) => (s.objetivo.grados = val * sign), { segmented: true }),
      el('p', { className: 'hint', textContent: 'Comprueba el gesto de la mano, no que el tornillo quede apretado.' }),
    );
  }
  const variants = project.secuencia.variantes ?? [];
  if (variants.length) {
    const on = step.variantes ?? [];
    rows.push(el('div', { className: 'field' }, el('span', { textContent: 'Aplica a' }),
      el('div', { className: 'chips', role: 'group' }, ...variants.map((v) => {
        const active = !on.length || on.includes(v.id);
        const b = button(v.nombre, () => edit(null, (p) => {
          const s = stepIn(p);
          const ids = p.secuencia.variantes.map((x) => x.id);
          const next = new Set(s.variantes?.length ? s.variantes : ids);
          next.has(v.id) ? next.delete(v.id) : next.add(v.id);
          if (!next.size) return; // un paso sin variantes no se ejecutaría nunca
          if (next.size === ids.length) delete s.variantes;
          else s.variantes = ids.filter((id) => next.has(id));
        }), { className: 'chip' });
        b.setAttribute('role', 'checkbox');
        b.setAttribute('aria-checked', String(active));
        return b;
      })),
      el('p', { className: 'hint', textContent: 'Sin elegir ninguna restricción, el paso va en todas las variantes.' })));
  }
  if (step.tipo === 'confirmar') rows.push(el('p', { className: 'hint', textContent: step.mapeo?.visual ? 'Paso visual: edita lo que se proyecta en «Mapeo del paso».' : 'La persona revisa el ensamble y pellizca OK en el círculo. Muévelo en el plano.' }));

  const cm = (v) => Math.round(v * estacion.anchoCm * 10) / 10;
  const position = (axis, label) =>
    input(label, axis, cm(o[axis]), (s, v, p) => {
      const next = { ...s.objetivo, [axis]: v / p.estacion.anchoCm };
      Object.assign(s.objetivo, clampPoint(p.estacion, next.x, next.y));
    }, { type: 'number', min: 0, step: 0.5 });
  const fine = [];
  if (step.tipo === 'colocar' && step.verificacion.metodo === 'camara') {
    fine.push(pick('Precisión', 'precision', precisionOf(step.verificacion), Object.entries(PRECISION).map(([value, p]) => ({ value, text: p.label, sub: p.detail })),
      (s, val, p) => setPrecision(p, s.id, val), { wide: true }));
  }
  const zona = zonaDe(step); // su lugar y su verificación se ajustan en Mapeo
  if (!zona) fine.push(el('div', { className: 'pair' }, position('x', 'Desde la izquierda (cm)'), position('y', 'Desde el fondo (cm)')));
  if (step.tipo === 'colocar') {
    fine.push(input('Ángulo exacto (°)', 'angulo-exacto', o.angulo, (s, n) => (s.objetivo.angulo = n), { type: 'number', step: 5 }));
    if (step.verificacion.metodo === 'camara') {
      fine.push(el('div', { className: 'pair' },
        input('Tolerancia (cm)', 'tolCm', step.verificacion.tolCm, (s, n) => (s.verificacion.tolCm = n), { type: 'number', min: 0, step: 0.5 }),
        input('Giro (°, 0 = no importa)', 'tolGrados', step.verificacion.tolGrados, (s, n) => (s.verificacion.tolGrados = n), { type: 'number', min: 0, step: 1 })));
    }
  }
  if (step.tipo === 'girar') fine.push(input('Grados (negativo = izquierda)', 'grados', o.grados, (s, n) => (s.objetivo.grados = n), { type: 'number', step: 15 }));
  if (zona) fine.push(el('p', { className: 'hint', textContent: 'La cámara revisa este paso con su zona de detección. Ajústala en Mapeo del paso.' }));
  else fine.push(input('Se puede dar por bueno sin verificar', 'forzar', step.alFallar.permiteForzar !== false, (s, v) => (s.alFallar.permiteForzar = v), { type: 'checkbox' }));
  fine.push(...controlRows(step, { input, pick }));
  for (const lang of TRANSLATED) {
    fine.push(input(`Instrucción en ${LANGUAGES[lang]}`, `traduccion-${lang}`, translationOf(step, lang), (s, v) => setTranslation(s, lang, v), { rows: 2 }));
    if (translationState(step, lang) === 'vieja') fine.push(el('p', { className: 'hint is-warn', textContent: 'La instrucción cambió después de traducirla: revisa esta traducción.' }));
  }
  const details = el('details', { className: 'fine', open: advanced.open }, el('summary', { textContent: 'Más opciones' }), ...fine);
  details.addEventListener('toggle', () => (advanced.open = details.open));
  rows.push(details);
  replaceKeepingFocus(container, ...rows);
}

// Lectura de un dispositivo que hace falta además de lo que ya confirma el paso.
function controlRows(step, { input, pick }) {
  const { control } = step;
  const rows = [pick('Control de calidad adicional', 'control', control?.tipo ?? '',
    [{ value: '', text: 'Ninguno' }, ...Object.entries(CONTROL_TYPES).map(([value, t]) => ({ value, text: t.label }))],
    (s, v) => setControlType(s, v))];
  if (!control) return rows;
  if (CONTROL_TYPES[control.tipo]) {
    rows.push(...controlFields(control).map(({ name, label, number }) =>
      input(label, `control-${name}`, control[name], (s, v) => setControlField(s, name, v), number ? { type: 'number', step: 'any' } : {})));
  }
  const problems = controlProblems(step);
  rows.push(el('p', { className: `hint${problems.length ? ' is-warn' : ''}`, textContent: problems.length
    ? `Falta completar: ${problems.join('; ')}.`
    : 'El paso no termina hasta que el dispositivo mande una lectura que cumpla. Tampoco se puede dar por bueno sin ella.' }));
  return rows;
}

export function renderPieces(container, { project, edit }) {
  const items = project.piezas.map((piece) => {
    const key = (name) => `${piece.id}.${name}`;
    const input = (label, name, options) =>
      field(label, key(name), piece[name], (v, typing) => edit(key(name), (p) => (p.piezas.find((x) => x.id === piece.id)[name] = v), typing), options);
    const uses = stepsUsingPiece(project, piece.id);
    return el('li', {},
      el('div', { className: 'piece-head' }, pieceIcon(piece, 40, drawPieceIcon), input('Nombre', 'nombre')),
      el('div', { className: 'pair' },
        input('Largo (cm)', 'largoCm', { type: 'number', min: 0, step: 0.5 }),
        input('Ancho (cm)', 'anchoCm', { type: 'number', min: 0, step: 0.5 })),
      el('div', { className: 'pair' },
        input('Forma', 'forma', { options: [['rect', 'Rectangular'], ['disc', 'Redonda']] }),
        input('Color', 'color', { type: 'color' })),
      input('Número de parte', 'numero'),
      button(uses ? `En ${uses} ${uses === 1 ? 'paso' : 'pasos'}` : 'Quitar pieza',
        () => edit(null, (p) => removePiece(p, piece.id)), { disabled: uses > 0, className: uses ? '' : 'is-danger' }),
    );
  });
  const missing = CATALOG.filter((c) => !project.piezas.some((p) => p.id === c.id));
  const quick = [...missing.map((c) => ({ piece: c, label: c.nombre })), ...SHAPES.map((s) => ({ piece: { ...s, id: undefined }, label: s.nombre }))];
  replaceKeepingFocus(container,
    el('ul', { className: 'cards' }, ...items),
    el('p', { className: 'hint', textContent: 'Agregar rápido:' }),
    el('div', { className: 'quick' }, ...quick.map(({ piece, label }) => {
      const b = button('', () => edit(null, (p) => addPieces(p, [{ ...piece, id: piece.id ?? `p-${Math.random().toString(36).slice(2, 8)}` }])), { className: 'chip' });
      b.append(pieceIcon(piece, 20, drawPieceIcon), el('span', { className: 'chip-text', textContent: label }));
      return b;
    })),
    button('Pieza en blanco', () => edit(null, (p) => addPiece(p))));
}

export function renderStation(container, { project, edit }) {
  const { estacion } = project;
  const width = field('Ancho real de la mesa (cm)', 'estacion.anchoCm', estacion.anchoCm,
    (v, typing) => v > 0 && edit('estacion.anchoCm', (p) => (p.estacion.anchoCm = v), typing), { type: 'number', min: 1, step: 1 });
  const bins = estacion.contenedores.map((bin) => {
    const key = `${bin.id}.nombre`;
    const uses = stepsUsingBin(project, bin.id);
    return el('li', { className: 'inline' },
      field('Contenedor', key, bin.nombre, (v, typing) => edit(key, (p) => (p.estacion.contenedores.find((b) => b.id === bin.id).nombre = v), typing)),
      button(uses ? 'En uso' : 'Quitar', () => edit(null, (p) => removeBin(p, bin.id)), { disabled: uses > 0 }));
  });
  const variants = (project.secuencia.variantes ?? []).map((v) => {
    const key = `${v.id}.nombre`;
    return el('li', { className: 'inline' },
      field('Variante', key, v.nombre, (val, typing) => edit(key, (p) => (p.secuencia.variantes.find((x) => x.id === v.id).nombre = val), typing)),
      button('Quitar', () => edit(null, (p) => {
        p.secuencia.variantes = p.secuencia.variantes.filter((x) => x.id !== v.id);
        for (const s of p.secuencia.pasos) if (s.variantes) s.variantes = s.variantes.filter((id) => id !== v.id);
        for (const s of p.secuencia.pasos) if (s.variantes && !s.variantes.length) delete s.variantes;
        if (!p.secuencia.variantes.length) delete p.secuencia.variantes;
      })));
  });
  replaceKeepingFocus(container, width,
    el('ul', { className: 'cards' }, ...bins),
    button('Agregar contenedor', () => edit(null, (p) => addBin(p))),
    el('h3', { textContent: 'Aprobación de versiones' }),
    field('Una segunda persona debe aprobar antes de publicar', 'aprobacion.requerida', Boolean(project.secuencia.requiereAprobacion),
      (v) => edit('aprobacion.requerida', (p) => { if (v) p.secuencia.requiereAprobacion = true; else delete p.secuencia.requiereAprobacion; }), { type: 'checkbox' }),
    project.secuencia.aprobacion && el('p', { className: 'hint', textContent: [
      project.secuencia.aprobacion.solicito && `Revisión pedida por ${project.secuencia.aprobacion.solicito}`,
      project.secuencia.aprobacion.aprobo && `Aprobada por ${project.secuencia.aprobacion.aprobo}`].filter(Boolean).join(' · ') }),
    el('h3', { textContent: 'Variantes del producto' }),
    el('ul', { className: 'cards' }, ...variants),
    button('Agregar variante', () => edit(null, (p) => {
      const list = (p.secuencia.variantes ??= []);
      list.push({ id: `v-${Math.random().toString(36).slice(2, 7)}`, nombre: `Variante ${list.length + 1}` });
    })),
    el('p', { className: 'hint', textContent: 'Una variante es una versión del producto con pasos distintos. En cada paso eliges a cuáles aplica; el operador elige la variante antes de ensamblar.' }),
    el('p', { className: 'hint', textContent: 'Los contenedores y el botón LISTO se mueven arrastrándolos en la mesa.' }));
}
