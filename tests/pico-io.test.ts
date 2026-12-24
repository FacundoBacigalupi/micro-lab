import { beforeAll, describe, expect, it, vi } from 'vitest';
import { PicoIo } from '../src/engine/pico-io';

// The lean models of the peripherals (SIO, pins, pads, UART, timer reads) must leave the emulator exactly as its own code does: the same
// answers to every read, the same registers and interrupts, the same calls to the pin listeners at the same times. Two chips get the same
// random accesses, one through the library's own methods and one through `PicoIo`, and everything that can be seen is compared.

type Chip = import('rp2040js').RP2040;
/** The clock the chip creates for itself (the library types it as the smaller interface). */
type Clock = { nanos: number; nextAlarm: { nanos: number } | null; tick(nanos: number): void };
const clockOf = (chip: Chip) => chip.clock as unknown as Clock;
let RP2040: typeof import('rp2040js').RP2040;
beforeAll(async () => {
  RP2040 = (await import('rp2040js')).RP2040;
});

function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Rig {
  chip: Chip;
  events: string[];
  bytes: string[];
  read(address: number): number;
  write(address: number, value: number): void;
}

function rig(lean: boolean, quiet = false): Rig {
  const chip = new RP2040();
  chip.logger = { debug() {}, info() {}, warn() {}, error() {} };
  const events: string[] = [];
  const bytes: string[] = [];
  chip.gpio.forEach((pin, i) => pin.addListener((state, old) => events.push(`${i}:${old}>${state}@${clockOf(chip).nanos}`)));
  chip.uart.forEach((uart, i) => (uart.onByte = (value) => bytes.push(`${i}:${value}`)));
  if (!lean) return { chip, events, bytes, read: (a) => chip.readUint32(a) >>> 0, write: (a, v) => chip.writeUint32(a, v) };
  const io = new PicoIo(chip, (a, v) => chip.writeUint32(a, v), quiet);
  if (!quiet) return { chip, events, bytes, read: (a) => io.read(a) >>> 0, write: (a, v) => io.write(a, v) };
  // The quiet versions go first, as the fast path does: one that takes an access must not have called a listener, and one that refuses must have changed nothing.
  const rig: Rig = { chip, events, bytes, read: () => 0, write: () => {} };
  rig.read = (a) => {
    const before = JSON.stringify(snapshot(rig));
    const got = io.quietRead(a);
    if (got === got) {
      const after = JSON.parse(JSON.stringify(snapshot(rig)));
      expect(after.events).toEqual(JSON.parse(before).events);
      return got >>> 0;
    }
    expect(JSON.stringify(snapshot(rig))).toBe(before);
    return io.read(a) >>> 0;
  };
  rig.write = (a, v) => {
    const before = JSON.stringify(snapshot(rig));
    if (io.quietWrite(a, v)) {
      expect(JSON.parse(JSON.stringify(snapshot(rig))).events).toEqual(JSON.parse(before).events);
      quietWrites++;
      return;
    }
    expect(JSON.stringify(snapshot(rig))).toBe(before);
    io.write(a, v);
  };
  return rig;
}
let quietWrites = 0;

const SIO = 0xd0000000;
const IO = 0x40014000;
const PADS = 0x4001c000;
const UARTS = [0x40034000, 0x40038000];
const TIMER = 0x40054000;
const RAM = 0x20000100;

/** A random address among the ones sketches use, the neighbours that the models must leave to the library, and the aliases. */
function address(rnd: () => number, hot: number[]): number {
  const pin = () => (rnd() < 0.85 ? hot[Math.floor(rnd() * hot.length)] : Math.floor(rnd() * 30));
  const pick = <T>(list: T[]): T => list[Math.floor(rnd() * list.length)];
  const alias = pick([0, 0, 0, 0x1000, 0x2000, 0x3000]);
  switch (Math.floor(rnd() * 8)) {
    case 0:
    case 1:
      return SIO + pick([0, 4, 8, 0x10, 0x14, 0x18, 0x1c, 0x20, 0x24, 0x28, 0x2c, 0x30, 0x34, 0x38, 0x3c, 0x40, 0x44, 0x48, 0x4c, 0x5c, 0x60, 0x64, 0x68, 0x6c, 0x70, 0x74, 0x78, 0x11, 0x2d, 0x200]);
    case 2:
      return SIO + 0x100 + 4 * Math.floor(rnd() * 32) + (rnd() < 0.05 ? 1 : 0);
    case 3:
    case 4:
      return IO + alias + (rnd() < 0.05 ? Math.floor(rnd() * 0x140) : pin() * 8 + 4 * Math.floor(rnd() * 2));
    case 5:
      return PADS + alias + (rnd() < 0.05 ? Math.floor(rnd() * 0x84) : rnd() < 0.05 ? 4 * Math.floor(rnd() * 0x21) : 4 + 4 * pin());
    case 6:
      return pick(UARTS) + alias + pick([0, 0x18, 0x24, 0x28, 0x2c, 0x30, 0x38, 0x3c, 0x40, 0x44, 0xfe0, 0xff0, 0x4]);
    default:
      return rnd() < 0.2 ? RAM : TIMER + pick([0x08, 0x0c, 0x24, 0x28, 0x10, 0x14, 0x18, 0x1c, 0x20, 0x30, 0x34, 0x38, 0x3c, 0x40]);
  }
}

