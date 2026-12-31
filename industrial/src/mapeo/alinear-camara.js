// La persona identifica una cruz a la vez sobre la cámara sin corregir.
// El área del proyector y las posiciones de los dibujos no se modifican.
import { button, el } from '../editor/dom.js';
import { isConvexQuad } from '../../../aplicacion/src/calibration.js';
import { GRID } from '../proyeccion/calibracion.js';

export async function marcarEnCamara({ video, proyectar, mantener, cancelar, signal }) {
  const indices = [0, 2, 8, 6];
  const puntos = [];
  const canvas = el('canvas', { width: video.videoWidth, height: video.videoHeight });
  const g = canvas.getContext('2d');
  const ayuda = el('p', { role: 'status', className: 'hint' });
  const atras = button('Deshacer punto', () => {
    if (lista && puntos.length) {
      puntos.pop();
      mostrar();
    }
  }, { className: 'btn' });
  const dialog = el('dialog', { id: 'alinear-camara' },
    el('h2', { textContent: 'Alinear con 4 clics' }), ayuda, canvas,
    el('div', { className: 'area-acciones' }, atras,
      button('Cancelar', () => cancelar(), { className: 'btn' })));
  document.body.append(dialog);
  let lista = false, raf, pulso, terminar, fallo;
  const resultado = new Promise((resolve, reject) => { terminar = resolve; fallo = reject; });
  const abortar = () => fallo(signal.reason);
  dialog.oncancel = (e) => { e.preventDefault(); cancelar(); };
  signal.addEventListener('abort', abortar, { once: true });

  function pintar() {
    if (video.readyState >= 2) g.drawImage(video, 0, 0, canvas.width, canvas.height);
    for (const [u, v] of puntos) {
      g.beginPath();
      g.arc(u * canvas.width, v * canvas.height, canvas.width / 100, 0, Math.PI * 2);
      g.strokeStyle = '#46e4ff';
      g.lineWidth = Math.max(2, canvas.width / 320);
      g.stroke();
    }
    raf = requestAnimationFrame(pintar);
  }

  async function mostrar() {
    lista = false;
    atras.disabled = true;
    clearInterval(pulso);
    ayuda.textContent = 'Esperando la cruz del proyector…';
    try {
      const i = indices[puntos.length];
      await proyectar(i);
      signal.throwIfAborted();
      pulso = setInterval(() => mantener(i), 1600);
      // Esperar a que el vídeo muestre la nueva cruz y evitar un doble clic.
      await new Promise((resolve) => setTimeout(resolve, 600));
      signal.throwIfAborted();
      ayuda.textContent = `Punto ${puntos.length + 1} de 4 · Haz clic en el centro de la cruz blanca que ves en la imagen de la cámara.`;
      lista = true;
      atras.disabled = !puntos.length;
    } catch (error) {
      fallo(error);
    }
  }

  canvas.onclick = (e) => {
    if (!lista || e.detail > 1) return;
    const r = canvas.getBoundingClientRect();
    const punto = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    if (puntos.some(([x, y]) => Math.hypot(x - punto[0], y - punto[1]) < 0.005)) {
      ayuda.textContent = 'Ya marcaste ese punto. Busca la cruz blanca nueva.';
      return;
    }
    if (puntos.length === 3 && !isConvexQuad([...puntos, punto])) {
      ayuda.textContent = 'Las marcas se cruzan. Corrige el punto o pulsa Deshacer punto.';
      return;
    }
    puntos.push(punto);
    if (puntos.length < 4) return mostrar();
    lista = false;
    const encontrados = GRID.map(() => null);
    indices.forEach((i, j) => { encontrados[i] = puntos[j]; });
    terminar(encontrados);
  };
  try {
    dialog.showModal();
    pintar();
    mostrar();
    return await resultado;
  } finally {
    clearInterval(pulso);
    cancelAnimationFrame(raf);
    signal.removeEventListener('abort', abortar);
    canvas.width = 1;
    dialog.close();
    dialog.remove();
  }
}
