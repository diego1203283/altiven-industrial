// Ventana de la mesa (proyector): une cámara, manos, motor y proyección. Reutiliza de la
// STARK original la cámara, MediaPipe, el seguimiento, los gestos, el simulador y la
// calibración (la misma: es el mismo montaje).
//
// Teclas: F pantalla completa, C calibrar, M calibrar a mano, B capturar la zona activa o la mesa vacía,
//         N dar por bueno el paso, P paso anterior, R siguiente unidad, V sonido,
//         D ver lo que detecta la cámara, A nivel de ayuda (principiante o experto).
//
// Verificación por cámara (pasos con "metodo": "camara"): se captura la mesa vacía, se
// enseña cada pieza y, al empezar cada paso, se guarda cómo estaba la mesa. Cada 150 ms se
// compara contra eso. En modo simulado la "cámara" es la mesa virtual, sin la proyección.
// ?simulado: manos con el mouse y piezas virtuales.
// ?manual: proyector sin cámara. La persona confirma con Espacio, Enter o desde el operador;
//          C muestra el patrón de encuadre y L la regla de escala. Ver PROYECCION.md, también
//          para ?produccion, ?proyecto, ?variante e ?idioma.
//
// Demostración (fase 5): el editor manda 'demo-start' con su estación y sus piezas; la mesa
// deja de ejecutar la secuencia y cada pieza que se deja y se suelta vuelve al editor como
// un paso nuevo ('demo-step'). 'demo-stop' regresa a la secuencia.

import { createHandDetector, openCamera, closeCamera, runDetection, cameraErrorMessage, regionOfInterest } from '../../../aplicacion/camara-mediapipe/vision.js';
import { createMotion } from '../../../aplicacion/src/motion.js';
import { createGesture } from '../../../aplicacion/src/gesture.js';
import { createSimulator } from '../../../aplicacion/src/simulator.js';
import * as calib from '../../../aplicacion/src/calibration.js';
import { CONFIG as BASE } from '../../../aplicacion/src/config.js';
import { compactFingers } from '../../../aplicacion/src/dedos.js';
import { openChannel } from '../canal.js';
import { createEngine, puedeForzar } from '../dominio/motor.js';
import { variantsOf, forVariant } from '../dominio/variantes.js';
import { RULES } from '../dominio/reglas.js';
import { versionKey } from '../dominio/modelo.js';
import { loadActiveProject, saveRun, saveLearning, loadLearning } from '../almacen/almacen.js';
import { bandLayout, drawProjection, drawDemo, feedbackShape, TEACH_AREA } from '../proyeccion/dibujar.js';
import { startOptions, projectProblem, orderProblem, evidenceProblem, cleanLanguage } from '../proyeccion/ejecucion.js';
import { FULL_FRAME, FRAME_KEY, projectorView, projectCanvas, loadFrame, saveFrame, tableToWindow, windowToTable, adjustFrame, drawFraming, drawRuler } from '../proyeccion/encuadre.js';
import { CAMERA_KEY, cameraInfo, calibrationFor, saveProfile, drawCross, fitGrid, GRID } from '../proyeccion/calibracion.js';
import { controlText, instructionText, textsFor } from '../proyeccion/textos.js';
import { productionProblem } from '../dominio/controles.js';
import { createDemo } from '../dominio/demostracion.js';
import { estadoDeLuz } from '../percepcion/luz.js';
import { RECONOCIMIENTO } from '../percepcion/ajustes.js';
import { createSensor } from '../percepcion/sensor.js';
import { invert3 } from '../percepcion/enderezar.js';
import { crearMapeoMesa, recortarZonas, zonasDeCamara } from '../mapeo/mesa.js';
import { zonaDe } from '../mapeo/elementos.js';
import { dibujarAlerta } from '../mapeo/alerta.js';
import { crearVistaZona, zonaParaCaptura } from '../percepcion/vista-zona.js';
import { createBench, drawPart, TABLE_COLOR } from './banco.js';

const SOUND_KEY = 'stark.industrial.sonido';
const HELP_KEY = 'stark.industrial.ayuda';
const CAMERA_LOST_MS = 1500;
const DETECT_EVERY_MS = 150;
const ALERTA_ASENTAR_MS = 450; // sin leer la cámara tras aparecer o quitarse la alerta de pieza mal puesta
const BLACKOUT_MS = 900; // proyección apagada antes de capturar la mesa vacía
const TEACH_STABLE_MS = 800;
const KEY_GUARD_MS = 400; // una doble pulsación no confirma dos pasos
const options = startOptions(location.search);
const MODE = options.mode; // 'camara' | 'manual' | 'simulado'; no cambia con la ventana abierta
const simulated = MODE === 'simulado';
const manual = MODE === 'manual';
const $ = (id) => document.getElementById(id);
const projection = $('projection');
const ctx = projection.getContext('2d');
const benchCanvas = $('bench');
const benchCtx = benchCanvas.getContext('2d');
const video = $('camera');

let entorno = options.entorno;
let idioma = options.idioma;
let base = await loadActiveProject(options.key ?? undefined); // el proyecto completo; project es el de la variante en uso
// Con un problema la mesa no arranca: espera a que se cargue un proyecto que sí se pueda usar.
let blocked = projectProblem(base, { key: options.key, variante: options.variante, entorno, mode: MODE }, productionProblem);
let variant = variantsOf(base).some((v) => v.id === options.variante) ? options.variante : (variantsOf(base)[0]?.id ?? null);
let project = forVariant(base, variant);
let engine = newEngine();
let bench = simulated ? createBench(project) : null;
let sensor = createSensor(project.estacion);
let learning = { estacion: project.estacion.nombre, piezas: {}, luz: null };
const virtual = document.createElement('canvas'); // lo que "ve la cámara" en modo simulado
const motion = createMotion();
const gesture = createGesture();
const view = { w: 1, h: 1, s: 1, ox: 0, oy: 0, dpr: 1 }; // área de trabajo dentro de la ventana

// Motor del proyecto en uso. Los datos de la unidad (serie, orden, operador) siguen.
function newEngine(meta = {}) {
  const next = createEngine(project, { variante: variant, entorno });
  next.setMeta({ ...meta, variante: variant, entorno, origen: MODE, idioma });
  return next;
}

const app = {
  phase: 'idle', // idle | run | calibrating | manual
  calibration: simulated ? { H: calib.IDENTITY, mode: 'simulado' } : null,
  frame: FULL_FRAME,
  framing: false, // patrón de esquinas a la vista: la secuencia espera
  ruler: false,
  evidenceSeen: new Set(), // eventoId ya evaluados en esta ventana, aunque cambie el proyecto
  controlError: null, // { unitId, index, text }: última lectura que no cumplió
  confirmedAt: -Infinity,
  hands: [],
  lastFrame: 0,
  detections: null,
  vista: null, // qué tanto se ve la zona de detección del paso
  lastDetect: -Infinity,
  backgroundAt: null, // cuándo capturar la referencia con la proyección apagada
  capturaZona: null, // paso y región solicitados al pulsar B
  teaching: null, // { partId, name, since, last }
  debug: false,
  marker: null,
  manualPoints: [],
  flash: null, // confirmación o corrección localizada: { kind, shape, since, until }
  colocando: false, // mano junto a la pieza, guía exacta y medición en pausa
  alertaVista: false, // ¿se proyectaba la alerta de pieza mal puesta en la última lectura?
  alertaHasta: 0, // sin leer la cámara hasta aquí: la luz de la alerta tarda en llegar o irse de la imagen
  notice: null,
  sound: localStorage.getItem(SOUND_KEY) === 'si', // apagado por defecto
  ayuda: localStorage.getItem(HELP_KEY) === 'experto' ? 'experto' : 'principiante',
  demo: null, // { recorder, project, index, last, notice }
  demoStarting: null, // orden de demostración en preparación (evita carreras)
  lightSince: null, // desde cuándo la luz se ve cambiada
  detector: null,
  camera: null,
  stopDetection: null,
  simulator: null,
  manualClock: false, // las pruebas avanzan el tiempo a mano
  now: performance.now(),
  lastState: 0,
  lastThumb: 0,
  operatorSeen: -Infinity,
  operatorLive: false, // el operador ve la cámara en vivo: no hacen falta fotos
  sendingThumb: false,
};
document.body.classList.toggle('is-sim', simulated);
document.body.classList.toggle('is-manual', manual);
$('start-sim').hidden = !simulated;
$('start-manual').hidden = !manual;
showStart();
showSound();
document.fonts?.load(`600 16px "Source Sans 3"`).catch(() => {});

