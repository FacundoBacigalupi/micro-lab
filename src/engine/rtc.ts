import type { I2cDevice } from './i2c';

const bcd = (value: number) => ((Math.floor(value / 10) % 10) << 4) | value % 10;
const unbcd = (value: number) => (value >> 4) * 10 + (value & 15);

/** The four square-wave rates the control register picks, in Hz. */
const RATES = [1, 4096, 8192, 32768];
/** Above this rate the output pin is not followed edge by edge (the circuit would be woken tens of thousands of times a second). */
const MAX_FOLLOWED = 8192;

/**
 * A real-time clock in the style of the DS1307, on I²C at address 0x68. Registers 0 to 2 hold the seconds, the minutes
 * and the hours in BCD (two decimal digits, four bits each) and keep counting by themselves, in simulated time; 3 to 6
 * (day of the week, date, month, year) change at midnight, with months of their own length and leap years
 * (the year is 00 to 99, so every fourth year). Bit 7 of the seconds (CH) halts the clock, and bit 6 of the hours picks
 * the 12-hour format (bit 5 is then PM). Register 7 is the control: bit 7 (OUT) is the level of the SQW/OUT pin while the
 * square wave is off, bit 4 (SQWE) turns the square wave on and bits 1 and 0 pick its rate (1 Hz, 4096 Hz, 8192 Hz or
 * 32768 Hz). Registers 8 to 63 are plain memory. A write starts at the register it names and goes on to the next
 * ones; a read goes on from where the pointer is.
 */
export class RealTimeClock implements I2cDevice {
  readonly address = 0x68;
  private pointer = 0;
  private expectPointer = true;
  /** The simulated time (ms) now, as the circuit last told it. */
  private told = 0;
  /** Where to ask for the time: the circuit sets it, so that the clock does not depend on being told. */
  timeOf?: () => number;

  private get now(): number {
    return this.timeOf ? this.timeOf() : this.told;
  }
  /** The time of day, in seconds, at the moment `setAt`. */
  private setSeconds = 0;
  private setAt = 0;
  /** Whether the clock is halted (the CH bit): the time stays where it is. */
  private halted = false;
  private registers = new Uint8Array(64);
  /** Counts the reads and writes, so that the page redraws it. */
  version = 0;

  constructor() {
    // Monday 1 January 2024, in BCD.
    this.registers.set([1, 1, 1, 0x24], 3);
  }

  /** Brings the date up to now: every midnight since the clock was last set moves the day, the date, the month and the year. */
  private sync(): void {
    if (this.halted) {
      this.setAt = this.now;
      return;
    }
    const whole = Math.floor((this.now - this.setAt) / 1000);
    if (whole <= 0) return;
    const total = this.setSeconds + whole;
    for (let day = 0; day < Math.floor(total / 86400); day++) this.nextDay();
    this.setSeconds = total % 86400;
    this.setAt += whole * 1000;
  }

