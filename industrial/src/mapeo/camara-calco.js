// Cámara en vivo como calco, para trazar sobre lo que hay en la mesa. Solo se abre con el botón
// de la persona. Sus imágenes se quedan en este plano: no se guardan, no van a la vista en vivo
// ni a la mesa. Se cierra al apagarla, al salir del mapeo y al cerrar la página.

import { applyHomography } from '../../../aplicacion/src/calibration.js';
import { CONFIG } from '../../../aplicacion/src/config.js';
import { invert3, buildMap, rectify } from '../percepcion/enderezar.js';
import { createImage } from '../percepcion/segmentar.js';
import { FRAME_KEY, frameKey, loadFrame, projectorView, tableToWindow } from '../proyeccion/encuadre.js';
import { CAMERA_KEY, calibrationFor, cameraInfo } from '../proyeccion/calibracion.js';
import { crearCalibrador } from './calibrador-vivo.js';

const ANCHO = 640;
const CADA_MS = 80;

const motivo = (e) => ({
  NotAllowedError: 'el navegador no tiene permiso para usarla', NotFoundError: 'no hay ninguna conectada', NotReadableError: 'otra aplicación la está usando',
}[e?.name] ?? 'no respondió');

export function crearCamaraCalco({ estacion, alCambiar, enviar }) {
  const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
  let flujo = null;
  let pedido = 0; // una respuesta tardía del permiso no enciende lo que ya se apagó
  let abriendo = false;
  let mapa = null;
  const plano = document.createElement('canvas');
  const fuente = document.createElement('canvas');
  const estado = { opacidad: 0.6, enderezar: true, caja: null, dispositivos: [], dispositivo: '' };
  let perfil = null;
  const calibrador = crearCalibrador({ video, estacion, enviar, alCambiar: actualizar });

  function actualizar() {
    if (!flujo) return;
    perfil = calibrationFor(cameraInfo(video), calibrador.vista);
    alCambiar();
  }
  window.addEventListener('storage', (e) => {
    if (e.key === FRAME_KEY || e.key === 'stark.calibracion' || e.key === null) {
      mapa = null;
      actualizar();
    }
  });
  video.addEventListener('resize', actualizar);

  const cerrar = (f) => f?.getTracks().forEach((t) => t.stop());
  function apagar() {
    pedido++;
    calibrador.cancelar();
    const habia = Boolean(flujo || abriendo);
    cerrar(flujo);
    flujo = null;
    abriendo = false;
    video.srcObject = null;
    mapa = null;
    perfil = null;
    plano.width = fuente.width = 1; // no queda ningún cuadro en memoria
    if (habia) alCambiar();
  }
  async function encender(deviceId = localStorage.getItem(CAMERA_KEY)) {
    if (flujo || abriendo) return;
    calibrador.limpiarAviso();
    const mio = ++pedido;
    abriendo = true;
    alCambiar();
    let nuevo = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('sin cámara');
      const { width, height, fps } = CONFIG.camera;
      const abrir = (id) => navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: fps },
          ...(id && { deviceId: { exact: id } }),
        }, audio: false,
      });
      try {
        nuevo = await abrir(deviceId);
      } catch (error) {
        if (mio !== pedido) return;
        if (!deviceId || !['OverconstrainedError', 'NotFoundError'].includes(error.name)) throw error;
        nuevo = await abrir();
      }
      if (mio !== pedido) return cerrar(nuevo);
      video.srcObject = nuevo;
      await video.play();
      if (mio !== pedido) return cerrar(nuevo);
      flujo = nuevo;
      for (const t of flujo.getTracks()) t.addEventListener('ended', () => flujo === nuevo && apagar());
      const alto = estacion().alto;
      const k = Math.min(1 / video.videoWidth, alto / video.videoHeight);
      estado.caja = { x: 0.5, y: alto / 2, w: video.videoWidth * k, h: video.videoHeight * k };
      estado.dispositivo = cameraInfo(video).deviceId;
      estado.enderezar = true;
      if (estado.dispositivo) localStorage.setItem(CAMERA_KEY, estado.dispositivo);
      estado.dispositivos = [];
      navigator.mediaDevices.enumerateDevices?.().then((devices) => {
        if (mio !== pedido) return;
        estado.dispositivos = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
        alCambiar();
      }).catch(() => {});
      actualizar();
    } catch (error) {
      cerrar(nuevo);
      if (mio === pedido) {
        flujo = video.srcObject = null;
        throw new Error(`No pude abrir la cámara: ${motivo(error)}.`);
      }
    } finally {
      if (mio === pedido) {
        abriendo = false;
        alCambiar();
      }
    }
  }

  // Con la mesa calibrada, la vista se endereza y cada cosa cae donde está de verdad.
  const calibrada = () => Boolean(perfil);
  const endereza = () => estado.enderezar && calibrada();
  function enderezado(t) {
    const c = perfil;
    const alto = estacion().alto;
    const [cw, ch] = [ANCHO, Math.round((ANCHO * video.videoHeight) / video.videoWidth)];
    const [vw, vh] = c.viewport;
    const llave = frameKey(estacion(), vw, vh);
    const vista = calibrador.vista;
    const frame = vista?.clave === llave ? vista.frame : null;
    const clave = `${c.at}|${c.H}|${llave}|${cw}x${ch}|${frame?.k}|${frame?.dx}|${frame?.dy}|${frame?.area}`;
    if (mapa?.clave !== clave) {
      const inversa = invert3(c.H);
      if (!inversa) return null;
      const v = projectorView(estacion(), vw, vh, frame ?? loadFrame(estacion(), vw, vh));
      const H = Math.round(ANCHO * alto);
      Object.assign(fuente, { width: cw, height: ch });
      Object.assign(plano, { width: ANCHO, height: H });
      mapa = { clave, tabla: buildMap(ANCHO, H, cw, ch, (x, y) => applyHomography(inversa, ...tableToWindow(v, x, y))), img: createImage(ANCHO, H), en: -Infinity };
    }
    if (t - mapa.en >= CADA_MS) {
      mapa.en = t;
      const f = fuente.getContext('2d', { willReadFrequently: true });
      f.drawImage(video, 0, 0, cw, ch);
      rectify(f.getImageData(0, 0, cw, ch).data, mapa.tabla, mapa.img);
      plano.getContext('2d').putImageData(new ImageData(mapa.img.data, ANCHO, mapa.img.height), 0, 0);
    }
    return plano;
  }

  // La misma geometría que usa el plano enderezado y la mesa: H lleva la cámara a la ventana
  // del proyector; `vista` (encuadre, esquinas y desplazamientos) lleva esa ventana a la mesa.
  // null si la cámara no está calibrada para la vista en vivo que hay abierta ahora.
  function geometria() {
    const c = perfil;
    const v = calibrador.vista;
    if (!flujo || !c || !v || video.readyState < 2) return null;
    const [vw, vh] = c.viewport;
    const llave = frameKey(estacion(), vw, vh);
    if (v.clave !== llave) return null;
    return { H: c.H, vista: projectorView(estacion(), vw, vh, v.frame), clave: `${c.at}|${c.H}|${llave}|${JSON.stringify(v.frame)}|${video.videoWidth}x${video.videoHeight}`, viewId: v.id };
  }

  window.addEventListener('pagehide', apagar);
  return {
    estado, encender, apagar, calibrada, endereza, calibrador, geometria, video,
    dibujarOriginal(ctx, w, h) {
      if (flujo && video.readyState >= 2) ctx.drawImage(video, 0, 0, w, h);
    },
    get proporcion() { return video.videoWidth / video.videoHeight; },
    get ajuste() { return perfil?.fit; },
    get manual() { return perfil?.mode === 'manual'; },
    get activa() { return Boolean(flujo); },
    get abriendo() { return abriendo; },
    dibujar(g, s, t) {
      if (!flujo || video.readyState < 2) return;
      g.save();
      g.globalAlpha = estado.opacidad;
      const recto = endereza() && enderezado(t);
      const c = estado.caja;
      if (recto) g.drawImage(recto, 0, 0, s, s * estacion().alto);
      else g.drawImage(video, (c.x - c.w / 2) * s, (c.y - c.h / 2) * s, c.w * s, c.h * s);
      g.restore();
    },
  };
}
