// Traducciones de las instrucciones: paso.instruccion.traducciones = { en: 'texto' }.
// El español es el texto original. `traduccionesDe` guarda el original que se tradujo, para
// avisar si después cambió: una instrucción vieja en la mesa sería una orden equivocada.

import { autoText } from './textos.js';

export const LANGUAGES = { es: 'Español', en: 'English' };
export const TRANSLATED = Object.keys(LANGUAGES).filter((id) => id !== 'es');

export const translationOf = (step, idioma) => step.instruccion?.traducciones?.[idioma] ?? '';

// 'falta' | 'vieja' | 'lista'
export function translationState(step, idioma) {
  if (!translationOf(step, idioma)) return 'falta';
  const from = step.instruccion.traduccionesDe?.[idioma];
  return from !== undefined && from !== step.instruccion.texto ? 'vieja' : 'lista';
}

export function setTranslation(step, idioma, text) {
  const i = step.instruccion;
  const value = String(text ?? '').trim();
  if (value) {
    i.traducciones = { ...i.traducciones, [idioma]: value };
    i.traduccionesDe = { ...i.traduccionesDe, [idioma]: i.texto };
    return;
  }
  for (const key of ['traducciones', 'traduccionesDe']) {
    if (!i[key]) continue;
    delete i[key][idioma];
    if (!Object.keys(i[key]).length) delete i[key];
  }
}

export const pendingTranslations = (steps, idioma) => (idioma === 'es' ? [] : steps.filter((s) => translationState(s, idioma) !== 'lista'));

const TURNS = { 90: 'a quarter turn', 180: 'half a turn', 360: 'one full turn', 720: 'two turns' };

// Traducción sin red: solo de los textos que escribió el editor, porque su forma se conoce.
// De lo que escribió una persona devuelve '' (lo traduce ella o la IA).
export function localTranslation(step, project) {
  const text = step.instruccion?.texto;
  if (!text || text !== autoText(step, project)) return '';
  const o = step.objetivo;
  if (step.tipo === 'colocar') {
    const piece = project.piezas.find((p) => p.id === o.pieza);
    if (!piece) return 'Place the part';
    const tilt = /inclinada (\d+)°$/.exec(text);
    const way = text.endsWith(' en horizontal') ? ' horizontally' : text.endsWith(' en vertical') ? ' vertically' : tilt ? ` tilted ${tilt[1]}°` : '';
    return `Place “${piece.nombre}”${way}`;
  }
  if (step.tipo === 'girar') {
    const name = /^Aprieta «(.+)»:/.exec(text)?.[1];
    const amount = Math.abs(o.grados ?? 0);
    return `${name ? `Tighten “${name}”` : 'Turn'}: ${TURNS[amount] ?? `${amount}°`} ${(o.grados ?? 0) < 0 ? 'to the left' : 'to the right'}`;
  }
  return step.tipo === 'confirmar' ? 'Check the assembly and pinch OK' : '';
}
