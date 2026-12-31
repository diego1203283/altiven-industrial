// Bitácora de cambios con cadena de hashes: cada entrada guarda el hash de la anterior, así
// que borrar o cambiar una entrada vieja se nota al verificar. Sin DOM: usa crypto.subtle,
// que también existe en Node y en localhost.
//
// entrada: { n, hora, accion, detalle, previo, hash }

const GENESIS = '0'.repeat(64);

async function sha256(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const payload = (e) => JSON.stringify([e.n, e.hora, e.accion, e.detalle, e.previo]);

// La siguiente entrada de la cadena; last es la última guardada (o undefined).
export async function nextEntry(last, accion, detalle, hora = Date.now()) {
  const entry = { n: (last?.n ?? 0) + 1, hora, accion, detalle, previo: last?.hash ?? GENESIS };
  return { ...entry, hash: await sha256(payload(entry)) };
}

// { ok: true } o { ok: false, n, motivo } con la primera entrada que no cuadra.
export async function verifyChain(entries) {
  const sorted = [...entries].sort((a, b) => a.n - b.n);
  let previo = GENESIS;
  let n = 0;
  for (const e of sorted) {
    if (e.n !== ++n) return { ok: false, n: e.n, motivo: `Falta la entrada ${n}` };
    if (e.previo !== previo) return { ok: false, n: e.n, motivo: 'No enlaza con la entrada anterior' };
    if (e.hash !== (await sha256(payload(e)))) return { ok: false, n: e.n, motivo: 'El contenido fue modificado' };
    previo = e.hash;
  }
  return { ok: true, entradas: sorted.length };
}

export function auditCsv(entries) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['n', 'hora', 'acción', 'detalle', 'hash'], ...entries.map((e) => [e.n, new Date(e.hora).toISOString(), e.accion, e.detalle, e.hash])];
  return rows.map((r) => r.map((v) => q(/^[=+\-@]/.test(String(v)) ? `'${v}` : v)).join(',')).join('\r\n');
}
