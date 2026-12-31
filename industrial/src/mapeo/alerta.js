// Mismo dibujo en la mesa, la vista en vivo, su máscara de cámara y la simulación.
// Todas las medidas, incluida la posición de las flechas, se calculan en ejes de mesa.
import { desplazar, margenDeGuia } from '../dominio/zona.js';

const FONT = '"Source Sans 3", system-ui, -apple-system, "Segoe UI", sans-serif';
const CLARO_PIEZA = 0.026;
const PAD = 0.012;
const caja = (puntos, margen) => {
  const xs = puntos.map((p) => p[0]), ys = puntos.map((p) => p[1]);
  return { x0: Math.min(...xs) - margen, y0: Math.min(...ys) - margen, x1: Math.max(...xs) + margen, y1: Math.max(...ys) + margen };
};
const choca = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
const area = (r) => (r.x1 - r.x0) * (r.y1 - r.y0);

// Buscar espacio arriba, abajo y a los costados. Acotar el trabajo en secuencias largas.
function espacios(alto, evitar) {
  let huecos = [{ x0: PAD, x1: 1 - PAD, y0: PAD, y1: alto - PAD }];
  for (const b of evitar) {
    huecos = huecos.flatMap((a) => !choca(a, b) ? [a] : [
      { ...a, y1: b.y0 }, { ...a, y0: b.y1 }, { ...a, x1: b.x0 }, { ...a, x0: b.x1 },
    ].filter((r) => r.x1 - r.x0 > 0.07 && r.y1 - r.y0 > 0.034));
    if (huecos.length > 32) huecos = huecos.sort((a, b) => area(b) - area(a)).slice(0, 32);
  }
  return huecos;
}

function indicaciones(a) {
  if (a.flechas === false) return [];
  const { dx, dy } = a.movimiento ?? {};
  const lista = [];
  if (Number.isFinite(dx) && Number.isFinite(dy) && Math.hypot(dx, dy) > 0) lista.push({ angulo: Math.atan2(dy, dx) });
  if (Number.isFinite(a.giroGrados) && a.giroGrados) lista.push({ giro: Math.sign(a.giroGrados) });
  return lista;
}

export function ubicarLetrero(c, s, alto, alerta, banda = null, otras = []) {
  const evitar = [caja(alerta.zona, Math.max(0.035, (alerta.margen ?? 0) + 0.014))];
  if (alerta.pieza?.casco?.length) evitar.push(caja(alerta.pieza.casco, 0.044));
  for (const z of otras) {
    if (z.puntos) evitar.push(caja(z.puntos, 0.012));
    else {
      const r = Math.hypot(z.w, z.h) / 2 + 0.01;
      evitar.push({ x0: z.x - r, x1: z.x + r, y0: z.y - r, y1: z.y + r });
    }
  }
  const franja = banda && { x0: 0, x1: 1, y0: banda.y0 - 0.008, y1: banda.y0 + banda.h + 0.008 };
  const flechas = indicaciones(alerta);
  // Misma métrica de texto en el proyector y en el lienzo de 400 px de la máscara.
  c.font = '900 100px ' + FONT;
  const ancho = (texto) => c.measureText(texto).width / 100;
  const palabras = alerta.texto.trim().split(/\s+/);
  const formatos = [[alerta.texto]];
  if (palabras.length > 1) {
    const cortes = palabras.slice(1).map((_, i) => [palabras.slice(0, i + 1).join(' '), palabras.slice(i + 1).join(' ')]);
    const mayor = (renglones) => Math.max(...renglones.map(ancho));
    formatos.push(cortes.reduce((a, b) => mayor(a) < mayor(b) ? a : b));
  }
  // Si la franja de texto consume el único espacio útil, el aviso tiene prioridad.
  // Para una zona redonda casi del tamaño de la mesa, aprovechar sus esquinas libres.
  let huecos = espacios(alto, franja ? [...evitar, franja] : evitar);
  const cabe = () => huecos.some((r) => r.x1 - r.x0 > 0.28 && r.y1 - r.y0 > 0.075);
  if (!cabe() && franja) huecos = espacios(alto, evitar);
  if (!cabe()) {
    const franjas = [];
    for (let i = 0; i < 12; i++) {
      const y0 = (i * alto) / 12, y1 = ((i + 1) * alto) / 12;
      const xs = [];
      alerta.zona.forEach(([x, y], j) => {
        const [x2, y2] = alerta.zona[(j + 1) % alerta.zona.length];
        if (y >= y0 && y <= y1) xs.push(x);
        for (const corte of [y0, y1]) {
          if ((y < corte) !== (y2 < corte)) xs.push(x + (x2 - x) * (corte - y) / (y2 - y));
        }
      });
      if (xs.length) franjas.push({ x0: Math.min(...xs) - 0.025, x1: Math.max(...xs) + 0.025, y0: y0 - 0.025, y1: y1 + 0.025 });
    }
    huecos.push(...espacios(alto, [...franjas, ...evitar.slice(1)]));
  }
  let mejor = null;
  for (const lineas of formatos) {
    const anchoTexto = Math.max(...lineas.map(ancho), 1);
    const w = anchoTexto + flechas.length * 1.25 + 0.36, h = lineas.length + 0.24;
    for (const r of huecos) {
      const tam = Math.min(0.132, (r.x1 - r.x0) / w, (r.y1 - r.y0) / h);
      const valor = tam * (lineas.length === 1 ? 1.1 : 1);
      if (mejor && mejor.valor >= valor) continue;
      const x = (r.x0 + r.x1) / 2, y = (r.y0 + r.y1) / 2;
      mejor = { x, y, tam, valor, lineas, anchoTexto, flechas, ancho: w * tam, alto: h * tam };
    }
  }
  return mejor;
}

