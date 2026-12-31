// Vista en vivo del mapeo: proyecta limpio el paso que se está editando, sin tiradores. Es un
// ensayo: no tiene motor, cámara ni registros. Usa el mismo dibujo y el mismo encuadre que la
// mesa en modo manual, así que lo que se alinea aquí queda alineado allá.

import { abrirCanalVivo } from '../mapeo/canal-vivo.js';
import { crearBotones, faltaConfirmar } from '../mapeo/botones.js';
import { botonesDe, contiene, proyectables, zonaDe } from '../mapeo/elementos.js';
import { recortarZonas, zonasDeCamara } from '../mapeo/mesa.js';
import { crearImagenes, dibujarCalco, dibujarElemento, dibujarMapeo } from '../mapeo/dibujar.js';
import { FRAME_KEY, FULL_FRAME, frameKey, loadFrame, saveFrame, projectorView, projectCanvas, windowToTable, validArea, adjustFrame, drawFraming } from '../proyeccion/encuadre.js';
import { drawCross, GRID, gridTargets } from '../proyeccion/calibracion.js';
import { pintarArea } from '../mapeo/area-proyector.js';
import { dibujarAlerta } from '../mapeo/alerta.js';

const id = crypto.randomUUID();
const canvas = document.getElementById('vivo');
const aviso = document.getElementById('aviso');
const g = canvas.getContext('2d');
let visto = null;
let cuadro = null;
let recursos = {};
let encuadrando = false;
let encuadre = FULL_FRAME;
const imagen = crearImagenes(() => recursos);
const botones = crearBotones();
const punteros = new Map();
const toques = [];
let marca = null;
let vence;
let areaPrevia = null;
let vistaActual = null;
let camara = null; // { dedos, pausa, zona, manos, recibido }: lo que el editor ve con la cámara calibrada
let camaraUtil = false; // el cuadro anterior había dedos válidos
const CAMARA_VIGENTE_MS = 600; // sin noticias de la cámara en este tiempo, nadie está encima

function finalizar() {
  clearTimeout(vence);
  marca = null;
  if (areaPrevia && vistaActual) projectCanvas(canvas, vistaActual);
  areaPrevia = null;
  punteros.clear();
  toques.length = 0;
  botones.soltar(); // al volver de calibrar, un dedo que se quedó encima no acciona nada
}

function geometria() {
  return {
    id, viewport: [innerWidth, innerHeight], dpr: devicePixelRatio,
    clave: frameKey(cuadro.estacion, innerWidth, innerHeight), frame: encuadre,
    targets: gridTargets(vistaActual),
    completa: Boolean(document.fullscreenElement),
  };
}

function actualizarVista(solicitud) {
  if (!cuadro) return;
  finalizar();
  encuadre = loadFrame(cuadro.estacion, innerWidth, innerHeight);
  vistaActual = projectorView(cuadro.estacion, innerWidth, innerHeight, encuadre);
  projectCanvas(canvas, vistaActual);
  canal.enviar('proyector', { vista: geometria(), solicitud: typeof solicitud === 'string' ? solicitud : null });
}

const canal = abrirCanalVivo((m) => {
  if (m.tipo === 'cuadro') {
    if (m.recursos) recursos = m.recursos;
    const otra = JSON.stringify(cuadro?.estacion) !== JSON.stringify(m.estacion);
    if (cuadro?.paso?.id !== m.paso?.id) camara = null;
    cuadro = m;
    if (otra) actualizarVista();
    aviso.hidden = true;
  } else if (m.tipo === 'buscar-vista') {
    saludar();
    if (cuadro) canal.enviar('proyector', { vista: geometria() });
  } else if (m.tipo === 'area' && cuadro && m.id === id && !marca && m.clave === geometria().clave) {
    if (!m.area) return finalizar();
    if (!validArea(m.area)) return;
    if (m.guardar) {
      saveFrame(cuadro.estacion, innerWidth, innerHeight, { ...FULL_FRAME, area: m.area });
      return actualizarVista(m.guardar);
    }
    clearTimeout(vence);
    areaPrevia = m.area;
    projectCanvas(canvas, {});
    vence = setTimeout(finalizar, 4500);
  } else if (m.tipo === 'marca' && m.id === id && cuadro) {
    if (marca && marca.sesion !== m.sesion) return;
    if (m.i !== null && !GRID[m.i]) return;
    finalizar();
    encuadrando = false;
    marca = m;
    // Si se cierra el editor o se interrumpe su cámara, recuperar el dibujo.
    vence = setTimeout(finalizar, 5000);
  } else if (m.tipo === 'dedos' && m.id === id) {
    camara = m.apagado ? null : { ...m, recibido: performance.now() };
  } else if (m.tipo === 'fin-marcas' && marca?.sesion === m.sesion) {
    finalizar();
  } else if (m.tipo === 'adios') {
    finalizar();
    cuadro = null; // se vuelve a llamar al editor cada segundo
    aviso.hidden = false;
  }
});
const saludar = () => canal.enviar('hola');
saludar();
setInterval(() => !cuadro && saludar(), 1000);
window.addEventListener('pagehide', () => canal.enviar('adios', { id }));
window.addEventListener('resize', actualizarVista);
document.addEventListener('fullscreenchange', actualizarVista);
window.addEventListener('storage', (e) => {
  if (e.key === FRAME_KEY || e.key === null) actualizarVista();
});

