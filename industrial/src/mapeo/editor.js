// Espacio «Mapeo del paso»: une el plano, los paneles, los atajos y la vista en vivo. Trabaja
// sobre el mismo proyecto, historial y paso elegido que el editor de secuencias.

import { el, button, replaceKeepingFocus } from '../editor/dom.js';
import { icon, iconButton } from '../editor/iconos.js';
import { renderSteps } from '../editor/pasos-panel.js';
import { addVisualStep } from '../editor/operaciones.js';
import {
  TIPOS, ACCIONES, elementosDe, mapeoDe, conGuia, crearElemento, mover, ordenar, copiar, cabe, siguienteNumero, nombreDe,
  limpiarRecursos, agregarRecurso, zonaDe, esVisual, zonaDesdeElipse, elipseDesdeZona,
} from './elementos.js';
import { crearBotones, faltaConfirmar } from './botones.js';
import { crearImagenes } from './dibujar.js';
import { crearLienzo } from './lienzo.js';
import { renderPropiedades } from './propiedades.js';
import { crearPanelDxf } from './dxf-panel.js';
import { problemasDeZona } from '../dominio/zona.js';
import { leerVideo, MAX_SEGUNDOS } from './video.js';
import { guardarMedio } from '../almacen/medios.js';
import { crearCamaraCalco } from './camara-calco.js';
import { crearInteraccion } from './interaccion-camara.js';
import { abrirArea } from './area-proyector.js';
import { abrirCanalVivo, VENTANA_VIVA } from './canal-vivo.js';
import { renderPanelPlc } from './plc-panel.js';

const $ = (id) => document.getElementById(id);
const PAUSA_EDICION_MS = 1200; // tras cambiar algo, la cámara no acciona nada hasta que se asiente
const GLIFOS = {
  seleccionar: 'pointer', rect: 'rect', elipse: 'circle', linea: 'line', flecha: 'arrow', poligono: 'polygon', deteccion: 'detect', texto: 'text', imagen: 'image', video: 'video', boton: 'button',
  diana: 'target', pieza: 'bolt2', icono: 'warning', zona: 'hatch', contador: 'counter', barra: 'progress', cronometro: 'clock', semaforo: 'traffic',
};
const AYUDA = {
  seleccionar: 'Clic para elegir, arrastra para mover. Mayús suma a la selección. Doble clic en un botón lo prueba.',
  poligono: 'Clic por cada vértice. Enter o doble clic lo cierra; Esc lo cancela.',
  deteccion: 'Marca con clics el contorno donde debe quedar la pieza. Enter o doble clic lo cierra; Esc lo cancela.',
  linea: 'Arrastra de un extremo al otro. Mayús la endereza.',
  flecha: 'Arrastra hacia donde debe apuntar. Mayús la endereza.',
  elipse: 'Arrastra sobre el plano. Mayús hace un círculo exacto.',
};