const instance = crypto.randomUUID();
const rawChannel = openChannel(onMessage);
const channel = { send: (type, data = {}) => rawChannel.send(type, { ...data, instance }) };

// ---------- Geometría ----------

function restoreCalibration() {
  if (MODE !== 'camara' || !app.camera) return;
  app.calibration = calibrationFor(cameraInfo(video), { viewport: [view.w, view.h], dpr: devicePixelRatio }, { allowMirror: true });
}

function resize() {
  view.dpr = Math.min(window.devicePixelRatio, 2);
  view.w = window.innerWidth;
  view.h = window.innerHeight;
  if (!simulated) app.frame = loadFrame(project.estacion, view.w, view.h);
  restoreCalibration();
  Object.assign(view, projectorView(project.estacion, view.w, view.h, app.frame));
  projectCanvas(projection, view);
  for (const c of [projection, benchCanvas]) {
    c.width = Math.round(view.w * view.dpr);
    c.height = Math.round(view.h * view.dpr);
  }
}
window.addEventListener('resize', resize);
window.addEventListener('storage', (e) => {
  if (simulated || (e.key !== FRAME_KEY && e.key !== 'stark.calibracion')) return;
  if (activeUnit()) {
    notify('Cambió el ajuste de la mesa. Vuelve a abrirla al terminar la unidad.');
    return;
  }
  resize();
});
video.addEventListener('resize', restoreCalibration);
resize();

// Cámara (0 a 1) → mesa. La homografía lleva a fracciones de la ventana.
function toTable(u, v) {
  const [x, y] = calib.applyHomography(app.calibration?.H ?? calib.IDENTITY, u, v);
  return windowToTable(view, x, y);
}

// ---------- Mapeo: lo dibujado en el editor y sus botones ----------

const mapeo = crearMapeoMesa({
  canvas: projection,
  punto: (e) => windowToTable(view, e.clientX / view.w, e.clientY / view.h),
  proyecto: () => project,
  motor: () => engine,
  activa: () => running() && !app.framing && (manual || Boolean(app.calibration)),
});

// Botón accionado en la mesa. Avanzar pasa por las mismas guardas que confirmar a mano (en
// manual) o que el botón LISTO (con cámara): nunca salta una verificación ni un control.
function pressMapped(b) {
  if (b.accion === 'anterior') return handle(engine.back());
  // Reiniciar: lo mismo que R, sin diálogo (sostener el botón ya es la confirmación). La unidad
  // a medias queda guardada como abandonada y empieza otra desde el primer paso.
  if (b.accion === 'reiniciar') {
    if (app.demo) return notify('En la demostración no se reinicia la secuencia.');
    commands.restart({ confirmedUnit: engine.record.id });
    beep('taken');
    return;
  }
  if (b.accion !== 'avanzar') {
    mapeo.botones.marcar(b);
    beep('taken');
    return;
  }
  let problem = mapeo.falta();
  if (!problem && performance.now() - app.confirmedAt < KEY_GUARD_MS && !app.manualClock) return;
  if (!problem && manual) problem = confirmStep();
  else if (!problem) {
    problem = engine.buttonProblem();
    if (!problem) {
      app.confirmedAt = performance.now();
      handle(engine.confirmButton(app.now));
    }
  }
  if (problem) notify(problem);
}

// ---------- Arranque ----------

$('start-full').addEventListener('click', () => start(true));
$('start-window').addEventListener('click', () => start(false));

let audio = null;
function beep(kind) {
  if (!app.sound) return;
  audio ??= new AudioContext();
  const notes = { error: [220, 180], done: [660, 990], taken: [520] }[kind];
  notes.forEach((frequency, i) => {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    const at = audio.currentTime + i * 0.13;
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0.15, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.12);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 0.13);
  });
}

async function start(fullscreen) {
  if (fullscreen && !blocked) await document.documentElement.requestFullscreen().catch(() => {});
  const status = $('start-status');
  if (blocked) return showStart();
  try {
    if (manual) keepAwake();
    else if (simulated) app.simulator = createSimulator(projection);
    else {
      status.classList.remove('is-error');
      status.textContent = 'Abriendo la cámara y cargando el modelo de manos…';
      const [detector] = await Promise.all([createHandDetector(), startCamera(localStorage.getItem(CAMERA_KEY))]);
      app.detector = detector;
      app.stopDetection = runDetection(video, detector.landmarker, onFrame, { roi: handRegion });
    }
  } catch (error) {
    console.error(error);
    status.textContent = error instanceof DOMException ? cameraErrorMessage(error) : `No pude arrancar: ${error.message ?? error}`;
    status.classList.add('is-error');
    return;
  }
  app.phase = 'run';
  app.lastFrame = performance.now();
  $('start').hidden = true;
  resize();
  await prepareSensor();
  log(`Mesa lista${simulated ? ' (simulada)' : manual ? ' (manual, sin cámara)' : ''}: ${project.secuencia.producto}, versión ${project.secuencia.version}`);
  warnCameraSteps();
}

// Pantalla previa: qué se va a proyectar y, si no se puede, por qué.
function showStart() {
  const name = variantsOf(base).find((v) => v.id === variant)?.nombre;
  const version = `${project.secuencia.producto}, versión ${project.secuencia.version}${name ? `, variante ${name}` : ''}`;
  $('start-project').textContent = blocked ? '' : `${entorno === 'produccion' ? 'Producción' : 'Prueba'} · ${version}`;
  const status = $('start-status');
  status.textContent = blocked;
  status.classList.toggle('is-error', Boolean(blocked));
}

// Sin video abierto el sistema puede apagar el proyector a media unidad.
async function keepAwake() {
  if (document.visibilityState !== 'visible') return;
  await navigator.wakeLock?.request('screen').catch(() => {});
}
document.addEventListener('visibilitychange', () => {
  if (manual && app.phase === 'run') keepAwake();
});

function warnCameraSteps() {
  const count = manual ? project.secuencia.pasos.filter((s) => s.verificacion?.metodo === 'camara').length : 0;
  if (count) notify(`${count} ${count === 1 ? 'paso pide' : 'pasos piden'} verificación por cámara: en modo manual no se ${count === 1 ? 'puede' : 'pueden'} confirmar.`);
}

// ---------- Encuadre (modo manual) ----------

function adjust(key, fine) {
  const next = adjustFrame(app.frame, key, { w: view.w, h: view.h, alto: project.estacion.alto, fine });
  if (!next) return false;
  saveFrame(project.estacion, view.w, view.h, next);
  resize();
  return true;
}

