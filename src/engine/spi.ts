/** A device on an SPI bus. It knows its own chip-select level (it is wired to a pin), so the bus only carries bytes. */
export interface SpiDevice {
  /** Whether the chip-select pin is low (the device is listening). */
  selected(): boolean;
  /** A byte arrives on MOSI; returns the byte it puts on MISO meanwhile. */
  transfer(byte: number): number;
  /** The SPI modes (0 to 3) the device understands; with none given it takes any. */
  modes?: readonly number[];
  /** The byte it will put on MISO for the next one it receives, if it knows before that byte arrives (nothing changes). */
  reply?(): number;
}

/**
 * The devices on the SPI pins of one chip. The controller of the chip calls `transfer` for each byte it
 * shifts out; the device whose chip-select is low answers, and with none selected the line floats high.
 */
export class SpiBus {
  private devices: SpiDevice[] = [];

  /** Replaces the devices that are on the bus. */
  set(devices: SpiDevice[]): void {
    this.devices = devices;
  }

  /** Whether any device on the bus has its chip-select low. */
  selected(): boolean {
    return this.devices.some((d) => d.selected());
  }

  transfer(byte: number): number {
    const device = this.devices.find((d) => d.selected());
    return device ? device.transfer(byte) : 0xff;
  }

  /** What the selected device will answer to the next byte, when it can say it ahead of time. */
  reply(): number | undefined {
    return this.devices.find((d) => d.selected())?.reply?.();
  }

  /** Whether the selected device understands this SPI mode (a controller that does not know its mode is taken as right). */
  accepts(mode: number | undefined): boolean {
    const modes = this.devices.find((d) => d.selected())?.modes;
    return mode === undefined || !modes || modes.includes(mode);
  }
}

/** A change on the lines of an SPI bus, `at` being the moment inside the transfer, from 0 to 1. */
export interface SpiEdge {
  at: number;
  sck: number;
  mosi: number;
  miso: number;
}

/**
 * The lines of one transfer, as a logic analyzer would see them: the data lines change and the clock pulses once
 * per bit, with the idle level and the phase that the SPI mode says (0 to 3: bit 1 of the mode is the idle level of
 * the clock, bit 0 whether data is sampled on the second edge). The clock is idle again before the end.
 */
export function waveform(out: number, back: number, bits: number, mode: number, lsbFirst: boolean): SpiEdge[] {
  const idle = (mode >> 1) & 1;
  const late = (mode & 1) === 1;
  const bit = (value: number, i: number) => (value >> (lsbFirst ? i : bits - 1 - i)) & 1;
  const active = idle ^ 1;
  const edges: SpiEdge[] = [];
  for (let i = 0; i < bits; i++) {
    const start = i / bits;
    const mosi = bit(out, i);
    const miso = bit(back, i);
    if (late) {
      // Modes 1 and 3: the data changes with the first edge and is sampled on the second.
      edges.push({ at: start, sck: active, mosi, miso }, { at: (i + 0.5) / bits, sck: idle, mosi, miso });
    } else {
      // Modes 0 and 2: the data is there before the first edge, which samples it.
      edges.push({ at: start, sck: idle, mosi, miso }, { at: (i + 0.5) / bits, sck: active, mosi, miso }, { at: (i + 0.9) / bits, sck: idle, mosi, miso });
    }
  }
  return edges;
}
