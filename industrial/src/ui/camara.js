import { createLiveCamera } from '../../../aplicacion/src/camara-en-vivo.js';
import { describeFingers } from '../../../aplicacion/src/dedos.js';
import { $, setHidden, setText } from './dom.js';

// Cada canvas muestra la imagen completa. La calibración descuenta las bandas
// que deja object-fit: contain en pantallas de otras proporciones.
function imageRect(canvas) {
  const r = canvas.getBoundingClientRect();
  const scale = Math.min(r.width / canvas.width, r.height / canvas.height);
  const w = canvas.width * scale;
  const h = canvas.height * scale;
  return { x: r.left + (r.width - w) / 2, y: r.top + (r.height - h) / 2, w, h };
}

function overlay(g, hands, roi, w, h) {
  if (roi) {
    g.save();
    g.strokeStyle = '#9fe3f7';
    g.setLineDash([6, 6]);
    g.strokeRect(roi.x * w, roi.y * h, roi.w * w, roi.h * h);
    g.restore();
  }
  const r = Math.max(2, w / 240);
  for (const hand of hands) {
    g.fillStyle = hand.pinching ? '#ffb547' : '#9fe3f7';
    for (const [x, y] of hand.image) g.fillRect(x * w - r, y * h - r, 2 * r, 2 * r);
    if (!hand.fingers) continue;
    g.fillStyle = '#7dffa8';
    [4, 8, 12, 16, 20].forEach((tip, i) => {
      if (hand.fingers.dedos[i]) g.fillRect(hand.image[tip][0] * w - 2*r, hand.image[tip][1] * h - 2*r, 4*r, 4*r);
    });
    const [x, y] = hand.image[0];
    const text = describeFingers(hand.fingers);
    g.font = Math.round(6*r) + 'px "Source Sans 3", system-ui';
    g.lineWidth = r;
    g.strokeStyle = '#000b';
    g.fillStyle = '#fff';
    g.strokeText(text, x*w, y*h + 8*r);
    g.fillText(text, x*w, y*h + 8*r);
  }
}

export function createMonitor(send) {
  const live = createLiveCamera();
  let state = null, bitmap = null, pictureTime = 0, tracking = null, serial = 0;
  const wide = $('cam-wide');
  wide.addEventListener('click', (event) => {
    if (state?.phase !== 'manual' || !$('viewer-empty').hidden) return;
    const rect = imageRect(wide);
    const u = (event.clientX - rect.x) / rect.w;
    const v = (event.clientY - rect.y) / rect.h;
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) send('manual-point', { u, v });
  });

  function draw() {
    requestAnimationFrame(draw);
    const viewer = $('viewer').open;
    if (!viewer && $('run').hidden) return;
    const canvas = viewer ? wide : $('cam');
    const source = live.ready ? live.video : performance.now() - pictureTime < 1500 ? bitmap : null;
    const empty = !source || !state || state.cameraLost || state.phase === 'idle';
    setHidden(viewer ? $('viewer-empty') : $('stage-empty'), !empty);
    setHidden(canvas, empty);
    if (empty) return;
    const w = source.videoWidth || source.width;
    const h = source.videoHeight || source.height;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const g = canvas.getContext('2d');
    g.drawImage(source, 0, 0, w, h);
    if (state.debug && state.mode === 'camara' && tracking && performance.now() - tracking.at < 400) {
      overlay(g, tracking.hands, tracking.roi, w, h);
    }
  }
  requestAnimationFrame(draw);

  function clear() {
    serial++;
    tracking = null;
    bitmap?.close();
    bitmap = null;
    live.stop();
    for (const canvas of [$('cam'), wide]) canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  }

  return {
    get ready() { return live.ready; },
    update(next) {
      if (next?.instance !== state?.instance || next?.camera?.deviceId !== state?.camera?.deviceId || next?.cameraLost !== state?.cameraLost) clear();
      state = next;
      if (next?.mode === 'camara' && !next.cameraLost) live.follow(next.camera?.deviceId);
      setText($('stage-empty-text'), !next ? 'Mesa sin conexión' : next.phase === 'idle' ? 'La mesa está esperando' :
        next.cameraLost ? 'Sin imagen de la cámara' : 'Esperando imagen…');
    },
    track(msg) { tracking = { ...msg, at: performance.now() }; },
    async frame(blob) {
      const token = ++serial;
      const image = await createImageBitmap(blob).catch(() => null);
      if (!image || token !== serial) return image?.close();
      bitmap?.close();
      bitmap = image;
      pictureTime = performance.now();
    },
  };
}
