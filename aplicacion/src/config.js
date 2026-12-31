// Ajustes de STARK en un solo lugar.
// Los valores marcados con «MEDIR» son estimaciones: hay que ajustarlos con la cámara
// y las manos reales. La ventana del operador muestra los valores en vivo.
//
// Unidades de mesa: 1 unidad = ancho de la imagen proyectada.
// Con el EB-725W a su tamaño mínimo (65"), 1 unidad ≈ 1.40 m, así que 0.01 ≈ 1.4 cm.
// x crece hacia la derecha, y crece hacia la persona.

export const CONFIG = {
  // Lo que se le pide a la webcam; el navegador entrega lo más cercano que soporte.
  camera: { width: 1280, height: 720, fps: 30 },

  // MediaPipe Hand Landmarker. Por debajo de minPresence MediaPipe deja de seguir la mano y
  // la vuelve a buscar desde cero (lo más lento y lo que más falla): un poco más bajo que el
  // 0.5 de fábrica la mantiene seguida con la mano de lado o bajo la proyección. MEDIR.
  hands: { max: 2, minDetection: 0.4, minPresence: 0.4, minTracking: 0.5 },
  // Buscar las manos solo en la zona de la mesa (más el margen), no en toda la imagen.
  cropToTable: true,

  // Pellizco = distancia pulgar-índice ÷ largo de la palma (muñeca a nudillo del medio).
  // Agarra por debajo de `grab` y suelta por encima de `release`. El hueco entre los dos
  // evita que el objeto parpadee entre agarrado y suelto. MEDIR.
  pinch: { grab: 0.25, release: 0.45 },

  // Suavizado (filtro One Euro): con la mano quieta filtra fuerte y no tiembla; al moverla
  // rápido casi no filtra y no se retrasa. minCutoff (Hz): más bajo = menos temblor quieta.
  // beta: más alto = menos retraso al moverla. La velocidad se mide en palmas por segundo,
  // así no depende de la distancia de la cámara. MEDIR.
  filter: { minCutoff: 1.2, beta: 0.6, dCutoff: 1 },

  // Si una mano desaparece menos que esto, sigue siendo la misma y sigue agarrando.
  lostGraceMs: 400,

  // Dedos (ver dedos.js): un dedo está estirado si sus articulaciones suman menos de
  // `straight` grados de doblez y doblado si suman más de `bent`; en medio conserva lo que
  // tenía, para que no parpadee. touch: punta del pulgar contra otra punta, en palmas.
  // poseMs: una postura cuenta después de sostenerla este tiempo. MEDIR.
  fingers: { straight: 55, bent: 95, thumbStraight: 40, thumbBent: 65, touch: 0.3, release: 0.5, poseMs: 150 },
  // Distancia máxima de la muñeca entre dos cuadros para considerarla la misma mano.
  matchDistance: 0.12,

  // Margen extra para agarrar. Compensa el paralaje: la cámara ve la mano desplazada
  // cuando está levantada. 0.03 ≈ 4 cm. MEDIR.
  grabMargin: 0.03,
  scaleLimits: [0.4, 3],
  // Separación mínima entre palmas para el zoom con dos manos. 0.08 ≈ 11 cm.
  minScaleSpread: 0.08,

  // Imagen pequeña de la cámara que se manda a la ventana del operador.
  thumbnail: { width: 320, everyMs: 100, quality: 0.7 },

  calibration: {
    // Dónde se pintan las 4 marcas, como fracción de la imagen proyectada (x, y).
    // El orden importa: 1 arriba-izquierda, 2 arriba-derecha, 3 abajo-derecha, 4 abajo-izquierda.
    markers: [[0.12, 0.15], [0.88, 0.15], [0.88, 0.85], [0.12, 0.85]],
    markerRadius: 0.025, // fracción del ancho
    settleMs: 600, // espera para que la cámara alcance a ver cada cambio
    minContrast: 25, // diferencia mínima de brillo (0 a 255) para aceptar una marca
  },
};
