// Pasos visuales de Mapeo (nuevos y existentes): el botón SIGUIENTE se puede borrar u ocultar
// sin que vuelva el botón OK de respaldo, ni dibujado ni como área invisible. Sin botón ni zona,
// el paso solo avanza a mano (operador o teclado). Los pasos no visuales conservan su OK.

import { avanzaConBoton, esVisual, zonaDe } from '../../mapeo/elementos.js';

export const sinBotonOk = (step) => step?.tipo === 'confirmar' && esVisual(step);
// ¿Hace falta el botón OK de la mesa?
export const usaBotonOk = (step) => step?.tipo === 'confirmar' && !zonaDe(step) && !avanzaConBoton(step) && !sinBotonOk(step);