// Buscar manos solo en la mesa (más un margen para el brazo): la mano sale más grande en
// la imagen que recibe MediaPipe y la encuentra mejor de lejos.
let regionCache = { key: null, roi: null };
const geometryKey = () => [app.calibration?.at, view.w, view.h, view.s, view.ox, view.oy, view.warp, project.estacion.alto].join(':');
function handRegion() {
  if (!BASE.cropToTable) return null;
  const key = geometryKey();
  if (regionCache.key !== key) {
    const alto = project.estacion.alto;
    const corners = [[0, 0], [1, 0], [1, alto], [0, alto]].map(([x, y]) => tableToWindow(view, x, y));
    regionCache = { key, roi: regionOfInterest(calib.windowToCamera(app.calibration, corners)) };
  }
  return regionCache.roi;
}

async function startCamera(deviceId) {
  closeCamera(app.camera);
  try {
    app.camera = await openCamera(video, deviceId || undefined);
  } catch (error) {
    if (!deviceId || !['OverconstrainedError', 'NotFoundError'].includes(error.name)) throw error;
    app.camera = await openCamera(video);
  }
  localStorage.setItem(CAMERA_KEY, app.camera.deviceId ?? '');
  restoreCalibration();
}

async function switchCamera(deviceId) {
  if (MODE !== 'camara' || !app.detector) return;
  app.stopDetection?.();
  limpiarReferencias();
  try {
    await startCamera(deviceId);
  } catch (error) {
    notify(cameraErrorMessage(error));
  }
  app.stopDetection = runDetection(video, app.detector.landmarker, onFrame, { roi: handRegion });
}

// ---------- Reconocimiento ----------

const usesCamera = () => project.secuencia.pasos.some((s) => s.verificacion?.metodo === 'camara');
const vistaZona = crearVistaZona();
const fondoListo = (paso) => zonaDe(paso) ? sensor.hasZoneBackground() : sensor.hasBackground();

function virtualView({ pieces = true, only = null } = {}) {
  const { width, height } = sensor.size;
  virtual.width = width;
  virtual.height = height;
  const g = virtual.getContext('2d');
  g.fillStyle = TABLE_COLOR;
  g.fillRect(0, 0, width, height);
  if (only) drawPart(g, only, TEACH_AREA.x, TEACH_AREA.y, 0, width, project.estacion.anchoCm);
  else if (pieces) bench.draw(g, width);
  return { canvas: virtual };
}

function sensorSource() {
  if (simulated) return virtualView();
  const inverse = invert3(app.calibration?.H ?? calib.IDENTITY);
  return {
    video,
    key: geometryKey(),
    toCamera: (x, y) => calib.applyHomography(inverse, ...tableToWindow(view, x, y)),
  };
}

// Imagen enderezada de la mesa y qué píxeles no mirar (lo proyectado y las manos).
function snapshot(source = sensorSource()) {
  const image = sensor.capture(source);
  if (!image) return null;
  const d = view.dpr;
  const area = { canvas: projection, x: view.ox * d, y: view.oy * d, w: view.s * d, h: view.s * project.estacion.alto * d };
  return { image, mask: sensor.maskFrom(area, app.hands) };
}

// En simulado, la mesa vacía y las piezas se aprenden solas, con el mismo reconocimiento.
// Con cámara se carga lo aprendido antes en esta estación.
async function prepareSensor(parts = project.piezas) {
  sensor = createSensor(project.estacion);
  app.detections = null;
  if (manual) return;
  if (simulated) {
    sensor.setBackground(sensor.capture(virtualView({ pieces: false })), null);
    learning = { estacion: project.estacion.nombre, piezas: {}, luz: null };
    for (const part of parts) {
      const features = sensor.teach(sensor.capture(virtualView({ only: part })), null, TEACH_AREA);
      if (features) learning.piezas[part.id] = features;
    }
    sensor.restart();
    return;
  }
  learning = await loadLearning(project.estacion.nombre).catch(() => learning);
  if (learning.luz) sensor.setLightReference(learning.luz);
}

// Una referencia de la cámara anterior no sirve después de cambiar la geometría.
function limpiarReferencias() {
  sensor.clearBackgrounds();
  app.capturaZona = app.backgroundAt = null;
  app.detections = app.vista = null;
  app.lightSince = null;
}

function captureBackground(completa = false) {
  if (app.phase !== 'run' || app.teaching || app.demo || app.backgroundAt !== null) return;
  if (simulated) return notify('En modo simulado ya tienes una referencia.');
  if (!app.calibration) return notify('Primero calibra (C).');
  const el = !completa && zonaDe(engine.step);
  const region = el && zonaParaCaptura(el, project.estacion, sensor.size);
  if (el && !region) return notify('Ajusta el contorno antes de capturar la zona.');
  app.capturaZona = region ? { id: engine.step.id, index: engine.index, region } : null;
  app.backgroundAt = app.now + BLACKOUT_MS;
  log(region ? 'Despeja solo la zona marcada. Las demás piezas pueden quedarse.' : 'Capturando la mesa vacía. Quita las piezas y las manos.');
}

function backgroundTick(t) {
  if (t < app.backgroundAt) return;
  const local = app.capturaZona;
  if (local && (engine.step?.id !== local.id || engine.index !== local.index)) {
    app.capturaZona = app.backgroundAt = null;
    return notify('Cambió el paso. Vuelve a capturar la zona vacía.');
  }
  const tapada = local ? local.region.tapada(app.hands) : app.hands.length;
  const shot = !tapada && t - app.lastFrame <= CAMERA_LOST_MS && snapshot();
  if (!shot) {
    app.backgroundAt = t + 300;
    return;
  }
  if (local) sensor.setZoneBackground(local.index, local.id, shot, local.region.fuera);
  else sensor.setBackground(shot.image, shot.mask);
  app.capturaZona = app.backgroundAt = null;
  app.detections = app.vista = null;
  app.alertaHasta = t + ALERTA_ASENTAR_MS;
  app.lightSince = null;
  notify(local ? 'Zona capturada. Coloca la pieza dentro del contorno.' : 'Mesa vacía capturada.');
}

function startTeaching(partId) {
  if (simulated) return notify('En modo simulado las piezas ya están aprendidas.');
  if (!sensor.hasBackground()) return notify('Para enseñar piezas, captura la mesa vacía con Mayús + B.');
  const part = project.piezas.find((p) => p.id === partId);
  if (!part) return;
  app.teaching = { partId, name: part.nombre, since: null, last: null };
  log(`Enseñando «${part.nombre}»: ponla dentro del cuadro y retira las manos.`);
}

async function teachingTick(t) {
  const teach = app.teaching;
  const shot = !app.hands.length && snapshot();
  const features = shot ? sensor.teach(shot.image, shot.mask, TEACH_AREA) : null;
  const stable = features && teach.last && Math.abs(Math.log(features.areaCm2 / teach.last.areaCm2)) < 0.08;
  teach.since = stable ? (teach.since ?? t) : null;
  teach.last = features;
  if (teach.since === null || t - teach.since < TEACH_STABLE_MS) return;
  app.teaching = null;
  learning.piezas[teach.partId] = features;
  learning.luz = sensor.lightReference;
  beep('done');
  notify(`Aprendí «${teach.name}» (${features.areaCm2.toFixed(0)} cm²). Quítala de la mesa.`);
  try {
    await saveLearning(learning);
  } catch (error) {
    console.error(error);
    notify('No pude guardar lo aprendido: se perderá al recargar');
  }
}

