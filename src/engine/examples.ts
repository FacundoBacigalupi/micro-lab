import { applyNotes } from './notes';
import { parseHex } from './programs';
import sketches from './sketches.json';
import type { BuiltinType, ChipDef, Circuit, Part } from './types';

/** `'part'` or `['part', outputPin]`. */
type Ref = string | [string, number];

/** How tall the parts that are taller than a gate are, so that the automatic layout leaves room for them. */
const TALL: Partial<Record<BuiltinType, number>> = { arduino: 280, oled: 170, oledspi: 170, eeprom: 120, thermo: 120, rtc: 90, lcd: 160, matrix: 160, servo: 100, buzzer: 80, hex: 100, seg7: 150 };

/**
 * Small builder for the built-in library: list the parts with what feeds each
 * input, and the layout is computed from the depth of every part.
 */
export function chip(id: string, name: string, parts: [string, BuiltinType | `chip:${string}`, ...Ref[]][]): ChipDef {
  const circuit: Circuit = { parts: [], wires: [] };
  const inputs = new Map(parts.map(([key, , ...refs]) => [key, refs.map((r) => (Array.isArray(r) ? r : ([r, 0] as const)))]));
  const depth = new Map<string, number>();
  const visit = (key: string, path: Set<string>): number => {
    const known = depth.get(key);
    if (known !== undefined) return known;
    path.add(key);
    let d = 0;
    // Feedback loops are skipped so that latches get a finite depth.
    for (const [from] of inputs.get(key) ?? []) if (!path.has(from)) d = Math.max(d, visit(from, path) + 1);
    path.delete(key);
    depth.set(key, d);
    return d;
  };
  parts.forEach(([key]) => visit(key, new Set()));
  const last = Math.max(...depth.values());
  // Next free y in each column; parts with more inputs take more room.
  const bottoms = new Map<number, number>();
  for (const [key, type, ...refs] of parts) {
    const column = type === 'led' || type === 'hex' || type === 'probe' ? last : depth.get(key)!;
    const y = bottoms.get(column) ?? 40;
    bottoms.set(column, y + Math.max(60, (TALL as Record<string, number | undefined>)[type] ?? 0, refs.length * 20 + 20) + 40);
    const part: Part = { id: key, type, x: 60 + column * 180, y };
    if (type === 'switch' || type === 'button' || type === 'led' || type === 'clock' || type === 'probe' || type === 'pot') part.label = key;
    circuit.parts.push(part);
    inputs.get(key)!.forEach(([from, pin], i) => {
      circuit.wires.push({ id: `${key}.${i}`, from: { part: from, pin }, to: { part: key, pin: i } });
    });
  }
  const keys = (...types: string[]) => parts.filter(([, type]) => types.includes(type)).map(([key]) => key);
  return { id, name, circuit, ports: { inputs: keys('switch', 'button'), outputs: keys('led') } };
}

/** Replaces the automatic layout; used to draw multi-bit circuits one bit per row. */
function place(def: ChipDef, positions: Record<string, [number, number]>): void {
  for (const part of def.circuit.parts) {
    const at = positions[part.id];
    if (at) [part.x, part.y] = at;
  }
}

/** Positions for the parts of bit 0 to 3, `pitch` apart. */
function rows(pitch: number, columns: Record<string, [number, number]>): Record<string, [number, number]> {
  const entries = [0, 1, 2, 3].flatMap((i) =>
    Object.entries(columns).map(([prefix, [x, y]]) => [prefix + i, [x, y + i * pitch] as [number, number]] as const),
  );
  return Object.fromEntries(entries);
}

const halfAdder = chip('ex-half-adder', 'Medio sumador', [
  ['A', 'switch'],
  ['B', 'switch'],
  ['x', 'xor', 'A', 'B'],
  ['a', 'and', 'A', 'B'],
  ['S', 'led', 'x'],
  ['C', 'led', 'a'],
]);

const fullAdder = chip('ex-full-adder', 'Sumador completo', [
  ['A', 'switch'],
  ['B', 'switch'],
  ['Cin', 'switch'],
  ['h1', 'chip:ex-half-adder', 'A', 'B'],
  ['h2', 'chip:ex-half-adder', 'h1', 'Cin'],
  ['o', 'or', ['h1', 1], ['h2', 1]],
  ['S', 'led', 'h2'],
  ['Cout', 'led', 'o'],
]);

const adder4 = chip('ex-adder-4', 'Sumador de 4 bits', [
  ['A0', 'switch'],
  ['A1', 'switch'],
  ['A2', 'switch'],
  ['A3', 'switch'],
  ['B0', 'switch'],
  ['B1', 'switch'],
  ['B2', 'switch'],
  ['B3', 'switch'],
  ['Cin', 'switch'],
  ['f0', 'chip:ex-full-adder', 'A0', 'B0', 'Cin'],
  ['f1', 'chip:ex-full-adder', 'A1', 'B1', ['f0', 1]],
  ['f2', 'chip:ex-full-adder', 'A2', 'B2', ['f1', 1]],
  ['f3', 'chip:ex-full-adder', 'A3', 'B3', ['f2', 1]],
  ['S0', 'led', 'f0'],
  ['S1', 'led', 'f1'],
  ['S2', 'led', 'f2'],
  ['S3', 'led', 'f3'],
  ['Cout', 'led', ['f3', 1]],
]);

// In both latches the inverted gate is listed first so that Q powers on at 0.
const srLatch = chip('ex-sr-latch', 'Latch SR', [
  ['S', 'button'],
  ['R', 'button'],
  ['nq', 'nor', 'S', 'q'],
  ['q', 'nor', 'R', 'nq'],
  ['Q', 'led', 'q'],
  ['!Q', 'led', 'nq'],
]);

const dLatch = chip('ex-d-latch', 'Latch D', [
  ['D', 'switch'],
  ['E', 'switch'],
  ['s', 'nand', 'D', 'E'],
  ['r', 'nand', 's', 'E'],
  ['nq', 'nand', 'r', 'q'],
  ['q', 'nand', 's', 'nq'],
  ['Q', 'led', 'q'],
  ['!Q', 'led', 'nq'],
]);

const dFlipFlop = chip('ex-d-flip-flop', 'Flip-flop D', [
  ['D', 'switch'],
  ['CLK', 'switch'],
  ['n', 'not', 'CLK'],
  ['master', 'chip:ex-d-latch', 'D', 'n'],
  ['slave', 'chip:ex-d-latch', 'master', 'CLK'],
  ['Q', 'led', 'slave'],
  ['!Q', 'led', ['slave', 1]],
]);

const register4 = chip('ex-register-4', 'Registro de 4 bits', [
  ['D0', 'switch'],
  ['D1', 'switch'],
  ['D2', 'switch'],
  ['D3', 'switch'],
  ['CLK', 'switch'],
  ['f0', 'chip:ex-d-flip-flop', 'D0', 'CLK'],
  ['f1', 'chip:ex-d-flip-flop', 'D1', 'CLK'],
  ['f2', 'chip:ex-d-flip-flop', 'D2', 'CLK'],
  ['f3', 'chip:ex-d-flip-flop', 'D3', 'CLK'],
  ['Q0', 'led', 'f0'],
  ['Q1', 'led', 'f1'],
  ['Q2', 'led', 'f2'],
  ['Q3', 'led', 'f3'],
]);

// Data enters at IN and moves one flip-flop along on every rising clock edge.
const shift4 = chip('ex-shift-4', 'Registro de desplazamiento', [
  ['IN', 'switch'],
  ['CLK', 'button'],
  ['f0', 'chip:ex-d-flip-flop', 'IN', 'CLK'],
  ['f1', 'chip:ex-d-flip-flop', 'f0', 'CLK'],
  ['f2', 'chip:ex-d-flip-flop', 'f1', 'CLK'],
  ['f3', 'chip:ex-d-flip-flop', 'f2', 'CLK'],
  ['Q0', 'led', 'f0'],
  ['Q1', 'led', 'f1'],
  ['Q2', 'led', 'f2'],
  ['Q3', 'led', 'f3'],
]);

