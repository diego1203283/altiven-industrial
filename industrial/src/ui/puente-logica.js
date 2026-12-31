// Lógica pura del puente estación ↔ central (sin DOM ni red): qué registros subir, cola
// idempotente, órdenes locales y validación de controles. Probada en pruebas/puente.mjs.

export const ROLES = ['operador', 'ingeniero', 'supervisor', 'admin'];
export const CONTROL_TIPOS = ['codigo', 'par', 'plc', 'profundidad', 'vision', 'luz'];
const UNIT = { par: 'Nm', profundidad: 'mm' };

// Solo unidades nuevas, cerradas, de producción y de esta estación; nunca las previas a la asociación.
export function pendingRuns(records, { desde, estacion, enviados }) {
  return records.filter((r) => r && r.id && r.fin && r.estado !== 'en curso'
    && (r.entorno ?? (r.origen === 'simulado' ? 'prueba' : null)) === 'produccion'
    && r.origen !== 'simulado'
    && (r.inicio ?? 0) >= desde
    && (!r.estacion || !estacion || r.estacion === estacion)
    && !enviados.has(r.id));
}

// Cola durable: un elemento por id. Reencolar el mismo id no duplica.
export function enqueue(queue, record) {
  if (queue.some((q) => q.id === record.id)) return queue;
  return [...queue, { id: record.id, record, intentos: 0, error: '' }];
}
export function backoffMs(intentos) { return Math.min(60000, 2000 * 2 ** Math.max(0, intentos - 1)); }

// Valida paso.control según el contrato común.
export function controlProblems(c) {
  if (!c) return [];
  const out = [];
  if (!CONTROL_TIPOS.includes(c.tipo)) out.push(`Tipo de control desconocido: ${c.tipo}`);
  if (!c.dispositivo) out.push('Falta el dispositivo del control');
  if (['codigo', 'plc', 'luz'].includes(c.tipo) && (c.esperado ?? '') === '') out.push('Falta el valor esperado');
  if (['par', 'profundidad'].includes(c.tipo) && !(Number.isFinite(c.min) && Number.isFinite(c.max) && c.min <= c.max)) out.push(`El control de ${c.tipo} necesita mínimo y máximo`);
  if (c.tipo === 'vision' && (!c.esperado || !(c.min >= 0 && c.min <= 1))) out.push('Visión necesita etiqueta esperada y confianza 0..1');
  return out;
}
export function describeControl(c) {
  if (!c) return '';
  if (UNIT[c.tipo]) return `${c.tipo} ${c.min}–${c.max} ${UNIT[c.tipo]} · ${c.dispositivo}`;
  if (c.tipo === 'vision') return `visión «${c.esperado}» ≥ ${Math.round(c.min * 100)}% · ${c.dispositivo}`;
  return `${c.tipo} = ${c.esperado} · ${c.dispositivo}${c.zona ? ` · ${c.zona}` : ''}`;
}

// Evidencia de un escaneo USB (teclado). Solo aplica a controles 'codigo'.
export function scanEvidence(state, valor, eventoId) {
  const c = state?.control;
  if (!c || c.tipo !== 'codigo') return null;
  return { unitId: state.unitId, index: state.index, tipo: 'codigo', dispositivo: c.dispositivo, valor: String(valor).trim(), zona: c.zona, eventoId };
}
// Datos de prueba: solo en simulación y nunca para par/profundidad sin medición declarada como simulada.
export function simulatedEvidence(state, eventoId) {
  const c = state?.control;
  if (!c || state.mode !== 'simulado' || state.entorno === 'produccion') return null;
  const valor = UNIT[c.tipo] ? (c.min + c.max) / 2 : c.esperado;
  return { unitId: state.unitId, index: state.index, tipo: c.tipo, dispositivo: c.dispositivo, valor, zona: c.zona, confianza: c.tipo === 'vision' ? Math.max(c.min, 0.99) : undefined, simulado: true, eventoId };
}

export function targetBody(state, activo) {
  return { unitId: state?.unitId ?? null, index: state?.index ?? null, pasoId: state?.pasoId ?? null, control: state?.control ?? null, activo: Boolean(activo && state?.control), entorno: state?.entorno ?? 'prueba', modo: state?.mode ?? 'camara' };
}
export const targetKey = (b) => JSON.stringify(b);

// Estado reducido para POST status: sin imágenes, manos ni detalle de pasos.
export function reducedStatus(s) {
  if (!s) return { conectada: false };
  return { conectada: true, fase: s.phase, producto: s.producto, secuenciaId: s.secuenciaId ?? null, version: Number.isInteger(s.version) ? s.version : null, projectKey: s.projectKey, variante: s.variante ?? null, entorno: s.entorno ?? 'prueba', modo: s.mode, unitId: s.unitId, index: s.index, total: s.pasos?.length ?? 0, controlPending: Boolean(s.controlPending), error: s.error || '', orden: s.orden || '' };
}

// Órdenes locales desde CSV (cabecera id,serie,variante,secuenciaId,version,cantidad) o JSON.
export function parseOrders(text) {
  const t = String(text).trim();
  let rows;
  if (t.startsWith('[') || t.startsWith('{')) {
    const data = JSON.parse(t);
    rows = Array.isArray(data) ? data : data.orders ?? [];
  } else {
    const lines = t.split(/\r?\n/).filter(Boolean);
    const sep = lines[0]?.includes(';') ? ';' : ',';
    const head = lines.shift()?.split(sep).map((h) => h.trim()) ?? [];
    rows = lines.map((l) => Object.fromEntries(l.split(sep).map((v, i) => [head[i], v.trim()])));
  }
  return rows.map((o) => ({ id: String(o.id ?? ''), serie: String(o.serie ?? ''), variante: o.variante ? String(o.variante) : null, secuenciaId: String(o.secuenciaId ?? ''), version: String(o.version ?? ''), cantidad: Number(o.cantidad) || 1 }))
    .filter((o) => o.id && o.secuenciaId && o.version);
}

// ¿Se puede desplegar este proyecto para esta orden en esta mesa?
// local: el proyecto viene de este navegador y la aprobación se comprueba aquí; de la central,
// solo se asigna lo publicado (y aprobado si lo exige).
export function deployProblem(project, order, mesa, { local = false } = {}) {
  if (!project) return 'La central no devolvió proyecto para esta estación';
  const s = project.secuencia;
  if (s.id !== order.secuenciaId || String(s.version) !== String(order.version)) return `La asignación es ${s.id} v${s.version}, la orden pide ${order.secuenciaId} v${order.version}`;
  if (s.estado !== 'publicada') return 'Solo se despliega una versión publicada';
  if (local && s.requiereAprobacion && !s.aprobacion?.aprobo) return 'Esta versión exige aprobación y no la tiene';
  if (order.variante && !(s.variantes ?? []).some((v) => v.id === order.variante)) return `La variante ${order.variante} no existe en esta versión`;
  if (mesa?.activeUnit) return 'Hay una unidad en curso en la mesa: termínala antes de cambiar';
  return null;
}

// Lecturas del gateway que aún no se mandaron a la mesa (sin repetir eventoId).
export function freshEvidence(list, seen) {
  return list.filter((e) => e?.eventoId && !seen.has(e.eventoId));
}