// Qué tan confiable es la cámara para el paso actual (ver dominio/errores.js).
function sensorStatus(lost) {
  if (lost) return 'camara-perdida';
  if (!usesCamera()) return 'ok';
  const step = engine.step;
  if (!fondoListo(step)) return zonaDe(step) ? 'sin-fondo-zona' : 'sin-fondo';
  if (step?.tipo === 'colocar' && step.verificacion.metodo === 'camara' && !learning.piezas[step.objetivo.pieza]) return 'sin-ensenar';
  // Un cambio de luz pasajero (alguien pasa frente a la lámpara) no detiene nada.
  const light = estadoDeLuz(sensor.light, RECONOCIMIENTO.luz);
  if (light === 'ok') app.lightSince = null;
  else app.lightSince ??= app.now;
  if (light !== 'ok' && app.now - app.lightSince >= RECONOCIMIENTO.luz.sostenidoMs) return zonaDe(step) && light === 'luz' ? 'luz-zona' : light;
  return 'ok';
}

function handsAwayFromTarget() {
  const o = engine.step?.objetivo;
  const clear = (RULES.handClearCm * 1.5) / project.estacion.anchoCm;
  return !o || !app.hands.some((h) => h.points.some(([x, y]) => Math.hypot(x - o.x, y - o.y) < clear));
}

function detect(t) {
  const zona = vistaZona.entrar(engine.step, engine.index, engine.record.id, project.estacion, sensor.size, t);
  const colocando = Boolean(zona && !vistaZona.libreDeManos(app.hands, project.estacion.anchoCm));
  if (app.colocando !== colocando) {
    app.colocando = colocando;
    app.detections = app.vista = null;
    app.alertaHasta = t + ALERTA_ASENTAR_MS;
  }
  if (colocando || !usesCamera() || !fondoListo(engine.step) || t - app.lastDetect < DETECT_EVERY_MS) return;
  // Mientras destella la mesa, la cámara vería cambiar todo.
  if (app.flash && t < app.flash.until) return;
  // Al aparecer o quitarse la alerta, la imagen de la cámara va unos cuadros detrás de lo que se
  // proyecta: la máscara ya cambió y la imagen todavía no. Esas lecturas se saltan; las anteriores
  // siguen valiendo (la zona las da por viejas a los 1,2 s).
  const alertaPuesta = Boolean(engine.view.alerta);
  if (alertaPuesta !== app.alertaVista) {
    app.alertaVista = alertaPuesta;
    app.alertaHasta = t + ALERTA_ASENTAR_MS;
  }
  if (t < app.alertaHasta) return;
  app.lastDetect = t;
  const shot = snapshot();
  if (!shot) return;
  // Cómo estaba la mesa al empezar el paso. Normalmente se guarda al terminar el anterior
  // (ver handle); si falta, en cuanto ninguna mano esté cerca del destino. Las manos quedan
  // fuera de la imagen (máscara), así que pueden estar en otra parte de la mesa.
  if (!sensor.hasReference(engine.index) && (zona ? vistaZona.libreDeManos(app.hands, project.estacion.anchoCm) : handsAwayFromTarget())) sensor.setReference(engine.index, shot.image, shot.mask);
  app.detections = sensor.detect(engine.index, shot.image, shot.mask, learning.piezas, zona ? { maxAreaCm2: zona.maxAreaCm2 } : {});
  app.vista = null;
  if (!zona || !app.detections) return;
  const verificadas = project.secuencia.pasos.slice(0, engine.index).filter((s, i) => engine.record.pasos[i].resultado === 'camara').map((s) => s.objetivo);
  const { vista, renovada } = vistaZona.leer({ sensor, index: engine.index, shot, detections: app.detections, hands: app.hands, estacion: project.estacion, verificadas, t });
  app.vista = vista;
  if (renovada) app.detections = null;
}

// ---------- Demostración ----------

// Orden del editor: { to: instancia de esta mesa, confirmedUnit: unitId que la persona
// aceptó abandonar }. Todo se valida antes de tocar banco, sensor o ejecución; si algo
// falla, la unidad en curso queda íntegra. Con la mesa libre no hace falta confirmación.
async function startDemo(msg) {
  if (manual) return demoError('La demostración necesita la cámara. Abre la mesa sin el modo manual.');
  if (app.demo || app.demoStarting) return demoError('Ya hay una demostración en curso. Termínala antes de empezar otra.');
  if (app.phase !== 'run') return demoError('Presiona «Empezar» en la ventana de la mesa.');
  if (!app.calibration) return demoError('Primero calibra la mesa (C).');
  if (app.teaching || app.backgroundAt !== null) return demoError('La mesa está enseñando una pieza o capturando la mesa vacía. Espera a que termine.');
  // Misma regla que load y restart: confirmación de esta unidad, o mesa libre sin confirmación.
  const unit = engine.record.id;
  if (msg.confirmedUnit ? msg.confirmedUnit !== unit : activeUnit()) {
    return demoError(msg.confirmedUnit ? 'La unidad de la mesa cambió desde que se confirmó. Revisa la mesa y vuelve a intentar.' : 'La mesa tiene una unidad en curso. Confirma abandonarla para empezar la demostración.');
  }
  const demoProject = { estacion: msg.estacion ?? project.estacion, piezas: msg.piezas ?? project.piezas, secuencia: { pasos: [] } };
  if (!demoProject.estacion?.anchoCm || !Array.isArray(demoProject.piezas) || !demoProject.piezas.length) return demoError('La orden no trae la estación o las piezas.');
  if (Math.abs(demoProject.estacion.anchoCm - project.estacion.anchoCm) > 0.5) {
    return demoError(`El editor dice que la mesa mide ${demoProject.estacion.anchoCm} cm y la mesa abierta ${project.estacion.anchoCm} cm. Envía la secuencia a la mesa y vuelve a intentar.`);
  }
  if (!simulated) {
    if (!sensor.hasBackground()) return demoError('Para enseñar piezas, captura la mesa vacía con Mayús + B.');
    if (demoProject.piezas.every((p) => !learning.piezas[p.id])) return demoError('Ninguna pieza está enseñada. Enséñalas desde el operador.');
  }

  // En simulado se preparan banco y sensor de la demostración; si falla o la mesa cambia
  // mientras tanto (otra orden llegó), se restauran los de la secuencia.
  const token = {};
  app.demoStarting = token;
  const before = { project, bench };
  const changed = () => app.demoStarting !== token || project !== before.project || engine.record.id !== unit || app.demo;
  try {
    if (simulated) {
      bench = createBench(demoProject, { todas: true });
      await prepareSensor(demoProject.piezas);
      if (changed() || demoProject.piezas.every((p) => !learning.piezas[p.id])) {
        const text = changed() ? 'La mesa cambió mientras se preparaba la demostración. Vuelve a intentar.' : 'Ninguna pieza está enseñada. Enséñalas desde el operador.';
        if (project === before.project) {
          bench = before.bench;
          await prepareSensor();
        }
        return demoError(text);
      }
    }
  } finally {
    if (app.demoStarting === token) app.demoStarting = null;
  }

  // Desde aquí ya no falla nada: se abandona la unidad (se registra una sola vez:
  // engine.restart() la entrega y empieza otra) y empieza la demostración.
  if (activeUnit()) {
    const abandoned = engine.restart();
    if (abandoned) persist(abandoned);
    log('Unidad abandonada para demostrar');
  }
  app.flash = null;
  motion.reset();
  gesture.reset();
  const missing = demoProject.piezas.filter((p) => !learning.piezas[p.id]);
  sensor.restart();
  app.detections = null;
  // Lo que ya está sobre la mesa al empezar no cuenta como paso. Las manos quedan fuera
  // de la imagen (máscara), así que no hace falta que se retiren.
  const shot = snapshot();
  if (shot) sensor.setReference(0, shot.image, shot.mask);
  app.demo = { recorder: createDemo(demoProject), project: demoProject, index: 0, last: null };
  channel.send('demo', { active: true });
  notify(missing.length ? `Demostración: sin enseñar ${missing.map((p) => p.nombre).join(', ')}; esas no se reconocerán.` : 'Demostración: arma una unidad.');
}

