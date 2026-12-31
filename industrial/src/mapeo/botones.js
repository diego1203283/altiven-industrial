// Botones dibujados: se accionan manteniendo el puntero o la punta del índice encima durante
// la permanencia elegida. Sin DOM. Lo usan la mesa, la vista en vivo y el simulador.
//
// Para volver a accionar hay que retirar el dedo. Lo mismo al cambiar de paso: si ya había
// un dedo encima de donde aparece un botón, no cuenta hasta que se retire.

import { botonesDe, contiene } from './elementos.js';

export function crearBotones() {
  let clave = null;
  let estados = new Map(); // id → { desde, trabado, fuera }
  let encendidos = new Map(); // id → true | false
  let inicio = 0;

  const estado = (id) => {
    if (!estados.has(id)) estados.set(id, { desde: null, trabado: true });
    return estados.get(id);
  };

  return {
    // clave: unidad y paso en curso. Al cambiar se olvida lo que estaba encendido.
    entrar(nueva, t) {
      if (nueva === clave) return;
      clave = nueva;
      inicio = t;
      estados = new Map();
      encendidos = new Map();
    },
    // Olvida qué dedo estaba encima: ninguno cuenta hasta que se retire. Se usa al volver de
    // una pausa (calibrar, editar) para que un dedo que se quedó ahí no accione nada.
    soltar() {
      estados = new Map();
    },
    // dedos: [[x, y]] en la mesa. Devuelve los botones que se acaban de accionar.
    actualizar(paso, t, dedos) {
      const accionados = [];
      for (const b of botonesDe(paso)) {
        const e = estado(b.id);
        const encima = dedos.some(([x, y]) => contiene(b, x, y));
        if (!encima) {
          e.desde = null;
          e.trabado = false;
        } else if (!e.trabado) {
          e.desde ??= t;
          if (t - e.desde >= b.permanencia) {
            e.trabado = true;
            e.desde = null;
            accionados.push(b);
          }
        }
      }
      return accionados;
    },
    // Lo que el propio botón recuerda. Avanzar y volver los decide quien ejecuta.
    marcar(b) {
      if (b.accion === 'alternar') encendidos.set(b.id, !encendidos.get(b.id));
      else if (b.accion === 'confirmar') encendidos.set(b.id, true);
    },
    // Botones «Confirmar» que faltan por accionar en el paso.
    pendientes: (paso) => botonesDe(paso).filter((b) => b.accion === 'confirmar' && !encendidos.get(b.id)),
    encendido: (id) => encendidos.get(id),
    progreso(b, t) {
      const e = estados.get(b.id);
      return e?.desde === null || e?.desde === undefined ? 0 : Math.min(1, (t - e.desde) / Math.max(1, b.permanencia));
    },
    get inicio() {
      return inicio;
    },
  };
}

export const faltaConfirmar = (pendientes) => (pendientes.length
  ? `Antes de avanzar falta confirmar: ${pendientes.map((b) => b.etiqueta || b.texto || 'botón').join(', ')}`
  : '');
