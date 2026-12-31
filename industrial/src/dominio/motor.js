// Motor: ejecuta una secuencia y arma el registro de la unidad. Sin DOM ni cámara.
//
// update({ t, hands, detections, sensor }) devuelve eventos:
//   { type: 'taken' | 'error' | 'fixed' | 'done' | 'step' | 'finished', ... }
// sensor: 'ok' o la clave de un problema (ver errores.js). Si la cámara se pierde, ningún
// paso avanza; los demás problemas solo detienen la verificación por cámara.
//
// Un paso con `control` (ver controles.js) no se completa de ninguna forma, ni forzado, hasta
// que acceptEvidence recibe una lectura que cumple. entorno 'produccion' rechaza las simuladas.

import { STEP_TYPES } from './pasos/index.js';
import { RULES } from './reglas.js';
import { RAD, distance, cmToTable } from './unidades.js';
import { error, SENSOR_PROBLEMS } from './errores.js';
import { contextOf } from './modelo.js';
import { createTimers } from './pasos/comun.js';
import { zonaDe } from '../mapeo/elementos.js';
import { hasControl, controlHint, mismatch, evaluate } from './controles.js';
import { esEsperaPlc } from './plc.js';

const MANUAL_HINTS = {
  colocar: 'Coloca la pieza donde se indica y confirma el paso',
  girar: 'Aprieta o gira donde se indica y confirma el paso',
  confirmar: 'Revisa lo que se indica y confirma el paso',
};
const needsCamera = (step) => step.verificacion?.metodo === 'camara' || Boolean(zonaDe(step));
// Un paso con zona de detección solo lo termina la cámara: tampoco se puede forzar.
export const puedeForzar = (step) => Boolean(step) && step.alFallar?.permiteForzar !== false && !zonaDe(step);

