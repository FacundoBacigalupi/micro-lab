import { modelOf } from './models';
import type { ChipDef, ChipResolver, GateType, Part } from './types';

export interface Pins {
  inputs: string[];
  outputs: string[];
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

/**
 * The parts inside a chip that act as its pins, in pin order:
 * switches and buttons are inputs, LEDs are outputs, sorted top to bottom
 * unless the chip fixes its own order.
 */
export function chipPorts(chip: ChipDef): { inputs: Part[]; outputs: Part[] } {
  const byPosition = (a: Part, b: Part) => a.y - b.y || a.x - b.x;
  const { parts } = chip.circuit;
  const ordered = (list: Part[], order?: string[]) => {
    list.sort(byPosition);
    return order ? list.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)) : list;
  };
  return {
    inputs: ordered(parts.filter((p) => p.type === 'switch' || p.type === 'button'), chip.ports?.inputs),
    outputs: ordered(parts.filter((p) => p.type === 'led'), chip.ports?.outputs),
  };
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
    const ports = chipPorts(chip);
    return {
      inputs: ports.inputs.map((p, i) => p.label || `in${i}`),
      outputs: ports.outputs.map((p, i) => p.label || `out${i}`),
    };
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