place(shift4, {
  IN: [40, 60], CLK: [40, 160],
  f0: [160, 40], f1: [340, 40], f2: [520, 40], f3: [700, 40],
  Q0: [200, 200], Q1: [380, 200], Q2: [560, 200], Q3: [740, 200],
});

// Ripple counter: each stage toggles when the previous one falls.
const counter4 = chip('ex-counter-4', 'Contador de 4 bits', [
  ['CLK', 'clock'],
  ['f0', 'chip:ex-d-flip-flop', ['f0', 1], 'CLK'],
  ['f1', 'chip:ex-d-flip-flop', ['f1', 1], ['f0', 1]],
  ['f2', 'chip:ex-d-flip-flop', ['f2', 1], ['f1', 1]],
  ['f3', 'chip:ex-d-flip-flop', ['f3', 1], ['f2', 1]],
  ['Q3', 'led', 'f3'],
  ['Q2', 'led', 'f2'],
  ['Q1', 'led', 'f1'],
  ['Q0', 'led', 'f0'],
  // The bits settle one after another; a register copies them when the clock falls, so the display is steady.
  ['nclk', 'not', 'CLK'],
  ['shown', 'chip:ex-register-4', 'f0', 'f1', 'f2', 'f3', 'nclk'],
  ['hex', 'hex', ['shown', 3], ['shown', 2], ['shown', 1], ['shown', 0]],
]);

// The same counter, with probes to watch each bit halve the frequency.
const waves = chip('ex-waves', 'Ondas del contador', [
  ['CLK', 'clock'],
  ['f0', 'chip:ex-d-flip-flop', ['f0', 1], 'CLK'],
  ['f1', 'chip:ex-d-flip-flop', ['f1', 1], ['f0', 1]],
  ['f2', 'chip:ex-d-flip-flop', ['f2', 1], ['f1', 1]],
  ['reloj', 'probe', 'CLK'],
  ['Q0', 'probe', 'f0'],
  ['Q1', 'probe', 'f1'],
  ['Q2', 'probe', 'f2'],
]);

/**
 * A read-only memory of eight words of five bits (an operation bit and four of data), made of gates:
 * the address is decoded into eight lines and each output is the OR of the lines whose word has that bit.
 */
function rom(id: string, name: string, words: number[]): ChipDef {
  const parts: [string, BuiltinType | `chip:${string}`, ...Ref[]][] = [
    ['A0', 'switch'],
    ['A1', 'switch'],
    ['A2', 'switch'],
    ['n0', 'not', 'A0'],
    ['n1', 'not', 'A1'],
    ['n2', 'not', 'A2'],
  ];
  for (let a = 0; a < 8; a++) {
    const bit = (i: number) => (((a >> i) & 1) === 1 ? `A${i}` : `n${i}`);
    parts.push([`l${a}`, 'and', bit(0), bit(1)], [`w${a}`, 'and', `l${a}`, bit(2)]);
  }
  // Bit 4 of a word is the operation; bits 0 to 3 are the data.
  const outputs: [string, number][] = [['op', 4], ['D0', 0], ['D1', 1], ['D2', 2], ['D3', 3]];
  for (const [name, bit] of outputs) {
    const lines = [...Array(8).keys()].filter((a) => ((words[a] ?? 0) >> bit) & 1).map((a) => `w${a}`);
    if (!lines.length) parts.push([`${name}-low`, 'low']);
    // The lines are joined in pairs, level by level (a tree, not a chain), so that the circuit stays narrow.
    let level = lines;
    let n = 0;
    while (level.length > 1) {
      const next: string[] = [];
      for (let i = 0; i < level.length; i += 2) {
        if (i + 1 === level.length) next.push(level[i]);
        else {
          parts.push([`${name}-or${n}`, 'or', level[i], level[i + 1]]);
          next.push(`${name}-or${n++}`);
        }
      }
      level = next;
    }
    parts.push([name, 'led', !lines.length ? `${name}-low` : level[0]]);
  }
  return chip(id, name, parts);
}

// Words are (operation << 4) | data: operation 0 loads the data into the accumulator and 1 adds it.
const programMemory = rom('ex-rom-8', 'Memoria de programa', [0x01, 0x13, 0x13, 0x13, 0x13, 0x13, 0x13, 0x13]);

// A computer of the smallest kind: a counter points at a word of the program, the word says whether to
// load or add, and the accumulator keeps the result. The counter moves when the clock falls and the
// accumulator takes its value when it rises, so the word is steady when it is used.
const cpu = chip('ex-cpu', 'Computador mínimo', [
  ['CLK', 'clock'],
  ['nclk', 'not', 'CLK'],
  ['p0', 'chip:ex-d-flip-flop', ['p0', 1], 'nclk'],
  ['p1', 'chip:ex-d-flip-flop', ['p1', 1], ['p0', 1]],
  ['p2', 'chip:ex-d-flip-flop', ['p2', 1], ['p1', 1]],
  ['rom', 'chip:ex-rom-8', 'p0', 'p1', 'p2'],
  ['a0', 'and', ['acc', 0], ['rom', 0]],
  ['a1', 'and', ['acc', 1], ['rom', 0]],
  ['a2', 'and', ['acc', 2], ['rom', 0]],
  ['a3', 'and', ['acc', 3], ['rom', 0]],
  ['zero', 'low'],
  ['add', 'chip:ex-adder-4', 'a0', 'a1', 'a2', 'a3', ['rom', 1], ['rom', 2], ['rom', 3], ['rom', 4], 'zero'],
  ['acc', 'chip:ex-register-4', ['add', 0], ['add', 1], ['add', 2], ['add', 3], 'CLK'],
  // The display shows what a register copied when the clock fell, when everything has settled.
  ['shown', 'chip:ex-register-4', ['acc', 0], ['acc', 1], ['acc', 2], ['acc', 3], 'nclk'],
  ['hex', 'hex', ['shown', 3], ['shown', 2], ['shown', 1], ['shown', 0]],
  ['ADD', 'led', ['rom', 0]],
  ['PC0', 'led', 'p0'],
  ['PC1', 'led', 'p1'],
  ['PC2', 'led', 'p2'],
]);

/**
 * A computer with jumps. A word has two bits of operation and four of data: 00 loads the number into the accumulator,
 * 01 adds it, 10 jumps to that address and 11 jumps only if the accumulator is not zero. The program is the 4 × 6
 * switches of the memory: change them while it runs. The program counter loads an address instead of counting when
 * the word is a jump that is taken.
 */
