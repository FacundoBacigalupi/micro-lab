import { beforeAll, describe, expect, it } from 'vitest';
import { loadPico } from '../src/engine/pico';
import type { Mcu } from '../src/engine/mcu';

// The fast path of the Pico has two layers above the full decoder: a table of decoded instructions, and blocks compiled from the places
// that jumps reach often. Both must give exactly what the full decoder gives: registers, flags, RAM and time, whatever the slices
// the simulation is cut into, with alarms and interrupts landing anywhere, and after the program changes its own code.

const FLASH = 0x10000000;
const RAM = 0x20000000;

type Way = 'full' | 'table' | 'blocks';
type Inner = {
  fast: boolean;
  fastPath: { blocksEnabled: boolean; blocks: unknown[]; ramBase: number };
  chip: {
    core: { registers: Uint32Array; N: boolean; Z: boolean; C: boolean; V: boolean; executeInstruction(): number };
    sram: Uint8Array;
    gpio: { addListener(listener: () => void): void }[];
    writeUint32(address: number, value: number): void;
  };
  clock: { nanos: number };
};

let createPico: (program: number[], start: number) => Mcu;
beforeAll(async () => {
  createPico = (await loadPico()).createPico;
});

/** Words from halfwords, little-endian, padded. */
function words(halves: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < halves.length; i += 2) out.push((((halves[i + 1] ?? 0xe7fe) << 16) | halves[i]) >>> 0);
  return out;
}

/** A small deterministic random generator (mulberry32). */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The instructions the programs are made of.
const t = {
  movs: (rd: number, imm: number) => 0x2000 | (rd << 8) | imm,
  cmpi: (rn: number, imm: number) => 0x2800 | (rn << 8) | imm,
  addi8: (rd: number, imm: number) => 0x3000 | (rd << 8) | imm,
  subi8: (rd: number, imm: number) => 0x3800 | (rd << 8) | imm,
  adds: (rd: number, rn: number, rm: number) => 0x1800 | (rm << 6) | (rn << 3) | rd,
  subs: (rd: number, rn: number, rm: number) => 0x1a00 | (rm << 6) | (rn << 3) | rd,
  addi3: (rd: number, rn: number, imm: number) => 0x1c00 | (imm << 6) | (rn << 3) | rd,
  subi3: (rd: number, rn: number, imm: number) => 0x1e00 | (imm << 6) | (rn << 3) | rd,
  lsli: (rd: number, rm: number, imm: number) => (imm << 6) | (rm << 3) | rd,
  lsri: (rd: number, rm: number, imm: number) => 0x0800 | (imm << 6) | (rm << 3) | rd,
  asri: (rd: number, rm: number, imm: number) => 0x1000 | (imm << 6) | (rm << 3) | rd,
  alu: (op: number, rd: number, rm: number) => 0x4000 | (op << 6) | (rm << 3) | rd,
  hi: (op: number, rd: number, rm: number) => 0x4400 | (op << 8) | ((rd & 8) << 4) | (rm << 3) | (rd & 7),
  ldrLit: (rt: number, imm: number) => 0x4800 | (rt << 8) | imm,
  memReg: (op: number, rt: number, rn: number, rm: number) => 0x5000 | (op << 9) | (rm << 6) | (rn << 3) | rt,
  memImm: (op: number, rt: number, rn: number, imm5: number) => op | (imm5 << 6) | (rn << 3) | rt,
  strSp: (rt: number, imm8: number) => 0x9000 | (rt << 8) | imm8,
  ldrSp: (rt: number, imm8: number) => 0x9800 | (rt << 8) | imm8,
  adr: (rd: number, imm8: number) => 0xa000 | (rd << 8) | imm8,
  addSpi: (rd: number, imm8: number) => 0xa800 | (rd << 8) | imm8,
  spAdd: (imm7: number) => 0xb000 | imm7,
  spSub: (imm7: number) => 0xb080 | imm7,
  ext: (op: number, rd: number, rm: number) => 0xb200 | (op << 6) | (rm << 3) | rd,
  rev: (op: number, rd: number, rm: number) => 0xba00 | (op << 6) | (rm << 3) | rd,
  push: (list: number, lr: boolean) => 0xb400 | (lr ? 0x100 : 0) | list,
  pop: (list: number, pc: boolean) => 0xbc00 | (pc ? 0x100 : 0) | list,
  nop: () => 0xbf00,
  bcc: (cond: number, from: number, to: number) => 0xd000 | (cond << 8) | (((to - from - 4) >> 1) & 0xff),
  b: (from: number, to: number) => 0xe000 | (((to - from - 4) >> 1) & 0x7ff),
  bl: (from: number, to: number): [number, number] => {
    const offset = (to - from - 4) >> 1;
    const s = (offset >> 23) & 1;
    const i1 = (offset >> 22) & 1;
    const i2 = (offset >> 21) & 1;
    return [0xf000 | (s << 10) | ((offset >> 11) & 0x3ff), 0xd000 | ((1 - (i1 ^ s)) << 13) | ((1 - (i2 ^ s)) << 11) | (offset & 0x7ff)];
  },
  bx: (rm: number) => 0x4700 | (rm << 3),
  blx: (rm: number) => 0x4780 | (rm << 3),
  loop: 0xe7fe,
};

/**
 * A program of random instructions that runs forever: it sets the registers from a table, then repeats a body of ALU instructions,
 * loads and stores, forward branches, counted loops and calls to small functions. R5 and R6 point into the RAM, R7 is the base of the SIO, R4 is a small offset
 * and none of them is written; the stack pointer is in the RAM too.
 */
