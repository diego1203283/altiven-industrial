import { $, setText, setHidden, setAttr, setDisabled, setClass, el, formatDuration, plural } from './dom.js';
import { icon } from './iconos.js';
import { RESULTS } from '../dominio/reporte.js';
import { tally } from './historial.js';
import { controlHint } from '../dominio/controles.js';
import { ENVIRONMENTS, MODES, environmentOf, evidenceText, manualStatus, modeOf } from './puesto.js';

const typeName = { colocar: 'Colocar pieza', girar: 'Girar', confirmar: 'Inspeccionar' };
const done = s => s.index >= s.pasos.length;
function action(s) {
  if (!s) return ['Se perdió la conexión', 'Si la mesa sigue abierta, vuelve a su ventana.', 'Abrir la mesa', 'open'];
  if (s.phase === 'idle' && s.problema) return ['La mesa no puede empezar', s.problema];
  if (s.phase === 'idle') return ['Empezar en la mesa', 'Presiona Empezar en la otra ventana.'];
  const manual = s.mode === 'manual';
  if (s.cameraLost && !manual) return ['Se perdió la cámara', 'Revisa la conexión o selecciona otra cámara.', 'Revisar cámara', 'camera'];
  if (s.phase === 'manual') return ['Calibra el área de trabajo', 'Selecciona las marcas en la imagen.', 'Ver marcas', 'viewer'];
  if (s.phase === 'calibrating') return ['Calibrando…', 'Mantén la mesa despejada.'];
  if (!s.calibration && !manual) return ['Prepara el área de trabajo', 'Despeja la mesa para calibrar la cámara.', 'Calibrar', 'area'];
  if (s.capturing && s.sensor.capturandoZona) return ['Capturando la zona vacía', 'Despeja el contorno. Deja las demás piezas en su sitio.'];
  if (s.capturing) return ['Registrando la mesa vacía', 'Retira las manos y las piezas.'];
  if (s.sensor.teaching) return ['Reconociendo la pieza', 'Colócala dentro del cuadro y retira las manos.', 'Ver imagen', 'viewer'];
  if (manual && s.framing) return ['Encuadre del proyector', 'Ajusta el patrón en la ventana de la mesa y termina el encuadre para continuar.'];
  if (s.demo) return ['Enseñando con las manos', plural(s.demo.pasos,'paso creado','pasos creados') + '. Termina desde el editor.'];
  if (s.error) return s.errorCode === 'sensor'
    ? ['Revisa la estación', s.error, 'Reconocimiento', 'recognition']
    : ['Ajusta este paso', s.error];
  if (manual) {
    const status = manualStatus(s);
    const pending = s.controlPending ? s.control ? controlHint(s.control) : 'Falta la lectura de este paso' : '';
    if (status === 'camara') return ['Este paso exige cámara', ['No se puede confirmar a mano. Abre la mesa con cámara para verificarlo.', pending && pending + '.'].filter(Boolean).join(' ')];
    if (status === 'control') return [pending, 'El paso se puede confirmar al recibir una lectura correcta.'];
    const reading = evidenceText(s.pasos[s.index]?.evidencia);
    return [s.notice || 'Haz el paso y confírmalo', (reading ? 'Lectura correcta: ' + reading + '. ' : '') + 'Quedará registrado como confirmado por la persona.'];
  }
  if (s.notice) return [s.notice];
  if (s.sensor.zona && !s.sensor.background) return ['Captura la zona vacía', 'Despeja solo el contorno del paso actual.', 'Reconocimiento', 'recognition'];
  if (s.method === 'camara' && !s.sensor.background) return ['Registra la mesa vacía', 'Retira las piezas y las manos.', 'Reconocimiento', 'recognition'];
  // El motor une con « · » lo que falta hacer y la lectura pendiente: aquí van por separado.
  if (s.controlPending && s.control) {
    const reading = controlHint(s.control);
    const rest = String(s.hint ?? '').replace(reading, '').replace(/ · $/, '');
    return rest ? [rest, reading] : [reading, 'El paso avanza al recibir una lectura correcta.'];
  }
  const placement = s.stepType === 'colocar';
  const help = s.mode === 'simulado' ? s.stepType === 'girar' ? 'Mantén presionado el mouse y gira la rueda sobre el círculo.' :
    placement && !s.picked ? 'Arrastra la pieza en la ventana de la mesa.' :
    s.method === 'camara' ? 'Suelta la pieza y aparta el puntero.' : 'Mantén presionado el botón en la mesa simulada.' : '';
  return [s.hint || (placement && !s.picked ? 'Toma la pieza indicada' : 'Colócala dentro del contorno'), help];
}

