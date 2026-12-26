import type { RP2040 } from 'rp2040js';
import type { Stoppable } from './debugger';
import { compileBlock, isWide, type Block, type BlockEnv } from './pico-blocks';
import { PicoIo } from './pico-io';
import { CONDITIONS, FLASH_START, HALT, HEAD, NEVER, Op, RAM_START } from './pico-ops';

/** The clock the chip creates for itself: a counter of simulated nanoseconds with alarms. */
export interface SimClock {
  readonly nanos: number;
  readonly nanosToNextAlarm: number;
  /** The first alarm in the list (private in the library); `null` when there are none. */
  readonly nextAlarm: { readonly nanos: number } | null;
  tick(deltaNanos: number): void;
  createAlarm(callback: () => void): { schedule(deltaNanos: number): void };
}

/** How many times the program reaches a place by a jump before it is compiled into a block. */
const HOT = 24;

/** The kind of access of the loads and stores with a register offset, by bits 11-9 of the instruction. */
const MEMORY_KINDS = [1, 2, 3, 7, 4, 5, 6, 8];

/**
 * The fast path of the Pico: it runs the instructions of a busy loop (moves, arithmetic, logic, shifts, compares, branches, and loads
 * and stores of the RAM and the flash, with the stack) without going through the full decoder or the clock. The code can be in the flash
 * or in the RAM (the Arduino core copies its time critical functions there). It stops before an instruction it does not know or that
 * touches anything but the flash, the RAM, the SIO and the peripherals, an interrupt, or the time of the next alarm or the end of the
 * slice, so the result is the same as running every instruction by itself, flags and cycles included.
 *
 * Each halfword of the program is decoded once into a table (`ins` and `imm`), so running it is a `switch` on a small number; the
 * four flags live in one local integer while a burst runs and go back to the core when it ends. The tables are indexed by halfwords: first
 * the program in the flash, then two halfwords that never run, then the RAM. A write to the flash, or to a halfword of the RAM that was
 * decoded, drops everything decoded (`invalidate`, `smc`); the RAM is checked only after code in it has been seen.
 */
export class PicoFast implements Stoppable {
  /** The length of one cycle of the system clock; the chip changes it when the program sets the clock. */
  cycleNanos: number;
  /** Turn off to run only the table of decoded instructions, without compiling blocks (the tests compare the ways). */
  blocksEnabled = true;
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
  /** The compiled blocks by the halfword they start at, how often each place was reached, and where a block leaves the flags and the next program counter. */
  private readonly blocks: (Block | undefined)[];
  private readonly heat: Uint8Array;
  /**
   * [flags, next program counter, a block did the clock's work (1), the room after the last access (cycles from the start of the block),
   * minus the cycles of the block the clock has been brought up to, the cycles of the last access, a block must stop (1), how many blocks have been
   * chained since the dispatch loop (7)].
   * The fourth is the cycles that were pending before the block, and after an access, minus the ones up to it.
   */
  private readonly state = new Float64Array(8);
  /** The end of the slice that \`run\` was given. */
  private end = 0;
  private readonly write32: (address: number, value: number) => void;
  private readonly write16: (address: number, value: number) => void;
  private readonly write8: (address: number, value: number) => void;
  private readonly env: BlockEnv;
  /** How many bytes of the flash from its start the tables cover: the program, and nothing else is ever run here. */
  private readonly bytes: number;
  /** How many halfwords of the flash the tables cover, and the index where the RAM starts (after a gap of two). */
  private readonly split: number;
  private readonly ramBase: number;
  /** Whether code in the RAM has been decoded; then every store to the RAM is checked. */
  private ramCode = false;
  /** One byte for each halfword of the RAM: 1 where an instruction was decoded. */
  private readonly codeMask: Uint8Array;
  /** The first byte and the end of the RAM that hold decoded code (offsets), to skip the mask for most stores. */
  private readonly range = new Int32Array([0x7fffffff, 0]);
  /** The lean models of the peripherals that sketches use all the time. */
  private readonly peripherals: PicoIo;

