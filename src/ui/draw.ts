import { KEYS } from '../engine/keypad';
import { slotCount, slotOf } from '../engine/mcu';
import { modelOf } from '../engine/models';
import { oledRows } from '../engine/oled';
import { PANEL_AT, panelKeyAt, panelSize } from '../engine/panel';
import { chipId, isGate, pinsOf, type Pins } from '../engine/parts';
import type { BuiltinType, GateType, Part } from '../engine/types';
import { CALLOUT_WIDTH, noteHeight, noteText, NOTE_WIDTH, wrapText } from '../engine/notes';
import { language, t } from './i18n';
import { keyFace } from './keys';
import { chipName, resolve } from './store';

export const GRID = 20;

/** The pins of a saved chip, kept for as long as the chip is the same object (saving a chip stores a new one). */
const chipPins = new WeakMap<object, Pins>();
/** The pins of the other parts, which depend on the type alone. */
const typePins = new Map<string, Pins>();

/**
 * `pinsOf`, kept: drawing asks for the pins of every part several times a frame, and a chip's pins are worked out
 * by sorting and searching the parts inside it. Nobody changes what it returns.
 */
export function pinsFor(part: Part): Pins {
  const id = chipId(part.type);
  if (id !== undefined) {
    const chip = resolve(id);
    if (!chip) return pinsOf(part, resolve);
    let pins = chipPins.get(chip);
    if (!pins) chipPins.set(chip, (pins = pinsOf(part, resolve)));
    return pins;
  }
  let pins = typePins.get(part.type);
  if (!pins) typePins.set(part.type, (pins = pinsOf(part, resolve)));
  return pins;
}

export interface Point {
  x: number;
  y: number;
}

export const BUILTINS: BuiltinType[] = ['switch', 'button', 'clock', 'led', 'hex', 'probe', 'arduino', 'attiny85', 'pico', 'pot', 'matrix', 'servo', 'buzzer', 'oled', 'oledspi', 'oled1327', 'thermo', 'shift595', 'stepper', 'ranger', 'encoder', 'keypad', 'dht11', 'rtc', 'eeprom', 'lcd', 'note', 'frame', 'high', 'low', 'seg7', 'not', 'and', 'or', 'nand', 'nor', 'xor', 'xnor'];

/** Gates are called the same in every language. */
export function partName(type: BuiltinType): string {
  const mcu = modelOf(type);
  if (mcu) return mcu.title;
  return isGate(type) ? type.toUpperCase() : t(type as Parameters<typeof t>[0]);
}

/** A number from data that may come from a file: anything else becomes the fallback, so it can go into markup. */
export const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Integrated circuits that are drawn as a box with named pins, by what is printed on them. */
const IC_TITLES: Partial<Record<BuiltinType, string>> = { shift595: '74HC595' };

/** Parts drawn as a box with named pins. */
const isBox = (part: Part) => modelOf(part.type) !== undefined || chipId(part.type) !== undefined || part.type in IC_TITLES;

const boxTitle = (part: Part) => IC_TITLES[part.type as BuiltinType] ?? modelOf(part.type)?.title ?? chipName(chipId(part.type)!);

/** The lines a note is drawn in. */
export const noteLines = (part: Part): string[] => wrapText(noteText(part.label, language), part.target ? CALLOUT_WIDTH : NOTE_WIDTH);

export function size(part: Part): { w: number; h: number } {
  const pins = pinsFor(part);
  // The Uno has twelve rows: D2 to D7 and A0 to A5 on the left, D8 to D13 on the right.
  const mcu = modelOf(part.type);
  if (mcu) return { w: 140, h: mcu.rows * GRID + 40 };
  if (isBox(part)) {
    const longest = (names: string[]) => Math.max(0, ...names.map((n) => n.length));
    const text = Math.max((boxTitle(part)?.length ?? 1) * 7, (longest(pins.inputs) + longest(pins.outputs)) * 7 + 20);
    return { w: Math.ceil((text + 20) / GRID) * GRID, h: Math.max(pins.inputs.length, pins.outputs.length, 1) * GRID + 40 };
  }
  if (part.type === 'hex') return { w: 60, h: 100 };
  if (part.type === 'seg7') return { w: 80, h: 150 };
  if (part.type === 'matrix') return { w: 200, h: 160 };
  if (part.type === 'servo') return { w: 100, h: 100 };
  if (part.type === 'buzzer') return { w: 100, h: 80 };
  // The SPI screen has five pins (the fifth is RES), which need room below the picture of the shortest one.
  if (part.type === 'oled' || part.type === 'oledspi') return { w: 300, h: Math.max(part.rows === 32 ? 106 : part.rows === 48 ? 138 : 170, part.type === 'oledspi' ? 146 : 0) };
  if (part.type === 'eeprom') return { w: 200, h: 120 };
  if (part.type === 'thermo') return { w: 180, h: 120 };
  if (part.type === 'stepper') return { w: 200, h: 130 };
  if (part.type === 'ranger') return { w: 200, h: 110 };
  if (part.type === 'encoder') return { w: 160, h: 120 };
  if (part.type === 'keypad' && part.panel) return panelSize(part.panel);
  if (part.type === 'keypad') return { w: 200, h: 150 };
  if (part.type === 'dht11') return { w: 180, h: 110 };
  if (part.type === 'oled1327') return { w: 300, h: 310 };
  if (part.type === 'rtc') return { w: 180, h: 90 };
  if (part.type === 'lcd') return { w: 300, h: 160 };
  if (part.type === 'frame') return { w: num(part.w, 240), h: num(part.h, 160) };
  if (part.type === 'note') {
    const lines = noteLines(part);
    return { w: Math.max(80, Math.ceil((Math.max(...lines.map((l) => l.length), 4) * 7.4 + 24) / GRID) * GRID), h: noteHeight(lines.length) };
  }
  if (isGate(part.type)) return { w: 60, h: 40 };
  return { w: 40, h: 40 };
}

