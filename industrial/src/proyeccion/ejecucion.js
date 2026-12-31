// Reglas de la ventana de la mesa que no dependen del DOM: cómo se abre (URL), qué proyecto
// se acepta y qué órdenes de evidencia o confirmación son válidas. Ver PROYECCION.md.

import { versionKey } from '../dominio/modelo.js';
import { variantsOf } from '../dominio/variantes.js';

export const ENTORNOS = ['prueba', 'produccion'];
const LANGUAGE = /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i;
export const cleanLanguage = (value) => (LANGUAGE.test(value ?? '') ? String(value).toLowerCase() : null);

// ?simulado manda sobre ?manual: una mesa simulada nunca puede pasar por real.
export function startOptions(search) {
  const q = new URLSearchParams(search);
  return {
    mode: q.has('simulado') ? 'simulado' : q.has('manual') ? 'manual' : 'camara',
    entorno: q.has('produccion') ? 'produccion' : 'prueba',
    key: q.get('proyecto') || null,
    variante: q.get('variante') || null,
    idioma: cleanLanguage(q.get('idioma')) ?? 'es',
  };
}

// Por qué no se puede abrir este proyecto, o ''. key: la versión pedida; el almacén entrega
// el ejemplo cuando no la encuentra, y eso aquí es un error, no un reemplazo.
// productionProblem: el validador del dominio (controles.js).
export function projectProblem(project, { key = null, variante = null, entorno = 'prueba', mode = 'camara' }, productionProblem) {
  if (!ENTORNOS.includes(entorno)) return 'El entorno pedido no existe: usa prueba o producción.';
  if (entorno === 'produccion' && mode === 'simulado') return 'Producción no admite el modo simulado.';
  if (!project || (key && versionKey(project) !== key)) return `No existe el proyecto «${key ?? ''}» en este navegador.`;
  if (variante && !variantsOf(project).some((v) => v.id === variante)) return `La variante «${variante}» no existe en este proyecto.`;
  return entorno === 'produccion' ? productionProblem(project) || '' : '';
}

// Las órdenes que cambian el resultado de un paso deben decir a qué mesa, unidad y paso van.
export function orderProblem(msg, { instance, unitId, index }) {
  if (!msg.to || msg.to !== instance) return 'La orden no indica esta mesa.';
  if (!msg.unitId || msg.unitId !== unitId) return 'La orden es de otra unidad.';
  if (!Number.isInteger(msg.index) || msg.index !== index) return 'La orden es de otro paso.';
  return '';
}

// accepted: eventoId ya aceptados en esta mesa.
export function evidenceProblem(evidence, { mode, unitId, index, accepted }) {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) return 'La orden no trae evidencia.';
  if (typeof evidence.eventoId !== 'string' || !evidence.eventoId.trim()) return 'La lectura no trae identificador (eventoId).';
  if (evidence.unitId !== undefined && evidence.unitId !== unitId) return 'La lectura es de otra unidad.';
  if (evidence.index !== undefined && evidence.index !== index) return 'La lectura es de otro paso.';
  if (evidence.simulado && mode !== 'simulado') return 'Lectura simulada: solo se acepta en modo simulado.';
  if (accepted.has(evidence.eventoId.trim())) return 'Lectura repetida: ya se había registrado.';
  return '';
}
