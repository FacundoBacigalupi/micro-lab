import type { RP2040 } from 'rp2040js';

/** The clock the chip creates for itself: a counter of simulated nanoseconds with alarms. */
export interface SimClock {
  readonly nanos: number;
  readonly nanosToNextAlarm: number;
  /** The first alarm in the list (private in the library); `null` when there are none. */
  readonly nextAlarm: { readonly nanos: number } | null;
  tick(deltaNanos: number): void;
  createAlarm(callback: () => void): { schedule(deltaNanos: number): void };
}

const FLASH_START = 0x10000000;
const RAM_START = 0x20000000;

/**
 * The instructions of the fast path, as the decoder numbers them. They are written in the `switch` of `run` as plain numbers
 * in the same order, because a `switch` over literal numbers becomes a jump table and one over names may not.
 */
const enum Op {
  Undecoded = 0,
  Stop = 1, // anything the fast path does not run: the long way takes it
  LslI = 2,
  LsrI = 3,
  AsrI = 4,
  AddR = 5,
  SubR = 6,
  AddI3 = 7,
  SubI3 = 8,
  MovI = 9,
  CmpI = 10,
  AddI8 = 11,
  SubI8 = 12,
  And = 13,
  Eor = 14,
  LslR = 15,
  LsrR = 16,
  AsrR = 17,
  Adc = 18,
  Sbc = 19,
  Ror = 20,
  Tst = 21,
  Rsb = 22,
  Cmp = 23,
  Cmn = 24,
  Orr = 25,
  Mul = 26,
  Bic = 27,
  Mvn = 28,
  AddH = 29,
  AddSp = 30, // ADD SP, Rm: the stack pointer stays aligned
  CmpH = 31,
  MovH = 32,
  MovSp = 33,
  Bx = 34,
  Blx = 35,
  Adr = 36,
  AddSpI = 37, // ADD Rd, sp, #imm
  SpAdd = 38, // ADD sp, sp, #imm
  SpSub = 39,
  Sxth = 40,
  Sxtb = 41,
  Uxth = 42,
  Uxtb = 43,
  Push = 44,
  Pop = 45,
  PopPc = 46,
  Nop = 47,
  Bcc = 48,
  B = 49,
  Bl = 50,
  MemI = 51, // loads and stores: address from a register and an immediate
  MemR = 52, // ... from two registers
  MemSp = 53, // ... from the stack pointer and an immediate
  MemLit = 54, // ... from a fixed address (LDR Rt, [pc, #imm], worked out when decoded)
  Rev = 55,
  Rev16 = 56,
  Revsh = 57,
}

/** The kind of access of the loads and stores with a register offset, by bits 11-9 of the instruction. */
const MEMORY_KINDS = [1, 2, 3, 7, 4, 5, 6, 8];

/** For each condition code, the flag combinations (bit 3 N, bit 2 Z, bit 1 C, bit 0 V) in which it holds. */
const CONDITIONS = new Int32Array(16);
for (let cond = 0; cond < 15; cond++) {
  for (let flags = 0; flags < 16; flags++) {
    const n = !!(flags & 8);
    const z = !!(flags & 4);
    const c = !!(flags & 2);
    const v = !!(flags & 1);
    let holds = false;
    switch (cond >> 1) {
      case 0: holds = z; break;
      case 1: holds = c; break;
      case 2: holds = n; break;
      case 3: holds = v; break;
      case 4: holds = c && !z; break;
      case 5: holds = n === v; break;
      case 6: holds = n === v && !z; break;
      default: holds = true;
    }
    if (cond & 1 && cond !== 15 ? !holds : holds) CONDITIONS[cond] |= 1 << flags;
  }
}

/**
 * The fast path of the Pico: it runs the instructions of a busy loop (moves, arithmetic, logic, shifts, compares, branches, and loads
 * and stores of the RAM and the flash, with the stack) without going through the full decoder or the clock. It stops before an
 * instruction it does not know or that touches anything but the flash and the RAM, an interrupt, or the time of the next alarm or the
 * end of the slice, so the result is the same as running every instruction by itself, flags and cycles included.
 *
 * Each halfword of the program is decoded once into a table (`ins` and `imm`), so running it is a `switch` on a small number; the
 * four flags live in one local integer while a burst runs and go back to the core when it ends. A write to the flash drops the
 * decoded entries it covers (`invalidate`).
 */