/** Position of a pin relative to the part's top-left corner. */
export function pinPosition(part: Part, side: 'i' | 'o', index: number): Point {
  const { w, h } = size(part);
  const pins = pinsFor(part);
  const count = side === 'i' ? pins.inputs.length : pins.outputs.length;
  const x = side === 'i' ? 0 : w;
  const mcu = modelOf(part.type);
  if (mcu) {
    // An analog pin has the same index as an input and as an output, counted after the digital ones.
    const digital = side === 'i' ? mcu.inputs : mcu.outputs;
    const analog = index >= digital.length && index < digital.length + mcu.analog.length;
    const late = index >= digital.length + mcu.analog.length;
    const pin = late ? mcu.late![index - digital.length - mcu.analog.length] : analog ? mcu.analog[index - digital.length] : digital[index];
    const spot = mcu.place(pin, analog);
    return { x: spot.right ? w : 0, y: 40 + spot.row * GRID };
  }
  if (isBox(part)) return { x, y: 40 + index * GRID };
  if (part.type === 'hex' || part.type === 'seg7') return { x, y: 20 + index * GRID };
  if (part.type === 'matrix' || part.type === 'servo' || part.type === 'buzzer' || part.type === 'oled' || part.type === 'oledspi' || part.type === 'oled1327' || part.type === 'thermo' || part.type === 'stepper' || part.type === 'ranger' || part.type === 'encoder' || part.type === 'keypad' || part.type === 'dht11' || part.type === 'rtc' || part.type === 'eeprom' || part.type === 'lcd') return { x, y: 40 + index * GRID };
  return { x, y: count === 2 ? 10 + index * 20 : h / 2 };
}

function gateShape(type: GateType): string {
  const bubble = (cx: number) => `<circle class="body" cx="${cx}" cy="20" r="4"/>`;
  const and = 'M10 2 H30 A18 18 0 0 1 30 38 H10 Z';
  const or = 'M8 2 Q22 20 8 38 Q38 38 52 20 Q38 2 8 2 Z';
  const orNegated = 'M8 2 Q22 20 8 38 Q34 38 46 20 Q34 2 8 2 Z';
  const xorArc = '<path class="stroke" d="M3 2 Q17 20 3 38"/>';
  const body = (d: string) => `<path class="body" d="${d}"/>`;
  switch (type) {
    case 'and':
      return body(and);
    case 'nand':
      return body('M10 2 H26 A18 18 0 0 1 26 38 H10 Z') + bubble(48);
    case 'or':
      return body(or);
    case 'nor':
      return body(orNegated) + bubble(50);
    case 'xor':
      return xorArc + body(or);
    case 'xnor':
      return xorArc + body(orNegated) + bubble(50);
    case 'not':
      return body('M10 4 L44 20 L10 36 Z') + bubble(48);
  }
}

/** State that pins alone do not show. */
export interface Extra {
  /** The screens above a chip, already drawn. */
  face?: string;
  /** Without its pins: a screen of the inside of a chip is only looked at. */
  bare?: boolean;
  pixels?: number[];
  lines?: string[];
  angle?: number;
  /** What an OLED screen shows: 64 rows of 16 bytes. */
  bits?: Uint8Array;
  /** What a 16-gray OLED screen shows: 128 rows of 128 levels, 0 to 15. */
  gray?: Uint8Array;
  /** The brightness an OLED screen was told to use, 0 to 255. */
  contrast?: number;
  /** The first bytes stored in an EEPROM. */
  bytes?: number[];
  /** The time a clock chip shows, hh:mm:ss. */
  clock?: string;
  /** Degrees a temperature sensor reports. */
  temp?: number;
  /** Percent of relative humidity a DHT11 reports. */
  humidity?: number;
  /** What a chip says about its emulator while it is not running: still loading, or it could not be loaded. */
  chip?: 'loading' | 'failed';
  /** Centimetres an ultrasonic sensor measures. */
  distance?: number;
  /** Half steps a stepper motor has taken (the angle goes in `angle`), or the detents an encoder has turned. */
  steps?: number;
  /** The shaft of an encoder is pushed in. */
  pushed?: boolean;
  /** The keys of a keypad that are held down, as bits (`row * 4 + column`). */
  keys?: number;
  /** Frequency a buzzer sounds at, in Hz. */
  pitch?: number;
  /** 0 to 1, for a light driven with PWM. */
  brightness?: number;
}

