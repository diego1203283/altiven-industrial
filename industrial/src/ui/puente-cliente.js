// Cliente de la central opcional (mismo origen, /api/v1, cookie HttpOnly). Opt-in por estación:
// sin asociación guardada no hace ninguna petición. Cola durable en localStorage.

import { enqueue, backoffMs, pendingRuns, reducedStatus, targetBody, targetKey } from './puente-logica.js';

const KEY = 'stark.industrial.central';
const MESA_MS = 5000; // sin state de la mesa durante este tiempo, el objetivo se desactiva
const base = () => new URL('/api/v1/', location.origin).href;

export function loadConfig() {
  try { return JSON.parse(localStorage.getItem(KEY)) ?? null; } catch { return null; }
}
export function saveConfig(cfg) { cfg ? localStorage.setItem(KEY, JSON.stringify(cfg)) : localStorage.removeItem(KEY); }
// Cola y enviados van por estación y se leen siempre de localStorage (otra pestaña puede escribirlos).
const read = (k, def) => { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } };
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const queueKey = (id) => `${KEY}.cola:${id}`;
const sentKey = (id) => `${KEY}.enviados:${id}`;
const loadQueue = (id) => read(queueKey(id), []);
const saveQueue = (id, q) => write(queueKey(id), q);
const loadSent = (id) => new Set(read(sentKey(id), []));
const patchItem = (id, runId, patch) => saveQueue(id, loadQueue(id).map((q) => (q.id === runId ? { ...q, ...patch } : q)));
function markSent(id, runId) {
  write(sentKey(id), [...loadSent(id).add(runId)].slice(-5000));
  saveQueue(id, loadQueue(id).filter((q) => q.id !== runId));
}
// Asignaciones: periodos [desde, hasta) de cada estación. Una unidad es de la estación en la que empezó.
const PERIODS = `${KEY}.asignaciones`;
const closePeriods = (hasta) => write(PERIODS, read(PERIODS, []).map((p) => (p.hasta == null ? { ...p, hasta } : p)));
const openPeriod = (c) => write(PERIODS, [...read(PERIODS, []), { estacionId: c.estacionId, estacionNombre: c.estacionNombre, desde: c.desde, hasta: null }]);
const owned = (records, p, enviados) => pendingRuns(records, { desde: p.desde, estacion: p.estacionNombre, enviados }).filter((r) => p.hasta == null || (r.inicio ?? 0) < p.hasta);
// Formato anterior (cola única): solo pasa lo atribuible a la asociación vigente; el resto se queda
// en la clave antigua. Los «enviados» antiguos no se heredan: podían incluir conflictos 409.
function migrate(c) {
  if (!c || read(PERIODS, []).some((p) => p.hasta == null && p.estacionId === c.estacionId && p.desde === c.desde)) return;
  closePeriods(c.desde); openPeriod(c);
  const old = read(`${KEY}.cola`, []);
  const mine = new Set(owned(old.map((q) => q.record), { ...c, hasta: null }, new Set()).map((r) => r.id));
  if (!mine.size) return;
  let q = loadQueue(c.estacionId);
  for (const item of old) if (mine.has(item.id)) q = enqueue(q, item.record);
  saveQueue(c.estacionId, q);
  write(`${KEY}.cola`, old.filter((item) => !mine.has(item.id)));
}

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(new URL(path, base()), { method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch { const e = new Error('Sin red: no llego a la central.'); e.kind = 'red'; throw e; }
  if (res.status === 404 && path === 'session') { const e = new Error('Esta copia es estática: no hay central en este servidor.'); e.kind = 'estatico'; throw e; }
  if (res.status === 401 || res.status === 403) { const e = new Error('Sin sesión válida en la central. Entra desde la central y vuelve.'); e.kind = 'sesion'; throw e; }
  if (!res.ok) { const detail = await res.json().catch(() => null); const e = new Error(detail?.error?.mensaje ?? `La central respondió ${res.status}`); e.codigo = detail?.error?.codigo; e.kind = 'http'; e.status = res.status; throw e; }
  return res.status === 204 ? null : res.json();
}
export const centralUrl = () => new URL('../../central/', import.meta.url).href;

// Bridge: estado de conexión, cola y objetivo del gateway. onChange(snapshot) para la UI.
export function createBridge({ listRuns, onChange = () => {} }) {
  let cfg = loadConfig();
  migrate(cfg);
  let user = null, error = '', online = false, timer = null, lastTarget = null, lastStatus = 0, mesa = null;
  let flushing = null; // asociación cuya cola se está enviando
  let forced = new Set(); // conflictos que la persona pidió reintentar (una vez)
  // Toda petición fija su asociación (c) al salir: la respuesta nunca se aplica a otra estación.
  const st = (c, p) => `stations/${encodeURIComponent(c.estacionId)}/${p}`;
  function setConfig(next) {
    clearInterval(beat); clearTimeout(timer);
    lastTarget = null; lastStatus = 0; error = ''; forced = new Set(); cfg = next;
  }
  // Otra pestaña pudo cambiar la asociación.
  function sync() {
    const saved = loadConfig();
    if (JSON.stringify(saved) === JSON.stringify(cfg)) return;
    setConfig(saved); migrate(cfg); emit();
  }
  async function ask(p) {
    const c = cfg;
    if (!c) throw new Error('Estación sin asociar a la central.');
    const out = await api(st(c, p));
    if (cfg !== c) throw new Error('La estación cambió durante la consulta: respuesta descartada.');
    return out;
  }
  const emit = () => { const snap = snapshot(); onChange(snap); globalThis.dispatchEvent?.(new CustomEvent('stark-central', { detail: snap })); };
  const snapshot = () => ({ cfg, user, error, online, cola: cfg ? loadQueue(cfg.estacionId).map(({ id, intentos, error: e, conflicto }) => ({ id, intentos, error: e, conflicto: Boolean(conflicto) })) : [] });

  async function checkSession() {
    try { user = (await api('session')).user; error = user ? '' : 'No hay sesión: entra en la central.'; online = Boolean(user); }
    catch (e) { user = null; online = false; error = e.message; }
    emit(); return user;
  }
  // Reparte las unidades cerradas en la cola de la estación donde empezaron.
  async function collect() {
    const records = await listRuns();
    for (const p of read(PERIODS, [])) {
      const before = loadQueue(p.estacionId);
      const q = owned(records, p, loadSent(p.estacionId)).reduce(enqueue, before);
      if (q !== before) saveQueue(p.estacionId, q);
    }
  }
  async function scan() {
    sync();
    if (!cfg) return;
    await collect();
    emit(); flush().catch(console.error);
  }
  async function flush() {
    sync();
    const c = cfg;
    if (!c || !online || flushing === c) return;
    flushing = c;
    clearTimeout(timer);
    const id = c.estacionId, tried = new Set();
    try {
      while (cfg === c) {
        const item = loadQueue(id).find((q) => forced.has(q.id) || (!q.conflicto && !tried.has(q.id)));
        if (!item) break;
        tried.add(item.id); forced.delete(item.id);
        try {
          await api(st(c, 'runs'), { method: 'POST', body: item.record });
          markSent(id, item.id);
        } catch (e) {
          const intentos = item.intentos + 1;
          // 409: la central tiene otro contenido con ese id. Sigue pendiente, marcada, y solo se
          // reintenta a petición de la persona (retry).
          if (e.status === 409) {
            const aviso = 'Conflicto: la central ya tiene otra unidad con ese id';
            patchItem(id, item.id, { intentos, conflicto: true, error: aviso });
            if (cfg === c) error = `Unidad ${item.id}: ${aviso}`;
            continue;
          }
          patchItem(id, item.id, item.conflicto ? { intentos } : { intentos, error: e.message });
          if (e.status === 422) continue; // rechazada: se conserva y no bloquea las demás
          if (cfg !== c) break;
          if (e.kind === 'red') online = false;
          error = e.message;
          forced.clear();
          timer = setTimeout(() => flush().catch(console.error), backoffMs(intentos));
          break;
        }
      }
    } finally { if (flushing === c) flushing = null; }
    emit();
  }
  // Cada cambio se publica; mientras un control está activo, se repite cada 2 s (latido: la
  // central lo caduca a los 15 s si la estación deja de dar señal).
  let beatAt = 0, beat = null, mesaAt = 0; // mesaAt: último state recibido
  async function pushTarget(state, activo, c = cfg) {
    if (!c) return;
    const body = targetBody(state, activo && online);
    const k = targetKey(body);
    if (k === lastTarget && !(body.activo && Date.now() - beatAt >= 2000)) return;
    lastTarget = k; beatAt = Date.now();
    clearInterval(beat);
    const send = () => api(st(c, 'target'), { method: 'POST', body });
    if (body.activo) beat = setInterval(() => {
      if (cfg !== c || lastTarget !== k) return;
      // Mesa perdida sin 'bye': se apaga el objetivo y no hay latido hasta el próximo state.
      if (Date.now() - mesaAt >= MESA_MS) { pushTarget(mesa, false); return; }
      if (Date.now() - beatAt >= 2000) { beatAt = Date.now(); send().catch(() => {}); }
    }, 500);
    try { await send(); } catch (e) { if (cfg === c) { lastTarget = null; error = e.message; emit(); } }
  }
  // Suelta la asociación vigente: apaga su objetivo y cierra su periodo. Su cola queda guardada.
  function release(next) {
    const off = cfg ? pushTarget(mesa, false) : null;
    closePeriods(next?.desde ?? Date.now());
    setConfig(next); saveConfig(next);
    if (next) openPeriod(next);
    return off;
  }
  globalThis.addEventListener?.('storage', (e) => { if (e.key === KEY || e.key === null) sync(); });
  return {
    get config() { return cfg; }, get user() { return user; }, get online() { return online; },
    checkSession,
    async associate(estacionId, estacionNombre) {
      release({ estacionId, estacionNombre: estacionNombre || null, desde: Date.now() });
      await checkSession();
      if (online) scan().catch(console.error); // lo que quedó pendiente de esta estación
    },
    async dissociate() { const off = release(null); online = false; emit(); await off; },
    onMesa(state) {
      mesa = state;
      if (state) mesaAt = Date.now();
      if (!cfg) return;
      if (!online) return;
      pushTarget(state, Boolean(state?.control) && Boolean(state?.controlPending));
      if (Date.now() - lastStatus > 3000) { lastStatus = Date.now(); api(st(cfg, 'status'), { method: 'POST', body: reducedStatus(state) }).catch(() => {}); }
    },
    onRun: scan,
    onBye() { mesa = null; clearInterval(beat); if (cfg) { lastTarget = null; pushTarget(null, false); api(st(cfg, 'status'), { method: 'POST', body: reducedStatus(null) }).catch(() => {}); } },
    async retry() {
      sync();
      const c = cfg;
      if (c) saveQueue(c.estacionId, loadQueue(c.estacionId).map((q) => ({ ...q, intentos: 0 })));
      await checkSession();
      if (c && cfg === c && online) { error = ''; forced = new Set(loadQueue(c.estacionId).filter((q) => q.conflicto).map((q) => q.id)); }
      return scan();
    },
    async orders() { return (await ask('orders')).orders ?? []; },
    async project() { return (await ask('project')).project; },
    async evidence(unitId, index) {
      const list = (await ask(`evidence?unitId=${encodeURIComponent(unitId)}&index=${index}`)).evidencias ?? [];
      return list.map(({ recibida, ...e }) => e); // la mesa solo admite los campos del contrato
    },
    deactivate() { clearInterval(beat); lastTarget = null; return pushTarget(mesa, false); },
  };
}
