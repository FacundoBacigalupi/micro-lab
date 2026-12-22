import { chipId, chipPorts, isGate } from './parts';
import { Simulator } from './simulator';
import type { ChipResolver, Circuit } from './types';

/** A text in both languages of the interface. */
export interface Text {
  es: string;
  en: string;
}

export interface Challenge {
  id: string;
  title: Text;
  goal: Text;
  /** Names of the switches and of the LEDs, in the order the answer is checked. */
  inputs: string[];
  outputs: string[];
  /** The expected outputs for the inputs (bit 0 of `row` is the first input). */
  answer: (bits: number[]) => number[];
  /** Gates the circuit may use: without it any gate is fine. */
  only?: string[];
  group: 'nand' | 'table';
}

const bit = (value: boolean | number): number => (value ? 1 : 0);
const NAND_ONLY = ['nand'];

export const CHALLENGES: Challenge[] = [
  {
    id: 'nand-not', group: 'nand', only: NAND_ONLY, inputs: ['A'], outputs: ['Q'],
    title: { es: 'NOT con NAND', en: 'NOT from NAND' },
    goal: { es: 'Armá un inversor usando solo compuertas NAND.', en: 'Build an inverter using only NAND gates.' },
    answer: ([a]) => [a ^ 1],
  },
  {
    id: 'nand-and', group: 'nand', only: NAND_ONLY, inputs: ['A', 'B'], outputs: ['Q'],
    title: { es: 'AND con NAND', en: 'AND from NAND' },
    goal: { es: 'Armá una AND usando solo NAND.', en: 'Build an AND using only NAND gates.' },
    answer: ([a, b]) => [a & b],
  },
  {
    id: 'nand-or', group: 'nand', only: NAND_ONLY, inputs: ['A', 'B'], outputs: ['Q'],
    title: { es: 'OR con NAND', en: 'OR from NAND' },
    goal: { es: 'Armá una OR usando solo NAND.', en: 'Build an OR using only NAND gates.' },
    answer: ([a, b]) => [a | b],
  },
  {
    id: 'nand-nor', group: 'nand', only: NAND_ONLY, inputs: ['A', 'B'], outputs: ['Q'],
    title: { es: 'NOR con NAND', en: 'NOR from NAND' },
    goal: { es: 'Armá una NOR usando solo NAND.', en: 'Build a NOR using only NAND gates.' },
    answer: ([a, b]) => [(a | b) ^ 1],
  },
  {
    id: 'nand-xor', group: 'nand', only: NAND_ONLY, inputs: ['A', 'B'], outputs: ['Q'],
    title: { es: 'XOR con NAND', en: 'XOR from NAND' },
    goal: { es: 'Armá una XOR usando solo NAND (alcanzan cuatro).', en: 'Build an XOR using only NAND gates (four are enough).' },
    answer: ([a, b]) => [a ^ b],
  },
  {
    id: 'nand-half-adder', group: 'nand', only: NAND_ONLY, inputs: ['A', 'B'], outputs: ['SUM', 'CARRY'],
    title: { es: 'Semisumador con NAND', en: 'Half adder from NAND' },
    goal: { es: 'Sumá dos bits: SUM arriba y CARRY abajo, solo con NAND.', en: 'Add two bits: SUM on top and CARRY below, with NAND only.' },
    answer: ([a, b]) => [a ^ b, a & b],
  },
  {
    id: 'nand-full-adder', group: 'nand', only: NAND_ONLY, inputs: ['A', 'B', 'CIN'], outputs: ['SUM', 'COUT'],
    title: { es: 'Sumador completo con NAND', en: 'Full adder from NAND' },
    goal: { es: 'Sumá tres bits (A, B y el acarreo de entrada), solo con NAND.', en: 'Add three bits (A, B and the carry in), with NAND only.' },
    answer: ([a, b, c]) => [a ^ b ^ c, (a & b) | (c & (a ^ b))],
  },
  {
    id: 'mux2', group: 'table', inputs: ['A', 'B', 'S'], outputs: ['Q'],
    title: { es: 'Multiplexor de 2', en: '2-way multiplexer' },
    goal: { es: 'Q es A cuando S está apagado y B cuando S está encendido.', en: 'Q is A when S is off and B when S is on.' },
    answer: ([a, b, s]) => [s ? b : a],
  },
  {
    id: 'majority', group: 'table', inputs: ['A', 'B', 'C'], outputs: ['Q'],
    title: { es: 'Mayoría', en: 'Majority' },
    goal: { es: 'Q se enciende cuando al menos dos de las tres entradas están encendidas.', en: 'Q turns on when at least two of the three inputs are on.' },
    answer: ([a, b, c]) => [bit(a + b + c >= 2)],
  },
  {
    id: 'parity', group: 'table', inputs: ['A', 'B', 'C'], outputs: ['Q'],
    title: { es: 'Paridad', en: 'Parity' },
    goal: { es: 'Q se enciende cuando hay una cantidad impar de entradas encendidas.', en: 'Q turns on when an odd number of inputs are on.' },
    answer: ([a, b, c]) => [a ^ b ^ c],
  },
  {
    id: 'greater', group: 'table', inputs: ['A', 'B'], outputs: ['A>B', 'A=B'],
    title: { es: 'Comparador', en: 'Comparator' },
    goal: { es: 'La primera salida se enciende si A es mayor que B; la segunda si son iguales.', en: 'The first output turns on if A is greater than B; the second if they are equal.' },
    answer: ([a, b]) => [bit(a > b), bit(a === b)],
  },
  {
    id: 'decoder', group: 'table', inputs: ['A1', 'A0'], outputs: ['Y0', 'Y1', 'Y2', 'Y3'],
    title: { es: 'Decodificador 2 a 4', en: '2-to-4 decoder' },
    goal: { es: 'Se enciende solo la salida cuyo número es el que forman las entradas (A1 es el bit alto).', en: 'Only the output whose number the inputs form turns on (A1 is the high bit).' },
    answer: ([a1, a0]) => [0, 1, 2, 3].map((n) => bit(n === a1 * 2 + a0)),
  },
];

