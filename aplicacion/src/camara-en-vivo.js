// Vista en vivo de la cámara para la ventana del operador.
//
// Antes la mesa le mandaba al operador una foto JPEG pequeña unas pocas veces por segundo
// y la vista se veía a saltos. Ahora el operador abre la MISMA cámara que la mesa (Chrome,
// Edge y Firefox dejan compartirla entre pestañas del mismo sitio) y la muestra a todos
// sus cuadros. Las manos siguen llegando de la mesa, que es la que detecta.
//
// Safari pausa la cámara de una pestaña cuando otra la abre, y eso detendría la detección
// en la mesa: ahí no se abre y se siguen usando las fotos.
//
//   const live = createLiveCamera();
//   live.follow(state.camera?.deviceId);   // en cada estado; abre o cambia de cámara
//   if (live.ready) ctx.drawImage(live.video, ...);

import { CONFIG } from './config.js';

const ua = navigator.userAgent;
export const canShareCamera = !(/Safari\//.test(ua) && !/(Chrome|Chromium|Edg|Firefox)\//.test(ua));

export function createLiveCamera() {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  let stream = null;
  let wanted = null; // cámara que se pidió (deviceId)
  let failed = null; // cámara que no se pudo abrir: no se reintenta

  function stop() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    video.srcObject = null;
    wanted = null;
  }

  async function follow(deviceId) {
    if (!canShareCamera || !deviceId || deviceId === wanted || deviceId === failed) {
      if (!deviceId && wanted) stop();
      return;
    }
    stop();
    wanted = deviceId;
    // Las mismas medidas que pide la mesa: así no cambia el formato de la cámara.
    const { width, height, fps } = CONFIG.camera;
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { deviceId: { exact: deviceId }, width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: fps } },
      });
      if (wanted !== deviceId) return s.getTracks().forEach((t) => t.stop());
      stream = s;
      video.srcObject = s;
      await video.play();
    } catch (error) {
      console.warn('El operador no pudo abrir la cámara; uso las fotos de la mesa:', error);
      if (wanted === deviceId) stop();
      failed = deviceId;
    }
  }

  window.addEventListener('pagehide', stop);

  return {
    video,
    follow,
    stop,
    get ready() {
      return Boolean(stream) && video.readyState >= 2 && video.videoWidth > 0;
    },
  };
}