/** Where the knob of a rotary encoder is on the part, and the radius of the ring and of the cap that is pushed. */
export const ENCODER_KNOB = { x: 62, y: 56, r: 34, cap: 12 };

/** What a point of the part (from its top-left corner) is on the knob of an encoder: the cap that is pushed, or the half of the ring that turns it back (`left`) or forward (`right`). */
export function encoderZone(x: number, y: number): 'push' | 'left' | 'right' | null {
  const distance = Math.hypot(x - ENCODER_KNOB.x, y - ENCODER_KNOB.y);
  if (distance > ENCODER_KNOB.r + 6) return null;
  if (distance <= ENCODER_KNOB.cap) return 'push';
  return x < ENCODER_KNOB.x ? 'left' : 'right';
}

/** Black or white, whichever is read better on a color (`#rrggbb`). */
function inkOn(color: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 140 ? '#26262d' : '#f2f1ec';
}

/** Where the keys of a keypad are on the part: the corner of the first one, the distance between two and the size of each. */
export const KEYPAD_GRID = { x: 44, y: 24, pitch: 31, key: 26 };

/** The key (0 to 15, by row) of a keypad that a point of the part (from its top-left corner) is on, if any. */
export function keypadKey(x: number, y: number, panel?: Part['panel']): number | null {
  if (panel) return panelKeyAt(panel, x, y)?.key ?? null;
  const column = Math.floor((x - KEYPAD_GRID.x) / KEYPAD_GRID.pitch);
  const row = Math.floor((y - KEYPAD_GRID.y) / KEYPAD_GRID.pitch);
  if (column < 0 || column > 3 || row < 0 || row > 3) return null;
  const inside = (value: number, start: number) => value - start >= 0 && value - start <= KEYPAD_GRID.key;
  return inside(x, KEYPAD_GRID.x + column * KEYPAD_GRID.pitch) && inside(y, KEYPAD_GRID.y + row * KEYPAD_GRID.pitch) ? row * 4 + column : null;
}

