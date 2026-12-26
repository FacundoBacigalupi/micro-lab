import { avrInstruction, type CPU } from 'avr8js';
import type { Stoppable } from './debugger';

/** The list of events of the library, which its types keep private. */
interface Events {
  nextClockEvent: { cycles: number } | null;
}

/**
 * What an instruction does, as a small number, so that running it is a `switch`. The instructions of a common program are here; for
 * the others (`Slow`) the interpreter of the library runs.
 */
const enum Op {
  Slow, Nop, Movw, Cpc, Sbc, Add, Cpse, Cp, Sub, Adc, And, Eor, Or, Mov, Cpi, Sbci, Subi, Ori, Andi,
  Ldd, Std, Lds, Sts, LdInc, LdDec, LdX, StInc, StDec, StX, Lpm, LpmInc, Push, Pop,
  Com, Swap, Inc, Dec, Asr, Lsr, Ror, Bset, Bclr, Jmp, Call, Rcall, Rjmp, Ret, Reti,
  Adiw, Sbiw, Cbi, Sbi, Sbic, Sbis, Mul, In, Out, Ldi, Brbs, Brbc, Bld, Bst, Sbrc, Sbrs,
  /** An instruction where the debugger may want to stop; it takes the place of the real one, so that the others cost nothing more. */
  Stop,
}

/** The first address of the internal RAM: below it are the registers and the peripherals, whose reads and writes have effects. */
const RAM = 0x100;

/** The Z, N and S flags of the result of a logic instruction (V is 0). */
const LOGIC = Uint8Array.from({ length: 256 }, (_, r) => (r ? 0 : 2) | (r & 128 ? 0x14 : 0));

/** The flags of `sum`, the addition of `d` and `r` (and a carry); H comes from bit 0, as in the library. */
function carryFlags(d: number, r: number, sum: number): number {
  const v = (d ^ sum) & (r ^ sum);
  return (sum & 255 ? 0 : 2) | ((sum & 128) >> 5) | ((v & 128) >> 4) | (((sum ^ v) & 128) >> 3) | (sum >> 8) | ((((d & r) | (r & ~sum) | (~sum & d)) & 1) << 5);
}

/** The flags of `R`, the subtraction of `r` (and a borrow) from `d`, except Z; H comes from bit 0, as in the library. */
function borrowFlags(d: number, r: number, R: number): number {
  const v = (d ^ r) & (d ^ R);
  return ((R & 128) >> 5) | ((v & 128) >> 4) | (((R ^ v) & 128) >> 3) | (R < 0 ? 1 : 0) | ((((~d & r) | (r & R) | (R & ~d)) & 1) << 5);
}

/** LDS, STS, CALL and JMP take two words, which the instructions that skip the next one must know. */
const isWide = (word: number): boolean => (word & 0xfc0f) === 0x9000 || (word & 0xfe0c) === 0x940c;

