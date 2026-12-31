// Unidades de mesa: 1 = ancho del área de trabajo. x a la derecha, y hacia la persona.
// Las posiciones se guardan en unidades de mesa y las medidas de piezas en centímetros.

export const cmToTable = (cm, widthCm) => cm / widthCm;
export const tableToCm = (v, widthCm) => v * widthCm;
export const RAD = Math.PI / 180;
export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// Diferencia entre ejes (una pieza girada 180° se ve igual): de −90° a 90°.
export const axisDiff = (a, b) => ((((a - b) % Math.PI) + Math.PI * 1.5) % Math.PI) - Math.PI / 2;
export const inside = (box, x, y) => Math.abs(x - box.x) <= box.w / 2 && Math.abs(y - box.y) <= box.h / 2;
