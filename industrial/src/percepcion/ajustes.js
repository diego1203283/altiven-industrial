// Umbrales del reconocimiento, en un solo lugar. Los usan la mesa (sensor.js), la prueba
// de la fase 0 y el banco de pruebas: así se mide lo mismo que se usa. MEDIR en la fase 0.

export const RADIO_MANO_CM = 3.5; // radio oculto alrededor de cada punto de la mano

export const RECONOCIMIENTO = {
  ancho: 400, // píxeles de la imagen enderezada (≈ 3.5 mm por píxel con 140 cm de mesa)
  anchoFuente: 960, // ancho al que se reduce la cámara antes de enderezar
  umbral: 45, // diferencia de color (suma de R, G y B) para contar como cambio
  minAreaCm2: 6, // manchas más chicas son ruido
  maxAreaCm2: 900, // más grandes son brazos o sombras
  tolerancia: { chroma: 0.07, area: 1.45, elongation: 0.4 },
  // Cuándo dejar de confiar en la cámara porque cambió la luz (ver luz.js). brillo: cambio
  // del promedio de los 3 canales; tinte: cuánto se aparta un canal de ese promedio.
  // Contra el inicio del paso, la luz debería ser casi igual; contra la de la enseñanza, la
  // compensación aguanta un tinte de ±35 % en el banco sintético.
  luz: { pasoBrillo: 0.3, pasoTinte: 0.12, ensenadaTinte: 0.4, sostenidoMs: 1000 },
};