function value(rnd: () => number, at: number, hot: number[]): number {
  const pick = <T>(list: T[]): T => list[Math.floor(rnd() * list.length)];
  const kind = Math.floor(rnd() * 5);
  if ((at & 0xffffc000) === IO && kind < 3) return (pick([5, 5, 5, 0, 1, 2, 3, 4, 6, 7, 9, 0x1f]) | (rnd() < 0.7 ? 0 : (Math.floor(rnd() * 0x3ff) << 8)) | (rnd() < 0.8 ? 0 : Math.floor(rnd() * 4) << 28)) >>> 0;
  if ((at >>> 28 === 0xd || (at & 0xffffc000) === PADS) && kind === 3) return (hot.reduce((m, p) => m | (rnd() < 0.5 ? 1 << p : 0), 0) | (rnd() < 0.2 ? 0xc : 0)) >>> 0;
  if ((at & 0xffffc000) === PADS && kind === 4) return pick([0, 4, 8, 0xc, 0x40, 0x44, 0x48, 0x4c, 0x80, 0xcc, 0x5a]);
  if (kind === 0) return pick([0, 1, 0xffffffff, 0x3fffffff, 0x2000000, 0x80000000]);
  if (kind === 1) return (1 << Math.floor(rnd() * 32)) >>> 0;
  if (kind === 2) return Math.floor(rnd() * 0x100);
  return Math.floor(rnd() * 4294967296);
}

function snapshot(r: Rig): unknown {
  const { chip } = r;
  return {
    sio: [chip.sio.gpioValue, chip.sio.gpioOutputEnable, chip.sio.qspiGpioValue, chip.sio.qspiGpioOutputEnable, chip.sio.spinLock, chip.sio.divDividend, chip.sio.divDivisor, chip.sio.divQuotient, chip.sio.divRemainder, chip.sio.divCSR],
    pins: chip.gpio.map((p) => [p.ctrl, p.padValue, p.irqStatus, p.irqEnableMask, p.irqForceMask, p.value, p.status, (p as unknown as { lastValue: number }).lastValue]),
    uart: chip.uart.map((u) => [u.flags, u.readUint32(0x24), u.readUint32(0x28), u.readUint32(0x2c), u.readUint32(0x30), u.readUint32(0x38), u.readUint32(0x3c)]),
    core: [chip.core.pendingInterrupts, chip.core.interruptsUpdated, chip.core.cycles],
    nanos: clockOf(chip).nanos,
    next: clockOf(chip).nextAlarm?.nanos ?? null,
    events: r.events,
    bytes: r.bytes,
    ram: chip.readUint32(RAM),
  };
}

