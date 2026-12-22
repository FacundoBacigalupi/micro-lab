import type { I2cDevice } from './i2c';

const bcd = (value: number) => ((Math.floor(value / 10) % 10) << 4) | value % 10;
const unbcd = (value: number) => (value >> 4) * 10 + (value & 15);

/**
 * A real-time clock in the style of the DS1307, on I²C at address 0x68. Registers 0 to 2 hold the seconds, the minutes
 * and the hours in BCD (two decimal digits, four bits each) and keep counting by themselves, in simulated time; 3 to 6
 * (day of the week, date, month, year) change at midnight, with months of their own length and leap years
 * (the year is 00 to 99, so every fourth year). A write starts at the register it names and goes on to the
 * next ones; a read goes on from where the pointer is.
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
  private registers = new Uint8Array(64);
  /** Counts the reads and writes, so that the page redraws it. */
  version = 0;

  constructor() {
    // Monday 1 January 2024, in BCD.
    this.registers.set([1, 1, 1, 0x24], 3);
  }

  /** Brings the date up to now: every midnight since the clock was last set moves the day, the date, the month and the year. */
  private sync(): void {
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
    return this.setSeconds + Math.floor((this.now - this.setAt) / 1000);
  }

  /** The date as `year-month-day`, with the year as the two digits the chip keeps (24 is 2024). */
  get date(): string {
    this.sync();
    const two = (n: number) => String(n).padStart(2, '0');
    return `20${two(unbcd(this.registers[6]))}-${two(unbcd(this.registers[5] & 0x1f))}-${two(unbcd(this.registers[4] & 0x3f))}`;
  }

  /** The time as the part shows it. */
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

  write(byte: number): boolean {
    this.version++;
    this.sync();
    if (this.expectPointer) {
      this.pointer = byte & 0x3f;
      this.expectPointer = false;
      return true;
    }
    this.registers[this.pointer] = byte;
    // Writing the seconds, minutes or hours sets the clock.
    if (this.pointer <= 2) {
      const r = this.registers;
      this.setSeconds = (unbcd(r[2] & 0x3f) % 24) * 3600 + (unbcd(r[1] & 0x7f) % 60) * 60 + (unbcd(r[0] & 0x7f) % 60);
      this.setAt = this.now;
    }
    this.pointer = (this.pointer + 1) & 0x3f;
    return true;
  }

  startRead(): void {}

  read(): number {
    this.version++;
    const s = this.seconds;
    const value = this.pointer === 0 ? bcd(s % 60) : this.pointer === 1 ? bcd(Math.floor(s / 60) % 60) : this.pointer === 2 ? bcd(Math.floor(s / 3600)) : this.registers[this.pointer];
    this.pointer = (this.pointer + 1) & 0x3f;
    return value;
  }
}