const WORD_BITS = ['o1', 'o0', 'd3', 'd2', 'd1', 'd0'];
/** A countdown from 5 that starts again when it reaches 0: load 5, add 15 (which is -1), repeat while not zero, start over. */
const COUNTDOWN = [0b000101, 0b011111, 0b110001, 0b100000];
const cpuJump = (() => {
  const parts: [string, BuiltinType | `chip:${string}`, ...Ref[]][] = [['CLK', 'clock'], ['nclk', 'not', 'CLK']];
  // The program: a switch for each bit of each word.
  for (let a = 0; a < 4; a++) for (const k of WORD_BITS) parts.push([`s${a}${k}`, 'switch']);
  // Which word the counter points at: each line is 1 for one address only.
  for (const i of [0, 1]) parts.push([`q${i}`, 'not', `p${i}`]);
  for (let a = 0; a < 4; a++) {
    parts.push([`w${a}`, 'and', (a & 1) === 1 ? 'p0' : 'q0', (a & 2) === 2 ? 'p1' : 'q1']);
    for (const k of WORD_BITS) parts.push([`m${a}${k}`, 'and', `w${a}`, `s${a}${k}`]);
  }
  // Each bit of the word that is read is the OR of the four words.
  for (const k of WORD_BITS) {
    parts.push([`r${k}1`, 'or', `m0${k}`, `m1${k}`], [`r${k}2`, 'or', `r${k}1`, `m2${k}`], [`r${k}3`, 'or', `r${k}2`, `m3${k}`]);
  }
  const rom = (k: string) => `r${k}3`;
  // The accumulator: a jump leaves it as it is (its operand is zeroed), and a load zeroes what it held.
  parts.push(['nop1', 'not', rom('o1')], ['addm', 'or', rom('o0'), rom('o1')]);
  for (const i of [0, 1, 2, 3]) parts.push([`A${i}`, 'and', ['acc', i], 'addm'], [`B${i}`, 'and', rom(`d${i}`), 'nop1']);
  parts.push(
    ['zero', 'low'],
    ['add', 'chip:ex-adder-4', 'A0', 'A1', 'A2', 'A3', 'B0', 'B1', 'B2', 'B3', 'zero'],
    ['acc', 'chip:ex-register-4', ['add', 0], ['add', 1], ['add', 2], ['add', 3], 'CLK'],
    ['shown', 'chip:ex-register-4', ['acc', 0], ['acc', 1], ['acc', 2], ['acc', 3], 'nclk'],
    ['hex', 'hex', ['shown', 3], ['shown', 2], ['shown', 1], ['shown', 0]],
  );
  // Is the accumulator not zero, and is the jump taken (always for 10, only if not zero for 11).
  parts.push(
    ['nz0', 'or', ['acc', 0], ['acc', 1]],
    ['nz1', 'or', ['acc', 2], ['acc', 3]],
    ['nz', 'or', 'nz0', 'nz1'],
    ['nop0', 'not', rom('o0')],
    ['cond', 'or', 'nop0', 'nz'],
    ['take', 'and', rom('o1'), 'cond'],
    ['ntake', 'not', 'take'],
  );
  // The next address: the counter plus one, or the address of the word when the jump is taken.
  parts.push(
    ['inc1', 'xor', 'p1', 'p0'],
    ['k0', 'and', 'ntake', 'q0'],
    ['k1', 'and', 'ntake', 'inc1'],
  );
  for (const i of [0, 1]) {
    parts.push([`j${i}`, 'and', 'take', rom(`d${i}`)], [`n${i}`, 'or', `j${i}`, `k${i}`]);
    parts.push([`p${i}`, 'chip:ex-d-flip-flop', `n${i}`, 'nclk']);
  }
  parts.push(['PC0', 'led', 'p0'], ['PC1', 'led', 'p1'], ['JUMP', 'led', 'take']);
  const def = chip('ex-cpu-jump', 'Computador con saltos', parts);
  for (const part of def.circuit.parts) {
    const word = /^s(\d)(o1|o0|d3|d2|d1|d0)$/.exec(part.id);
    if (!word) continue;
    part.label = `${word[1]} ${word[2]}`;
    part.on = ((COUNTDOWN[Number(word[1])] >> (5 - WORD_BITS.indexOf(word[2]))) & 1) === 1;
  }
  const at: Record<string, [number, number]> = {
    CLK: [60, 520], nclk: [60, 600], q0: [200, 520], q1: [200, 580],
    nop1: [820, 100], addm: [820, 160], A0: [980, 60], A1: [980, 120], A2: [980, 180], A3: [980, 240],
    B0: [980, 300], B1: [980, 360], B2: [980, 420], B3: [980, 480], zero: [980, 540],
    add: [1140, 200], acc: [1320, 200], shown: [1500, 200], hex: [1680, 200],
    nz0: [820, 600], nz1: [820, 660], nz: [980, 630], nop0: [820, 720], cond: [980, 720], take: [1140, 720], ntake: [1300, 720],
    inc1: [380, 600], k0: [1460, 560], k1: [1460, 620], j0: [1460, 680], j1: [1460, 740], n0: [1620, 560], n1: [1620, 620],
    p0: [1780, 560], p1: [1780, 660], PC0: [1960, 560], PC1: [1960, 620], JUMP: [1460, 800],
  };
  for (let a = 0; a < 4; a++) {
    WORD_BITS.forEach((k, j) => {
      at[`s${a}${k}`] = [60 + j * 70, 60 + a * 60];
      at[`m${a}${k}`] = [600 + j * 90, 60 + a * 60];
    });
    at[`w${a}`] = [490, 60 + a * 60];
  }
  WORD_BITS.forEach((k, j) => {
    for (let a = 1; a < 4; a++) at[`r${k}${a}`] = [600 + j * 90, 300 + a * 60];
  });
  // The program memory is spread out so that a wire can pass between two gates: the rest moves to the right.
  for (const [id, spot] of Object.entries(at)) if (!/^([smw]\d|r(o1|o0|d\d)\d)/.test(id) && spot[0] >= 800) spot[0] += 380;
  place(def, at);
  return def;
})();


/**
 * Operations of the computer with memory (the first three bits of a word; the other four are a number, which is also a
 * memory address with its last two bits and a jump address with its last three).
 */
const OPS = { load: 0b000, add: 0b001, store: 0b010, addm: 0b011, jump: 0b100, jnz: 0b101 } as const;
const word = (op: keyof typeof OPS, data = 0) => (OPS[op] << 4) | data;
/**
 * The program of the computer with memory: it keeps 3 and 7 in the first two words of memory, adds them to 10 and 17 (which
 * wraps to 1 in 4 bits), keeps that in the third and starts over.
 */
const PROGRAM_RAM = [word('load', 3), word('store', 0), word('add', 4), word('store', 1), word('addm', 0), word('addm', 1), word('store', 2), word('jump', 0)];

/**
 * A computer with a memory: eight words of program, four words of RAM and an accumulator. LOAD puts a number in the
 * accumulator, ADD adds one, STORE copies the accumulator to a word of RAM, ADDM adds a word of RAM, JUMP and JNZ (jump if
 * the accumulator is not zero) change the program counter. The clock rises: the accumulator and the RAM take a value.
 * It falls: the counter moves. So the word of the program is steady when it is used.
 */
