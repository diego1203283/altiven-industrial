// #control-panel: control adicional del paso. Lector USB (actúa como teclado) para 'codigo',
// lectura de evidencias del gateway local para el resto, y datos de prueba solo en simulación.

import { el } from './dom.js';
import { describeControl, scanEvidence, simulatedEvidence, freshEvidence } from './puente-logica.js';

export function mountControlPanel({ bridge, channel, getState }) {
  const root = () => document.getElementById('control-panel');
  const seen = new Set();
  let built = false, title, info, scan, msgEl, retry, sim, last = null;
  const id = () => crypto.randomUUID();
  const send = (evidencia) => {
    const s = getState();
    channel.send('command', { name: 'evidence', to: s.instance, unitId: evidencia.unitId, index: evidencia.index, evidencia });
    msgEl.textContent = `Enviado ${evidencia.tipo}: ${evidencia.valor}. Espera la respuesta de la mesa.`;
  };
  function build(node) {
    title = el('strong', { textContent: 'Control del paso' });
    info = el('p', { className: 'cp-info' });
    scan = el('input', { type: 'text', className: 'cp-scan', placeholder: 'Escanea el código (lector USB)', autocomplete: 'off' });
    scan.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !scan.value.trim()) return;
      const ev = scanEvidence(getState(), scan.value, id());
      scan.value = '';
      if (ev) send(ev); else msgEl.textContent = 'Este paso no pide un código.';
    });
    msgEl = el('p', { className: 'cp-msg', role: 'status' });
    retry = el('button', { type: 'button', className: 'btn btn-secondary', textContent: 'Reintentar lectura' });
    retry.addEventListener('click', poll);
    sim = el('button', { type: 'button', className: 'btn btn-secondary', textContent: 'Inyectar dato de prueba (simulación)' });
    sim.addEventListener('click', () => { const ev = simulatedEvidence(getState(), id()); if (ev) send(ev); });
    node.append(title, info, scan, el('div', { className: 'btn-row' }, retry, sim), msgEl);
    built = true;
  }
  async function poll() {
    const s = getState();
    if (!s?.control || s.control.tipo === 'codigo') return;
    if (!bridge.config) { msgEl.textContent = 'Este control lo lee un dispositivo externo: conecta la estación a la central (Ajustes) o usa simulación.'; return; }
    try {
      const list = await bridge.evidence(s.unitId, s.index);
      if (!list.length) { msgEl.textContent = 'Aún no hay lectura del dispositivo. Haz la operación y reintenta.'; return; }
      const fresh = freshEvidence(list, seen);
      if (!fresh.length) { msgEl.textContent = 'Sin lecturas nuevas: la última ya se mandó a la mesa.'; return; }
      for (const ev of fresh) { seen.add(ev.eventoId); send({ ...ev, unitId: s.unitId, index: s.index }); }
    } catch (e) { msgEl.textContent = e.message; }
  }
  return {
    // Respuesta de la mesa a 'evidence': ella decide si la lectura cumple.
    result(r) {
      if (!built || r?.name !== 'evidence') return;
      msgEl.textContent = r.ok ? 'Lectura aceptada por la mesa.' : `La mesa no aceptó la lectura: ${r.mensaje}`;
    },
    update(s) {
      const node = root();
      if (!node) return;
      const show = Boolean(s?.control);
      node.hidden = !show;
      if (!show) return;
      if (!built) build(node);
      const k = `${s.unitId}:${s.index}`;
      if (k !== last) { last = k; msgEl.textContent = ''; if (s.control.tipo !== 'codigo') poll(); }
      info.textContent = `${s.controlPending ? 'Pendiente' : 'Cumplido'} · ${describeControl(s.control)} · estación ${s.stationName ?? ''}${s.entorno === 'produccion' ? ' · producción' : ' · prueba'}`;
      scan.hidden = s.control.tipo !== 'codigo';
      retry.hidden = s.control.tipo === 'codigo';
      sim.hidden = !(s.mode === 'simulado' && s.entorno !== 'produccion');
      if (s.controlPending && !scan.hidden && document.activeElement?.tagName !== 'INPUT') scan.focus();
    },
  };
}
