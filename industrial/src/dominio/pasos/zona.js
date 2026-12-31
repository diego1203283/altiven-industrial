// Paso con zona de detección: avanza solo cuando la cámara ve la pieza completa, centrada,
// orientada y quieta. No pide tomarla de un contenedor ni acepta botones.
//
// vista (opcional, la arma la mesa): { oculto: parte de la zona que no se puede mirar, 0 a 1 }
//
// Alerta de pieza mal puesta: la respuesta trae `alerta` ({ texto, color, zona, pieza: { casco },
// causas, movimiento: { dx, dy } | null, giroGrados }) mientras la pieza se ve tocando la zona pero mal puesta, y null el resto del tiempo.
// Nace solo con una causa medible, sin manos ni zona tapada, sostenida `alertaMs`. Se quita al
// quedar bien, al retirarla, con una mano encima o si la cámara deja de ver. Mientras está
// puesta el paso no avanza. movimiento: cm en ejes de la mesa (+y hacia abajo) que hay que mover
// la pieza hacia lo pedido; giroGrados: cuánto girarla (+ horario). Sin corrección medible: null y 0.
// Una lectura suelta sin causa (ruido) no reinicia la cuenta ni quita la alerta durante GRACIA_MS.

import { cmToTable, RAD, axisDiff } from '../unidades.js';
import { error, SENSOR_PROBLEMS } from '../errores.js';
import { createTimers } from './comun.js';
import { CELDAS, alertaDe, datosDeZona, distanciaAZona, indicacion, mapaDeZona, margenDeGuia, medirZona } from '../zona.js';

const OCULTO = 0.02;
const VIEJA_MS = 1200; // sin una lectura nueva en este tiempo se empieza a contar otra vez
const LIBRE_MS = 300;
const CORREGIDA_MS = 250; // quieta y bien este tiempo antes de quitar la alerta (evita parpadeo)
const GRACIA_MS = 400; // una causa vista hace menos que esto sigue contando (lecturas con ruido)
const MAL = ['mal', 'chica', 'varias'];

