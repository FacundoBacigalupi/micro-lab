import type { I2cDevice } from './i2c';

/**
 * A temperature sensor in the style of the LM75, on I²C at address 0x48. Its pin T takes a voltage (a knob), where
 * 0 to 1023 means 0 to 50 °C in steps of half a degree. Register 0 holds the temperature: the first byte read is
 * the whole degrees and the second has the half degree in its top bit.
 */
export class Thermometer implements I2cDevice {
  readonly address = 0x48;
  /** What is on pin T, from 0 to 1023. */
  level = 512;
  private position = 0;
  /** How many times it was read, so that the page redraws it. */
  version = 0;

  /** Half degrees, from 0 to 100. */
  get half(): number {
    return Math.round((Math.min(1023, Math.max(0, this.level)) / 1023) * 100);
  }

  /** The temperature in degrees. */
  get celsius(): number {
    return this.half / 2;
  }

  /** Does nothing: the pins are read through `level`. */
  step(): void {}

  start(): void {}

  stop(): void {}

  /** The byte written is the register pointer; only register 0 (the temperature) is there. */
  write(): boolean {
    return true;
  }

  /** A read begins: it starts again from the first byte of the temperature. */
  startRead(): void {
    this.position = 0;
  }

  read(): number {
    this.version++;
    const byte = this.position === 0 ? this.half >> 1 : (this.half & 1) << 7;
    this.position++;
    return byte;
  }
}
