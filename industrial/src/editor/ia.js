// Apoyo opcional de IA por el servidor local (/api/v1/ai). Solo se llama cuando la persona
// presiona el botón. Devuelve propuestas que se revisan antes de guardar; si no hay servicio
// lanza un error claro y quien llama usa el análisis local.

const TIMEOUT_MS = 45000;

async function post(path, body, send) {
  let response;
  try {
    response = await send(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(error?.name === 'TimeoutError' ? 'La IA tardó demasiado' : 'No hay conexión con el servicio de IA');
  }
  if (!response.ok) throw new Error([404, 405, 501, 503].includes(response.status) ? 'La IA no está configurada en este equipo' : `El servicio de IA respondió con un error (${response.status})`);
  try {
    return await response.json();
  } catch {
    throw new Error('La IA respondió algo que no se entiende');
  }
}

const request = (...args) => fetch(...args);

// [{ texto, tipo }]; un tipo desconocido queda sin definir y lo decide el análisis local.
export async function aiDraft(texto, idioma = 'es', send = request) {
  const data = await post('/api/v1/ai/draft', { texto, idioma }, send);
  const steps = (Array.isArray(data?.pasos) ? data.pasos : [])
    .filter((p) => typeof p?.texto === 'string' && p.texto.trim())
    .map((p) => ({ texto: p.texto.trim(), tipo: typeof p.tipo === 'string' ? p.tipo : undefined }));
  if (!steps.length) throw new Error('La IA no propuso ningún paso');
  return steps;
}

// Una traducción por texto y en el mismo orden; si no cuadra se descarta completa, porque
// correrse un lugar pondría la instrucción de un paso en otro.
export async function aiTranslate(textos, idioma, send = request) {
  const data = await post('/api/v1/ai/translate', { textos, idioma }, send);
  if (!Array.isArray(data?.textos) || data.textos.length !== textos.length || data.textos.some((t) => typeof t !== 'string')) {
    throw new Error('La IA no devolvió una traducción por paso');
  }
  return data.textos.map((t) => t.trim());
}
