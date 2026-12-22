import type { I2cDevice } from './i2c';
import type { SpiDevice } from './spi';

const WIDTH = 128;
const HEIGHT = 64;
const PAGES = HEIGHT / 8;

/**
 * An SSD1306 OLED screen of 128 by 64 pixels on I²C, address 0x3C: the commands that the usual libraries
 * send (addressing modes, display on and off, inverse, contrast, the flips) and the pixels written to its memory.
 * Pins SDA and SCL are not read as signals: the bus of the chip delivers the bytes to `write`.
 */
export class Oled implements I2cDevice {
  readonly address = 0x3c;
  /** One byte per column of a page, as the chip keeps them: bit 0 is the top row of the page. */
  private memory = new Uint8Array(WIDTH * PAGES);
  private on = false;
  private inverse = false;
  private allOn = false;
  private flipX = false;
  private flipY = false;
  private mode = 2;
  /** The brightness set with command 0x81 (0 to 255), and the memory row shown at the top (command 0x40 to 0x7F). */
  contrast = 0x7f;
  private startLine = 0;
  private column = 0;
  private page = 0;
  private columns: [number, number] = [0, WIDTH - 1];
  private pages: [number, number] = [0, PAGES - 1];
  /** Where we are in the bytes of a transaction. */
  private state: 'control' | 'command' | 'data' = 'control';
  /** After a control byte with Co = 1 only the next byte is payload. */
  private single = false;
  private pending: number[] = [];
  private needed = 0;
  private opcode = 0;
  /** Counts what the program has drawn, so that the page knows when to draw it again. */
  version = 0;

  /** A command byte, as the SPI version of the chip takes it while its DC pin is low. */
  sendCommand(byte: number): void {
    this.command(byte);
  }

  /** A byte of picture data, as the SPI version takes it while its DC pin is high. */
  sendData(byte: number): void {
    this.data(byte);
  }

  /** Does nothing: it is not read from pins. */
  step(): void {}

  start(): void {
    this.state = 'control';
    this.pending = [];
    this.needed = 0;
  }

  stop(): void {
    this.state = 'control';
  }

  write(byte: number): boolean {
    if (this.state === 'control') {
      this.single = (byte & 0x80) !== 0;
      this.state = byte & 0x40 ? 'data' : 'command';
      return true;
    }
    if (this.state === 'data') this.data(byte);
    else this.command(byte);
    if (this.single) this.state = 'control';
    return true;
  }

  private data(byte: number): void {
    this.memory[this.page * WIDTH + this.column] = byte;
    this.version++;
    if (this.mode === 1) {
      // Vertical: down the pages, then to the next column.
      if (this.page >= this.pages[1]) {
        this.page = this.pages[0];
        this.column = this.column >= this.columns[1] ? this.columns[0] : this.column + 1;
      } else this.page++;
    } else if (this.mode === 0) {
      // Horizontal: along the page, then to the next one.
      if (this.column >= this.columns[1]) {
        this.column = this.columns[0];
        this.page = this.page >= this.pages[1] ? this.pages[0] : this.page + 1;
      } else this.column++;
    } else {
      // Page mode: along the page and back to its start.
      this.column = this.column >= WIDTH - 1 ? 0 : this.column + 1;
    }
  }

  private command(byte: number): void {
    if (this.needed) {
      this.pending.push(byte);
      if (--this.needed === 0) this.finish(this.opcode, this.pending);
      return;
    }
    // Commands that carry arguments.
    const args = new Map<number, number>([[0x20, 1], [0x21, 2], [0x22, 2], [0x81, 1], [0x8d, 1], [0xd3, 1], [0xd5, 1], [0xd9, 1], [0xda, 1], [0xdb, 1], [0xa8, 1]]);
    const count = args.get(byte);
    if (count) {
      this.opcode = byte;
      this.pending = [];
      this.needed = count;
      return;
    }
    if (byte >= 0x40 && byte <= 0x7f) this.startLine = byte & 63;
    else if (byte >= 0xb0 && byte <= 0xb7) this.page = byte & 7;
    else if (byte <= 0x0f) this.column = (this.column & 0xf0) | byte;
    else if (byte >= 0x10 && byte <= 0x1f) this.column = (this.column & 0x0f) | ((byte & 0x0f) << 4);
    else if (byte === 0xae || byte === 0xaf) this.on = byte === 0xaf;
    else if (byte === 0xa6 || byte === 0xa7) this.inverse = byte === 0xa7;
    else if (byte === 0xa4 || byte === 0xa5) this.allOn = byte === 0xa5;
    else if (byte === 0xa0 || byte === 0xa1) this.flipX = byte === 0xa1;
    else if (byte === 0xc0 || byte === 0xc8) this.flipY = byte === 0xc8;
    this.version++;
  }

  private finish(opcode: number, [a, b]: number[]): void {
    if (opcode === 0x20) this.mode = a & 3;
    else if (opcode === 0x81) this.contrast = a & 0xff;
    else if (opcode === 0x21) {
      this.columns = [a & 0x7f, b & 0x7f];
      this.column = this.columns[0];
    } else if (opcode === 0x22) {
      this.pages = [a & 7, b & 7];
      this.page = this.pages[0];
    }
    this.version++;
  }

  /** What the screen shows: 64 rows of 16 bytes, the leftmost pixel in the highest bit of the first byte. */
  bitmap(): Uint8Array {
    const rows = new Uint8Array(HEIGHT * (WIDTH / 8));
    if (!this.on) return rows;
    for (let column = 0; column < WIDTH; column++) {
      for (let row = 0; row < HEIGHT; row++) {
        // The start line moves the picture up, and the rows that leave at the top come back at the bottom.
        const source = (row + this.startLine) & 63;
        const lit = this.allOn || ((this.memory[(source >> 3) * WIDTH + column] >> (source & 7)) & 1) === 1;
        if (lit === this.inverse && !this.allOn) continue;
        // The usual modules are wired so that the image is upright with both flips on, which is what libraries send.
        const x = this.flipX ? column : WIDTH - 1 - column;
        const y = this.flipY ? row : HEIGHT - 1 - row;
        rows[y * (WIDTH / 8) + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    return rows;
  }
}

/**
 * The same SSD1306 screen wired by SPI instead of I²C. It has no address: it listens while CS is low, and the DC pin
 * says what each byte is (low a command, high picture data). Pins CS, SCK, SI and DC; only CS and DC are read as signals,
 * the bytes come through the bus of the chip. It only listens, so what it sends back is nothing.
 */
export class OledSpi implements SpiDevice {
  readonly screen = new Oled();
  private cs = 1;
  private dc = 0;

  step([cs, , , dc]: number[]): void {
    this.cs = cs;
    this.dc = dc;
  }

  selected(): boolean {
    return this.cs === 0;
  }

  transfer(byte: number): number {
    if (this.dc) this.screen.sendData(byte);
    else this.screen.sendCommand(byte);
    return 0xff;
  }
}
