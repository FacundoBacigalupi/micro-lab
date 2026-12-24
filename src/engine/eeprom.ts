import type { SpiDevice } from './spi';

const SIZE = 32768;
const PAGE = 64;

/**
 * A 25LC256 SPI EEPROM (32 kB): READ 0x03, WRITE 0x02 (inside a 64-byte page, which wraps), WREN 0x06,
 * WRDI 0x04, RDSR 0x05 and WRSR 0x01. Writes are instant, so the busy bit of the status is never set. BP1:BP0 of the status protect the upper quarter, half or all of the array; WPEN has no effect because the WP pin is not drawn (WP high).
 * Pins CS, SCK and SI: only CS is read as a signal, the bytes arrive through the bus of the chip, and what the
 * chip answers (SO) goes straight back to it, so that pin is not drawn.
 */
export class Eeprom25 implements SpiDevice {
  readonly memory = new Uint8Array(SIZE).fill(0xff);
  private cs = 1;
  private writeEnabled = false;
  private protect = 0;
  private opcode = -1;
  private address = 0;
  private count = 0;
  /** Counts what the program has stored, so that the page knows when to look again. */
  version = 0;

  /** The 25LC256 works in SPI modes 0 and 3 (the clock idles low or high, data sampled on the rising edge). */
  readonly modes = [0, 3];

  /** What it answers to the next byte, which does not depend on that byte: the status, or the memory once an address is in. */
  reply(): number {
    if (this.opcode === 0x05) return (this.writeEnabled ? 2 : 0) | this.protect;
    if (this.opcode === 0x03 && this.count >= 2) return this.memory[this.address % SIZE];
    return 0xff;
  }

  step([cs]: number[]): void {
    if (cs && !this.cs) this.end();
    if (!cs && this.cs) this.begin();
    this.cs = cs;
  }

  selected(): boolean {
    return this.cs === 0;
  }

  private begin(): void {
    this.opcode = -1;
    this.count = 0;
  }

  /** CS rises: WREN and WRDI take effect now, and a finished write clears the latch. */
  private end(): void {
    if (this.opcode === 0x06) this.writeEnabled = true;
    else if (this.opcode === 0x04) this.writeEnabled = false;
    else if ((this.opcode === 0x02 || this.opcode === 0x01) && this.count > (this.opcode === 0x02 ? 2 : 0)) this.writeEnabled = false;
    this.opcode = -1;
  }

  /** Block protection (datasheet 25LC256, Table 2-3): BP1:BP0 = 01 protects 6000h-7FFFh, 10 protects 4000h-7FFFh, 11 the whole array. */
  private blocked(address: number): boolean {
    const bp = (this.protect >> 2) & 3;
    return bp === 3 || (bp === 2 && address >= 0x4000) || (bp === 1 && address >= 0x6000);
  }

  transfer(byte: number): number {
    if (this.opcode < 0) {
      // The instruction, unless a write is needed and not enabled.
      this.opcode = byte;
      this.count = 0;
      this.address = 0;
      return 0xff;
    }
    const n = this.count++;
    switch (this.opcode) {
      case 0x05:
        return (this.writeEnabled ? 2 : 0) | this.protect;
      case 0x01:
        if (n === 0 && this.writeEnabled) this.protect = byte & 0x8c;
        return 0xff;
      case 0x03:
        if (n < 2) {
          this.address = ((this.address << 8) | byte) & 0x7fff;
          return 0xff;
        }
        return this.memory[this.address++ % SIZE];
      case 0x02:
        if (n < 2) this.address = ((this.address << 8) | byte) & 0x7fff;
        else if (this.writeEnabled && !this.blocked(this.address)) {
          this.memory[this.address] = byte;
          this.version++;
          // Inside a page the address wraps around to the start of that page.
          this.address = (this.address & ~(PAGE - 1)) | ((this.address + 1) & (PAGE - 1));
        }
        return 0xff;
      default:
        return 0xff;
    }
  }
}
