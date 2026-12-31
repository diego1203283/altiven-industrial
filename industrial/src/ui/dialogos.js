// Diálogos modales con <dialog>: atrapan el foco, se cierran con Esc y devuelven el foco
// al botón que los abrió.

import { el } from './dom.js';
import { icon } from './iconos.js';

// Pregunta antes de algo que no se puede deshacer. Devuelve true si la persona confirma.
export function confirmDialog({ title, text, confirm = 'Confirmar', cancel = 'Cancelar', danger = false }) {
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const ok = el('button', { type: 'button', className: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, textContent: confirm });
    const no = el('button', { type: 'button', className: 'btn btn-secondary', textContent: cancel });
    const dialog = el(
      'dialog',
      { className: 'modal modal-confirm' },
      el('div', { className: 'modal-body' },
        el('span', { className: `modal-badge${danger ? ' is-danger' : ''}`, innerHTML: icon(danger ? 'warning' : 'info', 22) }),
        el('h2', { className: 'modal-title', textContent: title }),
        el('p', { className: 'modal-text', textContent: text })),
      el('div', { className: 'modal-actions' }, no, ok),
    );
    let answer = false;
    ok.addEventListener('click', () => {
      answer = true;
      dialog.close();
    });
    no.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (opener?.isConnected) opener.focus?.();
      resolve(answer);
    });
    document.body.append(dialog);
    dialog.showModal();
    no.focus();
  });
}

// Abre un <dialog> que ya está en la página. Cierra al hacer clic fuera del contenido.
export function openDialog(dialog) {
  if (dialog.open) return;
  const opener = document.activeElement;
  dialog.showModal();
  if (!dialog.dataset.wired) {
    dialog.dataset.wired = '1';
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });
    for (const b of dialog.querySelectorAll('[data-close]')) b.addEventListener('click', () => dialog.close());
  }
  dialog.addEventListener('close', () => opener?.isConnected && opener.focus?.(), { once: true });
}
