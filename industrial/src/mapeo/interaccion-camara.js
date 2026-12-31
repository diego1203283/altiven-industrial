// Interacción por cámara en el ensayo de la vista en vivo. Reutiliza la cámara que el editor ya
// tiene abierta (camara-calco.js) y su calibración con el proyector: la misma H, el mismo
// encuadre y los mismos desplazamientos que usa la mesa (windowToTable). No abre otra cámara.
//
// Dos usos, que se activan por separado:
//  · dedos: la punta del índice acciona los botones dibujados (OK, SIGUIENTE…) con su permanencia.
//    El editor manda los dedos a la ventana de la vista en vivo, que ya sabe accionar botones.
//  · zona: en un paso con zona de detección avanza solo cuando la cámara ve la pieza bien puesta.
//    Usa el mismo sensor, la misma lectura de la zona y el mismo verificador que la mesa
//    (percepcion/sensor.js, percepcion/vista-zona.js y dominio/pasos/zona.js). Si la pieza se ve
//    mal puesta manda a la vista en vivo la alerta (AJUSTA PIEZA, contornos en rojo). Aquí no hay
//    máscara de proyección real: la luz de la alerta se calcula con el mismo dibujo que la vista en
//    vivo y se enmascara (mascaraDeAlerta), y al aparecer o quitarse se saltan unas lecturas.
//
// Es un ensayo: no hay unidad, ni registro, ni controles de producción. En la mesa real manda el motor.
// El editor pone los botones y los textos.

import { createHandDetector, runDetection, regionOfInterest } from '../../../aplicacion/camara-mediapipe/vision.js';
import { createMotion } from '../../../aplicacion/src/motion.js';
import { applyHomography, windowToCamera } from '../../../aplicacion/src/calibration.js';
import { CONFIG } from '../../../aplicacion/src/config.js';
import { tableToWindow, windowToTable } from '../proyeccion/encuadre.js';
import { createSensor } from '../percepcion/sensor.js';
import { invert3 } from '../percepcion/enderezar.js';
import { crearVistaZona, zonaParaCaptura } from '../percepcion/vista-zona.js';
import { createZona } from '../dominio/pasos/zona.js';
import { RULES } from '../dominio/reglas.js';
import { zonaDe } from './elementos.js';
import { dibujarAlerta } from './alerta.js';
import { dibujarElemento } from './dibujar.js';
import { recortarZonas, zonasDeCamara } from './mesa.js';

const INDICE = 8; // punta del índice en los 21 puntos de MediaPipe
const CADA_MS = 150; // lectura de la zona, como en la mesa
const FONDO_MS = 700; // el contorno debe estar libre de manos este tiempo para capturar el fondo
const SIN_PROYECCION = Object.assign(document.createElement('canvas'), { width: 1, height: 1 });
const ALERTA_ASENTAR_MS = 450; // la luz de la alerta tarda en llegar a la imagen de la cámara, y en irse
const ALERTA_RESTO_MS = 700; // tras quitarse, su luz se sigue enmascarando este tiempo