function stopDemo() {
  if (!app.demo) return;
  app.demo = null;
  sensor.restart();
  app.detections = null;
  if (simulated) {
    bench = createBench(project);
    prepareSensor();
  }
  channel.send('demo', { active: false });
  sendState(app.now);
  log('Demostración terminada');
}

// El rechazo no cambia el estado: si ya hay una demostración, sigue activa.
function demoError(text) {
  notify(text);
  channel.send('demo', { active: Boolean(app.demo), error: text });
}

function demoTick(t) {
  const d = app.demo;
  if (t - app.lastDetect >= DETECT_EVERY_MS) {
    app.lastDetect = t;
    const shot = snapshot();
    // Cómo estaba la mesa al empezar a demostrar y después de cada paso creado.
    if (shot && !sensor.hasReference(d.index)) sensor.setReference(d.index, shot.image, shot.mask);
    app.detections = shot ? sensor.detect(d.index, shot.image, shot.mask, learning.piezas) : null;
  }
  const result = d.recorder.update({ t, hands: app.hands, detections: app.detections });
  if (result?.aviso) notify(result.aviso);
  if (!result?.paso) return;
  const part = d.project.piezas.find((p) => p.id === result.paso.objetivo.pieza);
  d.index++;
  d.last = part?.nombre ?? '';
  app.detections = null;
  const shot = snapshot();
  if (shot) sensor.setReference(d.index, shot.image, shot.mask);
  beep('done');
  const placed = { ...d.project, secuencia: { pasos: [result.paso] } };
  showFeedback('done', feedbackShape(placed, { kind: 'done', index: 0 }), 400);
  channel.send('demo-step', { step: result.paso });
  log(`Demostración: paso ${d.index}, «${d.last}»`);
}

// ---------- Cada cuadro ----------

function onFrame(frame) {
  app.lastFrame = frame.t;
  const tracks = motion.update(frame, toTable);
  const gestures = gesture.update(tracks);
  app.hands = tracks.map((track) => {
    const g = gestures.find((x) => x.id === track.id);
    return { id: track.id, seen: track.seen, pinching: Boolean(g?.pinching), point: g?.point ?? track.table[8], angle: g?.angle ?? 0, fingers: g?.fingers ?? null, points: track.table, image: track.image.map(([x, y]) => [x / track.width, y / track.height]) };
  });
  bench?.update(gestures);
  // Las manos van al operador en cada cuadro, aparte del estado, para que se muevan fluidas.
  if (performance.now() - app.operatorSeen < 3000) channel.send('hands', { roi: frame.roi ?? null, hands: app.hands.map((h) => ({ pinching: h.pinching, image: h.image, fingers: compactFingers(h.fingers) })) });
}

function tick(t) {
  app.now = t;
  if (app.phase === 'run' && manual) {
    // Sin cámara no hay manos ni detecciones: solo corre el tiempo y la persona confirma.
    if (!app.framing) handle(engine.tickManual(t));
  } else if (app.phase === 'run') {
    if (app.simulator) onFrame(app.simulator.frame(t));
    const lost = t - app.lastFrame > CAMERA_LOST_MS;
    if (lost) app.hands = [];
    if (app.backgroundAt !== null) backgroundTick(t);
    else if (app.teaching) {
      if (t - app.lastDetect >= DETECT_EVERY_MS) {
        app.lastDetect = t;
        teachingTick(t);
      }
    } else if (app.demo) {
      if (!lost) demoTick(t);
    } else if (app.calibration) {
      // Sin calibrar no se sabe dónde caen las manos: la secuencia espera.
      if (!lost) detect(t);
      handle(engine.update({ t, hands: app.hands, detections: app.detections, sensor: sensorStatus(lost), vista: app.vista }));
    }
  }
  if (app.phase === 'run') {
    for (const b of mapeo.actualizar(t, app.hands)) {
      const at = engine.index;
      pressMapped(b);
      if (engine.index !== at) break; // ya es otro paso
    }
    const cursor = mapeo.hayBotones();
    if (document.body.classList.contains('con-botones') !== cursor) document.body.classList.toggle('con-botones', cursor);
  }
  draw(t);
  if (t - app.lastState >= 100) sendState(t);
}

function handle(events) {
  for (const e of events) {
    if (e.type === 'taken') beep('taken');
    else if (e.type === 'error') {
      beep('error');
      showFeedback('error', feedbackShape(project, { kind: 'error', index: engine.index, code: e.code, key: e.key }, app.hands), 600);
      log(`ERROR en el paso ${engine.index + 1}: ${e.text}`);
    } else if (e.type === 'done') {
      beep('done');
      showFeedback('done', feedbackShape(project, { kind: 'done', index: e.index }), 500);
      log(`Paso ${e.index + 1}: ${RESULT_TEXT[e.result] ?? 'completado'}`);
      // La mesa de ahora es la referencia del paso siguiente: así se ven piezas apiladas.
      const shot = usesCamera() && fondoListo(engine.step) && snapshot();
      if (shot) sensor.setReference(e.index + 1, shot.image, shot.mask);
      app.detections = null;
    } else if (e.type === 'finished') log('Ensamble terminado');
  }
  if (events.some((e) => ['error', 'done', 'finished'].includes(e.type))) persist(engine.record);
}

const RESULT_TEXT = {
  forzado: 'dado por bueno sin verificar',
  camara: 'verificado por la cámara',
  persona: 'confirmado por la persona (sin verificar)',
  gesto: 'gesto completado (no verifica el apriete)',
};

// Pulso localizado en la mesa, en lugar de destellar toda la proyección.
function showFeedback(kind, shape, ms) {
  app.flash = { kind, shape, since: app.now, until: app.now + ms };
}

async function persist(record) {
  record.ayuda ??= app.ayuda;
  record.origen ??= MODE;
  record.entorno ??= entorno;
  record.idioma ??= idioma;
  try {
    await saveRun(record);
    channel.send('run');
  } catch (error) {
    console.error(error);
    notify('No pude guardar el registro de esta unidad');
  }
}

