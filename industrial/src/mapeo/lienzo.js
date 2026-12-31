// Plano del editor de mapeo: vista (zoom y desplazamiento), dibujo con los tiradores y
// arrastres. Mientras se arrastra se trabaja sobre copias (locales); al soltar se entrega un
// solo cambio al historial.

import {
  esTrazo, esAbierto, elementosDe, conGuia, crearElemento, crearTrazo, elementoEn, esquinas, aMesa, limites, mover,
  redimensionar, ponerTamano, moverVertice, agregarVertice, quitarVertice, segmentoCercano, LIMITES, proyectables, zonaDe,
} from './elementos.js';
import { dibujarMapeo, dibujarCalco } from './dibujar.js';
import { drawProjection, partShape } from '../proyeccion/dibujar.js';

const AZUL = '#5b8cff';
const TIRADOR = 5; // medio lado, en píxeles de pantalla
const ALCANCE = 9;
const LADOS = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
const limitar = (v, a, b) => Math.max(a, Math.min(b, v));
const PORPUNTOS = new Set(['poligono', 'deteccion']);
const ARRASTRABLES = new Set(['rect', 'elipse', 'texto', 'boton', 'diana', 'pieza', 'icono', 'zona', 'contador', 'barra', 'cronometro', 'semaforo']);

