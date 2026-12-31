// Diálogo para importar un DXF: capas, escala y unidad, con una vista previa de lo que va a
// entrar. Nada cambia en el proyecto hasta presionar «Importar».

import { el } from '../editor/dom.js';
import { leerDxf, formasDe, capasDe, convertirDxf, UNIDADES } from './dxf.js';
import { dibujarMapeo } from './dibujar.js';

const $ = (id) => document.getElementById(id);

// deps: { estacion(), agregar(elementos, texto) → '' o el problema, aviso(texto, malo) }
export function crearPanelDxf({ estacion, agregar, aviso }) {
  let formas = [];
  let plan = null;
  let archivo = '';

  const capas = () => [...$('dxf-layers').querySelectorAll('input:checked')].map((i) => i.value);
  function calcular() {
    const mesa = estacion();
    plan = null;
    let problema = '';
    try {
      plan = convertirDxf(formas, { estacion: mesa, capas: capas(), modo: $('dxf-mode').value, unir: $('dxf-join').checked, mmPorUnidad: Number($('dxf-unit').value) });
    } catch (error) {
      problema = error.message;
    }
    $('dxf-go').disabled = !plan?.elementos.length;
    $('dxf-go').textContent = plan ? `Importar ${plan.elementos.length} ${plan.elementos.length === 1 ? 'elemento' : 'elementos'}` : 'Importar';
    $('dxf-info').textContent = problema || plan.aviso || `Mide ${plan.mm.map((v) => Math.round(v * 10) / 10).join(' × ')} mm${plan.factor && Math.abs(plan.factor - 1) > 0.001 ? ` · se dibuja al ${Math.round(plan.factor * 1000) / 10} %` : ' · a escala real'}`;
    $('dxf-info').classList.toggle('is-bad', Boolean(problema));
    const c = $('dxf-preview'), g = c.getContext('2d');
    c.height = Math.round(c.width * mesa.alto);
    g.fillStyle = '#07080a';
    g.fillRect(0, 0, c.width, c.height);
    if (plan) dibujarMapeo(g, c.width, plan.elementos.slice(0, 3000).map((e) => ({ ...e, grosor: Math.max(e.grosor, 2.5) })), { t: 0, quieto: true });
  }

  async function abrir(file) {
    try {
      const doc = leerDxf(await file.text());
      const leido = formasDe(doc);
      if (!leido.formas.length) throw new Error(`No encontré nada que se pueda dibujar${leido.omitidas.size ? ` (contiene ${[...leido.omitidas.keys()].join(', ')})` : ''}.`);
      formas = leido.formas;
      archivo = file.name;
      const unidad = UNIDADES[doc.unidad];
      $('dxf-unit').replaceChildren(...[4, 5, 6, 1, 2].map((n) => new Option(UNIDADES[n][0] + (n === doc.unidad ? ' (la del archivo)' : ''), UNIDADES[n][1], false, unidad ? n === doc.unidad : n === 4)));
      if (unidad && ![4, 5, 6, 1, 2].includes(doc.unidad)) $('dxf-unit').prepend(new Option(`${unidad[0]} (la del archivo)`, unidad[1], true, true));
      $('dxf-layers').replaceChildren(...capasDe(formas).map((c) => {
        const input = el('input', { type: 'checkbox', checked: true, value: c.nombre });
        return el('label', { className: 'check' }, el('span', {}, el('i', { className: 'map-dot', style: `background:${c.color}` }), c.nombre), el('small', { textContent: c.total }), input);
      }));
      const omitidas = [...leido.omitidas].map(([t, n]) => `${n} ${t}`).join(', ');
      $('dxf-skipped').textContent = omitidas ? `No se importan: ${omitidas}.` : '';
      $('dxf-title').textContent = `Importar «${archivo}»`;
      $('dxf-mode').value = 'mm';
      $('dxf').showModal();
      calcular();
    } catch (error) {
      aviso(`No pude importar «${file.name}»: ${error.message} Tu trabajo sigue igual.`, true);
    }
  }

  $('dxf').addEventListener('change', calcular);
  $('dxf-cancel').addEventListener('click', () => $('dxf').close());
  $('dxf-go').addEventListener('click', () => {
    if (!plan) return;
    const problema = agregar(plan.elementos, `${plan.elementos.length} elementos de «${archivo}» en este paso. Ctrl + Z los quita.`);
    if (problema) {
      $('dxf-info').textContent = problema;
      $('dxf-info').classList.add('is-bad');
    } else $('dxf').close();
  });
  return { abrir };
}