  constructor(
    private readonly chip: RP2040,
    private readonly clock: SimClock,
    programBytes: number,
    cycleNanos: number,
    quietUart = false,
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
    this.split = this.bytes >> 1;
    this.ramBase = this.split + 2;
    const total = this.ramBase + (chip.sram.length >> 1);
    this.codeMask = new Uint8Array(chip.sram.length >> 1);
    this.ins = new Uint32Array(total);
    this.imm = new Int32Array(total);
    this.blocks = new Array<Block | undefined>(total).fill(undefined);
    this.heat = new Uint8Array(total);
    const outer = this;
    this.env = {
      entryAt: (index) => this.ins[index] || this.decode(index),
      imm: this.imm,
      pcOf: (index) => (index < this.ramBase ? FLASH_START + index * 2 : RAM_START + (index - this.ramBase) * 2),
      indexOf: (address) => {
        const offset = address - FLASH_START;
        if (offset >= 0 && offset < this.bytes) return (offset & 1) === 0 ? offset >> 1 : -1;
        const ram = address - RAM_START;
        return ram >= 0 && ram < this.ram8.length && (ram & 1) === 0 ? this.ramBase + (ram >> 1) : -1;
      },
      split: this.split,
      limit: total,
      get ramCode() {
        return outer.ramCode;
      },
      ramBytes: this.ram8.length,
      flashBytes: this.flash16.length * 2,
      arrays: { r: this.r, ram8: this.ram8, ram16: this.ram16, ram32: this.ram32, flash16: this.flash16, flash32: this.flash32, st: this.state, blocks: this.blocks, io: this.io, core: this.core, range: this.range, smc: (offset, size) => this.smc(offset, size) },
    };
    // A store to the flash through the chip (a program writing its own code, or a copy by the DMA) must not leave stale instructions behind.
    const target = chip as unknown as Record<string, (address: number, value: number) => void>;
    // The accesses to the SIO and the peripherals, which go to the chip's own code, skip the check for the flash.
    const own: ((address: number, value: number) => void)[] = [];
    for (const [name, size] of [['writeUint32', 4], ['writeUint16', 2], ['writeUint8', 1]] as const) {
      const original = target[name].bind(chip);
      own[size] = original;
      target[name] = (address, value) => {
        if (address >= 0x10000000 && address < 0x14000000) this.invalidate(address, size);
        else if (this.ramCode && address >>> 28 === 2) this.smc(address - RAM_START, size);
        original(address, value);
      };
    }
    this.write32 = own[4];
    this.write16 = own[2];
    this.write8 = own[1];
    this.peripherals = new PicoIo(chip, this.write32, quietUart);
  }

  /**
   * Forgets what was decoded, and every block, when the `size` bytes at `address` are part of the program: a block holds the literals and the
   * jumps of the code it came from, so there is no telling which ones a write touches. Writing to the flash is rare.
   */
  invalidate(address: number, size: number): void {
    const offset = address & 0xffffff;
    // The halfword before may be the first half of a BL.
    if ((offset >> 1) - 1 >= this.split || size <= 0) return;
    this.flush();
  }

  /** Drops everything decoded and compiled. A block that is running (the write came from an access it made) must not go on with code that is gone. */
  private flush(): void {
    this.ins.fill(0);
    this.blocks.fill(undefined);
    this.heat.fill(0);
    this.codeMask.fill(0);
    this.range[0] = 0x7fffffff;
    this.range[1] = 0;
    this.state[6] = 1;
  }

  /** A store of `size` bytes at `offset` in the RAM: when it lands on decoded code everything is dropped (true). */
  private smc(offset: number, size: number): boolean {
    if (offset < 0 || offset >= this.ram8.length) return false;
    const last = Math.min(this.codeMask.length - 1, (offset + size - 1) >> 1);
    for (let k = offset >> 1; k <= last; k++) {
      if (this.codeMask[k] !== 0) {
        this.flush();
        return true;
      }
    }
    return false;
  }

  /**
   * Whether the full decoder must look at the interrupts before the next instruction. The core raises its flag whenever something may have
   * changed (the mask, an interrupt that became pending, the enable bits), and most of the time, as at the end of a critical section, nothing
   * is waiting to be taken: then the check the core would make finds nothing and only lowers the flag, which is done here, so that the
   * instruction after it does not have to take the long way.
   */
  private interruptDue(): boolean {
    const core = this.core;
    if (!core.interruptsUpdated) return false;
    if (core.pendingNMI || core.pendingSVCall || core.pendingPendSV || core.pendingSystick || (core.pendingInterrupts & core.enabledInterrupts) !== 0) return true;
    core.interruptsUpdated = false;
    return false;
  }