// deps: { project, selected, select, change, status, seal, guardar, antes(), alSalir(), recuperar }
export function crearMapeo(deps) {
  const { project, change, status } = deps;
  const canvas = $('map-canvas');
  const estadoCamara = el('span', { className: 'map-camera-status', hidden: true });
  $('map-stage').append(estadoCamara);
  const seleccion = new Set();
  const medidas = { abierto: false };
  const opciones = { rejilla: false, animar: true, guia: true, contenedores: false };
  let activo = false;
  let calcoActivo = false;
  let areaAbierta = null;
  let calcoLocal = null;
  let portapapeles = [];
  let inicio = performance.now();
  let pasoVisto = null;

  const paso = () => project().secuencia.pasos.find((p) => p.id === deps.selected()) ?? null;
  const alto = () => project().estacion.alto;
  const imagen = crearImagenes(() => project().secuencia.recursos);
  const botones = crearBotones();
  const camara = crearCamaraCalco({ estacion: () => project().estacion, enviar: (...args) => canal.enviar(...args), alCambiar: () => {
    if (!camara.activa && !project().secuencia.calco) calcoActivo = false;
    if (!camara.activa) interaccion.apagar();
    if (activo) renderCalco();
  } });
  // Paso con su dibujo actual (lo que se ve en el plano, aunque aún no se haya guardado).
  const pasoVivoActual = () => {
    const s = paso();
    return s && { ...s, mapeo: { ...s.mapeo, elementos: lienzo.elementos() } };
  };
  let editadoEn = -Infinity;
  let lineaInteraccion = null;
  // Mano e índice sobre la cámara calibrada, y avance por pieza en zonas. Ver interaccion-camara.js.
  const interaccion = crearInteraccion({
    camara,
    estacion: () => project().estacion,
    enviar: (...args) => canal.enviar(...args),
    paso: pasoVivoActual,
    indice: () => project().secuencia.pasos.findIndex((p) => p.id === deps.selected()),
    pausado: () => (camara.calibrador.activo || $('area-proyector')?.open || $('alinear-camara')?.open ? 'calibrando'
      : performance.now() - editadoEn < PAUSA_EDICION_MS ? 'editando' : ''),
    ir: (n) => ir(n),
    alCambiar: () => activo && renderCalco(),
    alTexto: (t) => { if (lineaInteraccion) lineaInteraccion.textContent = t; },
  });
  // Lo que se mueve con «Ajustar»: la cámara si está encendida; si no, la foto.
  const ajustaCamara = () => camara.activa && !camara.endereza();
  const elegidos = () => elementosDe(paso()).filter((e) => seleccion.has(e.id));

  // ---------- Cambios ----------

  // Aplica fn(lista, mapeo, proyecto) al paso activo como un cambio del historial.
  function editar(fn, clave = null, escribiendo = false) {
    const id = deps.selected();
    change((p) => {
      const s = p.secuencia.pasos.find((x) => x.id === id);
      if (!s) return;
      const m = mapeoDe(s);
      m.elementos = fn(m.elementos, m, p) ?? m.elementos;
      if (!m.elementos.length && Object.keys(m).length === 1) delete s.mapeo; // sin dibujo, el paso queda como estaba
    }, clave, escribiendo);
  }
  const oracion = (t) => `${t[0].toUpperCase()}${t.slice(1)}.`;
  // '' si el elemento puede quedar en este paso. Solo las zonas de detección tienen reglas.
  function revisarZona(e) {
    if (e.tipo !== 'deteccion') return '';
    const otra = zonaDe(paso());
    if (!esVisual(paso()) || paso().tipo !== 'confirmar') return 'La zona de detección solo va en un paso visual.';
    if (otra && otra.id !== e.id) return 'Este paso ya tiene su zona de detección. Usa otro paso para otra pieza.';
    const [problema] = problemasDeZona(e, project().estacion);
    return problema ? oracion(problema) : '';
  }
  async function empezarZona() {
    if (paso() && zonaDe(paso())) {
      ponerHerramienta('seleccionar');
      seleccion.clear();
      seleccion.add(zonaDe(paso()).id);
      $('map-props-box').open = true;
      renderLado();
      return status('Este paso ya tiene su zona de detección: está elegida para ajustarla.');
    }
    if (!paso()) crearPaso();
    else if (!esVisual(paso()) || paso().tipo !== 'confirmar') {
      const id = deps.selected();
      if (!(await deps.preguntar('¿Crear un paso visual?', 'La zona de detección va en un paso visual propio. Este paso conserva su verificación y el nuevo queda después.', 'Crear paso'))) return;
      if (!activo || deps.selected() !== id) return;
      crearPaso();
    }
    ponerHerramienta('deteccion');
    canvas.focus({ preventScroll: true });
  }
  function agregar(nuevos, mensaje = '') {
    if (!paso()) {
      status('Primero crea un paso visual.', true);
      return 'Primero crea un paso visual.';
    }
    const falla = nuevos.filter((e) => e.tipo === 'deteccion').length > 1 ? 'Solo va una zona de detección por paso.' : nuevos.map(revisarZona).find(Boolean);
    if (falla) {
      status(falla, true);
      return falla;
    }
    try {
      cabe(paso(), nuevos.length);
    } catch (error) {
      status(error.message, true);
      return error.message;
    }
    seleccion.clear();
    for (const e of nuevos) seleccion.add(e.id);
    deps.seal();
    editar((lista) => [...lista, ...nuevos]);
    ponerHerramienta('seleccionar');
    $('map-props-box').open = true;
    if (nuevos.some((e) => e.tipo === 'deteccion')) status('Zona lista. La cámara revisará este paso y avanzará sola; el botón SIGUIENTE queda apagado.');
    else if (mensaje) status(mensaje);
    return '';
  }
  function guardarElementos(cambiados) {
    const falla = cambiados.map(revisarZona).find(Boolean);
    if (falla) {
      render();
      status(`${falla} El cambio no se aplicó.`, true);
      return false;
    }
    deps.seal();
    const por = new Map(cambiados.map((e) => [e.id, e]));
    editar((lista) => lista.map((e) => por.get(e.id) ?? e));
    return true;
  }
  // Un círculo o elipse ya dibujado se vuelve zona de detección sin dibujarlo de nuevo. Lo mismo que
  // una zona nueva: un paso visual, una sola zona y dentro de la mesa. Pasa por editar(), así que se
  // deshace con Ctrl + Z, se guarda y se carga como cualquier cambio.
  function motivoZona(e) {
    const s = paso();
    if (!s || s.tipo !== 'confirmar' || !esVisual(s)) return 'La zona de detección solo va en un paso visual: este círculo está en un paso con pieza o giro. Dibújalo en un paso visual.';
    if (zonaDe(s)) return 'Este paso ya tiene su zona de detección. Usa otro paso para otra pieza.';
    if (e.bloqueado) return 'Está bloqueado. Desbloquéalo en Capas.';
    const [falla] = problemasDeZona(zonaDesdeElipse(e), project().estacion);
    return falla ? oracion(falla) : '';
  }
  function convertirEnZona(e) {
    const motivo = motivoZona(e);
    if (motivo) return status(motivo, true);
    if (guardarElementos([zonaDesdeElipse(e)])) status('Zona creada. En Calco foto activa el avance por pieza y captura solo la zona vacía. Ctrl + Z recupera el círculo.');
  }
  function volverAElipse(e) {
    if (guardarElementos([elipseDesdeZona(e)])) status('Vuelve a ser un círculo: el paso ya no lo revisa la cámara.');
  }
  const borrar = () => {
    const ids = new Set(elegidos().filter((e) => !e.bloqueado).map((e) => e.id));
    if (!ids.size) return seleccion.size && status('Está bloqueado. Desbloquéalo en Capas para borrarlo.');
    editar((lista, m, p) => {
      m.elementos = lista.filter((e) => !ids.has(e.id));
      limpiarRecursos(p.secuencia);
    });
    seleccion.clear();
    render();
    status(`${ids.size === 1 ? 'Elemento borrado' : `${ids.size} elementos borrados`}. Ctrl + Z lo regresa.`);
  };
  const duplicar = () => {
    const lista = elegidos().filter((e) => e.tipo !== 'deteccion');
    if (lista.length) agregar(copiar(lista, alto(), 0.02));
    else if (elegidos().length) status('Solo va una zona de detección por paso. Duplica el paso para repetirla.');
  };
  const orden = (a) => editar((lista) => ordenar(lista, [...seleccion], a));
  const pegar = () => {
    if (!portapapeles.length) return status('No hay nada copiado.');
    const iguales = portapapeles.some((e) => elementosDe(paso()).some((x) => x.x === e.x && x.y === e.y && x.tipo === e.tipo));
    const vivos = portapapeles.filter((e) => !e.recurso || project().secuencia.recursos?.[e.recurso]);
    if (!vivos.length) return status('La imagen copiada ya no está en el proyecto.', true);
    agregar(copiar(vivos, alto(), iguales ? 0.02 : 0), `${vivos.length} ${vivos.length === 1 ? 'elemento pegado' : 'elementos pegados'}.`);
  };
  const copiarSeleccion = () => {
    if (!elegidos().length) return;
    portapapeles = structuredClone(elegidos());
    status(`${portapapeles.length} ${portapapeles.length === 1 ? 'elemento copiado' : 'elementos copiados'}. Elige otro paso y presiona Ctrl + V.`);
  };

  // ---------- Lienzo ----------

  const lienzo = crearLienzo(canvas, {
    proyecto: project, paso, imagen, botones, seleccion, camara, guardar: guardarElementos, agregar,
    puedeEditar: () => activo,
    revisar: revisarZona,
    alSeleccionar: () => renderLado(),
    extra: (tipo) => (tipo === 'diana' ? { numero: siguienteNumero(paso()) } : {}),
    aviso: (t) => status(t),
    estado: () => ({ ...opciones, limpio: Boolean(project().secuencia.mapeoLimpio), inicio }),
    calcoActivo: () => calcoActivo && (camara.activa ? ajustaCamara() : Boolean(project().secuencia.calco)),
    calco: () => (camara.activa ? camara.estado.caja : calcoLocal ?? project().secuencia.calco),
    calcoLocal(c) {
      if (!camara.activa) calcoLocal = c;
      else if (c) camara.estado.caja = c;
    },
    calcoGuardar() {
      const c = calcoLocal;
      calcoLocal = null;
      if (c) change((p) => (p.secuencia.calco = c));
    },
    probar,
    menu: abrirMenu,
    alTocar: cerrarMenu,
    alVer: (z) => ($('map-zoom').textContent = `${Math.round(z * 100)} %`),
    alDobleClic() {
      $('map-props-box').open = true;
      $('map-props').querySelector('[data-key="map-texto"], [data-key="map-etiqueta"]')?.focus();
    },
  });

  function ponerHerramienta(t) {
    if (t === 'imagen') return $('map-image-file').click();
    if (t === 'video') return $('map-video-file').click();
    calcoActivo = false;
    lienzo.herramienta = t;
    for (const b of $('map-tools').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.tool === t));
    $('map-hint').textContent = AYUDA[t] ?? `Arrastra sobre el plano para poner: ${TIPOS[t].nombre.toLowerCase()}. Un clic usa el tamaño normal.`;
    renderCalco();
  }

  // Probar un botón dentro del editor: se ve igual que en la mesa, pero no ejecuta ninguna unidad.
  function probar(b) {
    const fresco = elementosDe(paso()).find((e) => e.id === b.id) ?? b;
    if (fresco.accion === 'avanzar') {
      const falta = faltaConfirmar(botones.pendientes(paso()));
      if (falta) return status(falta);
      if (!ir(1)) status('Prueba: aquí terminaría la secuencia.');
    } else if (fresco.accion === 'anterior') {
      if (!ir(-1)) status('Prueba: ya es el primer paso.');
    } else if (fresco.accion === 'reiniciar') {
      const primero = project().secuencia.pasos[0];
      if (primero && primero.id !== deps.selected()) elegirPaso(primero.id);
      status('Prueba: la secuencia vuelve al primer paso.');
    } else {
      botones.marcar(fresco);
      status(`Prueba: ${ACCIONES[fresco.accion].toLowerCase()}.`);
    }
  }

  function ir(n) {
    const pasos = project().secuencia.pasos;
    const i = pasos.findIndex((p) => p.id === deps.selected()) + n;
    if (!pasos[i]) return false;
    elegirPaso(pasos[i].id);
    return true;
  }
  function elegirPaso(id) {
    lienzo.cancelar();
    seleccion.clear();
    deps.select(id);
  }
  function crearPaso() {
    let id;
    change((p) => (id = addVisualStep(p, deps.selected())));
    elegirPaso(id);
    status('Paso visual creado. Ponle nombre y dibuja lo que se va a proyectar.');
    $('map-step-name').focus();
    $('map-step-name').select();
  }

  // ---------- Imágenes ----------

  // La imagen se guarda tal cual (sin recomprimir); solo se revisa que el navegador la lea.
  async function leerImagen(file) {
    if (!/^image\/(png|jpeg|webp|gif|bmp|svg\+xml|avif)$/.test(file.type)) throw new Error('usa una imagen PNG, JPG, WebP, GIF, BMP, SVG o AVIF');
    if (file.size > 40_000_000) throw new Error('pesa más de 40 MB');
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode().catch(() => {
        throw new Error('el archivo está dañado o no es una imagen');
      });
      return { blob: file, tipo: file.type, w: img.naturalWidth || 800, h: img.naturalHeight || 600 };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const cajaDe = (w, h, lado) => {
    const k = Math.min(lado / w, (lado * alto()) / h);
    return { w: w * k, h: h * k };
  };
  async function ponerImagen(file, uso) {
    try {
      const id = deps.selected();
      const deQuien = project().secuencia.id;
      const tipo = uso.includes('video') ? 'video' : 'imagen';
      const sustituye = uso.startsWith('cambiar') ? elegidos().find((e) => e.tipo === tipo)?.id : null;
      if (uso !== 'calco' && !paso()) throw new Error('primero crea un paso visual');
      const leido = tipo === 'video' ? await leerVideo(file) : await leerImagen(file);
      const { w, h } = leido;
      if (tipo === 'video' && file.size > 20_000_000) status('Guardando el video en este navegador…');
      const datos = await guardarMedio(leido.blob, leido.tipo); // aparte: el proyecto solo guarda la referencia
      if (project().secuencia.id !== deQuien) throw new Error('abriste otro proyecto mientras cargaba');
      agregarRecurso(structuredClone(project().secuencia), datos); // avisa antes de tocar nada si no cabe
      if (uso !== 'calco' && deps.selected() !== id) throw new Error('cambiaste de paso mientras cargaba; vuelve a elegir el archivo');
      const nuevo = uso === tipo ? crearElemento(tipo, 0.5, alto() / 2, ...Object.values(cajaDe(w, h, 0.35)), { etiqueta: '' }) : null;
      if (nuevo) cabe(paso(), 1);
      change((p) => {
        const s = p.secuencia;
        const recurso = agregarRecurso(s, datos);
        if (uso === 'calco') s.calco = { recurso, x: 0.5, y: alto() / 2, ...cajaDe(w, h, 0.9), opacidad: 0.5, visible: true, proyectar: false };
        else {
          const m = mapeoDe(s.pasos.find((x) => x.id === id));
          if (nuevo) m.elementos.push({ ...nuevo, recurso });
          else {
            const e = m.elementos.find((x) => x.id === sustituye);
            if (e) Object.assign(e, { recurso, h: (e.w * h) / w });
          }
        }
        limpiarRecursos(s);
      });
      if (nuevo) {
        seleccion.clear();
        seleccion.add(nuevo.id);
        ponerHerramienta('seleccionar');
      }
      if (uso === 'calco') calcoActivo = true;
      render();
      status(uso === 'calco' ? 'Calco listo: alinéalo con la mesa y presiona «Terminar ajuste».' : `${tipo === 'video' ? 'Video guardado' : 'Imagen guardada'} en este navegador, aparte del proyecto.`);
    } catch (error) {
      status(`No pude usar «${file.name}»: ${error.message.replace(/\.$/, '')}. Tu trabajo sigue igual.`, true);
    }
  }
  let usoImagen = 'imagen';
  const alElegir = (id, hacer) => $(id).addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) hacer(file);
  });
  alElegir('map-image-file', (f) => {
    const uso = usoImagen;
    usoImagen = 'imagen';
    ponerImagen(f, uso);
  });
  let usoVideo = 'video';
  alElegir('map-video-file', (f) => {
    const uso = usoVideo;
    usoVideo = 'video';
    ponerImagen(f, uso);
  });
  $('map-video-file').addEventListener('cancel', () => (usoVideo = 'video'));
  $('map-image-file').addEventListener('cancel', () => (usoImagen = 'imagen'));
  alElegir('map-trace-file', (f) => ponerImagen(f, 'calco'));
  const dxf = crearPanelDxf({ estacion: () => project().estacion, agregar, aviso: status });
  alElegir('map-dxf-file', (f) => dxf.abrir(f));

  // ---------- Paneles ----------

  $('map-tools').replaceChildren(...['seleccionar', ...Object.keys(TIPOS)].map((t) => {
    const b = button('', () => {
      if (t === 'deteccion') return empezarZona();
      if (t !== 'seleccionar' && !paso()) {
        crearPaso(); // sin pasos: se crea uno visual para poder dibujar de inmediato
        if (!paso()) return status('Primero crea un paso visual.', true);
      }
      ponerHerramienta(t);
      if (t !== 'imagen' && t !== 'video') canvas.focus({ preventScroll: true });
    }, { className: 'map-tool' });
    b.dataset.tool = t;
    b.append(icon(GLIFOS[t]), el('span', { textContent: t === 'seleccionar' ? 'Seleccionar' : TIPOS[t].nombre }));
    return b;
  }));

  const casilla = (texto, valor, set, disabled = false) => {
    const input = el('input', { type: 'checkbox', checked: valor, disabled });
    input.dataset.key = `c-${texto}`;
    input.addEventListener('change', () => set(input.checked));
    return el('label', { className: 'check' }, el('span', { textContent: texto }), input);
  };

  function botonAjustar() {
    return button(calcoActivo ? 'Terminar ajuste' : 'Ajustar posición', () => {
      calcoActivo = !calcoActivo;
      lienzo.herramienta = 'seleccionar';
      if (calcoActivo) {
        seleccion.clear();
        $('map-hint').textContent = 'Arrastra el calco para moverlo y sus esquinas para escalarlo.';
        renderLado();
      } else ponerHerramienta('seleccionar');
      renderCalco();
    }, { className: `btn${calcoActivo ? ' is-primary' : ''}` });
  }

  async function alternarCamara() {
    calcoActivo = false;
    if (camara.activa || camara.abriendo) return camara.apagar();
    try {
      await camara.encender();
      if (camara.activa) status('Cámara encendida solo en este plano: no se guarda ni se proyecta.');
    } catch (error) {
      status(error.message, true);
    }
  }
  async function calibrar(manual = false) {
    const { calibrador } = camara;
    if (calibrador.activo) return calibrador.cancelar();
    if (!calibrador.vista) return $('map-live').click();
    ponerHerramienta('seleccionar');
    const ajuste = await calibrador.calibrar(manual === true);
    if (!activo || !camara.activa) return;
    if (!ajuste) {
      $('map-camera').closest('details').open = true;
      return status(calibrador.mensaje, true);
    }
    if (!camara.calibrada()) return status('Cambió la cámara o la resolución. Vuelve a calibrar el área actual.', true);
    camara.estado.enderezar = true;
    ponerHerramienta('seleccionar');
    status('Calibración guardada. El plano usa el encuadre del proyector.');
  }

  function renderCamara() {
    const caja = $('map-camera');
    const siguiendo = camara.endereza() && camara.calibrador.vista;
    estadoCamara.hidden = !camara.activa;
    estadoCamara.classList.toggle('is-linked', Boolean(siguiendo) && !camara.calibrador.mensaje);
    estadoCamara.textContent = camara.calibrador.activo ? camara.calibrador.mensaje
      : camara.calibrada() && !camara.estado.enderezar ? 'Corrección desactivada · Activa Enderezar en Calco foto'
      : !camara.calibrada() && camara.calibrador.mensaje ? camara.calibrador.mensaje
      : !camara.calibrada() && !camara.calibrador.vista ? 'Sin calibración · Abre Vista en vivo'
      : !camara.calibrada() ? 'Área sin calibrar · En Calco foto pulsa Alinear con 4 clics'
      : camara.calibrador.mensaje ? 'Cámara · Ajuste anterior'
      : siguiendo ? 'Cámara · Siguiendo al proyector' : 'Cámara · Ajuste guardado';
    const b = button(camara.abriendo ? 'Cancelar' : camara.activa ? 'Apagar cámara' : 'Calcar con cámara en vivo', alternarCamara, { className: `btn${camara.activa ? ' is-live' : ''}` });
    b.dataset.key = 'camara';
    if (!camara.activa) return replaceKeepingFocus(caja, b, el('p', { className: 'hint', textContent: camara.abriendo ? 'Esperando el permiso de la cámara…' : 'Está apagada. No se guarda ni se proyecta.' }));
    const { calibrador, ajuste, estado } = camara;
    const { vista, activo: midiendo, mensaje } = calibrador;
    const selector = el('select', { disabled: midiendo }, ...estado.dispositivos.map((d, i) =>
      new Option(d.label || `Cámara ${i + 1}`, d.deviceId, false, d.deviceId === estado.dispositivo)));
    selector.addEventListener('change', async () => {
      const id = selector.value;
      camara.apagar();
      try {
        await camara.encender(id);
      } catch (error) {
        status(error.message, true);
      }
    });
    const delimitar = button('Delimitar mesa', () => {
      if (!vista.targets) return status('Cierra la vista en vivo y vuelve a abrirla para cargar el ajuste de cuatro esquinas.', true);
      areaAbierta = abrirArea({ camara, estacion: () => project().estacion, enviar: canal.enviar, alGuardar: calibrar });
    }, { className: 'btn is-primary' });
    const accion = button(midiendo ? 'Cancelar calibración' : vista ? 'Calibrar área actual' : 'Abrir vista en vivo', calibrar,
      { className: vista && !midiendo ? 'btn' : 'btn is-primary' });
    accion.dataset.key = 'calibrar';
    const mm = (n) => n.toFixed(1).replace('.', ',');
    const instrucciones = !vista ? 'Abre la vista en vivo y llévala al proyector para calibrar.'
      : `${vista.viewport.join(' × ')} px. ${vista.completa ? '' : 'Pulsa F en el proyector para usar pantalla completa. '}${vista.frame.area ? 'Mesa delimitada.' : 'Delimita la parte que vas a usar.'} Retira las piezas antes de calibrar.`;
    const op = el('input', { type: 'range', min: 0.1, max: 1, step: 0.05, value: camara.estado.opacidad });
    op.setAttribute('aria-label', 'Opacidad de la cámara');
    op.addEventListener('input', () => (camara.estado.opacidad = Number(op.value)));
    replaceKeepingFocus(caja, b,
      estado.dispositivos.length > 0 && el('label', { className: 'field' }, el('span', { textContent: 'Cámara de la mesa' }), selector),
      vista && !midiendo && delimitar, accion,
      vista && !midiendo && button('Alinear con 4 clics', () => calibrar(true),
        { className: mensaje && !camara.calibrada() ? 'btn is-primary' : 'btn' }),
      el('p', { className: 'hint', role: 'status', textContent: mensaje || instrucciones }),
      !midiendo && !mensaje && camara.manual && el('p', { className: 'hint', textContent: 'Alineación manual guardada con cuatro puntos.' }),
      !midiendo && !mensaje && !camara.manual && ajuste && el('p', { className: 'hint', textContent: ajuste.count === 4
        ? '4 de 9 cruces. Faltan puntos para estimar el error.'
        : `${ajuste.count ?? 9} de 9 cruces · Error estimado según el ancho configurado. Media ${mm(ajuste.meanMm)} mm, máximo ${mm(ajuste.maxMm)} mm.` }),
      el('label', { className: 'field' }, el('span', { textContent: 'Opacidad de la cámara' }), op),
      camara.calibrada() && casilla('Enderezar con la calibración', camara.estado.enderezar, (v) => {
        camara.estado.enderezar = v;
        if (v) ponerHerramienta('seleccionar');
        renderCalco();
      }, midiendo),
      !midiendo && ajustaCamara() && botonAjustar(),
      !midiendo && !mensaje && !camara.calibrada() && el('p', { className: 'hint', textContent: 'Falta relacionar la cámara con el proyector. Puedes conservar el área y marcar las cuatro cruces en la imagen de la cámara.' }),
      ...bloqueInteraccion(vista, midiendo));
  }

  // Controles de la interacción por cámara: aparecen con la cámara encendida y se explican solos.
  function bloqueInteraccion(vista, midiendo) {
    const e = interaccion.estado;
    const lista = Boolean(camara.geometria());
    const hayZona = Boolean(zonaDe(pasoVivoActual()));
    const alternar = (modo) => () => {
      if (!interaccion.alternar(modo, !e[modo])) status(e.mensaje, true);
    };
    const boton = (clave, texto, modo) => {
      const b = button(texto, alternar(modo), { className: `btn${e[modo] ? ' is-live' : ''}`, disabled: midiendo || e.cargando || (!e[modo] && !lista) });
      b.dataset.key = clave;
      b.setAttribute('aria-pressed', String(e[modo]));
      return b;
    };
    lineaInteraccion = el('p', { className: 'hint', role: 'status', textContent: interaccion.texto });
    const ayuda = !vista ? 'Abre la vista en vivo, llévala al proyector y calibra el área para usar tu mano.'
      : !lista ? 'Calibra el área actual para que la cámara sepa dónde están los botones.'
      : 'La cámara calibrada ve tu mano sobre la mesa. Pon la punta del índice sobre OK o SIGUIENTE y mantenla el tiempo del botón; retírala para volver a pulsar. Es un ensayo: no guarda unidades.';
    return [
      el('strong', { textContent: 'Interacción por cámara (ensayo)' }),
      el('p', { className: 'hint', textContent: ayuda }),
      boton('int-dedos', e.dedos ? 'Desactivar índice en botones' : 'Activar índice en botones', 'dedos'),
      boton('int-zona', e.zona ? 'Desactivar avance por pieza' : 'Activar avance por pieza (zona)', 'zona'),
      e.zona && button(e.fondo ? 'Volver a capturar zona vacía' : 'Capturar zona vacía', () => interaccion.capturarFondo(),
        { className: e.fondo ? 'btn' : 'btn is-primary', disabled: !hayZona || midiendo || e.capturando }),
      e.zona && el('p', { className: 'hint', textContent: hayZona
        ? 'Despeja solo el interior del contorno y pulsa «Capturar zona vacía». Deja las demás piezas en su sitio. Coloca la pieza y aparta la mano. Al avanzar se toma la referencia del siguiente paso. Repite la captura si recalibras o cambias la cámara.'
        : 'El paso elegido no tiene zona de detección. Crea una con Crear elementos → Zona de detección, o elige otro paso.' }),
      e.cargando && el('p', { className: 'hint', textContent: 'Cargando el modelo de manos…' }),
      e.mensaje && el('p', { className: 'hint', role: 'alert', textContent: e.mensaje }),
      lineaInteraccion,
    ];
  }

  function renderCalco() {
    renderCamara();
    const c = project().secuencia.calco;
    const caja = $('map-trace');
    const cargar = button(c ? 'Cambiar foto…' : 'Cargar foto o plano…', () => $('map-trace-file').click(), { className: 'btn' });
    if (!c) return caja.replaceChildren(cargar, el('p', { className: 'hint', textContent: 'Dibuja encima de una foto de la mesa. No se proyecta.' }));
    const opacidad = el('input', { type: 'range', min: 0.05, max: 1, step: 0.05, value: c.opacidad });
    opacidad.dataset.key = 'calco-op';
    opacidad.setAttribute('aria-label', 'Opacidad del calco');
    opacidad.addEventListener('input', () => change((p) => (p.secuencia.calco.opacidad = Number(opacidad.value)), 'calco-op', true));
    replaceKeepingFocus(caja,
      casilla('Ver el calco', c.visible, (v) => change((p) => (p.secuencia.calco.visible = v))),
      el('label', { className: 'field' }, el('span', { textContent: 'Opacidad' }), opacidad),
      !camara.activa && botonAjustar(),
      casilla('Proyectarlo también', c.proyectar, (v) => change((p) => (p.secuencia.calco.proyectar = v))),
      el('div', { className: 'row' }, cargar, button('Quitar', () => {
        calcoActivo = false;
        change((p) => {
          delete p.secuencia.calco;
          limpiarRecursos(p.secuencia);
        });
        ponerHerramienta('seleccionar');
      }, { className: 'btn is-ghost is-danger' })));
  }

  function renderProps() {
    renderPropiedades($('map-props'), {
      elegidos: elegidos(), proyecto: project(), medidas, probar, orden, duplicar, borrar, motivoZona, convertirEnZona, volverAElipse,
      elegirImagen() {
        usoImagen = 'cambiar';
        $('map-image-file').click();
      },
      elegirVideo() {
        usoVideo = 'cambiar-video';
        $('map-video-file').click();
      },
      editar: (clave, fn, escribiendo) => editar((lista, m, p) => {
        for (const e of lista) if (seleccion.has(e.id)) fn(e, p);
      }, clave && `${clave}-${[...seleccion][0]}`, escribiendo),
    });
  }

  function renderCapas() {
    const lista = elementosDe(paso());
    $('map-layers-count').textContent = lista.length || '';
    if (!$('map-layers-box').open) return;
    replaceKeepingFocus($('map-layers'), ...(lista.length ? [...lista].reverse().map((e) => {
      const nombre = button(nombreDe(e), (ev) => {
        if (!ev.shiftKey) seleccion.clear();
        seleccion.add(e.id);
        renderLado();
      }, { className: 'map-layer-name' });
      nombre.dataset.key = `capa-${e.id}`;
      nombre.prepend(icon(GLIFOS[e.tipo]));
      const li = el('li', { className: `${seleccion.has(e.id) ? 'is-selected' : ''}${e.oculto ? ' is-off' : ''}`, draggable: true }, nombre,
        iconButton(e.bloqueado ? 'lock' : 'unlock', e.bloqueado ? 'Desbloquear' : 'Bloquear', () => editar((l) => l.forEach((x) => x.id === e.id && (x.bloqueado = !x.bloqueado)))),
        iconButton(e.oculto ? 'eyeOff' : 'eye', e.oculto ? 'Mostrar' : 'Ocultar (tampoco se proyecta)', () => editar((l) => l.forEach((x) => x.id === e.id && (x.oculto = !x.oculto)))));
      li.addEventListener('dragstart', (ev) => ev.dataTransfer.setData('text/stark-capa', e.id));
      li.addEventListener('dragover', (ev) => ev.dataTransfer.types.includes('text/stark-capa') && ev.preventDefault());
      li.addEventListener('drop', (ev) => {
        const id = ev.dataTransfer.getData('text/stark-capa');
        if (!id || id === e.id) return;
        ev.preventDefault();
        editar((l) => {
          const [x] = l.splice(l.findIndex((q) => q.id === id), 1);
          l.splice(l.findIndex((q) => q.id === e.id) + 1, 0, x);
        });
      });
      return li;
    }) : [el('li', { className: 'hint', textContent: 'Este paso no tiene elementos.' })]));
  }

  function renderProyeccion() {
    const s = paso();
    const p = project();
    replaceKeepingFocus($('map-project'),
      s && casilla('Proyectar la guía normal del paso', conGuia(s), (v) => editar((l, m) => {
        if (v === !m.visual) delete m.guia;
        else m.guia = v;
      })),
      s && el('p', { className: 'hint', textContent: conGuia(s) ? 'Se proyecta tu dibujo junto con los contenedores, el destino y la instrucción.' : 'Solo se proyecta tu dibujo. Los errores y avisos siempre se ven.' }),
      casilla('Limpio: sin letras ni etiquetas (L)', Boolean(p.secuencia.mapeoLimpio), alternarLimpio),
      casilla('Ver la guía en el plano', opciones.guia, (v) => (opciones.guia = v)),
      casilla('Ver contenedores en el plano', opciones.contenedores, (v) => (opciones.contenedores = v)));
  }
  function alternarLimpio() {
    opciones.contenedores = false;
    change((p) => {
      if (p.secuencia.mapeoLimpio) delete p.secuencia.mapeoLimpio;
      else p.secuencia.mapeoLimpio = true;
    });
  }

  function renderCopia() {
    const otros = project().secuencia.pasos.map((p, i) => [p.id, `${i + 1}. ${p.instruccion.texto}`.slice(0, 48)]).filter(([id]) => id !== deps.selected());
    const s = $('map-copy-to');
    const previo = s.value;
    s.replaceChildren(...otros.map(([v, t]) => new Option(t, v)), ...(otros.length > 1 ? [new Option('Todos los demás pasos', '*')] : []));
    if ([...s.options].some((o) => o.value === previo)) s.value = previo;
    $('map-copy').disabled = !otros.length || !elementosDe(paso()).length;
    $('map-copy').textContent = seleccion.size ? 'Copiar selección' : 'Copiar todo';
  }
  $('map-copy').addEventListener('click', () => {
    const lista = seleccion.size ? elegidos() : elementosDe(paso());
    const destino = $('map-copy-to').value;
    const actual = deps.selected();
    const pasos = project().secuencia.pasos.filter((p) => (destino === '*' ? p.id !== actual : p.id === destino));
    if (!lista.length || !pasos.length) return;
    try {
      for (const p of pasos) cabe(p, lista.length);
    } catch (error) {
      return status(error.message, true);
    }
    const ids = new Set(pasos.map((p) => p.id));
    const admite = (s, e) => e.tipo !== 'deteccion' || (esVisual(s) && s.tipo === 'confirmar' && !zonaDe(s));
    const omitida = lista.some((e) => pasos.some((s) => !admite(s, e)));
    change((p) => {
      for (const s of p.secuencia.pasos) if (ids.has(s.id)) mapeoDe(s).elementos.push(...copiar(lista.filter((e) => admite(s, e)), alto()));
    });
    status(`${lista.length} ${lista.length === 1 ? 'elemento copiado' : 'elementos copiados'} a ${pasos.length === 1 ? 'otro paso' : `${pasos.length} pasos`}.${omitida ? ' La zona de detección solo se copia a pasos visuales que no tengan una.' : ''}`);
  });

  // Lo que depende de la selección.
  function renderLado() {
    renderProps();
    renderCapas();
    renderCopia();
  }

  function renderPlc() {
    renderPanelPlc($('map-plc'), { proyecto: project, paso, change, status, elegir: elegirPaso, render: () => renderPlc() });
  }

  // Un panel que falla (por ejemplo con datos que no espera) no debe dejar el plano negro ni
  // impedir dibujar: se avisa una vez y el resto sigue.
  const fallados = new Set();
  function seguro(nombre, fn) {
    try {
      fn();
      fallados.delete(nombre);
    } catch (error) {
      console.error(`Mapeo: el panel «${nombre}» falló`, error);
      if (!fallados.has(nombre)) status(`El panel «${nombre}» no se pudo mostrar (${error.message}). El plano y tu trabajo siguen bien.`, true);
      fallados.add(nombre);
    }
  }

  function render(escribiendo = false) {
    if (!activo) return;
    const pasos = project().secuencia.pasos;
    const s = paso();
    const i = pasos.indexOf(s);
    const vivos = new Set(elementosDe(s).map((e) => e.id));
    for (const id of seleccion) if (!vivos.has(id)) seleccion.delete(id);
    if (pasoVisto !== s?.id) {
      pasoVisto = s?.id;
      inicio = performance.now();
      botones.entrar(`${s?.id}`, inicio);
      imagen.reiniciar();
      lienzo.cancelar();
    }
    if (!project().secuencia.calco && !camara.activa) calcoActivo = false;
    for (const id of PRODUCTO) if (document.activeElement !== $(id)) $(id).value = project().secuencia.producto;
    $('map-count').textContent = s ? `${i + 1} de ${pasos.length}` : 'Sin pasos';
    $('map-prev').disabled = i <= 0;
    $('map-next').disabled = i < 0 || i >= pasos.length - 1;
    $('map-step-name').disabled = !s;
    if (document.activeElement !== $('map-step-name')) $('map-step-name').value = s?.instruccion.texto ?? '';
    $('map-empty').hidden = Boolean(s);
    const ocupado = (id) => escribiendo && $(id).contains(document.activeElement);
    if (!ocupado('map-props')) seguro('Propiedades', renderProps);
    if (!ocupado('map-trace')) seguro('Calco', renderCalco);
    seguro('Capas', renderCapas);
    seguro('Copiar', renderCopia);
    if (!ocupado('map-plc')) seguro('PLC', renderPlc);
    seguro('Proyección', renderProyeccion);
    seguro('Secuencia', () => renderSteps($('map-steps'), { project: project(), selected: deps.selected(), broken: deps.rotos(), select: elegirPaso, change }));
  }

  // ---------- Menú contextual ----------

  function abrirMenu(x, y, hit) {
    const menu = $('map-menu');
    const item = (texto, hacer, off = false) => {
      const b = button(texto, () => {
        cerrarMenu();
        hacer();
      }, { disabled: off });
      b.setAttribute('role', 'menuitem');
      return b;
    };
    menu.replaceChildren(...(hit ? [
      hit.tipo === 'boton' && item('Probar el botón', () => probar(hit)),
      item('Traer al frente', () => orden('frente')), item('Subir un nivel', () => orden('subir')), item('Bajar un nivel', () => orden('bajar')), item('Enviar al fondo', () => orden('fondo')),
      item('Duplicar', duplicar), item('Copiar', copiarSeleccion), item('Bloquear', () => {
        editar((l) => l.forEach((e) => seleccion.has(e.id) && (e.bloqueado = true)));
        status('Bloqueado. Se desbloquea en Capas.');
      }), item('Borrar', borrar),
    ] : [item('Pegar', pegar, !portapapeles.length), item('Seleccionar todo', elegirTodo), item('Ver todo el plano', lienzo.restaurar)]).filter(Boolean));
    menu.hidden = false;
    menu.style.left = `${Math.min(x, innerWidth - menu.offsetWidth - 8)}px`;
    menu.style.top = `${Math.min(y, innerHeight - menu.offsetHeight - 8)}px`;
    menu.querySelector('button:enabled')?.focus();
  }
  function cerrarMenu() {
    $('map-menu').hidden = true;
  }
  document.addEventListener('pointerdown', (e) => !$('map-menu').contains(e.target) && cerrarMenu(), true);
  function elegirTodo() {
    for (const e of elementosDe(paso())) if (!e.oculto && !e.bloqueado) seleccion.add(e.id);
    renderLado();
  }

  // ---------- Teclado ----------

  const ESCRIBE = /^(INPUT|TEXTAREA|SELECT)$/;
  const escribiendo = () => {
    const a = document.activeElement;
    return ESCRIBE.test(a?.tagName ?? '') && !['checkbox', 'color', 'range'].includes(a.type);
  };
  const FLECHAS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  window.addEventListener('keydown', (e) => {
    if (!activo || document.querySelector('dialog[open]')) return;
    if (e.key === 'F11') {
      e.preventDefault();
      return pantallaCompleta();
    }
    const mod = e.ctrlKey || e.metaKey;
    const lista = document.activeElement?.tagName === 'SELECT';
    if (escribiendo() && !(mod && lista)) {
      if (e.key === 'Escape') document.activeElement.blur();
      return;
    }
    const k = e.key.toLowerCase();
    const enBoton = document.activeElement?.closest?.('button, summary, a');
    const hacer = (fn) => {
      e.preventDefault();
      fn();
    };
    if (e.key === 'Escape') {
      if (!$('map-menu').hidden) return cerrarMenu();
      if (lienzo.cancelar()) return;
      if (lienzo.herramienta !== 'seleccionar' || calcoActivo) return ponerHerramienta('seleccionar');
      seleccion.clear();
      return renderLado();
    }
    if (lienzo.dibujandoPoligono) {
      if (e.key === 'Enter') return hacer(lienzo.cerrarPoligono);
      if (e.key === 'Backspace') return hacer(lienzo.quitarUltimoVertice);
    }
    if (mod) {
      if (k === 'd') return hacer(duplicar);
      if (k === 'c' && (document.activeElement === canvas || !String(getSelection()))) return hacer(copiarSeleccion);
      if (k === 'x' && elegidos().length) return hacer(() => { copiarSeleccion(); borrar(); });
      if (k === 'v') return hacer(pegar);
      if (k === 'a') return hacer(elegirTodo);
      return;
    }
    if (e.altKey) return;
    if (e.key === 'Delete' || e.key === 'Backspace') return hacer(borrar);
    if (FLECHAS[e.key] && seleccion.size && !$('map-steps').contains(document.activeElement) && document.activeElement?.type !== 'range') {
      return hacer(() => {
        const d = (e.shiftKey ? 1 : 0.1) / project().estacion.anchoCm;
        const nudo = (x) => mover(x, FLECHAS[e.key][0] * d, FLECHAS[e.key][1] * d, alto());
        const falla = elegidos().filter((x) => !x.bloqueado).map((x) => revisarZona(nudo(structuredClone(x)))).find(Boolean);
        if (falla) return status(falla, true);
        editar((l) => l.forEach((x) => seleccion.has(x.id) && !x.bloqueado && nudo(x)), `map-flechas-${[...seleccion][0]}`);
      });
    }
    if (e.key === ' ' && !enBoton) return hacer(() => (lienzo.espacio = true));
    if (k === 'g') return hacer(alternarRejilla);
    if (k === 'l') return hacer(alternarLimpio);
    if (k === 'z') return hacer(lienzo.restaurar);
    if (k === 'v') return hacer(() => ponerHerramienta('seleccionar'));
    if (e.key === 'PageDown') return hacer(() => ir(1));
    if (e.key === 'PageUp') return hacer(() => ir(-1));
  });
  window.addEventListener('keyup', (e) => e.key === ' ' && activo && (lienzo.espacio = false));

  function alternarRejilla() {
    opciones.rejilla = !opciones.rejilla;
    $('map-grid').setAttribute('aria-pressed', String(opciones.rejilla));
  }
  function pantallaCompleta() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => status('El navegador no permitió la pantalla completa.', true));
  }

  // ---------- Vista en vivo ----------

  let vivo = false; // hay una ventana escuchando
  let enviados = null;
  let ultimo = null;
  const canal = abrirCanalVivo((m) => {
    camara.calibrador.recibir(m);
    if (m.tipo === 'proyector' && m.solicitud) {
      areaAbierta?.(m);
      areaAbierta = null;
    }
    if (m.tipo === 'hola') {
      vivo = true;
      enviados = ultimo = null;
    } else if (m.tipo === 'ir' && activo && m.paso === 'inicio') {
      const primero = project().secuencia.pasos[0];
      if (primero) elegirPaso(primero.id);
    } else if (m.tipo === 'ir' && activo) ir(m.paso === -1 ? -1 : 1);
    else if (m.tipo === 'adios') vivo = false;
  });
  let enviadoEn = 0;
  function transmitir(t) {
    if (!vivo || t - enviadoEn < 33) return;
    const p = project();
    const marca = `${lienzo.version}:${deps.selected()}:${calcoLocal ? t : ''}`;
    if (ultimo?.p === p && ultimo.marca === marca) return;
    ultimo = { p, marca };
    enviadoEn = t;
    const s = paso();
    const r = p.secuencia.recursos ?? {};
    const ids = Object.keys(r).join();
    canal.enviar('cuadro', {
      estacion: p.estacion, calco: calcoLocal ?? p.secuencia.calco ?? null, limpio: Boolean(p.secuencia.mapeoLimpio),
      paso: s && { id: s.id, tipo: s.tipo, mapeo: { ...s.mapeo, elementos: lienzo.elementos() } },
      index: p.secuencia.pasos.indexOf(s), total: p.secuencia.pasos.length, ...(ids !== enviados && { recursos: r }),
    });
    enviados = ids;
  }
  $('map-live').addEventListener('click', () => {
    const v = window.open('mapeo-vivo.html', VENTANA_VIVA, 'popup=yes,width=1120,height=700');
    if (!v) return status('El navegador bloqueó la ventana. Permite las ventanas emergentes de este sitio.', true);
    v.focus();
    status('Vista en vivo abierta: llévala al proyector. Lo que dibujes aparece al momento.');
  });
  window.addEventListener('pagehide', () => canal.enviar('adios'));

  // ---------- Barra ----------

  const clic = (id, fn) => $(id).addEventListener('click', fn);
  clic('map-prev', () => ir(-1));
  clic('map-next', () => ir(1));
  clic('map-grid', alternarRejilla);
  clic('map-full', pantallaCompleta);
  clic('map-zoom', lienzo.restaurar);
  clic('map-zoom-in', () => lienzo.acercar(1.4));
  clic('map-zoom-out', () => lienzo.acercar(1 / 1.4));
  clic('map-play', () => {
    opciones.animar = !opciones.animar;
    inicio = performance.now();
    $('map-play').setAttribute('aria-pressed', String(opciones.animar));
  });
  const PRODUCTO = ['map-product', 'map-empty-product'];
  for (const id of PRODUCTO) {
    $(id).addEventListener('input', (e) => change((p) => (p.secuencia.producto = e.target.value), 'producto', true));
    $(id).addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      if (id === 'map-empty-product') crearPaso();
      else canvas.focus();
    });
  }
  for (const id of ['map-new-step', 'map-empty-new', 'map-add-step']) clic(id, crearPaso);
  for (const id of ['map-save', 'map-save-top']) clic(id, deps.guardar);
  clic('map-dxf', () => (paso() ? $('map-dxf-file').click() : status('Primero crea un paso visual.', true)));
  for (const [id, otro] of [['map-open', 'import'], ['map-export', 'export'], ['map-blank', 'new'], ['map-project-go', 'project-open']]) clic(id, () => $(otro).click());
  clic('map-recover', deps.recuperar);
  clic('map-stored-go', () => deps.abrirGuardada($('map-stored').value));
  $('map-layers-box').addEventListener('toggle', renderCapas);
  $('map-project-box').addEventListener('toggle', (e) => e.target.open && deps.listarGuardadas($('map-stored')));
  $('map-step-name').addEventListener('input', (e) => {
    const id = deps.selected();
    change((p) => {
      const s = p.secuencia.pasos.find((x) => x.id === id);
      if (s) s.instruccion.texto = e.target.value;
    }, `map-nombre-${id}`, true);
  });
  $('map-step-name').addEventListener('keydown', (e) => e.key === 'Enter' && canvas.focus());

  // ---------- Ciclo ----------

  const medir = () => {
    const c = $('map-stage');
    if (c.clientWidth) lienzo.medir(c.clientWidth - 4, c.clientHeight - 4);
  };
  new ResizeObserver(medir).observe($('map-stage'));
  let altoVisto = 0;
  let cicloVivo = false;
  let falloDibujo = '';
  function ciclo(t) {
    if (!activo) return void (cicloVivo = false);
    requestAnimationFrame(ciclo);
    try {
      if (altoVisto !== alto()) {
        altoVisto = alto();
        medir();
      }
      lienzo.dibujar(t);
      falloDibujo = '';
    } catch (error) {
      if (falloDibujo !== error.message) {
        falloDibujo = error.message;
        console.error('Mapeo: no pude dibujar el plano', error);
        status(`No pude dibujar el plano (${error.message}). Tu trabajo está guardado.`, true);
      }
    }
  }
  const arrancarCiclo = () => {
    if (cicloVivo) return;
    cicloVivo = true;
    requestAnimationFrame(ciclo);
  };
  // Aparte del dibujo: con el editor tapado por otra ventana el navegador pausa la animación.
  let edicionVista = null;
  let proyectoVisto = null;
  function vigilarEdicion(t) {
    const marca = `${lienzo.version}:${deps.selected()}`;
    if (marca !== edicionVista || project() !== proyectoVisto) editadoEn = t;
    edicionVista = marca;
    proyectoVisto = project();
  }
  setInterval(() => {
    if (!activo) return;
    const t = performance.now();
    vigilarEdicion(t);
    transmitir(t);
  }, 33);

  function entrar() {
    if (activo) return;
    deps.antes();
    activo = true;
    canal.enviar('buscar-vista');
    opciones.contenedores = false;
    document.body.classList.add('is-mapping');
    $('mapping').hidden = false;
    pasoVisto = null;
    seleccion.clear();
    medir();
    arrancarCiclo(); // antes que los paneles: si alguno falla, el plano igual se ve y se dibuja
    ponerHerramienta('seleccionar');
    seguro('Mapeo', render);
    deps.listarGuardadas($('map-stored'));
    if (paso()) canvas.focus({ preventScroll: true });
    else nombrar();
  }
  // Proyecto sin pasos: lo primero es ponerle nombre al producto.
  function nombrar() {
    opciones.contenedores = false;
    renderProyeccion();
    $('map-empty-product').focus();
    $('map-empty-product').select();
  }
  function salir() {
    if (!activo) return;
    lienzo.cancelar();
    cerrarMenu();
    interaccion.liberar();
    camara.apagar();
    calcoActivo = false;
    activo = false;
    document.body.classList.remove('is-mapping');
    document.documentElement.classList.remove('arranca-mapeo');
    $('mapping').hidden = true;
    deps.alSalir();
  }

  return { entrar, salir, render, crearPaso, nombrar, camara, get activo() { return activo; }, lienzo, botones, seleccion };
}
