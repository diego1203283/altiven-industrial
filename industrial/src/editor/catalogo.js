// Piezas listas para agregar con un clic: las de demostración de la fase 0 (mismas medidas
// y colores que las plantillas impresas) y formas genéricas para empezar rápido.

export const CATALOG = [
  { id: 'base', nombre: 'Placa base', numero: 'DEMO-001', forma: 'rect', largoCm: 24, anchoCm: 16, color: '#2f6fd6' },
  { id: 'puente', nombre: 'Puente', numero: 'DEMO-002', forma: 'rect', largoCm: 18, anchoCm: 5, color: '#35a853' },
  { id: 'motor', nombre: 'Motor', numero: 'DEMO-003', forma: 'disc', largoCm: 9, anchoCm: 9, color: '#d93a2b' },
  { id: 'tapa', nombre: 'Tapa', numero: 'DEMO-004', forma: 'rect', largoCm: 8, anchoCm: 8, color: '#f2c200' },
  { id: 'eje', nombre: 'Eje', numero: 'DEMO-005', forma: 'rect', largoCm: 12, anchoCm: 5, color: '#e0622b' },
];

export const SHAPES = [
  { nombre: 'Placa', forma: 'rect', largoCm: 20, anchoCm: 14, color: '#7b61ff' },
  { nombre: 'Barra', forma: 'rect', largoCm: 16, anchoCm: 4, color: '#00b8a9' },
  { nombre: 'Disco', forma: 'disc', largoCm: 8, anchoCm: 8, color: '#ff6fb5' },
];

export const PRECISION = {
  flexible: { label: 'Flexible', detail: '± 4 cm', tolCm: 4, tolGrados: 20 },
  normal: { label: 'Normal', detail: '± 2.5 cm', tolCm: 2.5, tolGrados: 12 },
  exacta: { label: 'Exacta', detail: '± 1.5 cm', tolCm: 1.5, tolGrados: 6 },
};

export function precisionOf(verificacion) {
  return Object.entries(PRECISION).find(([, p]) => p.tolCm === verificacion?.tolCm && p.tolGrados === verificacion?.tolGrados)?.[0] ?? null;
}
