// Reportes de planta: de dónde viene cada unidad (origen y entorno), qué se comprobó de verdad
// en cada paso, métricas y CSV. Solo lee los registros: nunca los completa ni los corrige. Sin DOM.

import { CONTROL_TYPES } from './controles.js';

export const RESULTS = {
  camara: 'verificado por cámara',
  persona: 'confirmado por la persona',
  gesto: 'gesto realizado',
  forzado: 'forzado sin verificar',
};

// Las comillas evitan que se rompan las columnas; el apóstrofo, que Excel lea como
// fórmula un texto que empieza con = + - @.
const quote = (v) => {
  const text = String(v);
  if (typeof v === 'number') return `"${text}"`; // una medición negativa sigue siendo un número
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
};
const date = (ms) => (ms && !Number.isNaN(new Date(ms).getTime()) ? new Date(ms).toISOString() : '');

const toCsv = (rows) => rows.map((row) => row.map(quote).join(',')).join('\r\n');

// ---------- Origen y entorno ----------

// Cómo se armó la unidad. Lo que no se guardó no se adivina: es 'desconocido'.
export const originOf = (r) => (['camara', 'manual', 'simulado'].includes(r?.origen) ? r.origen : 'desconocido');
// La mesa guarda 'produccion' o 'prueba'. Los registros anteriores no traen entorno: son
// 'legado', ni producción ni ensayo.
export const environmentOf = (r) => (r?.entorno === 'produccion' ? 'produccion' : r?.entorno === 'prueba' || r?.entorno === 'ensayo' ? 'ensayo' : 'legado');

// Una variante tiene otros pasos: se resume aparte. Sin variante, igual que siempre.
export const groupOf = (r) => `${r.secuenciaId}@${r.version}${r.variante ? `@${r.variante}` : ''}`;

const when = (r) => r.inicio ?? r.fin ?? 0;
const tallyBy = (records, key) => records.reduce((n, r) => ({ ...n, [key(r)]: (n[key(r)] ?? 0) + 1 }), {});

// Elige UN origen, UN entorno y UNA secuencia con su versión y variante; nunca los suma.
// selection: { origin, entorno, group } o, en vez de group, { secuencia, version, variante }
// (variante null = sin variante). Lo que ya no existe cae en lo más reciente.
export function scopeRuns(records, selection = {}) {
  const sorted = [...records].sort((a, b) => when(b) - when(a));
  const counts = tallyBy(sorted, originOf);
  const origin = counts[selection.origin] ? selection.origin : sorted[0] ? originOf(sorted[0]) : null;
  const ofOrigin = sorted.filter((r) => originOf(r) === origin);
  const envCounts = tallyBy(ofOrigin, environmentOf);
  const entorno = envCounts[selection.entorno] ? selection.entorno : ofOrigin[0] ? environmentOf(ofOrigin[0]) : null;
  const scoped = ofOrigin.filter((r) => environmentOf(r) === entorno);

  const groups = new Map();
  for (const r of scoped) {
    const key = groupOf(r);
    if (!groups.has(key)) groups.set(key, { key, secuenciaId: r.secuenciaId, producto: r.producto ?? 'Producto sin nombre', version: r.version ?? '?', variante: r.variante || null, estadoSecuencia: r.estadoSecuencia ?? null, unidades: 0 });
    groups.get(key).unidades += 1;
  }
  const list = [...groups.values()];
  let candidates = list;
  const narrow = (value, test) => {
    if (value === undefined) return;
    const hits = candidates.filter(test);
    if (hits.length) candidates = hits;
  };
  narrow(selection.secuencia, (g) => String(g.secuenciaId ?? '') === String(selection.secuencia ?? ''));
  narrow(selection.version, (g) => String(g.version) === String(selection.version));
  narrow(selection.variante, (g) => g.variante === (selection.variante || null));
  const group = groups.has(selection.group) ? selection.group : (candidates[0]?.key ?? null);
  return { counts, envCounts, origin, entorno, groups: list, group, scoped };
}

// Opciones de los tres selectores: secuencias, versiones de la elegida y variantes de esa versión.
export function groupOptions(groups, key) {
  const current = groups.find((g) => g.key === key) ?? null;
  const unique = (list, value, label) => {
    const out = new Map();
    for (const g of list) {
      const id = value(g);
      if (!out.has(id)) out.set(id, { value: id, label: label(g), unidades: 0 });
      out.get(id).unidades += g.unidades;
    }
    return [...out.values()];
  };
  const sameSequence = groups.filter((g) => g.secuenciaId === current?.secuenciaId);
  const sameVersion = sameSequence.filter((g) => String(g.version) === String(current?.version));
  return {
    current,
    secuencias: unique(groups, (g) => String(g.secuenciaId ?? ''), (g) => g.producto),
    versiones: unique(sameSequence, (g) => String(g.version), (g) => `v${g.version}${g.estadoSecuencia === 'borrador' ? ' (borrador)' : ''}`),
    variantes: unique(sameVersion, (g) => g.variante ?? '', (g) => g.variante ?? 'Sin variante'),
  };
}

