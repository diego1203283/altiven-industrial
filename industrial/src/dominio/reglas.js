// Tiempos y distancias de la validación. Los valores son estimaciones: hay que medirlos
// en la mesa real.

export const RULES = {
  settleMs: 700, // la pieza quieta y sin manos este tiempo (verificación por cámara)
  removedMs: 1500,
  wrongBinMs: 350,
  holdMs: 1000, // pellizco sostenido sobre un botón
  handClearCm: 9, // a esta distancia la mano deja de estorbar para verificar
  nearCm: 14, // hasta dónde una pieza equivocada cuenta como puesta en el destino
  buttonRadiusCm: 6,
};