/** Inner SVG of a part. `level` reads the live value of one of its pins. */
export function drawPart(part: Part, level: (side: 'i' | 'o', index: number) => number, extra: Extra = {}): string {
  const { w, h } = size(part);
  const pins = pinsFor(part);
  let svg = '';

  const mcu = modelOf(part.type);
  if (mcu) {
    // Every pin goes both ways, so it is drawn once.
    svg += `<rect class="body chip arduino" width="${w}" height="${h}" rx="6"/><text class="title" x="${w / 2}" y="17">${mcu.title}</text>`;
    const pin = (index: number) => {
      const p = pinPosition(part, 'i', index);
      const { pin: number, analog } = slotOf(mcu, index);
      const late = index >= mcu.inputs.length + mcu.analog.length;
      const high = analog || late ? level('i', index) || level('o', index - mcu.inputs.length + mcu.outputs.length) : level('o', mcu.outputs.indexOf(number));
      svg += `<text class="pin-name ${p.x ? 'end' : ''}" x="${p.x ? w - 9 : 9}" y="${p.y + 4}">${mcu.pinName(number, analog)}</text>`;
      svg += `<circle class="pin ${high ? 'high' : ''}" cx="${p.x}" cy="${p.y}" r="5" data-side="io" data-pin="${index}"/>`;
    };
    for (let i = 0; i < slotCount(mcu); i++) pin(i);
    if (extra.chip) svg += `<text class="value" x="${w / 2}" y="${h / 2}" text-anchor="middle">${t(extra.chip === 'loading' ? 'chipLoading' : 'chipFailed')}</text>`;
    return svg;
  } else if (isBox(part)) {
    svg += `<rect class="body chip" width="${w}" height="${h}" rx="6"/>`;
    svg += `<text class="title" x="${w / 2}" y="17">${escapeHtml(boxTitle(part) ?? t('deletedChip'))}</text>`;
    pins.inputs.forEach((name, i) => (svg += `<text class="pin-name" x="9" y="${44 + i * GRID}">${escapeHtml(name)}</text>`));
    pins.outputs.forEach(
      (name, i) => (svg += `<text class="pin-name end" x="${w - 9}" y="${44 + i * GRID}">${escapeHtml(name)}</text>`),
    );
  } else if (isGate(part.type)) {
    svg += `<rect class="hit" width="${w}" height="${h}"/>`;
    svg += `<path class="stroke" d="${pins.inputs.map((_, i) => `M0 ${pinPosition(part, 'i', i).y} H${part.type === 'not' ? 10 : 14}`).join(' ')} M50 20 H60"/>`;
    svg += gateShape(part.type);
  } else if (part.type === 'switch') {
    const on = level('o', 0);
    svg += `<rect class="body" width="40" height="40" rx="6"/>`;
    svg += `<rect class="${on ? 'lit' : 'unlit'}" x="8" y="12" width="24" height="16" rx="8"/>`;
    svg += `<circle class="knob" cx="${on ? 24 : 16}" cy="20" r="6"/>`;
  } else if (part.type === 'button') {
    svg += `<rect class="body" width="40" height="40" rx="6"/>`;
    svg += `<circle class="${level('o', 0) ? 'lit' : 'unlit'}" cx="20" cy="20" r="11"/>`;
    if (part.keys?.[0]) svg += `<text class="key-face" x="20" y="24.5" text-anchor="middle">${escapeHtml(keyFace(part.keys[0]))}</text>`;
  } else if (part.type === 'clock') {
    svg += `<rect class="body" width="40" height="40" rx="6"/>`;
    svg += `<path class="${level('o', 0) ? 'wave lit-stroke' : 'wave'}" d="M8 27 V13 H20 V27 H32 V13"/>`;
    svg += `<text class="value" x="20" y="-6">${num(part.freq, 1)} Hz</text>`;
  } else if (part.type === 'led') {
    svg += `<circle class="body" cx="20" cy="20" r="18"/>`;
    const brightness = extra.brightness ?? level('i', 0);
    svg += `<circle class="unlit" cx="20" cy="20" r="12"/>`;
    if (brightness > 0.01) svg += `<circle class="led-on" style="opacity:${brightness.toFixed(2)}" cx="20" cy="20" r="12"/>`;
  } else if (part.type === 'pot') {
    // The needle sweeps 270 degrees.
    const value = num(part.value, 512);
    svg += `<circle class="body" cx="20" cy="20" r="18"/>`;
    svg += `<path class="needle" d="M20 20 V6" transform="rotate(${(value / 1023) * 270 - 135} 20 20)"/>`;
    svg += `<text class="value" x="20" y="-6">${value}</text>`;
  } else if (part.type === 'probe') {
    svg += `<rect class="body" width="40" height="40" rx="20"/>`;
    svg += `<path class="${level('i', 0) ? 'wave lit-stroke' : 'wave'}" d="M9 26 H16 V14 H26 V26 H32"/>`;
  } else if (part.type === 'high' || part.type === 'low') {
    const on = part.type === 'high';
    svg += `<rect class="body" width="40" height="40" rx="6"/><text class="bit ${on ? 'lit-text' : ''}" x="20" y="27">${on ? 1 : 0}</text>`;
  } else if (part.type === 'seg7') {
    // a to g: top, top right, bottom right, bottom, bottom left, top left, middle.
    const segments = [[28, 14, 28, 6], [56, 22, 6, 46], [56, 80, 6, 46], [28, 130, 28, 6], [22, 80, 6, 46], [22, 22, 6, 46], [28, 72, 28, 6]];
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/>`;
    segments.forEach(([x, y, sw, sh], i) => {
      svg += `<rect class="${level('i', i) ? 'seg-on' : 'unlit'}" x="${x}" y="${y}" width="${sw}" height="${sh}" rx="2"/>`;
    });
    pins.inputs.forEach((name, i) => (svg += `<text class="pin-name" x="8" y="${24 + i * GRID}">${name}</text>`));
  } else if (part.type === 'note') {
    svg += `<rect class="body note ${part.target ? 'callout' : ''}" width="${w}" height="${h}" rx="4"/>`;
    noteLines(part).forEach((line, i) => (svg += `<text class="note-text" x="10" y="${22 + i * 17}">${escapeHtml(line)}</text>`));
    return svg;
  } else if (part.type === 'frame') {
    const title = noteText(part.label, language);
    svg += `<rect class="frame-box" width="${w}" height="${h}" rx="10"/>`;
    svg += `<rect class="frame-tab" x="14" y="-13" width="${Math.ceil(title.length * 8 + 20)}" height="26" rx="6"/><text class="frame-title" x="24" y="5">${escapeHtml(title)}</text>`;
    svg += `<rect class="grip" x="${w - 16}" y="${h - 16}" width="16" height="16" rx="3" data-grip="1"/>`;
    return svg;
  } else if (part.type === 'servo') {
    const angle = extra.angle ?? 90;
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/>`;
    // 0 degrees points left, 180 right.
    svg += `<circle class="unlit" cx="56" cy="56" r="14"/><path class="horn" d="M56 56 V18" transform="rotate(${angle - 90} 56 56)"/>`;
    svg += `<text class="pin-name" x="9" y="44">SIG</text><text class="value" x="56" y="90">${angle}°</text>`;
  } else if (part.type === 'oled1327') {
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/><rect class="screen oled-bg" x="34" y="30" width="260" height="260" rx="3"/>`;
    pins.inputs.forEach((name, i) => (svg += `<text class="pin-name" x="9" y="${44 + i * GRID}">${name}</text>`));
    // One path for each level of gray: the runs of that level along a row are rectangles of the path, lighter as the level goes down.
    const gray = extra.gray;
    const opacity = 0.25 + 0.75 * Math.min(1, (extra.contrast ?? 0x7f) / 0xff);
    for (let level = 1; gray && level <= 15; level++) {
      let path = '';
      for (let row = 0; row < 128; row++) {
        for (let x = 0; x < 128; ) {
          if (gray[row * 128 + x] !== level) {
            x++;
            continue;
          }
          const from = x;
          while (x < 128 && gray[row * 128 + x] === level) x++;
          path += `M${36 + from * 2} ${32 + row * 2}h${(x - from) * 2}v2h${-(x - from) * 2}z`;
        }
      }
      if (path) svg += `<path class="oled-on" d="${path}" style="opacity:${((level / 15) * opacity).toFixed(2)}"/>`;
    }
  } else if (part.type === 'ranger') {
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/>`;
    pins.inputs.forEach((name, i) => (svg += `<text class="pin-name" x="9" y="${44 + i * GRID}">${name}</text>`));
    svg += `<text class="pin-name" x="${w - 9}" y="44" text-anchor="end">ECHO</text>`;
    // The two transducers of the module (one sends, one listens), and the distance it measures.
    svg += `<circle class="${level('o', 0) ? 'seg-on' : 'unlit'}" cx="76" cy="62" r="22"/><circle class="${level('o', 0) ? 'seg-on' : 'unlit'}" cx="142" cy="62" r="22"/><circle class="body" cx="76" cy="62" r="9"/><circle class="body" cx="142" cy="62" r="9"/>`;
    svg += `<text class="value" x="${w / 2 + 16}" y="${h - 8}" text-anchor="middle">${extra.distance ?? 0} cm</text><text class="value" x="${w - 8}" y="${h - 8}" text-anchor="end" style="font-size:9px">HC-SR04</text>`;
  } else if (part.type === 'dht11') {
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/>`;
    pins.inputs.forEach((name, i) => (svg += `<text class="pin-name" x="9" y="${44 + i * GRID}">${name}</text>`));
    // The grille of the sensor, with the two readings on it.
    for (let row = 0; row < 5; row++) svg += `<rect class="unlit" x="72" y="${24 + row * 8}" width="92" height="5" rx="2"/>`;
    svg += `<text class="value" x="72" y="82" text-anchor="start">${extra.temp ?? 0} °C</text><text class="value" x="164" y="82" text-anchor="end">${extra.humidity ?? 0} %</text><text class="value" x="${w - 8}" y="${h - 8}" text-anchor="end" style="font-size:9px">DHT11</text>`;
  } else if (part.type === 'keypad') {
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/>`;
    pins.inputs.forEach((name, i) => (svg += `<text class="pin-name" x="9" y="${44 + i * GRID}">${name}</text>`));
    pins.outputs.forEach((name, i) => (svg += `<text class="pin-name" x="${w - 9}" y="${44 + i * GRID}" text-anchor="end">${name}</text>`));
    if (part.panel) {
      for (const k of part.panel) {
        const down = (extra.keys ?? 0) >> k.key & 1;
        const [x, y] = [PANEL_AT.x + k.x, PANEL_AT.y + k.y];
        const at = `data-key="${k.key}" class="panel-key${down ? ' lit' : ''}" fill="${escapeHtml(k.color)}"`;
        svg += k.round ? `<ellipse ${at} cx="${x + k.w / 2}" cy="${y + k.h / 2}" rx="${k.w / 2}" ry="${k.h / 2}"/>` : `<rect ${at} x="${x}" y="${y}" width="${k.w}" height="${k.h}" rx="3"/>`;
        const hold = part.keys?.[k.key] && keyFace(part.keys[k.key]);
        const ink = `class="key-face panel" text-anchor="middle"`;
        const letters = (text: string, most: number) => Math.min(most, (k.w * (k.round ? 1.35 : 1.6)) / [...text].length).toFixed(1);
        // The text is in the middle and the key of the keyboard under it, or beside it on a key that is too low for both.
        const low = k.h < 34;
        if (k.text) svg += `<text ${ink} style="fill:${inkOn(k.color)};font-size:${letters(hold && low ? k.text + '   ' : k.text, 13)}px" x="${x + k.w * (hold && low ? 0.38 : 0.5)}" y="${y + k.h / 2 + (hold && !low ? 0 : 4)}">${escapeHtml(k.text)}</text>`;
        if (hold) svg += `<text ${ink} style="fill:${inkOn(k.color)};font-size:${k.text ? 10 : 12}px" x="${x + k.w * (k.text && low ? 0.82 : 0.5)}" y="${low ? y + k.h / 2 + 4 : k.round ? y + k.h * (k.text ? 0.8 : 0.5) + (k.text ? 0 : 4) : y + k.h - (k.text ? 6 : 10)}">${escapeHtml(hold)}</text>`;
      }
    } else KEYS.forEach((label, key) => {
      // The key of the keyboard that holds it, if any, leaves the corner to the label.
      const own = part.keys?.[key];
      const x = KEYPAD_GRID.x + (key % 4) * KEYPAD_GRID.pitch;
      const y = KEYPAD_GRID.y + Math.floor(key / 4) * KEYPAD_GRID.pitch;
      svg += `<rect class="${(extra.keys ?? 0) >> key & 1 ? 'lit' : 'unlit'}" x="${x}" y="${y}" width="${KEYPAD_GRID.key}" height="${KEYPAD_GRID.key}" rx="4"/><text class="pin-name" x="${x + (own ? 7 : KEYPAD_GRID.key / 2)}" y="${y + (own ? 11 : KEYPAD_GRID.key / 2 + 4)}" text-anchor="middle">${label}</text>`;
      if (own) svg += `<text class="key-face small" x="${x + KEYPAD_GRID.key - 3}" y="${y + KEYPAD_GRID.key - 4}" text-anchor="end">${escapeHtml(keyFace(own))}</text>`;
    });
  } else if (part.type === 'encoder') {
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/>`;
    pins.outputs.forEach((name, i) => (svg += `<text class="pin-name" x="${w - 9}" y="${44 + i * GRID}" text-anchor="end">${name}</text>`));
    // The knob with a mark that turns one detent at a time, and the cap that is pushed; a click on the left half of the ring turns it back, on the right half forward.
    const { x, y, r, cap } = ENCODER_KNOB;
    svg += `<circle class="unlit" cx="${x}" cy="${y}" r="${r}"/><path class="horn" d="M${x} ${y} V${y - r + 3}" transform="rotate(${((extra.angle ?? 0) % 360).toFixed(0)} ${x} ${y})"/><circle class="${extra.pushed ? 'lit' : 'body'}" cx="${x}" cy="${y}" r="${cap}"/>`;
    svg += `<text class="pin-name" x="${x - r - 8}" y="${y + 4}" text-anchor="middle">-</text><text class="pin-name" x="${x + r + 8}" y="${y + 4}" text-anchor="middle">+</text>`;
    svg += `<text class="value" x="${x}" y="${h - 8}" text-anchor="middle">${extra.steps ?? 0}</text><text class="value" x="${w - 8}" y="${h - 8}" text-anchor="end" style="font-size:9px">KY-040</text>`;
  } else if (part.type === 'stepper') {
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/>`;
    pins.inputs.forEach((name, i) => (svg += `<text class="pin-name" x="9" y="${44 + i * GRID}">${name}</text>`));
    // The shaft with a mark that turns; the number is the half steps taken (4096 make a turn).
    svg += `<circle class="unlit" cx="140" cy="56" r="34"/><circle class="body" cx="140" cy="56" r="8"/><path class="horn" d="M140 56 V28" transform="rotate(${(extra.angle ?? 0) % 360} 140 56)"/>`;
    svg += `<text class="value" x="140" y="108" text-anchor="middle">${extra.steps ?? 0}</text><text class="value" x="${w - 8}" y="${h - 6}" text-anchor="end" style="font-size:9px">28BYJ-48</text>`;
  } else if (part.type === 'oled' || part.type === 'oledspi') {
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/><rect class="screen oled-bg" x="34" y="30" width="${part.rows === 48 ? 132 : 260}" height="${oledRows(part.rows) * 2 + 4}" rx="3"/>`;
    pins.inputs.forEach((name, i) => (svg += `<text class="pin-name" x="9" y="${44 + i * GRID}">${name}</text>`));
    // Each run of lit pixels in a row is one rectangle of a single path.
    let lit = '';
    const bits = extra.bits;
    const columns = part.rows === 48 ? 64 : 128;
    for (let row = 0; bits && row < oledRows(part.rows); row++) {
      let x = 0;
      while (x < columns) {
        if (!((bits[row * 16 + (x >> 3)] >> (7 - (x & 7))) & 1)) {
          x++;
          continue;
        }
        const from = x;
        while (x < columns && (bits[row * 16 + (x >> 3)] >> (7 - (x & 7))) & 1) x++;
        lit += `M${36 + from * 2} ${32 + row * 2}h${(x - from) * 2}v2h${-(x - from) * 2}z`;
      }
    }
    // The contrast command dims the pixels: 0xCF and above (what the usual libraries send) is full brightness.
    const opacity = 0.25 + 0.75 * Math.min(1, (extra.contrast ?? 0xcf) / 0xcf);
    if (lit) svg += `<path class="oled-on" d="${lit}" style="opacity:${opacity.toFixed(2)}"/>`;
  } else if (part.type === 'rtc') {
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/>`;
    pins.inputs.forEach((name, i) => (svg += `<text class="pin-name" x="9" y="${44 + i * GRID}">${name}</text>`));
    svg += `<text class="pin-name" x="${w - 9}" y="44" text-anchor="end">SQW</text>`;
    svg += `<text class="value" x="${w - 14}" y="66" text-anchor="end" style="font-size:18px">${extra.clock ?? '00:00:00'}</text><text class="value" x="${w - 14}" y="${h - 8}" text-anchor="end">DS1307</text>`;
  } else if (part.type === 'thermo') {
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/>`;
    pins.inputs.forEach((name, i) => (svg += `<text class="pin-name" x="9" y="${44 + i * GRID}">${name}</text>`));
    // A thermometer that fills with the temperature, and the number.
    const fill = Math.min(1, Math.max(0, (extra.temp ?? 0) / 50));
    svg += `<rect class="unlit" x="66" y="22" width="12" height="62" rx="6"/><rect class="seg-on" x="66" y="${84 - fill * 62}" width="12" height="${fill * 62}" rx="6"/><circle class="seg-on" cx="72" cy="90" r="9"/>`;
    svg += `<text class="value" x="${w - 14}" y="62" text-anchor="end">${(extra.temp ?? 0).toFixed(1)} °C</text><text class="value" x="${w - 14}" y="${h - 8}" text-anchor="end">LM75</text>`;
  } else if (part.type === 'eeprom') {
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/>`;
    pins.inputs.forEach((name, i) => (svg += `<text class="pin-name" x="9" y="${44 + i * GRID}">${name}</text>`));
    svg += `<text class="pin-name" x="${w - 9}" y="44" text-anchor="end">SO</text><text class="value" x="100" y="${h - 8}">25LC256</text>`;
    // The first 8 bytes, two rows of four.
    (extra.bytes ?? []).forEach((byte, i) => {
      svg += `<text class="${byte === 0xff ? 'unlit' : 'lit-text'}" x="${60 + (i % 4) * 36}" y="${68 + Math.floor(i / 4) * 22}">${byte.toString(16).padStart(2, '0').toUpperCase()}</text>`;
    });
  } else if (part.type === 'buzzer') {
    const hertz = extra.pitch ?? 0;
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/>`;
    svg += `<text class="pin-name" x="9" y="44">+</text>`;
    // A speaker; the arcs show when it sounds.
    svg += `<path class="${hertz ? 'seg-on' : 'unlit'}" d="M42 30 h8 l12 -10 v40 l-12 -10 h-8 z"/>`;
    if (hertz) svg += `<path class="horn" d="M70 34 q6 6 0 12 M76 28 q10 12 0 24" fill="none"/><text class="value" x="50" y="${h - 6}">${Math.round(hertz)} Hz</text>`;
  } else if (part.type === 'lcd') {
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/><rect class="screen" x="42" y="48" width="250" height="66" rx="4"/>`;
    pins.inputs.forEach((name, i) => (svg += `<text class="pin-name" x="9" y="${44 + i * GRID}">${name}</text>`));
    (extra.lines ?? []).forEach((line, row) => {
      for (let i = 0; i < line.length; i++) svg += `<text class="lcd-char" x="${54 + i * 15}" y="${74 + row * 28}">${escapeHtml(line[i])}</text>`;
    });
  } else if (part.type === 'matrix') {
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/>`;
    pins.inputs.forEach((name, i) => (svg += `<text class="pin-name" x="9" y="${44 + i * GRID}">${name}</text>`));
    for (let row = 0; row < 8; row++) {
      for (let column = 0; column < 8; column++) {
        const lit = (extra.pixels?.[row] ?? 0) & (0x80 >> column);
        svg += `<circle class="${lit ? 'dot-on' : 'unlit'}" cx="${60 + column * 17}" cy="${21 + row * 17}" r="6.5"/>`;
      }
    }
  } else if (part.type === 'hex') {
    const value = level('i', 0) * 8 + level('i', 1) * 4 + level('i', 2) * 2 + level('i', 3);
    svg += `<rect class="body" width="${w}" height="${h}" rx="6"/>`;
    svg += `<text class="digit" x="36" y="66">${value.toString(16).toUpperCase()}</text>`;
    pins.inputs.forEach((name, i) => (svg += `<text class="pin-name" x="8" y="${24 + i * GRID}">${name}</text>`));
  }

  if (isGate(part.type) && part.delay !== undefined) svg += `<text class="label" x="${w / 2}" y="${h + 14}">${num(part.delay, 0)} ms</text>`;
  if (part.label) svg += `<text class="label" x="${w / 2}" y="${h + 14}">${escapeHtml(part.label)}</text>`;

  if (extra.face) svg += extra.face;
  if (extra.bare) return svg;
  for (const side of ['i', 'o'] as const) {
    const names = side === 'i' ? pins.inputs : pins.outputs;
    names.forEach((_, i) => {
      // A pin deleted from a saved chip leaves its place empty: nothing to see, nothing to wire to.
      if (pins.gaps?.[side === 'i' ? 'inputs' : 'outputs'].includes(i)) return;
      const p = pinPosition(part, side, i);
      svg += `<circle class="pin ${level(side, i) ? 'high' : ''}" cx="${p.x}" cy="${p.y}" r="5" data-side="${side}" data-pin="${i}"/>`;
    });
  }
  return svg;
}

export function wirePath(a: Point, b: Point): string {
  const bend = Math.max(30, Math.abs(b.x - a.x) / 2);
  return `M${a.x} ${a.y} C${a.x + bend} ${a.y} ${b.x - bend} ${b.y} ${b.x} ${b.y}`;
}

/** The name a pin goes by in a note that points at it: what the part draws, or `i0`, `o1`... when it draws none. */
export function pinLabel(part: Part, side: 'i' | 'o', index: number): string {
  const mcu = modelOf(part.type);
  if (mcu) {
    const { pin, analog } = slotOf(mcu, index);
    return mcu.pinName(pin, analog);
  }
  const pins = pinsFor(part);
  return (side === 'i' ? pins.inputs : pins.outputs)[index] || `${side}${index}`;
}

/** The pin of a part that a note calls `name`. */
export function pinByLabel(part: Part, name: string): { side: 'i' | 'o'; index: number } | null {
  const mcu = modelOf(part.type);
  const pins = pinsFor(part);
  const count = (side: 'i' | 'o') => (mcu ? slotCount(mcu) : side === 'i' ? pins.inputs.length : pins.outputs.length);
  for (const side of ['i', 'o'] as const) {
    if (mcu && side === 'o') break;
    for (let i = 0; i < count(side); i++) if (pinLabel(part, side, i) === name) return { side, index: i };
  }
  return null;
}

/** Where a line from the middle of a rectangle towards a point leaves the rectangle. */
function leaves(box: { x: number; y: number; w: number; h: number }, toward: Point): Point {
  const c = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (!dx && !dy) return c;
  const t = Math.min(dx ? box.w / 2 / Math.abs(dx) : Infinity, dy ? box.h / 2 / Math.abs(dy) : Infinity);
  return { x: c.x + dx * Math.min(1, t), y: c.y + dy * Math.min(1, t) };
}

/** How far the bracket that groups several pins stands out from the part. */
const BRACKET = 12;

/**
 * Where a note points on a part: one pin, or the middle of a bracket when it names several pins (joined by commas, as in
 * `u:D10,D11,D12`). `bracket` is the line drawn beside those pins and `side` the side of the part they are on.
 */
export function pointOnPins(to: Part, names: string): { end: Point; bracket?: string; side: 'left' | 'right' } | null {
  const points = names
    .split(',')
    .map((name) => pinByLabel(to, name))
    .filter((found): found is { side: 'i' | 'o'; index: number } => !!found)
    .map(({ side, index }) => pinPosition(to, side, index));
  if (!points.length) return null;
  const side = points[0].x <= 0 ? 'left' : 'right';
  if (points.length === 1) return { end: { x: to.x + points[0].x, y: to.y + points[0].y }, side };
  const sign = side === 'left' ? -1 : 1;
  const top = Math.min(...points.map((p) => p.y)) - 4;
  const bottom = Math.max(...points.map((p) => p.y)) + 4;
  const edge = points[0].x + sign * 5;
  const bar = points[0].x + sign * BRACKET;
  const bracket = `M${to.x + edge} ${to.y + top} H${to.x + bar} V${to.y + bottom} H${to.x + edge}`;
  return { end: { x: to.x + bar, y: to.y + (top + bottom) / 2 }, bracket, side };
}

/** The point of a box nearest to `p`: where an arrow that comes from the box towards `p` starts. */
function nearest(box: { x: number; y: number; w: number; h: number }, p: Point): Point {
  return { x: Math.min(box.x + box.w, Math.max(box.x, p.x)), y: Math.min(box.y + box.h, Math.max(box.y, p.y)) };
}

/** Where the arrow of a note starts and where its tip is, or null when it does not point at something that is there. */
export function arrowShaft(note: Part, parts: Part[]): { start: Point; tip: Point } | null {
  const geometry = arrowGeometry(note, parts);
  return geometry && { start: geometry.start, tip: geometry.tip };
}

/** The path of the arrow of a note that points at something, or null when it does not or the target is gone. */
export function arrowPath(note: Part, parts: Part[]): string | null {
  const geometry = arrowGeometry(note, parts);
  if (!geometry) return null;
  const { bracket, start, tip, ux, uy } = geometry;
  const head = (angle: number) => {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return `L${(tip.x - 11 * (ux * cos - uy * sin)).toFixed(1)} ${(tip.y - 11 * (uy * cos + ux * sin)).toFixed(1)}`;
  };
  return `${bracket} M${start.x.toFixed(1)} ${start.y.toFixed(1)} L${tip.x.toFixed(1)} ${tip.y.toFixed(1)} ${head(0.45)} M${tip.x.toFixed(1)} ${tip.y.toFixed(1)} ${head(-0.45)}`.trim();
}

function arrowGeometry(note: Part, parts: Part[]): { bracket: string; start: Point; tip: Point; ux: number; uy: number } | null {
  if (!note.target) return null;
  const [id, pin] = note.target.split(':');
  const to = parts.find((p) => p.id === id);
  if (!to) return null;
  const from = size(note);
  const box = { x: note.x, y: note.y, ...from };
  // Parts that show a name under them keep the arrow off it.
  const target = size(to);
  if (to.label && to.type !== 'note' && to.type !== 'frame') target.h += 18;
  let end: Point;
  const on = pin ? pointOnPins(to, pin) : null;
  const found = on !== null;
  let bracket = '';
  if (on) {
    end = on.end;
    bracket = on.bracket ?? '';
  } else {
    end = leaves({ x: to.x, y: to.y, ...target }, { x: box.x + box.w / 2, y: box.y + box.h / 2 });
    // A box full of pins is pointed at by its title, not by whichever pin is on the way.
    if (isBox(to) && (end.x === to.x || end.x === to.x + target.w)) end.y = to.y + 12;
  }
  // The arrow leaves the note at the point of its edge nearest to what it points at, so that arrows stay short and apart.
  const start = nearest(box, end);
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  if (length < 8) return null;
  // Stop short of the pin, so that the head does not hide it.
  const gap = found && !bracket ? 8 : 3;
  const ux = (end.x - start.x) / length;
  const uy = (end.y - start.y) / length;
  const tip = { x: end.x - ux * gap, y: end.y - uy * gap };
  return { bracket, start, tip, ux, uy };
}
