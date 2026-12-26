/** Small line icons for the toolbar and panels, drawn on a 16×16 grid in the text colour. */
const FILL = 'fill="currentColor" stroke="none"';

export const ICONS = {
  play: `<path d="M4.5 3 L12.5 8 L4.5 13 Z" ${FILL}/>`,
  pause: `<rect x="4" y="3" width="3" height="10" ${FILL}/><rect x="9" y="3" width="3" height="10" ${FILL}/>`,
  step: `<path d="M3.5 3 L10 8 L3.5 13 Z" ${FILL}/><rect x="11.5" y="3" width="2" height="10" ${FILL}/>`,
  breakpoint: '<circle cx="8" cy="8" r="4.5" fill="#d64545" stroke="none"/>',
  nextLine: '<path d="M3 4 H9.5 Q12.5 4 12.5 7 V11.5 M9.5 8.8 L12.5 12 L15.3 8.8 M3 12 H7"/>',
  dockBottom: '<rect x="2.5" y="3" width="11" height="10" rx="1"/><path d="M2.5 9 H13.5"/>',
  expand: '<path d="M4 10 L8 6 L12 10"/>',
  search: '<circle cx="7" cy="7" r="4.2"/><path d="M10.2 10.2 L14 14"/>',
  gear: '<circle cx="8" cy="8" r="2.3"/><circle cx="8" cy="8" r="5"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M12.6 3.4l-1 1M4.4 11.6l-1 1"/>',
  close: '<path d="M4 4 L12 12 M12 4 L4 12"/>',
  minimize: '<path d="M3.5 8 H12.5"/>',
  terminal: '<path d="M3 4.5 L7 8 L3 11.5 M8.5 12 H13"/>',
  popout: '<path d="M9.5 2.5 H13.5 V6.5 M13.5 2.5 L8 8 M6.5 4 H3 V13 H12 V9.5"/>',
  dock: '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M9.5 3 V13"/>',
  compile: `<circle cx="8" cy="8" r="6"/><path d="M6.5 5.5 L10.5 8 L6.5 10.5 Z" ${FILL}/>`,
  code: '<path d="M5.5 4.5 L2 8 L5.5 11.5 M10.5 4.5 L14 8 L10.5 11.5"/>',
  folder: '<path d="M2.5 5 V12.5 H13.5 V6 H8 L6.5 4.5 H2.5 Z"/>',
  trash: '<path d="M3 4.5 H13 M6.5 4.5 V3 H9.5 V4.5 M4.5 4.5 L5 13 H11 L11.5 4.5"/>',
  extensions: '<rect x="2.5" y="8.5" width="5" height="5" rx="0.8"/><rect x="8.5" y="8.5" width="5" height="5" rx="0.8"/><rect x="2.5" y="2.5" width="5" height="5" rx="0.8"/><rect x="9.8" y="1.8" width="4.4" height="4.4" rx="0.8" transform="rotate(12 12 4)"/>',
  download: '<path d="M8 2.5 V10 M4.5 7 L8 10.5 L11.5 7 M3 13 H13"/>',
  send: '<path d="M2.5 8 L13.5 2.5 L10 13.5 L8 9 Z"/>',
} as const;

export type IconName = keyof typeof ICONS;

export const icon = (name: IconName): string => `<svg viewBox="0 0 16 16" class="ico" aria-hidden="true">${ICONS[name]}</svg>`;