export interface Verdict {
  ok: boolean;
  /** What is wrong, as a code the interface turns into text. */
  problem?: 'inputs' | 'outputs' | 'parts' | 'wrong';
  /** Details: counts for pin problems, the part type that is not allowed, or the failing row. */
  expected?: number;
  found?: number;
  type?: string;
  row?: { inputs: number[]; expected: number[]; got: number[] };
}

/** The gate types used by `circuit` and by the chips inside it, at any depth. */
function typesUsed(circuit: Circuit, resolve: ChipResolver, seen = new Set<string>()): Set<string> {
  const found = new Set<string>();
  for (const part of circuit.parts) {
    const id = chipId(part.type);
    if (id === undefined) {
      if (isGate(part.type)) found.add(part.type);
    } else if (!seen.has(id)) {
      seen.add(id);
      const chip = resolve(id);
      if (chip) typesUsed(chip.circuit, resolve, seen).forEach((type) => found.add(type));
    }
  }
  return found;
}

/** Tries the circuit with every combination of inputs and compares it with the challenge. */
export function check(challenge: Challenge, circuit: Circuit, resolve: ChipResolver): Verdict {
  const ports = chipPorts({ id: '', name: '', circuit });
  if (ports.inputs.length !== challenge.inputs.length) return { ok: false, problem: 'inputs', expected: challenge.inputs.length, found: ports.inputs.length };
  if (ports.outputs.length !== challenge.outputs.length) return { ok: false, problem: 'outputs', expected: challenge.outputs.length, found: ports.outputs.length };
  if (challenge.only) {
    const extra = [...typesUsed(circuit, resolve)].find((type) => !challenge.only!.includes(type));
    if (extra) return { ok: false, problem: 'parts', type: extra };
  }
  const sim = new Simulator(structuredClone(circuit), resolve);
  const n = challenge.inputs.length;
  for (let row = 0; row < 1 << n; row++) {
    const inputs = challenge.inputs.map((_, i) => (row >> (n - 1 - i)) & 1);
    ports.inputs.forEach((part, i) => sim.setSource(part.id, !!inputs[i]));
    sim.advance(50);
    const got = ports.outputs.map((part) => sim.pin(part.id, 'i', 0));
    const expected = challenge.answer(inputs);
    if (got.some((value, i) => value !== expected[i])) return { ok: false, problem: 'wrong', row: { inputs, expected, got } };
  }
  return { ok: true };
}