function draw(t) {
  const { dpr, ox, oy, s } = view;
  for (const [context, canvas] of [[ctx, projection], [benchCtx, benchCanvas]]) {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
  }
  if (app.phase === 'idle') return;

  if (app.phase === 'calibrating' || app.phase === 'manual') {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, view.w, view.h);
    if (app.phase === 'calibrating') {
      ctx.translate(ox, oy);
      return drawCross(ctx, app.marker, s, project.estacion.alto, app.frame.area);
    }
    // Las marcas manuales también siguen las cuatro esquinas delimitadas.
    ctx.fillStyle = '#fff';
    BASE.calibration.markers.forEach(([u, v], i) => {
      const x = view.warp ? ox + u * s : u * view.w;
      const y = view.warp ? oy + v * s * view.alto : v * view.h;
      ctx.beginPath();
      ctx.arc(x, y, BASE.calibration.markerRadius * (view.warp ? s : view.w), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillText(String(i + 1), x, y - 40);
    });
    return;
  }

  if (app.backgroundAt !== null && !simulated) return; // proyección apagada

  if (bench) {
    benchCtx.setTransform(dpr, 0, 0, dpr, ox * dpr, oy * dpr);
    bench.draw(benchCtx, s);
  }
  ctx.setTransform(dpr, 0, 0, dpr, ox * dpr, oy * dpr);
  if (app.demo) {
    const d = app.demo;
    drawDemo(ctx, s, { project: d.project, hands: app.hands, count: d.recorder.steps.length, last: d.last, lastBin: d.recorder.lastBin, notice: currentNotice(t), now: t, feedback: app.flash && t < app.flash.until ? app.flash : null });
    return;
  }
  if (app.framing) return drawFraming(ctx, s, { station: project.estacion, frame: app.frame, ruler: app.ruler });
  let notice = currentNotice(t);
  if (!notice && !app.calibration && !manual) notice = 'Sin calibrar: presiona C';
  // Debajo de la guía: un dibujo nunca tapa un error ni un aviso.
  const alerta = !manual && !app.teaching && engine.view.alerta;
  if (!app.teaching) mapeo.dibujar(ctx, s, { t, camara: !manual, colocando: app.colocando, error: Boolean(engine.view.error || controlError()), progreso: engine.view.progress, alerta });
  // Nada de la guía ni de los avisos ilumina lo que mide la cámara.
  const zonaActual = !manual && zonaDe(engine.step);
  if (zonaActual) {
    ctx.save();
    recortarZonas(ctx, s, project.estacion.alto, zonasDeCamara({ estacion: project.estacion, secuencia: { pasos: [engine.step] } }, 0));
  }
  drawProjection(ctx, s, {
    now: t,
    project,
    engine,
    hands: app.hands,
    notice,
    feedback: app.flash && t < app.flash.until ? app.flash : null,
    teaching: app.teaching?.name ?? null,
    detections: app.debug ? app.detections : null,
    experto: app.ayuda === 'experto',
    manual,
    idioma,
    controlError: controlError(),
  });
  if (zonaActual) ctx.restore();
  // La regla sobre la guía, en el borde contrario a la franja de texto.
  if (app.ruler) drawRuler(ctx, s, project.estacion, bandLayout(project).y0 > project.estacion.alto / 2 ? 0.03 : project.estacion.alto - 0.035);
  // Primero la guía y la franja de instrucciones, al final la corrección grande.
  if (alerta && zonaActual) {
    const zonas = zonasDeCamara(project, engine.index);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, s, s * project.estacion.alto);
    ctx.clip();
    recortarZonas(ctx, s, project.estacion.alto, zonas);
    dibujarAlerta(ctx, s, project.estacion.alto, alerta, { t, banda: bandLayout(project), otras: zonas.slice(0, -1) });
    ctx.restore();
  }
}

function loop(now) {
  requestAnimationFrame(loop);
  if (!app.manualClock) tick(now);
}
requestAnimationFrame(loop);

// ---------- Calibración ----------

async function calibrateAuto() {
  if (MODE !== 'camara' || app.phase !== 'run') return;
  app.phase = 'calibrating';
  log('Buscando nueve cruces. Deja libre la mesa.');
  const key = geometryKey();
  const camera = app.camera;
  try {
    const points = await calib.findMarkers(video, (i) => {
      if (app.phase !== 'calibrating' || key !== geometryKey() || camera !== app.camera) {
        throw new Error('Cambió la cámara o la proyección. Repite la calibración.');
      }
      app.marker = i;
    }, null, { markers: GRID, width: 800, partial: true });
    applyCalibration(fitGrid(points, project.estacion, { viewport: [view.w, view.h], frame: app.frame, dpr: devicePixelRatio }));
  } catch (error) {
    app.phase = 'run';
    notify(error.message);
  }
  app.marker = null;
}

function applyCalibration(calibration) {
  saveProfile({ ...calibration, dpr: devicePixelRatio }, cameraInfo(video));
  limpiarReferencias();
  app.calibration = calibration;
  app.phase = 'run';
  app.lastFrame = performance.now();
  motion.reset();
  gesture.reset();
  const fit = calibration.fit;
  notify(fit ? `Cámara calibrada · ${fit.count}/9 cruces${fit.count > 4 ? ' · Máximo estimado ' + fit.maxMm.toFixed(1) + ' mm' : ''}` : 'Cámara calibrada');
}

function addManualPoint(u, v) {
  if (app.phase !== 'manual') return;
  app.manualPoints.push([u, v]);
  if (app.manualPoints.length < 4) return log(`Haz clic en la marca ${app.manualPoints.length + 1}.`);
  try {
    const c = calib.calibrationFromPoints(app.manualPoints, 'manual', [view.w, view.h]);
    if (view.warp) {
      c.projectorPoints = BASE.calibration.markers.map(([u, v]) => tableToWindow(view, u, v * view.alto));
      c.H = calib.computeHomography(app.manualPoints, c.projectorPoints);
      if (!c.H) throw new Error('Repite la calibración de las cuatro marcas.');
    }
    applyCalibration(c);
  } catch (error) {
    app.phase = 'run';
    notify(error.message);
  }
}

// ---------- Órdenes, teclas y estado ----------

// Solo la mesa sabe si hubo actividad después del último mensaje al operador.
function activeUnit() {
  const r = engine.record;
  return Boolean(app.demo) || (r.estado === 'en curso' && r.inicio !== null && r.eventos.length > 0);
}

function mayReplace(msg) {
  if (msg.confirmedUnit === engine.record.id || (!activeUnit() && !msg.confirmedUnit)) return true;
  notify('La mesa cambió. Revisa la unidad antes de reemplazarla.');
  return false;
}

function restart() {
  app.flash = null;
  app.controlError = null;
  app.teaching = null;
  app.capturaZona = app.backgroundAt = null;
  const abandoned = engine.restart();
  if (abandoned) persist(abandoned);
  // La serie y la orden son de una sola unidad; operador y variante siguen.
  engine.setMeta({ serie: '', orden: '' });
  sensor.restart(engine.step?.id);
  app.detections = null;
  bench?.reset();
  motion.reset();
  gesture.reset();
}

// ---------- Evidencia y confirmación manual ----------

const controlError = () => (app.controlError?.unitId === engine.record.id && app.controlError.index === engine.index ? app.controlError.text : '');
const running = () => app.phase === 'run' && !app.demo && !app.demoStarting && !app.teaching && app.backgroundAt === null;

// Respuesta para quien mandó la orden (operador o puente): { name, eventoId?, ok, mensaje }.
function reply(msg, ok, mensaje) {
  channel.send('command-result', { name: msg.name, unitId: msg.unitId ?? null, index: msg.index ?? null, eventoId: msg.evidencia?.eventoId ?? null, ok, mensaje });
}

function evidence(msg) {
  // Una orden para otra mesa no se contesta ni se proyecta aquí.
  if (msg.to && msg.to !== instance) return;
  const target = { instance, unitId: engine.record.id, index: engine.index };
  const problem = orderProblem(msg, target)
    || (running() ? '' : 'La mesa no está ejecutando la secuencia.')
    || evidenceProblem(msg.evidencia, { ...target, mode: MODE, accepted: app.evidenceSeen });
  if (problem) {
    log(`Lectura rechazada: ${problem}`);
    return reply(msg, false, problem);
  }
  const before = engine.record.eventos.length;
  const result = engine.acceptEvidence({ ...msg.evidencia, unitId: target.unitId, index: target.index, simulado: simulated });
  // El motor anota también las lecturas que no cumplen; las que son de otro control, no.
  if (engine.record.eventos.length > before) {
    app.evidenceSeen.add(msg.evidencia.eventoId.trim());
    app.controlError = result.ok ? null : { unitId: target.unitId, index: target.index, text: result.mensaje };
    persist(engine.record);
  }
  if (result.ok) beep('taken');
  else {
    beep('error');
    showFeedback('error', feedbackShape(project, { kind: 'error', index: engine.index, code: 'control' }), 600);
  }
  notify(result.mensaje);
  reply(msg, result.ok, result.mensaje);
}

