// Diálogo PROYECTAR: elige versión, entorno, modo, variante, idioma y estación, revisa que se
// pueda y abre la mesa o le carga la secuencia a la que ya está abierta.
//
// Reglas de la ventana: se abre en blanco en el mismo clic (si no, el navegador la bloquea) y
// recibe su dirección cuando el proyecto ya se guardó. Una mesa abierta nunca se navega ni se
// cierra desde aquí: se le manda «load», con la confirmación de tableTarget si tiene unidad.

import { validateProject, versionKey } from '../dominio/modelo.js';
import { productionProblem } from '../dominio/controles.js';
import { variantsOf, forVariant } from '../dominio/variantes.js';
import { el } from './dom.js';
import { LANGUAGES, pendingTranslations } from './traducciones.js';
import {
  MODES, ENVIRONMENTS, projectionProblem, tableMismatch, tableUrl, loadOrder, preparation, stationsOf, applyStation,
} from './proyectar-reglas.js';

export const WINDOW_NAME = 'stark-industrial-mesa';
const BLOCKED = 'El navegador bloqueó la ventana de la mesa. Permite las ventanas emergentes de este sitio (icono junto a la dirección) y vuelve a presionar Proyectar.';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// deps: { project(), table() → estado de la mesa conectada o null, ping(), tableTarget(...),
//         save(p), list(), send(orden), change(cambio), translate() }
export function createProjector(deps) {
  let saved = []; // proyectos guardados, para versiones y estaciones
  let stations = [];
  let busy = false;
  let pinger = null;
  let lastResult = null; // última respuesta de la mesa a un load
  let touchedMode = false;

  const select = (id, options, value) => {
    const node = $(id);
    const key = JSON.stringify(options);
    if (node.dataset.options !== key) {
      node.replaceChildren(...options.map(([v, text]) => new Option(text, v)));
      node.dataset.options = key;
    }
    node.value = options.some(([v]) => v === value) ? value : options[0][0];
  };

  const current = () => deps.project();
  const published = () => saved
    .filter((p) => p.secuencia.id === current().secuencia.id && p.secuencia.estado === 'publicada' && versionKey(p) !== versionKey(current()))
    .sort((a, b) => b.secuencia.version - a.secuencia.version);
  const chosenVersion = () => published().find((p) => versionKey(p) === $('project-version').value) ?? current();

  // Lo elegido, con la estación ya aplicada sobre una copia.
  function plan() {
    const source = chosenVersion();
    const station = stations[Number($('project-station').value)] ?? source.estacion;
    const moved = source === current() && $('project-station').value !== '0';
    let project = source;
    let stationError = '';
    if (moved) {
      project = structuredClone(source);
      if (project.secuencia.estado === 'publicada') project.secuencia.estado = 'borrador'; // al cambiarla nace otra versión
      try {
        applyStation(project, station);
      } catch (error) {
        stationError = error.message;
      }
    }
    return {
      project, station, moved, stationError,
      entorno: $('project-env').value,
      modo: $('project-mode').value,
      variante: variantsOf(source).length ? $('project-variant').value : null,
      idioma: $('project-lang').value,
    };
  }
  const problemOf = (p) => p.stationError
    || (p.moved && p.entorno === 'produccion' ? 'Cambiar de estación crea un borrador. Ensáyalo y publícalo antes de usarlo en producción.' : '')
    || projectionProblem(p, { validate: validateProject, productionProblem });

  function say(text, kind = '') {
    const node = $('project-msg');
    node.textContent = text;
    node.hidden = !text;
    node.className = `notice${kind ? ` is-${kind}` : ''}`;
  }

  function render() {
    const p = current();
    const s = p.secuencia;
    const state = { publicada: 'publicada', revision: 'en revisión' }[s.estado] ?? 'borrador';
    select('project-version', [['actual', `v${s.version} · ${state} (la que editas)`], ...published().map((x) => [versionKey(x), `v${x.secuencia.version} · publicada`])], $('project-version').value);
    const source = chosenVersion();
    const variants = variantsOf(source);
    $('project-variant-field').hidden = !variants.length;
    select('project-variant', variants.length ? variants.map((v) => [v.id, v.nombre]) : [['', 'Única']], $('project-variant').value);
    const before = stations[Number($('project-station').value)];
    stations = stationsOf(source, source === p ? saved : []);
    const at = Math.max(0, stations.findIndex((x) => JSON.stringify(x) === JSON.stringify(before)));
    select('project-station', stations.map((x, i) => [String(i), `${x.nombre} · ${x.anchoCm} cm${i ? '' : ' (la de la secuencia)'}`]), String(at));

    const chosen = plan();
    const mesa = deps.table();
    $('project-env-hint').textContent = ENVIRONMENTS[chosen.entorno].detail;
    $('project-mode-hint').textContent = MODES[chosen.modo].detail;
    $('project-mode').querySelector('option[value="simulado"]').disabled = chosen.entorno === 'produccion';
    const steps = forVariant(source, chosen.variante).secuencia.pasos;
    const pending = pendingTranslations(steps, chosen.idioma).length;
    $('project-lang-hint').hidden = !pending;
    $('project-lang-text').textContent = `${pending} ${pending === 1 ? 'instrucción no tiene' : 'instrucciones no tienen'} traducción al día: ${pending === 1 ? 'revísala' : 'revísalas'} o se leerá el texto guardado.`;
    $('project-translate').hidden = source !== p;

    const problem = problemOf(chosen);
    const mismatch = problem ? '' : tableMismatch(mesa, chosen.modo);
    $('project-problem').textContent = problem || mismatch;
    $('project-problem').hidden = !(problem || mismatch);
    $('project-start').disabled = busy;
    $('project-start').textContent = busy ? 'Preparando…' : chosen.entorno === 'produccion' ? 'Proyectar en producción' : 'Proyectar ensayo';
    $('project-table').textContent = mesa
      ? `Mesa abierta: ${MODES[mesa.mode]?.label ?? mesa.mode}, ${mesa.entorno === 'produccion' ? 'producción' : 'ensayo'} · ${mesa.producto} v${mesa.version}. Se le cargará esta secuencia${mesa.activeUnit ? ', con tu confirmación porque tiene trabajo en curso' : ''}.`
      : 'No hay mesa abierta: se abrirá una ventana para el proyector.';
    $('project-table').classList.toggle('is-ready', Boolean(mesa));
    const guide = preparation(chosen, mesa);
    const key = JSON.stringify(guide);
    if ($('project-guide').dataset.key !== key) {
      $('project-guide').dataset.key = key;
      $('project-guide').replaceChildren(...guide.map(({ text, done }) => {
        const li = el('li', { className: done === true ? 'is-done' : '' }, el('span', { textContent: text }));
        if (done !== null) li.append(el('small', { textContent: done ? 'Listo' : 'Pendiente' }));
        return li;
      }));
    }
  }

  async function until(test, ms) {
    for (const end = performance.now() + ms; performance.now() < end; await sleep(80)) {
      const value = test();
      if (value) return value;
    }
    return null;
  }

  // Carga en la mesa abierta. Solo da por hecho lo que la mesa confirma.
  async function reuse(chosen, popup) {
    const mismatch = tableMismatch(deps.table(), chosen.modo);
    if (mismatch) throw new Error(mismatch);
    const target = await deps.tableTarget('Reemplazar y proyectar');
    if (target === false) return say('No se cambió nada: la mesa sigue con su unidad.');
    if (!target) throw new Error('La mesa se desconectó. Vuelve a presionar Proyectar.');
    const project = settle(chosen);
    await deps.save(project);
    if (deps.table()?.instance !== target.to) throw new Error('La mesa cambió mientras se guardaba. La secuencia quedó guardada; vuelve a presionar Proyectar.');
    lastResult = null;
    deps.send(loadOrder({ ...chosen, project }, target));
    const result = await until(() => lastResult, 6000);
    if (!result) throw new Error('La mesa no confirmó la carga. Revisa su ventana y vuelve a intentar.');
    if (!result.ok) throw new Error(`La mesa no aceptó la secuencia: ${result.mensaje}`);
    popup?.focus();
    say(deps.table()?.phase === 'run' ? 'La mesa ya está proyectando esta secuencia.' : 'Secuencia cargada. Presiona «Empezar» en la ventana de la mesa.', 'ok');
  }

  // Al confirmar se aplica la estación al borrador (se puede deshacer) y se usa el resultado.
  function settle(chosen) {
    if (!chosen.moved) return chosen.project;
    deps.change((p) => applyStation(p, chosen.station));
    $('project-station').value = '0';
    return current();
  }

  async function start() {
    if (busy) return;
    const chosen = plan();
    const problem = problemOf(chosen);
    if (problem) {
      render();
      return say(problem, 'bad');
    }
    // Todo hasta abrir la ventana va sin esperas: después de una espera se pierde el gesto.
    let popup = null;
    let blank = false;
    if (!deps.table()) {
      popup = window.open('', WINDOW_NAME, 'popup=yes,width=1280,height=800');
      if (!popup) return say(BLOCKED, 'bad');
      try {
        blank = popup.location.href === 'about:blank';
      } catch {
        return say('Ya hay otra página en la ventana de la mesa. Ciérrala y vuelve a presionar Proyectar.', 'bad');
      }
      if (blank) {
        popup.document.title = 'Preparando la mesa…';
        popup.document.body.textContent = 'Preparando la mesa…';
        popup.document.body.style.cssText = 'margin:0;display:grid;place-items:center;height:100vh;background:#000;color:#fff;font:20px system-ui,sans-serif';
      }
    }
    busy = true;
    say('');
    render();
    try {
      if (popup && !blank) {
        // La ventana existe pero no ha contestado: puede estar cargando o en segundo plano.
        deps.ping();
        if (!(await until(deps.table, 3000))) throw new Error('La ventana de la mesa está abierta pero no responde. Ciérrala y vuelve a presionar Proyectar.');
      }
      if (!blank) return await reuse(chosen, popup);
      const project = settle(chosen);
      await deps.save(project);
      if (popup.closed) throw new Error('Se cerró la ventana de la mesa antes de terminar. La secuencia quedó guardada; vuelve a presionar Proyectar.');
      if (deps.table()) { // se abrió otra mesa mientras se guardaba: no se deja una segunda
        popup.close();
        blank = false;
        return await reuse({ ...chosen, project, moved: false }, null);
      }
      popup.location.replace(tableUrl({ ...chosen, project }, location.href));
      blank = false;
      popup.focus();
      const mesa = await until(deps.table, 10000);
      if (!mesa) throw new Error('La ventana se abrió, pero la mesa todavía no responde. Revisa si muestra algún aviso.');
      if (mesa.problema) throw new Error(`La mesa no puede empezar: ${mesa.problema}`);
      say('Mesa abierta. Llévala al proyector, presiona «Empezar» y sigue la preparación.', 'ok');
    } catch (error) {
      if (blank) popup?.close(); // solo la ventana en blanco que se abrió aquí
      say(error.message, 'bad');
    } finally {
      busy = false;
      render();
    }
  }

  async function open() {
    const mesa = deps.table();
    say('');
    $('project-version').value = 'actual';
    $('project-station').value = '0';
    if (!touchedMode && mesa && MODES[mesa.mode]) $('project-mode').value = mesa.mode;
    render();
    $('project').showModal();
    // Una mesa en segundo plano avisa poco: se le pregunta mientras el diálogo está abierto.
    deps.ping();
    clearInterval(pinger);
    pinger = setInterval(() => {
      deps.ping();
      if (!busy) render();
    }, 700);
    try {
      saved = await deps.list();
    } catch (error) {
      console.error(error);
      saved = [];
      say('No pude leer las versiones guardadas: solo aparece la que editas.', 'bad');
    }
    if ($('project').open) render();
  }

  $('project-mode').replaceChildren(...Object.entries(MODES).map(([v, m]) => new Option(m.label, v)));
  $('project-env').replaceChildren(...Object.entries(ENVIRONMENTS).map(([v, m]) => new Option(m.label, v)));
  $('project-lang').replaceChildren(...Object.entries(LANGUAGES).map(([v, text]) => new Option(text, v)));
  for (const id of ['version', 'env', 'mode', 'variant', 'lang', 'station']) {
    $(`project-${id}`).addEventListener('change', () => {
      if (id === 'mode') touchedMode = true;
      if (id === 'env' && $('project-env').value === 'produccion' && $('project-mode').value === 'simulado') $('project-mode').value = 'manual';
      say('');
      render();
    });
  }
  $('project-open').addEventListener('click', open);
  $('project-start').addEventListener('click', start);
  $('project-cancel').addEventListener('click', () => $('project').close());
  $('project-translate').addEventListener('click', () => deps.translate($('project-lang').value));
  $('project').addEventListener('close', () => clearInterval(pinger));

  return {
    refresh: () => $('project').open && !busy && render(),
    result: (msg) => {
      lastResult = msg;
      return busy; // true: el diálogo ya muestra la respuesta
    },
  };
}