/** The bits of a word of the program, from the first. */
const BITS = ['o2', 'o1', 'o0', 'd3', 'd2', 'd1', 'd0'];
const cpuRam = (() => {
  const parts: [string, BuiltinType | `chip:${string}`, ...Ref[]][] = [['CLK', 'clock'], ['nclk', 'not', 'CLK']];
  // The program: a switch for each bit of each word. The counter is decoded into eight lines (one for each word) and each
  // bit that is read is the OR of the eight words, each one through an AND with its line.
  for (let a = 0; a < 8; a++) for (const k of BITS) parts.push([`s${a}${k}`, 'switch']);
  for (let i = 0; i < 3; i++) parts.push([`pn${i}`, 'not', `p${i}`]);
  for (let a = 0; a < 8; a++) {
    const bit = (i: number) => (((a >> i) & 1) === 1 ? `p${i}` : `pn${i}`);
    parts.push([`l${a}`, 'and', bit(0), bit(1)], [`w${a}`, 'and', `l${a}`, bit(2)]);
    for (const k of BITS) parts.push([`m${a}${k}`, 'and', `w${a}`, `s${a}${k}`]);
  }
  for (const k of BITS) {
    parts.push([`r${k}1`, 'or', `m0${k}`, `m1${k}`]);
    for (let a = 2; a < 8; a++) parts.push([`r${k}${a}`, 'or', `r${k}${a - 1}`, `m${a}${k}`]);
  }
  const o2 = 'ro27', o1 = 'ro17', o0 = 'ro07';
  const d = [0, 1, 2, 3].map((i) => `rd${i}7`); // d[i] is data bit i
  parts.push(
    ['no2', 'not', o2], ['no1', 'not', o1], ['no0', 'not', o0],
    // Everything but LOAD keeps the accumulator.
    ['keep0', 'or', o2, o1], ['keep', 'or', 'keep0', o0],
    // A number is added by LOAD and ADD; a word of RAM by ADDM.
    ['imm', 'and', 'no2', 'no1'],
    ['m0', 'and', 'no2', o1], ['mem', 'and', 'm0', o0],
    ['st0', 'and', 'no2', o1], ['store', 'and', 'st0', 'no0'],
    ['nz0', 'or', ['acc', 0], ['acc', 1]], ['nz1', 'or', ['acc', 2], ['acc', 3]], ['nz', 'or', 'nz0', 'nz1'],
    ['cond', 'or', 'no0', 'nz'], ['take', 'and', o2, 'cond'], ['ntake', 'not', 'take'],
  );
  // The RAM: a register for each word, which takes the accumulator when the clock rises and the word is the one stored.
  const slot = (i: number) => [i & 1 ? d[0] : 'nd0', i & 2 ? d[1] : 'nd1'] as Ref[];
  parts.push(['nd0', 'not', d[0]], ['nd1', 'not', d[1]]);
  for (let i = 0; i < 4; i++) {
    parts.push([`sel${i}`, 'and', ...slot(i)], [`we${i}`, 'and', `sel${i}`, 'store'], [`g${i}`, 'and', `we${i}`, 'CLK']);
    parts.push([`ram${i}`, 'chip:ex-register-4', ['acc', 0], ['acc', 1], ['acc', 2], ['acc', 3], `g${i}`]);
  }
  // The word read: a multiplexer for each bit of the four words.
  for (let b = 0; b < 4; b++) parts.push([`rm${b}`, 'chip:ex-mux-4', ['ram0', b], ['ram1', b], ['ram2', b], ['ram3', b], d[0], d[1]]);
  // The adder: the accumulator (unless LOAD) plus a number or a word of RAM (or nothing).
  for (let b = 0; b < 4; b++) {
    parts.push([`A${b}`, 'and', ['acc', b], 'keep'], [`I${b}`, 'and', d[b], 'imm'], [`M${b}`, 'and', `rm${b}`, 'mem'], [`B${b}`, 'or', `I${b}`, `M${b}`]);
  }
  parts.push(
    ['zero', 'low'],
    ['add', 'chip:ex-adder-4', 'A0', 'A1', 'A2', 'A3', 'B0', 'B1', 'B2', 'B3', 'zero'],
    ['acc', 'chip:ex-register-4', ['add', 0], ['add', 1], ['add', 2], ['add', 3], 'CLK'],
    ['shown', 'chip:ex-register-4', ['acc', 0], ['acc', 1], ['acc', 2], ['acc', 3], 'nclk'],
    ['hex', 'hex', ['shown', 3], ['shown', 2], ['shown', 1], ['shown', 0]],
  );
  for (let i = 0; i < 4; i++) parts.push([`hexm${i}`, 'hex', ['ram' + i, 3], ['ram' + i, 2], ['ram' + i, 1], ['ram' + i, 0]]);
  // The next address: the counter plus one, or the three low bits of the word when the jump is taken.
  parts.push(
    ['inc0', 'not', 'p0'], ['inc1', 'xor', 'p1', 'p0'], ['c1', 'and', 'p1', 'p0'], ['inc2', 'xor', 'p2', 'c1'],
  );
  for (let i = 0; i < 3; i++) {
    parts.push([`j${i}`, 'and', 'take', d[i]], [`k${i}`, 'and', 'ntake', `inc${i}`], [`n${i}`, 'or', `j${i}`, `k${i}`]);
    parts.push([`p${i}`, 'chip:ex-d-flip-flop', `n${i}`, 'nclk']);
  }
  parts.push(['PC0', 'led', 'p0'], ['PC1', 'led', 'p1'], ['PC2', 'led', 'p2'], ['JUMP', 'led', 'take'], ['STORE', 'led', 'store']);
  const def = chip('ex-cpu-ram', 'Computador con memoria', parts);
  const at: Record<string, [number, number]> = {
    CLK: [60, 60], nclk: [60, 140], PC0: [60, 240], PC1: [60, 300], PC2: [60, 360], JUMP: [60, 420], STORE: [60, 480],
    p0: [200, 60], p1: [200, 160], p2: [200, 260], 
    inc0: [200, 400], inc1: [200, 460], c1: [200, 520], inc2: [320, 520],
    no2: [700, 60], no1: [700, 120], no0: [700, 180],
    keep0: [820, 60], imm: [820, 120], m0: [820, 180], st0: [820, 240], keep: [940, 60], mem: [940, 180], store: [940, 240],
    nz0: [700, 320], nz1: [700, 380], nz: [820, 350], cond: [940, 320], take: [1060, 320], ntake: [1180, 320],
    nd0: [700, 460], nd1: [700, 520],
    zero: [2020, 320], add: [2020, 60], acc: [2200, 60], shown: [2380, 60], hex: [2580, 60],
  };
  for (let i = 0; i < 4; i++) {
    Object.assign(at, { [`sel${i}`]: [820, 460 + i * 60], [`we${i}`]: [940, 460 + i * 60], [`g${i}`]: [1060, 460 + i * 60], [`ram${i}`]: [1200, 440 + i * 160], [`hexm${i}`]: [1420, 440 + i * 160] });
    Object.assign(at, { [`rm${i}`]: [1500, 60 + i * 180], [`I${i}`]: [1760, 60 + i * 180], [`M${i}`]: [1760, 120 + i * 180], [`B${i}`]: [1880, 60 + i * 180], [`A${i}`]: [1880, 120 + i * 180] });
  }
  for (let i = 0; i < 3; i++) Object.assign(at, { [`j${i}`]: [420, 700 + i * 60], [`k${i}`]: [540, 700 + i * 60], [`n${i}`]: [660, 700 + i * 60] });
  // The processor below, the program memory above it; the right half of the processor (the multiplexers, the adder and the
  // accumulator) goes beside the memory instead, so that the whole fits a screen with a shape closer to its own.
  for (const spot of Object.values(at)) {
    if (spot[0] >= 1500) Object.assign(spot, [spot[0] + 160, spot[1]]);
    else spot[1] += 1100;
  }
  for (let a = 0; a < 8; a++) {
    at[`l${a}`] = [600, 60 + a * 60];
    at[`w${a}`] = [720, 60 + a * 60];
    BITS.forEach((k, j) => {
      at[`s${a}${k}`] = [60 + j * 70, 60 + a * 60];
      at[`m${a}${k}`] = [860 + j * 90, 60 + a * 60];
    });
  }
  for (let i = 0; i < 3; i++) at[`pn${i}`] = [600, 600 + i * 60];
  BITS.forEach((k, j) => {
    for (let a = 1; a < 8; a++) at[`r${k}${a}`] = [860 + j * 90, 560 + a * 60];
  });
  place(def, at);
  // The factory program, in the switches.
  for (const part of def.circuit.parts) {
    const found = /^s(\d)(o2|o1|o0|d3|d2|d1|d0)$/.exec(part.id);
    if (!found) continue;
    part.label = `${found[1]} ${found[2]}`;
    part.on = ((PROGRAM_RAM[Number(found[1])] >> (6 - BITS.indexOf(found[2]))) & 1) === 1;
  }
  return def;
})();

