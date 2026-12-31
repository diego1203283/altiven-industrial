// Datos del tablero en vivo (estado de la estación, producción de hoy, tiempos de ciclo y
// duración del paso en curso). Sin DOM: se prueba con Node.
//
// state: lo que manda la mesa (o null si no hay mesa). records: los registros guardados.
// selection: null sigue a la mesa; o { origin, entorno, group | secuencia, version, variante }.

import { originOf, environmentOf, groupOf, scopeRuns } from './reporte.js';

const median = (v) => {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Un paso se considera lento cuando pasa de este múltiplo de su tiempo típico (y de 10 s).
export const SLOW_FACTOR = 1.5;

export function buildDashboard(records, state, now = Date.now(), selection = null) {
  const mode = state?.mode ?? null;
  const runs = records.filter((r) => r && Array.isArray(r.pasos));
  // Comparable con la mesa: mismo origen, entorno, secuencia, versión y variante. Sin registros
  // así queda en cero; no se rellena con otros. Una mesa anterior no manda entorno ni versión.
  const ofStation = !state ? [] : runs.filter((r) => (!mode || originOf(r) === mode)
    && environmentOf(r) === environmentOf(state)
    && r.secuenciaId === state.secuenciaId
    && (state.version === undefined || String(r.version) === String(state.version))
    && (r.variante || null) === (state.variante || null));
  // Sin mesa, o si la persona eligió qué ver, una sola combinación: nunca la suma de todas.
  const follows = Boolean(state) && !selection;
  const scope = scopeRuns(runs, selection ?? (state
    ? { origin: mode, entorno: environmentOf(state), secuencia: state.secuenciaId, version: state.version, variante: state.variante || null }
    : {}));
  const same = follows ? ofStation : scope.scoped.filter((r) => groupOf(r) === scope.group);
  const group = scope.groups.find((g) => g.key === scope.group) ?? null;
  const alcance = follows
    ? { sigueMesa: true, origin: mode ?? 'desconocido', entorno: environmentOf(state), producto: state.producto ?? null, version: state.version ?? null, variante: state.variante || null, unidades: same.length }
    : { sigueMesa: false, origin: scope.origin, entorno: scope.entorno, producto: group?.producto ?? null, version: group?.version ?? null, variante: group?.variante ?? null, unidades: same.length };
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const today = same.filter((r) => (r.fin ?? r.inicio ?? 0) >= startOfDay.getTime());
  const done = today.filter((r) => r.estado === 'terminada');
  const clean = done.filter((r) => r.pasos.every((p) => !p.errores?.length && p.resultado !== 'forzado'));
  const perHour = Array(24).fill(0);
  for (const r of done) perHour[new Date(r.fin ?? r.inicio).getHours()] += 1;

  const timed = (list) => list.filter((r) => r.estado === 'terminada' && r.inicio && r.fin).sort((a, b) => a.fin - b.fin);
  const finished = timed(same);
  const cycles = finished.slice(-30).map((r) => (r.fin - r.inicio) / 1000);

  let step = null;
  if (state && state.phase !== 'idle' && state.inicio && state.index < state.pasos.length && !state.demo) {
    const entry = state.pasos[state.index];
    const typical = median(timed(ofStation).map((r) => r.pasos.find((p) => p.id === entry.id)?.ms).filter((ms) => Number.isFinite(ms) && ms > 0).map((ms) => ms / 1000));
    const elapsed = state.pasoDesde ? Math.max(0, (now - state.pasoDesde) / 1000) : null;
    step = {
      numero: state.index + 1, de: state.pasos.length, texto: entry.texto, transcurridoS: elapsed, tipicoS: typical,
      lento: elapsed !== null && typical !== null && elapsed > Math.max(10, typical * SLOW_FACTOR),
    };
  }

  const station = !state ? { texto: 'Mesa desconectada', tono: 'bad' }
    : state.cameraLost ? { texto: 'Se perdió la cámara', tono: 'bad' }
    : state.error ? { texto: state.error, tono: 'warn' }
    : state.phase === 'idle' ? { texto: 'Mesa sin iniciar', tono: 'muted' }
    : state.index >= state.pasos.length ? { texto: 'Unidad terminada', tono: 'ok' }
    : { texto: 'Ensamblando', tono: 'ok' };

  return {
    estacion: { ...station, nombre: state?.stationName ?? null, modo: mode, producto: state?.producto ?? null, variante: state?.variante ?? null },
    hoy: { terminadas: done.length, abandonadas: today.filter((r) => r.estado === 'abandonada').length, sinErroresPct: done.length ? Math.round((100 * clean.length) / done.length) : null, porHora: perHour },
    ciclo: { ultimos: cycles, mediana: median(cycles), ultimo: cycles.at(-1) ?? null },
    paso: step,
    alcance,
    filtros: scope,
  };
}
