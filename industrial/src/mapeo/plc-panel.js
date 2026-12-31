// Panel «PLC» de Mapeo: qué señal espera este paso, la tabla de señales y crear pasos desde el
// PLC. Altiven solo LEE el PLC (con la pasarela); aquí nada se conecta a ningún equipo.

import { el, button, field, chips, replaceKeepingFocus } from '../editor/dom.js';
import {
  plcDe, senalesDe, describir, leerDireccion, leerFuenteTia, leerCsvSenales, agregarSenales, planDePasos, leerValores, pasarelaDesde, esEsperaPlc, problemasPlc, textoDe,
} from '../dominio/plc.js';
import { crearPasosPlc, esperarEnPaso } from './pasos-plc.js';

const nuevo = { nombre: '', direccion: '', comentario: '' };
const crear = { modo: 'senales', senales: [], valor: '1', senal: '', valores: '1-5', alTerminar: '0' };

function elegirArchivo(accept, leer) {
  const input = el('input', { type: 'file', accept, hidden: true });
  input.addEventListener('change', async () => {
    const f = input.files[0];
    input.remove();
    if (f) leer(await f.text(), f.name);
  });
  document.body.append(input);
  input.click();
}

// deps: { proyecto, paso, change(fn, clave?), status(texto, error?), elegir(id) }
export function renderPanelPlc(caja, deps) {
  const p = deps.proyecto();
  const paso = deps.paso();
  const plc = plcDe(p);
  const senales = senalesDe(p);
  const nodos = [];
  const titulo = (t) => el('p', { className: 'map-name', textContent: t });
  const opcionesSenal = senales.map((s) => [s.nombre, textoDe(s) !== s.nombre ? `${s.nombre} · ${textoDe(s).slice(0, 40)}` : s.nombre]);

  // ---------- Este paso ----------
  nodos.push(titulo('Este paso'));
  if (!paso) nodos.push(el('p', { className: 'hint', textContent: 'Crea o elige un paso.' }));
  else if (paso.control && paso.control.tipo !== 'plc') nodos.push(el('p', { className: 'hint', textContent: 'Ya tiene otro control de calidad. Cámbialo en el editor convencional.' }));
  else if (!senales.length) nodos.push(el('p', { className: 'hint', textContent: 'Agrega primero las señales del PLC (abajo) para que este paso espere una.' }));
  else {
    const c = paso.control;
    const poner = (nombre, valor, solo) => deps.change((x) => esperarEnPaso(x.secuencia.pasos.find((s) => s.id === paso.id), nombre, valor, solo), 'plc-paso');
    nodos.push(field('Esperar la señal', 'plc-espera', c?.dispositivo ?? '', (v) => poner(v, c?.esperado ?? '1', c ? esEsperaPlc(c) : true), { options: [['', '(ninguna)'], ...opcionesSenal] }));
    if (c) {
      nodos.push(field('Valor esperado', 'plc-valor', c.esperado, (v, escribiendo) => !escribiendo && poner(c.dispositivo, v.trim() || '1', esEsperaPlc(c))));
      nodos.push(field('Avanzar solo cuando se cumpla', 'plc-solo', esEsperaPlc(c), (v) => poner(c.dispositivo, c.esperado, v), { type: 'checkbox' }));
      nodos.push(el('p', { className: 'hint', textContent: esEsperaPlc(c)
        ? `Termina en cuanto el PLC pone ${c.dispositivo} = ${c.esperado}. Mientras tanto no cuenta como error.`
        : `Pide ${c.dispositivo} = ${c.esperado} y luego la confirmación de la persona. Otro valor cuenta como error.` }));
    }
  }

  // ---------- Señales ----------
  nodos.push(titulo(`Señales del PLC (${senales.length})`));
  const cambiarPlc = (fn) => deps.change((x) => {
    x.estacion.plc ??= { protocolo: 's7', host: '', senales: [] };
    fn(x.estacion.plc);
  }, 'plc-ajustes');
  const protocolo = plc?.protocolo ?? 's7';
  nodos.push(chips('Protocolo', 'plc-proto', protocolo, [{ value: 's7', text: 'Siemens S7' }, { value: 'modbus', text: 'Modbus TCP' }], (v) => cambiarPlc((x) => (x.protocolo = v)), { segmented: true }));
  nodos.push(field('IP del PLC', 'plc-host', plc?.host ?? '', (v, escribiendo) => !escribiendo && cambiarPlc((x) => (x.host = v.trim()))));
  if (protocolo === 'modbus') nodos.push(field('Orden de palabras (Real, DInt)', 'plc-orden', plc?.ordenPalabras ?? 'ABCD', (v) => cambiarPlc((x) => (x.ordenPalabras = v)), { options: [['ABCD', 'ABCD (palabra alta primero)'], ['CDAB', 'CDAB (palabra baja primero)']] }));
  const lista = el('ul', { className: 'map-list plc-list' }, ...senales.map((s, i) => el('li', {},
    el('strong', { textContent: s.nombre }), el('code', { textContent: s.direccion }),
    el('small', { textContent: [describir(s.direccion), s.comentario].filter(Boolean).join(' · ') }),
    button('Quitar', () => {
      const usa = p.secuencia.pasos.some((x) => x.control?.tipo === 'plc' && x.control.dispositivo === s.nombre);
      if (usa) return deps.status(`«${s.nombre}» la espera un paso: quítala de ese paso primero.`, true);
      deps.change((x) => x.estacion.plc.senales.splice(i, 1));
    }, { className: 'btn is-ghost' }))));
  if (senales.length) nodos.push(lista);
  const vista = leerDireccion(nuevo.direccion);
  nodos.push(el('div', { className: 'pair' },
    field('Nombre', 'plc-n-nombre', nuevo.nombre, (v) => (nuevo.nombre = v)),
    field('Dirección', 'plc-n-dir', nuevo.direccion, (v, escribiendo) => { nuevo.direccion = v; if (!escribiendo) deps.render(); })));
  nodos.push(el('p', { className: 'hint', textContent: nuevo.direccion ? describir(nuevo.direccion) : 'Como en TIA: DB1.DBX0.0 · DB1.DBW10 · DB1.DBD2:F · M0.0. Modbus: C10 · R100 · R100:F' }));
  nodos.push(field('Comentario (opcional)', 'plc-n-com', nuevo.comentario, (v) => (nuevo.comentario = v)));
  nodos.push(el('div', { className: 'map-duo' },
    button('Agregar señal', () => {
      const s = { nombre: nuevo.nombre.trim(), direccion: nuevo.direccion.trim().toUpperCase(), ...(nuevo.comentario.trim() && { comentario: nuevo.comentario.trim() }) };
      const prueba = structuredClone(p);
      agregarSenales(prueba, [s], vista.protocolo ?? protocolo);
      const mal = problemasPlc(prueba).find((x) => x.includes(`«${s.nombre}»`) || !s.nombre);
      if (!s.nombre || mal) return deps.status(mal ?? 'Escribe el nombre de la señal', true);
      deps.change((x) => agregarSenales(x, [s], vista.protocolo));
      Object.assign(nuevo, { nombre: '', direccion: '', comentario: '' });
      deps.status(`Señal «${s.nombre}» agregada.`);
    }, { className: 'btn is-primary' }),
    button('Importar DB de TIA…', () => elegirArchivo('.db,.txt', (texto) => {
      const db = Number(prompt('¿Qué número tiene el DB en TIA? (DB1 → 1)', '1'));
      try {
        const { senales: n, avisos } = leerFuenteTia(texto, db);
        let r;
        deps.change((x) => (r = agregarSenales(x, n, 's7')));
        deps.status(`${r.agregadas} señales nuevas y ${r.cambiadas} actualizadas desde el DB${db}.${avisos.length ? ` ${avisos[0]}` : ''}`, avisos.length > 0);
      } catch (e) {
        deps.status(e.message, true);
      }
    }), { className: 'btn' }),
    button('Importar CSV…', () => elegirArchivo('.csv,.txt', (texto) => {
      try {
        const n = leerCsvSenales(texto);
        const prueba = structuredClone(p);
        agregarSenales(prueba, n, leerDireccion(n[0]?.direccion).protocolo ?? protocolo);
        const mal = problemasPlc(prueba).filter((x) => x.startsWith('PLC:'));
        if (mal.length) return deps.status(`No se importó nada. ${mal[0]}${mal.length > 1 ? ` (y ${mal.length - 1} más)` : ''}`, true);
        let r;
        deps.change((x) => (r = agregarSenales(x, n, leerDireccion(n[0]?.direccion).protocolo ?? protocolo)));
        deps.status(`${r.agregadas} señales nuevas y ${r.cambiadas} actualizadas.`);
      } catch (e) {
        deps.status(e.message, true);
      }
    }), { className: 'btn' })));

  // ---------- Crear pasos ----------
  if (senales.length) {
    nodos.push(titulo('Crear pasos desde el PLC'));
    nodos.push(chips('Cómo avanza', 'plc-modo', crear.modo, [
      { value: 'senales', text: 'Una señal por paso', sub: 'avanza cuando vale 1' },
      { value: 'numero', text: 'Número de paso', sub: 'el PLC lleva el paso, como en Aura Map' }], (v) => { crear.modo = v; deps.render(); }, { wide: true }));
    let plan = [];
    let error = '';
    if (crear.modo === 'senales') {
      const bits = senales.filter((s) => leerDireccion(s.direccion).formato === 'bool');
      nodos.push(el('div', { className: 'plc-checks' }, ...bits.map((s) => field(s.nombre, `plc-c-${s.nombre}`, crear.senales.includes(s.nombre), (v) => {
        crear.senales = v ? [...crear.senales, s.nombre] : crear.senales.filter((x) => x !== s.nombre);
        deps.render();
      }, { type: 'checkbox' }))));
      if (!bits.length) nodos.push(el('p', { className: 'hint', textContent: 'No hay señales de un bit (Bool).' }));
    } else {
      nodos.push(field('Señal con el número de paso', 'plc-c-senal', crear.senal, (v) => { crear.senal = v; deps.render(); }, { options: opcionesSenal.filter(([n]) => leerDireccion(senales.find((s) => s.nombre === n).direccion).formato !== 'bool') }));
      nodos.push(el('div', { className: 'pair' },
        field('Pasos (ej. 1-5)', 'plc-c-valores', crear.valores, (v, escribiendo) => { crear.valores = v; if (!escribiendo) deps.render(); }),
        field('Al terminar vale', 'plc-c-fin', crear.alTerminar, (v, escribiendo) => { crear.alTerminar = v; if (!escribiendo) deps.render(); })));
    }
    try {
      plan = planDePasos(p, crear.modo === 'senales' ? { modo: 'senales', senales: crear.senales, valor: crear.valor } : { modo: 'numero', senal: crear.senal, valores: leerValores(crear.valores), alTerminar: crear.alTerminar });
    } catch (e) {
      error = e.message;
    }
    nodos.push(plan.length
      ? el('ol', { className: 'plc-plan' }, ...plan.slice(0, 30).map((x) => el('li', {}, el('span', { textContent: x.texto }), el('small', { textContent: x.explica }))))
      : el('p', { className: 'hint', textContent: error }));
    const crearBtn = button(plan.length ? `Crear ${plan.length} ${plan.length === 1 ? 'paso' : 'pasos'}` : 'Crear pasos', () => {
      let ids;
      deps.change((x) => (ids = crearPasosPlc(x, plan, paso?.id ?? null)));
      deps.elegir(ids[0]);
      crear.senales = [];
      deps.status(`${ids.length} pasos creados después del actual. Cada uno avanza con el PLC; cambia su texto y dibujo como cualquier otro.`);
    }, { className: 'btn is-primary' });
    crearBtn.disabled = !plan.length;
    nodos.push(crearBtn);

    nodos.push(titulo('Pasarela'));
    nodos.push(el('p', { className: 'hint', textContent: 'La pasarela lee estas señales en la planta (solo lectura) y se las pasa a la mesa. Descarga su configuración, revisa la IP y habilítala.' }));
    nodos.push(button('Configuración para la pasarela', () => {
      try {
        const c = pasarelaDesde(p);
        const url = URL.createObjectURL(new Blob([JSON.stringify(c, null, 2)], { type: 'application/json' }));
        el('a', { href: url, download: `pasarela-${p.secuencia.id}.json` }).click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        deps.status(`Configuración con ${c.fuentes[0].senales.length} señales. Viene deshabilitada.`);
      } catch (e) {
        deps.status(e.message, true);
      }
    }, { className: 'btn' }));
  }
  replaceKeepingFocus(caja, ...nodos);
}
