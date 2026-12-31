// Iconos de línea (SVG, 24 × 24). Sin fuentes de iconos ni recursos externos.

const PATHS = {
  back: 'M15 5l-7 7 7 7',
  undo: 'M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6',
  redo: 'M15 7l5 5-5 5M20 12H10a6 6 0 0 0-6 6',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  plus: 'M12 5v14M5 12h14',
  play: 'M8 5l11 7-11 7z',
  chevron: 'M7 10l5 5 5-5',
  pointer: 'M6 3l13 9-6 1-3 6z',
  screen: 'M3 5h18v12H3zM9 21h6M12 17v4',
  hand: 'M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-6.500a1.500 1.500 0 0 1 3 0V11m0-5.500a1.500 1.500 0 0 1 3 0V13m0-3.500a1.500 1.500 0 0 1 3 0V15a6 6 0 0 1-6 6h-2a6 6 0 0 1-4.800-2.400L4.500 15a1.600 1.600 0 0 1 2.500-2L8 14',
  grid: 'M4 4h16v16H4zM4 12h16M12 4v16',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  turnLeft: 'M4 4v6h6M4.500 10a8 8 0 1 1 .500 6',
  turnRight: 'M20 4v6h-6M19.500 10a8 8 0 1 0-.500 6',
  place: 'M5 13h14v7H5zM12 3v7M9 7l3 3 3-3',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  bolt: 'M13 3L5 14h6l-1 7 8-11h-6z',
  layers: 'M12 3l9 5-9 5-9-5zM3 12.500l9 5 9-5M3 17l9 5 9-5',
  minus: 'M5 12h14',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  rect: 'M4 6h16v12H4z',
  circle: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16',
  line: 'M5 19L19 5',
  arrow: 'M5 19L19 5M10 5h9v9',
  polygon: 'M12 3l9 7-4 10H7L3 10z',
  text: 'M5 7V4h14v3M12 4v16M9 20h6',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.010',
  video: 'M3 6h12v12H3zM15 10l6-3v10l-6-3',
  button: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M8 12.500l3 3 5-6',
  target: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14M12 2v6M12 16v6M2 12h6M16 12h6',
  bolt2: 'M12 3l7.800 4.500v9L12 21l-7.800-4.500v-9zM12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7',
  warning: 'M12 4l9 16H3zM12 10v4M12 17h.010',
  detect: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 9l7-1 1 7-7 1z',
  hatch: 'M4 5h16v14H4zM4 13l8-8M5 19L19 5M12 19l8-8',
  counter: 'M4 6h16v12H4zM8 10v4M12 14l3-4M18 14h-.010',
  progress: 'M3 9h18v6H3zM3 12h10',
  clock: 'M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16M12 9v4l3 2M9 2h6',
  traffic: 'M8 3h8v18H8zM12 7h.010M12 12h.010M12 17h.010',
  front: 'M5 4h14M12 20V8M7 13l5-5 5 5',
  backward: 'M5 20h14M12 4v12M7 11l5 5 5-5',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  unlock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 7.500-2',
  eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12M12 9.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5',
  eyeOff: 'M4 4l16 16M9 6a9 9 0 0 1 3-.500c6 0 9.500 6.500 9.500 6.500a16 16 0 0 1-3 3.700M6 8a16 16 0 0 0-3.500 4S6 18.500 12 18.500a9 9 0 0 0 3.500-.700',
  pencil: 'M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3',
};

export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'i');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', PATHS[name] ?? '');
  svg.append(path);
  return svg;
}

export function iconButton(name, label, onclick, props = {}) {
  const b = Object.assign(document.createElement('button'), { type: 'button', onclick, title: label, ...props });
  b.setAttribute('aria-label', label);
  b.append(icon(name));
  return b;
}