// La mesa tiene +y hacia abajo. Un giro positivo sigue las manecillas del reloj.
function flecha(c, x, y, lado, indicacion) {
  c.save();
  c.translate(x, y);
  c.scale(lado, lado);
  c.lineWidth = 0.14;
  c.beginPath();
  if (indicacion.giro) {
    c.scale(indicacion.giro, 1);
    c.arc(0, 0, 0.37, -Math.PI * 1.05, 0.12);
    c.stroke();
    c.translate(0.37 * Math.cos(0.12), 0.37 * Math.sin(0.12));
    c.rotate(Math.PI / 2 + 0.12);
  } else {
    c.rotate(indicacion.angulo);
    c.moveTo(-0.46, 0);
    c.lineTo(0.16, 0);
    c.stroke();
    c.translate(0.16, 0);
  }
  c.beginPath();
  c.moveTo(0.34, 0);
  c.lineTo(-0.06, -0.27);
  c.lineTo(-0.06, 0.27);
  c.closePath();
  c.fill();
  c.restore();
}

// Repetir la dirección junto a la pieza solo cuando quepa sin tapar el aviso ni la medición.
function flechaLocal(c, alto, a, l, banda) {
  const dir = l.flechas.find((f) => !f.giro);
  const { x, y, casco } = a.pieza ?? {};
  if (!dir || !Number.isFinite(x) || !Number.isFinite(y) || !casco?.length) return;
  const u = Math.cos(dir.angulo), v = Math.sin(dir.angulo);
  const borde = Math.max(...[...casco, ...a.zona].map(([px, py]) => (x - px) * u + (y - py) * v));
  const cartel = { x0: l.x - l.ancho / 2, x1: l.x + l.ancho / 2, y0: l.y - l.alto / 2, y1: l.y + l.alto / 2 };
  for (const lado of [0.104, 0.069]) {
    const d = borde + 0.038 + lado * 0.56;
    const cx = x - d * u, cy = y - d * v, r = lado * 0.56;
    const b = { x0: cx - r, y0: cy - r, x1: cx + r, y1: cy + r };
    if (b.x0 < PAD || b.x1 > 1 - PAD || b.y0 < PAD || b.y1 > alto - PAD || choca(b, cartel)) continue;
    if (banda && b.y0 < banda.y0 + banda.h && b.y1 > banda.y0) continue;
    return flecha(c, cx, cy, lado, dir);
  }
}

export function dibujarAlerta(c, s, alto, alerta, { t = 0, banda = null, otras = [] } = {}) {
  if (!alerta?.zona?.length || !/^#[0-9a-f]{6}$/i.test(alerta.color ?? '')) return;
  c.save();
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.strokeStyle = c.fillStyle = alerta.color;
  const l = ubicarLetrero(c, s, alto, alerta, banda, otras);
  c.scale(s, s);
  const trazo = (puntos) => {
    c.beginPath();
    puntos.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
    c.closePath();
  };
  // Incluso si el casco de una pieza cruza el objetivo, su aro no debe iluminar la
  // franja de inspección que el sensor amplía dos celdas alrededor de cada trazo.
  const margen = alerta.margen ?? margenDeGuia({}, true);
  trazo(desplazar(alerta.zona, margen));
  c.rect(-1, -1, 3, alto + 2);
  c.clip('evenodd');
  c.lineWidth = 0.006;
  c.globalAlpha = 0.86 + 0.14 * Math.sin(t / 220);
  trazo(desplazar(alerta.zona, margen + c.lineWidth / 2));
  c.stroke();
  if (alerta.pieza?.casco?.length >= 3) {
    trazo(desplazar(alerta.pieza.casco, CLARO_PIEZA));
    c.stroke();
  }
  if (l) {
    c.globalAlpha = 1;
    flechaLocal(c, alto, alerta, l, banda);
    c.fillStyle = '#000';
    c.fillRect(l.x - l.ancho / 2, l.y - l.alto / 2, l.ancho, l.alto);
    c.fillStyle = alerta.color;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.translate(l.x, l.y);
    c.scale(l.tam / 100, l.tam / 100);
    const textoX = -l.flechas.length * 62.5;
    l.lineas.forEach((linea, i) => c.fillText(linea, textoX, (i - (l.lineas.length - 1) / 2) * 100, l.anchoTexto * 100));
    l.flechas.forEach((f, i) => flecha(c, textoX + l.anchoTexto * 50 + 66 + i * 125, 0, 104, f));
  }
  c.restore();
}