  /**
   * An access to the SIO or a peripheral for a block: the clock is brought up to the time the instruction starts (the cycles pending before
   * the block, `state[4]`, and `spent` in it), and the chip's own code does the access. The block goes on after it unless `state[6]` says
   * it must stop (an interrupt is waiting, the clock changed, or the program was written); `state[3]` is how many cycles from the start of
   * the block are left before the next alarm or the end of the slice, as the access may have set an alarm.
   * `kind` is 1 to 3 for a store of a word, halfword or byte, and 4 to 8 for a load of a word, halfword, byte, signed byte and signed halfword.
   */
  private readonly io = (address: number, value: number, kind: number, spent: number, room: number): number => {
    const { clock, state } = this;
    const cycleNanos = this.cycleNanos;
    // The instruction starts now: the clock goes up to it, by the same sum as ever (the time must come out to the last bit, whatever the path).
    // No alarm is due before an instruction of the block starts (the room says so), so the time can be set without going through the alarms; one
    // that is due is left to `tick`.
    const delta = (state[4] + spent) * cycleNanos;
    const alarm = clock.nextAlarm;
    // A block only starts an instruction when the room says the time is before the alarm, so this is true only when rounding makes both equal; the
    // check is kept so that such an instruction is ticked, and its alarms fire, in order.
    const due = alarm !== null && alarm.nanos <= clock.nanos + delta;
    if (due) clock.tick(delta);
    else (clock as unknown as { nanosCounter: number }).nanosCounter += delta;
    state[4] = -spent;
    state[2] = 1;
    // Most accesses of a sketch change nothing a listener could see and look at nothing but the registers of the chip: the alarms, the interrupts and
    // the clock rate stay as they were, so the room is the one the block has.
    if (!due) {
      if (kind === 4) {
        const got = this.peripherals.quietRead(address);
        if (got === got) {
          state[5] = address >>> 28 === 0xd ? 1 : 4;
          state[3] = room;
          return got;
        }
      } else if (kind === 1 && this.peripherals.quietWrite(address, value)) {
        state[5] = address >>> 28 === 0xd ? 1 : 5;
        state[3] = room;
        return 0;
      }
    }
    // The SIO takes no extra cycle, the peripherals three or four.
    state[5] = address >>> 28 === 0xd ? 1 : kind <= 3 ? 5 : 4;
    const result = this.access(address, value, kind);
    const next = clock.nextAlarm;
    state[3] = (Math.min(this.end, next !== null ? next.nanos : Infinity) - clock.nanos) / this.cycleNanos + spent;
    // The stop for a changed clock rate is a safety, not needed for the result (mutation 'io clock change not stop' gives the same in
    // `tests/pico-fast.test.ts`, 'goes on correctly in a block after an access changes the clock rate'): `state[4]` and `state[3]` are
    // already given in cycles of the new rate, and the cycles the block has used since are counted by the caller at the rate it reads again.
    if (this.interruptDue() || this.cycleNanos !== cycleNanos) state[6] = 1;
    return result;
  };

  /**
   * The access itself: the chip's own code, but a word goes straight to the SIO or to the peripheral that owns the page (the chip finds it
   * in a table of far apart numbers, which is the slowest part of an access), as the chip does after its own checks.
   */
  private access(address: number, value: number, kind: number): number {
    const { chip } = this;
    if (kind === 1 || kind === 4) {
      if (kind === 4) return this.peripherals.read(address);
      this.peripherals.write(address, value);
      return 0;
    }
    const half = kind === 2 || kind === 5 || kind === 8;
    if (kind <= 3) {
      if (half) this.write16(address, value);
      else this.write8(address, value);
      return 0;
    }
    return half ? chip.readUint16(address) : chip.readUint8(address);
  }

  /** Makes the block that starts at `index`; when it is not worth it, the place is marked so that it is not tried again. */
  private compile(index: number): void {
    const block = compileBlock(this.env, index);
    if (block) {
      this.blocks[index] = block;
      this.ins[index] |= HEAD;
    } else this.ins[index] |= NEVER;
  }

  stoppedAt: number | null = null;
  /** The places, by index, where the debugger may want to stop. */
  private stops = new Set<number>();
  private accept: (address: number) => boolean = () => false;
  /** The address the debugger has let through already: the instruction there runs without asking again. */
  private passing = -1;

  stopAt(addresses: Iterable<number>, accept: (address: number) => boolean): void {
    this.accept = accept;
    const stops = new Set([...addresses].map((address) => this.env.indexOf(address)).filter((index) => index >= 0));
    if (stops.size === this.stops.size && [...stops].every((index) => this.stops.has(index))) return;
    this.stops = stops;
    // The blocks were made without these places, or go around the ones that are gone.
    this.flush();
  }