const punto = (e) => {
  return windowToTable(vistaActual, e.clientX / innerWidth, e.clientY / innerHeight);
};
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !cuadro || marca || areaPrevia) return;
  punteros.set(e.pointerId, punto(e));
  toques.push(punto(e));
});
canvas.addEventListener('pointermove', (e) => punteros.has(e.pointerId) && punteros.set(e.pointerId, punto(e)));
for (const t of ['pointerup', 'pointercancel', 'pointerleave']) canvas.addEventListener(t, (e) => punteros.delete(e.pointerId));
canvas.addEventListener('dblclick', (e) => {
  if (marca || areaPrevia) return;
  if (!cuadro || !botonesDe(cuadro.paso).length) completa(e);
});
function completa() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}
window.addEventListener('keydown', (e) => {
  if (marca || areaPrevia || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'F11' || e.key.toLowerCase() === 'f') {
    e.preventDefault();
    completa();
  } else if (e.key.toLowerCase() === 'c' && cuadro) {
    encuadrando = !encuadrando;
    botones.soltar();
  }
  else if (encuadrando) {
    const nuevo = adjustFrame(encuadre, e.key, { w: innerWidth, h: innerHeight, alto: cuadro.estacion.alto, fine: e.shiftKey });
    if (!nuevo) return;
    e.preventDefault();
    saveFrame(cuadro.estacion, innerWidth, innerHeight, nuevo);
    actualizarVista();
  }
});

