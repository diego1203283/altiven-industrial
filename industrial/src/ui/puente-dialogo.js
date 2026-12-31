// Diálogo "Conectar estación": asociar con la central, sesión, órdenes (central o archivo local)
// y despliegue de la asignación aprobada vía saveProject sin pisar una unidad en curso.

import { el } from './dom.js';
import { saveProject, listProjects } from '../almacen/almacen.js';
import { versionKey } from '../dominio/modelo.js';
import { centralUrl } from './puente-cliente.js';
import { parseOrders, deployProblem } from './puente-logica.js';

// Orden esperando a que una mesa recién abierta confirme el proyecto en producción.
let pending = null;
export function onMesaState(state, channel) {
  if (!pending || !state || state.projectKey !== pending.key || state.entorno !== 'produccion') return;
  if (state.activeUnit) return;
  channel.send('command', { name: 'unit', to: state.instance, serie: pending.serie, orden: pending.orden, operador: state.operador ?? '', variante: pending.variante ?? state.variante });
  pending = null;
}

export async function deployOrder({ bridge, channel, getState, order, local }) {
  const mesa = getState();
  const project = local
    ? (await listProjects()).find((p) => p.secuencia.id === order.secuenciaId && String(p.secuencia.version) === String(order.version))
    : await bridge.project();
  const problem = deployProblem(project, order, mesa, { local });
  if (problem) throw new Error(problem);
  if (!local) await saveProject(project, { activate: false });
  const key = versionKey(project);
  if (mesa) {
    channel.send('command', { name: 'load', to: mesa.instance, key, ...(order.variante && { variante: order.variante }), entorno: 'produccion', orden: order.id, serie: order.serie });
  } else {
    // Sin mesa abierta: se abre en producción y la orden y la serie van solo al state confirmado.
    pending = { key, variante: order.variante, orden: order.id, serie: order.serie };
    const q = new URLSearchParams({ proyecto: key, ...(order.variante && { variante: order.variante }) });
    window.open(`mesa.html?produccion&${q}`, 'stark-industrial-mesa');
  }
  return key;
}

export function openStationDialog({ bridge, channel, getState }) {
  const opener = document.activeElement;
  const status = el('p', { className: 'modal-text', role: 'status' });
  const idIn = el('input', { type: 'text', placeholder: 'ID de estación (ej. L1-E3)', value: bridge.config?.estacionId ?? '' });
  const nameIn = el('input', { type: 'text', placeholder: 'Nombre de la mesa (opcional)', value: bridge.config?.estacionNombre ?? getState()?.stationName ?? '' });
  const link = el('a', { href: centralUrl(), target: '_blank', rel: 'noopener', textContent: 'Entrar o darse de alta en la central' });
  const btnAssoc = el('button', { type: 'button', className: 'btn btn-primary', textContent: 'Conectar' });
  const btnOff = el('button', { type: 'button', className: 'btn btn-secondary', textContent: 'Desconectar' });
  const btnRetry = el('button', { type: 'button', className: 'btn btn-secondary', textContent: 'Reintentar envíos' });
  const btnOrders = el('button', { type: 'button', className: 'btn btn-secondary', textContent: 'Órdenes de la central' });
  const file = el('input', { type: 'file', accept: '.csv,.json,text/csv,application/json' });
  const list = el('ul', { className: 'cp-orders' });
  const close = el('button', { type: 'button', className: 'btn btn-secondary', textContent: 'Cerrar' });
  const dialog = el('dialog', { className: 'modal' },
    el('div', { className: 'modal-body' },
      el('h2', { className: 'modal-title', textContent: 'Estación conectada (opcional)' }),
      el('p', { className: 'modal-text', textContent: 'Sin conectar, todo sigue local. Conectada, sube solo las unidades nuevas de producción de esta mesa.' }),
      idIn, nameIn, el('div', { className: 'btn-row' }, btnAssoc, btnOff, btnRetry), link, status,
      el('h3', { textContent: 'Órdenes' }), el('div', { className: 'btn-row' }, btnOrders, el('label', {}, 'Importar CSV/JSON local ', file)), list),
    el('div', { className: 'modal-actions' }, close));

  const show = (s = {}) => {
    const cfg = bridge.config;
    btnOff.hidden = btnRetry.hidden = btnOrders.hidden = !cfg;
    status.textContent = !cfg ? 'Sin conectar.' : `${cfg.estacionId} · ${bridge.user ? `${bridge.user.nombre} (${bridge.user.rol})` : 'sin sesión'}${s.cola?.length ? ` · ${s.cola.length} en cola` : ''}${s.error ? ` · ${s.error}` : ''}`;
  };
  const onChange = (e) => show(e.detail);
  window.addEventListener('stark-central', onChange);
  const fail = (e) => { status.textContent = e.message; };

  function renderOrders(orders, local) {
    list.replaceChildren(...orders.map((o) => {
      const b = el('button', { type: 'button', className: 'btn btn-secondary', textContent: 'Desplegar' });
      b.addEventListener('click', () => deployOrder({ bridge, channel, getState, order: o, local })
        .then((k) => { status.textContent = `Cargada ${k}${o.variante ? ` · variante ${o.variante}` : ''} en producción para la orden ${o.id}.`; }).catch(fail));
      return el('li', {}, `${o.id} · ${o.secuenciaId} v${o.version}${o.variante ? ` · ${o.variante}` : ''} · ×${o.cantidad} `, b);
    }));
    if (!orders.length) list.replaceChildren(el('li', { textContent: 'No hay órdenes.' }));
  }
  btnAssoc.addEventListener('click', () => { if (!idIn.value.trim()) return fail(new Error('Escribe el ID de estación.')); bridge.associate(idIn.value.trim(), nameIn.value.trim()).then(() => show()).catch(fail); });
  btnOff.addEventListener('click', () => bridge.dissociate().then(() => show()));
  btnRetry.addEventListener('click', () => bridge.retry().catch(fail));
  btnOrders.addEventListener('click', () => bridge.orders().then((o) => renderOrders(o, false)).catch(fail));
  file.addEventListener('change', async () => { try { renderOrders(parseOrders(await file.files[0].text()), true); } catch (e) { fail(new Error(`Archivo de órdenes no válido: ${e.message}`)); } });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { window.removeEventListener('stark-central', onChange); dialog.remove(); opener?.focus?.(); });
  document.body.append(dialog);
  dialog.showModal();
  show();
  if (bridge.config) bridge.checkSession();
  return dialog;
}
