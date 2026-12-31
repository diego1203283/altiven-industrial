// Etiqueta de embalaje de una unidad terminada. Todo se genera aquí, sin internet: el código
// de barras es Code 128 (juego B) en SVG y se imprime desde un iframe, sin ventana emergente.

import { RESULTS } from '../dominio/reporte.js';
import { el, $, setText } from './dom.js';
import { openDialog } from './dialogos.js';

// Anchos de barra y espacio de cada símbolo; 104 es Inicio B y 106 la parada.
export const PATTERNS = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 ' +
  '123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 ' +
  '131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 ' +
  '311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 ' +
  '142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 ' +
  '111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ');
const START_B = 104;
const STOP = 106;
const MAX_CODE = 36; // más largo, las barras quedan tan finas que un lector no las distingue

export const encodable = (text) => /^[\x20-\x7e]+$/.test(text) && text.length <= MAX_CODE;

export function code128(text) {
  if (!encodable(text)) throw new Error('El texto no cabe en el código de barras');
  const values = [...text].map((c) => c.charCodeAt(0) - 32);
  const check = values.reduce((sum, v, i) => sum + v * (i + 1), START_B) % 103;
  return [START_B, ...values, check, STOP];
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function barcodeSvg(text) {
  let x = 10; // zona de silencio
  let d = '';
  for (const symbol of code128(text)) {
    [...PATTERNS[symbol]].forEach((w, i) => {
      if (i % 2 === 0) d += `M${x} 0h${w}v60h-${w}z`;
      x += Number(w);
    });
  }
  return `<svg class="bars" viewBox="0 0 ${x + 10} 60" preserveAspectRatio="none" role="img" aria-label="Código de barras: ${esc(text)}"><path d="${d}"/></svg>`;
}

// La serie identifica la unidad; si falta o no cabe en el código, se usa el identificador interno.
export function labelCode(record) {
  const serie = String(record.serie ?? '').trim();
  return encodable(serie) ? { kind: 'Serie', text: serie } : { kind: 'Unidad', text: String(record.id) };
}

export const isProduction = (record) => record.entorno === 'produccion' && (record.origen === 'camara' || record.origen === 'manual');

function quality(record) {
  const counts = {};
  for (const p of record.pasos) counts[p.resultado] = (counts[p.resultado] ?? 0) + 1;
  return Object.entries(counts).map(([k, n]) => `${n} ${RESULTS[k] ?? 'sin completar'}`).join(' · ');
}

export function labelHtml(record, { copies = 1 } = {}) {
  if (record.estado !== 'terminada') throw new Error('Solo una unidad terminada lleva etiqueta');
  const code = labelCode(record);
  const total = Math.min(50, Math.max(1, Math.trunc(Number(copies)) || 1));
  const origin = { camara: 'Con cámara', manual: 'Sin cámara, confirmó la persona', simulado: 'Simulación' }[record.origen] ?? 'Origen desconocido';
  const date = record.fin ? new Date(record.fin).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : 'Sin fecha';
  const rows = [['Serie', record.serie || 'Sin serie'], ['Orden', record.orden || 'Sin orden'], ['Variante', record.varianteNombre || record.variante], ['Terminada', date], ['Operador', record.operador]].filter(([, v]) => v);
  const one = `<section>
${isProduction(record) ? '' : '<p class="trial">ENSAYO · NO ES PRODUCCIÓN</p>'}
<h1>${esc(record.producto)}</h1><p class="version">Versión ${esc(record.version)}</p>
<dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
${barcodeSvg(code.text)}<p class="code">${code.kind}: ${esc(code.text)}</p>
<p class="foot">Unidad ${esc(record.id)}<br>${esc(origin)} · ${esc(quality(record))}</p></section>`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Etiqueta ${esc(record.serie || record.id)}</title><style>
@page{size:100mm 75mm;margin:0}*{box-sizing:border-box;margin:0}body{font:8.5pt/1.25 system-ui,sans-serif;color:#000;background:#fff}
section{width:100mm;height:75mm;padding:4mm 5mm;display:flex;flex-direction:column;overflow:hidden;break-after:page}section:last-child{break-after:auto}
.trial{border:.5mm solid #000;text-align:center;font-weight:700;padding:.6mm;margin-bottom:1.5mm}
h1{font-size:14pt;line-height:1.1;max-height:2.2em;overflow:hidden;overflow-wrap:anywhere;flex:none}.version{margin-bottom:1.5mm}
dl{display:grid;grid-template-columns:1fr 1fr;gap:.8mm 4mm}dl div{min-width:0}dt{font-size:6.5pt}dd{font-weight:650;max-height:2.5em;overflow:hidden;overflow-wrap:anywhere}
.bars{display:block;width:100%;flex:1 1 12mm;min-height:9mm;margin-top:1.5mm}.code{text-align:center;font:8pt ui-monospace,monospace}
.foot{font-size:6.5pt;margin-top:1mm}</style></head><body>${one.repeat(total)}</body></html>`;
}

// Diálogo con la etiqueta a la vista antes de imprimir.
export function createLabels() {
  const frame = el('iframe', { className: 'label-frame', id: 'label-frame', title: 'Vista de la etiqueta' });
  const copies = el('input', { id: 'label-copies', type: 'number', min: '1', max: '50', step: '1', value: '1', inputMode: 'numeric' });
  const note = el('p', { className: 'modal-sub', id: 'label-note' });
  const close = el('button', { type: 'button', className: 'btn btn-secondary' }, 'Cerrar');
  const print = el('button', { type: 'button', className: 'btn btn-primary', id: 'label-print' }, 'Imprimir');
  const title = el('h2', { className: 'modal-title', id: 'label-title' }, 'Etiqueta de embalaje');
  const dialog = el('dialog', { className: 'modal modal-label', id: 'label-dialog' }, title, note, frame,
    el('div', { className: 'modal-actions modal-actions-split' },
      el('label', { className: 'label-copies' }, 'Copias', copies), el('div', { className: 'btn-row' }, close, print)));
  dialog.setAttribute('aria-labelledby', 'label-title');
  close.setAttribute('data-close', '');
  document.body.append(dialog);
  let record = null;
  // Se imprime cuando el iframe terminó de cargar las copias pedidas.
  print.onclick = () => {
    frame.onload = () => { frame.onload = null; frame.contentWindow.focus(); frame.contentWindow.print(); };
    frame.srcdoc = labelHtml(record, { copies: copies.value });
  };
  return (next) => {
    record = next;
    copies.value = '1';
    frame.onload = null;
    frame.srcdoc = labelHtml(record);
    setText($('label-note'), record.serie ? 'Etiqueta de 100 × 75 mm con la serie en código de barras.' : 'Esta unidad no tiene serie. El código de barras lleva su identificador interno.');
    openDialog(dialog);
  };
}
