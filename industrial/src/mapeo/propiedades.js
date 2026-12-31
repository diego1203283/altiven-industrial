// Panel Propiedades del mapeo. Con varios elementos elegidos solo muestra lo que comparten.

import { el, button, field, replaceKeepingFocus } from '../editor/dom.js';
import { ALARGADA, ALERTA, MAX_SALIENTE_MM, datosDeZona, problemasDeZona, tolSobresale } from '../dominio/zona.js';
import { RAD } from '../dominio/unidades.js';
import { icon } from '../editor/iconos.js';
import {
  PALETA, PIEZAS, ICONOS, ANIMACIONES, ACCIONES, FUENTES_VALOR, FUENTES_SEMAFORO, esTrazo, nombreDe, ponerTamano, dentro, zonaDesdeElipse,
  CAPAS_ANIM, admiteCapas,
} from './elementos.js';
import { animador } from './animador.js';

const opciones = (o) => Object.entries(o);
let zonaColor = 'color'; // a qué se aplica la paleta: 'color' (borde) o 'relleno'

function rango(titulo, clave, valor, set, { min = 0, max = 1, step = 0.05, texto = (v) => `${Math.round(v * 100)} %` } = {}) {
  const dato = el('output', { textContent: texto(valor) });
  const input = el('input', { type: 'range', min, max, step, value: valor });
  input.dataset.key = clave;
  input.setAttribute('aria-label', titulo);
  input.addEventListener('input', () => {
    dato.textContent = texto(Number(input.value));
    set(Number(input.value), true);
  });
  input.addEventListener('change', () => set(Number(input.value), false));
  return el('label', { className: 'field map-range' }, el('span', {}, titulo, dato), input);
}