/** Runs the same random accesses on a chip driven by the library and one driven by the lean models, and returns the first difference (or null). */
function compare(seed: number, steps: number, quiet = false): string | null {
  const rnd = random(seed);
  const hot = [0, 1, 2].map(() => Math.floor(rnd() * 30));
  const a = rig(false);
  const b = rig(true, quiet);
  // A little of everything is on at the start so that the accesses have something to change.
  for (const r of [a, b]) {
    r.chip.gpio.forEach((pin) => pin.setInputValue(false));
    r.chip.sio.gpioOutputEnable = 0;
  }
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    for (let step = 0; step < steps; step++) {
      const roll = rnd();
      if (roll < 0.12) {
        const nanos = Math.floor(rnd() * 20000) + 1;
        clockOf(a.chip).tick(nanos);
        clockOf(b.chip).tick(nanos);
      } else if (roll < 0.2) {
        const pin = rnd() < 0.8 ? hot[Math.floor(rnd() * 3)] : Math.floor(rnd() * 30);
        const level = rnd() < 0.5;
        a.chip.gpio[pin].setInputValue(level);
        b.chip.gpio[pin].setInputValue(level);
      } else if (roll < 0.22) {
        const byte = Math.floor(rnd() * 256);
        a.chip.uart[0].feedByte(byte);
        b.chip.uart[0].feedByte(byte);
      } else {
        const at = address(rnd, hot);
        if (rnd() < 0.45) {
          const x = a.read(at);
          const y = b.read(at);
          if (x !== y) return `seed ${seed} step ${step}: read ${at.toString(16)} gave ${x.toString(16)} against ${y.toString(16)}`;
        } else {
          const v = value(rnd, at, hot);
          a.write(at, v);
          b.write(at, v);
        }
        a.chip.core.interruptsUpdated = b.chip.core.interruptsUpdated = false;
      }
      const x = JSON.stringify(snapshot(a));
      const y = JSON.stringify(snapshot(b));
      if (x !== y) return `seed ${seed} step ${step}: state differs\n${x}\n${y}`;
    }
  } finally {
    warn.mockRestore();
  }
  return null;
}

describe('lean peripheral models against the library', () => {
  it('leave every register, interrupt and pin callback as the library does, on random accesses', () => {
    for (let seed = 1; seed <= 40; seed++) expect(compare(seed, 300)).toBeNull();
  }, 120000);

  it('leave the same state when the quiet accesses go first, and the quiet ones touch no listener and no clock', () => {
    quietWrites = 0;
    for (let seed = 101; seed <= 130; seed++) expect(compare(seed, 300, true)).toBeNull();
    // The random accesses must really reach the quiet path (a test that never takes it proves nothing).
    expect(quietWrites).toBeGreaterThan(100);
  }, 120000);

  it('send a byte to the UART callback without bringing the clock up only when told that the callback is quiet', () => {
    for (const quiet of [false, true]) {
      const chip = new RP2040();
      const bytes: number[] = [];
      chip.uart[0].onByte = (value) => bytes.push(value);
      const io = new PicoIo(chip, (a, v) => chip.writeUint32(a, v), quiet);
      expect(io.quietWrite(UARTS[0], 0x141)).toBe(quiet);
      expect(bytes).toEqual(quiet ? [0x41] : []);
      // The data register through an alias, and a register that is not the data one, are never quiet.
      expect(io.quietWrite(UARTS[0] + 0x1000, 0x42)).toBe(false);
      expect(io.quietWrite(UARTS[0] + 0x24, 0x42)).toBe(false);
    }
  });

  it('see the same pins through GPIO_IN with pads and overrides set at random', () => {
    // A direct check of the input path: read GPIO_IN with every input enable and override combination.
    const rnd = random(77);
    const a = rig(false);
    const b = rig(true);
    for (let round = 0; round < 200; round++) {
      for (let i = 0; i < 30; i++) {
        const ctrl = (Math.floor(rnd() * 4) << 16) | 5;
        const pad = Math.floor(rnd() * 0x100);
        const level = rnd() < 0.5;
        for (const r of [a, b]) {
          r.write(IO + i * 8 + 4, ctrl);
          r.write(PADS + 4 + i * 4, pad);
          r.chip.gpio[i].setInputValue(level);
        }
      }
      expect(b.read(SIO + 4)).toBe(a.read(SIO + 4));
    }
  });
});

describe('the FIFO status register of the SIO', () => {
  it('takes a write at offset 0x50 without the library reporting an invalid address', async () => {
    // The runtime clears the sticky error bits of FIFO_ST when it starts; the library has no FIFO and would warn on every program.
    const { createPico } = await import('../src/engine/pico-chip');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const pico = createPico([0xe7fee7fe], 0) as unknown as { chip: Chip };
    pico.chip.writeUint32(0xd0000050, 0xff);
    pico.chip.writeUint32(0xd0000054, 0x1); // an address the library still does not know is still reported
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([expect.stringContaining('invalid SIO address: 54')]);
    warn.mockRestore();
  });
});

describe('the SIO FIFO status register', () => {
  it('takes the clearing write of the boot code without the library warning about an invalid address', () => {
    const chip = new RP2040();
    const io = new PicoIo(chip, (a, v) => chip.writeUint32(a, v), false);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    io.write(0xd0000050, 0xff);
    expect(warn).not.toHaveBeenCalled();
    // Any other address that does not exist still gets the library's own warning.
    io.write(0xd0000054, 1);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
