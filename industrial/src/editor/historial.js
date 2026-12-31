// Deshacer y rehacer: guarda copias completas del proyecto. Los cambios seguidos con la
// misma clave (escribir en un campo, arrastrar) cuentan como un solo paso.

export function createHistory(initial, { limit = 200, joinMs = 1000, now = () => Date.now() } = {}) {
  let past = [];
  let future = [];
  let current = initial;
  let lastKey = null;
  let lastAt = 0;

  return {
    get current() {
      return current;
    },
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    push(next, key = null) {
      const t = now();
      const joins = key !== null && key === lastKey && t - lastAt < joinMs;
      if (!joins) past = [...past, current].slice(-limit);
      current = next;
      future = [];
      lastKey = key;
      lastAt = t;
    },
    // Termina el grupo: el siguiente cambio es un paso aparte aunque tenga la misma clave.
    seal() {
      lastKey = null;
    },
    undo() {
      if (!past.length) return false;
      future.push(current);
      current = past.pop();
      lastKey = null;
      return true;
    },
    redo() {
      if (!future.length) return false;
      past.push(current);
      current = future.pop();
      lastKey = null;
      return true;
    },
    reset(project) {
      past = [];
      future = [];
      current = project;
      lastKey = null;
    },
  };
}
