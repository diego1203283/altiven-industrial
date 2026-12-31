// El proyecto: lo que se guarda, se exporta y ejecuta la mesa.
//
// { formato: 'stark-industrial', schema: 1,
//   estacion:  { nombre, anchoCm, alto, boton {x,y}, contenedores: [{ id, nombre, x, y, w, h }] }
//   piezas:    [{ id, nombre, numero, forma: 'rect'|'disc', largoCm, anchoCm, color }]
//   secuencia: { id, producto, version, estado: 'borrador'|'publicada', pasos: [paso],
//                variantes?: [{ id, nombre }] } }   (ver variantes.js; paso.variantes?: [id])
//
// paso: { id, tipo, instruccion: { texto, imagen }, objetivo, verificacion, alFallar:
//         { permiteForzar }, control?: control de calidad (ver controles.js),
//         mapeo?: lo dibujado para proyectar en el paso (ver mapeo/elementos.js) }
//
// Una versión publicada no se modifica: para cambiarla se crea la siguiente.

import { STEP_TYPES } from './pasos/index.js';
import { variantProblems } from './variantes.js';
import { controlProblems } from './controles.js';
import { problemasPlc } from './plc.js';
import { problemasDeMapeo } from '../mapeo/elementos.js';

export const SCHEMA = 1;

export const contextOf = (project) => ({
  station: project.estacion,
  part: (id) => project.piezas.find((p) => p.id === id) ?? null,
  bin: (id) => project.estacion.contenedores.find((b) => b.id === id) ?? null,
});

const repeated = (list) => list.map((x) => x.id).filter((id, i, all) => all.indexOf(id) !== i);

// Problemas que impiden ejecutar o publicar, en palabras para la persona.
export function validateProject(project) {
  if (project?.formato !== 'stark-industrial') return ['El archivo no es un proyecto de Altiven Industrial'];
  if (project.schema > SCHEMA) return ['El archivo es de una versión más nueva de Altiven Industrial'];
  const { estacion, piezas, secuencia } = project;
  if (!Array.isArray(estacion?.contenedores) || !Array.isArray(piezas) || !Array.isArray(secuencia?.pasos)) {
    return ['Al archivo le falta la estación, las piezas o la secuencia'];
  }
  const problems = [];
  if (!(estacion.anchoCm > 0)) problems.push('La estación no tiene el ancho de la mesa');
  if (!estacion.boton) problems.push('La estación no tiene la posición del botón LISTO');
  if (!secuencia.pasos.length) problems.push('La secuencia no tiene pasos');
  for (const id of repeated([...piezas])) problems.push(`Hay dos piezas con el identificador «${id}»`);
  for (const id of repeated(estacion.contenedores)) problems.push(`Hay dos contenedores con el identificador «${id}»`);
  for (const id of repeated(secuencia.pasos)) problems.push(`Hay dos pasos con el identificador «${id}»`);
  for (const p of piezas) if (!(p.largoCm > 0 && p.anchoCm > 0)) problems.push(`La pieza «${p.nombre}» no tiene medidas`);
  problems.push(...variantProblems(project));
  problems.push(...problemasPlc(project));
  const ctx = contextOf(project);
  secuencia.pasos.forEach((step, i) => {
    const type = STEP_TYPES[step.tipo];
    const found = type ? type.validate(step, ctx) : ['tipo de paso desconocido'];
    if (!step.instruccion?.texto) found.push('no tiene instrucción');
    found.push(...controlProblems(step), ...problemasDeMapeo(step, secuencia));
    for (const problem of found) problems.push(`Paso ${i + 1}: ${problem}`);
  });
  return problems;
}

// Aprobación de versiones (opcional): borrador → revisión → publicada. Solo vale si la
// secuencia lo pide (secuencia.requiereAprobacion). Quien pide la revisión no puede aprobar.
//   secuencia.estado: 'borrador' | 'revision' | 'publicada'
//   secuencia.aprobacion: { solicito, horaSolicitud, aprobo?, horaAprobacion? }
export const needsApproval = (project) => Boolean(project.secuencia.requiereAprobacion);
const person = (name) => String(name ?? '').trim().slice(0, 60);

export function requestReview(project, who, now = Date.now()) {
  if (!needsApproval(project)) throw new Error('Esta secuencia no usa aprobación');
  if (project.secuencia.estado !== 'borrador') throw new Error('Solo un borrador se puede enviar a revisión');
  if (!person(who)) throw new Error('Escribe quién envía la secuencia a revisión');
  const problems = validateProject(project);
  if (problems.length) throw new Error(problems[0]);
  const copy = structuredClone(project);
  copy.secuencia.estado = 'revision';
  copy.secuencia.aprobacion = { solicito: person(who), horaSolicitud: now };
  return copy;
}

export function approve(project, who, now = Date.now()) {
  if (project.secuencia.estado !== 'revision') throw new Error('La secuencia no está en revisión');
  const name = person(who);
  if (!name) throw new Error('Escribe quién aprueba');
  const { solicito } = project.secuencia.aprobacion ?? {};
  if (name.toLowerCase() === String(solicito ?? '').toLowerCase()) throw new Error('Quien envió la secuencia a revisión no puede aprobarla');
  const problems = validateProject(project);
  if (problems.length) throw new Error(problems[0]);
  const copy = structuredClone(project);
  copy.secuencia.estado = 'publicada';
  copy.secuencia.aprobacion = { ...project.secuencia.aprobacion, aprobo: name, horaAprobacion: now };
  return copy;
}

export function publish(project) {
  if (needsApproval(project) && project.secuencia.estado !== 'revision') throw new Error('Esta secuencia necesita revisión y aprobación antes de publicarse');
  const problems = validateProject(project);
  if (problems.length) throw new Error(problems[0]);
  const copy = structuredClone(project);
  copy.secuencia.estado = 'publicada';
  return copy;
}

export function newVersion(project) {
  const copy = structuredClone(project);
  copy.secuencia.version += 1;
  copy.secuencia.estado = 'borrador';
  delete copy.secuencia.aprobacion;
  return copy;
}

// Un cambio en una secuencia en revisión la devuelve a borrador: lo aprobado es lo revisado.
export function backToDraft(project) {
  const copy = structuredClone(project);
  copy.secuencia.estado = 'borrador';
  delete copy.secuencia.aprobacion;
  return copy;
}

export const versionKey = (project) => `${project.secuencia.id}@${project.secuencia.version}`;
