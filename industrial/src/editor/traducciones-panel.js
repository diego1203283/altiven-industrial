// Diálogo de traducciones: todas las instrucciones con su traducción al lado. Las sugerencias
// (locales o de IA) solo llenan los campos; se guardan al presionar «Guardar traducciones».

import { el } from './dom.js';
import { LANGUAGES, TRANSLATED, translationOf, translationState, setTranslation, localTranslation } from './traducciones.js';
import { aiTranslate } from './ia.js';

const $ = (id) => document.getElementById(id);

// deps: { project(), change(cambio), done(texto) }
export function createTranslationsPanel(deps) {
  let request = 0;
  let source = null; // el proyecto que se está traduciendo
  const inputs = new Map(); // id del paso → campo
  const still = new Map(); // id del paso → casilla «sigue siendo correcta»
  const language = () => $('translate-lang').value;

  const say = (text, bad = false) => {
    $('translate-msg').textContent = text;
    $('translate-msg').hidden = !text;
    $('translate-msg').classList.toggle('is-bad', bad);
  };

  function render() {
    source = deps.project();
    inputs.clear();
    still.clear();
    $('translate-list').replaceChildren(...source.secuencia.pasos.map((step, i) => {
      const field = el('textarea', { rows: 2, value: translationOf(step, language()), lang: language() });
      field.setAttribute('aria-label', `Traducción del paso ${i + 1}`);
      inputs.set(step.id, field);
      const old = translationState(step, language()) === 'vieja';
      const keep = old && el('input', { type: 'checkbox' });
      if (old) still.set(step.id, keep);
      return el('li', {}, el('b', { textContent: String(i + 1) }), el('p', { textContent: step.instruccion.texto || '(sin instrucción)' }),
        el('div', {}, field, old && el('label', { className: 'check is-warn' }, keep, el('span', { textContent: 'El original cambió. La traducción sigue siendo correcta' }))));
    }));
    $('translate-ai').disabled = $('translate-local').disabled = !source.secuencia.pasos.length;
  }

  // Pasos que necesitan traducción: vacíos, o viejos que la persona no ha tocado aquí.
  const wanting = () => source.secuencia.pasos.filter((s) => {
    const value = inputs.get(s.id).value.trim();
    return s.instruccion.texto?.trim() && (!value || (translationState(s, language()) === 'vieja' && value === translationOf(s, language())));
  });
  const fill = (pairs) => pairs.filter(([id, text]) => text && inputs.has(id)).map(([id, text]) => (inputs.get(id).value = text)).length;
  const local = (steps) => fill(steps.map((s) => [s.id, localTranslation(s, source)]));

  function suggest() {
    const steps = wanting();
    if (!steps.length) return say('No falta ninguna traducción.');
    const n = local(steps);
    say(n ? `${n} de ${steps.length} sugeridas sin conexión. Las demás las escribió una persona: tradúcelas tú o usa la IA.` : 'Estas instrucciones las escribió una persona: tradúcelas tú o usa la IA.');
  }

  async function withAI() {
    const steps = wanting();
    if (!steps.length) return say('No falta ninguna traducción.');
    const token = ++request;
    const before = steps.map((s) => inputs.get(s.id).value);
    $('translate-ai').disabled = true;
    say('Pidiendo la traducción a la IA…');
    try {
      const texts = await aiTranslate(steps.map((s) => s.instruccion.texto), language());
      if (token !== request) return;
      // No pisar lo que la persona escribió mientras tanto.
      const n = fill(steps.map((s, i) => [s.id, inputs.get(s.id).value === before[i] ? texts[i] : '']));
      say(`${n} ${n === 1 ? 'sugerencia' : 'sugerencias'} de la IA: puede equivocarse. Revísalas antes de guardar.`);
    } catch (error) {
      if (token !== request) return;
      const n = local(steps);
      say(`${error.message}. ${n ? `Sugerí ${n} de ${steps.length} sin conexión; completa las demás.` : 'Escribe la traducción tú.'}`, !n);
    }
    $('translate-ai').disabled = false;
  }

  function save() {
    const steps = deps.project().secuencia.pasos;
    const changed = [...inputs].filter(([id, field]) => {
      const step = steps.find((s) => s.id === id);
      const before = source.secuencia.pasos.find((s) => s.id === id);
      if (!step || step.instruccion.texto !== before.instruccion.texto) return false;
      const value = field.value.trim();
      return value !== translationOf(step, language()) || Boolean(value && still.get(id)?.checked);
    });
    if (changed.length) {
      deps.change((p) => {
        for (const [id, field] of changed) setTranslation(p.secuencia.pasos.find((s) => s.id === id), language(), field.value);
      });
    }
    $('translate').close();
    deps.done(changed.length ? `${changed.length} ${changed.length === 1 ? 'traducción guardada' : 'traducciones guardadas'} en el borrador.` : 'No hubo cambios en las traducciones.');
  }

  function open(idioma) {
    request++;
    if (TRANSLATED.includes(idioma)) $('translate-lang').value = idioma;
    say('');
    render();
    $('translate').showModal();
  }

  $('translate-lang').replaceChildren(...TRANSLATED.map((id) => new Option(LANGUAGES[id], id)));
  $('translate-lang').addEventListener('change', () => {
    request++;
    say('');
    render();
  });
  $('translate-open').addEventListener('click', () => open());
  $('translate-local').addEventListener('click', suggest);
  $('translate-ai').addEventListener('click', withAI);
  $('translate-save').addEventListener('click', save);
  $('translate-cancel').addEventListener('click', () => $('translate').close());
  $('translate').addEventListener('close', () => request++);
  return { open };
}