/** Gives the clock of an example its own frequency, in Hz. */
function clockAt(def: ChipDef, hertz: number): void {
  def.circuit.parts.find((p) => p.type === 'clock')!.freq = hertz;
}

// A counter is easier to follow slowly, the waves need several cycles in the window and the CPU needs time to settle.
clockAt(counter4, 2);
clockAt(waves, 4);
clockAt(cpu, 1);
clockAt(cpuJump, 1);
clockAt(cpuRam, 1);

// Two rows instead of one long one, so that the whole computer fits on the screen at a readable size: the counter and the
// program memory on top, the accumulator loop below.
place(cpu, {
  CLK: [60, 40], nclk: [200, 40], p0: [340, 40], p1: [520, 40], p2: [700, 40], rom: [900, 40],
  a0: [60, 280], a1: [60, 350], a2: [60, 420], a3: [60, 490], zero: [60, 560],
  add: [260, 280], acc: [460, 280], shown: [660, 280], hex: [860, 280], ADD: [860, 420], PC0: [860, 500], PC1: [860, 580], PC2: [860, 660],
});

/** An example with an Arduino running one of the built-in programs. */
function board(program: string, def: ChipDef): ChipDef {
  def.circuit.parts.find((p) => p.type === 'arduino' || p.type === 'attiny85')!.program = program;
  return def;
}

const blink = board(
  'blink',
  chip('ex-blink', 'Arduino: parpadeo', [
    ['u', 'arduino'],
    ['D13', 'led', ['u', 5]],
    ['pin13', 'probe', ['u', 5]],
  ]),
);

const tinyAlternate = board(
  'tinyAlternate',
  chip('ex-tiny-alternate', 'ATtiny85: luces alternas', [
    ['u', 'attiny85'],
    ['PB0', 'led', ['u', 0]],
    ['PB1', 'led', ['u', 1]],
    ['p0', 'probe', ['u', 0]],
    ['p1', 'probe', ['u', 1]],
  ]),
);

const tinyCode = sketch(
  'tiny-blink',
  chip('ex-tiny-code', 'ATtiny85: código con millis', [
    ['u', 'attiny85'],
    ['PB0', 'led', ['u', 0]],
    ['PB1', 'led', ['u', 1]],
    ['p0', 'probe', ['u', 0]],
    ['p1', 'probe', ['u', 1]],
  ]),
);

const tinyKnob = sketch(
  'tiny-knob',
  chip('ex-tiny-knob', 'ATtiny85: perilla y brillo', [
    ['P1', 'pot'],
    ['u', 'attiny85'],
    ['PB0', 'led', ['u', 0]],
    ['PB1', 'led', ['u', 1]],
    ['p0', 'probe', ['u', 0]],
    ['p1', 'probe', ['u', 1]],
  ]),
  // The knob goes to A1 (PB2), the first analog pin after the five digital ones.
  [{ id: 'a1', from: { part: 'P1', pin: 0 }, to: { part: 'u', pin: 5 } }],
);

const tinyI2c = sketch(
  'tiny-i2c',
  chip('ex-tiny-i2c', 'ATtiny85: I²C con el USI', [
    ['P1', 'pot'],
    ['u', 'attiny85'],
    // SDA on PB0 and SCL on PB2, the pins of the USI; the knob goes to the pin T of the sensor.
    ['d', 'oled', ['u', 0], ['u', 2]],
    ['t', 'thermo', ['u', 0], ['u', 2], ['P1', 0]],
    ['PB1', 'led', ['u', 1]],
    ['sda', 'probe', ['u', 0]],
    ['scl', 'probe', ['u', 2]],
  ]),
);

const tinySpi = sketch(
  'tiny-spi',
  chip('ex-tiny-spi', 'ATtiny85: SPI con el USI', [
    ['u', 'attiny85'],
    // CS on PB3, SCK on PB2 (USCK) and SI on PB1 (DO), the pins of the USI in three-wire mode; the answer comes back to PB0 (DI).
    ['m', 'eeprom', ['u', 3], ['u', 2], ['u', 1]],
    ['PB4', 'led', ['u', 4]],
    ['sck', 'probe', ['u', 2]],
    ['mosi', 'probe', ['u', 1]],
    ['miso', 'probe', ['m', 0]],
  ]),
  [{ id: 'so', from: { part: 'm', pin: 0 }, to: { part: 'u', pin: 0 } }],
);

const tinySerial = sketch(
  'tiny-serial',
  chip('ex-tiny-serial', 'ATtiny85: puerto serie por software', [
    ['u', 'attiny85'],
    ['PB4', 'led', ['u', 4]],
    // The line that the sketch drives like a serial port's TX.
    ['tx', 'probe', ['u', 3]],
  ]),
);

/** Two ATtiny85 on the same lines of the USI: `m` is the master and `s` the slave, each with a light on PB4. */
function twoTiny(id: string, name: string, master: keyof typeof sketches, slave: keyof typeof sketches, probes: [string, 'm' | 's', number][], wires: [string, number, string, number][]): ChipDef {
  const def = chip(id, name, [
    ['m', 'attiny85'],
    ['s', 'attiny85'],
    ['M4', 'led', ['m', 4]],
    ['S4', 'led', ['s', 4]],
    ...probes.map(([key, from, pin]): [string, 'probe', [string, number]] => [key, 'probe', [from, pin]]),
  ]);
  sketch(master, def, wires.map(([from, out, to, pin], i) => ({ id: `w${i}`, from: { part: from, pin: out }, to: { part: to, pin } })));
  load(def.circuit.parts.find((p) => p.id === 's')!, slave);
  return def;
}

// The master drives USCK (PB2) and DO (PB1); the slave answers on its DO (PB1), which comes back to the master's DI (PB0).
const tinySpiLink = twoTiny(
  'ex-tiny-spi-link',
  'ATtiny85: SPI entre dos chips',
  'tiny-spi-master',
  'tiny-spi-slave',
  [['sck', 'm', 2], ['mosi', 'm', 1], ['miso', 's', 1]],
  [['m', 1, 's', 0], ['m', 2, 's', 2], ['s', 1, 'm', 0]],
);

// SDA (PB0) and SCL (PB2) are wired both ways: each chip pulls a line down from its own side, and the line is low when either does.
const tinyI2cLink = twoTiny(
  'ex-tiny-i2c-link',
  'ATtiny85: I²C entre dos chips',
  'tiny-i2c-master',
  'tiny-i2c-slave',
  [['sdaM', 'm', 0], ['sdaS', 's', 0], ['sclM', 'm', 2], ['sclS', 's', 2]],
  [['m', 0, 's', 0], ['s', 0, 'm', 0], ['m', 2, 's', 2], ['s', 2, 'm', 2]],
);

const picoBlink = sketch(
  'pico-blink',
  chip('ex-pico-blink', 'Raspberry Pi Pico: parpadeo', [
    ['u', 'pico'],
    ['GP25', 'led', ['u', 23]],
    ['p25', 'probe', ['u', 23]],
  ]),
);

const binary = board(
  'counter',
  chip('ex-binary', 'Arduino: contador', [
    ['u', 'arduino'],
    ['hex', 'hex', ['u', 3], ['u', 2], ['u', 1], ['u', 0]],
    ['D8', 'probe', ['u', 0]],
    ['D9', 'probe', ['u', 1]],
    ['D10', 'probe', ['u', 2]],
  ]),
);

const echo = board(
  'echo',
  chip('ex-echo', 'Arduino: botón y luz', [
    ['D2', 'button'],
    ['u', 'arduino', 'D2'],
    ['D13', 'led', ['u', 5]],
  ]),
);

