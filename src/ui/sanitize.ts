import { cleanDebug } from '../engine/debugger';
import type { BuiltinType, ChipDef, Circuit, Part, Wire } from '../engine/types';
import { cleanPanel, pianoPanel } from '../engine/panel';
import { cleanKeys } from './keys';

/**
 * Circuits come from files that other people made (a shared library, an extension) and from the browser's storage.
 * Everything that is drawn or simulated is checked here once, on the way in, so that a value of the wrong kind (a
 * string where a number goes, markup in a number) never reaches the code that builds SVG and HTML from it.
 */

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const CONTROLLERS = ['sh1106', 'ssd1309', 'ssd1305'];

/** Every built-in part type (a record, so that the compiler says when a type is missing here). */
const TYPES: Record<BuiltinType, true> = {
  and: true, or: true, not: true, nand: true, nor: true, xor: true, xnor: true, switch: true, button: true, clock: true, led: true, hex: true, probe: true,
  arduino: true, attiny85: true, pico: true, pot: true, matrix: true, servo: true, buzzer: true, oled: true, oledspi: true, oled1327: true, thermo: true,
  shift595: true, stepper: true, ranger: true, encoder: true, keypad: true, dht11: true, rtc: true, eeprom: true, lcd: true, note: true, frame: true,
  high: true, low: true, seg7: true,
};
const knownType = (type: string): boolean => (type.startsWith('chip:') ? type.length > 5 : Object.hasOwn(TYPES, type));
/** Positions and sizes stay within this: the biggest example reaches about 2000, and a part far beyond makes the page hang drawing its wires. */
const REACH = 20000;
/** The highest pin number a wire may have: the biggest part has a few dozen pins. */
const MAX_PIN = 9999;
/** How many of its inner screens a chip may show. */
const MAX_SCREENS = 16;
/** The fastest a clock may go, as the inspector allows. */
const MAX_FREQ = 1000;
const within = (v: number): number => Math.max(-REACH, Math.min(REACH, v));
/** Names that are not a program or sketch of the page's own: they belong to every object. */
const plainName = (name: string): boolean => !(name in Object.prototype);

/** A part with every field of the right kind, or null when it has no usable id and type. */
export function cleanPart(raw: unknown): Part | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || typeof raw.type !== 'string' || !knownType(raw.type)) return null;
  const part: Part = { id: raw.id, type: raw.type as Part['type'], x: finite(raw.x) ? within(raw.x) : 0, y: finite(raw.y) ? within(raw.y) : 0 };
  for (const key of ['delay', 'value', 'freq', 'rows', 'address', 'w', 'h'] as const) if (finite(raw[key])) part[key] = raw[key];
  if (part.freq !== undefined) {
    if (part.freq > 0) part.freq = Math.min(part.freq, MAX_FREQ);
    else delete part.freq;
  }
  for (const key of ['w', 'h'] as const) if (part[key] !== undefined) part[key] = Math.max(0, Math.min(part[key]!, REACH));
  for (const key of ['label', 'program', 'source', 'target', 'codeRef'] as const) if (typeof raw[key] === 'string' && (key === 'label' || key === 'source' || key === 'target' || plainName(raw[key]))) part[key] = raw[key];
  if (typeof raw.on === 'boolean') part.on = raw.on;
  const keys = cleanKeys(raw.keys, raw.type);
  if (keys) part.keys = keys;
  // Before panels could be designed, the piano was a name.
  const panel = raw.type === 'keypad' ? (cleanPanel(raw.panel) ?? (raw.look === 'piano' ? pianoPanel() : undefined)) : undefined;
  if (panel) part.panel = panel;
  if (Array.isArray(raw.screens) && raw.type.startsWith('chip:')) part.screens = raw.screens.filter((path): path is string => typeof path === 'string').slice(0, MAX_SCREENS);
  if (raw.paced === true && raw.type === 'clock') part.paced = true;
  if (Array.isArray(raw.code) && raw.code.every(finite)) part.code = raw.code;
  const debug = part.code && part.source !== undefined ? cleanDebug(raw.debug) : undefined;
  if (debug) part.debug = debug;
  if (typeof raw.controller === 'string' && CONTROLLERS.includes(raw.controller)) part.controller = raw.controller as Part['controller'];
  return part;
}

const pinNumber = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_PIN;

function cleanWire(raw: unknown): Wire | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !isObject(raw.from) || !isObject(raw.to)) return null;
  const { from, to } = raw;
  if (typeof from.part !== 'string' || typeof to.part !== 'string' || !pinNumber(from.pin) || !pinNumber(to.pin)) return null;
  const wire: Wire = { id: raw.id, from: { part: from.part, pin: from.pin }, to: { part: to.part, pin: to.pin } };
  if (typeof raw.bus === 'string') wire.bus = raw.bus;
  return wire;
}

/** A circuit without the parts and wires that cannot be read; null when it has no lists at all. */
export function cleanCircuit(raw: unknown): Circuit | null {
  if (!isObject(raw) || !Array.isArray(raw.parts) || !Array.isArray(raw.wires)) return null;
  const parts = raw.parts.map(cleanPart).filter((p): p is Part => p !== null);
  const ids = new Set(parts.map((p) => p.id));
  // A wire needs both of its parts: one that points at a part that is not there would stop the page on entering the chip.
  return { parts, wires: raw.wires.map(cleanWire).filter((w): w is Wire => w !== null && ids.has(w.from.part) && ids.has(w.to.part)) };
}

/** A chip with clean data, or null when it is not one. Old libraries keep loading: only unusable fields go. */
export function cleanChip(raw: unknown): ChipDef | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;
  const circuit = cleanCircuit(raw.circuit);
  if (!circuit) return null;
  const chip: ChipDef = { id: raw.id, name: raw.name, circuit };
  if (typeof raw.folder === 'string') chip.folder = raw.folder;
  const ports = raw.ports;
  const names = (v: unknown): string[] | null => (Array.isArray(v) && v.every((s) => typeof s === 'string') ? (v as string[]) : null);
  if (isObject(ports)) {
    const inputs = names(ports.inputs);
    const outputs = names(ports.outputs);
    if (inputs && outputs) chip.ports = { inputs, outputs };
  }
  return chip;
}
