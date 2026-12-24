import type { ChipDef, Circuit, Part, Wire } from '../engine/types';

/**
 * Circuits come from files that other people made (a shared library, an extension) and from the browser's storage.
 * Everything that is drawn or simulated is checked here once, on the way in, so that a value of the wrong kind (a
 * string where a number goes, markup in a number) never reaches the code that builds SVG and HTML from it.
 */

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const CONTROLLERS = ['sh1106', 'ssd1309', 'ssd1305'];

/** A part with every field of the right kind, or null when it has no usable id and type. */
export function cleanPart(raw: unknown): Part | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || typeof raw.type !== 'string') return null;
  const part: Part = { id: raw.id, type: raw.type as Part['type'], x: finite(raw.x) ? raw.x : 0, y: finite(raw.y) ? raw.y : 0 };
  for (const key of ['delay', 'value', 'freq', 'rows', 'address', 'w', 'h'] as const) if (finite(raw[key])) part[key] = raw[key];
  for (const key of ['label', 'program', 'source', 'target', 'codeRef'] as const) if (typeof raw[key] === 'string') part[key] = raw[key];
  if (typeof raw.on === 'boolean') part.on = raw.on;
  if (Array.isArray(raw.code) && raw.code.every(finite)) part.code = raw.code;
  if (typeof raw.controller === 'string' && CONTROLLERS.includes(raw.controller)) part.controller = raw.controller as Part['controller'];
  return part;
}

function cleanWire(raw: unknown): Wire | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !isObject(raw.from) || !isObject(raw.to)) return null;
  const { from, to } = raw;
  if (typeof from.part !== 'string' || typeof to.part !== 'string' || !finite(from.pin) || !finite(to.pin)) return null;
  const wire: Wire = { id: raw.id, from: { part: from.part, pin: from.pin }, to: { part: to.part, pin: to.pin } };
  if (typeof raw.bus === 'string') wire.bus = raw.bus;
  return wire;
}

/** A circuit without the parts and wires that cannot be read; null when it has no lists at all. */
export function cleanCircuit(raw: unknown): Circuit | null {
  if (!isObject(raw) || !Array.isArray(raw.parts) || !Array.isArray(raw.wires)) return null;
  return { parts: raw.parts.map(cleanPart).filter((p): p is Part => p !== null), wires: raw.wires.map(cleanWire).filter((w): w is Wire => w !== null) };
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
