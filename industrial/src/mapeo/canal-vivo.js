// Canal entre el editor y la ventana «Vista en vivo». Aparte del canal de la mesa: lo que se
// ensaya aquí nunca toca una unidad, la mesa abierta ni los registros.
//
// Editor → vista: cuadro { estacion, paso, calco, limpio, index, total, recursos? }, adios. recursos lleva
// referencias «medio:…» (el archivo se lee del almacén de medios del mismo navegador), no los archivos.
// Vista → editor: hola (pide todo), ir { paso: 1 | -1 }
// Calibración: buscar-vista → proyector { vista }, marca { id, sesion, i } →
// marca-visible { sesion, i, vista } después de pintar, fin-marcas { sesion }.
// Cámara calibrada (ensayo): dedos { id, pasoId, dedos: [[x, y]] en la mesa, pausa, motivo, manos, usaDedos,
// zona: { recorta, colocando?, progreso, hint, alerta } | null } cada cuadro de la cámara, o { id, apagado } al apagarla.
// alerta: { texto, color, zona, pieza: { casco }, flechas, movimiento, giroGrados } | null (ver mapeo/alerta.js).
// La vista solo los usa 600 ms: sin noticias, nadie está encima de un botón. Con pausa
// (calibrando o editando) los ignora y olvida qué estaba encima.
// area { id, clave, area, guardar? } previsualiza las esquinas. Al guardar,
// proyector devuelve la solicitud y las posiciones físicas de las nueve cruces.

export const VENTANA_VIVA = 'stark-mapeo-vivo';
export function abrirCanalVivo(alRecibir) {
  const canal = new BroadcastChannel('stark-industrial-mapeo');
  canal.onmessage = (e) => alRecibir(e.data);
  return { enviar: (tipo, datos = {}) => canal.postMessage({ tipo, ...datos }) };
}