export class PicoFast {
  /** The length of one cycle of the system clock; the chip changes it when the program sets the clock. */
  cycleNanos: number;
  private readonly core: RP2040["core"];
  private readonly r: Uint32Array;
  private readonly flash16: Uint16Array;
  private readonly flash32: Uint32Array;
  private readonly ram8: Uint8Array;
  private readonly ram16: Uint16Array;
  private readonly ram32: Uint32Array;
  /** Per halfword of the program: the instruction number (bits 0-7), registers (4 bits each from bit 8) and the access kind (bits 20-23); 0 when not decoded yet. */
  private readonly ins: Uint32Array;
  private readonly imm: Int32Array;
  /** How many bytes of the flash from its start the tables cover: the program, and nothing else is ever run here. */
  private readonly bytes: number;

  constructor(
    private readonly chip: RP2040,
    private readonly clock: SimClock,
    programBytes: number,
    cycleNanos: number,
  ) {
    this.cycleNanos = cycleNanos;
    this.core = chip.core;
    this.r = chip.core.registers;
    this.flash16 = chip.flash16;
    this.flash32 = new Uint32Array(chip.flash.buffer, chip.flash.byteOffset, chip.flash.byteLength >> 2);
    this.ram8 = chip.sram;
    this.ram16 = new Uint16Array(chip.sram.buffer, chip.sram.byteOffset, chip.sram.byteLength >> 1);
    this.ram32 = new Uint32Array(chip.sram.buffer, chip.sram.byteOffset, chip.sram.byteLength >> 2);
    this.bytes = Math.min(programBytes + 4, chip.flash.length);
    this.ins = new Uint32Array(this.bytes >> 1);
    this.imm = new Int32Array(this.bytes >> 1);
    // A store to the flash through the chip (a program writing its own code, or a copy by the DMA) must not leave stale instructions behind.
    const target = chip as unknown as Record<string, (address: number, value: number) => void>;
    for (const [name, size] of [['writeUint32', 4], ['writeUint16', 2], ['writeUint8', 1]] as const) {
      const original = target[name].bind(chip);
      target[name] = (address, value) => {
        if (address >>> 28 === 1) this.invalidate(address, size);
        original(address, value);
      };
    }
  }

  /** Forgets what was decoded for the `size` bytes at `address` (and the halfword before, which may be the first half of a BL). */
  invalidate(address: number, size: number): void {
    const offset = address & 0xffffff;
    const from = Math.max(0, (offset >> 1) - 1);
    const to = Math.min(this.ins.length - 1, (offset + size - 1) >> 1);
    for (let i = from; i <= to; i++) this.ins[i] = 0;
  }

