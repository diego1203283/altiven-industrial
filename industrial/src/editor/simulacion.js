// Recorrer la secuencia con el mouse, sin cámara. Usa el mismo motor que la mesa, así que
// los avisos son los reales. El mouse es la mano, presionar es pellizcar y la rueda gira.
// En los pasos verificados por cámara, un clic deja la pieza sobre la mesa.

import { createEngine } from '../dominio/motor.js';
import { RULES } from '../dominio/reglas.js';
import { RAD, inside, cmToTable } from '../dominio/unidades.js';
import { zonaDe } from '../mapeo/elementos.js';
import { CELDAS, DENTRO, datosDeZona, desplazar, mapaDeZona, propiedades } from '../dominio/zona.js';

export function createSimulation(project, options) {
  const engine = createEngine(project, options);
  const { estacion } = project;
  let pointer = null; // { x, y }
  let down = false;
  let angle = 0; // radianes
  let placed = null; // { x, y, angle } de la pieza dejada en este paso

  const byCamera = () => engine.step?.tipo === 'colocar' && engine.step.verificacion.metodo === 'camara';

  const zona = () => zonaDe(engine.step);

  // Huella de ensayo: la forma de la zona, un poco más chica, donde se dejó.
  let huella = null;
  function forma() {
    const z = datosDeZona(zona());
    const c = Math.cos(placed.angle), n = Math.sin(placed.angle);
    return desplazar(z.puntos, -0.01).map(([x, y]) => [placed.x + (x - z.x) * c - (y - z.y) * n, placed.y + (x - z.x) * n + (y - z.y) * c]);
  }
  function deteccion() {
    const clave = [engine.index, placed.x, placed.y, placed.angle].join();
    if (huella?.clave !== clave) {
      const puntos = forma();
      const mapa = mapaDeZona({ puntos }, CELDAS, Math.round(CELDAS * estacion.alto));
      const celdas = [];
      mapa.forEach((v, i) => v === DENTRO && celdas.push(i));
      const p = propiedades(puntos);
      huella = { clave, d: { partId: null, x: p.x, y: p.y, angle: p.angulo, elongation: p.alargamiento, areaCm2: Math.abs(p.area) * estacion.anchoCm ** 2, celdas, emptyLike: false } };
    }
    return huella.d;
  }

  function onControl({ x, y }) {
    const radius = cmToTable(RULES.buttonRadiusCm, estacion.anchoCm);
    return Math.hypot(estacion.boton.x - x, estacion.boton.y - y) < radius || estacion.contenedores.some((b) => inside(b, x, y));
  }

  return {
    engine,
    move(x, y) {
      pointer = { x, y };
    },
    press() {
      down = true;
      // La pieza solo se puede dejar después de tomarla de su contenedor.
      if (pointer && zona()) placed = { ...pointer, angle };
      else if (pointer && byCamera() && (engine.view.picked || !engine.step.objetivo.contenedor) && !onControl(pointer)) {
        placed = { ...pointer, angle };
      }
    },
    release() {
      down = false;
    },
    leave() {
      pointer = null;
      down = false;
    },
    turn(degrees) {
      angle += degrees * RAD;
      if (placed && !down) placed.angle = angle;
    },
    get placed() {
      return placed;
    },
    // Contorno de la pieza de ensayo en un paso con zona de detección.
    get forma() {
      return placed && zona() ? forma() : null;
    },
    get pointer() {
      return pointer && { ...pointer, down, angle };
    },
    update(t) {
      const hands = pointer
        ? [{ id: 1, seen: true, pinching: down, point: [pointer.x, pointer.y], angle, points: [[pointer.x, pointer.y]] }]
        : [];
      const detections = placed && zona() ? [deteccion()] : placed ? [{ partId: engine.step?.objetivo.pieza, x: placed.x, y: placed.y, angle: placed.angle, emptyLike: false }] : [];
      const events = engine.update({ t, hands, detections, sensor: 'ok' });
      if (events.some((e) => e.type === 'done')) placed = null;
      return events;
    },
    force() {
      placed = null;
      return engine.force();
    },
    back() {
      placed = null;
      return engine.back();
    },
    restart() {
      placed = null;
      angle = 0;
      engine.restart();
    },
  };
}
