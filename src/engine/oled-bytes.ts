/**
 * The bytes of an I²C transaction to an OLED controller (SSD1306, SSD1327 and the like): a control byte says whether the
 * following byte or bytes are commands or picture data (Co and D/C#), and some commands take arguments in the bytes after them.
 */
export class OledBytes {
  /** Where we are in the bytes of a transaction. */
  private state: 'control' | 'command' | 'data' = 'control';
  /** After a control byte with Co = 1 only the next byte is payload. */
  private single = false;
  private pending: number[] = [];
  private needed = 0;
  private opcode = 0;

  /** A new transaction starts: the arguments of a command may still come in the next message. */
  restart(): void {
    this.state = 'control';
  }

  /** Forgets everything, also a command that was waiting for its arguments. */
  clear(): void {
    this.state = 'control';
    this.single = false;
    this.needed = 0;
  }

  /** Takes a byte of the transaction and hands it to `data` or `command`. */
  write(byte: number, data: (byte: number) => void, command: (byte: number) => void): boolean {
    if (this.state === 'control') {
      this.single = (byte & 0x80) !== 0;
      this.state = byte & 0x40 ? 'data' : 'command';
      return true;
    }
    if (this.state === 'data') data(byte);
    else command(byte);
    if (this.single) this.state = 'control';
    return true;
  }

  /** Whether the byte was an argument of the command that is waiting for them; the last one calls `finish` with them. */
  argument(byte: number, finish: (opcode: number, args: number[]) => void): boolean {
    if (!this.needed) return false;
    this.pending.push(byte);
    if (--this.needed === 0) finish(this.opcode, this.pending);
    return true;
  }

  /** The command `opcode` takes `count` more bytes. */
  expect(opcode: number, count: number): void {
    this.opcode = opcode;
    this.pending = [];
    this.needed = count;
  }
}
