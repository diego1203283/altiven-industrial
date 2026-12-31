// Ayudas pequeñas para tocar solo lo que cambia: así no se pierde el foco ni la selección
// cuando llega un estado nuevo de la mesa varias veces por segundo.

export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export function setText(node, text) {
  const value = String(text ?? '');
  if (node && node.textContent !== value) node.textContent = value;
}

export function setHidden(node, hidden) {
  if (node && node.hidden !== Boolean(hidden)) node.hidden = Boolean(hidden);
}

export function setClass(node, name, on) {
  if (node && node.classList.contains(name) !== Boolean(on)) node.classList.toggle(name, Boolean(on));
}

export function setAttr(node, name, value) {
  if (!node) return;
  if (value === null || value === undefined || value === false) {
    if (node.hasAttribute(name)) node.removeAttribute(name);
  } else if (node.getAttribute(name) !== String(value)) node.setAttribute(name, String(value));
}

export function setDisabled(node, disabled) {
  if (node && node.disabled !== Boolean(disabled)) node.disabled = Boolean(disabled);
}

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function formatDuration(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '0:00';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