// La persona declara hecho el paso. Solo en modo manual: no comprueba nada por sí mismo.
function confirmStep() {
  if (!manual) return 'La confirmación manual solo vale con la mesa en modo manual.';
  if (!running()) return 'La mesa no está ejecutando la secuencia.';
  if (app.framing) return 'Termina el encuadre (C) antes de confirmar.';
  const step = engine.step;
  if (!step) return 'La unidad ya está terminada.';
  if (engine.view.error?.severity === 'bloquea') return engine.view.error.text;
  const events = engine.confirmManual(app.manualClock ? app.now : performance.now());
  if (!events.length) return controlError() || (step.verificacion?.metodo === 'camara' ? textsFor(idioma).needsCamera : controlText(step.control, idioma)) || 'Este paso no se puede confirmar a mano.';
  app.notice = null;
  app.controlError = null;
  app.confirmedAt = performance.now();
  handle(events);
  return '';
}

// Cambia lo que ejecuta la mesa. La unidad anterior ya se cerró con restart().
async function install(next, { variante = variant, entorno: env = entorno, idioma: lang = idioma } = {}) {
  const meta = engine.meta;
  base = next;
  variant = variante;
  entorno = env;
  idioma = lang;
  blocked = '';
  project = forVariant(base, variant);
  engine = newEngine(meta);
  bench = simulated ? createBench(project) : null;
  resize();
  if (app.phase === 'idle') showStart();
  else await prepareSensor();
}

const clean = (v) => String(v ?? '').trim().slice(0, 60);
const commands = {
  evidence,
  'confirm-manual': (msg) => {
    if (msg.to && msg.to !== instance) return;
    const problem = orderProblem(msg, { instance, unitId: engine.record.id, index: engine.index }) || confirmStep();
    if (problem) notify(problem);
    reply(msg, !problem, problem);
  },
  // Encuadre del modo manual. Sin valores, cada orden alterna.
  framing: () => {
    if (!manual || app.phase !== 'run') return;
    app.framing = !app.framing;
    app.ruler = app.framing;
    app.notice = null;
  },
  ruler: () => {
    if (manual && app.phase === 'run') app.ruler = !app.ruler;
  },
  // key, variante, entorno, idioma, serie y orden son opcionales: lo que falta se queda como está
  // (serie y orden son de una sola unidad: si faltan, quedan vacías). Todo se
  // valida antes de tocar la unidad en curso; si algo falla, sigue igual.
  load: async (msg) => {
    const wanted = { key: msg.key ?? null, variante: msg.variante || null, entorno: msg.entorno ?? entorno, mode: MODE };
    let next;
    try {
      next = await loadActiveProject(msg.key ?? undefined);
    } catch (error) {
      console.error(error);
      return refuse(msg, 'No pude leer el proyecto guardado.');
    }
    const problem = projectProblem(next, wanted, productionProblem);
    if (problem) return refuse(msg, problem);
    if (!mayReplace(msg)) return reply(msg, false, 'La mesa tiene otra unidad en curso.');
    if (app.demo) {
      app.demo = null;
      channel.send('demo', { active: false });
    }
    restart();
    const ids = variantsOf(next).map((v) => v.id);
    const variante = wanted.variante ?? (ids.includes(variant) ? variant : (ids[0] ?? null));
    await install(next, { variante, entorno: wanted.entorno, idioma: cleanLanguage(msg.idioma) ?? idioma });
    // Una orden de producción trae también la serie y la orden de la unidad que empieza.
    engine.setMeta({ serie: clean(msg.serie), orden: clean(msg.orden) });
    log(`Secuencia cargada: ${project.secuencia.producto}, versión ${project.secuencia.version}${entorno === 'produccion' ? ' (producción)' : ''}`);
    reply(msg, true, '');
    if (app.phase === 'run') warnCameraSteps();
  },
  // Datos de trazabilidad de la unidad: serie, orden, operador y variante. Cambiar la
  // variante cambia los pasos, así que reemplaza la unidad (con la misma confirmación).
  unit: async (msg) => {
    if (app.demo) return;
    const next = { serie: clean(msg.serie), orden: clean(msg.orden), operador: clean(msg.operador) };
    const wanted = variantsOf(base).some((v) => v.id === msg.variante) ? msg.variante : variant;
    if (wanted !== variant) {
      if (!mayReplace(msg)) return;
      restart();
      await install(base, { variante: wanted });
      log(`Variante: ${variantsOf(base).find((v) => v.id === variant)?.nombre}`);
    }
    engine.setMeta(next);
  },
  restart: (msg) => {
    if (app.demo || !mayReplace(msg)) return;
    restart();
    log('Siguiente unidad');
  },
  back: () => handle(engine.back()),
  background: () => captureBackground(),
  'background-full': () => captureBackground(true),
  teach: (msg) => startTeaching(msg.partId),
  debug: () => (app.debug = !app.debug),
  'demo-start': (msg) => startDemo(msg),
  'demo-stop': () => stopDemo(),
  'help-level': () => {
    app.ayuda = app.ayuda === 'experto' ? 'principiante' : 'experto';
    localStorage.setItem(HELP_KEY, app.ayuda);
    notify(app.ayuda === 'experto' ? 'Ayuda: experto. Solo se proyectan el objetivo y los errores.' : 'Ayuda: principiante. Se proyecta cada instrucción.');
  },
  force: (msg) => {
    if (msg.unitId && (msg.unitId !== engine.record.id || msg.index !== engine.index)) return;
    if (app.phase !== 'run' || app.framing || app.demo || app.teaching || app.backgroundAt !== null) return;
    const events = engine.force();
    if (!events.length && engine.step) notify(engine.controlPending ? controlText(engine.step.control, idioma) : 'Este paso no se puede saltar');
    handle(events);
  },
  calibrate: () => calibrateAuto(),
  'calibrate-manual': () => {
    if (MODE !== 'camara' || app.phase !== 'run') return;
    app.manualPoints = [];
    app.phase = 'manual';
    log('Haz clic en la marca 1 sobre la imagen de la cámara.');
  },
  'manual-point': (msg) => addManualPoint(msg.u, msg.v),
  mirror: () => {
    if (MODE === 'camara') applyCalibration({ H: calib.MIRROR, mode: 'espejo', viewport: [view.w, view.h], at: Date.now() });
  },
  camera: (msg) => switchCamera(msg.deviceId),
  sound: () => {
    app.sound = !app.sound;
    localStorage.setItem(SOUND_KEY, app.sound ? 'si' : 'no');
    showSound();
    notify(`Sonido ${app.sound ? 'encendido' : 'apagado'}`);
  },
};

function onMessage(msg) {
  if (msg.type === 'hello') {
    if (msg.sync) sendState(app.now);
    app.operatorSeen = performance.now();
    app.operatorLive = Boolean(msg.live);
  }
  if (msg.type !== 'command' || (msg.to && msg.to !== instance) || !Object.hasOwn(commands, msg.name)) return;
  if (manual && CAMERA_ONLY.has(msg.name)) return notify('La mesa está en modo manual: no usa cámara.');
  commands[msg.name](msg);
}

// Órdenes que necesitan la cámara.
const CAMERA_ONLY = new Set(['background', 'background-full', 'teach', 'debug', 'calibrate', 'calibrate-manual', 'manual-point', 'mirror', 'camera']);