function randomProgram(seed: number): number[] {
  const next = random(seed);
  const pick = (n: number) => Math.floor(next() * n);
  const dest = () => [0, 1, 2, 3][pick(4)];
  const source = () => [0, 1, 2, 3, 4, 7][pick(6)];
  const code: number[] = [];
  const pc = () => FLASH + code.length * 2;
  const initial = [0, 1, 2, 3].map(() => (next() < 0.3 ? pick(256) : (next() * 4294967296) >>> 0));
  // Halfwords 0-9 load the registers from the constants at 12-29, and 10 jumps over them to the body at 30.
  const table = 12;
  const literals = [...initial.slice(0, 4), RAM + 0x400, RAM + 0x800, 0xd0000000, pick(2) ? pick(30) : 2 * pick(15), RAM + 0xc00];
  const load = (slot: number, rt: number, index: number) => t.ldrLit(rt, (FLASH + (table + index * 2) * 2 - ((FLASH + slot * 2 + 4) & ~3)) >> 2);
  code.push(load(0, 0, 0), load(1, 1, 1), load(2, 2, 2), load(3, 3, 3), load(4, 5, 4), load(5, 6, 5));
  code.push(load(6, 7, 8), t.hi(2, 13, 7)); // the stack pointer through R7
  code.push(load(8, 7, 6), load(9, 4, 7));
  code.push(t.b(FLASH + 20, FLASH + 60));
  code.push(t.nop());
  for (const value of literals) code.push(value & 0xffff, (value >>> 16) & 0xffff);
  const body = code.length;
  const calls: number[] = []; // where the BL instructions are, to patch
  const item = () => {
    const kind = pick(23);
    const rd = dest();
    const rm = source();
    const rn = source();
    switch (kind) {
      case 0: code.push(t.movs(rd, pick(256))); break;
      case 1: code.push(t.adds(rd, rn, rm)); break;
      case 2: code.push(t.subs(rd, rn, rm)); break;
      case 3: code.push(t.addi3(rd, rn, pick(8))); break;
      case 4: code.push(t.subi3(rd, rn, pick(8))); break;
      case 5: code.push(t.addi8(rd, pick(256))); break;
      case 6: code.push(t.subi8(rd, pick(256))); break;
      case 7: code.push(t.cmpi(rn, pick(256))); break;
      case 8: code.push([t.lsli, t.lsri, t.asri][pick(3)](rd, rm, pick(32))); break;
      case 9: code.push(t.alu(pick(16), rd, rm)); break; // the register-to-register group (CMP and TST write no register, which is fine)
      case 10: code.push(t.hi(pick(3), pick(2) ? rd : 8 + pick(2), pick(2) ? rm : 8 + pick(2))); break; // ADD, CMP and MOV on high registers
      case 11: code.push(t.ext(pick(4), rd, rm)); break;
      case 12: code.push(t.rev([0, 1, 3][pick(3)], rd, rm)); break;
      case 13: code.push(t.memImm([0x6000, 0x6800, 0x7000, 0x7800, 0x8000, 0x8800][pick(6)], rd, 5 + pick(2), pick(8))); break; // a word, halfword or byte of the RAM
      case 14: code.push(t.memReg(pick(8), rd, 5 + pick(2), 4)); break; // by register from R4, which is small and sometimes odd: unaligned accesses leave the fast path
      case 15: code.push(pick(2) ? t.strSp(rd, pick(8)) : t.ldrSp(rd, pick(8))); break;
      case 16: {
        // A forward branch over a few instructions.
        const skip = 1 + pick(3);
        const at = code.length;
        code.push(0);
        for (let i = 0; i < skip; i++) code.push([t.adds(dest(), source(), source()), t.movs(dest(), pick(256)), t.alu(0, dest(), source())][pick(3)]);
        code[at] = pick(5) === 0 ? t.b(FLASH + at * 2, pc()) : t.bcc(pick(14), FLASH + at * 2, pc());
        break;
      }
      case 17: {
        // A counted loop that runs a few times: a block that jumps to itself.
        code.push(t.movs(3, 2 + pick(40)));
        const top = pc();
        const inner = 1 + pick(3);
        for (let i = 0; i < inner; i++) {
          const d = dest();
          code.push([t.adds(d === 3 ? 0 : d, source(), source()), t.alu(1, 0, 1), t.lsli(1, 1, 1 + pick(5))][pick(3)]);
        }
        code.push(t.subi8(3, 1));
        code.push(t.bcc(1, pc(), top));
        break;
      }
      case 19:
        // The SIO: stores to the output registers and loads of the inputs (each takes the clock up to date).
        code.push(t.memImm(pick(3) ? 0x6000 : 0x6800, rd, 7, pick(3) ? [5, 6, 7, 9][pick(4)] : [0, 1][pick(2)]));
        break;
      case 20: {
        // The timer: its low word of the time depends on the exact cycle the load starts at.
        const d1 = rd;
        const d2 = (rd + 1 + pick(3)) % 4;
        code.push(t.movs(d1, 0x40), t.lsli(d1, d1, 24), t.movs(d2, 0x15), t.lsli(d2, d2, 14), t.adds(d1, d1, d2), t.memImm(0x6800, d2, d1, 3));
        break;
      }
      case 18:
        // A call to a function (placed after the body).
        calls.push(code.length);
        code.push(0, 0);
        break;
      default: code.push(t.nop()); break;
    }
  };
  const count = 25 + pick(40);
  for (let i = 0; i < count; i++) item();
  // Back to the start of the body.
  code.push(t.b(pc(), FLASH + body * 2));
  // The functions: a few instructions and a return, by BX LR or by POP {PC}.
  const targets: number[] = [];
  for (let f = 0; f < 3; f++) {
    targets.push(pc());
    const viaStack = pick(2) === 0;
    if (viaStack) code.push(t.push(0x80, true));
    const inner = 1 + pick(6);
    for (let i = 0; i < inner; i++) code.push([t.adds(dest(), source(), source()), t.alu(pick(16), dest(), source()), t.memImm(0x6000, dest(), 6, pick(8)), t.lsli(dest(), source(), pick(32))][pick(4)]);
    code.push(viaStack ? t.pop(0x80, true) : t.bx(14));
  }
  for (const at of calls) {
    const [first, second] = t.bl(FLASH + at * 2, targets[pick(targets.length)]);
    code[at] = first;
    code[at + 1] = second;
  }
  return words(code);
}

/**
 * A program that never leaves the SIO and the peripherals alone: GPIO25 is an output, and the body (repeated for ever) mixes stores to the SIO
 * output registers, reads of the pins, the timer and the UART, busy waits on the timer, short counted loops that toggle the pin, and ALU
 * and RAM instructions between them, so that a compiled block holds several accesses with code on both sides. R7 is the SIO, R6 the
 * timer, R5 UART0, R4 a place in the RAM, R1 the mask of GPIO25; R0, R2 and R3 are free.
 */
function peripheralImage(makeBody: (code: number[], pc: () => number) => void): number[] {
  const code: number[] = [];
  const pc = () => FLASH + code.length * 2;
  // The registers come from a table of words after the setup: 6 loads, 6 instructions, a jump over the table, one padding halfword.
  const values: [number, number][] = [[7, 0xd0000000], [6, 0x40054000], [5, 0x40034000], [4, RAM + 0x400], [0, 0x400140cc], [2, RAM + 0xc00]];
  const pool = 14;
  values.forEach(([rt], i) => code.push(t.ldrLit(rt, (FLASH + (pool + i * 2) * 2 - ((FLASH + i * 2 + 4) & ~3)) >> 2)));
  // GPIO25 is a pin of the SIO (function 5) and an output; the stack is in the RAM.
  code.push(t.hi(2, 13, 2), t.movs(2, 5), t.memImm(0x6000, 2, 0, 0), t.movs(1, 1), t.lsli(1, 1, 25), t.memImm(0x6000, 1, 7, 0x24 / 4));
  code.push(t.b(pc(), FLASH + (pool + values.length * 2) * 2), t.nop());
  for (const [, value] of values) code.push(value & 0xffff, (value >>> 16) & 0xffff);
  makeBody(code, pc);
  return words(code);
}

function peripheralProgram(seed: number): number[] {
  const next = random(seed);
  const pick = (n: number) => Math.floor(next() * n);
  const dest = () => [0, 2, 3][pick(3)];
  const source = () => [0, 1, 2, 3, 4][pick(5)];
  return peripheralImage((code, pc) => {
    const body = code.length;
    const item = () => {
      const kind = pick(16);
      const rd = dest();
      switch (kind) {
        case 0: code.push(t.memImm(0x6000, 1, 7, [5, 6, 7][pick(3)])); break; // GPIO_OUT_SET, CLR or XOR
        case 1: code.push(t.memImm(0x6000, 1, 7, 7)); break; // XOR again: the pin changes
        case 2: code.push(t.memImm(0x6800, rd, 7, 1)); break; // GPIO_IN
        case 3: code.push(t.memImm(0x6800, rd, 6, pick(2) ? 3 : 10)); break; // TIMELR or TIMERAWL
        case 4: code.push(t.memImm(0x6800, rd, 5, 6)); break; // UARTFR
        case 5: code.push(t.memImm(pick(2) ? 0x7000 : 0x6000, rd, 5, 0)); break; // a byte or a word to UARTDR
        case 6: code.push(t.memImm(0x7800, rd, 5, 0x18)); break; // a byte of UARTFR
        case 7: code.push(t.memImm(0x8800, rd, 6, 6)); break; // a halfword of the timer
        case 8: code.push(t.memImm(pick(2) ? 0x6000 : 0x6800, rd, 4, pick(8))); break; // the RAM
        case 9: code.push(t.adds(rd, source(), source()), t.alu(pick(16), dest(), source())); break;
        case 10: code.push(t.movs(rd, pick(256)), t.lsli(dest(), source(), pick(32))); break;
        case 11: {
          // A busy wait on the timer, like delayMicroseconds(): a loop that is one block and makes an access in each pass.
          code.push(t.memImm(0x6800, 2, 6, 10), t.addi3(3, 2, 1 + pick(4)));
          const top = pc();
          code.push(t.memImm(0x6800, 2, 6, 10), t.alu(10, 2, 3), t.bcc(3, pc() + 4, top));
          break;
        }
        case 12: {
          // A counted loop that toggles the pin.
          code.push(t.movs(3, 2 + pick(9)));
          const top = pc();
          code.push(t.memImm(0x6000, 1, 7, 7));
          if (pick(2)) code.push(t.adds(0, 0, 3));
          code.push(t.subi8(3, 1), t.bcc(1, pc() + 2, top));
          break;
        }
        case 13: {
          // A forward branch over an access.
          const at = code.length;
          code.push(0, t.memImm(0x6000, 1, 7, [5, 6, 7][pick(3)]), t.adds(dest(), source(), source()));
          code[at] = t.bcc(pick(14), FLASH + at * 2, pc());
          break;
        }
        case 14: code.push(t.strSp(rd, pick(8)), t.ldrSp(dest(), pick(8))); break;
      case 15:
        // The instructions about the core: the interrupt mask, the special registers, the barriers and SEV.
        switch (pick(6)) {
          case 0: code.push(0xb672, t.adds(rd, source(), source()), 0xb662); break; // CPSID i ... CPSIE i
          case 1: code.push(0xf3ef, 0x8000 | (rd << 8) | 16); break; // MRS Rd, PRIMASK
          case 2: code.push(0xf3ef, 0x8000 | (rd << 8) | 5); break; // MRS Rd, IPSR
          case 3: code.push(0xf380 | rd, 0x8810); break; // MSR PRIMASK, Rd
          case 4: code.push(0xf3bf, [0x8f4f, 0x8f5f, 0x8f6f][pick(3)]); break; // DSB, DMB, ISB
          default: code.push(0xbf40); break; // SEV
        }
        break;
        default: code.push(t.nop()); break;
      }
    };
    const count = 20 + pick(30);
    for (let i = 0; i < count; i++) item();
    code.push(t.b(pc(), FLASH + body * 2));
  });
}

