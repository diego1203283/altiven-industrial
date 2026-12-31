// Ayudas para armar la interfaz del editor. Todo el texto entra con textContent.

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export const button = (text, onclick, props = {}) => el('button', { type: 'button', textContent: text, onclick, ...props });

// Campo de formulario. set(valor, escribiendo) se llama mientras se escribe y al terminar.
// data-key permite recuperar el foco cuando se vuelve a dibujar el panel.
export function field(label, key, value, set, { type = 'text', options, min, step, rows } = {}) {
  let input;
  if (options) {
    input = el('select', {}, ...options.map(([v, text]) => new Option(text, v, false, v === value)));
    if (!options.some(([v]) => v === value)) input.prepend(new Option('(elige)', '', true, true));
  } else if (type === 'checkbox') {
    input = el('input', { type, checked: Boolean(value) });
  } else {
    input = el(rows ? 'textarea' : 'input', rows ? { rows, value: value ?? '' } : { type, value: value ?? '' });
    if (min !== undefined) input.min = min;
    if (step !== undefined) input.step = step;
  }
  input.dataset.key = key;
  const read = () => {
    if (type === 'checkbox') return input.checked;
    if (type !== 'number') return input.value;
    return input.value === '' ? null : Number(input.value);
  };
  const apply = (typing) => {
    const v = read();
    if (v !== null) set(v, typing);
  };
  if (!options && type !== 'checkbox') input.addEventListener('input', () => apply(true));
  input.addEventListener('change', () => apply(false));
  return el('label', { className: type === 'checkbox' ? 'check' : 'field' }, el('span', { textContent: label }), input);
}

// Reemplaza el contenido sin perder el campo que tenía el foco.
export function replaceKeepingFocus(container, ...children) {
  const active = document.activeElement;
  const key = container.contains(active) ? active.dataset.key : null;
  container.replaceChildren(...children.filter(Boolean));
  if (key) container.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
}

// Grupo de botones que se elige con un clic. options: [{ value, text, sub?, color?, icon? }]
export function chips(label, key, value, options, set, { wide = false, segmented = false } = {}) {
  const group = el('div', { className: `chips${wide ? ' is-wide' : ''}${segmented ? ' is-segmented' : ''}`, role: 'radiogroup' });
  group.setAttribute('aria-label', label);
  options.forEach((o, i) => {
    const on = o.value === value;
    const b = button('', () => set(o.value), { className: 'chip' });
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(on));
    b.dataset.key = `${key}:${i}`;
    if (o.color) b.style.setProperty('--chip', o.color);
    if (o.icon) b.append(o.icon);
    b.append(el('span', { className: 'chip-text', textContent: o.text }));
    if (o.sub) b.append(el('small', { textContent: o.sub }));
    group.append(b);
  });
  return el('div', { className: 'field' }, el('span', { textContent: label }), group);
}

// Miniatura de una pieza (canvas) para listas y botones.
export function pieceIcon(piece, size = 34, draw) {
  const canvas = el('canvas', { width: size * 2, height: size * 2, className: 'piece-icon' });
  canvas.style.width = canvas.style.height = `${size}px`;
  draw(canvas, piece);
  return canvas;
}