  go(): void {
    if (this.stoppedAt === null) return;
    this.passing = this.stoppedAt;
    this.stoppedAt = null;
  }

  peek(address: number, size: number): Uint8Array {
    const [memory, start] = address >= RAM_START ? [this.ram8, RAM_START] : [this.chip.flash, FLASH_START];
    return address < start ? new Uint8Array(0) : memory.slice(address - start, address - start + size);
  }

  /** Runs the next instruction with the full decoder (which takes an interrupt first, if one waits) and returns its cycles. */
  step(): number {
    const interrupted = this.interruptDue();
    const cycles = this.core.executeInstruction();
    // After an interrupt the program comes back to the place it was let through.
    if (!interrupted) this.passing = -1;
    return cycles;
  }

  /** Works out the entry of the halfword at `index`. */
  private decode(index: number): number {
    // The two halfwords between the flash and the RAM, and anything past the end of the RAM, are never run.
    if (index >= this.split && index < this.ramBase) return (this.ins[index] = Op.Stop);
    const inRam = index >= this.ramBase;
    const ramIndex = index - this.ramBase;
    const op = inRam ? this.ram16[ramIndex] : this.flash16[index];
    const pc = inRam ? RAM_START + ramIndex * 2 : FLASH_START + index * 2;
    if (inRam && !this.ramCode) {
      // The first code seen in the RAM: from now on the blocks check their stores, so the ones made so far go.
      this.ramCode = true;
      this.flush();
    }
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
        } else if (op === 0xbf00 || op === 0xbf40 || op === 0xbf10) id = Op.Nop; // NOP, SEV and YIELD do nothing here
        else if (op === 0xb672) id = Op.Cpsid;
        else if (op === 0xb662) id = Op.Cpsie;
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
        const op2 = inRam ? (ramIndex + 1 < this.ram16.length ? this.ram16[ramIndex + 1] : 0) : index + 1 < this.split ? this.flash16[index + 1] : 0;
        const sysm = op2 & 0xff;
        if (op === 0xf3bf && ((op2 & 0xfff0) === 0x8f40 || (op2 & 0xfff0) === 0x8f50 || (op2 & 0xfff0) === 0x8f60)) id = Op.Barrier;
        else if (op === 0xf3ef && op2 >> 12 === 8 && (sysm === 5 || sysm === 16) && ((op2 >> 8) & 0xf) < 13) {
          id = sysm === 5 ? Op.MrsIpsr : Op.MrsPm;
          a = (op2 >> 8) & 0xf;
        } else if (op >> 4 === 0xf38 && op2 >> 8 === 0x88 && sysm === 16 && (op & 0xf) < 13) {
          id = Op.MsrPm;
          b = op & 0xf;
        } else if (op2 >> 14 === 0b11 && op2 & 0x1000) {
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
    const entry = (id | (a << 8) | (b << 12) | (c << 16) | (d << 20) | (this.stops.has(index) ? HALT | NEVER : 0)) >>> 0;
    this.ins[index] = entry;
    this.imm[index] = imm;
    if (inRam) {
      // Remember where the code is (both halves of a 32-bit instruction), so that a store there is noticed.
      const halves = isWide(id) ? 2 : 1;
      for (let k = 0; k < halves && ramIndex + k < this.codeMask.length; k++) this.codeMask[ramIndex + k] = 1;
      this.range[0] = Math.min(this.range[0], ramIndex * 2);
      this.range[1] = Math.max(this.range[1], (ramIndex + halves) * 2);
    }
    return entry;
  }