function refuse(msg, problem) {
  notify(problem);
  reply(msg, false, problem);
}

window.addEventListener('keydown', (e) => {
  // Solo el ajuste del encuadre se repite con la tecla sostenida.
  if ((e.repeat && !(manual && app.framing && /^Arrow|^[-+=*_]$/.test(e.key))) || e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (manual && app.phase === 'run') {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (performance.now() - app.confirmedAt < KEY_GUARD_MS) return;
      const problem = confirmStep();
      if (problem) notify(problem);
      return;
    }
    if ((app.framing || app.ruler) && adjust(e.key, e.shiftKey)) return e.preventDefault();
    if (key === 'c' || key === 'l') return commands[key === 'c' ? 'framing' : 'ruler']();
    if (key === 'm' || key === 'b' || key === 'd') return;
  }
  const name = { c: 'calibrate', m: 'calibrate-manual', b: e.shiftKey ? 'background-full' : 'background', n: 'force', p: 'back', r: 'restart', v: 'sound', d: 'debug', a: 'help-level' }[key];
  if (name === 'restart' && activeUnit()) {
    if (!app.demo && confirm('La unidad en curso se guardará como abandonada. ¿Empezar otra?')) {
      commands.restart({ confirmedUnit: engine.record.id });
    }
  } else if (name) commands[name]({});
  else if (key === 'f') {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  }
});

function log(text) {
  console.info(text);
  channel.send('event', { text, at: Date.now() });
}

const currentNotice = (t = app.now) => (app.notice && t < app.notice.until ? app.notice.text : '');

function showSound() {
  $('start-sound').textContent = `Sonido: ${app.sound ? 'encendido' : 'apagado'}`;
}

function notify(text) {
  app.notice = { text, until: app.now + 4000 };
  log(text);
}

let stepMark = { key: null, at: 0 };
function sendState(t) {
  app.lastState = t;
  const record = engine.record;
  const step = engine.step;
  // Cuándo empezó el paso en curso (hora real): el tablero compara contra su tiempo típico.
  if (stepMark.key !== `${record.id}:${engine.index}`) stepMark = { key: `${record.id}:${engine.index}`, at: Date.now() };
  channel.send('state', {
    mode: MODE,
    entorno,
    idioma,
    problema: blocked,
    pasoId: step?.id ?? null,
    control: step?.control ?? null,
    controlPending: Boolean(engine.controlPending),
    framing: app.framing,
    ruler: app.ruler,
    phase: app.phase,
    producto: project.secuencia.producto,
    version: project.secuencia.version,
    estado: project.secuencia.estado,
    index: engine.index,
    error: engine.view.error?.text || controlError(),
    pasos: engine.record.pasos,
    stepLabels: project.secuencia.pasos.map(p => p.mapeo?.visual ? instructionText(p, idioma) : p.tipo === 'girar' ? 'Giro' : p.tipo === 'confirmar' ? 'Revisión' :
      project.piezas.find(piece => piece.id === p.objetivo?.pieza)?.nombre ?? instructionText(p, idioma)),
    calibration: app.calibration?.mode ?? null,
    cameraLost: !manual && app.phase === 'run' && t - app.lastFrame > CAMERA_LOST_MS,
    sound: app.sound,
    ayuda: app.ayuda,
    demo: app.demo ? { pasos: app.demo.recorder.steps.length } : null,
    sensor: {
      usesCamera: !manual && usesCamera(),
      usesParts: project.secuencia.pasos.some((s) => s.tipo === 'colocar' && s.verificacion?.metodo === 'camara'),
      background: fondoListo(step),
      zona: Boolean(zonaDe(step)),
      mesaCompleta: sensor.hasBackground(),
      capturandoZona: Boolean(app.capturaZona),
      teaching: app.teaching?.partId ?? null,
      taught: Object.keys(learning.piezas),
      piezas: project.piezas.map((p) => ({ id: p.id, nombre: p.nombre })),
      detections: app.detections?.length ?? null,
    },
    camera: app.camera ? { deviceId: app.camera.deviceId } : null,
    hands: app.hands.map((h) => ({ pinching: h.pinching, image: h.image })),
    unitId: record.id,
    // Mismo criterio que restart() para registrar una unidad a medias; una demostración
    // en curso también cuenta como trabajo activo.
    activeUnit: activeUnit(),
    inicio: record.inicio,
    fin: record.fin,
    projectKey: versionKey(project),
    secuenciaId: project.secuencia.id,
    pasoDesde: stepMark.at,
    serie: record.serie ?? '',
    orden: record.orden ?? '',
    operador: record.operador ?? '',
    variante: variant,
    variantes: variantsOf(base),
    stationName: project.estacion.nombre,
    hint: engine.view.hint ?? '',
    progress: engine.view.progress ?? 0,
    picked: Boolean(engine.view.picked),
    stepType: step?.tipo ?? null,
    method: step?.verificacion?.metodo ?? null,
    canForce: !app.demo && !app.teaching && app.backgroundAt === null && app.phase === 'run' && !app.framing && !engine.controlPending && puedeForzar(step),
    notice: currentNotice(t),
    capturing: app.backgroundAt !== null,
    debug: app.debug,
    manualCount: app.manualPoints.length,
  });
  // Fotos de la cámara solo si el operador no pudo abrirla en vivo (por ejemplo, en Safari).
  // En modo simulado o manual no hay cámara: se manda lo que muestra la mesa.
  const source = simulated || manual ? 'mesa' : video.readyState >= 2 && !app.operatorLive ? 'camara' : null;
  if (source && !app.sendingThumb && performance.now() - app.operatorSeen < 3000 && t - app.lastThumb >= (source === 'mesa' ? 200 : 100)) sendThumbnail(t, source);
}

const thumb = document.createElement('canvas');
async function sendThumbnail(t, source) {
  app.lastThumb = t;
  const g = thumb.getContext('2d');
  if (source === 'mesa') {
    // El área de trabajo, con las piezas simuladas debajo de lo proyectado.
    const { dpr, ox, oy, s } = view;
    const area = [ox * dpr, oy * dpr, s * dpr, s * project.estacion.alto * dpr];
    thumb.width = Math.min(1120, Math.round(area[2]));
    thumb.height = Math.round(thumb.width * project.estacion.alto);
    g.fillStyle = '#000';
    g.fillRect(0, 0, thumb.width, thumb.height);
    for (const c of [benchCanvas, projection]) g.drawImage(c, ...area, 0, 0, thumb.width, thumb.height);
  } else {
    thumb.width = 480;
    thumb.height = Math.round((480 * video.videoHeight) / video.videoWidth);
    g.drawImage(video, 0, 0, thumb.width, thumb.height);
  }
  app.sendingThumb = true;
  const blob = await new Promise((resolve) => thumb.toBlob(resolve, 'image/jpeg', simulated ? 0.91 : 0.75));
  app.sendingThumb = false;
  if (blob) channel.send('frame', { blob });
}

// Sin animación (antes de empezar o en segundo plano) el operador sigue viendo la mesa.
setInterval(() => {
  if (performance.now() - app.lastState > 500 && !app.manualClock) sendState(performance.now());
}, 500);
window.addEventListener('pagehide', () => channel.send('bye'));

// Depuración y pruebas: __industrial.tick(t) avanza un cuadro a mano.
window.__industrial = {
  app,
  view,
  tick,
  mapeo,
  get engine() {
    return engine;
  },
  get bench() {
    return bench;
  },
  get detections() {
    return app.detections;
  },
};