/** The operation of a word and its operands: `a` is the register it changes (or tests) and `b` the other register, constant, mask or distance. */
function decode(word: number, next: number): [op: Op, a: number, b: number] {
  const d = (word >> 4) & 31;
  const r = (word & 15) | ((word >> 5) & 16);
  const high = ((word >> 4) & 15) + 16;
  const constant = (word & 15) | ((word >> 4) & 0xf0);
  const distance = (word & 0x7ff) - (word & 0x800);
  const bit = 1 << (word & 7);
  if (word === 0) return [Op.Nop, 0, 0];
  if ((word & 0xff00) === 0x0100) return [Op.Movw, ((word >> 4) & 15) * 2, (word & 15) * 2];
  switch (word >> 10) {
    case 1: return [Op.Cpc, d, r];
    case 2: return [Op.Sbc, d, r];
    case 3: return [Op.Add, d, r];
    case 4: return [Op.Cpse, d, r];
    case 5: return [Op.Cp, d, r];
    case 6: return [Op.Sub, d, r];
    case 7: return [Op.Adc, d, r];
    case 8: return [Op.And, d, r];
    case 9: return [Op.Eor, d, r];
    case 10: return [Op.Or, d, r];
    case 11: return [Op.Mov, d, r];
    case 39: return [Op.Mul, d, r];
    case 60: return [Op.Brbs, ((word >> 3) & 63) - ((word >> 3) & 64), bit];
    case 61: return [Op.Brbc, ((word >> 3) & 63) - ((word >> 3) & 64), bit];
  }
  switch (word >> 12) {
    case 3: return [Op.Cpi, high, constant];
    case 4: return [Op.Sbci, high, constant];
    case 5: return [Op.Subi, high, constant];
    case 6: return [Op.Ori, high, constant];
    case 7: return [Op.Andi, high, constant];
    case 12: return [Op.Rjmp, distance, 0];
    case 13: return [Op.Rcall, distance, 0];
    case 14: return [Op.Ldi, high, constant];
    case 11: return [word & 0x800 ? Op.Out : Op.In, d, ((word & 15) | ((word >> 5) & 48)) + 32];
  }
  // Loads and stores at a distance (0 too) of the pointer Y or Z: `b` is the pointer in the high bits and the distance in the low ones.
  if ((word & 0xd000) === 0x8000) return [word & 0x200 ? Op.Std : Op.Ldd, d, ((word & 8 ? 28 : 30) << 6) | (word & 7) | ((word >> 7) & 24) | ((word >> 8) & 32)];
  switch (word & 0xfe08) {
    case 0xf800: return [Op.Bld, d, bit];
    case 0xfa00: return [Op.Bst, d, word & 7];
    case 0xfc00: return [Op.Sbrc, d, bit];
    case 0xfe00: return [Op.Sbrs, d, bit];
  }
  switch (word >> 8) {
    case 0x96: return [Op.Adiw, 24 + ((word >> 3) & 6), (word & 15) | ((word >> 2) & 48)];
    case 0x97: return [Op.Sbiw, 24 + ((word >> 3) & 6), (word & 15) | ((word >> 2) & 48)];
    case 0x98: return [Op.Cbi, ((word >> 3) & 31) + 32, bit];
    case 0x99: return [Op.Sbic, ((word >> 3) & 31) + 32, bit];
    case 0x9a: return [Op.Sbi, ((word >> 3) & 31) + 32, bit];
    case 0x9b: return [Op.Sbis, ((word >> 3) & 31) + 32, bit];
  }
  switch (word & 0xfe0f) {
    case 0x9000: return [Op.Lds, d, next];
    case 0x9001: return [Op.LdInc, d, 30];
    case 0x9002: return [Op.LdDec, d, 30];
    case 0x9004: return [Op.Lpm, d, 0];
    case 0x9005: return [Op.LpmInc, d, 0];
    case 0x9009: return [Op.LdInc, d, 28];
    case 0x900a: return [Op.LdDec, d, 28];
    case 0x900c: return [Op.LdX, d, 26];
    case 0x900d: return [Op.LdInc, d, 26];
    case 0x900e: return [Op.LdDec, d, 26];
    case 0x900f: return [Op.Pop, d, 0];
    case 0x9200: return [Op.Sts, d, next];
    case 0x9201: return [Op.StInc, d, 30];
    case 0x9202: return [Op.StDec, d, 30];
    case 0x9209: return [Op.StInc, d, 28];
    case 0x920a: return [Op.StDec, d, 28];
    case 0x920c: return [Op.StX, d, 26];
    case 0x920d: return [Op.StInc, d, 26];
    case 0x920e: return [Op.StDec, d, 26];
    case 0x920f: return [Op.Push, d, 0];
    case 0x9400: return [Op.Com, d, 0];
    case 0x9402: return [Op.Swap, d, 0];
    case 0x9403: return [Op.Inc, d, 0];
    case 0x9405: return [Op.Asr, d, 0];
    case 0x9406: return [Op.Lsr, d, 0];
    case 0x9407: return [Op.Ror, d, 0];
    case 0x940a: return [Op.Dec, d, 0];
  }
  if ((word & 0xff8f) === 0x9408) return [Op.Bset, 1 << ((word >> 4) & 7), 0];
  if ((word & 0xff8f) === 0x9488) return [Op.Bclr, 1 << ((word >> 4) & 7), 0];
  // The six high bits of the address only exist in chips with more flash than these.
  if (word === 0x940c) return [Op.Jmp, 0, next];
  if (word === 0x940e) return [Op.Call, 0, next];
  if (word === 0x9508) return [Op.Ret, 0, 0];
  if (word === 0x9518) return [Op.Reti, 0, 0];
  return [Op.Slow, 0, 0];
}

