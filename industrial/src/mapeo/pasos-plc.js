// Pasos creados desde el PLC en Mapeo. Sin DOM: lo usa el panel y lo prueban las pruebas.

import { addVisualStep } from '../editor/operaciones.js';
import { crearElemento, mapeoDe } from './elementos.js';
import { esperar } from '../dominio/plc.js';

// Paso visual que espera la señal: proyecta su instrucción en grande y no tiene botón SIGUIENTE,
// porque lo termina el PLC. Devuelve los ids creados, en orden.
export function crearPasosPlc(project, plan, despuesDe = null) {
  const ids = [];
  let previo = despuesDe;
  const { alto } = project.estacion;
  for (const item of plan) {
    const id = addVisualStep(project, previo);
    const paso = project.secuencia.pasos.find((s) => s.id === id);
    paso.instruccion.texto = item.texto.slice(0, 160);
    paso.control = structuredClone(item.control);
    mapeoDe(paso).elementos = [crearElemento('texto', 0.5, alto / 2, 0.8, 0.12, { texto: item.texto.slice(0, 400), tam: 0.05, alinear: 'centro' })];
    ids.push(id);
    previo = id;
  }
  return ids;
}

// Cambia la señal que espera un paso. nombre vacío la quita. Un paso con otro tipo de control no se toca.
export function esperarEnPaso(paso, nombre, esperado = '1', avanzaSolo = true) {
  if (paso.control && paso.control.tipo !== 'plc') throw new Error('Este paso ya tiene otro control de calidad; cámbialo en el editor convencional');
  if (!nombre) delete paso.control;
  else paso.control = esperar(nombre, esperado, avanzaSolo && paso.tipo === 'confirmar' && !mapeoDe(paso).elementos.some((e) => e.tipo === 'deteccion'));
}
