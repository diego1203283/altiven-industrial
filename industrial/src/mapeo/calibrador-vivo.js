// Solo se intercambian el encuadre y los índices de las cruces. Los fotogramas
// se miden en el editor y nunca se mandan por el canal.
import { findMarkers } from '../../../aplicacion/src/calibration.js';
import { cameraInfo, fitGrid, GRID, saveProfile } from '../proyeccion/calibracion.js';
import { frameKey } from '../proyeccion/encuadre.js';
import { marcarEnCamara } from './alinear-camara.js';

export function crearCalibrador({ video, estacion, enviar, alCambiar }) {
  let vista = null;
  let sesion = null;
  let pendiente = null;
  let mensaje = '';

  function cancelar(motivo = 'Calibración cancelada.') {
    if (!sesion) return;
    enviar('fin-marcas', { sesion: sesion.id });
    sesion.control.abort(new Error(motivo));
  }

  function recibir(m) {
    if (m.tipo === 'marca-visible' && m.sesion === sesion?.id && pendiente?.i === m.i) {
      if (JSON.stringify(m.vista) !== JSON.stringify(vista)) cancelar('Cambió la proyección. Vuelve a calibrar.');
      else pendiente.listo();
      return;
    }
    if (m.tipo !== 'proyector' && !(m.tipo === 'adios' && m.id === vista?.id)) return;
    const nueva = m.vista ?? null;
    if (JSON.stringify(nueva) === JSON.stringify(vista)) return;
    cancelar('La vista cambió o se cerró. Vuelve a calibrar.');
    vista = nueva;
    mensaje = '';
    alCambiar();
  }

  function proyectar(i) {
    const { id, control: { signal } } = sesion;
    signal.throwIfAborted();
    mensaje = i === null ? 'Midiendo el fondo…' : `Midiendo cruz ${i + 1} de ${GRID.length}…`;
    alCambiar();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => cancelar('La proyección no responde. Deja la vista en vivo visible y vuelve a intentarlo.'), 3500);
      const terminar = () => {
        clearTimeout(timeout);
        pendiente = null;
        signal.removeEventListener('abort', terminar);
        if (signal.aborted) reject(signal.reason);
        else resolve();
      };
      pendiente = { i, listo: terminar };
      signal.addEventListener('abort', terminar);
      enviar('marca', { id: vista.id, sesion: id, i });
    });
  }

  async function calibrar(manual = false) {
    if (sesion || !vista || !video.srcObject) return;
    const camara = cameraInfo(video);
    const control = new AbortController();
    sesion = { id: crypto.randomUUID(), control };
    try {
      const mantener = (i) => {
        if (!control.signal.aborted && sesion?.control === control) enviar('marca', { id: vista.id, sesion: sesion.id, i });
      };
      const puntos = manual
        ? await marcarEnCamara({ video, proyectar, mantener, cancelar, signal: control.signal })
        : await findMarkers(video, proyectar, null, { markers: GRID, width: 800, partial: true, signal: control.signal });
      control.signal.throwIfAborted();
      if (vista.clave !== frameKey(estacion(), ...vista.viewport) || JSON.stringify(cameraInfo(video)) !== JSON.stringify(camara)) {
        throw new Error('Cambió la estación o la cámara. Repite la calibración.');
      }
      let c;
      try {
        c = fitGrid(puntos, estacion(), vista);
      } catch (error) {
        if (manual) throw new Error('Los cuatro clics no coinciden con la proyección. Repite la alineación en el centro de cada cruz.');
        const n = puntos.filter(Boolean).length;
        throw new Error(`Se detectaron ${n} de 9 cruces. ${n < 4 ? 'Se necesitan al menos cuatro.' : 'Sus posiciones no coinciden con el patrón.'} Usa «Alinear con 4 clics» en esta misma área.`);
      }
      if (manual) c.mode = 'manual';
      saveProfile(c, camara);
      mensaje = '';
      return c;
    } catch (error) {
      mensaje = error.message;
      return null;
    } finally {
      enviar('fin-marcas', { sesion: sesion.id });
      sesion = null;
      alCambiar();
    }
  }

  return {
    recibir, cancelar, calibrar,
    limpiarAviso() { if (!sesion) mensaje = ''; },
    get vista() { return vista; },
    get mensaje() { return mensaje; },
    get activo() { return Boolean(sesion); },
  };
}