export function createZona(el, { rules, station }) {
  const zona = datosDeZona(el);
  const mapa = zona && mapaDeZona(zona, CELDAS, Math.round(CELDAS * station.alto));
  const cerca = cmToTable(rules.handClearCm, station.anchoCm);
  const timers = createTimers();
  let ultima = null; // la última lista de detecciones medida
  let medida = null;
  let leidaEn = -Infinity;
  let ancla = null; // { x, y, angulo, desde, lecturas } desde que está bien y quieta
  // Solo cuenta lo que se puso en este paso: antes hay que ver la zona libre o la pieza mal.
  // Así la pieza de la unidad anterior, o la de un retroceso, no se da por buena sola.
  let listo = false;

  const aviso = alertaDe(el);
  let alerta = false;
  let causaEn = -Infinity; // última lectura vigente con una causa medible
  // Una pieza que no toca la zona se confunde con una mano o un brazo que llega: con una mano a
  // menos de este alcance (más allá del de las manos) no se avisa por ella.
  const lejosMano = cerca + cmToTable(aviso.cercaCm, station.anchoCm);

  const parar = (respuesta) => {
    ancla = null;
    return { progress: 0, ...respuesta };
  };
  const conAlerta = (respuesta) => {
    if (!alerta || !medida) return { ...respuesta, alerta: null };
    // Ya corregida (o sin causa en esta lectura): sin flechas, solo el aviso hasta que se quite.
    const corrige = medida.alerta === true;
    const mov = corrige && medida.movimiento ? { dx: medida.movimiento.dx, dy: medida.movimiento.dy } : null;
    return {
      ...respuesta,
      alerta: {
        texto: aviso.texto, color: aviso.color, zona: zona.puntos, pieza: { casco: medida.casco ?? [], x: medida.x, y: medida.y }, causas: medida.causas ?? [],
        margen: margenDeGuia(el, true, station.anchoCm), flechas: el.alertaFlechas !== false, movimiento: mov,
        giroGrados: corrige && Number.isFinite(medida.giroGrados) ? medida.giroGrados : 0,
      },
    };
  };

  const correr = ({ t, hands, detections, sensor, vista }) => {
    if (sensor !== 'ok') return parar({ error: error('sensor', `Verificación detenida. ${SENSOR_PROBLEMS[sensor] ?? SENSOR_PROBLEMS['no-disponible']}`) });
    if (!detections || !zona) return parar({ hint: 'Retira las manos un momento para que la cámara vea la mesa' });
    const nueva = detections !== ultima;
    if (nueva) {
      ultima = detections;
      medida = medirZona(el, zona, detections, mapa, station.anchoCm);
      leidaEn = t;
    }
    const mano = hands.some((h) => [h.point, ...(h.points ?? [])].some(([x, y]) => distanciaAZona(zona, x, y) < cerca));
    const estorba = mano || vista?.oculto > OCULTO;
    const m = medida;
    const vigente = t - leidaEn <= VIEJA_MS;
    if (timers.held('libre', !estorba && vigente && m.estado !== 'bien', t, LIBRE_MS)) listo = true;
    const mal = timers.held('mal', !estorba && vigente && ['mal', 'varias', 'chica'].includes(m.estado), t, rules.settleMs);

    // Alerta: nace con una causa medible sostenida; se quita al corregir, retirar o estorbar.
    const manoLejos = m.estado === 'lejos' && hands.some((h) => [h.point, ...(h.points ?? [])].some(([x, y]) => distanciaAZona(zona, x, y) < lejosMano));
    const puede = aviso.activa && !estorba && vigente && !manoLejos;
    const causa = puede && m.alerta === true;
    if (causa) causaEn = leidaEn;
    else if (!puede || m.estado === 'vacia' || m.estado === 'bien' || (m.estado === 'lejos' && !m.alerta)) causaEn = -Infinity;
    // Sigue en mal (mal, chica o varias) y la causa se vio hace poco: una lectura con ruido.
    const gracia = puede && !causa && MAL.includes(m.estado) && t - causaEn <= GRACIA_MS;
    if (timers.held('alerta', causa || gracia, t, aviso.ms)) alerta = true;
    const corregida = timers.held('corregida', !estorba && vigente && m.estado === 'bien', t, CORREGIDA_MS);
    const sigue = causa || gracia || (aviso.activa && !estorba && vigente && m.estado === 'bien' && !corregida);
    if (alerta && !sigue) alerta = false;

    if (mano) return parar({ hint: 'Retira la mano para revisar la zona' });
    if (estorba) return parar({ hint: 'No veo toda la zona: quita lo que la tapa' });
    if (!vigente) return parar({ hint: 'Esperando a la cámara' });
    if (m.estado === 'vacia') return parar({ hint: 'Pon la pieza dentro del contorno. Si ya estaba ahí, levántala y vuelve a ponerla' });
    if (m.estado === 'lejos') return parar({ hint: indicacion(el, m) });
    if (m.estado !== 'bien') return parar(mal ? { error: error('posicion', indicacion(el, m), 'zona') } : { hint: 'Revisando la pieza…' });
    if (!listo) return parar({ hint: 'La pieza ya estaba en la zona. Levántala y vuelve a ponerla para revisarla' });

    const quieta = ancla && Math.hypot(m.x - ancla.x, m.y - ancla.y) * station.anchoCm <= 0.5
      && (!m.revisaGiro || Math.abs(axisDiff(m.angulo, ancla.angulo)) <= 3 * RAD);
    if (!quieta) ancla = { x: m.x, y: m.y, angulo: m.angulo, desde: t, lecturas: 0 };
    if (nueva) ancla.lecturas++;
    const lleva = t - ancla.desde;
    if (lleva >= el.estableMs && ancla.lecturas >= 3 && !alerta) {
      return { done: 'camara', extra: { medicion: { centroMm: Math.round(m.errorMm), ...(m.revisaGiro && { giroGrados: Math.round(m.giro * 10) / 10 }), completa: true } } };
    }
    return { progress: Math.min(0.99, lleva / el.estableMs), hint: 'Bien puesta. No la muevas' };
  };

  // Sin lectura de la cámara no hay alerta: nunca se queda puesta con datos viejos.
  return (entrada) => {
    if (entrada.sensor !== 'ok' || !entrada.detections || !zona) {
      alerta = false;
      causaEn = -Infinity;
      ultima = null;
      for (const k of ['libre', 'mal', 'alerta', 'corregida']) timers.held(k, false, entrada.t, 0);
    }
    const salida = correr(entrada);
    return conAlerta(salida);
  };
}
