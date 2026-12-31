// Las marcas se proyectan dentro de la mesa, pero H siempre lleva de cámara a
// ventana completa. Así el encuadre se puede cambiar sin recalcular la óptica.
import { applyHomography, computeHomography, isConvexQuad, loadCalibration, saveCalibration } from '../../../aplicacion/src/calibration.js';
import { invert3 } from '../percepcion/enderezar.js';
import { projectorView, tableToWindow, windowToTable } from './encuadre.js';

export const CAMERA_KEY = 'stark.camara';
export const GRID = [0.12, 0.5, 0.88].flatMap((y) => [0.12, 0.5, 0.88].map((x) => [x, y]));

export function cameraInfo(video) {
  const track = video.srcObject?.getVideoTracks()[0];
  return { deviceId: track?.getSettings().deviceId ?? '', width: video.videoWidth, height: video.videoHeight };
}

const profileKey = (cam, view) => JSON.stringify([cam.deviceId, cam.width, cam.height, ...view.viewport, view.dpr]);

// La entrada principal sigue siendo compatible con la mesa original. Conservar
// los otros montajes para cuando se vuelva a su cámara y resolución.
export function saveProfile(calibration, camera) {
  const profiles = loadCalibration()?.profiles ?? {};
  const current = { ...calibration, camera };
  if (camera.deviceId && current.mode !== 'espejo') profiles[profileKey(camera, current)] = current;
  saveCalibration({ ...current, profiles });
}

export function calibrationFor(camera, projection, { allowMirror = false } = {}) {
  const c = loadCalibration();
  if (!c?.viewport || c.mode === 'simulado' || !camera) return null;
  if (c.mode === 'espejo' && allowMirror) return c;
  const view = projection ?? c;
  const saved = c.profiles?.[profileKey(camera, view)];
  if (saved) return saved;
  if (c.mode === 'espejo') return null;
  if (c.camera && profileKey(camera, view) !== profileKey(c.camera, c)) return null;
  // Una calibración de cuatro puntos antigua no identifica la cámara.
  if (c.viewport[0] !== view.viewport[0] || c.viewport[1] !== view.viewport[1]) return null;
  return c;
}

export function drawCross(g, i, s, alto, area) {
  if (i === null) return; // referencia oscura
  const [x, y] = GRID[i];
  // Al reducir la mesa, una cruz de tamaño proporcional puede convertirse
  // en unos pocos píxeles de cámara. Ampliarla sin tocar su centro ni el borde.
  const ancho = area ? Math.max(...area.map(([x]) => x)) - Math.min(...area.map(([x]) => x)) : 1;
  const r = s * Math.min(0.024 / Math.max(0.4, ancho), alto * 0.085);
  g.save();
  g.translate(x * s, y * alto * s);
  g.fillStyle = '#fff';
  g.fillRect(-r, -r / 3, 2 * r, 2 * r / 3);
  g.fillRect(-r / 3, -r, 2 * r / 3, 2 * r);
  g.restore();
}

// Cada índice identifica siempre el mismo punto. Una cruz perdida deja un
// hueco en la lista para que las siguientes no se emparejen con otra posición.
export function gridTargets(v) {
  return GRID.map(([x, y]) => tableToWindow(v, x, y * v.alto));
}

export function fitGrid(points, station, projection) {
  const { viewport, frame, dpr } = projection;
  const v = projectorView(station, ...viewport, frame);
  const targets = projection.targets ?? gridTargets(v);
  const ids = GRID.map((_, i) => i).filter((i) => points[i]?.every(Number.isFinite));
  const invalid = 'Faltan cruces bien distribuidas. Ajusta las cuatro esquinas dentro de la mesa y deja la zona despejada.';
  if (ids.length < 4) throw new Error(invalid);

  const solve = (indices) => computeHomography(indices.map((i) => points[i]), indices.map((i) => targets[i]));
  function error(H, i) {
    const [x, y] = windowToTable(v, ...applyHomography(H, ...points[i]));
    return Math.hypot(x - GRID[i][0], y - GRID[i][1] * station.alto);
  }
  // Con nueve puntos hay como máximo 126 grupos de cuatro. Buscar el plano
  // con más coincidencias para descartar reflejos o marcas caídas al suelo.
  const limit = 0.015;
  let best = [], residual = Infinity;
  for (const a of ids) for (const b of ids) if (b > a)
    for (const c of ids) if (c > b) for (const d of ids) if (d > c) {
      const subset = [a, b, c, d];
      const candidate = solve(subset);
      if (!candidate || !invert3(candidate) || !candidate.every(Number.isFinite)) continue;
      const matches = ids.filter((i) => error(candidate, i) <= limit);
      const sum = matches.reduce((n, i) => n + error(candidate, i) ** 2, 0);
      if (matches.length > best.length || (matches.length === best.length && sum < residual)) {
        best = matches;
        residual = sum;
      }
    }
  // Cuatro puntos solo son suficientes si están repartidos y no hay
  // otras observaciones que contradigan la solución exacta.
  if (best.length < Math.min(5, ids.length) || best.length * 3 < ids.length * 2) throw new Error(invalid);
  const spans = [0, 1].map((axis) => {
    const values = best.map((i) => GRID[i][axis]);
    return Math.max(...values) - Math.min(...values);
  });
  if (spans.some((span) => span < 0.37)) throw new Error(invalid);
  const H = solve(best);
  const inverse = H && invert3(H);
  if (!inverse || !inverse.every(Number.isFinite)) throw new Error(invalid);
  // El contorno de la zona de trabajo también tiene que ser un cuadrilátero
  // de la cámara. La orientación puede estar invertida.
  const corners = [[0, 0], [1, 0], [1, station.alto], [0, station.alto]].map(([x, y]) =>
    applyHomography(inverse, ...tableToWindow(v, x, y)));
  if (!corners.flat().every(Number.isFinite) || !isConvexQuad(corners)) throw new Error(invalid);
  const errors = best.map((i) => error(H, i));
  const max = Math.max(...errors);
  if (!Number.isFinite(max) || max > limit) throw new Error(invalid);
  const mm = station.anchoCm * 10;
  const fit = { count: best.length, meanMm: mm * errors.reduce((a, b) => a + b, 0) / errors.length, maxMm: mm * max };
  return { H, viewport, dpr, mode: 'auto', cameraPoints: best.map((i) => points[i]),
    projectorPoints: best.map((i) => targets[i]), fit, at: Date.now() };
}