/** Runs a program in one of the three ways and returns everything that can tell them apart. */
function run(program: number[], way: Way, slices: number[], actions: Record<number, (chip: Inner) => void> = {}, setup?: (chip: Inner) => void) {
  const chip = createPico(program, 0);
  const inner = chip as unknown as Inner;
  inner.fast = way !== 'full';
  inner.fastPath.blocksEnabled = way === 'blocks';
  const times: number[] = [];
  chip.onChange = (time) => times.push(time);
  // How many instructions went through the full decoder (the fast path leaves the ones it does not know to it).
  let slow = 0;
  const execute = inner.chip.core.executeInstruction.bind(inner.chip.core);
  inner.chip.core.executeInstruction = () => {
    slow++;
    return execute();
  };
  setup?.(inner);
  slices.forEach((until, i) => {
    chip.run(until);
    actions[i]?.(inner);
  });
  const { core, sram } = inner.chip;
  let sum = 0;
  for (let i = 0; i < sram.length; i++) sum = (sum * 31 + sram[i]) >>> 0;
  const counter = sram[0x300] | (sram[0x301] << 8);
  return { registers: [...core.registers], flags: [core.N, core.Z, core.C, core.V], nanos: inner.clock.nanos, ram: sum, times, counter, blocks: inner.fastPath.blocks.filter(Boolean).length, slow, serial: chip.serial };
}

/** What must be equal between the ways: everything but how many blocks were made and how many instructions took the long way. */
const same = <T extends { blocks: number; slow: number }>(result: T) => ({ ...result, blocks: 0, slow: 0 });

const slicesOf = (seed: number, total: number) => {
  const next = random(seed);
  const out: number[] = [];
  for (let t = 0.1; t < total; t += 0.013 + next() * 0.2) out.push(t);
  return out;
};

/** A main loop cut into many short pieces: taken forward branches, calls and inner loops, a pin toggled by the SIO and reads of the timer; with `interrupts`, a timer alarm whose handler counts in RAM. */
function chainProgram(seed: number, interrupts: boolean): number[] {
  const TIMER = 0x40054000;
    const rnd = random(seed * 977);
    const pick = (n: number) => Math.floor(rnd() * n);
    const code: number[] = new Array(0x400).fill(t.nop());
    const at = (n: number) => FLASH + n * 2;
    const lit = (n: number) => 0x160 + n * 2;
    const load = (slot: number, rt: number, n: number) => t.ldrLit(rt, (at(lit(n)) - ((at(slot) + 4) & ~3)) >> 2);
    let s = 0;
    const put = (value: number) => {
      code[s++] = value;
    };
    const alu = () => {
      const ops = [() => t.adds(0, 0, 1), () => t.alu(1, 1, 0), () => t.lsli(2, 0, 1 + pick(5)), () => t.adds(2, 0, 1), () => t.subi8(1, pick(9)), () => t.alu(1, 0, 2), () => t.addi8(0, 1 + pick(7))];
      put(ops[pick(ops.length)]());
    };
    put(load(s, 0, 0));
    put(load(s, 1, 1));
    put(t.memImm(0x6000, 1, 0, 0)); // VTOR
    put(load(s, 5, 2)); // r5 = the timer
    put(t.movs(1, interrupts ? 1 : 0));
    put(t.memImm(0x6000, 1, 5, 0x38 / 4)); // INTE
    put(load(s, 2, 3));
    put(t.memImm(0x6000, 1, 2, 0)); // NVIC enable interrupt 0
    put(t.memImm(0x6800, 1, 5, 0x0c / 4));
    put(t.addi8(1, 11 + pick(20)));
    put(t.memImm(0x6000, 1, 5, 0x10 / 4)); // ALARM0
    put(load(s, 4, 4)); // r4 = the counter
    put(load(s, 6, 5)); // r6 = the SIO
    // Pins 0 to 2 belong to the SIO and are outputs.
    put(load(s, 0, 6));
    put(t.movs(1, 5));
    for (let pin = 0; pin < 3; pin++) put(t.memImm(0x6000, 1, 0, 1 + pin * 2));
    put(t.movs(1, 7));
    put(t.memImm(0x6000, 1, 6, 0x24 / 4)); // GPIO_OE_SET
    put(t.movs(0, 3));
    put(t.movs(1, 5));
    put(t.movs(2, 1));
    const loop = s;
    const leaves: number[] = [];
    const pieces = 6 + pick(4);
    // The leaf functions live after the main loop.
    const leafAt = (n: number) => 0x200 + n * 0x10;
    for (let k = 0; k < pieces; k++) {
      for (let i = 0, n = 1 + pick(4); i < n; i++) alu();
      switch (pick(5)) {
        case 0: {
          // A taken forward branch over a few instructions (the target block is entered by a jump, so it gets compiled).
          put(t.cmpi(0, 0));
          const skip = 1 + pick(3);
          put(t.bcc(pick(2) ? 1 : 0, at(s), at(s + 1 + skip))); // BNE / BEQ
          for (let i = 0; i < skip; i++) alu();
          break;
        }
        case 1: {
          // Always taken: r3 + 1 is never zero unless it wrapped.
          put(t.movs(3, 0));
          put(t.cmpi(3, 0));
          put(t.bcc(0, at(s), at(s + 2 + pick(2)))); // BEQ forward
          alu();
          alu();
          break;
        }
        case 2: {
          const leaf = leaves.length;
          leaves.push(leaf);
          const [hi, lo] = t.bl(at(s), at(leafAt(leaf)));
          put(hi);
          put(lo);
          break;
        }
        case 3: {
          // A pin toggled by the SIO and a read of the timer that depends on the exact cycle.
          put(t.movs(3, 1 << pick(3)));
          put(t.memImm(0x6000, 3, 6, 7)); // GPIO_OUT_XOR
          put(t.memImm(0x6800, 3, 5, 0x28 / 4)); // TIMERAWL
          put(t.adds(0, 0, 3));
          break;
        }
        default: {
          // A short counted loop of its own.
          put(t.movs(3, 2 + pick(4)));
          const top = s;
          alu();
          put(t.subi8(3, 1));
          put(t.bcc(1, at(s), at(top)));
          break;
        }
      }
    }
    put(t.b(at(s), at(loop)));
    leaves.forEach((_, leaf) => {
      s = leafAt(leaf);
      for (let i = 0, n = 1 + pick(5); i < n; i++) alu();
      put(t.bx(14));
    });
    // The handler counts in RAM, clears the alarm and arms the next one a few microseconds ahead.
    s = 0x1c0;
    const handler = s;
    put(load(s, 7, 2));
    put(t.movs(3, 1));
    put(t.memImm(0x6000, 3, 7, 0x34 / 4));
    put(t.memImm(0x6800, 3, 7, 0x0c / 4));
    put(t.addi8(3, 11 + pick(20)));
    put(t.memImm(0x6000, 3, 7, 0x10 / 4));
    put(t.memImm(0x6800, 3, 4, 0));
    put(t.addi8(3, 1));
    put(t.memImm(0x6000, 3, 4, 0));
    put(t.bx(14));
    for (let i = 0; i < 32; i++) {
      const value = i === 16 ? at(handler) | 1 : i === 0 ? RAM + 0x2000 : at(loop) | 1;
      code[0x100 + i * 2] = value & 0xffff;
      code[0x100 + i * 2 + 1] = (value >>> 16) & 0xffff;
    }
    [0xe000ed08, FLASH + 0x200, TIMER, 0xe000e100, RAM + 0x300, 0xd0000000, 0x40014000].forEach((value, n) => {
      code[lit(n)] = value & 0xffff;
      code[lit(n) + 1] = (value >>> 16) & 0xffff;
    });
    // The leaves are above 0x200 and the vectors at 0x100 to 0x140 (halfwords): they must not overlap.
  return words(code);
}

