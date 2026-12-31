// Imágenes y videos del mapeo, guardados aparte del proyecto (IndexedDB «stark-industrial-medios»).
// El proyecto solo lleva una referencia estable por contenido: «medio:<tipo>:<sha256>». Así el
// borrador, el historial, los canales y las versiones guardadas pesan poco, el mismo archivo se
// guarda una sola vez y no hay tope acumulado por proyecto (solo el espacio del navegador).
// Nunca se borra un archivo: deshacer, versiones viejas y duplicados siguen encontrándolo.
// Al exportar se incrustan (JSON portátil, el mismo formato de siempre); al importar o abrir un
// proyecto viejo con archivos incrustados se separan sin tocar la versión guardada original.

export const TIPOS_MEDIO = /^(image\/(png|jpeg|webp|gif|bmp|svg\+xml|avif)|video\/(mp4|webm))$/;
const REF = /^medio:([a-z]+\/[a-z0-9+.-]+):([0-9a-f]{64})$/;
export const esRefMedio = (v) => typeof v === 'string' && REF.test(v) && TIPOS_MEDIO.test(v.match(REF)[1]);
export const tipoDeRef = (v) => v.match(REF)?.[1] ?? '';
const esDatos = (v) => typeof v === 'string' && v.startsWith('data:');

let base = null;
function abrir() {
  base ??= new Promise((ok, mal) => {
    const r = indexedDB.open('stark-industrial-medios', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('archivos', { keyPath: 'hash' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
  });
  return base;
}
async function tx(modo, accion) {
  const db = await abrir();
  return new Promise((ok, mal) => {
    const t = db.transaction('archivos', modo);
    const r = accion(t.objectStore('archivos'));
    t.oncomplete = () => ok(r.result);
    t.onerror = t.onabort = () => mal(t.error);
  });
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const enMemoria = new Map(); // ref → Promise<Blob>

function mensajeDe(error) {
  if (error?.name === 'QuotaExceededError') return 'el navegador no tiene más espacio para archivos; libera espacio o quita otros medios';
  return `no pude guardar el archivo en este navegador (${error?.message ?? error})`;
}

// Guarda un Blob (si no estaba ya) y devuelve su referencia. Lanza un error en palabras.
export async function guardarMedio(blob, tipo = blob.type) {
  if (!TIPOS_MEDIO.test(tipo)) throw new Error('ese tipo de archivo no se puede guardar');
  const hash = hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  const ref = `medio:${tipo}:${hash}`;
  try {
    const ya = await tx('readonly', (s) => s.getKey(hash));
    if (!ya) await tx('readwrite', (s) => s.put({ hash, tipo, blob: new Blob([blob], { type: tipo }), bytes: blob.size, creado: Date.now() }));
  } catch (error) {
    throw new Error(mensajeDe(error));
  }
  enMemoria.set(ref, Promise.resolve(new Blob([blob], { type: tipo })));
  return ref;
}

// → Blob o null si este navegador no lo tiene.
export function leerMedio(ref) {
  if (!esRefMedio(ref)) return Promise.resolve(null);
  if (!enMemoria.has(ref)) {
    const p = tx('readonly', (s) => s.get(ref.match(REF)[2])).then((x) => x?.blob ?? null, () => null);
    enMemoria.set(ref, p);
    p.then((b) => b || enMemoria.delete(ref));
  }
  return enMemoria.get(ref);
}

const aDatos = (blob) => new Promise((ok, mal) => {
  const r = new FileReader();
  r.onload = () => ok(r.result);
  r.onerror = () => mal(r.error);
  r.readAsDataURL(blob);
});
function deDatos(url) {
  const coma = url.indexOf(',');
  const tipo = url.slice(5, url.indexOf(';'));
  const bin = atob(url.slice(coma + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: tipo });
}

// Copia del proyecto con los archivos incrustados (data:), para descargar. Falla si falta alguno.
export async function incrustarMedios(proyecto) {
  const p = structuredClone(proyecto);
  const r = p.secuencia?.recursos;
  if (!r) return p;
  for (const [id, v] of Object.entries(r)) {
    if (!esRefMedio(v)) continue;
    const blob = await leerMedio(v);
    if (!blob) throw new Error('falta un archivo de imagen o video en este navegador');
    r[id] = (await aDatos(new Blob([blob], { type: tipoDeRef(v) }))).replace(/^data:[^;,]*/, `data:${tipoDeRef(v)}`);
  }
  return p;
}

// Copia del proyecto (crudo o leído) con los archivos incrustados pasados al almacén.
// No modifica el original. Devuelve { proyecto, separados }.
export async function separarMedios(proyecto) {
  const r = proyecto?.secuencia?.recursos;
  if (!r || typeof r !== 'object' || !Object.values(r).some(esDatos)) return { proyecto, separados: 0 };
  const p = structuredClone(proyecto);
  let separados = 0;
  for (const [id, v] of Object.entries(p.secuencia.recursos)) {
    if (!esDatos(v)) continue;
    const tipo = v.slice(5, v.indexOf(';'));
    if (!TIPOS_MEDIO.test(tipo) || !/;base64,/.test(v)) continue; // la validación del proyecto lo explicará
    p.secuencia.recursos[id] = await guardarMedio(deDatos(v), tipo);
    separados++;
  }
  return { proyecto: p, separados };
}

// Referencias del proyecto cuyo archivo no está en este navegador.
export async function mediosFaltantes(proyecto) {
  const refs = Object.values(proyecto?.secuencia?.recursos ?? {}).filter(esRefMedio);
  const faltan = [];
  for (const ref of refs) if (!(await leerMedio(ref))) faltan.push(ref);
  return faltan;
}

export const espacioUsado = async () => (await tx('readonly', (s) => s.getAll())).reduce((n, x) => n + (x.bytes ?? 0), 0);