// deps: { elegidos: [el], proyecto, editar(clave, fn(el, proyecto), escribiendo), elegirImagen(), probar(el), orden(a), duplicar(), borrar(),
//         motivoZona(el) → '' o por qué un círculo no puede ser zona, convertirEnZona(el), volverAElipse(el) }
export function renderPropiedades(caja, deps) {
  const { elegidos, proyecto, editar } = deps;
  if (!elegidos.length) {
    caja.replaceChildren(el('p', { className: 'hint', textContent: 'Elige un elemento del plano, o dibuja uno con «Crear elementos».' }));
    return;
  }
  const e = elegidos[0];
  const uno = elegidos.length === 1;
  const mismo = elegidos.every((x) => x.tipo === e.tipo);
  const poner = (k) => (v, typing) => editar(`map-${k}`, (x) => (x[k] = v), typing);
  const cm = proyecto.estacion.anchoCm;
  const nodos = [];
  const add = (...n) => nodos.push(...n);
  const par = (...n) => el('div', { className: 'pair' }, ...n);
  const entre = (v, a, b) => Math.max(a, Math.min(b, v));
  const numero = (titulo, k, a, b, escala = 1, step = 1) => field(titulo, `map-${k}`, Math.round(e[k] * escala * 100) / 100, (v, typing) => editar(`map-${k}`, (x) => (x[k] = entre(v / escala, a, b)), typing), { type: 'number', min: a * escala, step });

  add(el('p', { className: 'map-name', textContent: uno ? nombreDe(e) : `${elegidos.length} elementos` }));

  // ---------- Lo propio de cada objeto ----------
  if (mismo) {
    if (e.tipo === 'texto') {
      add(field('Texto', 'map-texto', e.texto, (v, t) => poner('texto')(v.slice(0, 400), t), { rows: 2 }));
      add(par(numero('Letra (cm)', 'tam', 0.008, 0.3, cm, 0.1), field('Alinear', 'map-alinear', e.alinear, poner('alinear'), { options: [['izquierda', 'Izquierda'], ['centro', 'Centro'], ['derecha', 'Derecha']] })));
    }
    if (uno && (e.tipo === 'elipse' || (e.tipo === 'deteccion' && e.desdeElipse))) {
      // Un solo valor modifica los dos ejes desde el centro. Volver a generar
      // la circunferencia también repara vértices movidos en versiones anteriores.
      const diametro = (x, d) => {
        ponerTamano(x, d, d);
        if (x.tipo === 'deteccion') {
          x.puntos = zonaDesdeElipse({ ...x, tipo: 'elipse' }).puntos;
          x.tolGrados = 0;
        }
      };
      add(field('Diámetro del círculo (cm)', 'map-diametro', Math.round(e.w * cm * 100) / 100,
        (v, t) => editar('map-diametro', (x) => diametro(x, entre(v / cm, 0.006, 1)), t), { type: 'number', min: 0.1, step: 0.1 }));
      add(el('p', { className: 'hint', textContent: 'Arrastra la circunferencia entre los cuadros blancos para conservar el centro. Las esquinas escalan la figura y los lados cambian un solo eje. Al escribir un diámetro, la figura queda circular.' }));
    }
    if (e.tipo === 'elipse' && uno) {
      const motivo = deps.motivoZona?.(e) ?? '';
      add(el('strong', { textContent: 'Validar con la cámara' }));
      add(el('p', { className: 'hint', textContent: 'Convierte este círculo en zona de detección sin dibujarlo otra vez: conserva su posición, tamaño y giro. La cámara revisa que la pieza quede completa adentro (sin salirse), centrada y quieta, y avisa en rojo si no. Con Ctrl + Z se deshace.' }));
      add(button('Validar pieza con cámara', () => deps.convertirEnZona(e), { className: 'btn is-primary', disabled: Boolean(motivo), title: motivo }));
      if (motivo) add(el('p', { className: 'hint is-warn', textContent: motivo }));
    }
    if (e.tipo === 'deteccion' && uno) {
      const z = datosDeZona(e);
      const problema = problemasDeZona(e, proyecto.estacion)[0];
      const r1 = (v) => Math.round(v * 10) / 10;
      const norma = (g) => ((((g + 90) % 180) + 180) % 180) - 90;
      // El centro pedido se escribe en cm de la mesa y se guarda como desvío en ejes del elemento.
      const centro = (eje) => (v, t) => editar(`map-zc${eje}`, (x) => {
        const d = datosDeZona(x);
        const dx = (eje === 'x' ? v / cm : d.x) - d.centro.x, dy = (eje === 'y' ? v / cm : d.y) - d.centro.y;
        const a = -x.giro * RAD;
        x.desvioX = dx * Math.cos(a) - dy * Math.sin(a);
        x.desvioY = dx * Math.sin(a) + dy * Math.cos(a);
      }, t);
      const num = (titulo, clave, valor, set, extra = {}) => field(titulo, clave, valor, set, { type: 'number', ...extra });
      add(el('p', { className: 'hint', textContent: 'La cámara avanza cuando la pieza queda quieta dentro de las tolerancias de este paso.' }));
      if (problema) add(el('p', { className: 'hint is-warn', textContent: `Revisa: ${problema}.` }));
      if (z) {
        // Los botones escriben los mismos valores que los campos manuales.
        // Cada zona conserva su ajuste al guardar, deshacer o duplicar el paso.
        const aplicar = (tolMm, tolSobreMm) => () => editar(null, (x) => Object.assign(x, { tolMm, tolSobreMm }));
        const tolerancia = (titulo, clave, propiedad, valor, min, max, step) => {
          const campo = num(titulo, clave, valor, (v, t) => editar(clave, (x) => (x[propiedad] = entre(v, min, max)), t), { min, step });
          const input = campo.querySelector('input');
          input.max = max;
          input.addEventListener('change', () => {
            if (input.value !== '') input.value = entre(Number(input.value), min, max);
          });
          return campo;
        };
        add(el('strong', { textContent: 'Tolerancia de ajuste' }));
        add(par(button('Normal', aplicar(15, 3), { className: 'btn', title: '15 mm de desvío y 3 mm de saliente' }),
          button('Amplia', aplicar(30, 30), { className: 'btn', title: '30 mm de desvío y 30 mm de saliente' })));
        add(par(tolerancia('Desvío del centro (mm)', 'map-tolMm', 'tolMm', e.tolMm, 1, 500, 1),
          tolerancia('Saliente (mm)', 'map-tolSobre', 'tolSobreMm', tolSobresale(e), 0, MAX_SALIENTE_MM, 0.5)));
        add(el('p', { className: 'hint', textContent: 'El desvío indica cuánto puede alejarse el centro de la pieza. El saliente indica cuánto puede rebasar la línea. Ambos límites deben cumplirse. Amplia permite 3 cm en cada uno.' }));
        add(par(num('Giro permitido (°)', 'map-tolGrados', e.tolGrados, (v, t) => editar('map-tolGrados', (x) => (x.tolGrados = entre(v, 0, 90)), t), { min: 0, step: 1 }),
          num('Quieta (s)', 'map-estable', e.estableMs / 1000, (v, t) => editar('map-estable', (x) => (x.estableMs = entre(Math.round(v * 1000), 300, 10000)), t), { min: 0.3, step: 0.1 })));
        add(el('strong', { textContent: 'Línea proyectada' }));
        add(num('Separación de la línea (mm)', 'map-margenGuia', r1((e.margenGuia ?? 0) * cm * 10),
          (v, t) => editar('map-margenGuia', (x) => (x.margenGuia = entre(v / (10 * cm), 0, 0.2)), t), { min: 0, step: 1 }));
        add(button('Ajustar línea al contorno', () => editar(null, (x) => { x.margenGuia = 0; }), { className: 'btn' }));
        add(el('p', { className: 'hint', textContent: 'Con 0 mm, el borde interior marca el límite al editar y al acercar la mano. Aumenta la separación para ampliar solo la guía. Al retirar la mano, la cámara deja una franja libre para medir si la pieza sobresale.' }));
        add(par(num('Centro X (cm)', 'map-zcx', r1(z.x * cm), centro('x'), { step: 0.5 }), num('Centro Y (cm)', 'map-zcy', r1(z.y * cm), centro('y'), { step: 0.5 })));
        add(num('Ángulo deseado (°)', 'map-zang', r1(norma(z.angulo / RAD)), (v, t) => editar('map-zang', (x) => (x.desvioGrados = norma(v - datosDeZona(x).anguloPropio / RAD)), t), { step: 1 }));
        add(num('Tamaño mínimo (% de la zona)', 'map-minArea', Math.round(e.minArea * 100), (v, t) => editar('map-minArea', (x) => (x.minArea = entre(v / 100, 0.02, 1)), t), { min: 2, step: 5 }));
        const redonda = z.alargamiento < ALARGADA;
        add(el('p', { className: `hint${e.tolGrados > 0 && redonda ? ' is-warn' : ''}`, textContent: e.tolGrados === 0
          ? `La orientación no se revisa.${redonda ? ' Un círculo o una zona casi cuadrada es simétrica: su giro no se puede medir.' : ''}`
          : redonda ? 'Esta zona es circular o casi cuadrada: una pieza así es simétrica, la cámara no puede medir su giro y no la daría por bien puesta. Pon 0 en «Giro permitido».'
          : 'Al revés (180°) cuenta como bien puesta. Con 0 en «Giro permitido» se omite la orientación.' }));
        add(el('strong', { textContent: 'Pieza mal puesta' }));
        add(field('Mostrar alerta si está mal puesta', 'map-alerta', e.alerta !== false, (v) => editar(null, (x) => (x.alerta = v)), { type: 'checkbox' }));
        if (e.alerta !== false) {
          add(field('Proyectar flechas de ajuste', 'map-alertaFlechas', e.alertaFlechas !== false, (v) => editar(null, (x) => (x.alertaFlechas = v)), { type: 'checkbox' }));
          add(num('Distancia de aviso fuera del borde (cm)', 'map-alertaCercaCm', e.alertaCercaCm ?? ALERTA.cercaCm,
            (v, t) => editar('map-alertaCercaCm', (x) => (x.alertaCercaCm = entre(v, 0, 20)), t), { min: 0, step: 0.5 }));
          add(field('Texto grande', 'map-alertaTexto', e.alertaTexto ?? ALERTA.texto, (v, t) => editar('map-alertaTexto', (x) => (x.alertaTexto = v.slice(0, 40)), t)));
          add(par(field('Color', 'map-alertaColor', e.alertaColor ?? ALERTA.color, (v, t) => editar('map-alertaColor', (x) => (x.alertaColor = v), t), { type: 'color' }),
            num('Avisar tras (s)', 'map-alertaMs', (e.alertaMs ?? ALERTA.ms) / 1000, (v, t) => editar('map-alertaMs', (x) => (x.alertaMs = entre(Math.round(v * 1000), 0, ALERTA.maxMs)), t), { min: 0, step: 0.1 })));
        }
        add(el('p', { className: 'hint', textContent: 'Retira la mano para revisar la pieza. La flecha recta indica hacia dónde moverla y la curva indica el sentido del giro cuando se puede medir. El aviso desaparece al corregir o retirar la pieza.' }));
        if (e.desdeElipse) add(button('Volver a círculo (quitar la validación)', () => deps.volverAElipse(e), { className: 'btn' }));
        if (e.desvioX || e.desvioY || e.desvioGrados) add(button('Usar centro y ángulo del polígono', () => editar(null, (x) => Object.assign(x, { desvioX: 0, desvioY: 0, desvioGrados: 0 })), { className: 'btn' }));
      }
    }
    if (e.tipo === 'zona') add(field('Aviso', 'map-texto', e.texto, (v, t) => poner('texto')(v.slice(0, 60), t)));
    if (e.tipo === 'diana') add(numero('Número de orden', 'numero', 0, 999));
    if (e.tipo === 'pieza') add(field('Pieza', 'map-pieza', e.pieza, poner('pieza'), { options: opciones(PIEZAS) }));
    if (e.tipo === 'icono') add(field('Señal', 'map-icono', e.icono, poner('icono'), { options: opciones(ICONOS) }));
    if (e.tipo === 'imagen' && uno) add(button(e.recurso ? 'Cambiar imagen…' : 'Elegir imagen…', deps.elegirImagen, { className: 'btn' }));
    if (e.tipo === 'video' && uno) add(button(e.recurso ? 'Cambiar video…' : 'Elegir video…', deps.elegirVideo, { className: 'btn' }), el('p', { className: 'hint', textContent: 'Corre en bucle y sin sonido mientras el paso está a la vista.' }));
    if (e.tipo === 'rect' || e.tipo === 'poligono') add(rango('Redondear esquinas', 'map-redondeo', e.redondeo, poner('redondeo')));
    if (e.tipo === 'boton') {
      add(field('Letrero', 'map-texto', e.texto, (v, t) => poner('texto')(v.slice(0, 40), t)));
      add(field('Al accionarlo', 'map-accion', e.accion, poner('accion'), { options: opciones(ACCIONES) }));
      add(par(
        field('Mantener (s)', 'map-permanencia', e.permanencia / 1000, (v, t) => editar('map-permanencia', (x) => (x.permanencia = entre(Math.round(v * 1000), 0, 10000)), t), { type: 'number', min: 0, step: 0.5 }),
        field('Forma', 'map-forma', e.forma, poner('forma'), { options: [['circulo', 'Círculo'], ['rect', 'Rectángulo']] }),
      ));
      add(par(field('Encendido', 'map-on', e.colorOn, poner('colorOn'), { type: 'color' }), field('Apagado', 'map-off', e.colorOff, poner('colorOff'), { type: 'color' })));
      if (uno) add(button('Probar el botón', () => deps.probar(e), { className: 'btn', title: 'También con doble clic en el plano' }));
      if (e.accion === 'avanzar') add(el('p', { className: 'hint', textContent: 'No salta la cámara, el giro ni un control pendiente, y no certifica el par de apriete.' }));
      if (e.accion === 'reiniciar') add(el('p', { className: 'hint', textContent: 'Vuelve al primer paso con otra unidad. La que iba a medias queda en el historial como abandonada. Usa al menos 1,5 s de «Mantener» para no reiniciar por accidente.' }));
    }
    if (e.tipo === 'contador' || e.tipo === 'barra') {
      add(field('De dónde sale', 'map-fuente', e.fuente, poner('fuente'), { options: opciones(FUENTES_VALOR) }));
      if (e.fuente === 'fijo') add(e.tipo === 'barra' ? numero('Avance (%)', 'valor', 0, 100) : par(numero('Van', 'valor', 0, 9999), numero('De', 'total', 1, 9999)));
    }
    if (e.tipo === 'cronometro') {
      add(par(numero('Segundos', 'duracion', 1, 36000), field('Cuenta', 'map-cuenta', e.cuenta, poner('cuenta'), { options: [['regresiva', 'Hacia atrás'], ['ascendente', 'Hacia adelante']] })));
      add(el('p', { className: 'hint', textContent: 'Empieza al entrar al paso. Es una guía de ritmo: no avanza ni detiene nada.' }));
    }
    if (e.tipo === 'semaforo') {
      add(field('Qué muestra', 'map-fuente', e.fuente, poner('fuente'), { options: opciones(FUENTES_SEMAFORO) }));
      if (e.fuente === 'fijo') add(field('Luz', 'map-valor', String(e.valor), (v) => poner('valor')(Number(v)), { options: [['0', 'Apagado'], ['1', 'Verde'], ['2', 'Amarillo'], ['3', 'Rojo']] }));
    }
  }

  // ---------- Color ----------
  const conRelleno = !elegidos.every((x) => ['linea', 'flecha', 'imagen', 'video', 'cronometro', 'deteccion'].includes(x.tipo));
  if (!conRelleno) zonaColor = 'color';
  const cual = (k, texto) => {
    const b = button('', () => {
      zonaColor = k;
      renderPropiedades(caja, deps);
    }, { className: 'map-which' });
    b.setAttribute('aria-pressed', String(zonaColor === k));
    b.append(el('i', { style: `background:${e[k]}` }), texto);
    return b;
  };
  const cuadros = PALETA.map((c) => {
    const b = button('', () => editar(null, (x) => {
      x[zonaColor] = c;
      if (zonaColor === 'relleno' && !x.rellenoOp) x.rellenoOp = 0.35;
    }), { className: 'map-swatch', title: c, style: `background:${c}` });
    b.setAttribute('aria-label', `Color ${c}`);
    b.setAttribute('aria-pressed', String(e[zonaColor] === c));
    return b;
  });
  const libre = el('input', { type: 'color', value: e[zonaColor], title: 'Otro color' });
  libre.dataset.key = 'map-libre';
  libre.setAttribute('aria-label', 'Otro color');
  libre.addEventListener('input', () => editar(`map-${zonaColor}`, (x) => (x[zonaColor] = libre.value), true));
  add(el('div', { className: 'field' }, el('div', { className: 'map-whichs' }, cual('color', e.tipo === 'texto' ? 'Letra' : 'Borde'), conRelleno && cual('relleno', 'Relleno')), el('div', { className: 'map-palette' }, ...cuadros, libre)));
  if (conRelleno) add(rango('Relleno', 'map-rellenoOp', e.rellenoOp, poner('rellenoOp')));
  if (!elegidos.every((x) => x.tipo === 'texto')) add(rango('Grosor', 'map-grosor', e.grosor, poner('grosor'), { max: 24, step: 0.5, texto: (v) => `${Math.round(v * cm) / 100} mm`.replace('.', ',') }));
  add(rango('Opacidad', 'map-opacidad', e.opacidad, poner('opacidad'), { min: 0.05 }));
  if (uno) add(field('Etiqueta', 'map-etiqueta', e.etiqueta, (v, t) => poner('etiqueta')(v.slice(0, 60), t)));

  // ---------- Animación ----------
  if (e.tipo !== 'deteccion') add(field(elegidos.every(admiteCapas) ? 'Animación (todo el objeto)' : 'Animación', 'map-anim', e.anim.tipo, (v) => editar(null, (x) => (x.anim.tipo = v)), { options: opciones(ANIMACIONES) }));
  if (e.anim.tipo !== 'ninguna' && e.anim.tipo !== 'personalizada') {
    add(el('div', { className: 'pair' },
      rango('Velocidad', 'map-vel', e.anim.vel, (v, t) => editar('map-vel', (x) => (x.anim.vel = v), t), { min: 0.1, max: 4, step: 0.1, texto: (v) => `${v.toFixed(1).replace('.', ',')}×` }),
      rango('Intensidad', 'map-int', e.anim.int, (v, t) => editar('map-int', (x) => (x.anim.int = v), t))));
  }
  if (e.anim.tipo === 'personalizada') {
    if (uno) add(animador({ e, proyecto, editar }));
    else add(el('p', { className: 'hint', textContent: 'Elige un solo elemento para editar su receta en el Animador.' }));
  }

  // ---------- Animación del borde y del relleno ----------
  // Dos animaciones a la vez en el mismo objeto, cada una con sus controles: cambiar o quitar una no toca la otra.
  if (elegidos.every(admiteCapas)) {
    const velocidad = (v) => `${v.toFixed(1).replace('.', ',')}×`;
    const partes = el('div', { className: 'map-capas-anim', style: 'border:1px solid rgba(127,127,127,.3);border-radius:6px;padding:6px;margin:6px 0' },
      el('strong', { textContent: 'Animación del borde y del relleno' }),
      el('p', { className: 'hint', textContent: 'Dos animaciones a la vez: una solo al borde y otra solo al relleno (por ejemplo, borde «Cometa» y relleno «Respiración»). Se suman a la «Animación» de arriba, que mueve todo el objeto.' }));
    for (const [parte, k] of Object.entries(CAPAS_ANIM)) {
      const a = e[k];
      const tipo = a?.tipo ?? 'ninguna';
      const Nombre = parte === 'borde' ? 'Borde' : 'Relleno';
      const clave = `map-${parte}`;
      const elegir = (v) => editar(null, (x) => {
        if (v === 'ninguna' && !x[k]?.receta?.length) delete x[k];
        else x[k] = { vel: 1, int: 0.6, ...(x[k] ?? {}), tipo: v };
        // Sin relleno visible no se ve su animación: se le da uno suave, como al elegir su color.
        if (parte === 'relleno' && v !== 'ninguna' && !(x.rellenoOp > 0)) x.rellenoOp = 0.35;
        if (parte === 'borde' && v !== 'ninguna' && !(x.grosor > 0)) x.grosor = 4;
      });
      const bloque = el('div', { className: `map-capa-anim map-capa-${parte}`, style: 'margin-top:6px' },
        field(`${Nombre}: animación`, `${clave}-anim`, tipo, elegir, { options: opciones(ANIMACIONES) }));
      if (tipo !== 'ninguna' && tipo !== 'personalizada') {
        bloque.append(el('div', { className: 'pair' },
          rango('Velocidad', `${clave}-vel`, a.vel, (v, t) => editar(`${clave}-vel`, (x) => { if (x[k]) x[k].vel = v; }, t), { min: 0.1, max: 4, step: 0.1, texto: velocidad }),
          rango('Intensidad', `${clave}-int`, a.int, (v, t) => editar(`${clave}-int`, (x) => { if (x[k]) x[k].int = v; }, t))));
      }
      if (tipo === 'personalizada') {
        bloque.append(uno ? animador({ e, proyecto, editar, campo: k, prefijo: clave, titulo: `Animador del ${parte}` })
          : el('p', { className: 'hint', textContent: 'Elige un solo elemento para editar su receta en el Animador.' }));
      }
      if (tipo !== 'ninguna' && parte === 'relleno' && !(e.rellenoOp > 0)) bloque.append(el('p', { className: 'hint is-warn', textContent: 'El relleno está en 0 %: sube «Relleno» para verlo.' }));
      if (tipo !== 'ninguna' && parte === 'borde' && !(e.grosor > 0)) bloque.append(el('p', { className: 'hint is-warn', textContent: 'El grosor está en 0: súbelo para ver el borde.' }));
      if (a) bloque.append(button(`Quitar animación del ${parte}`, () => editar(null, (x) => { delete x[k]; }), { className: 'btn is-ghost' }));
      partes.append(bloque);
    }
    add(partes);
  }

  // ---------- Medidas ----------
  if (uno) {
    const alto = proyecto.estacion.alto;
    const medida = (titulo, k, set) => field(titulo, `map-m${k}`, Math.round(e[k] * cm * 100) / 100, (v, t) => editar(`map-m${k}`, (x) => set(x, v / cm), t), { type: 'number', step: 0.5 });
    add(el('details', { className: 'fine', open: deps.medidas.abierto, ontoggle: (ev) => (deps.medidas.abierto = ev.target.open) }, el('summary', { textContent: 'Posición y tamaño (cm)' }),
      par(medida('Centro X', 'x', (x, v) => { x.x = v; dentro(x, alto); }), medida('Centro Y', 'y', (x, v) => { x.y = v; dentro(x, alto); })),
      par(medida('Ancho', 'w', (x, v) => ponerTamano(x, entre(v, 0, 3), x.h)), medida('Alto', 'h', (x, v) => ponerTamano(x, x.w, entre(v, 0, 3)))),
      field('Giro (°)', 'map-giro', Math.round((e.giro || 0) * 10) / 10, (v, t) => editar('map-giro', (x) => (x.giro = ((v % 360) + 360) % 360), t), { type: 'number', step: 5 }),
      esTrazo(e) && !e.desdeElipse && el('p', { className: 'hint', textContent: 'Arrastra los puntos amarillos. Doble clic en un lado agrega un vértice. Alt + clic lo quita.' }),
    ));
  }
  const accion = (nombre, texto, hacer, clase = '') => {
    const b = button('', hacer, { className: `btn is-icon is-ghost ${clase}`, title: texto });
    b.setAttribute('aria-label', texto);
    b.append(icon(nombre));
    return b;
  };
  add(el('div', { className: 'row map-actions' },
    accion('front', 'Traer al frente', () => deps.orden('frente')), accion('backward', 'Enviar al fondo', () => deps.orden('fondo')),
    accion('copy', 'Duplicar (Ctrl + D)', deps.duplicar), accion('trash', 'Borrar (Supr)', deps.borrar, 'is-danger')));
  replaceKeepingFocus(caja, ...nodos);
}
