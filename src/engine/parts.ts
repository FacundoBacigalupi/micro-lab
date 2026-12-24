import { modelOf } from './models';
import type { ChipDef, ChipResolver, Circuit, GateType, Part } from './types';

export interface Pins {
  inputs: string[];
  outputs: string[];
  /** Pins of a saved chip that were deleted: their place stays so that the pins after them keep their number, and nothing can be wired to them. */
  gaps?: { inputs: number[]; outputs: number[] };
}

export const GATES: Record<GateType, (inputs: number[]) => number> = {
  and: ([a, b]) => a & b,
  or: ([a, b]) => a | b,
  not: ([a]) => a ^ 1,
  nand: ([a, b]) => (a & b) ^ 1,
  nor: ([a, b]) => (a | b) ^ 1,
  xor: ([a, b]) => a ^ b,
  xnor: ([a, b]) => a ^ b ^ 1,
};

export function isGate(type: string): type is GateType {
  return type in GATES;
}

export function chipId(type: Part['type']): string | undefined {
  return type.startsWith('chip:') ? type.slice(5) : undefined;
}

/** What `ports` holds in the place of a pin that was deleted from a saved chip. */
export const GAP = '';

/**
 * The pins of a chip by number. Switches and buttons are inputs, LEDs are outputs. The order is the one the chip
 * fixes in `ports` (a pin that was deleted keeps its place as `null`), then the parts the order does not name, top
 * to bottom. A chip without `ports` is ordered by position alone.
 */
export function chipSlots(chip: ChipDef): { inputs: (Part | null)[]; outputs: (Part | null)[] } {
  const byPosition = (a: Part, b: Part) => a.y - b.y || a.x - b.x;
  const { parts } = chip.circuit;
  const slots = (list: Part[], order?: string[]): (Part | null)[] => {
    list.sort(byPosition);
    if (!order) return list;
    // Names in the order that no part has (parts removed before gaps were kept) take no place.
    const named = order.flatMap((id) => (id === GAP ? [null] : list.filter((p) => p.id === id).slice(0, 1)));
    return [...named, ...list.filter((p) => !order.includes(p.id))];
  };
  return {
    inputs: slots(parts.filter((p) => p.type === 'switch' || p.type === 'button'), chip.ports?.inputs),
    outputs: slots(parts.filter((p) => p.type === 'led'), chip.ports?.outputs),
  };
}

/** The parts inside a chip that act as its pins, in pin order, without the places left empty. */
export function chipPorts(chip: ChipDef): { inputs: Part[]; outputs: Part[] } {
  const { inputs, outputs } = chipSlots(chip);
  return { inputs: inputs.filter((p): p is Part => p !== null), outputs: outputs.filter((p): p is Part => p !== null) };
}

/**
 * The pin order to store when a chip is saved again. A pin that was deleted keeps its place as an empty one, so the
 * pins after it keep their number and the wires on them (in the circuits that use the chip) stay in place; new pins go last.
 */
export function pinOrderAfterSave(old: ChipDef | undefined, circuit: Circuit): ChipDef['ports'] {
  if (!old) return undefined;
  const now = chipPorts({ id: old.id, name: '', circuit });
  const order = (before: (Part | null)[], after: Part[]) => {
    const kept = before.map((p) => (p && after.some((q) => q.id === p.id) ? p.id : GAP));
    return [...kept, ...after.filter((p) => !kept.includes(p.id)).map((p) => p.id)];
  };
  const was = chipSlots(old);
  return { inputs: order(was.inputs, now.inputs), outputs: order(was.outputs, now.outputs) };
}

export function pinsOf(part: Part, resolve: ChipResolver): Pins {
  const mcu = modelOf(part.type);
  if (mcu) {
    const names = [...mcu.analog.map((n) => mcu.pinName(n, true)), ...(mcu.late ?? []).map((n) => mcu.pinName(n, false))];
    return { inputs: [...mcu.inputs.map((n) => mcu.pinName(n, false)), ...names], outputs: [...mcu.outputs.map((n) => mcu.pinName(n, false)), ...names] };
  }
  const id = chipId(part.type);
  if (id !== undefined) {
    const chip = resolve(id);
    if (!chip) return { inputs: [], outputs: [] };
    const slots = chipSlots(chip);
    const gaps = { inputs: [] as number[], outputs: [] as number[] };
    const names = (list: (Part | null)[], side: 'inputs' | 'outputs', prefix: string) =>
      list.map((p, i) => {
        if (p) return p.label || `${prefix}${i}`;
        gaps[side].push(i);
        return '';
      });
    const inputs = names(slots.inputs, 'inputs', 'in');
    const outputs = names(slots.outputs, 'outputs', 'out');
    return gaps.inputs.length || gaps.outputs.length ? { inputs, outputs, gaps } : { inputs, outputs };
  }
  switch (part.type) {
    case 'high':
    case 'low':
    case 'switch':
    case 'button':
    case 'clock':
    case 'pot':
      return { inputs: [], outputs: [''] };
    case 'led':
    case 'probe':
      return { inputs: [''], outputs: [] };
    case 'servo':
    case 'buzzer':
      return { inputs: ['SIG'], outputs: [] };
    case 'note':
    case 'frame':
      return { inputs: [], outputs: [] };
    case 'lcd':
      return { inputs: ['RS', 'E', 'D4', 'D5', 'D6', 'D7'], outputs: [] };
    case 'oled':
      return { inputs: ['SDA', 'SCL'], outputs: [] };
    case 'rtc':
      return { inputs: ['SDA', 'SCL'], outputs: ['SQW'] };
    case 'thermo':
      return { inputs: ['SDA', 'SCL', 'T'], outputs: [] };
    case 'ranger':
      return { inputs: ['TRIG', 'DIST'], outputs: ['ECHO'] };
    case 'dht11':
      return { inputs: ['DATA', 'TEMP', 'HUM'], outputs: [] };
    case 'keypad':
      return { inputs: ['C1', 'C2', 'C3', 'C4'], outputs: ['R1', 'R2', 'R3', 'R4'] };
    case 'encoder':
      return { inputs: [], outputs: ['A', 'B', 'SW'] };
    case 'stepper':
      return { inputs: ['IN1', 'IN2', 'IN3', 'IN4'], outputs: [] };
    case 'shift595':
      return { inputs: ['SER', 'SRCLK', 'RCLK', 'OE', 'SRCLR'], outputs: ['Q0', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q7S'] };
    case 'oled1327':
      return { inputs: ['SDA', 'SCL'], outputs: [] };
    case 'oledspi':
      return { inputs: ['CS', 'SCK', 'SI', 'DC', 'RES'], outputs: [] };
    case 'eeprom':
      return { inputs: ['CS', 'SCK', 'SI'], outputs: ['SO'] };
    case 'matrix':
      return { inputs: ['DIN', 'CS', 'CLK'], outputs: [] };
    case 'seg7':
      return { inputs: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], outputs: [] };
    case 'hex':
      return { inputs: ['8', '4', '2', '1'], outputs: [] };
    case 'not':
      return { inputs: [''], outputs: [''] };
    default:
      return { inputs: ['', ''], outputs: [''] };
  }
}

/** True if chip `id` is `target` or contains it at any depth. */
export function chipUses(id: string, target: string, resolve: ChipResolver, seen = new Set<string>()): boolean {
  if (id === target) return true;
  if (seen.has(id)) return false;
  seen.add(id);
  return (resolve(id)?.circuit.parts ?? []).some((part) => {
    const inner = chipId(part.type);
    return inner !== undefined && chipUses(inner, target, resolve, seen);
  });
}