  /**
   * Runs instructions until the time of the next alarm or `end` (simulated nanoseconds), or until one it cannot run. Returns whether it
   * ran any (the caller runs the next one the long way when it did not, unless `stoppedAt` says that the debugger stopped the chip).
   */
  run(end: number): boolean {
    const { core, clock, r, ins, imm, flash16, flash32, ram8, ram16, ram32, bytes, blocks, heat, state, ramBase } = this;
    if (this.interruptDue()) return false;
    this.end = end;
    // A mark left by a flush or an access of an earlier run: every block call clears it when it returns, so without this line only the first block call
    // of the run would leave after its first access (the same results, one exit more), which is why a test cannot tell it.
    state[6] = 0;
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
    // Whether the instruction is where a jump went: the places that are reached often are compiled into blocks.
    const blocksOn = this.blocksEnabled;
    let fresh = blocksOn;
    loop: while (cycles < budget) {
      // Only the program in the flash and code in the RAM are run here; anywhere else (the boot ROM) goes the long way.
      const offset = pc - FLASH_START;
      let index: number;
      if (offset >= 0 && offset < bytes) {
        if ((offset & 1) !== 0) break;
        index = offset >> 1;
      } else {
        const ram = pc - RAM_START;
        if (ram < 0 || ram >= ramBytes || (ram & 1) !== 0) break;
        index = ramBase + (ram >> 1);
      }
      let entry = ins[index];
      if (entry === 0) entry = this.decode(index);
      if (fresh && blocksOn) {
        fresh = false;
        if ((entry & (HEAD | NEVER)) === 0 && ++heat[index] === HOT) {
          this.compile(index);
          entry = ins[index];
        }
        if (entry & HEAD) {
          state[0] = flags;
          state[4] = cycles;
          state[7] = 0;
          const used = blocks[index]!(budget - cycles, 0);
          if (used > 0) {
            pc = state[1];
            flags = state[0];
            ran = true;
            fresh = true;
            if (state[2] !== 0) {
              // The block made accesses to peripherals, which brought the clock up to date and may have changed it, the alarms and the interrupts.
              state[2] = 0;
              state[6] = 0;
              cycles = used + state[4];
              cycleNanos = this.cycleNanos;
              budget = (Math.min(end, clock.nextAlarm ? clock.nextAlarm.nanos : Infinity) - clock.nanos) / cycleNanos;
              if (this.interruptDue()) break;
            } else {
              cycles += used;
              state[6] = 0;
              // A block that unmasks the interrupts (CPSIE, MSR PRIMASK) ends there: the full decoder takes the interrupt that is waiting.
              if (this.interruptDue()) break;
            }
            continue;
          }
        }
      }
      if (entry & HALT) {
        // The debugger is asked once; an instruction it lets through is run by the full decoder.
        if (this.passing !== pc) {
          if (this.accept(pc)) this.stoppedAt = pc;
          else this.passing = pc;
        }
        break;
      }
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
          fresh = true;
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
          fresh = true;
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
          if (this.ramCode) this.smc(i, 4 * words);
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
          fresh = true;
          continue;
        }
        case 47: // Nop
          break;
        case 58: // Cpsid
          core.PM = true;
          break;
        case 59: // Cpsie: an interrupt can be taken before the next instruction, which the full decoder does
          core.PM = false;
          core.interruptsUpdated = true;
          pc += 2;
          cycles++;
          ran = true;
          break loop;
        case 60: // Barrier: 32 bits, three cycles
          pc += 2;
          extra = 2;
          break;
        case 61: // MrsIpsr
          r[a] = core.IPSR;
          pc += 2;
          extra = 2;
          break;
        case 62: // MrsPm
          r[a] = core.PM ? 1 : 0;
          pc += 2;
          extra = 2;
          break;
        case 63: // MsrPm
          core.PM = (r[b] & 1) !== 0;
          core.interruptsUpdated = true;
          pc += 4;
          cycles += 3;
          ran = true;
          break loop;
        case 48: // Bcc: a taken branch takes a second cycle
          if ((CONDITIONS[a] >> flags) & 1) {
            pc = imm[index];
            cycles += 2;
          } else {
            pc += 2;
            cycles++;
          }
          ran = true;
          fresh = true;
          continue;
        case 49: // B
          pc = imm[index];
          cycles += 2;
          ran = true;
          fresh = true;
          continue;
        case 50: // Bl
          r[14] = (pc + 4) | 1;
          pc = imm[index];
          cycles += 3;
          ran = true;
          fresh = true;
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
            else {
              ram32[i >>> 2] = r[reg];
              if (this.ramCode) this.smc(i, 4);
            }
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
              if (this.ramCode) this.smc(i, word ? 4 : half ? 2 : 1);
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
          ok = true;
          if (store) this.access(address, r[reg], memKind);
          else value = this.access(address, 0, memKind);
          extra = region === 0xd ? 0 : store ? 4 : 3;
          cycleNanos = this.cycleNanos;
          budget = (Math.min(end, clock.nextAlarm ? clock.nextAlarm.nanos : Infinity) - clock.nanos) / cycleNanos;
          if (!store) r[reg] = memKind === 7 ? (value << 24) >> 24 : memKind === 8 ? (value << 16) >> 16 : value;
          pc += 2;
          cycles += 1 + extra;
          fresh = true;
          // An interrupt that the access raised is taken before the next instruction, by the full decoder.
          if (this.interruptDue()) break;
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
