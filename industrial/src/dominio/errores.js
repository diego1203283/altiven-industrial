// Catálogo de errores. severity: 'bloquea' impide dar el paso por bueno mientras dura;
// 'avisa' solo informa. Cada error dice cómo corregirlo.

export const ERRORS = {
  contenedor: { severity: 'avisa', title: 'Contenedor equivocado' },
  'sin-tomar': { severity: 'bloquea', title: 'Confirmó sin tomar la pieza' },
  pieza: { severity: 'bloquea', title: 'Pieza equivocada' },
  posicion: { severity: 'bloquea', title: 'Mal puesta o girada' },
  retirada: { severity: 'bloquea', title: 'Pieza retirada' },
  desconocida: { severity: 'bloquea', title: 'No reconocida' },
  giro: { severity: 'avisa', title: 'Giro al revés' },
  sensor: { severity: 'bloquea', title: 'Sensor no confiable' },
};

export const SENSOR_PROBLEMS = {
  'camara-perdida': 'Se perdió la cámara. Revisa el cable.',
  'sin-calibrar': 'La cámara no está calibrada.',
  'sin-fondo-zona': 'Despeja solo la zona del paso y pulsa B. Las demás piezas pueden quedarse.',
  'luz-zona': 'Cambió la luz. Despeja solo esta zona y vuelve a capturarla con B.',
  'sin-fondo': 'Falta capturar la mesa vacía.',
  luz: 'Cambió la luz de la mesa. Captura de nuevo la mesa vacía (B).',
  'luz-ensenada': 'La luz es muy distinta a cuando se enseñaron las piezas. Enséñalas de nuevo.',
  'sin-ensenar': 'La pieza de este paso no se ha enseñado. Enséñala desde el operador.',
  'no-disponible': 'La verificación por cámara todavía no está conectada.',
};

export const error = (code, text, key = code) => ({ code, key, text, severity: ERRORS[code].severity });
