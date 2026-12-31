// Lee un video local para guardarlo aparte del proyecto (src/almacen/medios.js), tal cual: sin
// volver a grabarlo ni quitarle calidad. Solo se revisa que se pueda leer y su duración.

export const MAX_SEGUNDOS = 20;
export const MAX_ARCHIVO = 200_000_000;

const esperar = (nodo, evento, ms, mensaje) => new Promise((ok, mal) => {
  const reloj = setTimeout(() => mal(new Error(mensaje)), ms);
  nodo.addEventListener(evento, () => { clearTimeout(reloj); ok(); }, { once: true });
  nodo.addEventListener('error', () => { clearTimeout(reloj); mal(new Error(mensaje)); }, { once: true });
});

// → { blob, tipo, w, h }. Lanza un error en palabras para la persona; no toca el proyecto.
export async function leerVideo(file) {
  const tipo = file.type === 'video/mp4' || /\.mp4$/i.test(file.name) ? 'video/mp4' : file.type === 'video/webm' || /\.webm$/i.test(file.name) ? 'video/webm' : '';
  if (!tipo) throw new Error('usa un video MP4 o WebM');
  if (file.size > MAX_ARCHIVO) throw new Error('pesa más de 200 MB');
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  try {
    Object.assign(video, { muted: true, playsInline: true, preload: 'auto' });
    const listo = esperar(video, 'loadeddata', 15000, 'el video está dañado o este navegador no puede leer su formato');
    video.src = url;
    await listo;
    if (!video.videoWidth) throw new Error('el archivo no trae imagen');
    if (!Number.isFinite(video.duration)) { // WebM sin duración: se conoce al ir al final
      const salto = esperar(video, 'durationchange', 5000, 'no pude saber cuánto dura');
      video.currentTime = 1e7;
      await salto;
    }
    const segundos = video.duration;
    if (!(segundos > 0) || segundos > MAX_SEGUNDOS + 0.5) throw new Error(`dura ${Math.round(segundos)} s y el máximo es ${MAX_SEGUNDOS} s; recórtalo antes de importarlo`);
    const [w, h] = [video.videoWidth, video.videoHeight];
    return { blob: file, tipo, w, h };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
