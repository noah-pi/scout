// Scout's mark: a ranger on a walking horse, as path data on a 32-unit grid.
// Plain paths, so content scripts can build it node by node on pages that
// enforce Trusted Types, and extension pages can inline it as markup.
export const RANGER_PATHS = [
  'M7.4 14.4C4.6 14.8 3.2 18 3.6 23.4 5.4 22.2 6.8 19.6 8.4 17.4Z', // tail
  'M6.2 17.2a8.2 4.3 0 1 0 16.4 0a8.2 4.3 0 1 0-16.4 0Z', // body
  'M18 15.6 22 8.4C22.7 7.2 24.6 6.8 25.8 7.8L26.6 8.6 24 17.6Z', // neck
  'M23.57 8.22A3.7 2 40 1 0 29.23 12.98A3.7 2 40 1 0 23.57 8.22Z', // head
  'M23.6 8 24.4 5.2 25.8 7.4Z', // ear
  'M7.6 18.6 10.2 19.4 9.9 24 10.6 29H8.4L7.7 24.2Z',
  'M10.6 19.8 13.2 20.2 12.8 24.4 13.6 29H11.4L10.6 24.6Z',
  'M19.2 19.8 21.8 19.4 21.7 24.4 22.2 29H20L19.4 24.6Z',
  'M21.4 19 23.8 18.2 25.6 22.2 23.8 25.6 22.2 24.8 23.3 22.6Z', // lifted foreleg
  'M14.6 14H18.2L17.8 19.8 19.2 21.8 19 22.8 15.8 22.6 16 19.8Z', // rider's leg and boot
  'M13.8 8.4C14.6 7.6 16.8 7.6 17.6 8.6L18.4 14.4H13.4Z', // torso
  'M16.6 9.2 21.4 12.2 20.8 13.4 16 11.2Z', // arm to the reins
  'M14.05 6.1a1.65 1.65 0 1 0 3.3 0a1.65 1.65 0 1 0-3.3 0Z', // head
  'M12.6 4.5a3.1 .8 0 1 0 6.2 0a3.1 .8 0 1 0-6.2 0Z', // hat brim
  'M14.1 4.5C14.1 2.8 14.8 2.1 15.7 2.1 16.6 2.1 17.3 2.8 17.3 4.5Z', // crown
];

export const RANGER = RANGER_PATHS.map((d) => `<path d="${d}"/>`).join('');
export const rangerSvg = (cls = 'mark') => `<svg class="${cls}" viewBox="0 0 32 32" aria-hidden="true">${RANGER}</svg>`;

// The same, built without markup, for pages that enforce Trusted Types.
export function rangerNode(className = 'scout-mark') {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);
  for (const d of RANGER_PATHS) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}
