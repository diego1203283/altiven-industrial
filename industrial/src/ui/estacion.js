import { $, setText, setAttr, setHidden, setDisabled, el } from './dom.js';
import { openDialog } from './dialogos.js';

export function createStation(send, toast) {
  const drawer = $('drawer');
  let before, state, knownCamera, sensorKey;
  function open(section) {
    before = document.activeElement;
    drawer.inert = false;
    drawer.setAttribute('aria-hidden', 'false');
    $('scrim').hidden = false;
    document.querySelector('.app').inert = true;
    $('open-station').setAttribute('aria-expanded', 'true');
    if (section) $(section).open = true;
    $('close-station').focus();
  }
  function close() {
    drawer.inert = true;
    drawer.setAttribute('aria-hidden', 'true');
    $('scrim').hidden = true;
    document.querySelector('.app').inert = false;
    $('open-station').setAttribute('aria-expanded', 'false');
    before?.focus();
  }
  function viewer() {
    openDialog($('viewer'));
  }
  $('open-station').onclick = () => open();
  document.querySelector('[data-open-station]').onclick = () => open();
  $('close-station').onclick = $('scrim').onclick = close;
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !drawer.inert && !document.querySelector('dialog[open]')) close();
  });
  for (const b of document.querySelectorAll('[data-command]')) b.onclick = () => send(b.dataset.command);
  for (const [name, command] of [['sound','sound'],['help','help-level'],['debug','debug']]) {
    $('set-' + name).onclick = $('btn-' + name).onclick = () => send(command);
  }
  $('camera-select').onchange = e => send('camera', { deviceId: e.target.value });
  $('view-camera').onclick = viewer;
  $('calibrate-manual').onclick = $('viewer-redo').onclick = () => {
    send('calibrate-manual');
    viewer();
  };
  $('teach').onclick = () => {
    send('teach', { partId: $('teach-part').value });
    viewer();
  };

  async function cameraList(id) {
    knownCamera = id;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (knownCamera !== id) return;
      $('camera-select').replaceChildren(...devices.filter(d => d.kind === 'videoinput')
        .map((d, i) => new Option(d.label || 'Cámara ' + (i + 1), d.deviceId, false, d.deviceId === id)));
    } catch {
      toast('No se pudo consultar la lista de cámaras.');
    }
  }
  navigator.mediaDevices?.addEventListener('devicechange', () => {
    if (knownCamera) cameraList(knownCamera);
  });

  function renderSensor(sensor) {
    const key = JSON.stringify([sensor?.piezas, sensor?.taught]);
    if (key !== sensorKey) {
      sensorKey = key;
      const previous = $('teach-part').value;
      const pieces = sensor?.piezas ?? [];
      $('teach-part').replaceChildren(...pieces.map(p => new Option(p.nombre, p.id, false, p.id === previous)));
      $('taught').replaceChildren(...pieces.map(p => el('li', {}, p.nombre,
        el('span', { textContent: sensor.taught.includes(p.id) ? 'Aprendida' : 'Por enseñar' }))));
    }
    const parts = sensor?.piezas || [];
    const taught = parts.filter(p => sensor.taught.includes(p.id)).length;
    setText($('capture-background'), sensor?.zona ? 'Capturar zona vacía' : 'Capturar mesa vacía');
    setHidden($('capture-full'), !sensor?.zona || !sensor.usesParts);
    setText($('sect-recog-state'), !sensor ? '' : !sensor.usesCamera ? 'Opcional' : sensor.zona ? (sensor.background ? 'Zona lista' : 'Falta capturar la zona') : sensor.usesParts === false ? (sensor.background ? 'Lista' : 'Falta la mesa vacía') : taught + ' de ' + parts.length);
    setText($('sensor'), !sensor ? 'Abre la mesa para ver las piezas.' :
      !sensor.usesCamera ? 'La persona confirma cada pieza. Puedes prepararlas para una demostración.' :
      sensor.zona && !sensor.teaching ? (sensor.background
        ? 'La cámara revisa la zona del paso. Puedes volver a capturarla sin retirar las demás piezas.'
        : 'Despeja solo el contorno del paso actual y pulsa «Capturar zona vacía».') :
      !sensor.background ? 'Captura primero la mesa vacía.' :
      sensor.usesParts === false && !sensor.teaching ? 'Las zonas de detección no necesitan piezas enseñadas.' :
      sensor.teaching ? 'Coloca la pieza en el cuadro y retira las manos.' :
      taught < parts.length ? 'Elige una pieza para enseñarla.' : 'Las piezas están listas.');
  }

  function update(next, mode) {
    const noCamera = mode !== 'camara';
    const old = state;
    state = next;
    const ready = state?.phase === 'run';
    const manual = state?.phase === 'manual'; // calibración a mano; no es el modo sin cámara
    const sensor = state?.sensor;
    const camera = state?.camera?.deviceId;
    if (knownCamera !== camera) {
      if (camera) cameraList(camera);
      else { knownCamera = camera; $('camera-select').replaceChildren(); }
    }
    for (const node of document.querySelectorAll('.hw-only')) setHidden(node, noCamera);
    for (const node of document.querySelectorAll('.manual-only')) setHidden(node, mode !== 'manual');
    setText($('sect-framing-state'), state?.framing ? 'En curso' : '');
    for (const node of drawer.querySelectorAll('[data-needs-mesa]')) {
      let allowed = ready && !state.demo;
      if (node.id === 'view-camera') allowed = ready || manual;
      if (['background', 'background-full'].includes(node.dataset.command)) allowed &&= !!state.calibration && !state.capturing && !sensor.teaching;
      if (node.id === 'teach') allowed &&= (sensor.mesaCompleta ?? sensor.background) && sensor.piezas.length > 0 && !state.capturing && !sensor.teaching;
      setDisabled(node, !allowed);
    }
    setText($('station'), !state ? 'Abre la mesa para configurar la estación.' :
      !ready && !manual ? (state.phase === 'idle' ? 'Presiona Empezar en la mesa.' : 'Calibrando…') :
      state.cameraLost && !noCamera ? 'Se perdió la imagen de la cámara.' : mode === 'simulado' ? 'Simulación sin cámara ni proyector.' :
      mode === 'manual' ? 'Proyector sin cámara. La persona confirma cada paso.' :
      state.notice || (manual ? 'Selecciona los cuatro puntos sobre la imagen.' : 'Mesa conectada.'));
    setText($('sect-camera-state'), !ready ? '' : state.cameraLost ? 'Sin imagen' : 'Conectada');
    setText($('sect-area-state'), state?.calibration === 'espejo' ? 'Espejo' : state?.calibration ? 'Calibrada' : 'Pendiente');
    for (const [name, value] of [['help',state?.ayuda === 'experto'],['sound',state?.sound],['debug',state?.debug]]) {
      for (const prefix of ['btn-', 'set-']) setAttr($(prefix + name), 'aria-checked', String(Boolean(value)));
    }
    setText($('btn-help-label'), state?.ayuda === 'experto' ? 'Ayuda mínima' : 'Guía completa');
    setText($('btn-sound-label'), state?.sound ? 'Sonido encendido' : 'Sonido apagado');
    renderSensor(sensor);
    setHidden($('sect-recog'), mode === 'manual');
    if (sensor?.detections !== old?.sensor?.detections || state?.hands?.length !== old?.hands?.length) {
      $('diag').replaceChildren(...[['Manos',state?.hands?.length], ['Detecciones',sensor?.detections]]
        .flatMap(([label, value]) => [el('dt', {}, label), el('dd', {}, String(value ?? '—'))]));
    }
    if (manual && old?.phase !== 'manual') viewer();
    if ($('viewer').open) {
      const part = sensor?.piezas.find(p => p.id === sensor.teaching);
      $('viewer-stage').classList.toggle('is-manual', manual);
      setHidden($('viewer-redo'), !manual);
      setText($('viewer-title'), manual ? 'Calibrar a mano' : part ? 'Enseñar ' + part.nombre : 'Imagen de la cámara');
      setText($('viewer-sub'), manual ? 'Selecciona la marca ' + (state.manualCount + 1) + ' en la imagen.' :
        part ? 'Coloca la pieza en el cuadro y retira las manos.' : state?.notice || '');
      setText($('viewer-count'), manual ? state.manualCount + ' de 4 puntos' : '');
    }
  }
  function log(text, at) {
    const time = new Date(at).toLocaleTimeString('es-MX', { hourCycle: 'h23' });
    $('events').prepend(el('li', { className: text.startsWith('ERROR') ? 'is-error' : '' }, el('time', {}, time), text));
    if ($('events').children.length > 30) $('events').lastChild.remove();
  }
  return { open, close, update, log, viewer };
}