/** Gives a chip of an example one of the sketches in `sketches/`. */
function load(part: Part, name: keyof typeof sketches): void {
  const built = sketches[name] as { source: string; hex?: string };
  // The image of a Pico sketch is big and loaded when the example runs; the AVR hex travels with the page.
  Object.assign(part, { program: 'custom', source: built.source, ...(built.hex ? { code: parseHex(built.hex) } : { code: [], codeRef: name }) });
}

/** An example whose Arduino runs one of the sketches in `sketches/`. */
function sketch(name: keyof typeof sketches, def: ChipDef, wires: Circuit['wires'] = []): ChipDef {
  def.circuit.wires.push(...wires);
  load(def.circuit.parts.find((p) => p.type === 'arduino' || p.type === 'attiny85' || p.type === 'pico')!, name);
  return def;
}

/** Wires a potentiometer to A0, the first pin after the twelve digital ones. */
function toA0(def: ChipDef): ChipDef {
  def.circuit.wires.push({ id: 'a0', from: { part: 'P1', pin: 0 }, to: { part: 'u', pin: 12 } });
  return def;
}

const knob = sketch(
  'knob',
  toA0(
    chip('ex-knob', 'Arduino: perilla', [
      ['P1', 'pot'],
      ['u', 'arduino'],
      ['D13', 'led', ['u', 5]],
      ['pin13', 'probe', ['u', 5]],
    ]),
  ),
);

const typed = sketch(
  'serial',
  chip('ex-serial', 'Arduino: órdenes', [
    ['u', 'arduino'],
    ['D13', 'led', ['u', 5]],
  ]),
);

const heart = sketch(
  'matrix',
  toA0(
    chip('ex-matrix', 'Arduino: matriz', [
      ['P1', 'pot'],
      ['u', 'arduino'],
      ['m', 'matrix', ['u', 3], ['u', 2], ['u', 5]],
    ]),
  ),
);

const fade = sketch(
  'fade',
  chip('ex-fade', 'Arduino: brillo (PWM)', [
    ['u', 'arduino'],
    ['D9', 'led', ['u', 1]],
    ['pin9', 'probe', ['u', 1]],
  ]),
);

const arm = sketch(
  'servo',
  toA0(
    chip('ex-servo', 'Arduino: servo', [
      ['P1', 'pot'],
      ['u', 'arduino'],
      ['s', 'servo', ['u', 1]],
    ]),
  ),
);

// Pins D8 to D13 in order, so that the six wires run straight across.
const screen = sketch(
  'lcd',
  chip('ex-lcd', 'Arduino: pantalla', [
    ['u', 'arduino'],
    ['l', 'lcd', ['u', 0], ['u', 1], ['u', 2], ['u', 3], ['u', 4], ['u', 5]],
  ]),
);

const melody = sketch(
  'buzzer',
  chip('ex-buzzer', 'Arduino: melodía', [
    ['u', 'arduino'],
    ['b', 'buzzer', ['u', 0]],
    ['pin8', 'probe', ['u', 0]],
  ]),
);

const screenOled = sketch(
  'oled',
  chip('ex-oled', 'Arduino: pantalla OLED', [
    ['u', 'arduino'],
    // A4 (SDA) and A5 (SCL) are the pins after the twelve digital ones.
    ['d', 'oled', ['u', 16], ['u', 17]],
    // The analyzer sees both wires of the bus.
    ['sda', 'probe', ['u', 16]],
    ['scl', 'probe', ['u', 17]],
  ]),
);

const screenOledSpi = sketch(
  'oled-spi',
  chip('ex-oled-spi', 'Arduino: pantalla OLED por SPI', [
    ['u', 'arduino'],
    // CS on D10, SCK on D13, MOSI on D11 and DC on D9: outputs 2, 5, 3 and 1 of the board.
    ['d', 'oledspi', ['u', 2], ['u', 5], ['u', 3], ['u', 1]],
    ['sck', 'probe', ['u', 5]],
    ['mosi', 'probe', ['u', 3]],
    ['dc', 'probe', ['u', 1]],
  ]),
);

const oledPixels = sketch(
  'oled-pixels',
  chip('ex-oled-pixels', 'Arduino: puntos sueltos en la OLED', [
    ['u', 'arduino'],
    ['d', 'oled', ['u', 16], ['u', 17]],
    ['sda', 'probe', ['u', 16]],
    ['scl', 'probe', ['u', 17]],
  ]),
);

const oledScroll = sketch(
  'oled-scroll',
  chip('ex-oled-scroll', 'Arduino: desplazamiento de la OLED', [
    ['u', 'arduino'],
    ['d', 'oled', ['u', 16], ['u', 17]],
    ['sda', 'probe', ['u', 16]],
    ['scl', 'probe', ['u', 17]],
  ]),
);

const breakout = sketch(
  'breakout',
  chip('ex-breakout', 'Arduino: consola de juegos (Breakout)', [
    ['LEFT', 'button'],
    ['RIGHT', 'button'],
    ['LAUNCH', 'button'],
    // The buttons go to D2, D3 and D4: inputs 0 to 2 of the board.
    ['u', 'arduino', 'LEFT', 'RIGHT', 'LAUNCH'],
    ['d', 'oled', ['u', 16], ['u', 17]],
    ['buzz', 'buzzer', ['u', 0]],
    // The level in binary on D9 to D12, the highest bit first, and a light for each life on D5, D6 and D7.
    ['lvl', 'hex', ['u', 4], ['u', 3], ['u', 2], ['u', 1]],
    ['L1', 'led', ['u', 9]],
    ['L2', 'led', ['u', 10]],
    ['L3', 'led', ['u', 11]],
    ['sda', 'probe', ['u', 16]],
    ['scl', 'probe', ['u', 17]],
  ]),
);

const oledSmall = sketch(
  'oled-small',
  chip('ex-oled-small', 'Arduino: pantalla OLED chica (128×32)', [
    ['u', 'arduino'],
    ['d', 'oled', ['u', 16], ['u', 17]],
    ['sda', 'probe', ['u', 16]],
    ['scl', 'probe', ['u', 17]],
  ]),
);
// The small module: 4 pages instead of 8.
oledSmall.circuit.parts.find((p) => p.id === 'd')!.rows = 32;

const oledTiny = sketch(
  'oled-64x48',
  chip('ex-oled-64x48', 'Arduino: pantalla OLED mínima (64×48)', [
    ['u', 'arduino'],
    ['d', 'oled', ['u', 16], ['u', 17]],
    ['sda', 'probe', ['u', 16]],
    ['scl', 'probe', ['u', 17]],
  ]),
);
oledTiny.circuit.parts.find((p) => p.id === 'd')!.rows = 48;

const oledSh1106 = sketch(
  'oled-sh1106',
  chip('ex-oled-sh1106', 'Arduino: pantalla OLED SH1106', [
    ['u', 'arduino'],
    ['d', 'oled', ['u', 16], ['u', 17]],
    ['sda', 'probe', ['u', 16]],
    ['scl', 'probe', ['u', 17]],
  ]),
);
oledSh1106.circuit.parts.find((p) => p.id === 'd')!.controller = 'sh1106';

const thermoRead = sketch(
  'thermo',
  chip('ex-thermo', 'Arduino: sensor de temperatura', [
    ['P1', 'pot'],
    ['u', 'arduino'],
    // SDA on A4 and SCL on A5; the knob goes to the pin T of the sensor, which is how hot it is.
    ['t', 'thermo', ['u', 16], ['u', 17], ['P1', 0]],
    ['D13', 'led', ['u', 5]],
    ['sda', 'probe', ['u', 16]],
    ['scl', 'probe', ['u', 17]],
  ]),
);

