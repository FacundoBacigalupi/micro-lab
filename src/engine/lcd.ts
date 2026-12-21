/** A 16x2 character display with an HD44780, wired with four data lines. */
export class Lcd {
  private memory = new Array<number>(128).fill(32);
  private address = 0;
  private fourBit = false;
  private first: number | null = null;
  private on = false;
  private enable = 0;
  /** Custom characters are not supported: their data is skipped. */
  private custom = false;

  /** Levels of RS, E, D4, D5, D6 and D7. A value is read when E falls. */
  step([rs, enable, d4, d5, d6, d7]: number[]): void {
    const falling = this.enable && !enable;
    this.enable = enable;
    if (!falling) return;
    const nibble = d4 | (d5 << 1) | (d6 << 2) | (d7 << 3);
    // It starts in 8-bit mode, where each pulse is a whole command.
    if (!this.fourBit) return this.execute(rs, nibble << 4);
    if (this.first === null) {
      this.first = nibble;
      return;
    }
    const byte = (this.first << 4) | nibble;
    this.first = null;
    this.execute(rs, byte);
  }

  private execute(rs: number, byte: number): void {
    if (rs) {
      if (this.custom) return;
      this.memory[this.address] = byte;
      this.address = (this.address + 1) & 127;
    } else if (byte & 0x80) {
      this.address = byte & 127;
      this.custom = false;
    } else if (byte & 0x40) this.custom = true;
    else if (byte & 0x20) this.fourBit = !(byte & 0x10);
    else if (byte & 0x10) return; // scrolling is not supported
    else if (byte & 0x08) this.on = (byte & 4) !== 0;
    else if (byte & 0x04) return; // text always advances to the right
    else if (byte) {
      if (byte === 1) this.memory.fill(32);
      this.address = 0;
      this.custom = false;
    }
  }

  /** The two visible lines of 16 characters. */
  lines(): string[] {
    return [0, 64].map((start) =>
      this.memory
        .slice(start, start + 16)
        .map((code) => (this.on && code >= 32 && code < 127 ? String.fromCharCode(code) : ' '))
        .join(''),
    );
  }
}
