// Columna de pasos: elegir, reordenar (arrastrando o con Alt + flechas), duplicar y quitar.

import { STEP_TYPES } from '../dominio/pasos/index.js';
import { el, button, replaceKeepingFocus, pieceIcon } from './dom.js';
import { addStep, moveStep, duplicateStep, removeStep } from './operaciones.js';
import { drawPieceIcon } from './lienzo.js';
import { icon, iconButton } from './iconos.js';
import { elementosDe, esVisual, zonaDe } from '../mapeo/elementos.js';

export const TYPE_INFO = {
  colocar: { icon: 'place', title: 'Colocar pieza', short: 'Colocar', sub: 'Tomarla y dejarla en su lugar' },
  girar: { icon: 'turnRight', title: 'Apretar o girar', short: 'Girar', sub: 'Girar la mano sobre un punto' },
  confirmar: { icon: 'check', title: 'Revisar', short: 'Revisar', sub: 'La persona revisa y confirma' },
};

export const typeGlyph = (tipo) => el('span', { className: `type-glyph is-${tipo}` }, icon(TYPE_INFO[tipo]?.icon));

function stepIcon(project, step) {
  const piece = step.tipo === 'colocar' ? project.piezas.find((p) => p.id === step.objetivo.pieza) : null;
  if (piece) return pieceIcon(piece, 30, drawPieceIcon);
  return esVisual(step) ? el('span', { className: 'type-glyph is-visual' }, icon('layers')) : typeGlyph(step.tipo);
}

export function renderSteps(list, { project, selected, broken, select, change }) {
  const steps = project.secuencia.pasos;
  replaceKeepingFocus(
    list,
    ...steps.map((step, i) => {
      const on = step.id === selected;
      const bad = broken.has(step.id);
      const main = button('', () => select(step.id), { className: 'step-main' });
      main.dataset.key = `paso-${step.id}`;
      main.setAttribute('aria-current', on ? 'step' : 'false');
      const method = step.tipo === 'colocar' ? (step.verificacion?.metodo === 'camara' ? ' · cámara' : ' · LISTO') : '';
      const drawn = elementosDe(step).length;
      const map = drawn ? ` · ${drawn} ${drawn === 1 ? 'elemento' : 'elementos'}` : '';
      const kind = zonaDe(step) ? 'Visual · cámara' : esVisual(step) ? 'Visual' : `${TYPE_INFO[step.tipo]?.short ?? step.tipo}${method}`;
      main.append(
        el('span', { className: 'step-thumb' }, el('span', { className: 'num', textContent: String(i + 1) }), stepIcon(project, step)),
        el('span', { className: 'what-title', textContent: step.instruccion.texto || '(sin instrucción)' }),
        el('span', { className: bad ? 'what-sub is-bad' : 'what-sub', textContent: bad ? 'Revisa este paso' : `${kind}${map}` }),
      );
      main.title = step.instruccion.texto;
      main.addEventListener('keydown', (e) => {
        if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        e.preventDefault();
        change((p) => moveStep(p, step.id, i + (e.key === 'ArrowUp' ? -1 : 1)));
      });
      const li = el('li', { className: `${on ? 'is-selected' : ''}${bad ? ' is-bad' : ''}`, draggable: true }, main);
      if (on) {
        li.append(el('div', { className: 'step-actions' },
          iconButton('up', 'Subir (Alt + ↑)', () => change((p) => moveStep(p, step.id, i - 1)), { disabled: i === 0 }),
          iconButton('down', 'Bajar (Alt + ↓)', () => change((p) => moveStep(p, step.id, i + 1)), { disabled: i === steps.length - 1 }),
          iconButton('copy', 'Duplicar (Ctrl + D)', () => {
            let id;
            change((p) => (id = duplicateStep(p, step.id)));
            select(id);
          }),
          iconButton('trash', 'Quitar (Supr)', () => {
            let next;
            change((p) => (next = removeStep(p, step.id)));
            select(next);
          }, { className: 'is-danger' }),
        ));
      }
      li.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/stark-paso', step.id);
        li.classList.add('is-dragging');
      });
      li.addEventListener('dragend', () => li.classList.remove('is-dragging'));
      li.addEventListener('dragover', (e) => {
        if (!e.dataTransfer.types.includes('text/stark-paso')) return;
        e.preventDefault();
        li.classList.add('is-drop');
      });
      li.addEventListener('dragleave', () => li.classList.remove('is-drop'));
      li.addEventListener('drop', (e) => {
        li.classList.remove('is-drop');
        const id = e.dataTransfer.getData('text/stark-paso');
        if (!id) return;
        e.preventDefault();
        change((p) => moveStep(p, id, i));
        select(id);
      });
      return li;
    }),
  );
}

export function renderAdd(container, { selected, select, change }) {
  container.replaceChildren(
    ...Object.entries(STEP_TYPES).map(([tipo]) => {
      const info = TYPE_INFO[tipo];
      const b = button('', () => {
        let id;
        change((p) => (id = addStep(p, tipo, selected())));
        container.closest('details').open = false;
        select(id);
      }, { className: 'add-card' });
      b.append(typeGlyph(tipo), el('span', {}, el('strong', { textContent: info.title }), el('small', { textContent: info.sub })));
      return b;
    }),
  );
}