// deps: { proyecto(), paso(), imagen, botones, cambiar(fn), seleccion: Set, alSeleccionar(),
//         extra(tipo) → propiedades iniciales, alTerminar(), aviso(texto), estado() }
export function crearLienzo(canvas, deps) {
  const g = canvas.getContext('2d');
  const vista = { z: 1, ox: 0, oy: 0 };
  let ancho = 0; // ancho del plano en píxeles de pantalla, sin zoom
  let herramienta = 'seleccionar';
  let arrastre = null;
  let locales = null; // Map id → copia en edición
  let nuevo = null; // elemento que se está dibujando
  let poligono = []; // vértices ya puestos
  let cursor = null;
  let marco = null; // selección por recuadro
  let espacio = false;
  let version = 0; // cambia con cada edición en curso, para la vista en vivo

  const alto = () => deps.proyecto().estacion.alto;
  const s = () => ancho * vista.z;
  const px = (n) => n / s(); // píxeles de pantalla → unidades de mesa
  const punto = (e) => {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / s() + vista.ox, (e.clientY - r.top) / s() + vista.oy];
  };
  const elementos = () => {
    const base = elementosDe(deps.paso());
    const lista = locales ? base.map((e) => locales.get(e.id) ?? e) : base;
    return nuevo ? [...lista, nuevo] : lista;
  };
  const elegidos = () => elementos().filter((e) => deps.seleccion.has(e.id));
  const unico = () => {
    const lista = elegidos();
    return lista.length === 1 && !lista[0].bloqueado ? lista[0] : null;
  };

  // ---------- Vista ----------

  function ajustarVista() {
    vista.z = limitar(vista.z, 1, 8);
    vista.ox = limitar(vista.ox, 0, 1 - 1 / vista.z);
    vista.oy = limitar(vista.oy, 0, alto() * (1 - 1 / vista.z));
  }
  function acercar(factor, cx = ancho / 2, cy = (ancho * alto()) / 2) {
    const x = cx / s() + vista.ox, y = cy / s() + vista.oy;
    vista.z = limitar(vista.z * factor, 1, 8);
    vista.ox = x - cx / s();
    vista.oy = y - cy / s();
    ajustarVista();
    deps.alVer?.(vista.z);
  }
  function restaurar() {
    Object.assign(vista, { z: 1, ox: 0, oy: 0 });
    deps.alVer?.(1);
  }
  function medir(w, h) {
    ancho = Math.max(120, Math.min(w, h / alto()));
    canvas.style.width = `${ancho}px`;
    canvas.style.height = `${ancho * alto()}px`;
    const d = Math.min(2, window.devicePixelRatio || 1);
    const [cw, ch] = [Math.round(ancho * d), Math.round(ancho * alto() * d)];
    if (canvas.width !== cw || canvas.height !== ch) [canvas.width, canvas.height] = [cw, ch];
  }

  // ---------- Dibujo ----------

  function cuadricula(k) {
    const { anchoCm } = deps.proyecto().estacion;
    const paso = vista.z >= 3 ? 1 : 5;
    g.lineWidth = 1;
    for (let cm = 0; cm <= anchoCm + 1e-6; cm += paso) {
      g.strokeStyle = cm % 10 === 0 ? 'rgba(140,160,190,.34)' : 'rgba(140,160,190,.16)';
      g.beginPath();
      g.moveTo((cm / anchoCm) * k, 0);
      g.lineTo((cm / anchoCm) * k, alto() * k);
      if (cm / anchoCm <= alto() + 1e-6) {
        g.moveTo(0, (cm / anchoCm) * k);
        g.lineTo(k, (cm / anchoCm) * k);
      }
      g.stroke();
    }
  }

  // Lo que la mesa proyecta además del dibujo. Los contenedores solo se ven si la persona los
  // pide; en un paso visual, que no tiene guía, salen muy tenues.
  function referencia(k, t, guia, contenedores) {
    const p = deps.proyecto();
    const paso = deps.paso();
    g.save();
    g.save();
    g.globalAlpha = 0.5;
    const index = p.secuencia.pasos.indexOf(paso);
    const motor = { step: paso, index, finished: false, controlPending: false, view: { error: null, hint: '', progress: 0, picked: false }, record: { pasos: [] } };
    if (guia) drawProjection(g, k, { now: t, project: p, engine: motor, hands: [], idioma: 'es', sinContenedores: !contenedores });
    g.restore();
    if (contenedores && !(guia && conGuia(paso))) {
      g.strokeStyle = 'rgba(236,241,245,.2)';
      g.fillStyle = 'rgba(236,241,245,.35)';
      g.setLineDash([4, 5]);
      g.lineWidth = 1;
      g.font = `500 ${Math.max(9, k * 0.013)}px "Source Sans 3", system-ui, sans-serif`;
      g.textAlign = 'left';
      g.textBaseline = 'top';
      for (const b of p.estacion.contenedores) {
        g.strokeRect((b.x - b.w / 2) * k, (b.y - b.h / 2) * k, b.w * k, b.h * k);
        g.fillText(b.nombre, (b.x - b.w / 2) * k + 5, (b.y - b.h / 2) * k + 5);
      }
    }
    g.restore();
  }

  // Las zonas dibujadas ya se ven en el mapeo del paso activo. Solo falta
  // señalar el destino de una pieza de catálogo que la cámara debe comprobar.
  function zonaActual(k, proyecto, paso) {
    if (paso.tipo !== 'colocar' || paso.verificacion?.metodo !== 'camara') return;
    const z = partShape(proyecto, paso);
    if (!z) return;
    g.save();
    g.strokeStyle = 'rgba(255,84,72,.8)';
    g.fillStyle = '#ff8a80';
    g.setLineDash([3, 4]);
    g.lineWidth = 1.5;
    g.font = '600 10.5px "Source Sans 3", system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.translate(z.x * k, z.y * k);
    g.fillText('La cámara mide aquí: no se proyecta', 0, 0);
    g.rotate(z.angle);
    g.beginPath();
    if (z.type === 'ellipse') g.ellipse(0, 0, (z.w * k) / 2, (z.h * k) / 2, 0, 0, Math.PI * 2);
    else g.rect((-z.w * k) / 2, (-z.h * k) / 2, z.w * k, z.h * k);
    g.stroke();
    g.restore();
  }

  // Los puntos de una elipse convertida son una aproximación del círculo. En
  // modo normal el borde cambia el tamaño del conjunto, no un solo vértice.
  const esElipse = (e) => e.tipo === 'elipse' || (e.tipo === 'deteccion' && e.desdeElipse);
  const conVertices = (e) => esTrazo(e) && !esElipse(e) && e.puntos.length <= 120;

  function tiradores(k) {
    const uno = unico();
    g.strokeStyle = AZUL;
    g.lineWidth = 1.5;
    for (const e of elegidos()) {
      const c = esquinas(e);
      g.setLineDash(e.bloqueado ? [3, 3] : []);
      g.beginPath();
      c.forEach(([x, y], i) => (i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k)));
      g.closePath();
      g.stroke();
    }
    g.setLineDash([]);
    if (!uno || arrastre?.tipo === 'mover') return;
    g.fillStyle = '#fff';
    for (const [sx, sy] of LADOS) {
      if (!tieneLado(uno, sx, sy)) continue;
      const [x, y] = aMesa(uno, (sx * uno.w) / 2, (sy * uno.h) / 2);
      g.fillRect(x * k - TIRADOR, y * k - TIRADOR, TIRADOR * 2, TIRADOR * 2);
      g.strokeRect(x * k - TIRADOR, y * k - TIRADOR, TIRADOR * 2, TIRADOR * 2);
    }
    const [tx, ty] = aMesa(uno, 0, -uno.h / 2);
    const [rx, ry] = tiradorGiro(uno);
    g.beginPath();
    g.moveTo(tx * k, ty * k);
    g.lineTo(rx * k, ry * k);
    g.stroke();
    g.beginPath();
    g.arc(rx * k, ry * k, TIRADOR + 1, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    if (conVertices(uno)) {
      g.fillStyle = '#ffe14d';
      for (const p of uno.puntos) {
        const [x, y] = aMesa(uno, ...p);
        g.beginPath();
        g.arc(x * k, y * k, 4.5, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
    }
  }
  const tiradorGiro = (e) => aMesa(e, 0, -e.h / 2 - px(24));
  // En un elemento muy chico los tiradores de en medio estorban; una línea no tiene alto.
  const tieneLado = (e, sx, sy) => (sx && e.w < 1e-6) || (sy && e.h < 1e-6) ? false
    : esTrazo(e) && esAbierto(e) && e.puntos.length === 2 ? false : !(sx && sy) ? (sx ? e.h : e.w) > px(34) : true;

  function dibujar(t) {
    if (!ancho) return;
    const { rejilla, limpio, animar, guia, contenedores, inicio, solo } = deps.estado();
    const k = s();
    const d = canvas.width / ancho;
    g.setTransform(d, 0, 0, d, 0, 0);
    g.fillStyle = '#07080a';
    g.fillRect(0, 0, ancho, ancho * alto());
    g.setTransform(d, 0, 0, d, -vista.ox * k * d, -vista.oy * k * d);
    const p = deps.proyecto();
    const paso = deps.paso();
    if (p.secuencia.calco) dibujarCalco(g, k, p.secuencia.calco, deps.imagen);
    if (!solo) deps.camara.dibujar(g, k, t);
    if (rejilla && !solo) cuadricula(k);
    if (!paso) return;
    if ((guia || contenedores) && !solo) referencia(k, t, guia, contenedores);
    const index = p.secuencia.pasos.indexOf(paso);
    const vivos = new Set(proyectables(paso).map((e) => e.id));
    dibujarMapeo(g, k, elementos().map((e) => (vivos.has(e.id) || !zonaDe(paso) ? e : { ...e, opacidad: 0.2 })), {
      t, inicio, limpio, quieto: !animar, imagen: deps.imagen, botones: deps.botones, editor: true,
      avance: { hechos: index, total: p.secuencia.pasos.length }, estado: 'bien',
    });
    if (solo) return;
    zonaActual(k, p, paso);
    if (deps.calcoActivo()) marcoCalco(k);
    else tiradores(k);
    if (marco) {
      g.fillStyle = 'rgba(91,140,255,.14)';
      g.strokeStyle = AZUL;
      g.lineWidth = 1;
      g.beginPath();
      g.rect(Math.min(marco.x0, marco.x1) * k, Math.min(marco.y0, marco.y1) * k, Math.abs(marco.x1 - marco.x0) * k, Math.abs(marco.y1 - marco.y0) * k);
      g.fill();
      g.stroke();
    }
    if (poligono.length) {
      g.strokeStyle = '#ffe14d';
      g.lineWidth = 2;
      g.beginPath();
      [...poligono, ...(cursor ? [cursor] : [])].forEach(([x, y], i) => (i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k)));
      g.stroke();
      g.fillStyle = '#ffe14d';
      poligono.forEach(([x, y], i) => {
        g.beginPath();
        g.arc(x * k, y * k, i ? 3.5 : 6, 0, Math.PI * 2);
        g.fill();
      });
    }
  }

  function marcoCalco(k) {
    const c = deps.calco();
    if (!c) return;
    g.strokeStyle = '#ffb547';
    g.lineWidth = 1.5;
    g.setLineDash([6, 4]);
    g.strokeRect((c.x - c.w / 2) * k, (c.y - c.h / 2) * k, c.w * k, c.h * k);
    g.setLineDash([]);
    g.fillStyle = '#ffb547';
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) g.fillRect((c.x + (i * c.w) / 2) * k - 6, (c.y + (j * c.h) / 2) * k - 6, 12, 12);
  }

  // ---------- Puntero ----------

  function tomar(x, y) {
    const uno = unico();
    const cerca = ([a, b], r = ALCANCE) => Math.hypot(a - x, b - y) <= px(r);
    if (!uno) return null;
    if (cerca(tiradorGiro(uno))) return { tipo: 'girar' };
    if (conVertices(uno)) {
      const i = uno.puntos.findIndex((p) => cerca(aMesa(uno, ...p), 8));
      if (i >= 0) return { tipo: 'vertice', i };
    }
    const lado = LADOS.find(([sx, sy]) => tieneLado(uno, sx, sy) && cerca(aMesa(uno, (sx * uno.w) / 2, (sy * uno.h) / 2)));
    if (lado) return { tipo: 'tamano', lado };
    // También se puede tirar directamente de la circunferencia, conservando el centro.
    if (esElipse(uno) && Math.abs(uno.w - uno.h) < 1e-5) {
      const r = Math.hypot(x - uno.x, y - uno.y), radio = uno.w / 2;
      const linea = radio + (uno.margenGuia ?? 0) + (uno.desdeElipse ? Math.max(uno.grosor / 2000, 0.001) : 0);
      if (Math.abs(r - linea) <= Math.min(px(7), radio * 0.35)) {
        return { tipo: 'radio', r, lado: [Math.sign(x - uno.x), Math.sign(y - uno.y)] };
      }
    }
    return null;
  }

  // Con la rejilla a la vista, los puntos se pegan a cada centímetro (Alt lo evita).
  function pegar([x, y], e) {
    if (!deps.estado().rejilla || e.altKey) return [x, y];
    const cm = 1 / deps.proyecto().estacion.anchoCm;
    return [Math.round(x / cm) * cm, Math.round(y / cm) * cm];
  }
  const enMesa = ([x, y]) => [limitar(x, 0, 1), limitar(y, 0, alto())];

  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus({ preventScroll: true });
    deps.alTocar?.();
    if (arrastre) return;
    if (e.button === 1 || (e.button === 0 && espacio)) {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      arrastre = { tipo: 'vista', x: e.clientX, y: e.clientY, ox: vista.ox, oy: vista.oy };
      canvas.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0 || !deps.puedeEditar()) return;
    const crudo = punto(e);
    const p = enMesa(pegar(crudo, e));
    if (!deps.paso()) return deps.aviso('Primero crea un paso visual.');
    if (deps.calcoActivo()) return tomarCalco(e, crudo);
    if (PORPUNTOS.has(herramienta)) {
      if (e.detail > 1) return; // el segundo clic de un doble clic no pone otro vértice
      const [px0, py0] = poligono[0] ?? [];
      if (poligono.length >= 3 && Math.hypot(px0 - crudo[0], py0 - crudo[1]) <= px(10)) return cerrarPoligono();
      if (poligono.length >= LIMITES.puntos) return deps.aviso(`Un polígono admite hasta ${LIMITES.puntos} vértices.`);
      poligono.push(p);
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    if (herramienta !== 'seleccionar') {
      arrastre = { tipo: 'crear', de: p, cx: e.clientX, cy: e.clientY };
      return;
    }
    const tirador = tomar(...crudo);
    if (tirador) {
      const uno = unico();
      if (tirador.tipo === 'vertice' && e.altKey) {
        const copia = structuredClone(uno);
        if (!quitarVertice(copia, tirador.i)) return deps.aviso(`No se puede quitar: hacen falta al menos ${esAbierto(uno) ? 2 : 3} vértices.`);
        return deps.guardar([copia]);
      }
      arrastre = { ...tirador, original: structuredClone(uno) };
      return;
    }
    const hit = elementoEn(elementos(), ...crudo, px(6));
    if (!hit) {
      if (!e.shiftKey) deps.seleccion.clear();
      marco = { x0: crudo[0], y0: crudo[1], x1: crudo[0], y1: crudo[1] };
      arrastre = { tipo: 'marco' };
      deps.alSeleccionar();
      return;
    }
    if (e.shiftKey) {
      if (deps.seleccion.has(hit.id)) deps.seleccion.delete(hit.id);
      else deps.seleccion.add(hit.id);
    } else if (!deps.seleccion.has(hit.id)) {
      deps.seleccion.clear();
      deps.seleccion.add(hit.id);
    }
    deps.alSeleccionar();
    const originales = elegidos().filter((x) => !x.bloqueado).map((x) => structuredClone(x));
    arrastre = { tipo: 'mover', de: crudo, originales, movido: false, ancla: originales.find((x) => x.id === hit.id) ?? originales[0] };
  });

  function tomarCalco(e, [x, y]) {
    const c = deps.calco();
    canvas.setPointerCapture(e.pointerId);
    const esquina = [[-1, -1], [1, -1], [1, 1], [-1, 1]].find(([i, j]) => Math.hypot(c.x + (i * c.w) / 2 - x, c.y + (j * c.h) / 2 - y) <= px(14));
    arrastre = { tipo: esquina ? 'calco-tamano' : 'calco-mover', esquina, de: [x, y], original: { ...c } };
  }

  canvas.addEventListener('pointermove', (e) => {
    const crudo = punto(e);
    cursor = enMesa(pegar(crudo, e));
    if (!arrastre) {
      const t = herramienta === 'seleccionar' && !espacio ? tomar(...crudo) : null;
      canvas.style.cursor = espacio ? 'grab' : herramienta !== 'seleccionar' ? 'crosshair' : deps.calcoActivo() ? 'move'
        : t ? (t.tipo === 'girar' ? 'grab' : t.tipo === 'vertice' ? 'pointer' : cursorDe(t.lado)) : elementoEn(elementos(), ...crudo, px(6)) ? 'move' : 'default';
      return;
    }
    version++;
    const a = arrastre;
    const [x, y] = crudo;
    if (a.tipo === 'vista') {
      vista.ox = a.ox - (e.clientX - a.x) / s();
      vista.oy = a.oy - (e.clientY - a.y) / s();
      return ajustarVista();
    }
    if (a.tipo === 'marco') {
      [marco.x1, marco.y1] = crudo;
      return;
    }
    if (a.tipo === 'crear') {
      nuevo = Math.hypot(e.clientX - a.cx, e.clientY - a.cy) < 4 ? null : deArrastre(a.de, cursor, e.shiftKey);
      return;
    }
    if (a.tipo === 'mover') {
      if (!a.movido && Math.hypot(x - a.de[0], y - a.de[1]) < px(3)) return;
      a.movido = true;
      let dx = x - a.de[0], dy = y - a.de[1];
      if (a.ancla) {
        const [qx, qy] = pegar([a.ancla.x + dx, a.ancla.y + dy], e);
        [dx, dy] = [qx - a.ancla.x, qy - a.ancla.y];
        if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
      }
      locales = new Map(a.originales.map((o) => [o.id, mover(structuredClone(o), dx, dy, alto())]));
      return;
    }
    if (a.tipo.startsWith('calco')) {
      const o = a.original;
      const c = { ...o };
      if (a.tipo === 'calco-mover') Object.assign(c, { x: limitar(o.x + x - a.de[0], 0, 1), y: limitar(o.y + y - a.de[1], 0, alto()) });
      else {
        const [i, j] = a.esquina;
        const fx = o.x - (i * o.w) / 2, fy = o.y - (j * o.h) / 2;
        const k = Math.max(0.1, Math.max(((x - fx) * i) / o.w, ((y - fy) * j) / o.h));
        Object.assign(c, { w: o.w * k, h: o.h * k, x: fx + (i * o.w * k) / 2, y: fy + (j * o.h * k) / 2 });
      }
      deps.calcoLocal(c);
      return;
    }
    const copia = structuredClone(a.original);
    if (a.tipo === 'girar') {
      const grados = (Math.atan2(y - copia.y, x - copia.x) * 180) / Math.PI + 90;
      const paso = e.shiftKey ? 1 : 15;
      copia.giro = ((Math.round(grados / paso) * paso) % 360 + 360) % 360;
    } else if (a.tipo === 'radio') {
      const d = copia.w + 2 * (Math.hypot(x - copia.x, y - copia.y) - a.r);
      ponerTamano(copia, d, d);
    } else if (a.tipo === 'vertice') moverVertice(copia, a.i, ...cursor);
    else {
      const esquina = a.lado[0] && a.lado[1];
      redimensionar(copia, a.original, ...a.lado, ...cursor, e.shiftKey || (esquina && esElipse(a.original)));
    }
    a.movido = true;
    locales = new Map([[copia.id, copia]]);
  });

  const cursorDe = ([x, y]) => (x && y ? (x === y ? 'nwse-resize' : 'nesw-resize') : x ? 'ew-resize' : 'ns-resize');

  function deArrastre([x0, y0], [x1, y1], cuadrado) {
    if (herramienta === 'linea' || herramienta === 'flecha') {
      let fin = [x1, y1];
      if (cuadrado) {
        const l = Math.hypot(x1 - x0, y1 - y0), a = Math.round(Math.atan2(y1 - y0, x1 - x0) / (Math.PI / 4)) * (Math.PI / 4);
        fin = [x0 + Math.cos(a) * l, y0 + Math.sin(a) * l];
      }
      return crearTrazo(herramienta, [[x0, y0], fin], deps.extra(herramienta));
    }
    if (!ARRASTRABLES.has(herramienta)) return null;
    let w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
    if (cuadrado) w = h = Math.max(w, h);
    w = Math.max(0.012, w);
    h = Math.max(0.012, h);
    const e = crearElemento(herramienta, x0 + (Math.sign(x1 - x0) || 1) * (w / 2), y0 + (Math.sign(y1 - y0) || 1) * (h / 2), w, h, deps.extra(herramienta));
    if (herramienta === 'texto') e.tam = limitar(h * 0.6, 0.01, 0.2);
    return e;
  }

  function soltar(e) {
    const a = arrastre;
    arrastre = null;
    if (!a) return;
    canvas.style.cursor = 'default';
    if (a.tipo === 'marco') {
      const [x0, x1] = [marco.x0, marco.x1].sort((p, q) => p - q), [y0, y1] = [marco.y0, marco.y1].sort((p, q) => p - q);
      marco = null;
      if (x1 - x0 > px(3) || y1 - y0 > px(3)) {
        for (const el of elementosDe(deps.paso())) {
          const l = limites(el);
          if (!el.oculto && !el.bloqueado && l.x0 >= x0 && l.x1 <= x1 && l.y0 >= y0 && l.y1 <= y1) deps.seleccion.add(el.id);
        }
        deps.alSeleccionar();
      }
    } else if (a.tipo === 'crear') {
      const listo = nuevo ?? crearElemento(herramienta, a.de[0], a.de[1], undefined, undefined, deps.extra(herramienta));
      nuevo = null;
      if (e.type === 'pointerup') deps.agregar([mover(listo, 0, 0, alto())]);
    } else if (a.tipo.startsWith('calco')) deps.calcoGuardar();
    else if (locales) {
      const listos = [...locales.values()];
      locales = null;
      if (a.movido && e.type === 'pointerup') deps.guardar(listos);
    }
    version++;
  }
  canvas.addEventListener('pointerup', soltar);
  canvas.addEventListener('pointercancel', soltar);
  canvas.addEventListener('pointerleave', () => {
    if (!arrastre) cursor = null;
  });

  function cerrarPoligono() {
    const puntos = poligono.filter((p, i) => !i || Math.hypot(p[0] - poligono[i - 1][0], p[1] - poligono[i - 1][1]) > 0.001);
    if (puntos.length < 3) return deps.aviso('Un polígono necesita al menos 3 vértices.');
    const e = crearTrazo(herramienta, puntos, deps.extra(herramienta));
    const problema = deps.revisar(e);
    if (problema) return deps.aviso(`${problema} Retroceso quita el último vértice; Esc cancela.`);
    poligono = [];
    deps.agregar([e]);
  }

  canvas.addEventListener('dblclick', (e) => {
    if (!deps.puedeEditar()) return;
    if (PORPUNTOS.has(herramienta)) return cerrarPoligono();
    const [x, y] = punto(e);
    const hit = elementoEn(elementos(), x, y, px(6));
    if (!hit) return;
    if (hit.tipo === 'boton') return deps.probar(hit);
    if (esTrazo(hit) && !esElipse(hit)) {
      const copia = structuredClone(hit);
      const { i, d } = segmentoCercano(copia, x, y);
      if (d > px(10) || copia.puntos.some((p) => Math.hypot(aMesa(copia, ...p)[0] - x, aMesa(copia, ...p)[1] - y) < px(8))) return;
      agregarVertice(copia, i, x, y);
      deps.guardar([copia]);
    } else deps.alDobleClic(hit);
  });

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (poligono.length || !deps.puedeEditar()) return;
    const hit = elementoEn(elementos(), ...punto(e), px(6));
    if (hit && !deps.seleccion.has(hit.id)) {
      deps.seleccion.clear();
      deps.seleccion.add(hit.id);
    }
    if (!hit) deps.seleccion.clear();
    deps.alSeleccionar();
    deps.menu(e.clientX, e.clientY, hit);
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const unidad = e.deltaMode === 1 ? 16 : 1;
    if (e.ctrlKey || e.metaKey) return acercar(Math.exp(-limitar(e.deltaY * unidad, -60, 60) * 0.008), e.clientX - r.left, e.clientY - r.top);
    vista.ox += (e.deltaX * unidad) / s();
    vista.oy += (e.deltaY * unidad) / s();
    ajustarVista();
  }, { passive: false });

  return {
    medir, dibujar, acercar, restaurar, elementos, cerrarPoligono,
    get version() { return version; },
    get zoom() { return vista.z; },
    get herramienta() { return herramienta; },
    set herramienta(v) {
      herramienta = v;
      poligono = [];
      nuevo = null;
      canvas.style.cursor = v === 'seleccionar' ? 'default' : 'crosshair';
    },
    get dibujandoPoligono() { return poligono.length > 0; },
    quitarUltimoVertice: () => poligono.pop(),
    set espacio(v) {
      espacio = v;
      canvas.style.cursor = v ? 'grab' : 'default';
    },
    // Esc: abandona lo que esté a medias. Devuelve true si había algo.
    cancelar() {
      const habia = Boolean(poligono.length || arrastre || nuevo);
      poligono = [];
      nuevo = locales = marco = arrastre = null;
      deps.calcoLocal(null);
      version++;
      return habia;
    },
  };
}
