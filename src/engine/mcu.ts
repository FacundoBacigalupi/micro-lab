/**
 * A microcontroller is a part with pins that runs a program. The simulator, the drawing and the
 * palette only know this description, so a new chip is a new model and an emulator that follows `Mcu`.
 */

import type { Stoppable } from './debugger';
import type { I2cDevice } from './i2c';
import { ProgramError } from './programs';
import type { SpiDevice } from './spi';

/** A pin of a model, as the pin list of the model names it. */
export interface PinSpec {
  pin: number;
  analog: boolean;
}

/** What a running emulator offers to the simulator. */
export interface Mcu {
  /** Simulated time, in milliseconds. */
  readonly time: number;
  /** What the program has written to its serial port, the latest part of it. */
  readonly serial: string;
  /** The baud rate the program set for its serial port, or 0 while it has not set one (or it is not known). */
  readonly baud?: number;
  /** The bytes of the chip's own EEPROM, when it has one: a board that is flashed with another program keeps them, as the chip does. */
  readonly eeprom?: Uint8Array;
  /** Called when an output pin changes, with the time it happened. */
  onChange: (time: number) => void;
  /** Only the lines of a bus moved (I²C or SPI): the circuit may look at just those pins, which is much cheaper than `onChange`. */
  onLines?: (time: number) => void;
  /** `loading` while the emulator itself is still being fetched (the chip sits idle), `failed` if it could not be; absent when it runs. */
  readonly status?: 'loading' | 'failed';
  /** The core of the chip, when a debugger can stop it. While it is stopped `run` does nothing. */
  readonly core?: Stoppable;
  run(until: number): void;
  send(text: string): void;
  /** Puts a level from 0 to 1023 (0 to 5 V) on an analog pin. */
  setAnalog(pin: number, level: number): void;
  /** Connects what the circuit puts on a pin (`null` if nothing is wired) and returns the level it ends up at. */
  drive(pin: number, external: number | null): number;
  /** Whether the program leaves a digital pin alone (it is an input, with or without a pull-up) and so pulls nothing low or high: a part that is wired to it must not take its level for something the board drives. */
  floating?(pin: number): boolean;
  /** Whether the program has the pull-up of an analog pin on; with nothing wired to it, the pin then reads high. */
  pulledUp?(pin: number): boolean;
  /** The level the program drives on an analog pin once it is an output; `null` while it is an input. */
  analogOutput(pin: number): number | null;
  /** Puts these devices on I²C bus number `bus` of the chip (see `McuModel.i2c`), in place of the ones before. */
  attachI2c?(bus: number, devices: I2cDevice[]): void;
  /** Whether anything but the devices listens to the lines of an I²C bus; if not, they need not wake the circuit. */
  watchI2c?(bus: number, watched: boolean): void;
  /** Whether anything but the devices listens to the lines of an SPI bus (SCK, MOSI, or MISO); if not, they need not wake the circuit. */
  watchSpi?(bus: number, watched: boolean): void;
  /** Puts these devices on SPI bus number `bus` of the chip (see `McuModel.spi`), in place of the ones before. */
  attachSpi?(bus: number, devices: SpiDevice[]): void;
  /** The level the selected device puts on MISO of SPI bus `bus`, as of the bit being shifted. */
  spiMiso?(bus: number): number;
}

export interface McuModel {
  /** The type of the part in a circuit. */
  type: string;
  title: string;
  /**
   * Digital pins wired to the circuit. Each is both an input and an output of the part, listed in two
   * orders so that wires saved when directions were fixed stay in place.
   */
  inputs: number[];
  outputs: number[];
  /** Analog pins: listed after the digital ones, as inputs and, in the same order, as outputs. */
  analog: number[];
  /**
   * Digital pins listed after the analog ones, as inputs and, in the same order, as outputs. They are pins that
   * a model gained later (the serial pins of the Uno): the indices of the wires already saved must not move.
   */
  late?: number[];
  /** Rows the drawing needs, and where each pin goes: the right side or the left, and which row. */
  rows: number;
  place(pin: number, analog: boolean): { right: boolean; row: number };
  /** Name of a pin on the part. */
  pinName(pin: number, analog: boolean): string;
  /** The I²C buses of the chip and the pins each one uses, if the emulator has them. */
  i2c?: { sda: PinSpec; scl: PinSpec }[];
  /** The SPI controllers of the chip and the pins each one uses, if the emulator has them. */
  spi?: { mosi: PinSpec; miso: PinSpec; sck: PinSpec }[];
  /** The size of the program memory in bytes, when a program that is larger must be refused instead of cut. */
  flashBytes?: number;
  /** Board identifier that `arduino-cli` compiles for. */
  fqbn: string;
  /** What the compiler gives back: an Intel `.hex` (AVR) or a flash image `.bin` (RP2040). */
  image: 'hex' | 'bin';
  /** Built-in programs by name, and the one a new part starts with. */
  programs: Record<string, number[]>;
  defaultProgram: string;
  /** The sketch the editor starts with. */
  defaultSketch: string;
  /** `ref` names a program the model loads by itself when `program` is empty. */
  create(program: number[], start: number, ref?: string): Mcu;
}

/** The pin that sits at `index` of the part, counting digital pins, then analog ones, then late digital ones. */
export function slotOf(model: McuModel, index: number): PinSpec {
  const digital = model.inputs.length;
  if (index < digital) return { pin: model.inputs[index], analog: false };
  if (index < digital + model.analog.length) return { pin: model.analog[index - digital], analog: true };
  return { pin: model.late![index - digital - model.analog.length], analog: false };
}

/** How many pins the part has on each side. */
export const slotCount = (model: McuModel): number => model.inputs.length + model.analog.length + (model.late?.length ?? 0);

const STANDARD_BAUDS = [300, 1200, 2400, 4800, 9600, 14400, 19200, 28800, 38400, 57600, 76800, 115200, 230400, 250000, 460800, 500000, 921600, 1000000];

/** A baud rate worked out from a clock divisor is a little off (9615 for 9600): the standard rate within 3 % of it, or itself rounded. */
export function standardBaud(rate: number): number {
  const near = STANDARD_BAUDS.find((b) => Math.abs(b - rate) <= b * 0.03);
  return near ?? Math.round(rate);
}

/** Throws a readable error if a program (flash words) is larger than the memory of the chip, instead of letting the chip run a cut copy of it. */
export function checkFits(model: McuModel | undefined, words: number[]): void {
  if (model?.flashBytes && words.length * 2 > model.flashBytes) {
    throw new ProgramError('tooBig', `The program does not fit in an ${model.title}: it has ${words.length * 2} bytes and the chip has ${model.flashBytes}`, { chip: model.title, bytes: words.length * 2, size: model.flashBytes });
  }
}