describe('Pico fast path against the full decoder', () => {
  it('gives the same registers, flags, RAM and time for random programs, cut into slices of any size', { timeout: 300_000 }, () => {
    let compiled = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const program = randomProgram(seed);
      const slices = slicesOf(seed * 7, 0.6);
      const full = run(program, 'full', slices);
      const table = run(program, 'table', slices);
      const blocks = run(program, 'blocks', slices);
      expect({ seed, ...same(table) }).toEqual({ seed, ...same(full) });
      expect({ seed, ...same(blocks) }).toEqual({ seed, ...same(full) });
      compiled += blocks.blocks;
    }
    // The programs repeat their body, so blocks must have been made, or the test would prove nothing.
    expect(compiled).toBeGreaterThan(100);
  });

  it('drops the decoded instructions and the blocks when the code in the flash is written', { timeout: 120_000 }, () => {
    // A loop that adds 1 to R0; after a while the ADDS #1 is overwritten by ADDS #3 from outside, as a DMA transfer or a debugger would.
    const program = words([t.movs(0, 0), t.addi8(0, 1), t.nop(), t.b(FLASH + 6, FLASH + 2), t.loop]);
    const slices = [0.2, 0.4, 0.6, 0.8];
    const edit = (chip: Inner) => chip.chip.writeUint32(FLASH, (t.movs(0, 0) | (t.addi8(0, 3) << 16)) >>> 0);
    const results = (['full', 'table', 'blocks'] as const).map((way) => run(program, way, slices, { 1: edit }));
    expect(same(results[1])).toEqual(same(results[0]));
    expect(same(results[2])).toEqual(same(results[0]));
    expect(results[2].blocks).toBeGreaterThan(0);
    // The loop was not run with 1 for all of the time.
    expect(results[0].registers[0]).not.toBe(0);
  });

  it('keeps what was decoded when the write is to the flash controls, and drops it when it is to the flash', { timeout: 120_000 }, () => {
    const program = words([t.movs(0, 0), t.addi8(0, 1), t.nop(), t.b(FLASH + 6, FLASH + 2), t.loop]);
    const chip = createPico(program, 0);
    const inner = chip as unknown as Inner;
    inner.fast = true;
    inner.fastPath.blocksEnabled = true;
    chip.run(0.5);
    const made = () => inner.fastPath.blocks.filter((b) => b !== undefined).length;
    expect(made()).toBeGreaterThan(0);
    const before = made();
    // The SSI (0x18000000) and XIP_CTRL (0x14000000) are not the program.
    inner.chip.writeUint32(0x18000000, 0);
    inner.chip.writeUint32(0x14000000, 0);
    expect(made()).toBe(before);
    // A real write to the flash still drops it.
    inner.chip.writeUint32(FLASH, (t.movs(0, 0) | (t.addi8(0, 3) << 16)) >>> 0);
    expect(made()).toBe(0);
  });

  it('sleeping with no alarm pending jumps to the end of the slice instead of ticking a nanosecond at a time', () => {
    // WFI in a loop, with nothing that can wake the core.
    const program = words([0xbf30, t.b(FLASH + 2, FLASH), t.loop]);
    const chip = createPico(program, 0);
    const inner = chip as unknown as Inner & { clock: { tick(n: number): void } };
    let ticks = 0;
    const tick = inner.clock.tick.bind(inner.clock);
    inner.clock.tick = (n: number) => {
      ticks++;
      tick(n);
    };
    chip.run(5);
    expect(ticks).toBeLessThan(100);
    expect(chip.time).toBeCloseTo(5, 5);
  });

  it('sleeps in whole nanoseconds also with an alarm pending, so both ways of running end the slice at the same instant', () => {
    const program = words([0xbf30, t.b(FLASH + 2, FLASH), t.loop]);
    for (const fast of [true, false]) {
      const chip = createPico(program, 0);
      const inner = chip as unknown as Inner & { clock: { tick(n: number): void; createAlarm(callback: () => void): { schedule(nanos: number): void } } };
      inner.fast = fast;
      let fired = 0;
      inner.clock.createAlarm(() => fired++).schedule(1000.3);
      chip.run(0.0025);
      // The alarm is reached at 1001 ns and the slice ends at the next whole nanosecond after 2500: no fraction is left in the clock.
      expect(fired).toBe(1);
      expect(inner.clock.nanos).toBe(Math.ceil(0.0025 * 1e6));
    }
  });

  it('follows a program that changes its own code with a store to the flash', { timeout: 120_000 }, () => {
    const at = (n: number) => FLASH + n * 2;
    const code: number[] = [];
    code.push(0, 0); // the loads of R1 and R2, patched below
    code.push(t.movs(0, 0), t.movs(3, 0));
    const top = code.length;
    code.push(t.addi8(0, 1), t.addi8(3, 1), t.cmpi(3, 200));
    code.push(t.bcc(1, at(code.length), at(top)));
    code.push(t.memImm(0x6000, 2, 1, 0)); // str r2,[r1]: overwrites the first two instructions of the loop
    code.push(t.movs(3, 0));
    code.push(t.b(at(code.length), at(top)));
    while (code.length % 2) code.push(t.nop());
    const literal = code.length;
    code.push(at(top) & 0xffff, (at(top) >>> 16) & 0xffff); // the address of the loop
    code.push(t.addi8(0, 5), t.addi8(3, 0)); // what goes there: R0 grows by 5 and R3 stays
    code[0] = t.ldrLit(1, (at(literal) - ((at(0) + 4) & ~3)) >> 2);
    code[1] = t.ldrLit(2, (at(literal + 2) - ((at(1) + 4) & ~3)) >> 2);
    const program = words(code);
    const slices = slicesOf(3, 0.4);
    const results = (['full', 'table', 'blocks'] as const).map((way) => run(program, way, slices));
    expect(same(results[1])).toEqual(same(results[0]));
    expect(same(results[2])).toEqual(same(results[0]));
    // R0 passed 200 with steps of 1 and then went on with steps of 5, a long way past anything the old loop could give.
    expect(results[0].registers[0]).toBeGreaterThan(400);
    expect(results[2].blocks).toBeGreaterThan(0);
  });

  it('takes timer interrupts in the middle of a compiled loop', { timeout: 300_000 }, () => {
    // The vector table is at 0x100; alarm 0 of the timer goes off about every 29 us and its handler counts in RAM. The main loop keeps computing.
    const TIMER = 0x40054000;
    const code: number[] = new Array(0xe0).fill(t.nop());
    const at = (n: number) => FLASH + n * 2;
    // Halfwords: 0 setup and main loop, 0x40 handler, 0x80 vector table (32 entries), 0xc0 constants.
    const lit = (n: number) => 0xc0 + n * 2;
    const load = (slot: number, rt: number, n: number) => t.ldrLit(rt, (at(lit(n)) - ((at(slot) + 4) & ~3)) >> 2);
    let s = 0;
    const put = (value: number) => {
      code[s++] = value;
    };
    put(load(s, 0, 0)); // r0 = the address of VTOR
    put(load(s, 1, 1)); // r1 = the vector table
    put(t.memImm(0x6000, 1, 0, 0));
    put(load(s, 0, 2)); // r0 = the timer
    put(t.movs(1, 1));
    put(t.memImm(0x6000, 1, 0, 0x38 / 4)); // INTE = 1
    put(load(s, 2, 3)); // r2 = NVIC ISER
    put(t.memImm(0x6000, 1, 2, 0)); // enable interrupt 0
    put(t.memImm(0x6800, 1, 0, 0x0c / 4)); // r1 = TIMELR
    put(t.addi8(1, 29));
    put(t.memImm(0x6000, 1, 0, 0x10 / 4)); // ALARM0
    put(load(s, 4, 4)); // r4 = the counter, in RAM
    put(load(s, 5, 2)); // r5 = the timer
    put(load(s, 6, 5)); // r6 = the SIO
    put(t.movs(0, 0));
    put(t.movs(1, 7));
    put(t.movs(2, 3));
    const loop = s;
    put(t.adds(0, 0, 1));
    put(t.alu(1, 1, 0));
    put(t.lsli(2, 0, 3));
    put(t.adds(3, 2, 1));
    put(t.memImm(0x6000, 3, 4, 2));
    put(t.memImm(0x6800, 2, 4, 2));
    put(t.memImm(0x6800, 7, 5, 3)); // r7 = TIMELR: depends on the exact cycle of the load
    put(t.adds(0, 0, 7));
    put(t.memImm(0x6000, 3, 6, 7)); // GPIO_OUT_XOR
    put(t.memImm(0x6800, 7, 6, 1)); // GPIO_IN
    // Forcing the interrupt (INTF) is taken before the next instruction, which would clear it again.
    put(t.movs(7, 1));
    put(t.memImm(0x6000, 7, 5, 0x3c / 4));
    put(t.movs(7, 0));
    put(t.memImm(0x6000, 7, 5, 0x3c / 4));
    put(t.addi8(2, 1));
    put(t.cmpi(2, 200));
    put(t.bcc(1, at(s), at(loop)));
    put(t.b(at(s), at(loop)));
    // The handler clears the alarm, arms the next one and counts in RAM at [r4].
    s = 0x40;
    const handler = s;
    put(load(s, 0, 2));
    put(t.movs(1, 1));
    put(t.memImm(0x6000, 1, 0, 0x34 / 4)); // INTR: clear
    put(t.movs(1, 0));
    put(t.memImm(0x6000, 1, 0, 0x3c / 4)); // INTF: not forced any more
    put(t.movs(1, 1));
    put(t.memImm(0x6800, 1, 0, 0x0c / 4));
    put(t.addi8(1, 29));
    put(t.memImm(0x6000, 1, 0, 0x10 / 4));
    put(load(s, 2, 4));
    put(t.memImm(0x6800, 3, 2, 0));
    put(t.addi8(3, 1));
    put(t.memImm(0x6000, 3, 2, 0));
    put(t.bx(14)); // the return from the exception (0xfffffff9) goes back to the full decoder, the rest of the handler runs in the fast path
    // The vector table: the stack, then the exceptions; interrupt 0 is entry 16.
    for (let i = 0; i < 32; i++) {
      const value = i === 16 ? at(handler) | 1 : i === 0 ? RAM + 0x2000 : at(loop) | 1;
      code[0x80 + i * 2] = value & 0xffff;
      code[0x80 + i * 2 + 1] = (value >>> 16) & 0xffff;
    }
    [0xe000ed08, FLASH + 0x100, TIMER, 0xe000e100, RAM + 0x300, 0xd0000000].forEach((value, n) => {
      code[lit(n)] = value & 0xffff;
      code[lit(n) + 1] = (value >>> 16) & 0xffff;
    });
    const program = words(code);
    const slices = slicesOf(11, 2.5);
    const results = (['full', 'table', 'blocks'] as const).map((way) => run(program, way, slices));
    // About 18 interrupts in 2.5 ms, and the fast ways must see the same ones at the same instructions.
    expect(results[0].counter).toBeGreaterThan(10);
    expect(same(results[1])).toEqual(same(results[0]));
    expect(same(results[2])).toEqual(same(results[0]));
    expect(results[2].blocks).toBeGreaterThan(0);
  });
  it('runs the loops of random programs (forward branches, calls, a timer interrupt) the same in blocks as in the full decoder, with alarms landing anywhere', { timeout: 300_000 }, () => {
    let chained = 0;
    let changes = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const program = chainProgram(seed, true);
      const slices = slicesOf(seed * 13, 0.7);
      const results = (['full', 'table', 'blocks'] as const).map((way) => run(program, way, slices));
      expect({ seed, ...same(results[1]) }).toEqual({ seed, ...same(results[0]) });
      expect({ seed, ...same(results[2]) }).toEqual({ seed, ...same(results[0]) });
      expect(results[0].counter).toBeGreaterThan(5);
      changes += results[0].times.length;
      chained += results[2].blocks;
    }
    expect(chained).toBeGreaterThan(30);
    // The pins must have changed (the pin changes and their times are compared too).
    expect(changes).toBeGreaterThan(100);
  });

  it('goes from one block into the next without the dispatch loop (real chained calls are counted): same registers and time with the slices ending anywhere in the chain', { timeout: 300_000 }, () => {
    let chained = 0;
    for (let seed = 1; seed <= 12; seed++) {
      // A ring of 4 to 8 blocks of random length; each ends with a jump back to the one below it (a forward jump would be followed into the same block).
      const rnd = random(seed * 31);
      const count = 4 + Math.floor(rnd() * 5);
      const code: number[] = new Array(0x400).fill(t.nop());
      const starts = Array.from({ length: count }, (_, k) => 0x40 + (count - 1 - k) * 0x20);
      code[0] = t.b(FLASH, FLASH + starts[0] * 2);
      starts.forEach((at, k) => {
        const length = 2 + Math.floor(rnd() * 8);
        for (let i = 0; i < length; i++) code[at + i] = [t.adds(0, 0, 1), t.addi8(1, 1 + k), t.alu(1, 1, 0), t.adds(2, 2, 1)][Math.floor(rnd() * 4)];
        code[at + length] = t.b(FLASH + (at + length) * 2, FLASH + starts[(k + 1) % count] * 2);
      });
      const program = words(code);
      const slices = slicesOf(seed * 13, 0.7).concat([0.9, 0.9 + 5.3e-6, 0.9 + 1.3e-5]);
      const watch = (chip: Inner) => {
        const blocks = chip.fastPath.blocks as ((room: number, base: number) => number)[];
        let depth = 0;
        blocks.forEach((block, index) => {
          if (typeof block !== 'function' || (block as { seen?: boolean }).seen) return;
          const wrapper = (room: number, from: number) => {
            if (depth > 0) chained++;
            depth++;
            try {
              return block(room, from);
            } finally {
              depth--;
            }
          };
          (wrapper as { seen?: boolean }).seen = true;
          blocks[index] = wrapper;
        });
      };
      const full = run(program, 'full', slices);
      const blocks = run(program, 'blocks', slices, Object.fromEntries(slices.map((_, i) => [i, watch])));
      expect({ seed, ...same(blocks) }).toEqual({ seed, ...same(full) });
    }
    // With chaining off every call comes from the dispatch loop and this is 0.
    expect(chained).toBeGreaterThan(1000);
  });

  it('cuts a chain of blocks at 48 deep: the stack stays small, and the result is the one of the full decoder', { timeout: 120_000 }, () => {
    // A ring of blocks: each one ends with a jump back to the one below it, and the lowest jumps forward to the highest, so that every block
    // calls the next from its own end for as long as the slice lasts (tens of thousands of blocks). Without a cap the calls nest until the stack is gone.
    const BLOCKS = 6;
    const base = 0x40;
    const start = (k: number) => base + (BLOCKS - 1 - k) * 0x10;
    const code: number[] = new Array(0x200).fill(t.nop());
    code[0] = t.b(FLASH, FLASH + start(0) * 2);
    for (let k = 0; k < BLOCKS; k++) {
      const at = start(k);
      code[at] = t.adds(0, 0, 1);
      code[at + 1] = t.addi8(1, k + 1);
      code[at + 2] = t.alu(1, 1, 0);
      code[at + 3] = t.adds(2, 2, 1);
      const to = start((k + 1) % BLOCKS);
      code[at + 4] = t.b(FLASH + (at + 4) * 2, FLASH + to * 2);
    }
    const program = words(code);
    const slices = [0.3, 0.6, 1.0, 2.0];
    let deepest = 0;
    let calls = 0;
    const watch = (chip: Inner) => {
      // The blocks are looked up in this array every time one goes on into the next, so a wrapper in it sees the whole chain.
      const blocks = chip.fastPath.blocks as ((room: number, base: number) => number)[];
      let depth = 0;
      blocks.forEach((block, index) => {
        if (typeof block !== 'function') return;
        blocks[index] = (room, from) => {
          calls++;
          deepest = Math.max(deepest, ++depth);
          const used = block(room, from);
          depth--;
          return used;
        };
      });
    };
    const full = run(program, 'full', slices);
    const blocks = run(program, 'blocks', slices, { 0: watch });
    expect(same(blocks)).toEqual(same(full));
    expect(blocks.blocks).toBeGreaterThanOrEqual(BLOCKS);
    expect(calls).toBeGreaterThan(1000);
    // One call from the dispatch loop and 48 more from the blocks themselves.
    expect(deepest).toBe(49);
  });

  it('stops a chain of blocks where the time of the slice runs out, whichever cycle that is', { timeout: 300_000 }, () => {
    // Each slice ends one cycle (8 ns) after the last, or a little off the grid of cycles, so the end of the slice falls on every instruction of the
    // loop in turn, including the last cycle of the instruction that leaves a block and the very boundary between two blocks.
    let changes = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const program = chainProgram(seed, false);
      for (const step of [8e-6, 5.3e-6]) {
        const slices = [0.06];
        for (let i = 0; i < 300; i++) slices.push(slices[slices.length - 1] + step);
        const results = (['full', 'table', 'blocks'] as const).map((way) => run(program, way, slices));
        expect({ seed, step, ...same(results[1]) }).toEqual({ seed, step, ...same(results[0]) });
        expect({ seed, step, ...same(results[2]) }).toEqual({ seed, step, ...same(results[0]) });
        expect(results[2].blocks).toBeGreaterThan(2);
        changes += results[0].times.length;
      }
    }
    expect(changes).toBeGreaterThan(100);
  });

  it('keeps going inside a block after accesses to the SIO, the timer and the UART: same pin changes, serial output, registers and time', { timeout: 300_000 }, () => {
    let compiled = 0;
    let changes = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const program = peripheralProgram(seed);
      const slices = slicesOf(seed * 13, 0.4);
      const full = run(program, 'full', slices);
      const table = run(program, 'table', slices);
      const blocks = run(program, 'blocks', slices);
      expect({ seed, ...same(table) }).toEqual({ seed, ...same(full) });
      expect({ seed, ...same(blocks) }).toEqual({ seed, ...same(full) });
      compiled += blocks.blocks;
      changes += full.times.length;
      // Almost nothing here needs the full decoder once the program is running (only what follows an unmasking of the interrupts).
      expect(blocks.slow).toBeLessThan(full.slow / 20);
    }
    expect(compiled).toBeGreaterThan(60);
    expect(changes).toBeGreaterThan(5000);
  });

  it('ends a block when an access arms an alarm that falls inside it, and takes the interrupt at the same instruction', { timeout: 300_000 }, () => {
    // The main loop reads the timer and sets alarm 0 one microsecond ahead, with a long run of instructions after the write in the same block; the alarm
    // lands anywhere in it. The handler counts in RAM and clears the interrupt.
    const TIMER = 0x40054000;
    const code: number[] = new Array(0x180).fill(t.nop());
    const at = (n: number) => FLASH + n * 2;
    const lit = (n: number) => 0x170 + n * 2;
    const load = (slot: number, rt: number, n: number) => t.ldrLit(rt, (at(lit(n)) - ((at(slot) + 4) & ~3)) >> 2);
    let s = 0;
    const put = (value: number) => {
      code[s++] = value;
    };
    put(load(s, 0, 0));
    put(load(s, 1, 1));
    put(t.memImm(0x6000, 1, 0, 0)); // VTOR
    put(load(s, 5, 2)); // r5 = the timer
    put(t.movs(1, 1));
    put(t.memImm(0x6000, 1, 5, 0x38 / 4)); // INTE = 1
    put(load(s, 2, 3));
    put(t.memImm(0x6000, 1, 2, 0)); // NVIC enable interrupt 0
    put(load(s, 4, 4)); // r4 = the counter
    put(t.movs(2, 1));
    put(t.movs(3, 3));
    const loop = s;
    put(0xb672); // CPSID i: the alarm that comes while the mask is set is taken at the CPSIE
    put(t.memImm(0x6800, 0, 5, 3)); // r0 = TIMELR
    put(t.addi8(0, 1));
    put(t.memImm(0x6000, 0, 5, 0x10 / 4)); // ALARM0 = now + 1 us
    for (let i = 0; i < 24; i++) put([t.adds(2, 2, 3), t.alu(1, 2, 3), t.lsli(3, 2, 1), t.subi8(3, 1)][i % 4]);
    put(0xb662); // CPSIE i
    for (let i = 0; i < 6; i++) put([t.adds(2, 2, 3), t.alu(1, 2, 3), t.lsli(3, 2, 1)][i % 3]);
    // The same with MSR PRIMASK.
    put(t.movs(0, 1));
    put(0xf380);
    put(0x8810);
    for (let i = 0; i < 5; i++) put([t.adds(2, 2, 3), t.lsli(3, 2, 1), t.alu(1, 2, 3)][i % 3]);
    put(t.movs(0, 0));
    put(0xf380);
    put(0x8810);
    put(t.adds(2, 2, 3));
    // An interrupt that is forced while the mask is set (nothing to do with the alarm) is taken right at the unmasking, by CPSIE and by MSR.
    for (const unmask of [() => put(0xb662), () => (put(t.movs(0, 0)), put(0xf380), put(0x8810))]) {
      put(0xb672);
      put(t.movs(0, 1));
      put(t.memImm(0x6000, 0, 5, 0x3c / 4)); // INTF = 1
      put(t.adds(2, 2, 3));
      put(t.alu(1, 2, 3));
      unmask();
      put(t.adds(3, 3, 2));
      put(t.lsli(2, 3, 2));
    }
    put(t.memImm(0x6800, 1, 5, 0x28 / 4)); // TIMERAWL, in the middle of the work
    put(t.adds(2, 2, 1));
    put(t.b(at(s), at(loop)));
    s = 0x100;
    const handler = s;
    put(load(s, 0, 2));
    put(t.movs(1, 1));
    put(t.memImm(0x6000, 1, 0, 0x34 / 4)); // INTR: clear
    put(t.movs(1, 0));
    put(t.memImm(0x6000, 1, 0, 0x3c / 4)); // INTF: not forced any more
    put(t.memImm(0x6800, 1, 4, 0));
    put(t.addi8(1, 1));
    put(t.memImm(0x6000, 1, 4, 0));
    // Where the interrupt landed: the sum of the program counters it interrupted (the stacked one) is kept in RAM, so any delay shows.
    put(t.ldrSp(1, 6));
    put(t.memImm(0x6800, 2, 4, 1));
    put(t.adds(2, 2, 1));
    put(t.memImm(0x6000, 2, 4, 1));
    put(t.bx(14));
    for (let i = 0; i < 32; i++) {
      const value = i === 16 ? at(handler) | 1 : i === 0 ? RAM + 0x2000 : at(loop) | 1;
      code[0x120 + i * 2] = value & 0xffff;
      code[0x120 + i * 2 + 1] = (value >>> 16) & 0xffff;
    }
    [0xe000ed08, FLASH + 0x240, TIMER, 0xe000e100, RAM + 0x300].forEach((value, n) => {
      code[lit(n)] = value & 0xffff;
      code[lit(n) + 1] = (value >>> 16) & 0xffff;
    });
    const program = words(code);
    const slices = slicesOf(5, 1.5);
    const results = (['full', 'table', 'blocks'] as const).map((way) => run(program, way, slices));
    expect(results[0].counter).toBeGreaterThan(20);
    expect(same(results[1])).toEqual(same(results[0]));
    expect(same(results[2])).toEqual(same(results[0]));
    expect(results[2].blocks).toBeGreaterThan(0);
    // The handler (19 instructions) runs in the fast path: per interrupt only the entry, the return and what follows each unmasking take the long way.
    expect(results[2].slow).toBeLessThan(results[2].counter * 12);
  });

  it('stops a block after an access that wrote the code it is running (a pin listener patches the flash)', { timeout: 120_000 }, () => {
    const at = (n: number) => FLASH + n * 2;
    let patched = 0;
    const program = peripheralImage((code, pc) => {
      if (code.length % 2 === 0) code.push(t.nop()); // the patched instruction goes at an even halfword, so a word write covers it
      const top = code.length;
      code.push(t.memImm(0x6000, 1, 7, 7)); // the pin changes: the listener may write the flash
      patched = code.length;
      code.push(t.addi8(0, 1), t.addi8(2, 2)); // the first is patched to add 5
      for (let i = 0; i < 6; i++) code.push(t.adds(3, 3, 0), t.alu(1, 2, 3));
      code.push(t.b(pc(), at(top)));
    });
    // A word at an even halfword: the patched instruction and its neighbour.
    expect(patched % 2).toBe(0);
    const slices = slicesOf(9, 0.5);
    let calls = 0;
    const listen = (chip: Inner) =>
      chip.chip.gpio[25].addListener(() => {
        if (++calls === 300) chip.chip.writeUint32(at(patched), (t.addi8(0, 5) | (t.addi8(2, 2) << 16)) >>> 0);
      });
    const results = (['full', 'table', 'blocks'] as const).map((way) => {
      calls = 0;
      return run(program, way, slices, {}, listen);
    });
    expect(same(results[1])).toEqual(same(results[0]));
    expect(same(results[2])).toEqual(same(results[0]));
    expect(results[2].blocks).toBeGreaterThan(0);
    // The patch really took place (300 changes in half a millisecond are far less than what ran).
    expect(calls).toBeGreaterThan(300);
  });
  it('runs code that lives in the RAM, and drops it when a store (the program, or a transfer from outside) changes it', { timeout: 300_000 }, () => {
    // The main loop copies a small function into the RAM and calls it; the function toggles the pin, counts down and reads the timer. After the 50th
    // call the program overwrites the first word of the function with another count, as a program that patches itself would.
    const at = (n: number) => FLASH + n * 2;
    const fn = [t.memImm(0x6000, 1, 7, 7), t.movs(2, 9), t.subi8(2, 1), t.bcc(1, RAM + 0x406, RAM + 0x404), t.memImm(0x6800, 0, 6, 3), t.bx(14), t.nop(), t.nop()];
    const patched = (t.memImm(0x6000, 1, 7, 7) | (t.movs(2, 3) << 16)) >>> 0;
    // `last` patches the last halfword of the function (its `bx lr`) with a store of a halfword, which is where the range of decoded code ends.
    const build = (patchAt: number | null, last = false) =>
      peripheralImage((code, pc) => {
        const poolSlots: number[] = [];
        const load = (rt: number) => {
          poolSlots.push(code.length);
          code.push(0);
          return rt;
        };
        for (let w = 0; w < 4; w++) {
          load(0);
          code.push(t.memImm(0x6000, 0, 4, w));
        }
        code.push(t.addi3(3, 4, 1));
        const top = pc();
        code.push(t.blx(3), t.memImm(0x6800, 2, 4, 8), t.addi8(2, 1), t.memImm(0x6000, 2, 4, 8));
        if (patchAt !== null) {
          code.push(t.cmpi(2, patchAt));
          code.push(t.bcc(1, pc(), pc() + 2 + 4));
          load(0);
          code.push(last ? t.memImm(0x8000, 0, 4, 5) : t.memImm(0x6000, 0, 4, 0));
        }
        code.push(t.b(pc(), top));
        if (code.length % 2) code.push(t.nop());
        const pool = code.length;
        const words32 = [fn[0] | (fn[1] << 16), fn[2] | (fn[3] << 16), fn[4] | (fn[5] << 16), fn[6] | (fn[7] << 16), last ? t.bx(3) : patched];
        words32.forEach((w) => code.push(w & 0xffff, (w >>> 16) & 0xffff));
        poolSlots.forEach((slot, n) => (code[slot] = t.ldrLit(0, (at(pool + n * 2) - ((at(slot) + 4) & ~3)) >> 2)));
      });
    for (const [name, program, actions] of [
      ['a store of the program', build(50), {}],
      ['a write from outside', build(null), { 1: (chip: Inner) => chip.chip.writeUint32(RAM + 0x400, patched) }],
      // The store lands on the very last halfword of the decoded code: the end of the range counts.
      ['a store to the last halfword', build(50, true), {}],
    ] as const) {
      const slices = slicesOf(21, 0.5);
      const results = (['full', 'table', 'blocks'] as const).map((way) => run(program, way, slices, actions));
      expect({ name, ...same(results[1]) }).toEqual({ name, ...same(results[0]) });
      expect({ name, ...same(results[2]) }).toEqual({ name, ...same(results[0]) });
      // The pin toggled (more than the function does with the count it started with), and the function was compiled.
      expect(results[0].times.length).toBeGreaterThan(100);
      expect(results[2].blocks).toBeGreaterThan(0);
      expect(results[2].slow).toBeLessThan(200);
    }
  });
  it('drops the blocks made before the first code in the RAM was seen, which have no checks for stores to it', { timeout: 300_000 }, () => {
    // A loop that stores a word to a place in the RAM is reached often enough to be compiled while the only code is in the flash. Then a function
    // in the RAM runs for the first time, and afterwards the same loop is pointed at the function and overwrites it with nops. The compiled
    // loop must have been thrown away when the code in the RAM was first decoded, or it never notices that it wrote code.
    const code: number[] = [];
    const pc = () => FLASH + code.length * 2;
    const pool = [RAM + 0x400, RAM + 0x600, 0xbf00bf00, (t.movs(3, 7) | (t.adds(0, 0, 3) << 16)) >>> 0, (t.bx(14) | (t.nop() << 16)) >>> 0, RAM + 0x401];
    const loads: [number, number, number][] = [];
    const lit = (rt: number, n: number) => {
      loads.push([code.length, rt, n]);
      code.push(0);
    };
    lit(4, 0);
    lit(1, 1);
    lit(5, 2);
    lit(7, 5);
    lit(0, 3);
    code.push(t.memImm(0x6000, 0, 4, 0));
    lit(0, 4);
    code.push(t.memImm(0x6000, 0, 4, 1), t.movs(0, 0));
    const outer = pc();
    // The inner loop is reached 30 times before the function is called, which is more than it takes to be compiled.
    code.push(t.movs(2, 30));
    const again = pc();
    // The jump to the next halfword makes the loop start where a jump lands, as a compiled block only does (the first store is made inside it).
    code.push(t.movs(6, 0), t.b(pc() + 2, pc() + 4));
    const loop = pc();
    code.push(t.memImm(0x6000, 5, 1, 0), t.addi8(6, 1), t.cmpi(6, 4));
    code.push(t.bcc(1, pc(), loop));
    code.push(t.subi8(2, 1), t.bcc(1, pc() + 2, again));
    code.push(t.movs(3, 0), t.blx(7), t.hi(2, 1, 4));
    code.push(t.b(pc(), outer));
    if (code.length % 2) code.push(t.nop());
    const base = code.length;
    pool.forEach((word) => code.push(word & 0xffff, word >>> 16));
    loads.forEach(([slot, rt, n]) => (code[slot] = t.ldrLit(rt, (FLASH + (base + n * 2) * 2 - ((FLASH + slot * 2 + 4) & ~3)) >> 2)));
    const program = words(code);
    const slices = slicesOf(33, 0.4);
    const results = (['full', 'table', 'blocks'] as const).map((way) => run(program, way, slices));
    expect(same(results[1])).toEqual(same(results[0]));
    expect(same(results[2])).toEqual(same(results[0]));
    // The function ran with its first instruction in place once, and then only as the nops that replaced it: R3 stayed 0 and R0 is the 7 of the first call.
    expect(results[0].registers[0]).toBe(7);
    expect(results[2].blocks).toBeGreaterThan(0);
  });
});

