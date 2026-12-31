// Ajuste desde el operador. El dibujo izquierdo representa los píxeles del
// proyector y el derecho muestra la cámara original antes de la calibración.
import { button, el } from '../editor/dom.js';
import { FULL_FRAME, frameCorners, moveArea, projectorView, validArea } from '../proyeccion/encuadre.js';

export function pintarArea(ctx, area, w, h, editable) {
  ctx.save();
  const radio = editable ? 23 : Math.max(8, Math.min(w, h) * 0.022);
  ctx.lineWidth = Math.max(3, radio * 0.2);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#54eafa';
  ctx.beginPath();
  for (const [x, y] of area) ctx.lineTo(x * w, y * h);
  ctx.closePath();
  if (editable) {
    ctx.fillStyle = '#54eafa25';
    ctx.fill();
  }
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold ' + Math.round(radio * 1.2) + 'px system-ui';
  area.forEach(([x, y], i) => {
    ctx.fillStyle = i === 0 ? '#dcf253' : '#fff';
    ctx.beginPath();
    ctx.arc(x * w, y * h, radio, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#13161b';
    ctx.fillText(String(i + 1), x * w, y * h);
  });
  ctx.restore();
}

export function abrirArea({ camara, estacion, enviar, alGuardar }) {
  const vista = camara.calibrador.vista;
  const { viewport, id, clave } = vista;
  const esquinas = (frame) => frameCorners(projectorView(estacion(), ...viewport, frame))
    .map((p) => p.map((v) => Math.max(0, Math.min(1, v))));
  const rect = esquinas(FULL_FRAME);
  let area = esquinas(vista.frame);
  let drag = null, espera = null, timeout, raf;
  const solicitud = crypto.randomUUID();
  const margen = 30;
  const w = 940, h = Math.round(w * viewport[1] / viewport[0]);
  const plano = el('canvas', { width: w + 2 * margen, height: h + 2 * margen, tabIndex: 0 });
  plano.setAttribute('aria-label', 'Área del proyector. Arrastra las esquinas o el centro.');
  const original = el('canvas', { width: 960, height: Math.round(960 / camara.proporcion) });
  const g = plano.getContext('2d');
  const video = original.getContext('2d');
  const ayuda = el('p', { className: 'hint', role: 'status', textContent: 'Arrastra cada número hasta que quede sobre la mesa. Arrastra el centro para mover toda el área.' });
  const enviarArea = (puntos, guardar) => enviar('area', { id, clave, area: puntos, guardar });
  const guardar = button('Guardar y calibrar', () => {
    espera = solicitud;
    guardar.disabled = true;
    enviarArea(area, espera);
    timeout = setTimeout(() => {
      espera = null;
      guardar.disabled = false;
      ayuda.textContent = 'La vista no respondió. Revisa que siga abierta en el proyector.';
    }, 3000);
  }, { className: 'btn is-primary' });
  const accion = (texto, fn) => button(texto, fn, { className: 'btn' });
  const titulo = el('h2', { id: 'titulo-area', textContent: 'Delimitar mesa' });
  const dialog = el('dialog', { id: 'area-proyector' }, titulo, ayuda,
    el('div', { className: 'area-vistas' },
      el('section', {}, el('h3', { textContent: 'Proyector · ' + viewport.join(' × ') }), plano),
      el('section', {}, el('h3', { textContent: 'Cámara en vivo' }), original)),
    el('div', { className: 'area-acciones' },
      accion('Reducir', () => cambiar(moveArea(area, 0, 0, 0.85))),
      accion('Ampliar', () => cambiar(moveArea(area, 0, 0, 1.1))),
      accion('Restablecer', () => cambiar(rect)),
      accion('Cancelar', () => dialog.close()), guardar));
  dialog.setAttribute('aria-labelledby', titulo.id);
  document.body.append(dialog);

  function cambiar(nueva) {
    if (espera || !validArea(nueva)) return;
    area = nueva;
    g.fillStyle = '#14161b';
    g.fillRect(0, 0, plano.width, plano.height);
    g.save();
    g.translate(margen, margen);
    g.fillStyle = '#262b35';
    g.fillRect(0, 0, w, h);
    pintarArea(g, area, w, h, true);
    g.restore();
    enviarArea(area);
  }
  function posicion(e) {
    const r = plano.getBoundingClientRect();
    return [((e.clientX - r.left) * plano.width / r.width - margen) / w,
      ((e.clientY - r.top) * plano.height / r.height - margen) / h];
  }
  plano.onpointerdown = (e) => {
    if (drag || espera || e.button !== 0) return;
    const [x, y] = posicion(e);
    const dist = area.map(([a, b]) => Math.hypot((a - x) * w, (b - y) * h));
    const min = Math.min(...dist);
    drag = { x, y, inicio: area, i: min < 45 ? dist.indexOf(min) : -1, id: e.pointerId };
    plano.setPointerCapture(e.pointerId);
  };
  plano.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return;
    const [x, y] = posicion(e);
    const dx = x - drag.x, dy = y - drag.y;
    const limitar = (v) => Math.max(0, Math.min(1, v));
    cambiar(drag.i < 0 ? moveArea(drag.inicio, dx, dy) :
      drag.inicio.map(([a, b], i) => i === drag.i ? [limitar(a + dx), limitar(b + dy)] : [a, b]));
  };
  plano.onlostpointercapture = () => { drag = null; };
  function actualizar() {
    const actual = camara.calibrador.vista;
    if (!camara.activa || actual?.id !== id || actual.clave !== clave) return dialog.close();
    camara.dibujarOriginal(video, original.width, original.height);
    raf = requestAnimationFrame(actualizar);
  }
  const pulso = setInterval(() => { if (!espera) enviarArea(area); }, 1200);
  dialog.onclose = () => {
    clearInterval(pulso);
    clearTimeout(timeout);
    cancelAnimationFrame(raf);
    original.width = 1;
    if (dialog.returnValue !== 'guardado') enviarArea(null);
    dialog.remove();
  };
  dialog.showModal();
  cambiar(area);
  actualizar();
  return (m) => {
    if (!dialog.open || !espera || m.solicitud !== espera || m.vista?.id !== id) return;
    dialog.close('guardado');
    alGuardar();
  };
}
