// Conservación del historial: cuánto tiempo y cuántas unidades se guardan. Sin DOM.
//
// reglas: { dias: número|null, unidades: número|null }   (null = sin límite)
// Nunca se borra una unidad en curso. Con las dos reglas se borra lo que rompa cualquiera.

export const NO_LIMIT = { dias: null, unidades: null };

export function cleanRules(raw) {
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 1 ? Math.floor(Number(v)) : null);
  return { dias: num(raw?.dias), unidades: num(raw?.unidades) };
}

const when = (r) => r.fin ?? r.inicio ?? 0;

// ids de los registros que sobran.
export function expiredRuns(records, rules, now = Date.now()) {
  const { dias, unidades } = cleanRules(rules);
  const closed = records.filter((r) => r.estado !== 'en curso').sort((a, b) => when(b) - when(a));
  const drop = new Set();
  if (dias) for (const r of closed) if (when(r) && now - when(r) > dias * 86400000) drop.add(r.id);
  if (unidades) closed.slice(unidades).forEach((r) => drop.add(r.id));
  return [...drop];
}
