// Mensajes entre la mesa y el operador. Canal propio, para no mezclarse con la STARK original.
//
// Mesa → operador: state, frame (imagen de la cámara), event, run (cambió un registro), bye
// Operador → mesa: hello, command { name: 'load' | 'restart' | 'back' | 'force' |
//   'calibrate' | 'calibrate-manual' | 'manual-point' | 'mirror' | 'camera' | 'sound' }

export function openChannel(onMessage) {
  const channel = new BroadcastChannel('stark-industrial');
  channel.onmessage = (event) => onMessage(event.data);
  return { send: (type, data = {}) => channel.postMessage({ type, ...data }) };
}
