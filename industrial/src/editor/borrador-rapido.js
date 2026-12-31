// Borrador rápido: de un texto, una lista de pasos o un CSV a pasos para revisar. Todo se
// resuelve aquí, sin red. Lo que no se entiende se avisa; nada se inventa. Sin DOM.

import { STEP_TYPES } from '../dominio/pasos/index.js';
import { CONTROL_TYPES } from '../dominio/controles.js';
import { addStep, addPlaceStep, freeSpot } from './operaciones.js';
import { setTranslation } from './traducciones.js';

export const MAX_STEPS = 200;
const LONG_TEXT = 160;

export const plain = (text) => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const VERBS = {
  colocar: /\b(coloc\w*|pon|ponga|poner|insert\w*|mont[ae]\w*|instal\w*|ubica\w*|encaj\w*|place|put|mount)\b/,
  girar: /\b(gir[ae]\w*|apret\w*|apriet\w*|atornill\w*|enrosc\w*|enrosqu\w*|tighten|screw|turn|rotate)\b/,
  confirmar: /\b(revis\w*|verific\w*|confirm\w*|inspeccion\w*|comprueb\w*|comprob\w*|check|inspect|verify)\b/,
};

// La pieza nombrada en el texto; si hay varias, la de nombre más largo.
export function findPiece(text, piezas) {
  const padded = ` ${plain(text).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  return piezas
    .filter((p) => p.nombre && padded.includes(` ${plain(p.nombre).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `))
    .sort((a, b) => b.nombre.length - a.nombre.length)[0] ?? null;
}

// Manda el primer verbo. Sin verbo: colocar si nombra una pieza; si no, revisar, que solo
// pide a la persona que confirme.
export function guessType(text, piezas = []) {
  const t = plain(text);
  const found = Object.entries(VERBS).map(([tipo, re]) => [tipo, t.search(re)]).filter(([, at]) => at >= 0).sort((a, b) => a[1] - b[1]);
  return found[0]?.[0] ?? (findPiece(text, piezas) ? 'colocar' : 'confirmar');
}

function turnDegrees(text) {
  const t = plain(text);
  const exact = /(\d+(?:\.\d+)?)\s*(?:°|º|grados|degrees)/.exec(t);
  const amount = exact ? Number(exact[1]) : /media vuelta|half turn/.test(t) ? 180 : /cuarto de vuelta|quarter turn/.test(t) ? 90 : /una vuelta|full turn/.test(t) ? 360 : null;
  if (!amount) return null;
  return /izquierda|antihorario|counterclockwise|\bleft\b/.test(t) ? -amount : amount;
}

const isType = (tipo) => Object.hasOwn(STEP_TYPES, tipo ?? '');

// Un paso propuesto: { texto, tipo, pieza, contenedor?, angulo?, grados?, en?, control?, avisos }
export function proposal(texto, project, given = {}) {
  const text = String(texto ?? '').replace(/\s+/g, ' ').trim();
  const tipo = isType(given.tipo) ? given.tipo : guessType(text, project.piezas);
  const avisos = [...(given.avisos ?? [])];
  const draft = { ...given, texto: text, tipo, pieza: given.pieza ?? '' };
  if (tipo === 'colocar') {
    draft.pieza ||= findPiece(text, project.piezas)?.id ?? '';
    if (!draft.pieza) avisos.push('Elige qué pieza se coloca');
  }
  if (tipo === 'girar' && !Number.isFinite(draft.grados)) {
    draft.grados = turnDegrees(text);
    if (draft.grados === null) {
      draft.grados = 90;
      avisos.push('No dice cuánto girar: queda en 90° a la derecha');
    }
  }
  if (text.length > LONG_TEXT) avisos.push('Texto largo: en la mesa se leerá mejor en varios pasos');
  draft.avisos = avisos;
  return draft;
}

const BULLET = /^\s*(?:[-*•–·]\s+|\(?\d{1,3}[.):-]\s+|(?:paso|step)\s+\d{1,3}\s*[.:)-]?\s+)/i;

export function splitText(text) {
  let lines = String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 1) lines = lines[0].split(/(?<=[.;])\s+(?=\S)/).reduce((all, part) => {
    // «1.» suelto es el número del paso siguiente, no una frase.
    if (/^\(?\d{1,3}[.)]$/.test(all.at(-1) ?? '')) all[all.length - 1] += ` ${part}`;
    else all.push(part);
    return all;
  }, []);
  return lines.map((l) => l.replace(BULLET, '').replace(/[.;]$/, '').trim()).filter(Boolean);
}

// ---------- CSV ----------

const COLUMNS = {
  texto: ['texto', 'instruccion', 'instrucciones', 'paso', 'descripcion', 'text', 'instruction', 'step'],
  tipo: ['tipo', 'accion', 'type', 'action'],
  pieza: ['pieza', 'parte', 'part'],
  contenedor: ['contenedor', 'caja', 'bin'],
  angulo: ['angulo', 'angle'],
  grados: ['grados', 'giro', 'degrees'],
  en: ['en', 'ingles', 'english', 'texto en', 'texto_en'],
  control: ['control', 'tipo_control', 'tipo control'],
  dispositivo: ['dispositivo', 'device'],
  esperado: ['esperado', 'expected'],
  min: ['min', 'minimo'],
  max: ['max', 'maximo'],
  zona: ['zona', 'zone'],
};
const TYPE_WORDS = { colocar: ['colocar', 'place'], girar: ['girar', 'apretar', 'turn'], confirmar: ['confirmar', 'revisar', 'confirm', 'check'] };

// Filas de un CSV con comillas dobles, saltos dentro de comillas y separador dado.
export function parseRows(text, separator) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim())) rows.push(row);
    row = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = '';
    } else if (c === separator) {
      row.push(cell);
      cell = '';
    } else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  if (quoted) throw new Error('Al CSV le falta cerrar unas comillas');
  endRow();
  return rows;
}

// Devuelve los pasos, o null si el texto no es un CSV con encabezados conocidos.
export function parseCsv(source, project) {
  const text = String(source ?? '').replace(/^﻿/, '').trimStart();
  const first = text.split('\n', 1)[0];
  const separator = [',', ';', '\t'].map((s) => [s, first.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const heads = first.split(separator).map((h) => plain(h.replace(/"/g, '')));
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([name, words]) => [name, heads.findIndex((h) => words.includes(h))]));
  if (at.texto < 0) return null;
  return parseRows(text, separator).slice(1).flatMap((cells) => {
    const get = (name) => (at[name] >= 0 ? (cells[at[name]] ?? '').trim() : '');
    if (!get('texto')) return [];
    const avisos = [];
    const number = (name) => {
      if (!get(name)) return undefined;
      const n = Number(get(name));
      if (Number.isFinite(n)) return n;
      avisos.push(`«${get(name)}» no es un número (${name}; usa punto decimal)`);
      return undefined;
    };
    const named = (list, name, what) => {
      if (!get(name)) return '';
      const found = list.find((x) => [x.nombre, x.numero, x.id].some((v) => v && plain(v) === plain(get(name))));
      if (!found) avisos.push(`${what} «${get(name)}» no está en el proyecto`);
      return found?.id ?? '';
    };
    const given = { avisos, pieza: named(project.piezas, 'pieza', 'La pieza'), angulo: number('angulo'), grados: number('grados') };
    const bin = named(project.estacion.contenedores, 'contenedor', 'El contenedor');
    if (bin) given.contenedor = bin;
    if (get('tipo')) {
      given.tipo = Object.keys(TYPE_WORDS).find((t) => TYPE_WORDS[t].includes(plain(get('tipo'))));
      if (!given.tipo) avisos.push(`Tipo «${get('tipo')}» desconocido: revisa el que se eligió`);
    }
    if (get('en')) given.en = get('en');
    if (get('control')) {
      const tipo = Object.keys(CONTROL_TYPES).find((t) => t === plain(get('control')) || plain(CONTROL_TYPES[t].label) === plain(get('control')));
      if (!tipo) avisos.push(`Control «${get('control')}» desconocido: no se agregó`);
      else {
        given.control = { tipo, dispositivo: get('dispositivo') };
        for (const key of ['esperado', 'zona']) if (get(key)) given.control[key] = get(key);
        for (const key of ['min', 'max']) {
          const n = number(key);
          if (n !== undefined) given.control[key] = n;
        }
      }
    }
    return [proposal(get('texto'), project, given)];
  });
}

export function draftFrom(text, project) {
  const steps = parseCsv(text, project) ?? splitText(text).map((t) => proposal(t, project));
  if (!steps.length) throw new Error('No encontré pasos. Escribe uno por línea o pega un CSV con una columna «texto».');
  if (steps.length > MAX_STEPS) throw new Error(`Son ${steps.length} pasos y el máximo es ${MAX_STEPS}. Divídelos en varias secuencias.`);
  return steps;
}

// Agrega los pasos ya revisados al final. Modifica el proyecto; devuelve el primer id.
export function applyDraft(project, drafts) {
  const find = (id) => project.secuencia.pasos.find((s) => s.id === id);
  let last = project.secuencia.pasos.findLast((s) => s.tipo === 'colocar')?.objetivo ?? null;
  let first = null;
  for (const d of drafts) {
    let step;
    if (d.tipo === 'colocar') {
      const spot = freeSpot(project);
      step = find(addPlaceStep(project, d.pieza, spot.x, spot.y));
      if (d.contenedor) step.objetivo.contenedor = d.contenedor;
      if (Number.isFinite(d.angulo)) step.objetivo.angulo = d.angulo;
      last = step.objetivo;
    } else {
      step = find(addStep(project, d.tipo));
      if (d.tipo === 'girar') {
        if (last) Object.assign(step.objetivo, { x: last.x, y: last.y });
        step.objetivo.grados = d.grados ?? 90;
      }
    }
    step.instruccion.texto = d.texto;
    if (d.en) setTranslation(step, 'en', d.en);
    if (d.control) step.control = structuredClone(d.control);
    first ??= step.id;
  }
  return first;
}