/**
 * Runs the program of an AVR chip several times faster than calling `avrInstruction` and `cpu.tick` of the library for each
 * instruction, with the same result: registers, flags (also where the library differs from the chip), cycles, and the instant of every
 * event and interrupt. The library finds what an instruction is with a chain of up to a hundred comparisons, every time it runs; here
 * each word of the flash is decoded once. The program must be in the flash when this is created, and it cannot change (the library has no SPM).
 *
 * While it runs, the program counter and the cycles are in local variables. They go to the `cpu` before anything that may look at them (a
 * peripheral, an event, an interrupt, the library) and come back after it.
 */
export class AvrFast implements Stoppable {
  private readonly ops: Uint8Array;
  private readonly a: Int16Array;
  private readonly b: Uint16Array;
  private readonly wide: Uint8Array;

  constructor(private readonly cpu: CPU) {
    const { progMem } = cpu;
    const size = progMem.length;
    this.ops = new Uint8Array(size);
    this.a = new Int16Array(size);
    this.b = new Uint16Array(size);
    this.wide = new Uint8Array(size);
    for (let pc = 0; pc < size; pc++) {
      [this.ops[pc], this.a[pc], this.b[pc]] = cpu.pc22Bits ? [Op.Slow, 0, 0] : decode(progMem[pc], progMem[pc + 1] ?? 0);
      this.wide[pc] = isWide(progMem[pc]) ? 2 : 1;
    }
  }

  stoppedAt: number | null = null;
  /** The operations that `Op.Stop` replaced, by place in the flash. */
  private readonly replaced = new Map<number, Op>();
  private accept: (address: number) => boolean = () => false;
  /** The place the chip was stopped at when it was told to go on: that instruction runs without asking again. */
  private passing = -1;

  stopAt(addresses: Iterable<number>, accept: (address: number) => boolean): void {
    for (const [pc, op] of this.replaced) this.ops[pc] = op;
    this.replaced.clear();
    this.accept = accept;
    for (const address of addresses) {
      const pc = address >> 1;
      if (pc >= this.ops.length || this.replaced.has(pc)) continue;
      this.replaced.set(pc, this.ops[pc]);
      this.ops[pc] = Op.Stop;
    }
  }

  go(): void {
    if (this.stoppedAt === null) return;
    this.passing = this.stoppedAt >> 1;
    this.stoppedAt = null;
  }

  peek(address: number, size: number): Uint8Array {
    return this.cpu.data.slice(address, address + size);
  }

