import type { I2cDevice } from './i2c';

/**
 * A temperature sensor in the style of the LM75, on I²C at address 0x48. Its pin T takes a voltage (a knob), where
 * 0 to 1023 means 0 to 50 °C in steps of half a degree. Register 0 holds the temperature: the first byte read is
 * the whole degrees and the second has the half degree in its top bit. The other three registers are memory the program
 * can write and read back: 1 is the configuration (one byte) and 2 and 3 are the limits Thyst (75 °C at first) and
 * Tos (80 °C), two bytes each in the same format as the temperature. The chip does not use them for anything here:
 * the pin that would warn when the temperature passes Tos is not wired.
 */
export class Thermometer implements I2cDevice {
  readonly address = 0x48;
  /** What is on pin T, from 0 to 1023. */
  level = 512;
  /** The register the pointer names (0 to 3) and which byte of it comes next. */
  private register = 0;
  private position = 0;
  private expectPointer = true;
  /** Configuration, Thyst and Tos, as bytes. */
  readonly memory = [0, 0x4b, 0x00, 0x50, 0x00];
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

  start(): void {
    this.expectPointer = true;
  }

  stop(): void {}

  /** The first byte of a write names the register; the ones after it go into that register (the temperature takes none). */
  write(byte: number): boolean {
    this.version++;
    if (this.expectPointer) {
      this.register = byte & 3;
      this.position = 0;
      this.expectPointer = false;
      return true;
    }
    if (this.register === 0) return true;
    const size = this.register === 1 ? 1 : 2;
    const at = this.register === 1 ? 0 : this.register * 2 - 3;
    if (this.position < size) this.memory[at + this.position] = byte;
    this.position++;
    return true;
  }

  /** A read begins from the first byte of the register the pointer names. */
  startRead(): void {
    this.position = 0;
  }

  read(): number {
    this.version++;
    const size = this.register === 1 ? 1 : 2;
    const index = this.position % size;
    this.position++;
    if (this.register === 0) return index === 0 ? this.half >> 1 : (this.half & 1) << 7;
    return this.memory[this.register === 1 ? 0 : this.register * 2 - 3 + index];
  }
}