export function createEngine(project, { rules = RULES, now = () => Date.now(), id = () => crypto.randomUUID(), variante = null, entorno = null } = {}) {
  const ctx = { ...contextOf(project), rules };
  const steps = project.secuencia.pasos;
  let index;
  let runner;
  let timers;
  let view; // lo que muestra la mesa: { error, hint, progress, picked, alerta }
  let record;
  let startedAt;
  let controlOk; // la última lectura del control de este paso cumple
  const seenEvents = new Set(); // eventoId ya evaluados; siguen valiendo al retroceder y reiniciar
  // Datos de trazabilidad de la unidad: serie, orden, operador, variante.
  let meta = { ...(variante && { variante }), ...(entorno && { entorno }) };

  function enter(i) {
    index = i;
    runner = i < steps.length ? STEP_TYPES[steps[i].tipo].create(steps[i], ctx) : null;
    timers = createTimers();
    view = { error: null, hint: '', progress: 0, picked: false, alerta: null };
    startedAt = null;
    controlOk = false;
  }
  const controlPending = () => hasControl(steps[index]) && !controlOk;
  // Paso que avanza solo cuando el PLC da el valor esperado (control.avanzaSolo).
  const plcListo = () => esEsperaPlc(steps[index]?.control) && controlOk;

  function reset() {
    record = {
      id: id(),
      secuenciaId: project.secuencia.id,
      producto: project.secuencia.producto,
      version: project.secuencia.version,
      estadoSecuencia: project.secuencia.estado,
      inicio: null,
      fin: null,
      estado: 'en curso',
      pasos: steps.map((s) => ({ id: s.id, texto: s.instruccion.texto, ms: null, resultado: null, errores: [] })),
      eventos: [],
      ...meta,
    };
    enter(0);
  }
  reset();

  const note = (type, data = {}) => record.eventos.push({ hora: now(), tipo: type, paso: index + 1, ...data });

  function complete(events, t, result, extra = {}) {
    const entry = record.pasos[index];
    entry.ms = startedAt === null ? 0 : t - startedAt;
    entry.resultado = result;
    Object.assign(entry, extra);
    note('paso', { resultado: result, ...extra });
    events.push({ type: 'done', index, result });
    enter(index + 1);
    if (index >= steps.length) {
      record.estado = 'terminada';
      record.fin = now();
      events.push({ type: 'finished' });
    } else events.push({ type: 'step', index });
  }

  function setError(events, next) {
    const previous = view.error;
    if (next && next.key !== previous?.key) {
      record.pasos[index].errores.push({ code: next.code, text: next.text });
      note('error', { codigo: next.code, texto: next.text });
      events.push({ type: 'error', ...next });
    } else if (!next && previous) events.push({ type: 'fixed' });
    view.error = next;
  }

  // Una pieza ya verificada por cámara que ahora no está. Se revisa de la última a la
  // primera: en piezas apiladas, la que se puede quitar es la de arriba.
  function removedPart(t, hands, detections) {
    for (let i = index - 1; i >= 0; i--) {
      if (record.pasos[i].resultado !== 'camara') continue;
      const { x, y, pieza } = steps[i].objetivo;
      const gone = detections.some((d) => d.emptyLike && distance(d, { x, y }) < cmToTable(rules.nearCm, ctx.station.anchoCm) / 2);
      const clear = !hands.some((h) => h.seen && Math.hypot(h.point[0] - x, h.point[1] - y) < cmToTable(rules.handClearCm, ctx.station.anchoCm));
      if (timers.held(`removed-${i}`, gone && clear, t, rules.removedMs)) {
        return error('retirada', `Se retiró «${ctx.part(pieza)?.nombre ?? 'la pieza'}» del paso ${i + 1}. Regrésala.`, `retirada-${i}`);
      }
    }
    return null;
  }

  function update({ t, hands, detections = null, sensor = 'ok', vista = null }) {
    const events = [];
    if (!runner) return events;
    startedAt ??= t;
    record.inicio ??= now();
    if (sensor === 'camara-perdida') {
      view.alerta = null;
      setError(events, error('sensor', SENSOR_PROBLEMS[sensor]));
      return events;
    }
    const removed = detections && sensor === 'ok' ? removedPart(t, hands, detections) : null;
    if (removed) {
      view.alerta = null;
      setError(events, removed);
      return events;
    }
    if (plcListo()) {
      complete(events, t, 'plc');
      return events;
    }
    const result = runner({ t, hands, detections, sensor, vista });
    if (result.done && !controlPending()) {
      complete(events, t, result.done, result.extra);
      return events;
    }
    if (result.taken) {
      note('tomada', { contenedor: steps[index].objetivo.contenedor });
      events.push({ type: 'taken', bin: steps[index].objetivo.contenedor });
    }
    // Con el paso hecho y el control pendiente no se guarda el «hecho»: se vuelve a comprobar
    // al llegar la lectura, por si mientras tanto movieron o quitaron la pieza.
    view.hint = [result.hint, controlPending() ? controlHint(steps[index].control) : ''].filter(Boolean).join(' · ');
    view.progress = result.progress ?? (result.done ? 1 : 0);
    view.picked = result.picked ?? (result.done ? view.picked : false);
    view.alerta = result.alerta ?? null; // aviso de pieza mal puesta (ver pasos/zona.js)
    setError(events, result.error ?? null);
    return events;
  }

  // Lectura de un dispositivo para el paso actual de la unidad actual. La última lectura manda:
  // una que no cumple anula la buena anterior. Completar el paso sigue siendo aparte.
  function acceptEvidence(evidence) {
    const e = evidence ?? {};
    const reject = (mensaje) => ({ ok: false, mensaje });
    const step = steps[index];
    if (!step) return reject('La unidad ya está terminada');
    if (e.unitId !== record.id) return reject('La lectura es de otra unidad');
    if (e.index !== index) return reject('La lectura es de otro paso');
    if (!hasControl(step)) return reject('Este paso no lleva control de calidad');
    const eventoId = typeof e.eventoId === 'string' ? e.eventoId.trim() : '';
    if (!eventoId) return reject('La lectura no trae identificador de evento');
    if (seenEvents.has(eventoId)) return reject('Esa lectura ya se usó. Repite la medición.');
    const simulado = Boolean(e.simulado);
    if (simulado && meta.entorno === 'produccion') return reject('En producción no se aceptan lecturas simuladas');
    const foreign = mismatch(step.control, e);
    if (foreign) return reject(foreign);

    seenEvents.add(eventoId);
    record.inicio ??= now();
    const { ok, mensaje, valor, confianza } = evaluate(step.control, e);
    const data = {
      tipo: e.tipo,
      dispositivo: step.control.dispositivo.trim(),
      valor,
      ...(confianza !== undefined && { confianza }),
      ...(typeof e.zona === 'string' && e.zona.trim() && { zona: e.zona.trim() }),
      simulado,
      eventoId,
      hora: now(),
    };
    const entry = record.pasos[index];
    controlOk = ok;
    if (ok) entry.evidencia = data;
    else if (esEsperaPlc(step.control)) delete entry.evidencia; // el PLC aún no llega: no es un defecto
    else {
      delete entry.evidencia;
      entry.errores.push({ code: 'control', text: mensaje });
    }
    note('evidencia', { cumple: ok, mensaje, evidencia: { ...data } });
    return { ok, mensaje };
  }

  // Guía sin cámara: cuenta el tiempo y dice qué hacer. No supone manos ni completa nada.
  function tickManual(t) {
    const events = [];
    const step = steps[index];
    if (!step) return events;
    startedAt ??= t;
    record.inicio ??= now();
    if (plcListo()) {
      complete(events, t, 'plc');
      return events;
    }
    const action = needsCamera(step)
      ? 'Este paso exige verificación por cámara: no se puede confirmar a mano'
      : MANUAL_HINTS[step.tipo];
    view.hint = [action, controlPending() ? controlHint(step.control) : ''].filter(Boolean).join(' · ');
    view.progress = 0;
    view.picked = false;
    view.alerta = null;
    setError(events, null);
    return events;
  }

  // La persona declara el paso hecho, sin cámara. Queda como 'persona' con confirmacion
  // 'manual'; en un giro, `par` dice si además hubo una medición del par.
  function confirmManual(t) {
    const events = [];
    const step = steps[index];
    if (!step || needsCamera(step) || controlPending()) return events;
    startedAt ??= t;
    record.inicio ??= now();
    const extra = { confirmacion: 'manual' };
    if (step.tipo === 'girar') {
      const measured = step.control?.tipo === 'par' ? record.pasos[index].evidencia : null;
      extra.par = !measured ? 'sin-medir' : measured.simulado ? 'simulado' : 'medido';
    }
    complete(events, t, 'persona', extra);
    return events;
  }

  // Botón «Avanzar» dibujado en la mesa. Vale lo mismo que el botón LISTO u OK de la mesa: no
  // sustituye a la cámara, a un gesto de giro ni a un control, y exige haber tomado la pieza.
  function buttonProblem() {
    const step = steps[index];
    if (!step) return 'La unidad ya está terminada.';
    if (controlPending()) return controlHint(step.control);
    if (view.error) return view.error.text;
    if (needsCamera(step)) return 'Este paso lo verifica la cámara: el botón no lo puede dar por hecho.';
    if (step.tipo === 'girar') return 'Este paso pide el gesto de giro: el botón no lo sustituye.';
    if (step.tipo === 'colocar' && !view.picked) return 'Primero toma la pieza de su contenedor.';
    return '';
  }
  function confirmButton(t) {
    const events = [];
    if (buttonProblem()) return events;
    startedAt ??= t;
    record.inicio ??= now();
    complete(events, t, 'persona', { confirmacion: 'boton' });
    return events;
  }

  return {
    update,
    confirmButton,
    buttonProblem,
    acceptEvidence,
    tickManual,
    confirmManual,
    get controlPending() {
      return controlPending();
    },
    // Dar por bueno sin verificar. Queda marcado en el registro. No salta un control pendiente.
    force() {
      const events = [];
      if (runner && !controlPending() && puedeForzar(steps[index])) complete(events, startedAt ?? 0, 'forzado');
      return events;
    },
    back() {
      if (index === 0 || record.estado === 'terminada') return [];
      note('retroceso');
      const i = index - 1;
      // Los dos pasos se repiten: su evidencia deja de valer (queda en los eventos).
      for (const k of [i, index]) {
        const { evidencia, confirmacion, par, medicion, ...entry } = record.pasos[k];
        record.pasos[k] = { ...entry, ms: null, resultado: null };
      }
      enter(i);
      return [{ type: 'step', index: i }];
    },
    // Empieza otra unidad. Devuelve el registro de la anterior si quedó a medias. Una
    // unidad en la que no pasó nada (ningún paso, error ni pieza tomada) no se registra:
    // pasa, por ejemplo, al cargar otra secuencia con la mesa esperando.
    restart() {
      const touched = record.eventos.length > 0;
      const abandoned = record.estado === 'en curso' && record.inicio !== null && touched ? { ...record, estado: 'abandonada', fin: now() } : null;
      reset();
      return abandoned;
    },
    // Datos de trazabilidad; valen para la unidad en curso y las siguientes hasta cambiarlos.
    setMeta(next) {
      meta = { ...meta, ...next };
      Object.assign(record, next);
    },
    get meta() {
      return meta;
    },
    get index() {
      return index;
    },
    get step() {
      return steps[index] ?? null;
    },
    get finished() {
      return index >= steps.length;
    },
    get view() {
      return view;
    },
    get record() {
      return record;
    },
  };
}
