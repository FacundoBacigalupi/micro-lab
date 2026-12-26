/**
 * How the sixteen keys of a matrix keypad look on the board: a panel that its user designs (a piano, a game pad, a drum kit). It only
 * changes the drawing and where the keys are pressed; for the circuit it is the same keypad, with the same eight pins.
 */
export interface PanelKey {
  /** Which key of the keypad it is, 0 to 15 (`row * 4 + column`), that is, what the board reads. */
  key: number;
  /** Its box, from the corner of the area of the keys. */
  x: number;
  y: number;
  w: number;
  h: number;
  round?: boolean;
  /** `#rrggbb`. */
  color: string;
  text?: string;
}

export const PANEL_KEYS = 16;
/** The corner of the area of the keys on the part, to the right of the names of the pins. */
export const PANEL_AT = { x: 44, y: 14 };
/** The area the keys may take, and the least and most a side of a key measures. */
export const PANEL_AREA = { w: 600, h: 400 };
export const KEY_SIDE = { min: 14, max: 200 };
export const PANEL_TEXT = 10;

/** The size of a keypad with this panel; the width stays on the grid of the board, where its output pins go. */
export function panelSize(panel: PanelKey[]): { w: number; h: number } {
  const right = Math.max(0, ...panel.map((k) => k.x + k.w));
  const bottom = Math.max(0, ...panel.map((k) => k.y + k.h));
  return { w: Math.ceil((PANEL_AT.x + right + 34) / 20) * 20, h: Math.max(130, PANEL_AT.y * 2 + bottom) };
}

/** The key at a point of the part, if any: the last ones of the list are over the others. */
export function panelKeyAt(panel: PanelKey[], x: number, y: number): PanelKey | undefined {
  const inside = (k: PanelKey) => {
    const [dx, dy] = [(x - PANEL_AT.x - k.x) / k.w - 0.5, (y - PANEL_AT.y - k.y) / k.h - 0.5];
    return k.round ? Math.hypot(dx, dy) <= 0.5 : Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5;
  };
  return panel.filter(inside).at(-1);
}

const between = (value: number, least: number, most: number) => Math.max(least, Math.min(most, Math.round(value)));

/** A key kept inside the area, with whole numbers. */
export function fitKey(key: PanelKey): PanelKey {
  const w = between(key.w, KEY_SIDE.min, KEY_SIDE.max);
  const h = between(key.h, KEY_SIDE.min, KEY_SIDE.max);
  return { ...key, w, h, x: between(key.x, 0, PANEL_AREA.w - w), y: between(key.y, 0, PANEL_AREA.h - h) };
}

/** The panel of data that may come from a file, without what cannot be used; undefined when no key is left. */
export function cleanPanel(raw: unknown): PanelKey[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const panel: PanelKey[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const k = item as Record<string, unknown>;
    if (![k.key, k.x, k.y, k.w, k.h].every((v) => typeof v === 'number' && Number.isFinite(v))) continue;
    const slot = k.key as number;
    if (!Number.isInteger(slot) || slot < 0 || slot >= PANEL_KEYS || panel.some((other) => other.key === slot)) continue;
    const clean: PanelKey = { key: slot, x: k.x as number, y: k.y as number, w: k.w as number, h: k.h as number, color: typeof k.color === 'string' && /^#[0-9a-f]{6}$/i.test(k.color) ? k.color : '#888888' };
    if (k.round === true) clean.round = true;
    const text = typeof k.text === 'string' ? [...k.text].slice(0, PANEL_TEXT).join('') : '';
    if (text) clean.text = text;
    panel.push(fitKey(clean));
  }
  return panel.length ? panel : undefined;
}

/** A piano from a C: the sixteen keys one semitone apart, side by side, with the black ones over the white. */
export function pianoPanel(): PanelKey[] {
  const keys: PanelKey[] = [];
  let x = 0;
  for (let key = 0; key < PANEL_KEYS; key++) {
    const black = [1, 3, 6, 8, 10].includes(key % 12);
    keys.push(black ? { key, x: x - 9, y: 0, w: 18, h: 84, color: '#1c1c22' } : { key, x, y: 0, w: 28, h: 142, color: '#f5f2ea' });
    if (!black) x += 28;
  }
  return keys.sort((a, b) => a.h === b.h ? a.key - b.key : b.h - a.h);
}
/** The keys of the keyboard that play it: the middle row of letters is the white ones, and the row above the black ones. */
export const PIANO_HOLD = 'awsedftgyhujkolp';

/** Eight round pads, as the drums of a kit are around its player. */
export function drumsPanel(kick = 'Kick', snare = 'Snare'): PanelKey[] {
  const [brass, red, white, blue] = ['#d9b44a', '#c2475a', '#e8e6df', '#3b5bb5'];
  const pads: [string, number, number, number, string][] = [
    [kick, 122, 72, 72, blue], [snare, 52, 76, 62, white], ['Hi-hat', 0, 66, 48, brass], ['Crash', 0, 0, 58, brass],
    ['Tom 1', 66, 10, 54, red], ['Tom 2', 126, 10, 54, red], ['Tom 3', 200, 76, 62, red], ['Ride', 188, 0, 66, brass],
  ];
  return pads.map(([text, x, y, side, color], key) => ({ key, x, y, w: side, h: side, round: true, color, text }));
}
export const DRUMS_HOLD = [' ', 's', 'a', 'q', 'w', 'e', 'd', 'r'];

/** A game pad: the arrows (up, left, right, down), Start, B and A, in this order. */
export function gamepadPanel(): PanelKey[] {
  const [grey, light, red, green] = ['#4a4f63', '#8a8fa3', '#c2475a', '#2f9e6b'];
  const keys: [string, number, number, number, number, string, boolean][] = [
    ['', 34, 4, 32, 32, grey, false], ['', 0, 38, 32, 32, grey, false], ['', 68, 38, 32, 32, grey, false], ['', 34, 72, 32, 32, grey, false],
    ['Start', 116, 74, 52, 26, light, false], ['B', 180, 50, 42, 42, red, true], ['A', 226, 20, 42, 42, green, true],
  ];
  return keys.map(([text, x, y, w, h, color, round], key) => ({ key, x, y, w, h, color, ...(text ? { text } : {}), ...(round ? { round } : {}) }));
}
export const GAMEPAD_HOLD = ['arrowup', 'arrowleft', 'arrowright', 'arrowdown', 'enter', 'z', 'x'];
