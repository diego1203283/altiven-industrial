// Reglas para proyectar desde el editor: con qué se puede, por qué no, la dirección de la
// mesa y la guía de preparación. Sin DOM.

import { variantsOf, forVariant } from '../dominio/variantes.js';
import { versionKey } from '../dominio/modelo.js';
import { escalarMapeo, zonaDe } from '../mapeo/elementos.js';
import { sincronizarZona } from '../dominio/zona.js';

export const MODES = {
  manual: { label: 'Manual, sin cámara', detail: 'El proyector guía cada paso y la persona confirma que lo hizo. Nada se verifica solo.' },
  camara: { label: 'Con cámara', detail: 'La cámara sigue las manos y revisa los pasos que lo piden.' },
  simulado: { label: 'Simulado', detail: 'El mouse hace de mano. Sirve para ensayar sin proyector; no mueve nada real.' },
};
export const ENVIRONMENTS = {
  prueba: { label: 'Ensayo', detail: 'Acepta borradores. Las unidades quedan marcadas como prueba.' },
  produccion: { label: 'Producción', detail: 'Solo versiones publicadas (y aprobadas, si la secuencia lo exige). No admite simulación.' },
};

const stepList = (numbers) => (numbers.length === 1 ? `El paso ${numbers[0]}` : `Los pasos ${numbers.slice(0, -1).join(', ')} y ${numbers.at(-1)}`);

export function cameraSteps(project, variante = null) {
  const steps = forVariant(project, variante).secuencia.pasos;
  return steps.flatMap((s, i) => (s.verificacion?.metodo === 'camara' ? [i + 1] : []));
}

// '' si se puede proyectar, o la explicación para la persona. validate y productionProblem
// vienen del dominio.
export function projectionProblem({ project, modo, entorno, variante = null }, { validate, productionProblem }) {
  if (!Object.hasOwn(MODES, modo)) return 'Elige cómo se va a proyectar.';
  if (!Object.hasOwn(ENVIRONMENTS, entorno)) return 'Elige si es ensayo o producción.';
  const [problem] = validate(project);
  if (problem) return `Corrige la secuencia antes de proyectar: ${problem}`;
  const variants = variantsOf(project);
  if (variants.length && !variants.some((v) => v.id === variante)) return 'Elige la variante que se va a armar.';
  if (entorno === 'produccion') {
    if (modo === 'simulado') return 'Producción no admite simulación. Elige Manual o Con cámara, o cambia a Ensayo.';
    const reason = productionProblem(project);
    if (reason) return reason;
  }
  if (modo === 'manual') {
    const camera = cameraSteps(project, variante);
    if (camera.length) return `${stepList(camera)} ${camera.length === 1 ? 'pide' : 'piden'} verificación por cámara y en manual no se podrían completar. Proyecta con cámara o cambia «¿Cómo se confirma?» a LISTO.`;
  }
  return '';
}

// Por qué la mesa abierta no sirve para este modo ('' si sirve). El modo se decide al abrir
// la ventana, así que no se puede cambiar con una orden.
export function tableMismatch(mesa, modo) {
  if (!mesa || mesa.mode === modo) return '';
  const now = MODES[mesa.mode]?.label ?? mesa.mode;
  return `La mesa abierta está en modo «${now}» y elegiste «${MODES[modo].label}». Cierra esa ventana cuando termine su unidad y vuelve a proyectar, o elige «${now}».`;
}

export function tableUrl({ project, modo, entorno, variante, idioma }, base) {
  const params = [];
  if (modo !== 'camara') params.push(modo);
  if (entorno === 'produccion') params.push('produccion');
  params.push(`proyecto=${encodeURIComponent(versionKey(project))}`);
  if (variante) params.push(`variante=${encodeURIComponent(variante)}`);
  if (idioma && idioma !== 'es') params.push(`idioma=${encodeURIComponent(idioma)}`);
  return new URL(`mesa.html?${params.join('&')}`, base).href;
}

export const loadOrder = ({ project, entorno, variante, idioma }, target) => ({
  name: 'load', key: versionKey(project), entorno, idioma: idioma || 'es', ...(variante && { variante }), ...target,
});

