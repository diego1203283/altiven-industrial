// Imán: al arrastrar, el punto se alinea con los otros destinos y el centro de la mesa, y
// si no hay nada cerca cae en una cuadrícula de 1 cm. Devuelve las guías para dibujarlas.

const round = (v) => Math.round(v * 1000) / 1000;

export function snap(project, x, y, { ignore = null, gridCm = 1, reachCm = 1.5 } = {}) {
  const { anchoCm, alto } = project.estacion;
  const reach = reachCm / anchoCm;
  const grid = gridCm / anchoCm;
  const others = project.secuencia.pasos.filter((s) => s.id !== ignore).map((s) => s.objetivo);
  const xs = [0.5, ...others.map((o) => o.x)];
  const ys = [alto / 2, ...others.map((o) => o.y)];
  const guides = [];
  const pick = (value, list, axis) => {
    const best = list.reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a), Infinity);
    if (Math.abs(best - value) <= reach) {
      guides.push({ axis, at: best });
      return best;
    }
    return Math.round(value / grid) * grid;
  };
  const sx = pick(x, xs, 'x');
  const sy = pick(y, ys, 'y');
  return { x: round(Math.min(1, Math.max(0, sx))), y: round(Math.min(alto, Math.max(0, sy))), guides };
}
