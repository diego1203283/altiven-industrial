// El mapeo en la mesa: dibuja lo de cada paso encima de la guía y atiende sus botones con el
// puntero (mouse o táctil) y con la punta del índice que ve la cámara. La mesa decide qué
// hace cada botón; aquí no se toca el motor.

import { botonesDe, proyectables, zonaDe, contiene } from './elementos.js';
import { LIBRE, datosDeZona, desplazar, franjaDeLectura } from '../dominio/zona.js';
import { crearBotones, faltaConfirmar } from './botones.js';
import { dibujarElemento, dibujarMapeo, dibujarCalco, crearImagenes } from './dibujar.js';
import { partShape } from '../proyeccion/dibujar.js';

const INDICE = 8; // punta del índice en los 21 puntos de MediaPipe

// Zonas que la cámara compara en este paso: el destino y lo que ya verificó antes. Ahí no se
// proyecta nada dibujado, para no cambiarle el color a lo que está midiendo.
export function zonasDeCamara(project, index) {
  return project.secuencia.pasos.slice(0, index + 1)
    .filter((s) => (s.tipo === 'colocar' && s.verificacion?.metodo === 'camara') || zonaDe(s))
    .map((s) => {
      const zona = zonaDe(s);
      if (!zona) return partShape(project, s);
      const z = datosDeZona(zona);
      const libre = s === project.secuencia.pasos[index] ? franjaDeLectura(zona, project.estacion?.anchoCm) : LIBRE;
      return z && { type: 'poligono', x: z.x, y: z.y, angle: 0, exacto: z.puntos, puntos: desplazar(z.puntos, libre) };
    }).filter(Boolean);
}

export function recortarZonas(ctx, s, alto, zonas) {
  for (const z of zonas) {
    if (z.type === 'poligono') {
      // Dos recortes: en una muesca angosta el contorno ampliado se puede cruzar.
      for (const puntos of [z.puntos, z.exacto]) {
        ctx.beginPath();
        ctx.rect(-s, -s, s * 3, s * (alto + 2));
        puntos.forEach(([x, y], k) => (k ? ctx.lineTo(x * s, y * s) : ctx.moveTo(x * s, y * s)));
        ctx.closePath();
        ctx.clip('evenodd');
      }
      continue;
    }
    ctx.beginPath();
    ctx.rect(-s, -s, s * 3, s * (alto + 2));
    // El contorno va en sentido propio: con «evenodd» basta con que quede dentro.
    const c = Math.cos(z.angle), n = Math.sin(z.angle);
    if (z.type === 'ellipse') {
      ctx.moveTo((z.x + (z.w / 2) * c) * s, (z.y + (z.w / 2) * n) * s);
      ctx.ellipse(z.x * s, z.y * s, (z.w / 2) * s, (z.h / 2) * s, z.angle, 0, Math.PI * 2);
    } else {
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([i, j], k) => {
        const x = (z.x + (i * z.w * c) / 2 - (j * z.h * n) / 2) * s, y = (z.y + (i * z.w * n) / 2 + (j * z.h * c) / 2) * s;
        if (k) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.closePath();
    }
    ctx.clip('evenodd');
  }
}

// deps: { canvas, punto(event) → [x, y] de mesa, proyecto(), motor(), activa() }
export function crearMapeoMesa({ canvas, punto, proyecto, motor, activa }) {
  const botones = crearBotones();
  const imagen = crearImagenes(() => proyecto().secuencia.recursos);
  const punteros = new Map(); // pointerId → [x, y] mientras está presionado
  let visto = null;
  const toques = []; // toques nuevos, para los botones sin permanencia

  const pasoActual = () => motor().step;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !activa()) return;
    const p = punto(e);
    if (!botonesDe(pasoActual()).some((b) => contiene(b, ...p))) return;
    punteros.set(e.pointerId, p);
    toques.push(p);
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (punteros.has(e.pointerId)) punteros.set(e.pointerId, punto(e));
  });
  for (const tipo of ['pointerup', 'pointercancel']) canvas.addEventListener(tipo, (e) => punteros.delete(e.pointerId));

  return {
    botones,
    // Un cuadro. Devuelve los botones recién accionados.
    actualizar(t, manos) {
      const m = motor();
      const paso = m.step;
      const clave = `${m.record.id}:${m.index}`;
      botones.entrar(clave, t);
      if (visto !== clave) imagen.reiniciar();
      visto = clave;
      if (!paso || !activa()) {
        toques.length = 0;
        return [];
      }
      const dedos = manos.filter((h) => h.seen !== false && h.points?.[INDICE]).map((h) => h.points[INDICE]);
      // Un toque más corto que un cuadro también vale en un botón sin permanencia.
      const todos = [...dedos, ...punteros.values(), ...toques.splice(0)];
      return botones.actualizar(paso, t, todos);
    },
    // '' si ya se puede avanzar desde el botón.
    falta: () => faltaConfirmar(botones.pendientes(pasoActual())),
    // El letrero se dibuja al final en apps/mesa.js. Aquí solo cambia el color de la guía.
    dibujar(ctx, s, { t, camara = false, error = false, progreso = 0, alerta = null, colocando = false }) {
      const p = proyecto();
      const m = motor();
      const paso = m.step;
      if (!paso) return;
      const guia = colocando && zonaDe(paso);
      const elementos = proyectables(paso).filter((e) => e !== guia);
      const calco = p.secuencia.calco;
      if (!elementos.length && !calco?.proyectar && !alerta && !guia) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, s, s * p.estacion.alto);
      ctx.clip();
      ctx.save();
      if (camara) recortarZonas(ctx, s, p.estacion.alto, zonasDeCamara(p, m.index));
      if (calco?.proyectar) dibujarCalco(ctx, s, calco, imagen);
      dibujarMapeo(ctx, s, elementos, {
        t, inicio: botones.inicio, limpio: Boolean(p.secuencia.mapeoLimpio), imagen, botones,
        quieto: camara && paso.verificacion?.metodo === 'camara', midiendo: camara, anchoCm: p.estacion.anchoCm,
        avance: { hechos: m.index, total: p.secuencia.pasos.length },
        estado: error ? 'error' : 'bien', progreso, alertaZona: alerta,
      });
      ctx.restore();
      if (guia && !guia.oculto) dibujarElemento(ctx, s, guia, { t, quieto: true, limpio: true });
      ctx.restore();
    },
    hayBotones: () => botonesDe(pasoActual()).length > 0,
  };
}