const note = step => [
  RESULTS[step.resultado], step.ms != null && (step.ms / 1000).toFixed(1) + ' s',
  step.errores.length && plural(step.errores.length, 'error', 'errores'),
  evidenceText(step.evidencia),
  step.par === 'sin-medir' && 'par sin medir',
].filter(Boolean).join(' · ');

export function createAssembly(actions) {
  let last, lastSteps, lastFinal;
  let expanded = false;
  // Una pulsación confirma solo el paso que se estaba viendo. Mientras no se acepte otra, el
  // botón está deshabilitado de verdad, así lo que se ve es lo que pasa:
  //   - al cambiar de paso con el botón a la vista, GUARD_MS: un doble clic no confirma el nuevo;
  //   - al aparecer (primera unidad), de inmediato, salvo que se acabe de pulsar otra cosa;
  //   - ya enviada la orden, hasta que la mesa cambie de paso o pase RETRY_MS sin respuesta.
  const GUARD_MS = 400, RETRY_MS = 1500;
  let current = null, readyAt = 0, clickedAt = -Infinity, pressed = null;
  let offered = false, allowed = false, refocus = false, timer;
  const confirm = $('confirm-manual');
  const stepKey = () => current && current.unitId + ':' + current.index;
  function refreshConfirm() {
    clearTimeout(timer);
    const wait = readyAt - performance.now();
    const ready = allowed && wait <= 0;
    // Deshabilitar quita el foco: se devuelve a quien confirma con el teclado, si no lo movió.
    if (!ready && document.activeElement === confirm && !confirm.disabled) refocus = true;
    setDisabled(confirm, !ready);
    if (!allowed) refocus = false;
    else if (!ready) timer = setTimeout(refreshConfirm, Math.ceil(wait));
    else if (refocus) {
      refocus = false;
      if (!document.activeElement || document.activeElement === document.body) confirm.focus({ preventScroll: true });
    }
  }
  document.addEventListener('click', () => { clickedAt = performance.now(); }, true);
  confirm.addEventListener('keydown', (e) => { if (e.repeat) e.preventDefault(); });
  // Un clic que empezó en el paso anterior, o con el botón en espera, no vale para este.
  confirm.addEventListener('pointerdown', () => { pressed = confirm.disabled ? null : stepKey(); });
  confirm.onclick = (e) => {
    if (!current || confirm.disabled || (e.detail > 0 && pressed !== stepKey())) return;
    readyAt = performance.now() + RETRY_MS;
    refreshConfirm();
    actions.confirm(current);
  };
  // La acción va dentro del aviso: así no queda fuera de la vista con instrucciones largas.
  document.querySelector('#callout .callout-body').append($('guide-actions'));
  $('seq-toggle').onclick = () => {
    expanded = !expanded;
    lastSteps = null;
    if (last) steps(last);
  };
  function steps(s) {
    const total = s.pasos.length;
    const key = JSON.stringify([s.unitId, s.index, s.pasos]);
    if (key === lastSteps) return;
    lastSteps = key;
    const long = total > 5;
    setHidden($('seq-toggle'), !long);
    setText($('seq-toggle-label'), expanded ? 'Mostrar menos' : 'Ver todos');
    setAttr($('seq-toggle'), 'aria-expanded', String(expanded));
    setClass($('seq'), 'expanded', long && expanded);
    const start = long && !expanded ? Math.max(0, Math.min(total - 5, s.index - 2)) : 0;
    const list = $('steps');
    // Las etiquetas cortas solo sirven si distinguen el paso; si se repiten, va la instrucción.
    const labels = s.stepLabels ?? [];
    const unique = l => l && labels.indexOf(l) === labels.lastIndexOf(l);
    list.replaceChildren(...s.pasos.slice(start, expanded ? total : start + 5).map((p, j) => {
      const i = start + j;
      const finished = i < s.index;
      const forced = p.resultado === 'forzado';
      const label = note(p);
      const badge = el('b', {}, forced ? '!' : String(i + 1));
      if (finished && !forced) badge.innerHTML = icon('check', 17);
      const li = el('li', { className: finished ? (forced ? 'is-forced' : 'is-done') : i === s.index ? 'is-now' : '',
        title: [p.texto, label].filter(Boolean).join(' · ') }, badge,
        el('span', {}, el('strong', {}, unique(labels[i]) ? labels[i] : p.texto), label && el('small', {}, label)));
      if (i === s.index) li.setAttribute('aria-current', 'step');
      return li;
    }));
    // Solo se desplaza la lista: scrollIntoView movería también la página y el panel.
    const now = list.querySelector('.is-now');
    if (now) {
      const left = now.offsetLeft - list.offsetLeft;
      const top = now.offsetTop - list.offsetTop;
      if (left < list.scrollLeft || left + now.offsetWidth > list.scrollLeft + list.clientWidth) list.scrollLeft = left - 8;
      if (top < list.scrollTop || top + now.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top - 4;
    }
  }

  function renderDone(s) {
    if (lastFinal === s.unitId) return;
    lastFinal = s.unitId;
    const { errores, forzados } = tally(s);
    setText($('done-product'), s.producto);
    setText($('done-steps'), s.pasos.length);
    setText($('done-errors'), errores);
    setText($('done-time'), formatDuration(s.fin - s.inicio));
    setHidden($('done-forced'), !forzados);
    setText($('done-forced'), plural(forzados, 'paso sin verificar', 'pasos sin verificar'));
    $('done-list').replaceChildren(...s.pasos.map(p =>
      el('li', {}, p.texto, el('span', {}, note(p)))));
  }

  return (s) => {
    const running = s?.phase === 'run' && !s.demo && !s.capturing && !s.sensor.teaching;
    for (const b of document.querySelectorAll('#run [data-needs-mesa]:not(#btn-back), #again')) setDisabled(b, !running);
    setDisabled($('btn-back'), !running || !s.index);
    setHidden($('opt-force'), !s?.canForce || s.controlPending);
    const status = manualStatus(s);
    if (current?.unitId !== s?.unitId || current?.index !== s?.index) {
      readyAt = offered ? performance.now() + GUARD_MS : clickedAt + GUARD_MS;
      current = s ? { to: s.instance, unitId: s.unitId, index: s.index } : null;
    }
    setHidden(confirm, !status);
    offered = !!status;
    allowed = status === 'confirmar' && !s.framing;
    refreshConfirm();
    const entorno = environmentOf(s);
    setText($('run-env'), ENVIRONMENTS[entorno]);
    setClass($('run-env'), 'is-production', entorno === 'produccion');
    setHidden($('run-env'), !s);
    const lost = !s || (s.cameraLost && s.mode !== 'manual');
    setHidden($('stage-tag'), !s?.debug);
    if (s?.debug) setText($('stage-tag'), s.sensor.usesCamera
      ? 'Reconocimiento · ' + (s.sensor.background ? plural(s.sensor.detections ?? 0, 'cambio', 'cambios') : s.sensor.zona ? 'Falta capturar la zona' : 'Falta registrar la mesa')
      : 'Diagnóstico');
    setClass($('run-pill'), 'lost', lost);
    setText($('run-pill'), !s ? 'Sin conexión' : lost ? 'Cámara perdida' : MODES[modeOf(s)].pill);
    // Sin mesa la lista no sirve de nada: se pliega para dejar a la vista cómo recuperarla.
    if (!s && expanded) {
      expanded = false;
      lastSteps = null;
      if (last) steps(last);
    }
    if (s && done(s) && !s.demo) return renderDone(s);
    if (s) {
      const total = s.pasos.length;
      if (s.unitId !== last?.unitId) expanded = false;
      last = s;
      const n = Math.min(s.index + 1, total);
      setText($('run-product'), s.producto);
      setText($('run-step'), 'Paso ' + n);
      setText($('run-of'), 'de ' + total);
      setText($('guide-num'), String(n).padStart(2, '0'));
      setText($('guide-kind'), s.method === 'camara' ? s.mode === 'manual' ? 'Exige verificación por cámara' : 'Reconocimiento por cámara' : typeName[s.stepType] || 'Ensamblar');
      const instruction = s.demo ? 'Arma una unidad' : s.pasos[s.index]?.texto ?? '';
      setText($('guide-text'), instruction);
      setClass($('guide-text'), 'is-long', instruction.length > 70);
      const percent = Math.round(100 * Math.min(s.index, total) / total);
      setAttr($('run-progress'), 'aria-valuenow', percent);
      if ($('run-bar').style.width !== percent + '%') $('run-bar').style.width = percent + '%';
      setText($('run-time'), formatDuration(s.inicio ? Date.now() - s.inicio : 0));
      setHidden($('hold'), !s.progress || s.error);
      if (s.progress) $('hold-bar').style.width = (s.progress * 100) + '%';
      steps(s);
    }
    const error = lost || !!s.error || status === 'camara';
    setClass($('callout'), 'is-error', error);
    const kind = error ? 'warning' : 'info';
    if ($('callout-icon').dataset.icon !== kind) {
      $('callout-icon').dataset.icon = kind;
      $('callout-icon').innerHTML = icon(kind);
    }
    const [title, text, label, name] = action(s);
    setText($('step-error'), s?.error);
    setText($('callout-title'), title);
    setText($('callout-text'), text);
    const row = $('guide-actions');
    if (row.dataset.action !== (name || '')) {
      row.dataset.action = name || '';
      row.replaceChildren();
      if (name) row.append(el('button', { type: 'button', className: 'btn btn-primary', onclick: actions[name] }, label));
    }
  };
}
