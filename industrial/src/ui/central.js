// Estación conectada (opt-in). Lo incluye operador.html; usa los anclajes #connect-station
// (abre el diálogo) y #control-panel (controles del paso). Sin asociación no habla con la red.

import { openChannel } from '../canal.js';
import { listRuns } from '../almacen/almacen.js';
import { createBridge } from './puente-cliente.js';
import { openStationDialog, onMesaState } from './puente-dialogo.js';
import { mountControlPanel } from './puente-control.js';

const channel = openChannel(onMessage);
export const bridge = createBridge({ listRuns });
let mesa = null;
const panel = mountControlPanel({ bridge, channel, getState: () => mesa });

function onMessage(msg) {
  if (msg.type === 'state') { mesa = msg; onMesaState(msg, channel); bridge.onMesa(msg); panel.update(msg); }
  if (msg.type === 'command-result') panel.result(msg);
  if (msg.type === 'run') bridge.onRun().catch(console.error);
  if (msg.type === 'bye') { mesa = null; bridge.onBye(); panel.update(null); }
}

function wire() {
  document.getElementById('connect-station')?.addEventListener('click', () => openStationDialog({ bridge, channel, getState: () => mesa }));
}
document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', wire) : wire();
window.addEventListener('offline', () => bridge.deactivate().catch(() => {}));
window.addEventListener('pagehide', () => { if (bridge.config) navigator.sendBeacon?.(`/api/v1/stations/${encodeURIComponent(bridge.config.estacionId)}/target`, new Blob([JSON.stringify({ activo: false })], { type: 'application/json' })); });
if (bridge.config) bridge.checkSession().then(() => bridge.onRun()).catch(() => {});
// Estilos del panel y del diálogo (operador.html no enlaza planta.css).
if (!document.querySelector('link[data-puente]')) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('../../css/planta.css', import.meta.url).href;
  link.dataset.puente = ''; // dataset es de solo lectura: no se puede asignar entero
  document.head.append(link);
}