const clockRead = sketch(
  'rtc',
  chip('ex-rtc', 'Arduino: reloj de tiempo real', [
    ['u', 'arduino'],
    // SDA on A4 and SCL on A5.
    ['c', 'rtc', ['u', 16], ['u', 17]],
    ['D13', 'led', ['u', 5]],
    ['sda', 'probe', ['u', 16]],
    ['scl', 'probe', ['u', 17]],
  ]),
);

const memoryEeprom = sketch(
  'eeprom',
  chip('ex-eeprom', 'Arduino: memoria EEPROM por SPI', [
    ['u', 'arduino'],
    // CS on D10, SCK on D13 and SI (MOSI) on D11: outputs 2, 5 and 3 of the board.
    ['m', 'eeprom', ['u', 2], ['u', 5], ['u', 3]],
    // What the analyzer can look at: the clock, the data going out and the answer coming back.
    ['sck', 'probe', ['u', 5]],
    ['mosi', 'probe', ['u', 3]],
    ['miso', 'probe', ['m', 0]],
  ]),
  // The answer of the memory comes back to D12, the tenth input of the board.
  [{ id: 'so', from: { part: 'm', pin: 0 }, to: { part: 'u', pin: 10 } }],
);

const picoEeprom = sketch(
  'pico-eeprom',
  chip('ex-pico-eeprom', 'Raspberry Pi Pico: memoria EEPROM por SPI', [
    ['u', 'pico'],
    // CS on GP17, SCK on GP18 and SI (MOSI) on GP19.
    ['m', 'eeprom', ['u', 17], ['u', 18], ['u', 19]],
    ['sck', 'probe', ['u', 18]],
    ['mosi', 'probe', ['u', 19]],
    ['miso', 'probe', ['m', 0]],
  ]),
  // The answer of the memory comes back to GP16.
  [{ id: 'so', from: { part: 'm', pin: 0 }, to: { part: 'u', pin: 16 } }],
);

// Room between the memory and the probes, so that the frames around them do not touch.
// The screen beside the board, the buzzer, the level and the lives below it, in a row.
place(breakout, { LEFT: [60, 80], RIGHT: [60, 180], LAUNCH: [60, 280], u: [260, 60], d: [620, 60], sda: [980, 60], scl: [980, 140], buzz: [620, 290], lvl: [800, 280], L1: [620, 440], L2: [720, 440], L3: [820, 440] });
place(screenOledSpi, { d: [420, 100], sck: [860, 80], mosi: [860, 180], dc: [860, 280] });
place(memoryEeprom, { sck: [500, 260], mosi: [500, 360], miso: [500, 460] });
place(tinySpi, { u: [260, 100], PB4: [60, 160], m: [560, 100], sck: [560, 340], mosi: [560, 420], miso: [560, 500] });
// The chips one above the other: their wires (PB0 to PB2) leave on the right and meet there.
place(tinySpiLink, { m: [260, 60], s: [260, 360], M4: [60, 100], S4: [60, 400], sck: [660, 60], mosi: [660, 140], miso: [660, 400] });
place(tinyI2cLink, { m: [260, 60], s: [260, 360], M4: [60, 100], S4: [60, 400], sdaM: [660, 60], sclM: [660, 140], sdaS: [660, 400], sclS: [660, 480] });
place(picoEeprom, { sck: [500, 160], mosi: [500, 260], miso: [500, 360] });

// Seven-segment displays: one lit by hand, one by constants.
const display7 = chip('ex-seg7', 'Display de 7 segmentos', [
  ['a', 'switch'],
  ['b', 'switch'],
  ['c', 'switch'],
  ['d', 'switch'],
  ['e', 'switch'],
  ['f', 'switch'],
  ['g', 'switch'],
  ['hand', 'seg7', 'a', 'b', 'c', 'd', 'e', 'f', 'g'],
  ['one', 'high'],
  ['zero', 'low'],
  // A 2: segments a, b, d, e and g on; c and f off.
  ['fixed', 'seg7', 'one', 'one', 'zero', 'one', 'one', 'zero', 'one'],
]);
place(display7, {
  a: [60, 40], b: [60, 100], c: [60, 160], d: [60, 220], e: [60, 280], f: [60, 340], g: [60, 400],
  hand: [260, 120], one: [440, 100], zero: [440, 220], fixed: [600, 100],
});

// A ring of three NOT gates, each taking 1 ms: it never settles, it oscillates, with a period of 6 ms.
const ring = chip('ex-ring', 'Anillo de compuertas', [
  ['n1', 'not', 'n3'],
  ['n2', 'not', 'n1'],
  ['n3', 'not', 'n2'],
  ['p1', 'probe', 'n1'],
  ['p2', 'probe', 'n2'],
  ['p3', 'probe', 'n3'],
]);
for (const part of ring.circuit.parts) if (part.type === 'not') part.delay = 1;
place(ring, { n1: [100, 60], n2: [320, 60], n3: [540, 60], p1: [100, 240], p2: [320, 240], p3: [540, 240] });

const picoFade = sketch(
  'pico-fade',
  chip('ex-pico-fade', 'Raspberry Pi Pico: brillo (PWM)', [
    ['u', 'pico'],
    ['GP16', 'led', ['u', 16]],
    ['pin16', 'probe', ['u', 16]],
  ]),
);

const picoThermo = sketch(
  'pico-thermo',
  chip('ex-pico-thermo', 'Raspberry Pi Pico: sensor de temperatura', [
    ['P1', 'pot'],
    ['u', 'pico'],
    // SDA on GP4 and SCL on GP5; the knob goes to the pin T of the sensor.
    ['t', 'thermo', ['u', 4], ['u', 5], ['P1', 0]],
    ['sda', 'probe', ['u', 4]],
    ['scl', 'probe', ['u', 5]],
  ]),
);

const picoClock = sketch(
  'pico-rtc',
  chip('ex-pico-rtc', 'Raspberry Pi Pico: reloj de tiempo real', [
    ['u', 'pico'],
    // SDA on GP4 and SCL on GP5.
    ['c', 'rtc', ['u', 4], ['u', 5]],
    ['GP25', 'led', ['u', 23]],
    ['sda', 'probe', ['u', 4]],
    ['scl', 'probe', ['u', 5]],
  ]),
);

const picoOled = sketch(
  'pico-oled',
  chip('ex-pico-oled', 'Raspberry Pi Pico: pantalla OLED', [
    ['u', 'pico'],
    ['d', 'oled', ['u', 4], ['u', 5]],
    ['sda', 'probe', ['u', 4]],
    ['scl', 'probe', ['u', 5]],
  ]),
);

const picoOledSpi = sketch(
  'pico-oled-spi',
  chip('ex-pico-oled-spi', 'Raspberry Pi Pico: pantalla OLED por SPI', [
    ['u', 'pico'],
    // CS on GP17, SCK on GP18, MOSI on GP19, DC on GP20 and RES on GP21.
    ['d', 'oledspi', ['u', 17], ['u', 18], ['u', 19], ['u', 20], ['u', 21]],
    ['sck', 'probe', ['u', 18]],
    ['mosi', 'probe', ['u', 19]],
    ['dc', 'probe', ['u', 20]],
  ]),
);

const mux4 = chip('ex-mux-4', 'Multiplexor 4 a 1', [
  ['I0', 'switch'],
  ['I1', 'switch'],
  ['I2', 'switch'],
  ['I3', 'switch'],
  ['S0', 'switch'],
  ['S1', 'switch'],
  ['n0', 'not', 'S0'],
  ['n1', 'not', 'S1'],
  ['s0', 'and', 'n0', 'n1'],
  ['s1', 'and', 'S0', 'n1'],
  ['s2', 'and', 'n0', 'S1'],
  ['s3', 'and', 'S0', 'S1'],
  ['a0', 'and', 'I0', 's0'],
  ['a1', 'and', 'I1', 's1'],
  ['a2', 'and', 'I2', 's2'],
  ['a3', 'and', 'I3', 's3'],
  ['o0', 'or', 'a0', 'a1'],
  ['o1', 'or', 'a2', 'a3'],
  ['o', 'or', 'o0', 'o1'],
  ['Y', 'led', 'o'],
]);