  /** Works out the entry of the halfword at `index`. */
  private decode(index: number): number {
    const op = this.flash16[index];
    const pc = FLASH_START + index * 2;
    let id: number = Op.Stop;
    let a = 0; // fields: a (bits 8-11), b (12-15), c (16-19), d (20-23)
    let b = 0;
    let c = 0;
    let d = 0;
    let imm = 0;
    switch (op >> 11) {
      case 0b00000:
        id = Op.LslI;
        a = op & 7;
        b = (op >> 3) & 7;
        imm = (op >> 6) & 0x1f;
        break;
      case 0b00001:
        id = Op.LsrI;
        a = op & 7;
        b = (op >> 3) & 7;
        imm = (op >> 6) & 0x1f;
        break;
      case 0b00010:
        id = Op.AsrI;
        a = op & 7;
        b = (op >> 3) & 7;
        imm = (op >> 6) & 0x1f;
        break;
      case 0b00011:
        a = op & 7;
        b = (op >> 3) & 7;
        switch (op >> 9) {
          case 0b0001100:
            id = Op.AddR;
            c = (op >> 6) & 7;
            break;
          case 0b0001101:
            id = Op.SubR;
            c = (op >> 6) & 7;
            break;
          case 0b0001110:
            id = Op.AddI3;
            imm = (op >> 6) & 7;
            break;
          default:
            id = Op.SubI3;
            imm = (op >> 6) & 7;
        }
        break;
      case 0b00100:
        id = Op.MovI;
        a = (op >> 8) & 7;
        imm = op & 0xff;
        break;
      case 0b00101:
        id = Op.CmpI;
        a = (op >> 8) & 7;
        imm = op & 0xff;
        break;
      case 0b00110:
        id = Op.AddI8;
        a = (op >> 8) & 7;
        imm = op & 0xff;
        break;
      case 0b00111:
        id = Op.SubI8;
        a = (op >> 8) & 7;
        imm = op & 0xff;
        break;
      case 0b01000:
        if (!(op & 0x400)) {
          // The register-to-register group, by bits 9-6.
          id = Op.And + ((op >> 6) & 0xf);
          a = op & 7; // Rd (Rdn)
          b = (op >> 3) & 7; // Rm
        } else {
          // The high registers: ADD, CMP and MOV (not the program counter as a source or a target); BX and BLX.
          const rm = (op >> 3) & 0xf;
          const rdn = ((op & 0x80) >> 4) | (op & 7);
          const kind = (op >> 8) & 3;
          if (kind === 3) {
            if (rm !== 15 && (op & 7) === 0) {
              id = op & 0x80 ? Op.Blx : Op.Bx;
              b = rm;
            }
          } else if (rm !== 15 && rdn !== 15) {
            id = kind === 0 ? (rdn === 13 ? Op.AddSp : Op.AddH) : kind === 1 ? Op.CmpH : rdn === 13 ? Op.MovSp : Op.MovH;
            a = rdn;
            b = rm;
          }
        }
        break;
      case 0b01001:
        // LDR Rt, [pc, #imm8]: the address does not depend on anything that runs.
        id = Op.MemLit;
        a = (op >> 8) & 7;
        d = 4;
        imm = ((pc + 4) & 0xfffffffc) + ((op & 0xff) << 2);
        break;
      case 0b01010:
      case 0b01011:
        // Loads and stores with a register offset.
        id = Op.MemR;
        a = op & 7;
        b = (op >> 3) & 7;
        c = (op >> 6) & 7;
        d = MEMORY_KINDS[(op >> 9) & 7];
        break;
      case 0b01100: // STR Rt, [Rn, #imm5 * 4]
      case 0b01101: // LDR
      case 0b01110: // STRB Rt, [Rn, #imm5]
      case 0b01111: // LDRB
      case 0b10000: // STRH Rt, [Rn, #imm5 * 2]
      case 0b10001: {
        // LDRH
        id = Op.MemI;
        a = op & 7;
        b = (op >> 3) & 7;
        const unit = (op >> 11) < 0b01110 ? 4 : (op >> 11) < 0b10000 ? 1 : 2;
        imm = ((op >> 6) & 0x1f) * unit;
        d = [1, 4, 3, 6, 2, 5][(op >> 11) - 0b01100];
        break;
      }
      case 0b10010:
      case 0b10011:
        // STR and LDR Rt, [sp, #imm8 * 4]
        id = Op.MemSp;
        a = (op >> 8) & 7;
        d = op & 0x800 ? 4 : 1;
        imm = (op & 0xff) << 2;
        break;
      case 0b10100:
        id = Op.Adr;
        a = (op >> 8) & 7;
        imm = (pc & 0xfffffffc) + 4 + ((op & 0xff) << 2);
        break;
      case 0b10101:
        id = Op.AddSpI;
        a = (op >> 8) & 7;
        imm = (op & 0xff) << 2;
        break;
      case 0b10110:
      case 0b10111:
        if (op >> 7 === 0b101100000) {
          id = Op.SpAdd;
          imm = (op & 0x7f) << 2;
        } else if (op >> 7 === 0b101100001) {
          id = Op.SpSub;
          imm = (op & 0x7f) << 2;
        } else if (op >> 6 >= 0b1011001000 && op >> 6 <= 0b1011001011) {
          id = Op.Sxth + ((op >> 6) & 3);
          a = op & 7;
          b = (op >> 3) & 7;
        } else if (op >> 6 === 0b1011101000) {
          id = Op.Rev;
          a = op & 7;
          b = (op >> 3) & 7;
        } else if (op >> 6 === 0b1011101001) {
          id = Op.Rev16;
          a = op & 7;
          b = (op >> 3) & 7;
        } else if (op >> 6 === 0b1011101011) {
          id = Op.Revsh;
          a = op & 7;
          b = (op >> 3) & 7;
        } else if (op >> 9 === 0b1011010 || op >> 9 === 0b1011110) {
          // PUSH {registers, LR?} and POP {registers, PC?}: the list in `imm` (bit 8 is LR or PC), and how many registers in `a`.
          let count = 0;
          for (let i = 0; i < 8; i++) if (op & (1 << i)) count++;
          a = count;
          imm = op & 0x1ff;
          id = op >> 9 === 0b1011010 ? Op.Push : op & 0x100 ? Op.PopPc : Op.Pop;
        } else if (op === 0xbf00) id = Op.Nop;
        break;
      case 0b11010:
      case 0b11011:
        // B<cond> (the conditions 14 and 15 are not branches).
        if (((op >> 8) & 0xf) < 0xe) {
          id = Op.Bcc;
          a = (op >> 8) & 0xf;
          imm = pc + 4 + (((op & 0xff) << 24) >> 23);
        }
        break;
      case 0b11100:
        id = Op.B;
        imm = pc + 4 + (((op & 0x7ff) << 21) >> 20);
        break;
      case 0b11110: {
        // BL: a 32-bit instruction; the second halfword is next to this one.
        const op2 = index + 1 < this.flash16.length ? this.flash16[index + 1] : 0;
        if (op2 >> 14 === 0b11 && op2 & 0x1000) {
          const s = (op >> 10) & 1;
          const i1 = 1 - (s ^ ((op2 >> 13) & 1));
          const i2 = 1 - (s ^ ((op2 >> 11) & 1));
          const offset = ((s ? 0xff : 0) << 24) | (i1 << 23) | (i2 << 22) | ((op & 0x3ff) << 12) | ((op2 & 0x7ff) << 1);
          id = Op.Bl;
          imm = pc + 4 + offset;
        }
        break;
      }
    }
    const entry = (id | (a << 8) | (b << 12) | (c << 16) | (d << 20)) >>> 0;
    this.ins[index] = entry;
    this.imm[index] = imm;
    return entry;
  }