// ---------- Qué se comprobó de verdad ----------

export const PAR_LABELS = {
  medido: 'par medido',
  simulado: 'par simulado',
  'sin-medir': 'par sin medir',
  'sin-registrar': 'par de origen sin registrar',
};

// Una lectura sin la marca `simulado` no se da por real.
export const simulatedText = (e) => (e?.simulado === true ? 'sí' : e?.simulado === false ? 'no' : 'sin registrar');
export const unitOf = (e) => (Object.hasOwn(CONTROL_TYPES, e?.tipo ?? '') ? CONTROL_TYPES[e.tipo].unit ?? '' : '');
export const evidenceLabel = (e) => (Object.hasOwn(CONTROL_TYPES, e?.tipo ?? '') ? CONTROL_TYPES[e.tipo].label : 'Lectura');

// { real, confirmacion, par }. El gesto de girar no mide el par: solo una lectura de par lo hace.
export function stepFacts(step, record) {
  const result = step?.resultado ?? null;
  const origin = originOf(record);
  const manual = step?.confirmacion === 'manual' || (result === 'persona' && origin === 'manual');
  const measured = step?.evidencia?.tipo === 'par' ? step.evidencia : null;
  const par = measured ? { sí: 'simulado', no: 'medido', 'sin registrar': 'sin-registrar' }[simulatedText(measured)]
    : step?.par === 'medido' ? 'sin-registrar' // dice medido, pero no quedó la lectura
    : step?.par ?? (result === 'gesto' ? 'sin-medir' : null);
  const base = !result ? 'sin completar'
    : result === 'forzado' ? 'sin verificar'
    : result === 'persona' ? (manual ? 'declarado a mano por la persona' : 'declarado por la persona')
    : result === 'camara' ? 'pieza vista por la cámara'
    : result === 'gesto' ? 'solo se vio el gesto de la mano'
    : String(result);
  const real = !result || result === 'forzado' ? base
    : origin === 'simulado' ? `simulado: ${base}`
    : origin === 'desconocido' ? `${base} (origen sin registrar)` : base;
  return { real, confirmacion: result === 'persona' ? (manual ? 'manual' : 'persona en la mesa') : '', par };
}

// Todas las lecturas de un paso, en orden: las que no cumplieron, las anuladas por un retroceso
// o por otra lectura, y la vigente. { evidencia, estado, mensaje }
export function readingsOf(record, i) {
  const current = record.pasos[i]?.evidencia ?? null;
  const events = Array.isArray(record.eventos) ? record.eventos : [];
  const list = events.filter((e) => e?.tipo === 'evidencia' && e.paso === i + 1 && e.evidencia).map((e) => ({
    evidencia: e.evidencia,
    estado: !e.cumple ? 'no cumple' : current && e.evidencia.eventoId === current.eventoId ? 'vigente' : 'anulada',
    mensaje: e.mensaje ?? '',
  }));
  // El aviso de fin de unidad y algunos registros traen la lectura vigente sin los eventos.
  if (current && !list.some((x) => x.estado === 'vigente')) list.push({ evidencia: current, estado: 'vigente', mensaje: '' });
  return list;
}

// ---------- CSV por paso y por lectura ----------

// Las columnas nuevas van al final: quien ya lee las primeras no tiene que cambiar nada.
export function reportCsv(records) {
  const rows = [['unidad', 'serie', 'orden', 'operador', 'variante', 'producto', 'versión', 'inicio', 'estado', 'ayuda', 'paso', 'instrucción', 'segundos', 'resultado', 'errores', 'detalle',
    'origen', 'entorno', 'secuencia', 'resultado real', 'confirmación', 'par', 'evidencia', 'valor', 'unidad de medida', 'confianza', 'dispositivo', 'zona', 'hora de evidencia', 'evidencia simulada', 'evento', 'lecturas que no cumplieron']];
  for (const r of records) {
    r.pasos.forEach((p, i) => {
      const facts = stepFacts(p, r);
      const e = p.evidencia;
      rows.push([
        r.id, r.serie ?? '', r.orden ?? '', r.operador ?? '', r.variante ?? '', r.producto, `${r.version} (${r.estadoSecuencia})`, date(r.inicio), r.estado, r.ayuda ?? '', i + 1, p.texto,
        p.ms === null ? '' : (p.ms / 1000).toFixed(1), RESULTS[p.resultado] ?? '', p.errores.length, p.errores.map((x) => x.text).join(' | '),
        originOf(r), environmentOf(r), r.secuenciaId ?? '', facts.real, facts.confirmacion, PAR_LABELS[facts.par] ?? '',
        e ? evidenceLabel(e) : '', e?.valor ?? '', unitOf(e), e?.confianza ?? '', e?.dispositivo ?? '', e?.zona ?? '', date(e?.hora), e ? simulatedText(e) : '', e?.eventoId ?? '',
        readingsOf(r, i).filter((x) => x.estado === 'no cumple').length,
      ]);
    });
  }
  return toCsv(rows);
}

