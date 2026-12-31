// Diálogo «Crear desde texto o CSV»: escribir → revisar → crear. La IA es opcional, solo se
// usa al presionar su botón, y lo que propone pasa por la misma revisión.

import { el, button } from './dom.js';
import { draftFrom, proposal, applyDraft, MAX_STEPS } from './borrador-rapido.js';
import { aiDraft } from './ia.js';
import { TYPE_INFO } from './pasos-panel.js';
import { controlSummary } from './controles-paso.js';

const $ = (id) => document.getElementById(id);
const MAX_FILE = 1024 * 1024;

// deps: { project(), add(cambio), create(cambio) → false si se canceló }
export function createDraftPanel(deps) {
  let steps = null; // pasos en revisión, o null mientras se escribe
  let request = 0; // descarta respuestas de IA que llegan tarde

  const say = (text, bad = false) => {
    $('draft-msg').textContent = text;
    $('draft-msg').hidden = !text;
    $('draft-msg').classList.toggle('is-bad', bad);
  };

  function row(step, i) {
    const { piezas } = deps.project();
    const text = el('textarea', { rows: 2, value: step.texto });
    text.setAttribute('aria-label', `Instrucción del paso ${i + 1}`);
    text.addEventListener('input', () => {
      step.texto = text.value;
      sync();
    });
    const tipo = el('select', {}, ...Object.entries(TYPE_INFO).map(([v, t]) => new Option(t.short, v, false, v === step.tipo)));
    tipo.setAttribute('aria-label', `Tipo del paso ${i + 1}`);
    tipo.addEventListener('change', () => {
      const { control, en, pieza, contenedor } = step;
      steps[i] = proposal(step.texto, deps.project(), { tipo: tipo.value, control, en, pieza, contenedor });
      render();
    });
    const piece = el('select', { hidden: step.tipo !== 'colocar' }, new Option('Elige la pieza', ''), ...piezas.map((p) => new Option(p.nombre, p.id, false, p.id === step.pieza)));
    piece.setAttribute('aria-label', `Pieza del paso ${i + 1}`);
    piece.addEventListener('change', () => {
      step.pieza = piece.value;
      step.avisos = step.avisos.filter((a) => a !== 'Elige qué pieza se coloca');
      render();
    });
    const extra = [step.tipo === 'girar' && `${Math.abs(step.grados)}° a la ${step.grados < 0 ? 'izquierda' : 'derecha'}`, controlSummary(step.control), step.en && `EN: ${step.en}`].filter(Boolean).join(' · ');
    const remove = button('Quitar', () => {
      steps.splice(i, 1);
      render();
    });
    remove.setAttribute('aria-label', `Quitar el paso ${i + 1}`);
    return el('li', {},
      el('b', { textContent: String(i + 1) }),
      el('div', {}, text, el('div', { className: 'row' }, tipo, piece, remove),
        extra && el('small', { textContent: extra }),
        ...step.avisos.map((a) => el('small', { className: 'is-warn', textContent: a }))));
  }

  const ready = () => Boolean(steps?.length) && steps.every((s) => s.texto.trim());
  const sync = () => {
    $('draft-append').disabled = $('draft-create').disabled = !ready();
  };

  function render() {
    const review = steps !== null;
    $('draft-input').hidden = review;
    $('draft-review').hidden = !review;
    for (const id of ['draft-ai', 'draft-parse']) $(id).hidden = review;
    for (const id of ['draft-back', 'draft-append', 'draft-create']) $(id).hidden = !review;
    $('draft-title').textContent = review ? `Revisa ${steps.length} ${steps.length === 1 ? 'paso' : 'pasos'}` : 'Crear desde texto o CSV';
    if (review) $('draft-steps').replaceChildren(...steps.map(row));
    sync();
  }

  function parse() {
    request++;
    try {
      steps = draftFrom($('draft-text').value, deps.project());
      say('Nada se guarda hasta que lo agregues. Después ajusta posiciones y giros en el plano.');
    } catch (error) {
      say(error.message, true);
      return;
    }
    render();
  }

  async function withAI() {
    const texto = $('draft-text').value.trim();
    if (!texto) return say('Escribe primero el proceso.', true);
    const token = ++request;
    $('draft-ai').disabled = $('draft-parse').disabled = true;
    say('Pidiendo una propuesta a la IA…');
    let next = null;
    let note = 'Propuesta de la IA: puede equivocarse. Revisa cada paso antes de agregarlo.';
    try {
      const found = await aiDraft(texto, $('draft-lang').value);
      if (found.length > MAX_STEPS) throw new Error(`La IA propuso más de ${MAX_STEPS} pasos`);
      next = found.map((s) => proposal(s.texto, deps.project(), { tipo: s.tipo }));
    } catch (error) {
      try {
        next = draftFrom(texto, deps.project());
        note = `${error.message}. Usé el análisis local, sin enviar nada más.`;
      } catch (local) {
        note = `${error.message}. ${local.message}`;
      }
    }
    if (token !== request) return;
    $('draft-ai').disabled = $('draft-parse').disabled = false;
    if (next) steps = next;
    say(note, !next);
    render();
  }

  async function finish(method) {
    if (!ready()) return;
    const chosen = structuredClone(steps).map((s) => ({ ...s, texto: s.texto.trim() }));
    if ((await method((p) => applyDraft(p, chosen), chosen.length)) === false) return;
    $('draft').close();
    $('draft-text').value = '';
    steps = null;
  }

  $('draft-open').addEventListener('click', () => {
    request++;
    steps = null;
    $('draft-ai').disabled = $('draft-parse').disabled = false;
    say('');
    render();
    $('draft').showModal();
    $('draft-text').focus();
  });
  $('draft').addEventListener('close', () => request++);
  $('draft-cancel').addEventListener('click', () => $('draft').close());
  $('draft-back').addEventListener('click', () => {
    steps = null;
    say('');
    render();
  });
  $('draft-parse').addEventListener('click', parse);
  $('draft-ai').addEventListener('click', withAI);
  $('draft-append').addEventListener('click', () => finish(deps.add));
  $('draft-create').addEventListener('click', () => finish(deps.create));
  $('draft-load').addEventListener('click', () => $('draft-file').click());
  $('draft-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_FILE) return say('El archivo pesa más de 1 MB.', true);
    $('draft-text').value = await file.text();
    parse();
  });
}