place(mux4, {
  S0: [40, 200], S1: [40, 320], n0: [160, 140], n1: [160, 380],
  s0: [300, 30], s1: [300, 150], s2: [300, 270], s3: [300, 390],
  I0: [300, 90], I1: [300, 210], I2: [300, 330], I3: [300, 450],
  a0: [460, 60], a1: [460, 180], a2: [460, 300], a3: [460, 420],
  o0: [620, 120], o1: [620, 360], o: [760, 240], Y: [900, 250],
});

// Turns a two-bit number into one active line out of four.
const decoder = chip('ex-decoder-2', 'Decodificador 2 a 4', [
  ['A0', 'switch'],
  ['A1', 'switch'],
  ['n0', 'not', 'A0'],
  ['n1', 'not', 'A1'],
  ['d0', 'and', 'n0', 'n1'],
  ['d1', 'and', 'A0', 'n1'],
  ['d2', 'and', 'n0', 'A1'],
  ['d3', 'and', 'A0', 'A1'],
  ['Y0', 'led', 'd0'],
  ['Y1', 'led', 'd1'],
  ['Y2', 'led', 'd2'],
  ['Y3', 'led', 'd3'],
]);

// Four one-bit cells: the decoder picks the cell to write and the multiplexer the one to read.
const ram4 = chip('ex-ram-4', 'Memoria de 4 bits', [
  ['A0', 'switch'],
  ['A1', 'switch'],
  ['D', 'switch'],
  ['WE', 'switch'],
  ['dec', 'chip:ex-decoder-2', 'A0', 'A1'],
  ['w0', 'and', ['dec', 0], 'WE'],
  ['w1', 'and', ['dec', 1], 'WE'],
  ['w2', 'and', ['dec', 2], 'WE'],
  ['w3', 'and', ['dec', 3], 'WE'],
  ['c0', 'chip:ex-d-latch', 'D', 'w0'],
  ['c1', 'chip:ex-d-latch', 'D', 'w1'],
  ['c2', 'chip:ex-d-latch', 'D', 'w2'],
  ['c3', 'chip:ex-d-latch', 'D', 'w3'],
  ['mux', 'chip:ex-mux-4', 'c0', 'c1', 'c2', 'c3', 'A0', 'A1'],
  ['Q', 'led', 'mux'],
]);

// One bit of the ALU: op 00 = add, 01 = subtract, 10 = AND, 11 = OR.
const aluBit = chip('ex-alu-bit', 'ALU de 1 bit', [
  ['A', 'switch'],
  ['B', 'switch'],
  ['Cin', 'switch'],
  ['OP0', 'switch'],
  ['OP1', 'switch'],
  ['inv', 'xor', 'B', 'OP0'],
  ['sum', 'chip:ex-full-adder', 'A', 'inv', 'Cin'],
  ['and', 'and', 'A', 'B'],
  ['or', 'or', 'A', 'B'],
  ['mux', 'chip:ex-mux-4', 'sum', 'sum', 'and', 'or', 'OP0', 'OP1'],
  ['Y', 'led', 'mux'],
  ['Cout', 'led', ['sum', 1]],
]);

place(aluBit, {
  A: [40, 60], B: [40, 200], Cin: [40, 320], OP0: [40, 440], OP1: [40, 540],
  inv: [200, 220], sum: [380, 100], and: [380, 360], or: [380, 460],
  mux: [600, 240], Y: [800, 280], Cout: [600, 60],
});

// OP0 doubles as the carry in, which turns "A + not B" into "A - B".
const alu4 = chip('ex-alu-4', 'ALU de 4 bits', [
  ['A0', 'switch'],
  ['A1', 'switch'],
  ['A2', 'switch'],
  ['A3', 'switch'],
  ['B0', 'switch'],
  ['B1', 'switch'],
  ['B2', 'switch'],
  ['B3', 'switch'],
  ['OP0', 'switch'],
  ['OP1', 'switch'],
  ['u0', 'chip:ex-alu-bit', 'A0', 'B0', 'OP0', 'OP0', 'OP1'],
  ['u1', 'chip:ex-alu-bit', 'A1', 'B1', ['u0', 1], 'OP0', 'OP1'],
  ['u2', 'chip:ex-alu-bit', 'A2', 'B2', ['u1', 1], 'OP0', 'OP1'],
  ['u3', 'chip:ex-alu-bit', 'A3', 'B3', ['u2', 1], 'OP0', 'OP1'],
  ['Y0', 'led', 'u0'],
  ['Y1', 'led', 'u1'],
  ['Y2', 'led', 'u2'],
  ['Y3', 'led', 'u3'],
  ['Cout', 'led', ['u3', 1]],
  ['hex', 'hex', 'u3', 'u2', 'u1', 'u0'],
]);

place(adder4, { Cin: [60, 0], Cout: [520, 680], ...rows(160, { A: [60, 80], B: [60, 140], f: [260, 80], S: [520, 100] }) });
place(alu4, {
  OP0: [160, 0],
  OP1: [160, 60],
  Cout: [640, 860],
  hex: [760, 380],
  ...rows(200, { A: [60, 140], B: [60, 220], u: [340, 140], Y: [640, 160] }),
});
place(register4, { CLK: [60, 500], ...rows(120, { D: [60, 40], f: [260, 40], Q: [480, 40] }) });
place(counter4, { CLK: [60, 40], nclk: [60, 140], hex: [640, 200], ...rows(140, { f: [240, 40], Q: [480, 60] }) });
place(waves, {
  CLK: [60, 40],
  f0: [240, 40],
  f1: [240, 160],
  f2: [240, 280],
  reloj: [480, 20],
  Q0: [480, 100],
  Q1: [480, 180],
  Q2: [480, 280],
});
place(knob, { P1: [60, 180], u: [260, 40], D13: [540, 120], pin13: [540, 240] });
place(typed, { u: [120, 40], D13: [420, 140] });
place(heart, { P1: [60, 180], u: [260, 40], m: [560, 80] });
// Room between the board and what it drives, so that the wires can be told apart.
place(binary, { u: [80, 40], hex: [500, 40], D8: [380, 200], D9: [380, 280], D10: [380, 360] });
place(fade, { u: [120, 40], D9: [460, 60], pin9: [460, 180] });
place(arm, { P1: [60, 180], u: [260, 40], s: [540, 60] });
place(screen, { u: [120, 40], l: [460, 60] });

export const EXAMPLES: ChipDef[] = [
  halfAdder,
  fullAdder,
  adder4,
  mux4,
  decoder,
  ram4,
  aluBit,
  alu4,
  srLatch,
  dLatch,
  dFlipFlop,
  register4,
  shift4,
  counter4,
  waves,
  ring,
  programMemory,
  cpu,
  cpuJump,
  cpuRam,
  blink,
  tinyAlternate,
  tinyCode,
  tinyKnob,
  tinyI2c,
  tinySpi,
  tinySpiLink,
  tinyI2cLink,
  tinySerial,
  picoBlink,
  binary,
  echo,
  knob,
  typed,
  heart,
  fade,
  arm,
  screen,
  melody,
  display7,
  screenOled,
  oledPixels,
  oledScroll,
  breakout,
  oledSmall,
  oledTiny,
  oledSh1106,
  thermoRead,
  clockRead,
  memoryEeprom,
  screenOledSpi,
  picoEeprom,
  picoFade,
  picoOled,
  picoOledSpi,
  picoThermo,
  picoClock,
];

applyNotes(EXAMPLES);