  /**
   * Runs instructions until the time of the next alarm or `end` (simulated nanoseconds), or until one it cannot run. Returns whether it
   * ran any (the caller runs the next one the long way when it did not).
   */
  run(end: number): boolean {
    const { core, clock, r, ins, imm, flash16, flash32, ram8, ram16, ram32, bytes } = this;
    if (core.interruptsUpdated) return false;
    // The program can change the clock with an access to a peripheral, so this is read again after each one.
    let cycleNanos = this.cycleNanos;
    const ramBytes = ram8.length;
    const flashBytes = flash16.length * 2;
    let flags = (core.N ? 8 : 0) | (core.Z ? 4 : 0) | (core.C ? 2 : 0) | (core.V ? 1 : 0);
    let pc = r[15];
    // The instructions run while the time is before the limit: counted in cycles, so the loop does no multiplication.
    let budget = (Math.min(end, clock.nextAlarm ? clock.nextAlarm.nanos : Infinity) - clock.nanos) / cycleNanos;
    let cycles = 0;
    let ran = false;
    loop: while (cycles < budget) {
      // Only the program in the flash is run here; anywhere else (RAM, the boot ROM) goes the long way.
      const offset = pc - FLASH_START;
      if (offset < 0 || offset >= bytes || (offset & 1) !== 0) break;
      const index = offset >> 1;
      let entry = ins[index];
      if (entry === 0) entry = this.decode(index);
      const a = (entry >> 8) & 0xf;
      const b = (entry >> 12) & 0xf;
      let memKind = 0; // 1..3: store word, halfword, byte; 4..8: load word, halfword, byte, signed byte, signed halfword
      let memAddress = 0;
      let extra = 0;
      switch (entry & 0xff) {
        case 2: {
          // LslI: LSLS Rd, Rm, #imm5
          const imm5 = imm[index];
          const input = r[b];
          const result = input << imm5;
          r[a] = result;
          flags = (flags & 3) | ((result >>> 28) & 8) | (result === 0 ? 4 : 0);
          if (imm5) flags = (flags & ~2) | (input & (1 << (32 - imm5)) ? 2 : 0);
          break;
        }
        case 3: {
          // LsrI: LSRS Rd, Rm, #imm5
          const imm5 = imm[index];
          const input = r[b];
          const result = imm5 ? input >>> imm5 : 0;
          r[a] = result;
          flags = (flags & 1) | ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | ((input >>> (imm5 ? imm5 - 1 : 31)) & 1 ? 2 : 0);
          break;
        }
        case 4: {
          // AsrI: ASRS Rd, Rm, #imm5
          const imm5 = imm[index];
          const input = r[b];
          const shift = imm5 ? imm5 : 32;
          const result = shift < 32 ? input >> shift : (input & 0x80000000) >> 31;
          r[a] = result;
          flags = (flags & 1) | ((result >>> 28) & 8) | ((result | 0) === 0 ? 4 : 0) | (input & (1 << (shift - 1)) ? 2 : 0);
          break;
        }
        case 5: {
          // AddR: ADDS Rd, Rn, Rm
          const x = r[b];
          const y = r[(entry >> 16) & 0xf];
          const sum = x + y;
          const result = sum >>> 0;
          r[a] = result;
          flags = ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | (sum > 0xffffffff ? 2 : 0) | ((x ^ result) & (y ^ result) & 0x80000000 ? 1 : 0);
          break;
        }
        case 6: {
          // SubR: SUBS Rd, Rn, Rm
          const x = r[b];
          const y = r[(entry >> 16) & 0xf];
          const result = (x - y) >>> 0;
          r[a] = result;
          flags = ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | (x >= y ? 2 : 0) | ((x ^ y) & (x ^ result) & 0x80000000 ? 1 : 0);
          break;
        }
        case 7: {
          // AddI3: ADDS Rd, Rn, #imm3
          const x = r[b];
          const y = imm[index];
          const sum = x + y;
          const result = sum >>> 0;
          r[a] = result;
          flags = ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | (sum > 0xffffffff ? 2 : 0) | ((x ^ result) & (y ^ result) & 0x80000000 ? 1 : 0);
          break;
        }
        case 8: {
          // SubI3: SUBS Rd, Rn, #imm3
          const x = r[b];
          const y = imm[index];
          const result = (x - y) >>> 0;
          r[a] = result;
          flags = ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | (x >= y ? 2 : 0) | ((x ^ y) & (x ^ result) & 0x80000000 ? 1 : 0);
          break;
        }
        case 9: {
          // MovI: MOVS Rd, #imm8
          const value = imm[index];
          r[a] = value;
          flags = (flags & 3) | (value === 0 ? 4 : 0);
          break;
        }
        case 10: {
          // CmpI: CMP Rn, #imm8
          const x = r[a];
          const y = imm[index];
          const result = (x - y) >>> 0;
          flags = ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | (x >= y ? 2 : 0) | ((x ^ y) & (x ^ result) & 0x80000000 ? 1 : 0);
          break;
        }
        case 11: {
          // AddI8: ADDS Rdn, #imm8
          const x = r[a];
          const y = imm[index];
          const sum = x + y;
          const result = sum >>> 0;
          r[a] = result;
          flags = ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | (sum > 0xffffffff ? 2 : 0) | ((x ^ result) & (y ^ result) & 0x80000000 ? 1 : 0);
          break;
        }
        case 12: {
          // SubI8: SUBS Rdn, #imm8
          const x = r[a];
          const y = imm[index];
          const result = (x - y) >>> 0;
          r[a] = result;
          flags = ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | (x >= y ? 2 : 0) | ((x ^ y) & (x ^ result) & 0x80000000 ? 1 : 0);
          break;
        }
        case 13: {
          // And: ANDS Rdn, Rm
          const result = r[a] & r[b];
          r[a] = result;
          flags = (flags & 3) | ((result >>> 28) & 8) | (result === 0 ? 4 : 0);
          break;
        }
        case 14: {
          // Eor: EORS Rdn, Rm
          const result = r[b] ^ r[a];
          r[a] = result;
          flags = (flags & 3) | ((result >>> 28) & 8) | (result === 0 ? 4 : 0);
          break;
        }
        case 15: {
          // LslR: LSLS Rdn, Rm
          const input = r[a];
          const count = r[b] & 0xff;
          const result = count >= 32 ? 0 : input << count;
          r[a] = result;
          flags = (flags & 1) | ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | (count ? (count <= 32 && input & (1 << (32 - count)) ? 2 : 0) : flags & 2);
          break;
        }
        case 16: {
          // LsrR: LSRS Rdn, Rm
          const count = r[b] & 0xff;
          const input = r[a];
          const result = count < 32 ? input >>> count : 0;
          r[a] = result;
          flags = (flags & 1) | ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | (count ? (count <= 32 && (input >>> (count - 1)) & 1 ? 2 : 0) : flags & 2);
          break;
        }
        case 17: {
          // AsrR: ASRS Rdn, Rm
          const input = r[a];
          const count = (r[b] & 0xff) < 32 ? r[b] & 0xff : 32;
          const result = count < 32 ? input >> count : (input & 0x80000000) >> 31;
          r[a] = result;
          flags = (flags & 1) | ((result >>> 28) & 8) | ((result | 0) === 0 ? 4 : 0) | (count ? (input & (1 << (count - 1)) ? 2 : 0) : flags & 2);
          break;
        }
        case 18: {
          // Adc: ADCS Rdn, Rm
          const x = r[a];
          const y = r[b];
          const carry = flags & 2 ? 1 : 0;
          const unsignedSum = (x + y + carry) >>> 0;
          const signedSum = (x | 0) + (y | 0) + carry;
          const result = x + y + carry;
          r[a] = result;
          flags = ((result >>> 28) & 8) | ((result & 0xffffffff) === 0 ? 4 : 0) | (result === unsignedSum ? 0 : 2) | ((result | 0) === signedSum ? 0 : 1);
          break;
        }
        case 19: {
          // Sbc: SBCS Rdn, Rm
          const x = r[a];
          const y = r[b];
          const borrow = flags & 2 ? 0 : 1;
          const result = x - y - borrow;
          r[a] = result;
          const resultNegative = !!(result & 0x80000000);
          const xNegative = !!(x & 0x80000000);
          const yNegative = !!(y & 0x80000000);
          flags =
            (resultNegative ? 8 : 0) |
            ((result & 0xffffffff) === 0 ? 4 : 0) |
            (x >= y + borrow ? 2 : 0) |
            ((resultNegative && !xNegative && yNegative) || (!resultNegative && xNegative && !yNegative) ? 1 : 0);
          break;
        }
        case 20: {
          // Ror: RORS Rdn, Rm
          const input = r[a];
          const count = r[b] & 0xff;
          const shift = count % 32;
          const result = (input >>> shift) | (input << (32 - shift));
          r[a] = result;
          flags = (flags & 1) | ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | (count ? ((result >>> 28) & 8 ? 2 : 0) : flags & 2);
          break;
        }
        case 21: {
          // Tst: TST Rn, Rm
          const result = r[a] & r[b];
          flags = (flags & 3) | ((result >>> 28) & 8) | (result === 0 ? 4 : 0);
          break;
        }
        case 22: {
          // Rsb: RSBS Rd, Rm, #0
          const y = r[b];
          const result = (0 - y) >>> 0;
          r[a] = result;
          flags = ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | (0 >= y ? 2 : 0) | ((0 ^ y) & (0 ^ result) & 0x80000000 ? 1 : 0);
          break;
        }
        case 23: {
          // Cmp: CMP Rn, Rm
          const x = r[a];
          const y = r[b];
          const result = (x - y) >>> 0;
          flags = ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | (x >= y ? 2 : 0) | ((x ^ y) & (x ^ result) & 0x80000000 ? 1 : 0);
          break;
        }
        case 24: {
          // Cmn: CMN Rn, Rm
          const x = r[a];
          const y = r[b];
          const sum = x + y;
          const result = sum >>> 0;
          flags = ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | (sum > 0xffffffff ? 2 : 0) | ((x ^ result) & (y ^ result) & 0x80000000 ? 1 : 0);
          break;
        }
        case 25: {
          // Orr: ORRS Rdn, Rm
          const result = r[a] | r[b];
          r[a] = result;
          flags = (flags & 3) | ((result >>> 28) & 8) | (result === 0 ? 4 : 0);
          break;
        }
        case 26: {
          // Mul: MULS Rdn, Rm
          const result = Math.imul(r[b], r[a]);
          r[a] = result;
          flags = (flags & 3) | ((result >>> 28) & 8) | (result === 0 ? 4 : 0);
          break;
        }
        case 27: {
          // Bic: BICS Rdn, Rm
          const result = r[a] & ~r[b];
          r[a] = result;
          flags = (flags & 3) | ((result >>> 28) & 8) | (result === 0 ? 4 : 0);
          break;
        }
        case 28: {
          // Mvn: MVNS Rd, Rm
          const result = ~r[b];
          r[a] = result;
          flags = (flags & 3) | ((result >>> 28) & 8) | (result === 0 ? 4 : 0);
          break;
        }
        case 29: // AddH: ADD Rdn, Rm (no flags)
          r[a] = r[a] + r[b];
          break;
        case 30: // AddSp: ADD sp, Rm
          r[13] = (r[13] + r[b]) & ~3;
          break;
        case 31: {
          // CmpH: CMP Rn, Rm
          const x = r[a];
          const y = r[b];
          const result = (x - y) >>> 0;
          flags = ((result >>> 28) & 8) | (result === 0 ? 4 : 0) | (x >= y ? 2 : 0) | ((x ^ y) & (x ^ result) & 0x80000000 ? 1 : 0);
          break;
        }
        case 32: // MovH: MOV Rd, Rm
          r[a] = r[b];
          break;
        case 33: // MovSp: MOV sp, Rm
          r[13] = r[b] & ~3;
          break;
        case 34: {
          // Bx: BX Rm; not an exception return (0xfffffff9 and the like)
          const target = r[b];
          if (target >>> 28 === 0xf) break loop;
          pc = target & ~1;
          cycles += 2;
          ran = true;
          continue;
        }
        case 35: {
          // Blx: BLX Rm
          const target = r[b];
          if (target >>> 28 === 0xf) break loop;
          r[14] = (pc + 2) | 1;
          pc = target & ~1;
          cycles += 2;
          ran = true;
          continue;
        }
        case 36: // Adr: ADR Rd, label
          r[a] = imm[index];
          break;
        case 37: // AddSpI: ADD Rd, sp, #imm8 * 4
          r[a] = r[13] + imm[index];
          break;
        case 38: // SpAdd: ADD sp, sp, #imm7 * 4
          r[13] = (r[13] + imm[index]) & ~3;
          break;
        case 39: // SpSub: SUB sp, sp, #imm7 * 4
          r[13] = (r[13] - imm[index]) & ~3;
          break;
        case 40: // Sxth
          r[a] = (r[b] << 16) >> 16;
          break;
        case 41: // Sxtb
          r[a] = (r[b] << 24) >> 24;
          break;
        case 42: // Uxth
          r[a] = r[b] & 0xffff;
          break;
        case 43: // Uxtb
          r[a] = r[b] & 0xff;
          break;
        case 44: {
          // Push: PUSH {registers, LR?}: one more cycle for each of the low registers.
          const list = imm[index];
          const count = a;
          const words = count + ((list >> 8) & 1);
          const start = r[13] - 4 * words;
          const i = start - RAM_START;
          if (i < 0 || (i & 3) !== 0 || i + 4 * words > ramBytes) break loop;
          let slot = i >> 2;
          for (let k = 0; k < 8; k++) if (list & (1 << k)) ram32[slot++] = r[k];
          if (list & 0x100) ram32[slot] = r[14];
          r[13] = start & ~3;
          extra = count;
          break;
        }
        case 45: {
          // Pop: POP {registers}.
          const list = imm[index];
          const address = r[13];
          const i = address - RAM_START;
          if (i < 0 || (i & 3) !== 0 || i + 4 * a > ramBytes) break loop;
          let slot = i >> 2;
          for (let k = 0; k < 8; k++) if (list & (1 << k)) r[k] = ram32[slot++];
          r[13] = (address + 4 * a) & ~3;
          extra = a;
          break;
        }
        case 46: {
          // PopPc: POP {registers, PC}: a return. Not an exception return (the value is 0xfffffff9 and the like).
          const list = imm[index];
          const address = r[13];
          const i = address - RAM_START;
          if (i < 0 || (i & 3) !== 0 || i + 4 * (a + 1) > ramBytes) break loop;
          const target = ram32[(i >> 2) + a];
          if (target >>> 28 === 0xf) break loop;
          let slot = i >> 2;
          for (let k = 0; k < 8; k++) if (list & (1 << k)) r[k] = ram32[slot++];
          r[13] = (address + 4 * (a + 1)) & ~3;
          pc = target & ~1;
          cycles += 3 + a;
          ran = true;
          continue;
        }
        case 47: // Nop
          break;
        case 48: // Bcc: a taken branch takes a second cycle
          if ((CONDITIONS[a] >> flags) & 1) {
            pc = imm[index];
            cycles += 2;
          } else {
            pc += 2;
            cycles++;
          }
          ran = true;
          continue;
        case 49: // B
          pc = imm[index];
          cycles += 2;
          ran = true;
          continue;
        case 50: // Bl
          r[14] = (pc + 4) | 1;
          pc = imm[index];
          cycles += 3;
          ran = true;
          continue;
        case 51: // MemI
          memKind = (entry >> 20) & 0xf;
          memAddress = r[b] + imm[index];
          break;
        case 52: // MemR
          memKind = (entry >> 20) & 0xf;
          memAddress = r[b] + r[(entry >> 16) & 0xf];
          break;
        case 53: // MemSp
          memKind = (entry >> 20) & 0xf;
          memAddress = r[13] + imm[index];
          break;
        case 54: // MemLit
          memKind = 4;
          memAddress = imm[index];
          break;
        case 55: {
          // Rev
          const x = r[b];
          r[a] = ((x << 24) | ((x & 0xff00) << 8) | ((x >>> 8) & 0xff00) | (x >>> 24)) >>> 0;
          break;
        }
        case 56: {
          // Rev16
          const x = r[b];
          r[a] = (((x & 0x00ff00ff) << 8) | ((x >>> 8) & 0x00ff00ff)) >>> 0;
          break;
        }
        case 57: {
          // Revsh
          const x = r[b];
          r[a] = ((((x & 0xff) << 8) | ((x >>> 8) & 0xff)) << 16) >> 16;
          break;
        }
        default: // Stop
          break loop;
      }
      if (memKind !== 0) {
        const address = memAddress >>> 0;
        const region = address >>> 28;
        const reg = a;
        // The commonest accesses first: a word of the RAM, aligned and inside it (two cycles).
        if (region === 2 && (memKind === 4 || memKind === 1)) {
          const i = address - RAM_START;
          if (!(i & 3) && i + 4 <= ramBytes) {
            if (memKind === 4) r[reg] = ram32[i >>> 2];
            else ram32[i >>> 2] = r[reg];
            pc += 2;
            cycles += 2;
            ran = true;
            continue;
          }
        }
        const store = memKind <= 3;
        const word = memKind === 1 || memKind === 4;
        const half = memKind === 2 || memKind === 5 || memKind === 8;
        let value = 0;
        let ok = false;
        if (region === 2) {
          // The RAM.
          const i = address - RAM_START;
          if (word ? !(i & 3) && i + 4 <= ramBytes : half ? !(i & 1) && i + 2 <= ramBytes : i < ramBytes) {
            ok = true;
            if (store) {
              if (word) ram32[i >>> 2] = r[reg];
              else if (half) ram16[i >>> 1] = r[reg];
              else ram8[i] = r[reg];
            } else value = word ? ram32[i >>> 2] : half ? ram16[i >>> 1] : ram8[i];
          }
          extra = 1;
        } else if (region === 1 && !store) {
          // The flash (read only here).
          const i = address - FLASH_START;
          if (word ? !(i & 3) && i + 4 <= flashBytes : half ? !(i & 1) && i + 2 <= flashBytes : i < flashBytes) {
            ok = true;
            value = word ? flash32[i >>> 2] : half ? flash16[i >>> 1] : (flash16[i >>> 1] >> ((i & 1) * 8)) & 0xff;
          }
          extra = 1;
        } else if ((region === 0xd || region === 0x4) && (word ? !(address & 3) : half ? !(address & 1) : true)) {
          // The SIO and the peripherals: the chip's own code does the access, at the time the instruction starts, so the clock is brought up to it first
          // (then the budget starts again, as the access may set an alarm or an interrupt). The SIO takes no extra cycle, the peripherals three or four.
          r[15] = pc;
          core.N = !!(flags & 8);
          core.Z = !!(flags & 4);
          core.C = !!(flags & 2);
          core.V = !!(flags & 1);
          clock.tick(cycles * cycleNanos);
          cycles = 0;
          ran = true;
          const { chip } = this;
          ok = true;
          if (store) {
            if (word) chip.writeUint32(address, r[reg]);
            else if (half) chip.writeUint16(address, r[reg]);
            else chip.writeUint8(address, r[reg]);
          } else value = word ? chip.readUint32(address) : half ? chip.readUint16(address) : chip.readUint8(address);
          extra = region === 0xd ? 0 : store ? 4 : 3;
          cycleNanos = this.cycleNanos;
          budget = (Math.min(end, clock.nextAlarm ? clock.nextAlarm.nanos : Infinity) - clock.nanos) / cycleNanos;
          if (!store) r[reg] = memKind === 7 ? (value << 24) >> 24 : memKind === 8 ? (value << 16) >> 16 : value;
          pc += 2;
          cycles += 1 + extra;
          // An interrupt that the access raised is taken before the next instruction, by the full decoder.
          if (core.interruptsUpdated) break;
          continue;
        }
        if (!ok) break;
        if (!store) r[reg] = memKind === 7 ? (value << 24) >> 24 : memKind === 8 ? (value << 16) >> 16 : value;
      }
      pc += 2;
      cycles += 1 + extra;
      ran = true;
    }
    r[15] = pc;
    core.N = !!(flags & 8);
    core.Z = !!(flags & 4);
    core.C = !!(flags & 2);
    core.V = !!(flags & 1);
    if (cycles !== 0) clock.tick(cycles * cycleNanos);
    return ran || cycles !== 0;
  }
}
