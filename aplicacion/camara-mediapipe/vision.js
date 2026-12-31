// Vision: abre la webcam y detecta las manos con MediaPipe Hand Landmarker.
// Todo se carga desde vendor/, así que funciona sin internet.
//
// Cada cuadro entrega:
//   { t, width, height, detectMs, roi, hands: [{ landmarks, world, handedness, score }] }
//   landmarks: 21 puntos { x, y, z } con x, y de 0 a 1 en la imagen de la cámara.
//   0 muñeca, 1-4 pulgar, 5-8 índice, 9-12 medio, 13-16 anular, 17-20 meñique.
//   handedness: 'Left' o 'Right' según MediaPipe (con la cámara arriba no es confiable).

import { FilesetResolver, HandLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';
import { CONFIG } from '../src/config.js';

const VENDOR = new URL('../vendor/', import.meta.url).href;

// Carga el modelo. Intenta con la tarjeta gráfica y, si falla, usa el procesador.
export async function createHandDetector() {
  const fileset = await FilesetResolver.forVisionTasks(VENDOR + 'mediapipe/wasm');
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: VENDOR + 'models/hand_landmarker.task', delegate },
    runningMode: 'VIDEO',
    numHands: CONFIG.hands.max,
    minHandDetectionConfidence: CONFIG.hands.minDetection,
    minHandPresenceConfidence: CONFIG.hands.minPresence,
    minTrackingConfidence: CONFIG.hands.minTracking,
  });
  try {
    return { landmarker: await HandLandmarker.createFromOptions(fileset, options('GPU')), delegate: 'GPU' };
  } catch (error) {
    console.warn('MediaPipe no pudo usar la GPU, uso la CPU:', error);
    return { landmarker: await HandLandmarker.createFromOptions(fileset, options('CPU')), delegate: 'CPU' };
  }
}

export async function openCamera(video, deviceId) {
  const { width, height, fps } = CONFIG.camera;
  const constraints = {
    audio: false,
    video: {
      width: { ideal: width },
      height: { ideal: height },
      frameRate: { ideal: fps },
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
  };
  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  const track = stream.getVideoTracks()[0];
  const settings = track.getSettings();
  return {
    stream,
    label: track.label,
    deviceId: settings.deviceId,
    width: video.videoWidth,
    height: video.videoHeight,
    fps: settings.frameRate,
  };
}

export function closeCamera(camera) {
  camera?.stream.getTracks().forEach((track) => track.stop());
}

// Mensajes claros para los errores de cámara más comunes.
export function cameraErrorMessage(error) {
  switch (error?.name) {
    case 'NotAllowedError':
      return 'El navegador bloqueó la cámara. Permite el acceso en el candado de la barra de direcciones y recarga.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No encuentro esa cámara. Conecta la webcam USB y recarga, o elige otra en la ventana del operador.';
    case 'NotReadableError':
      return 'Otra aplicación está usando la cámara (Zoom, Teams, la app Cámara). Ciérrala y recarga.';
    default:
      return `No pude abrir la cámara: ${error?.message ?? error}`;
  }
}

// Zona de la imagen donde buscar manos: el rectángulo que contiene los puntos dados (las
// esquinas de la mesa vistas por la cámara, de 0 a 1), con un margen para el brazo que
// entra por la orilla. Devuelve null si casi toda la imagen es mesa: recortar no ayuda.
//
// Por qué: MediaPipe reduce la imagen a 192 × 192 para buscar la palma. Con la cámara a
// un metro, la mano ocupa poco y a veces no la encuentra; recortar a la mesa la agranda.
export function regionOfInterest(points, margin = 0.12) {
  if (!points?.length || !points.every((p) => p.every(Number.isFinite))) return null;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const w0 = Math.max(...xs) - Math.min(...xs);
  const h0 = Math.max(...ys) - Math.min(...ys);
  const x = Math.max(0, Math.min(...xs) - w0 * margin);
  const y = Math.max(0, Math.min(...ys) - h0 * margin);
  const w = Math.min(1, Math.max(...xs) + w0 * margin) - x;
  const h = Math.min(1, Math.max(...ys) + h0 * margin) - y;
  if (!(w > 0.05 && h > 0.05) || w * h > 0.8) return null;
  return { x, y, w, h };
}

// Lleva los puntos detectados en el recorte a coordenadas de la imagen completa. z usa la
// misma escala que x (el ancho de la imagen que recibió MediaPipe).
export const fromRegion = (landmarks, roi) =>
  roi ? landmarks.map((p) => ({ x: roi.x + p.x * roi.w, y: roi.y + p.y * roi.h, z: (p.z ?? 0) * roi.w })) : landmarks;

// Detecta en cada cuadro nuevo del video. Devuelve una función para detenerse.
// roi(): zona donde buscar (ver regionOfInterest), o null para la imagen completa. Se
// consulta en cada cuadro, así que sigue a la calibración.
// Cada mano trae también world: 21 puntos en metros alrededor del centro de la mano. No
// dependen de cómo mire la cámara: sirven para saber qué dedos están doblados.
export function runDetection(video, landmarker, onFrame, { roi = () => null } = {}) {
  let stopped = false;
  let lastVideoTime = -1;
  const useVideoCallback = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
  const crop = document.createElement('canvas');
  const cropCtx = crop.getContext('2d');

  function schedule() {
    if (stopped) return;
    if (useVideoCallback) video.requestVideoFrameCallback(tick);
    else requestAnimationFrame(tick);
  }

  // La imagen para MediaPipe: el video o el recorte de la mesa.
  function input(region) {
    if (!region) return video;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const sw = Math.max(1, Math.round(region.w * vw));
    const sh = Math.max(1, Math.round(region.h * vh));
    if (crop.width !== sw || crop.height !== sh) {
      crop.width = sw;
      crop.height = sh;
    }
    cropCtx.drawImage(video, Math.round(region.x * vw), Math.round(region.y * vh), sw, sh, 0, 0, sw, sh);
    return crop;
  }

  function tick() {
    if (stopped) return;
    if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      const t = performance.now();
      const region = roi();
      const result = landmarker.detectForVideo(input(region), t);
      const detectMs = performance.now() - t;
      const handedness = result.handedness ?? result.handednesses ?? [];
      const world = result.worldLandmarks ?? [];
      onFrame({
        t,
        width: video.videoWidth,
        height: video.videoHeight,
        detectMs,
        roi: region,
        hands: result.landmarks.map((landmarks, i) => ({
          landmarks: fromRegion(landmarks, region),
          world: world[i] ?? null,
          handedness: handedness[i]?.[0]?.categoryName ?? '?',
          score: handedness[i]?.[0]?.score ?? 0,
        })),
      });
    }
    schedule();
  }

  schedule();
  return () => {
    stopped = true;
  };
}