function ciclo(t) {
  requestAnimationFrame(ciclo);
  const d = Math.min(2, devicePixelRatio || 1);
  const [w, h] = [Math.round(innerWidth * d), Math.round(innerHeight * d)];
  if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, w, h);
  if (!cuadro) return;
  if (areaPrevia) return pintarArea(g, areaPrevia, w, h, false);
  const v = vistaActual;
  g.setTransform(d, 0, 0, d, v.ox * d, v.oy * d);
  if (marca) {
    drawCross(g, marca.i, v.s, cuadro.estacion.alto, encuadre.area);
    if (!marca.pintada) {
      const actual = marca;
      actual.pintada = true;
      requestAnimationFrame(() => {
        if (actual === marca) canal.enviar('marca-visible', { sesion: actual.sesion, i: actual.i, vista: geometria() });
      });
    }
    return;
  }
  if (encuadrando) return drawFraming(g, v.s, { station: cuadro.estacion, frame: encuadre, ruler: true });
  const { paso } = cuadro;
  botones.entrar(paso?.id ?? null, t);
  if (visto !== paso?.id) imagen.reiniciar();
  visto = paso?.id;
  document.body.classList.toggle('con-botones', botonesDe(paso).length > 0);
  // Dedos de la cámara: solo con la calibración vigente y sin pausa del editor (calibrando o
  // editando). Si se pierden o se pausan, se olvida qué estaba encima: al volver hay que
  // retirar el dedo antes de accionar otra vez.
  const cam = camara && (!camara.pasoId || camara.pasoId === paso?.id) && t - camara.recibido < CAMARA_VIGENTE_MS ? camara : null;
  const activa = Boolean(cam?.usaDedos && !cam.pausa);
  const dedos = activa ? cam.dedos : [];
  // Durante la pausa actualizar([]) destraba los botones. Bloquearlos también
  // al reanudar hasta ver que el índice salió del botón del paso nuevo.
  if (activa !== camaraUtil) botones.soltar();
  camaraUtil = activa;
  for (const b of botones.actualizar(paso, t, [...punteros.values(), ...toques.splice(0), ...dedos])) {
    if (b.accion === 'avanzar') {
      if (!faltaConfirmar(botones.pendientes(paso))) canal.enviar('ir', { paso: 1 });
    } else if (b.accion === 'anterior') canal.enviar('ir', { paso: -1 });
    else if (b.accion === 'reiniciar') canal.enviar('ir', { paso: 'inicio' });
    else botones.marcar(b);
  }
  g.save();
  g.beginPath();
  g.rect(0, 0, v.s, v.s * cuadro.estacion.alto);
  g.clip();
  // Con el avance por zona activo la cámara mide la mesa: como en la mesa real, la zona no se
  // ilumina y lo que se proyecta queda quieto.
  const midiendo = Boolean(paso && cam?.zona?.recorta);
  const colocando = midiendo && (cam.zona.colocando || cam.motivo === 'editando');
  // Capturar la referencia sin la línea, para que al cambiar el diámetro no
  // aparezca la línea anterior como una pieza.
  const sinLinea = midiendo && cam.motivo === 'capturando';
  const guia = (colocando || sinLinea) && zonaDe(paso);
  if (midiendo) recortarZonas(g, v.s, cuadro.estacion.alto, zonasDeCamara({ estacion: cuadro.estacion, secuencia: { pasos: [paso] } }, 0));
  if (cuadro.calco?.proyectar) dibujarCalco(g, v.s, cuadro.calco, imagen);
  dibujarMapeo(g, v.s, proyectables(paso).filter((e) => e !== guia), { t, inicio: botones.inicio, limpio: cuadro.limpio, imagen, botones, quieto: midiendo, midiendo, anchoCm: cuadro.estacion.anchoCm, avance: { hechos: cuadro.index, total: cuadro.total }, estado: 'bien', alertaZona: cam?.zona?.alerta });
  // Pieza mal puesta: contornos en rojo y el letrero grande, dentro del mismo recorte de la zona
  // (no la ilumina). El editor calcula la misma luz para que el sensor no la tome por una pieza.
  if (midiendo && !cam.pausa && cam.zona.alerta) dibujarAlerta(g, v.s, cuadro.estacion.alto, cam.zona.alerta, { t });
  // Los demás avisos de cámara se quedan en el editor.
  if (midiendo && !cam.pausa && !cam.zona.alerta && cam.zona.progreso > 0) {
    g.fillStyle = '#46e4ff';
    g.fillRect(v.s * 0.35, v.s * (cuadro.estacion.alto - 0.024), v.s * 0.3 * Math.min(1, cam.zona.progreso), v.s * 0.0044);
  }
  g.restore();
  if (guia && !guia.oculto && !sinLinea) {
    g.save();
    g.beginPath();
    g.rect(0, 0, v.s, v.s * cuadro.estacion.alto);
    g.clip();
    dibujarElemento(g, v.s, guia, { t, quieto: true, limpio: true });
    g.restore();
  }
  if (cam) dibujarDedos(g, v.s, paso, cam);
}

function dibujarDedos(g, s, paso, cam) {
  const v = vistaActual;
  const d = Math.min(2, devicePixelRatio || 1);
  g.save();
  g.setTransform(d, 0, 0, d, v.ox * d, v.oy * d);
  g.lineWidth = Math.max(2, s * 0.003);
  for (const [x, y] of cam.dedos ?? []) {
    const encima = botonesDe(paso).some((b) => contiene(b, x, y));
    g.strokeStyle = encima ? '#48e280' : '#46e4ff';
    g.fillStyle = encima ? '#48e280' : '#46e4ff';
    g.beginPath();
    g.arc(x * s, y * s, s * 0.014, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(x * s, y * s, s * 0.003, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}
requestAnimationFrame(ciclo);
window.__vivo = { get cuadro() { return cuadro; }, botones };
