// planta.html: conectores, herramientas y sensores, estado y fallos, órdenes locales/central.
// No acciona hardware: muestra lo que declara el paso y lo que dice la mesa.

import { el } from './dom.js';
import { openChannel } from '../canal.js';
import { listRuns } from '../almacen/almacen.js';
import { createBridge, centralUrl } from './puente-cliente.js';
import { parseOrders, describeControl, controlProblems } from './puente-logica.js';
import { deployOrder, openStationDialog, onMesaState } from './puente-dialogo.js';

const $ = (id) => document.getElementById(id);
const say = (t) => { $('pl-msg').textContent = t; };
let mesa = null;
const bridge = createBridge({ listRuns, onChange: renderConn });
const channel = openChannel((m) => {
  if (m.type === 'state') { mesa = m; onMesaState(m, channel); bridge.onMesa(m); renderMesa(); }
  if (m.type === 'run') bridge.onRun().catch(() => {});
  if (m.type === 'bye') { mesa = null; bridge.onBye(); renderMesa(); }
});
channel.send('hello', { sync: true });

function renderConn(s = {}) {
  const cfg = bridge.config;
  $('pl-conn').textContent = !cfg ? 'Local, sin central (conexión desactivada).'
    : `Estación ${cfg.estacionId} · ${bridge.user ? `${bridge.user.nombre} (${bridge.user.rol})` : 'sin sesión'} · cola ${s.cola?.length ?? 0}`;
  const faults = [s.error, ...(s.cola ?? []).filter((q) => q.error).map((q) => `${q.id}: ${q.error} (${q.intentos} intentos)`)].filter(Boolean);
  $('pl-faults').replaceChildren(...(faults.length ? faults : ['Sin fallos.']).map((t) => el('li', { textContent: t })));
}
function renderMesa() {
  $('pl-mesa').textContent = !mesa ? 'La mesa no está abierta en este navegador.'
    : `${mesa.stationName} · ${mesa.producto} v${mesa.version} · ${mesa.mode} · ${mesa.entorno ?? 'prueba'} · paso ${mesa.index + 1}/${mesa.pasos?.length ?? 0}${mesa.error ? ` · ${mesa.error}` : ''}`;
  const c = mesa?.control;
  $('pl-devices').replaceChildren(c
    ? el('tr', {}, ...[c.dispositivo, c.tipo, describeControl(c), controlProblems(c).join('; ') || (mesa.controlPending ? 'esperando lectura' : 'cumplido')].map((t) => el('td', { textContent: t })))
    : el('tr', {}, el('td', { colSpan: 4, textContent: 'El paso en curso no declara herramienta ni sensor.' })));
}
function renderOrders(orders, local) {
  $('pl-orders').replaceChildren(...orders.map((o) => {
    const b = el('button', { type: 'button', className: 'btn btn-secondary', textContent: 'Desplegar' });
    b.addEventListener('click', () => deployOrder({ bridge, channel, getState: () => mesa, order: o, local }).then((k) => say(`Orden ${o.id}: cargada ${k}.`)).catch((e) => say(e.message)));
    return el('tr', {}, ...[o.id, o.serie, o.secuenciaId, o.version, o.variante ?? '—', o.cantidad].map((t) => el('td', { textContent: String(t) })), el('td', {}, b));
  }));
}
$('pl-file').addEventListener('change', async (e) => {
  try { renderOrders(parseOrders(await e.target.files[0].text()), true); say(''); } catch (err) { say(`Archivo no válido: ${err.message}`); }
});
$('pl-central-orders').addEventListener('click', () => bridge.orders().then((o) => renderOrders(o, false)).catch((e) => say(e.message)));
$('pl-connect').addEventListener('click', () => openStationDialog({ bridge, channel, getState: () => mesa }));
$('pl-retry').addEventListener('click', () => bridge.retry().catch((e) => say(e.message)));
$('pl-central').href = centralUrl();
renderConn(); renderMesa();
if (bridge.config) bridge.checkSession().catch(() => {});
