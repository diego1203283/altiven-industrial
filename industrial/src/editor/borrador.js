// Guardado automático del borrador. Va aparte del almacén de la mesa porque un borrador
// puede estar incompleto y el almacén solo acepta proyectos que se pueden ejecutar.

import { readProject } from './operaciones.js';

const KEY = 'stark.industrial.editor.borrador';

export function loadDraft() {
  try {
    return readProject(JSON.parse(localStorage.getItem(KEY)));
  } catch {
    // Un borrador que ya no se puede leer se aparta: el siguiente guardado no lo pisa.
    try {
      const raw = localStorage.getItem(KEY);
      if (raw && raw !== 'null') localStorage.setItem(`${KEY}.danado`, raw);
    } catch {
      /* sin espacio para la copia */
    }
    return null;
  }
}

// El trabajo que había antes de abrir otro proyecto, por si se cerró sin deshacer. Si no hay
// espacio para los dos, manda el borrador en uso.
const PREVIOUS = `${KEY}.anterior`;
export function savePrevious(project) {
  try {
    localStorage.setItem(PREVIOUS, JSON.stringify(project));
  } catch {
    localStorage.removeItem(PREVIOUS);
  }
}
export function loadPrevious() {
  try {
    return readProject(JSON.parse(localStorage.getItem(PREVIOUS)));
  } catch {
    return null;
  }
}

export function saveDraft(project) {
  const text = JSON.stringify(project);
  for (let tries = 0; tries < 2; tries++) {
    try {
      localStorage.setItem(KEY, text);
      return true;
    } catch {
      localStorage.removeItem(PREVIOUS);
    }
  }
  return false;
}