// Cases found by reading the fast path against the full decoder: each one differed before it was fixed.
describe('Pico fast path: cases the audit found', () => {
  const at = (n: number) => FLASH + n * 2;
  const put32 = (code: number[], slot: number, value: number) => {
    code[slot] = value & 0xffff;
    code[slot + 1] = (value >>> 16) & 0xffff;
  };
  const threeWays = (program: number[], slices: number[], setup?: (chip: Inner) => void) => {
    const results = (['full', 'table', 'blocks'] as const).map((way) => run(program, way, slices, {}, setup));
    expect(same(results[1])).toEqual(same(results[0]));
    expect(same(results[2])).toEqual(same(results[0]));
    return results;
  };

  it('notices a store to the second halfword of a 32-bit instruction in the RAM (MRS)', { timeout: 60_000 }, () => {
    // A RAM loop reads a special register into r0 with a 32-bit MRS; after 100 turns a halfword store rewrites only the second halfword, so the same
    // instruction reads another register into r1. Both ways round: PRIMASK to IPSR and back.
    for (const [first, second] of [[0x8010, 0x8105], [0x8005, 0x8110]]) {
      const code: number[] = new Array(0x40).fill(t.nop());
      const lit = (n: number) => 0x20 + n * 2;
      let s = 0;
      const put = (v: number) => (code[s++] = v);
      const load = (rt: number, n: number) => put(t.ldrLit(rt, (at(lit(n)) - ((at(s) + 4) & ~3)) >> 2));
      load(0, 0);
      load(3, 1);
      load(4, 2);
      put(t.movs(1, 0x55));
      put(t.movs(2, 0));
      put(t.bx(0));
      [RAM + 0x101, second, RAM + 0x106].forEach((v, n) => put32(code, lit(n), v));
      // At 0x100: add, compare, MRS (two halfwords), a branch that skips the store until the 100th turn, the store, back to the start.
      const routine = [t.addi8(2, 1), t.cmpi(2, 100), 0xf3ef, first, 0xd100, t.memImm(0x8000, 3, 4, 0), 0xe7f8];
      const setup = (chip: Inner) => routine.forEach((h, i) => ((chip.chip.sram[0x100 + i * 2] = h & 0xff), (chip.chip.sram[0x101 + i * 2] = h >> 8)));
      const results = threeWays(words(code), [0.2], setup);
      // The rewritten instruction ran: it wrote r1 (0 in both ways, as IPSR and PRIMASK are 0 here) over the 0x55 it started with.
      expect(results[0].registers[1]).toBe(0);
    }
  });
  it('keeps the low bit of the program counter clear inside an interrupt handler, as the hardware does', { timeout: 60_000 }, () => {
    // The vector has the Thumb bit set, which the library leaves in the program counter. A handler that reads it (MOV Rd, PC and ADD Rd, PC) must
    // see the same with the full decoder as with the fast path, after instructions the fast path ran.
    const code: number[] = new Array(0x100).fill(t.nop());
    const lit = (n: number) => 0xc0 + n * 2;
    let s = 0;
    const put = (v: number) => (code[s++] = v);
    const load = (rt: number, n: number) => put(t.ldrLit(rt, (at(lit(n)) - ((at(s) + 4) & ~3)) >> 2));
    load(0, 0); load(1, 1); put(t.memImm(0x6000, 1, 0, 0)); // VTOR
    load(2, 2); put(t.movs(1, 1)); put(t.memImm(0x6000, 1, 2, 0)); // ISER: enable interrupt 0
    load(2, 3); put(t.memImm(0x6000, 1, 2, 0)); // ISPR: make it pending
    const idle = s;
    put(t.b(at(s), at(idle)));
    s = 0x40;
    const handler = s;
    put(t.movs(1, 0));
    const top = s;
    put(t.addi8(1, 1)); put(t.cmpi(1, 100)); put(t.bcc(1, at(s), at(top)));
    put(0x4678); // mov r0, pc
    put(t.hi(0, 0, 15)); // add r0, pc
    put(t.b(at(s), at(s)));
    // The vector table at halfword 0x80: the handler of interrupt 0 is the 16th entry.
    for (let i = 0; i < 32; i++) put32(code, 0x80 + i * 2, i === 16 ? at(handler) | 1 : i === 0 ? RAM + 0x2000 : at(idle) | 1);
    [0xe000ed08, FLASH + 0x100, 0xe000e100, 0xe000e200].forEach((v, n) => put32(code, lit(n), v));
    const results = threeWays(words(code), [0.05]);
    // The handler ran to its last instruction, and r0 has the program counter without the low bit (an even number).
    expect(results[0].registers[1]).toBe(100);
    expect(results[0].registers[0] & 1).toBe(0);
    expect(results[0].registers[15] & 1).toBe(0);
  });
  it('returns from an exception to an odd stacked address with the low bit cleared, so the fast path keeps running the code there', { timeout: 60_000 }, () => {
    // A hand-made frame (a handler may write one): the return address has its Thumb bit set. The program counter has no low bit, and a loop
    // there must run in the fast path and give the result it gives at the even address.
    const loop = [t.movs(0, 0), t.addi8(0, 1), t.nop(), t.b(FLASH + 0x206, FLASH + 0x202)];
    const code: number[] = new Array(0x200).fill(t.nop());
    loop.forEach((v, i) => (code[0x100 + i] = v));
    const results = [0, 1].map((odd) => {
      const chip = createPico(words(code), 0);
      const inner = chip as unknown as Inner;
      const core = inner.chip.core as unknown as Inner['chip']['core'] & { SPmain: number; currentMode: number; exceptionReturn(code: number): void };
      let slow = 0;
      const execute = core.executeInstruction.bind(core);
      core.executeInstruction = () => {
        slow++;
        return execute();
      };
      inner.chip.sram.fill(0, 0x1000, 0x1020);
      const frame = new DataView(inner.chip.sram.buffer, inner.chip.sram.byteOffset + 0x1000);
      frame.setUint32(0x18, (FLASH + 0x202 + odd) >>> 0, true);
      frame.setUint32(0x1c, 0x01000000, true);
      core.SPmain = RAM + 0x1000;
      core.currentMode = 1;
      core.exceptionReturn(0xfffffff9);
      expect(core.registers[15] & 1).toBe(0);
      chip.run(0.5);
      return { r0: core.registers[0], slow };
    });
    expect(results[1].r0).toBe(results[0].r0);
    expect(results[1].slow).toBe(results[0].slow);
    expect(results[1].slow).toBeLessThan(10);
  });
  it('does `blx lr` as the hardware does: the jump goes to the old LR, which the return address then replaces (the library falls through)', { timeout: 60_000 }, () => {
    // r0 is the address of the target (with the Thumb bit); LR is made equal to it and `blx lr` called in a loop. A fall-through would count in r1.
    const code = [t.ldrLit(0, 4), t.nop(), 0x4686, 0x47f0, t.addi8(1, 1), t.b(FLASH + 10, FLASH + 4), t.addi8(2, 1), t.b(FLASH + 14, FLASH + 4), 0, 0, (FLASH + 12) & 0xffff, FLASH >>> 16];
    code[10] = ((FLASH + 12) | 1) & 0xffff;
    code[11] = FLASH >>> 16;
    const results = threeWays(words(code), [0.1, 0.3]);
    expect(results[0].registers[1]).toBe(0);
    expect(results[0].registers[2]).toBeGreaterThan(1000);
    // LR holds the return address: the instruction after the blx, with the Thumb bit.
    expect(results[0].registers[14]).toBe((FLASH + 8) | 1);
    expect(results[2].blocks).toBeGreaterThan(0);
  });
  it('goes on correctly in a block after an access changes the clock rate (a pin listener sets 200 MHz and 125 MHz in turn)', { timeout: 120_000 }, () => {
    const lit = (n: number) => 0x60 + n * 2;
    const code: number[] = new Array(0x100).fill(t.nop());
    let s = 0;
    const put = (v: number) => (code[s++] = v);
    const load = (rt: number, n: number) => put(t.ldrLit(rt, (at(lit(n)) - ((at(s) + 4) & ~3)) >> 2));
    load(0, 0); put(t.movs(1, 5)); put(t.memImm(0x6000, 1, 0, 0)); // GPIO0: SIO
    load(6, 1); put(t.movs(1, 1)); put(t.memImm(0x6000, 1, 6, 0x24 / 4)); // OE set on GPIO0
    load(5, 2); // r5 = the timer
    const loop = s;
    put(t.addi8(2, 1)); put(t.addi8(2, 3)); put(t.addi8(3, 1));
    put(t.memImm(0x6000, 1, 6, 0x1c / 4)); // XOR GPIO0: the listener changes the clock
    put(t.addi8(2, 1)); put(t.addi8(3, 2)); put(t.addi8(2, 5));
    put(t.memImm(0x6800, 4, 5, 3)); // the low word of the time, which depends on the exact cycle
    put(t.adds(2, 2, 4));
    put(t.b(at(s), at(loop)));
    [0x40014004, 0xd0000000, 0x40054000].forEach((v, n) => put32(code, lit(n), v));
    const setup = (chip: Inner) => {
      let toggles = 0;
      const listeners = (chip.chip as unknown as { clockListeners: Set<(hz: number, old: number) => void> }).clockListeners;
      chip.chip.gpio[0].addListener(() => {
        toggles++;
        const hz = toggles % 3 === 0 ? 125e6 : 200e6;
        listeners.forEach((listener) => listener(hz, 0));
      });
    };
    const results = threeWays(words(code), slicesOf(5, 0.6), setup);
    expect(results[2].blocks).toBeGreaterThan(0);
    expect(results[0].times.length).toBeGreaterThan(100);
  });
  it('reads a literal from the flash past the end of the image when the block runs, not when it is compiled', { timeout: 60_000 }, () => {
    // A loop loads a word from far past the end of the image (the tables do not cover it, so a write there is not noticed), and after 100 turns
    // stores a 5 over it. The block made from the loop must read the word each time, as the full decoder does.
    const target = ((at(3) + 4) & ~3) + 0x200;
    const code = [
      t.ldrLit(4, (at(12) - ((at(0) + 4) & ~3)) >> 2), t.movs(2, 5), t.movs(3, 0),
      t.ldrLit(0, 0x80), t.addi8(3, 1), t.cmpi(3, 100), t.bcc(1, at(6), at(8)), t.memImm(0x6000, 2, 4, 0), t.b(at(8), at(3)),
      t.nop(), t.nop(), t.nop(), target & 0xffff, target >>> 16,
    ];
    const results = threeWays(words(code), [0.2]);
    expect(target - FLASH).toBeGreaterThan(words(code).length * 4);
    expect(results[0].registers[0]).toBe(5);
    expect(results[2].blocks).toBeGreaterThan(0);
  });
  it('keeps the registers of a block in its own variables: no globals are left behind', { timeout: 60_000 }, () => {
    // Registers that a block writes before it reads them (r2 and r3 here) were never declared, so they became globals shared by every chip.
    const code = [t.movs(0, 0), t.movs(2, 5), t.adds(0, 0, 2), t.b(at(3), at(5)), t.nop(), t.movs(3, 1), t.adds(0, 0, 3), t.b(at(7), at(1))];
    const loop = [t.movs(0, 0), t.movs(2, 5), t.adds(0, 0, 2), t.lsli(3, 0, 1), t.b(at(4), at(1))];
    for (const program of [code, loop]) {
      const results = threeWays(words(program), [0.05]);
      expect(results[2].blocks).toBeGreaterThan(0);
    }
    expect(Object.keys(globalThis).filter((name) => /^r\d+$/.test(name))).toEqual([]);
  });
});