// Guía de preparación. done: true (la mesa lo confirmó), false (falta) o null (lo revisa la
// persona: el editor no tiene forma de saberlo).
export function preparation({ project, modo, variante = null }, mesa = null) {
  const live = mesa?.mode === modo ? mesa : null;
  const run = live ? live.phase === 'run' : false;
  const steps = forVariant(project, variante).secuencia.pasos;
  const controls = steps.filter((s) => s.control).length;
  const { anchoCm, alto } = project.estacion;
  const list = [];
  const add = (text, done = null) => list.push({ text, done });
  if (modo === 'simulado') {
    add('Presiona «Empezar» en la ventana de la mesa.', run);
    add('Mueve el mouse como si fuera tu mano: presionar es pellizcar y la rueda gira.');
  } else {
    add('Conecta el proyector como pantalla extendida, no duplicada, y apúntalo a la mesa.');
    add('Arrastra la ventana de la mesa al proyector y presiona «Empezar» en pantalla completa.', run);
    add(`Mide la proyección: el área de trabajo debe medir ${anchoCm} × ${Math.round(anchoCm * alto)} cm.${modo === 'manual' ? ' En la mesa, C muestra el encuadre para ajustarlo y L una regla.' : ' Si no, mueve o ajusta el proyector.'}`);
    if (modo === 'manual') add('Coloca una pieza real sobre su silueta y comprueba que coincide. Sin cámara, nada corrige la posición.');
    else {
      add('Calibra la cámara (C en la mesa).', Boolean(run && live.calibration));
      if (cameraSteps(project, variante).length) {
        const used = new Set(steps.filter((s) => s.verificacion?.metodo === 'camara').map((s) => s.objetivo.pieza).filter(Boolean));
        if (steps.some(zonaDe)) add('En un paso con zona, despeja solo su contorno y pulsa B. Deja las demás piezas en su sitio.', Boolean(run && live.sensor?.zona && live.sensor.background));
        if (used.size || !steps.some(zonaDe)) add('Captura la mesa vacía para enseñar piezas (Mayús + B).', Boolean(run && (live.sensor?.mesaCompleta ?? live.sensor?.background)));
        if (used.size) add('Enseña las piezas que revisa la cámara, desde Operador.', Boolean(run && [...used].every((id) => live.sensor?.taught?.includes(id))));
      }
    }
  }
  if (modo === 'manual') add('Al terminar cada paso, confírmalo con Espacio en la mesa o desde Operador. Queda registrado como declarado por la persona, no como verificado.');
  if (controls) add(`${controls === 1 ? 'Un paso espera' : `${controls} pasos esperan`} la lectura de un dispositivo: compruébalo antes de empezar.`);
  return list;
}

// ---------- Estaciones ----------

const geometry = ({ nombre, anchoCm, alto, boton, contenedores }) =>
  JSON.stringify([nombre, anchoCm, alto, boton, (contenedores ?? []).map((b) => [b.id, b.nombre, b.x, b.y, b.w, b.h])]);

// Estaciones distintas entre los proyectos guardados; la primera es la del proyecto actual.
export function stationsOf(project, saved = []) {
  const seen = new Map([[geometry(project.estacion), project.estacion]]);
  for (const p of saved) if (p?.estacion?.contenedores && !seen.has(geometry(p.estacion))) seen.set(geometry(p.estacion), p.estacion);
  return [...seen.values()];
}

const round = (v) => Math.round(v * 1000) / 1000;

// Pasa la secuencia a otra estación. Las posiciones conservan sus centímetros respecto al
// centro de la mesa, porque guardadas son fracciones del ancho. Modifica el proyecto, o
// avisa con un error sin tocarlo si algo no cabe o falta un contenedor.
export function applyStation(project, station) {
  const from = project.estacion;
  const bins = new Map();
  for (const bin of from.contenedores) {
    const same = station.contenedores.find((b) => b.nombre === bin.nombre) ?? station.contenedores.find((b) => b.id === bin.id);
    if (same) bins.set(bin.id, same.id);
  }
  const scale = from.anchoCm / station.anchoCm;
  const moved = project.secuencia.pasos.map((step, i) => {
    const o = step.objetivo;
    if (o.contenedor && !bins.has(o.contenedor)) {
      const name = from.contenedores.find((b) => b.id === o.contenedor)?.nombre ?? o.contenedor;
      throw new Error(`«${station.nombre}» no tiene el contenedor «${name}» que usa el paso ${i + 1}.`);
    }
    const x = round(0.5 + (o.x - 0.5) * scale);
    const y = round(station.alto / 2 + (o.y - from.alto / 2) * scale);
    if (x < 0 || x > 1 || y < 0 || y > station.alto) throw new Error(`El paso ${i + 1} no cabe en «${station.nombre}».`);
    return { ...o, x, y, ...(o.contenedor && { contenedor: bins.get(o.contenedor) }) };
  });
  project.secuencia.pasos.forEach((step, i) => (step.objetivo = moved[i]));
  escalarMapeo(project.secuencia, scale, from.alto, station.alto);
  for (const { verificacion: v } of project.secuencia.pasos) {
    if (v?.antes) v.antes = { x: round(0.5 + (v.antes.x - 0.5) * scale), y: round(station.alto / 2 + (v.antes.y - from.alto / 2) * scale) };
  }
  project.secuencia.pasos.forEach(sincronizarZona);
  project.estacion = structuredClone(station);
}