// Una fila por lectura, también las que no cumplieron o quedaron anuladas.
export function evidenceCsv(records) {
  const rows = [['unidad', 'serie', 'orden', 'origen', 'entorno', 'secuencia', 'producto', 'versión', 'variante', 'paso', 'instrucción', 'evidencia', 'valor', 'unidad de medida', 'confianza', 'dispositivo', 'zona', 'hora', 'simulada', 'estado de la lectura', 'mensaje', 'evento']];
  for (const r of records) {
    r.pasos.forEach((p, i) => {
      for (const { evidencia: e, estado, mensaje } of readingsOf(r, i)) {
        rows.push([r.id, r.serie ?? '', r.orden ?? '', originOf(r), environmentOf(r), r.secuenciaId ?? '', r.producto, r.version, r.variante ?? '', i + 1, p.texto,
          evidenceLabel(e), e.valor ?? '', unitOf(e), e.confianza ?? '', e.dispositivo ?? '', e.zona ?? '', date(e.hora), simulatedText(e), estado, mensaje, e.eventoId ?? '']);
      }
    });
  }
  return toCsv(rows);
}

// Resumen para el operador y para decidir qué mejorar: por producto y versión, cuántas
// unidades se terminaron, cuántas salieron sin errores ni pasos forzados a la primera, el
// tiempo típico y, por paso, dónde se equivoca la gente.
const median = (v) => {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Cada origen y entorno se resume aparte, aunque quien llame mande registros mezclados.
export function summarize(records) {
  const groups = new Map();
  for (const r of records) {
    const origen = originOf(r);
    const entorno = environmentOf(r);
    const key = `${origen}|${entorno}|${groupOf(r)}`;
    if (!groups.has(key)) groups.set(key, { origen, entorno, secuenciaId: r.secuenciaId, producto: r.producto, version: r.version, variante: r.variante ?? null, unidades: [] });
    groups.get(key).unidades.push(r);
  }
  return [...groups.values()].map(({ origen, entorno, secuenciaId, producto, version, variante, unidades }) => {
    const done = unidades.filter((r) => r.estado === 'terminada');
    const clean = done.filter((r) => r.pasos.every((p) => !p.errores.length && p.resultado !== 'forzado'));
    const pasos = (done[0] ?? unidades[0]).pasos.map((p, i) => {
      const all = done.map((r) => r.pasos[i]).filter(Boolean);
      const facts = unidades.filter((r) => r.pasos[i]).map((r) => stepFacts(r.pasos[i], r));
      const par = (kind) => facts.filter((f) => f.par === kind).length;
      return {
        paso: i + 1,
        texto: p.texto,
        segundos: median(all.map((x) => x.ms).filter((ms) => ms !== null).map((ms) => ms / 1000)),
        errores: unidades.reduce((n, r) => n + (r.pasos[i]?.errores.length ?? 0), 0),
        forzados: unidades.filter((r) => r.pasos[i]?.resultado === 'forzado').length,
        manuales: facts.filter((f) => f.confirmacion === 'manual').length,
        parMedido: par('medido'),
        parSimulado: par('simulado'),
        parSinMedir: par('sin-medir'),
      };
    });
    const times = done.filter((r) => r.inicio && r.fin).map((r) => (r.fin - r.inicio) / 1000);
    return {
      origen,
      entorno,
      secuenciaId,
      producto,
      version,
      variante,
      unidades: unidades.length,
      terminadas: done.length,
      abandonadas: unidades.filter((r) => r.estado === 'abandonada').length,
      sinErroresPct: done.length ? Math.round((100 * clean.length) / done.length) : null,
      segundosPorUnidad: median(times),
      pasos,
    };
  });
}

export function summaryCsv(records) {
  const rows = [['producto', 'versión', 'variante', 'unidades', 'terminadas', 'abandonadas', '% sin errores', 'segundos por unidad (mediana)', 'paso', 'instrucción', 'segundos (mediana)', 'errores', 'forzados',
    'origen', 'entorno', 'secuencia', 'confirmados a mano', 'con par medido', 'con par simulado', 'con par sin medir']];
  const fixed = (v) => (v === null ? '' : v.toFixed(1));
  for (const g of summarize(records)) {
    for (const p of g.pasos) {
      rows.push([g.producto, g.version, g.variante ?? '', g.unidades, g.terminadas, g.abandonadas, g.sinErroresPct ?? '', fixed(g.segundosPorUnidad), p.paso, p.texto, fixed(p.segundos), p.errores, p.forzados,
        g.origen, g.entorno, g.secuenciaId ?? '', p.manuales, p.parMedido, p.parSimulado, p.parSinMedir]);
    }
  }
  return toCsv(rows);
}