  /** Runs whole instructions until `cpu.cycles` reaches `until`, or the debugger stops it. */
  run(until: number): void {
    if (this.stoppedAt !== null) return;
    const { cpu, ops, a, b, wide } = this;
    const { data, progBytes } = cpu;
    const events = cpu as unknown as Events;
    const size = ops.length;
    let { pc, cycles } = cpu;
    // When the next event is due, and whether an interrupt waits for the I flag: only what runs outside this loop changes them.
    let due = events.nextClockEvent?.cycles ?? Infinity;
    let waiting = cpu.nextInterrupt >= 0;
    let outside = false;
    while (cycles < until) {
      const x = a[pc];
      const y = b[pc];
      switch (ops[pc]) {
        case Op.Nop: {
          break;
        }
        case Op.Movw: {
          data[x] = data[y];
          data[x + 1] = data[y + 1];
          break;
        }
        case Op.Cpc: {
          const d = data[x];
          const r = data[y];
          const sreg = data[95];
          const R = d - r - (sreg & 1);
          data[95] = (sreg & 0xc0) | (R ? 0 : sreg & 2) | borrowFlags(d, r, R);
          break;
        }
        case Op.Sbc: {
          const d = data[x];
          const r = data[y];
          const sreg = data[95];
          const R = d - r - (sreg & 1);
          data[x] = R;
          data[95] = (sreg & 0xc0) | (R ? 0 : sreg & 2) | borrowFlags(d, r, R);
          break;
        }
        case Op.Sbci: {
          const d = data[x];
          const r = y;
          const sreg = data[95];
          const R = d - r - (sreg & 1);
          data[x] = R;
          data[95] = (sreg & 0xc0) | (R ? 0 : sreg & 2) | borrowFlags(d, r, R);
          break;
        }
        case Op.Cp: {
          const d = data[x];
          const r = data[y];
          const R = d - r;
          data[95] = (data[95] & 0xc0) | (R ? 0 : 2) | borrowFlags(d, r, R);
          break;
        }
        case Op.Sub: {
          const d = data[x];
          const r = data[y];
          const R = d - r;
          data[x] = R;
          data[95] = (data[95] & 0xc0) | (R ? 0 : 2) | borrowFlags(d, r, R);
          break;
        }
        case Op.Cpi: {
          const d = data[x];
          const r = y;
          const R = d - r;
          data[95] = (data[95] & 0xc0) | (R ? 0 : 2) | borrowFlags(d, r, R);
          break;
        }
        case Op.Subi: {
          const d = data[x];
          const r = y;
          const R = d - r;
          data[x] = R;
          data[95] = (data[95] & 0xc0) | (R ? 0 : 2) | borrowFlags(d, r, R);
          break;
        }
        case Op.Add: {
          const d = data[x];
          const r = data[y];
          const sum = d + r;
          data[x] = sum;
          data[95] = (data[95] & 0xc0) | carryFlags(d, r, sum);
          break;
        }
        case Op.Adc: {
          const d = data[x];
          const r = data[y];
          const sum = d + r + (data[95] & 1);
          data[x] = sum;
          data[95] = (data[95] & 0xc0) | carryFlags(d, r, sum);
          break;
        }
        case Op.And: {
          const R = data[x] & data[y];
          data[x] = R;
          data[95] = (data[95] & 0xe1) | LOGIC[R];
          break;
        }
        case Op.Eor: {
          const R = data[x] ^ data[y];
          data[x] = R;
          data[95] = (data[95] & 0xe1) | LOGIC[R];
          break;
        }
        case Op.Or: {
          const R = data[x] | data[y];
          data[x] = R;
          data[95] = (data[95] & 0xe1) | LOGIC[R];
          break;
        }
        case Op.Ori: {
          const R = data[x] | y;
          data[x] = R;
          data[95] = (data[95] & 0xe1) | LOGIC[R];
          break;
        }
        case Op.Andi: {
          const R = data[x] & y;
          data[x] = R;
          data[95] = (data[95] & 0xe1) | LOGIC[R];
          break;
        }
        case Op.Mov: {
          data[x] = data[y];
          break;
        }
        case Op.Ldi: {
          data[x] = y;
          break;
        }
        case Op.Cpse: {
          if (data[x] === data[y]) {
            cycles += wide[pc + 1] ?? 1;
            pc += wide[pc + 1] ?? 1;
          }
          break;
        }
        case Op.Sbrc: {
          if (!(data[x] & y)) {
            cycles += wide[pc + 1] ?? 1;
            pc += wide[pc + 1] ?? 1;
          }
          break;
        }
        case Op.Sbrs: {
          if (data[x] & y) {
            cycles += wide[pc + 1] ?? 1;
            pc += wide[pc + 1] ?? 1;
          }
          break;
        }
        case Op.Ldd: {
          const from = y >> 6;
          const at = (data[from] | (data[from + 1] << 8)) + (y & 63);
          cycles++;
          if (at >= RAM) data[x] = data[at];
          else {
            cpu.pc = pc;
            cpu.cycles = cycles;
            data[x] = cpu.readData(at);
            ({ pc, cycles } = cpu);
            outside = true;
          }
          break;
        }
        case Op.Std: {
          const from = y >> 6;
          const at = (data[from] | (data[from + 1] << 8)) + (y & 63);
          if (at >= RAM) data[at] = data[x];
          else {
            cpu.pc = pc;
            cpu.cycles = cycles;
            cpu.writeData(at, data[x]);
            ({ pc, cycles } = cpu);
            outside = true;
          }
          cycles++;
          break;
        }
        case Op.Lds: {
          cycles++;
          if (y >= RAM) data[x] = data[y];
          else {
            cpu.pc = pc;
            cpu.cycles = cycles;
            data[x] = cpu.readData(y);
            ({ pc, cycles } = cpu);
            outside = true;
          }
          pc++;
          break;
        }
        case Op.Sts: {
          if (y >= RAM) data[y] = data[x];
          else {
            cpu.pc = pc;
            cpu.cycles = cycles;
            cpu.writeData(y, data[x]);
            ({ pc, cycles } = cpu);
            outside = true;
          }
          pc++;
          cycles++;
          break;
        }
        case Op.LdX: {
          const at = data[y] | (data[y + 1] << 8);
          cycles++;
          if (at >= RAM) data[x] = data[at];
          else {
            cpu.pc = pc;
            cpu.cycles = cycles;
            data[x] = cpu.readData(at);
            ({ pc, cycles } = cpu);
            outside = true;
          }
          break;
        }
        case Op.LdInc: {
          const at = data[y] | (data[y + 1] << 8);
          cycles++;
          if (at >= RAM) data[x] = data[at];
          else {
            cpu.pc = pc;
            cpu.cycles = cycles;
            data[x] = cpu.readData(at);
            ({ pc, cycles } = cpu);
            outside = true;
          }
          data[y] = at + 1;
          data[y + 1] = (at + 1) >> 8;
          break;
        }
        case Op.LdDec: {
          const at = (data[y] | (data[y + 1] << 8)) - 1;
          data[y] = at;
          data[y + 1] = at >> 8;
          cycles++;
          if (at >= RAM) data[x] = data[at];
          else {
            cpu.pc = pc;
            cpu.cycles = cycles;
            data[x] = cpu.readData(at);
            ({ pc, cycles } = cpu);
            outside = true;
          }
          break;
        }
        case Op.StX: {
          const at = data[y] | (data[y + 1] << 8);
          if (at >= RAM) data[at] = data[x];
          else {
            cpu.pc = pc;
            cpu.cycles = cycles;
            cpu.writeData(at, data[x]);
            ({ pc, cycles } = cpu);
            outside = true;
          }
          cycles++;
          break;
        }
        case Op.StInc: {
          const at = data[y] | (data[y + 1] << 8);
          const value = data[x];
          if (at >= RAM) data[at] = value;
          else {
            cpu.pc = pc;
            cpu.cycles = cycles;
            cpu.writeData(at, value);
            ({ pc, cycles } = cpu);
            outside = true;
          }
          data[y] = at + 1;
          data[y + 1] = (at + 1) >> 8;
          cycles++;
          break;
        }
        case Op.StDec: {
          const value = data[x];
          const at = (data[y] | (data[y + 1] << 8)) - 1;
          data[y] = at;
          data[y + 1] = at >> 8;
          if (at >= RAM) data[at] = value;
          else {
            cpu.pc = pc;
            cpu.cycles = cycles;
            cpu.writeData(at, value);
            ({ pc, cycles } = cpu);
            outside = true;
          }
          cycles++;
          break;
        }
        case Op.Lpm: {
          data[x] = progBytes[data[30] | (data[31] << 8)];
          cycles += 2;
          break;
        }
        case Op.LpmInc: {
          const at = data[30] | (data[31] << 8);
          data[x] = progBytes[at];
          data[30] = at + 1;
          data[31] = (at + 1) >> 8;
          cycles += 2;
          break;
        }
        case Op.Push: {
          const top = data[93] | (data[94] << 8);
          data[top] = data[x];
          data[93] = top - 1;
          data[94] = (top - 1) >> 8;
          cycles++;
          break;
        }
        case Op.Pop: {
          const top = (data[93] | (data[94] << 8)) + 1;
          data[93] = top;
          data[94] = (top) >> 8;
          data[x] = data[top];
          cycles++;
          break;
        }
        case Op.Call: {
          const back = pc + 2;
          const top = data[93] | (data[94] << 8);
          data[top] = back;
          data[top - 1] = back >> 8;
          data[93] = top - 2;
          data[94] = (top - 2) >> 8;
          pc = y - 1;
          cycles += 3;
          break;
        }
        case Op.Rcall: {
          const back = pc + 1;
          const top = data[93] | (data[94] << 8);
          data[top] = back;
          data[top - 1] = back >> 8;
          data[93] = top - 2;
          data[94] = (top - 2) >> 8;
          pc += x;
          cycles += 2;
          break;
        }
        case Op.Ret: {
          const top = (data[93] | (data[94] << 8)) + 2;
          data[93] = top;
          data[94] = (top) >> 8;
          pc = (data[top - 1] << 8) + data[top] - 1;
          cycles += 3;
          break;
        }
        case Op.Reti: {
          const top = (data[93] | (data[94] << 8)) + 2;
          data[93] = top;
          data[94] = (top) >> 8;
          pc = (data[top - 1] << 8) + data[top] - 1;
          cycles += 3;
          data[95] |= 0x80;
          break;
        }
        case Op.Jmp: {
          pc = y - 1;
          cycles += 2;
          break;
        }
        case Op.Rjmp: {
          pc += x;
          cycles++;
          break;
        }
        case Op.Brbs: {
          if (data[95] & y) {
            pc += x;
            cycles++;
          }
          break;
        }
        case Op.Brbc: {
          if (!(data[95] & y)) {
            pc += x;
            cycles++;
          }
          break;
        }
        case Op.Com: {
          const R = 255 - data[x];
          data[x] = R;
          data[95] = (data[95] & 0xe1) | 1 | LOGIC[R];
          break;
        }
        case Op.Swap: {
          const d = data[x];
          data[x] = (d << 4) | (d >> 4);
          break;
        }
        case Op.Inc: {
          const R = (data[x] + 1) & 255;
          data[x] = R;
          data[95] = (data[95] & 0xe1) | (R === 128 ? 0x0c : LOGIC[R]);
          break;
        }
        case Op.Dec: {
          const R = (data[x] - 1) & 255;
          data[x] = R;
          data[95] = (data[95] & 0xe1) | (R === 127 ? 0x18 : LOGIC[R]);
          break;
        }
        case Op.Asr: {
          const d = data[x];
          const c = d & 1;
          const R = (d >> 1) | (d & 128);
          data[x] = R;
          data[95] = (data[95] & 0xe0) | (R ? 0 : 2) | ((R & 128) >> 5) | c | ((c ^ (R >> 7)) << 3) | (c << 4);
          break;
        }
        case Op.Lsr: {
          const d = data[x];
          const c = d & 1;
          const R = d >> 1;
          data[x] = R;
          data[95] = (data[95] & 0xe0) | (R ? 0 : 2) | ((R & 128) >> 5) | c | ((c ^ (R >> 7)) << 3) | (c << 4);
          break;
        }
        case Op.Ror: {
          const d = data[x];
          const c = d & 1;
          const R = (d >> 1) | ((data[95] & 1) << 7);
          data[x] = R;
          data[95] = (data[95] & 0xe0) | (R ? 0 : 2) | ((R & 128) >> 5) | c | ((c ^ (R >> 7)) << 3) | (c << 4);
          break;
        }
        case Op.Bset: {
          data[95] |= x;
          break;
        }
        case Op.Bclr: {
          data[95] &= ~x;
          break;
        }
        case Op.Bld: {
          data[x] = data[95] & 0x40 ? data[x] | y : data[x] & ~y;
          break;
        }
        case Op.Bst: {
          data[95] = (data[95] & 0xbf) | (((data[x] >> y) & 1) << 6);
          break;
        }
        case Op.Adiw: {
          const value = data[x] | (data[x + 1] << 8);
          const R = (value + y) & 0xffff;
          data[x] = R;
          data[x + 1] = R >> 8;
          const n = R >> 15;
          const v = (~value & R & 0x8000) >> 15;
          data[95] = (data[95] & 0xe0) | (R ? 0 : 2) | (n << 2) | (v << 3) | ((n ^ v) << 4) | ((~R & value & 0x8000) >> 15);
          cycles++;
          break;
        }
        case Op.Sbiw: {
          const value = data[x] | (data[x + 1] << 8);
          const R = value - y;
          data[x] = R;
          data[x + 1] = R >> 8;
          const n = (R >> 15) & 1;
          const v = (value & ~R & 0x8000) >> 15;
          data[95] = (data[95] & 0xc0) | (R ? 0 : 2) | (n << 2) | (v << 3) | ((n ^ v) << 4) | (R < 0 ? 1 : 0) | ((((~value & y) | (y & R) | (R & ~value)) & 1) << 5);
          cycles++;
          break;
        }
        case Op.Mul: {
          const R = data[x] * data[y];
          data[0] = R;
          data[1] = R >> 8;
          data[95] = (data[95] & 0xfc) | (R ? 0 : 2) | (R >> 15);
          cycles++;
          break;
        }
        case Op.In: {
          cpu.pc = pc;
          cpu.cycles = cycles;
          data[x] = cpu.readData(y);
          ({ pc, cycles } = cpu);
          outside = true;
          break;
        }
        case Op.Out: {
          cpu.pc = pc;
          cpu.cycles = cycles;
          cpu.writeData(y, data[x]);
          ({ pc, cycles } = cpu);
          outside = true;
          break;
        }
        case Op.Cbi: {
          cpu.pc = pc;
          cpu.cycles = cycles;
          cpu.writeData(x, cpu.readData(x) & ~y, y);
          ({ pc, cycles } = cpu);
          outside = true;
          break;
        }
        case Op.Sbi: {
          cpu.pc = pc;
          cpu.cycles = cycles;
          cpu.writeData(x, cpu.readData(x) | y, y);
          ({ pc, cycles } = cpu);
          outside = true;
          cycles++;
          break;
        }
        case Op.Sbic: {
          cpu.pc = pc;
          cpu.cycles = cycles;
          const level = cpu.readData(x) & y;
          ({ pc, cycles } = cpu);
          outside = true;
          if (!level) {
            cycles += wide[pc + 1] ?? 1;
            pc += wide[pc + 1] ?? 1;
          }
          break;
        }
        case Op.Sbis: {
          cpu.pc = pc;
          cpu.cycles = cycles;
          const level = cpu.readData(x) & y;
          ({ pc, cycles } = cpu);
          outside = true;
          if (level) {
            cycles += wide[pc + 1] ?? 1;
            pc += wide[pc + 1] ?? 1;
          }
          break;
        }
        default: {
          cpu.pc = pc;
          cpu.cycles = cycles;
          if (ops[pc] === Op.Stop) {
            if (this.passing !== pc && this.accept(pc * 2)) {
              this.stoppedAt = pc * 2;
              return;
            }
            this.passing = -1;
          }
          avrInstruction(cpu);
          // The library has already moved on: undo it, since every case leaves that to the end.
          pc = cpu.pc - 1;
          cycles = cpu.cycles - 1;
          outside = true;
        }
      }
      if (++pc >= size || pc < 0) pc %= size;
      cycles++;
      if (outside) {
        outside = false;
        due = events.nextClockEvent?.cycles ?? Infinity;
        waiting = cpu.nextInterrupt >= 0;
      }
      if (cycles >= due || (waiting && data[95] & 0x80)) {
        cpu.pc = pc;
        cpu.cycles = cycles;
        cpu.tick();
        ({ pc, cycles } = cpu);
        due = events.nextClockEvent?.cycles ?? Infinity;
        waiting = cpu.nextInterrupt >= 0;
      }
    }
    cpu.pc = pc;
    cpu.cycles = cycles;
  }
}