  private nextDay(): void {
    const r = this.registers;
    const month = Math.min(12, Math.max(1, unbcd(r[5] & 0x1f)));
    const year = unbcd(r[6]);
    const length = month === 2 ? (year % 4 === 0 ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
    r[3] = bcd(unbcd(r[3] & 7) % 7 + 1);
    let date = unbcd(r[4] & 0x3f) + 1;
    let next = month;
    if (date > length) {
      date = 1;
      next = month === 12 ? 1 : month + 1;
    }
    r[4] = bcd(date);
    r[5] = bcd(next);
    if (month === 12 && next === 1) r[6] = bcd((year + 1) % 100);
  }

  /** The time of day in seconds, 0 to 86399. */
  get seconds(): number {
    this.sync();
    return this.halted ? this.setSeconds : this.setSeconds + Math.floor((this.now - this.setAt) / 1000);
  }

  /** The date as `year-month-day`, with the year as the two digits the chip keeps (24 is 2024). */
  get date(): string {
    this.sync();
    const two = (n: number) => String(n).padStart(2, '0');
    return `20${two(unbcd(this.registers[6]))}-${two(unbcd(this.registers[5] & 0x1f))}-${two(unbcd(this.registers[4] & 0x3f))}`;
  }

  /** The time as the part shows it (always in 24 hours). */
  get text(): string {
    const s = this.seconds;
    const two = (n: number) => String(n).padStart(2, '0');
    return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
  }

  step(_levels?: number[], time = 0): void {
    this.told = time;
  }

  start(): void {
    this.expectPointer = true;
  }

  stop(): void {}

  /** The hours register as the chip shows it, in the format the register 2 says. */
  private hoursByte(hours: number): number {
    if (!(this.registers[2] & 0x40)) return bcd(hours);
    return 0x40 | (hours >= 12 ? 0x20 : 0) | bcd(hours % 12 || 12);
  }

  /** The hours (0 to 23) a byte written to register 2 means. */
  private hoursOf(byte: number): number {
    if (!(byte & 0x40)) return unbcd(byte & 0x3f) % 24;
    return (unbcd(byte & 0x1f) % 12) + (byte & 0x20 ? 12 : 0);
  }

  write(byte: number): boolean {
    this.version++;
    this.sync();
    if (this.expectPointer) {
      this.pointer = byte & 0x3f;
      this.expectPointer = false;
      return true;
    }
    const was = this.seconds;
    this.registers[this.pointer] = byte;
    if (this.pointer === 0) {
      // The seconds, with the halt bit: the minutes and hours stay as they were.
      this.halted = (byte & 0x80) !== 0;
      this.setSeconds = was - (was % 60) + (unbcd(byte & 0x7f) % 60);
      this.setAt = this.now;
    } else if (this.pointer === 1) {
      this.setSeconds = was - (Math.floor(was / 60) % 60) * 60 + (unbcd(byte & 0x7f) % 60) * 60;
      this.setAt = this.now;
    } else if (this.pointer === 2) {
      this.setSeconds = this.hoursOf(byte) * 3600 + (was % 3600);
      this.setAt = this.now;
    }
    this.pointer = (this.pointer + 1) & 0x3f;
    return true;
  }

  startRead(): void {}

  read(): number {
    this.version++;
    const s = this.seconds;
    const value =
      this.pointer === 0
        ? bcd(s % 60) | (this.halted ? 0x80 : 0)
        : this.pointer === 1
          ? bcd(Math.floor(s / 60) % 60)
          : this.pointer === 2
            ? this.hoursByte(Math.floor(s / 3600))
            : this.registers[this.pointer];
    this.pointer = (this.pointer + 1) & 0x3f;
    return value;
  }

  /** The rate of the square wave in Hz, or 0 while it is off or the clock is halted. */
  get squareRate(): number {
    const control = this.registers[7];
    return control & 0x10 && !this.halted ? RATES[control & 3] : 0;
  }

  /** The level of the SQW/OUT pin at `time` (ms): the OUT bit while the square wave is off, otherwise the wave, high first. */
  level(time: number): number {
    const rate = this.squareRate;
    if (!rate) return this.registers[7] & 0x80 ? 1 : 0;
    // The wave is counted from the last second boundary, so that 1 Hz changes with the seconds.
    const phase = (((time - this.setAt) % 1000) + 1000) % 1000;
    return Math.floor((phase / 1000) * rate * 2 + 1e-6) % 2 === 0 ? 1 : 0;
  }

  /** When the pin changes next after `time` (ms), or Infinity if it does not by itself (or is too fast to follow edge by edge). */
  nextChange(time: number): number {
    const rate = this.squareRate;
    if (!rate || rate > MAX_FOLLOWED) return Infinity;
    const half = 500 / rate;
    const phase = (((time - this.setAt) % 1000) + 1000) % 1000;
    return time + (Math.floor(phase / half + 1e-6) + 1) * half - phase;
  }
}
