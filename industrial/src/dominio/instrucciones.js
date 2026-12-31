// Instrucciones de trabajo imprimibles (HTML autónomo, sin red): una hoja por variante,
// con piezas y pasos. Pensado para imprimir o guardar como PDF desde el navegador.

import { variantsOf, forVariant } from './variantes.js';
import { zonaDe } from '../mapeo/elementos.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const TYPES = { colocar: 'Colocar', girar: 'Girar', confirmar: 'Inspeccionar' };
const CHECK = { camara: 'La cámara lo verifica', persona: 'Lo confirma la persona' };

function sheet(project, variant) {
  const p = forVariant(project, variant?.id);
  const { secuencia, piezas, estacion } = p;
  const part = (id) => piezas.find((x) => x.id === id);
  const bin = (id) => estacion.contenedores.find((b) => b.id === id);
  const used = piezas.filter((x) => secuencia.pasos.some((s) => s.objetivo?.pieza === x.id));
  const rows = secuencia.pasos.map((s, i) => {
    const piece = part(s.objetivo?.pieza);
    const from = bin(s.objetivo?.contenedor);
    const detail = s.tipo === 'colocar'
      ? [piece?.nombre, from ? `desde ${from.nombre}` : '', CHECK[s.verificacion?.metodo]].filter(Boolean).join(' · ')
      : s.tipo === 'girar' ? `${Math.abs(s.objetivo?.grados ?? 0)}° ${(s.objetivo?.grados ?? 0) < 0 ? 'a la izquierda' : 'a la derecha'}` : zonaDe(s) ? `Zona de detección · ${CHECK.camara}` : 'Revisión visual';
    return `<tr><td>${i + 1}</td><td>${TYPES[s.tipo] ?? esc(s.tipo)}</td><td>${esc(s.instruccion?.texto)}</td><td>${esc(detail)}</td></tr>`;
  });
  return `<section>
<p class="brand">Altiven <span>Industrial</span> · Instrucciones de trabajo</p>
<h1>${esc(secuencia.producto)}${variant ? ` — ${esc(variant.nombre)}` : ''}</h1>
<p class="meta">Versión ${esc(secuencia.version)} (${esc(secuencia.estado)}) · ${esc(estacion.nombre)} · ${secuencia.pasos.length} pasos</p>
<h2>Piezas</h2>
<ul>${used.map((x) => `<li><i style="background:${esc(/^#[0-9a-f]{3,8}$/i.test(x.color) ? x.color : '#999')}"></i>${esc(x.nombre)}${x.numero ? ` <small>${esc(x.numero)}</small>` : ''}</li>`).join('')}</ul>
<h2>Pasos</h2>
<table><thead><tr><th>#</th><th>Acción</th><th>Instrucción</th><th>Detalle</th></tr></thead><tbody>${rows.join('')}</tbody></table>
<p class="sign">Operador: ____________________ &nbsp; Serie: ____________________ &nbsp; Fecha: ______________</p>
</section>`;
}

export function instructionsHtml(project, variant = null) {
  const all = variantsOf(project);
  const chosen = variant ? all.filter((v) => v.id === variant) : all;
  const sheets = chosen.length ? chosen.map((v) => sheet(project, v)) : [sheet(project, null)];
  return `<!doctype html><html lang="es"><meta charset="utf-8"><title>Instrucciones de trabajo · ${esc(project.secuencia.producto)}</title>
<style>body{font:14px 'Source Sans 3',system-ui,sans-serif;margin:2rem;color:#151619}section{page-break-after:always}h1{margin:0 0 .2rem;font-weight:600;letter-spacing:-.025em}.meta{color:#56616a;margin:0 0 1rem}
.brand{margin:0 0 1rem;padding-bottom:.4rem;border-bottom:2px solid #d8e45b;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase}.brand span{color:#56616a}
ul{padding:0;list-style:none;display:flex;gap:1rem;flex-wrap:wrap}li i{display:inline-block;width:.9em;height:.9em;border-radius:50%;margin-right:.4em}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #d7dbd7;padding:.4rem .6rem;text-align:left}th{background:#f5f6f4}.sign{margin-top:2rem}small{color:#666}</style>
<body>${sheets.join('')}</body></html>`;
}