// deps: { camara, estacion(), enviar(tipo, datos), paso() → paso visual con su dibujo actual,
//         indice() → posición del paso, pausado() → '' o el motivo, ir(±1) → bool,
//         alCambiar() (cambió algo que obliga a redibujar el panel), alTexto(texto) }
export function crearInteraccion({ camara, estacion, enviar, paso, indice, pausado, ir, alCambiar, alTexto }) {
  const estado = { dedos: false, zona: false, cargando: false, mensaje: '', manos: 0, pausa: '', fondo: false, capturando: false };
  let detector = null;
  let parar = null;
  let pedido = 0;
  let motion = createMotion();
  let sensor = null;
  let claveSensor = null;
  let inversa = null;
  let manos = [];
  let roi = { clave: null, valor: null };
  let texto = '';
  let vz = crearVistaZona();
  let epoca = 0; // cambia cuando hay que empezar el paso de cero
  let zonaClave = null;
  let zonaFn = null;
  let fuera = null; // celdas que no se miran: lejos de la zona
  let detecciones = null;
  let vista = null;
  let ultima = -Infinity;
  let hecho = null; // paso que ya avanzó: no avanza dos veces
  let fondoDesde = null;
  let captura = null; // la referencia solo se aplica al paso y al contorno elegidos
  let vigilante = null;
  let colocando = false;
  let alertaPuesta = false; // ¿la vista en vivo está proyectando la alerta?
  let alertaVista = null; // la última alerta proyectada
  let alertaEn = -Infinity; // y cuándo
  let silencioHasta = 0; // sin leer la cámara hasta aquí
  let lienzoAlerta = null;

  const quiere = () => estado.dedos || estado.zona;
  const decir = (t) => {
    if (t === texto) return;
    texto = t;
    alTexto?.(t);
  };
  const cambiar = () => alCambiar?.();

  // ---------- Geometría y sensor ----------

  const aMesa = (g) => (u, v) => windowToTable(g.vista, ...applyHomography(g.H, u, v));

  function preparar(g) {
    const est = estacion();
    const clave = `${g.clave}|${est.anchoCm}|${est.alto}`;
    if (claveSensor === clave) return;
    // Cambió la calibración, el encuadre, la cámara o la estación: lo medido ya no sirve.
    const habia = estado.fondo;
    claveSensor = clave;
    sensor = createSensor(est);
    inversa = invert3(g.H);
    motion = createMotion();
    estado.fondo = false;
    captura = null;
    estado.capturando = false;
    fondoDesde = null;
    reiniciarZona();
    if (habia) cambiar();
  }

  function reiniciarZona() {
    epoca++;
    zonaClave = zonaFn = fuera = detecciones = vista = null;
    hecho = null;
    colocando = false;
    alertaPuesta = false;
    alertaVista = null;
    silencioHasta = 0;
    vz = crearVistaZona();
    sensor?.restart();
  }

  function regionDeManos(g) {
    if (!CONFIG.cropToTable) return null;
    const clave = `${g.clave}|${estacion().alto}`;
    if (roi.clave !== clave) {
      const alto = estacion().alto;
      const esquinas = [[0, 0], [1, 0], [1, alto], [0, alto]].map(([x, y]) => tableToWindow(g.vista, x, y));
      roi = { clave, valor: regionOfInterest(windowToCamera({ H: g.H }, esquinas)) };
    }
    return roi.valor;
  }

  // Imagen enderezada de la mesa y qué celdas no mirar: las manos y todo lo que queda lejos de
  // la zona (ahí la vista en vivo puede estar proyectando otras cosas).
  function foto(g, conZona, t) {
    if (!sensor || !inversa) return null;
    const image = sensor.capture({ video: camara.video, key: g.clave, toCamera: (x, y) => applyHomography(inversa, ...tableToWindow(g.vista, x, y)) });
    if (!image) return null;
    const mask = sensor.maskFrom(conZona ? mascaraDeAlerta(t) : { canvas: SIN_PROYECCION, x: 0, y: 0, w: 1, h: 1 }, manos);
    if (conZona && fuera) for (let i = 0; i < mask.length; i++) mask[i] |= fuera[i];
    return { image, mask };
  }

  // Lo que la vista en vivo ilumina con la alerta, visto desde arriba (una imagen del tamaño del
  // sensor), para que el sensor no tome esa luz por una pieza. Se dibuja igual que allá, con el
  // mismo recorte de las zonas, y se mantiene un rato después de quitarse.
  function mascaraDeAlerta(t) {
    const a = alertaPuesta ? alertaVista : t - alertaEn < ALERTA_RESTO_MS ? alertaVista : null;
    const actual = paso();
    if (!actual || !sensor) return { canvas: SIN_PROYECCION, x: 0, y: 0, w: 1, h: 1 };
    const { width, height } = sensor.size;
    lienzoAlerta ??= document.createElement('canvas');
    if (lienzoAlerta.width !== width || lienzoAlerta.height !== height) [lienzoAlerta.width, lienzoAlerta.height] = [width, height];
    const c = lienzoAlerta.getContext('2d');
    c.clearRect(0, 0, width, height);
    c.save();
    recortarZonas(c, width, estacion().alto, zonasDeCamara({ estacion: estacion(), secuencia: { pasos: [actual] } }, 0));
    // La guía se puede mover o redimensionar después de capturar la zona vacía.
    // Excluirla en todas las lecturas, incluso antes de la primera alerta.
    const guia = zonaDe(actual);
    if (guia && !guia.oculto) dibujarElemento(c, width, guia, { t, quieto: true, midiendo: true, anchoCm: estacion().anchoCm, alertaZona: a });
    if (a) dibujarAlerta(c, width, estacion().alto, a, { t });
    c.restore();
    return { canvas: lienzoAlerta, x: 0, y: 0, w: width, h: height };
  }

  // La alerta cambió: lo que se proyecta y lo que ve la cámara dejan de coincidir unos cuadros.
  function fijarAlerta(a, t) {
    const puesta = Boolean(a);
    if (puesta !== alertaPuesta) silencioHasta = t + ALERTA_ASENTAR_MS;
    alertaPuesta = puesta;
    if (a) {
      alertaVista = a;
      alertaEn = t;
    }
  }

  // ---------- Referencia de la zona activa ----------

  function capturarFondo() {
    const actual = paso();
    const el = zonaDe(actual);
    if (!estado.zona || !el) return;
    const g = camara.geometria();
    if (!g) return;
    preparar(g);
    const region = zonaParaCaptura(el, estacion(), sensor.size);
    if (!region) return decir('Ajusta el contorno de la zona antes de capturar.');
    reiniciarZona();
    captura = { id: actual.id, dibujo: JSON.stringify(el), region };
    estado.capturando = true;
    fondoDesde = null;
    estado.mensaje = '';
    cambiar();
  }

  function tickFondo(g, t) {
    if (!estado.capturando) return;
    const actual = paso();
    if (actual?.id !== captura.id || JSON.stringify(zonaDe(actual)) !== captura.dibujo) {
      estado.capturando = false;
      estado.mensaje = 'Cambió la zona durante la captura. Vuelve a capturar la zona vacía.';
      captura = null;
      cambiar();
      return;
    }
    if (captura.region.tapada(manos)) {
      fondoDesde = null;
      return decir('Aparta la mano del contorno. Las demás piezas pueden quedarse.');
    }
    fondoDesde ??= t;
    if (t - fondoDesde < FONDO_MS) return decir('Capturando la zona vacía…');
    const tomada = foto(g, false, t);
    if (!tomada) return;
    sensor.setZoneBackground(indice(), actual.id, tomada, captura.region.fuera);
    estado.fondo = true;
    estado.capturando = false;
    captura = null;
    fondoDesde = null;
    reiniciarZona();
    cambiar();
  }

  // ---------- Zona de detección ----------

  function tickZona(g, t, pausa) {
    const actual = paso();
    const zona = actual && zonaDe(actual);
    if (!estado.zona) return null;
    if (pausa) {
      if (zonaFn) reiniciarZona();
      return { recorta: Boolean(zona), progreso: 0, hint: '' };
    }
    if (!zona) return { recorta: false, progreso: 0, hint: 'Este paso no tiene zona de detección.' };
    if (!estado.fondo) return { recorta: true, colocando: true, progreso: 0, hint: 'Captura la zona vacía. Deja el resto de las piezas en su lugar.' };
    const index = indice();
    const clave = `${actual.id}|${index}|${JSON.stringify(zona)}|${epoca}`;
    if (clave !== zonaClave) {
      zonaClave = clave;
      silencioHasta = t + ALERTA_ASENTAR_MS;
      sensor.restart(actual.id, index);
      detecciones = vista = null;
      hecho = null;
      zonaFn = createZona(zona, { rules: RULES, station: estacion() });
      fuera = null;
    }
    const datos = vz.entrar(actual, index, `ensayo${epoca}`, estacion(), sensor.size, t);
    if (!datos) return { recorta: true, progreso: 0, hint: '' };
    fuera = datos.fuera;
    if (hecho === actual.id) return { recorta: true, progreso: 1, hint: 'Pieza verificada.' };
    const manoCerca = !vz.libreDeManos(manos, estacion().anchoCm);
    if (colocando !== manoCerca) {
      colocando = manoCerca;
      detecciones = vista = null;
      silencioHasta = t + ALERTA_ASENTAR_MS;
    }
    if (colocando) {
      zonaFn({ t, hands: manos, detections: null, sensor: 'ok', vista: null });
      return { recorta: true, colocando: true, progreso: 0, hint: 'Retira la mano para revisar la pieza.' };
    }
    if (t - ultima >= CADA_MS && t >= silencioHasta) {
      ultima = t;
      const tomada = foto(g, true, t);
      if (tomada) {
        if (!sensor.hasReference(index) && vz.libreDeManos(manos, estacion().anchoCm)) sensor.setReference(index, tomada.image, tomada.mask);
        detecciones = sensor.detect(index, tomada.image, tomada.mask, {}, { maxAreaCm2: datos.maxAreaCm2 });
        vista = null;
        if (detecciones) {
          const leida = vz.leer({ sensor, index, shot: tomada, detections: detecciones, hands: manos, estacion: estacion(), verificadas: [], t });
          vista = leida.vista;
          if (leida.renovada) detecciones = null;
        }
      }
    }
    const salida = zonaFn({ t, hands: manos, detections: detecciones, sensor: 'ok', vista });
    if (salida.done) {
      hecho = actual.id;
      const avanzo = ir(1);
      return { recorta: true, progreso: 1, hint: avanzo ? 'Pieza verificada. Pasando al paso siguiente.' : 'Pieza verificada. Es el último paso.' };
    }
    return { recorta: true, progreso: salida.progress ?? 0, hint: salida.error?.text ?? salida.hint ?? '', alerta: salida.alerta ?? null };
  }

  // ---------- Cuadros de la cámara ----------

  function alCuadro(frame) {
    const g = camara.geometria();
    if (!g || !quiere()) return;
    preparar(g);
    const t = performance.now();
    const tracks = motion.update(frame, aMesa(g));
    manos = tracks.map((tr) => ({ id: tr.id, seen: tr.seen, point: tr.table[INDICE], points: tr.table }));
    const razon = pausado?.() ?? '';
    if (razon !== estado.pausa) {
      estado.pausa = razon;
      estado.manos = manos.length;
      cambiar();
    }
    estado.manos = manos.length;
    const pausa = razon || (estado.capturando ? 'capturando' : '');
    if (razon) fondoDesde = null;
    else tickFondo(g, t);
    const info = tickZona(g, t, Boolean(pausa));
    fijarAlerta(info?.alerta ?? null, t);
    const dedos = pausa || !estado.dedos ? [] : manos.filter((m) => m.seen !== false).map((m) => m.point);
    enviar('dedos', { id: g.viewId, pasoId: paso()?.id, dedos, pausa: Boolean(pausa), motivo: pausa, manos: manos.length, usaDedos: estado.dedos, zona: info });
    if (estado.zona && !estado.capturando) {
      decir(razon ? (razon === 'calibrando' ? 'En pausa: calibrando.' : 'En pausa: estás editando. Se reanuda solo.')
        : info?.hint || (manos.length ? 'Veo tus manos.' : 'No veo manos. Todo en orden.'));
    } else if (estado.dedos && !estado.capturando) {
      decir(razon ? (razon === 'calibrando' ? 'En pausa: calibrando.' : 'En pausa: estás editando. Se reanuda solo.')
        : manos.length ? `Veo ${manos.length === 1 ? 'una mano' : `${manos.length} manos`}. Mantén la punta del índice sobre el botón.` : 'No veo manos en la mesa.');
    }
  }

  // Si se apaga la cámara o se pierde la calibración (otra ventana, otro tamaño), no llegan
  // cuadros útiles: se avisa en vez de quedarse mudo.
  function vigilar() {
    if (!quiere()) return;
    if (!camara.activa) return apagar();
    if (!camara.geometria()) decir('La cámara ya no está calibrada para la vista en vivo abierta. Calibra de nuevo el área actual.');
  }

  // ---------- Encender y apagar ----------

  async function sincronizar() {
    if (!quiere()) return detener();
    if (parar || estado.cargando) return;
    const mio = ++pedido;
    estado.cargando = true;
    estado.mensaje = '';
    cambiar();
    try {
      detector ??= await createHandDetector();
      if (mio !== pedido || !quiere()) return;
      vigilante ??= setInterval(vigilar, 1000);
      parar = runDetection(camara.video, detector.landmarker, alCuadro, { roi: () => {
        const g = camara.geometria();
        return g ? regionDeManos(g) : null;
      } });
    } catch (error) {
      console.error(error);
      estado.dedos = estado.zona = false;
      estado.mensaje = `No pude cargar el modelo de manos: ${error.message ?? error}`;
    } finally {
      if (mio === pedido) estado.cargando = false;
      cambiar();
    }
  }

  function detener() {
    pedido++;
    parar?.();
    parar = null;
    clearInterval(vigilante);
    vigilante = null;
    manos = [];
    estado.manos = 0;
    estado.pausa = '';
    estado.capturando = false;
    estado.cargando = false;
    texto = '';
    alTexto?.('');
    enviar('dedos', { id: camara.calibrador.vista?.id, apagado: true });
  }

  function apagar() {
    estado.dedos = estado.zona = false;
    detener();
    cambiar();
  }

  return {
    estado,
    // modo: 'dedos' | 'zona'. Devuelve false si todavía no se puede.
    alternar(modo, encender) {
      if (encender) {
        const falta = !camara.activa ? 'Enciende la cámara de la mesa primero.'
          : !camara.geometria() ? 'Calibra el área actual con la vista en vivo abierta para usar la cámara.' : '';
        if (falta) {
          estado.mensaje = falta;
          cambiar();
          return false;
        }
      }
      estado[modo] = encender;
      if (modo === 'zona' && encender) reiniciarZona();
      if (modo === 'zona' && !encender) {
        estado.capturando = false;
        reiniciarZona();
      }
      sincronizar();
      cambiar();
      return true;
    },
    capturarFondo,
    apagar,
    // La cámara se apagó o el editor se cierra: se libera también el modelo de manos.
    liberar() {
      apagar();
      detector?.landmarker?.close?.();
      detector = null;
    },
    get texto() { return texto; },
  };
}
