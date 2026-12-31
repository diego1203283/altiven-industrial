// Piezas compartidas por los tipos de paso.
//
// Cada tipo de paso es un módulo con:
//   label                       nombre para la persona
//   validate(step, ctx)         lista de problemas de definición
//   create(step, ctx)           devuelve run({ t, hands, detections, sensor }) que responde
//                               { done?, error?, hint?, progress?, taken? }
// hands: [{ id, seen, pinching, point [x,y], angle, points }]

// true cuando la condición lleva cumpliéndose al menos `ms`.
export function createTimers() {
  const since = new Map();
  return {
    held(key, condition, t, ms) {
      if (!condition) {
        since.delete(key);
        return false;
      }
      if (!since.has(key)) since.set(key, t);
      return t - since.get(key) >= ms;
    },
    elapsed: (key, t) => (since.has(key) ? t - since.get(key) : 0),
  };
}

// Botón proyectado: pellizco sostenido. Si al aparecer ya hay un pellizco encima, hay que
// soltar y volver a pellizcar, para que un solo gesto no confirme dos pasos seguidos.
export function createButton(at, radius, holdMs) {
  const timers = createTimers();
  let armed = false;
  return (t, hands) => {
    const pressing = hands.some((h) => h.seen && h.pinching && Math.hypot(h.point[0] - at.x, h.point[1] - at.y) < radius);
    if (!pressing) armed = true;
    const pressed = timers.held('press', armed && pressing, t, holdMs);
    return { pressed, progress: armed && pressing ? Math.min(1, timers.elapsed('press', t) / holdMs) : 0 };
  };
}

export const needsPosition = (step) => ([step.objetivo?.x, step.objetivo?.y].every(Number.isFinite) ? [] : ['no tiene posición']);
