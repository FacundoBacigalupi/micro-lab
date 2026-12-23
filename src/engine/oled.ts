import type { I2cDevice } from './i2c';
import type { SpiDevice } from './spi';

const WIDTH = 128;
/** The chip refreshes about 104 times a second; the scroll commands count their steps in these frames. */
const FRAME_MS = 1000 / 104;
/** Frames between two steps of a scroll, by the code the command carries. */
const SCROLL_FRAMES = [5, 64, 128, 256, 3, 4, 25, 2];

/** An SH1106 keeps 132 columns of memory and shows the 128 from the third one, so a program that writes from column 0 is shifted. */
const SH1106_WIDTH = 132;
const SH1106_SKIP = 2;
/** The SSD1305 keeps 132 columns of memory too, and the usual modules show the 128 from the fifth one. */
const SSD1305_SKIP = 4;
/** The 64 by 48 module shows the middle 64 columns of the memory. */
const SMALL_SKIP = 32;

/** The controllers that are emulated: the SSD1306 and the ones that differ from it in the commands or the memory. */
export type OledController = 'ssd1306' | 'sh1106' | 'ssd1309' | 'ssd1305';

/** The heights of the screens that exist: 32 and 48 (which is 64 wide) next to the usual 64. */
export const oledRows = (rows?: number): 32 | 48 | 64 => (rows === 32 || rows === 48 ? rows : 64);

/**
 * An SSD1306 OLED screen of 128 by 64 pixels on I²C, address 0x3C (or its SH1106 cousin, see `controller`): the commands that the usual libraries
 * send (addressing modes, display on and off, inverse, contrast, the flips) and the pixels written to its memory.
 * Pins SDA and SCL are not read as signals: the bus of the chip delivers the bytes to `write`.
 */
export class Oled implements I2cDevice {
  readonly address = 0x3c;
  /** Rows of the screen: 64, or 32 and 48 for the smaller modules, which keep less memory. The 48 one is also 64 columns wide. */
  readonly rows: number;
  /** Columns the screen shows. */
  readonly width: number;
  /**
   * The SH1106 only has the page addressing mode, no scrolling commands and 132 columns of memory. The SSD1309 is an SSD1306 with a
   * command lock (0xFD) and no charge pump. The SSD1305 has 132 columns and some commands more (brightness of the color banks,
   * the look-up table, fade and blink, dimming and the area color), which this emulation takes and ignores.
   */
  readonly controller: OledController;
  /** Columns of memory in a page. */
  private readonly stride: number;
  private readonly pageCount: number;
  /** One byte per column of a page, as the chip keeps them: bit 0 is the top row of the page. */
  private memory: Uint8Array;
  private on = false;
  private inverse = false;
  private allOn = false;
  private flipX = false;
  private flipY = false;
  private mode = 2;
  /** The brightness set with command 0x81 (0 to 255), and the memory row shown at the top (command 0x40 to 0x7F). */
  contrast = 0x7f;
  private startLine = 0;
  /** The display offset (command 0xD3): the row of the screen where the start line is shown. */
  private offset = 0;
  /** A scroll that was set up with commands 0x26 to 0x2A; it only runs between 0x2F and 0x2E. */
  private scroll: { right: boolean; first: number; last: number; frames: number; vertical: number } | null = null;
  private scrolling = false;
  private scrollSince = 0;
  /** Rows kept still at the top, and rows that scroll vertically (command 0xA3). */
  private fixedRows = 0;
  private scrollRows: number;
  /** Simulated time in ms, so that a scroll can run by itself; without it the scroll does not move. */
  timeOf?: () => number;
  private column = 0;
  /** The column before a read-modify-write sequence (0xE0), which the end command (0xEE) goes back to; the SH1106 has them. */
  private rmw: number | null = null;
  /** The SSD1309 ignores every command but 0xFD while it is locked. */
  private locked = false;
  private page = 0;
  private columns: [number, number] = [0, WIDTH - 1];
  private pages: [number, number];
  /** Where we are in the bytes of a transaction. */
  private state: 'control' | 'command' | 'data' = 'control';
  /** After a control byte with Co = 1 only the next byte is payload. */
  private single = false;
  private pending: number[] = [];
  private needed = 0;
  private opcode = 0;
  constructor(rows = 64, controller: OledController = 'ssd1306') {
    this.rows = oledRows(rows);
    this.width = this.rows === 48 ? 64 : WIDTH;
    this.controller = controller;
    this.stride = controller === 'sh1106' || controller === 'ssd1305' ? SH1106_WIDTH : WIDTH;
    this.pageCount = this.rows / 8;
    this.columns = [0, this.stride - 1];
    this.memory = new Uint8Array(this.stride * this.pageCount);
    this.scrollRows = this.rows;
    this.pages = [0, this.pageCount - 1];
  }

  /** Counts what the program has drawn, so that the page knows when to draw it again. */
  private edits = 0;
  /** It also changes with every step of a scroll, which happens without anyone writing. */
  get version(): number {
    return this.edits + this.steps();
  }

  /** How many steps the running scroll has taken. */
  private steps(): number {
    if (!this.scrolling || !this.scroll || !this.timeOf) return 0;
    return Math.max(0, Math.floor((this.timeOf() - this.scrollSince) / (this.scroll.frames * FRAME_MS)));
  }

  /** Puts the registers back as they are after a reset (the screen is off), keeping what is in the memory. */
  reset(): void {
    this.on = false;
    this.inverse = false;
    this.allOn = false;
    this.flipX = false;
    this.flipY = false;
    this.mode = 2;
    this.contrast = 0x7f;
    this.startLine = 0;
    this.offset = 0;
    this.scroll = null;
    this.scrolling = false;
    this.fixedRows = 0;
    this.scrollRows = this.rows;
    this.column = 0;
    this.page = 0;
    this.columns = [0, this.stride - 1];
    this.pages = [0, this.pageCount - 1];
    this.state = 'control';
    this.single = false;
    this.needed = 0;
    this.rmw = null;
    this.locked = false;
    this.edits++;
  }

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
    // The arguments of a command may come in the next message: the usual libraries send each byte of a command on its own.
    this.state = 'control';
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
    // A page the screen does not have is ignored, as the smaller modules do.
    if (this.page < this.pageCount && this.column < this.stride) this.memory[this.page * this.stride + this.column] = byte;
    this.edits++;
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
      this.column = this.column >= this.stride - 1 ? 0 : this.column + 1;
    }
  }

  private command(byte: number): void {
    if (this.needed) {
      this.pending.push(byte);
      if (--this.needed === 0) this.finish(this.opcode, this.pending);
      return;
    }
    if (this.locked && byte !== 0xfd) return;
    // Commands that carry arguments. The SH1106 has no addressing modes and no scrolling: those bytes take no arguments there,
    // but it has the DC-DC control (0xAD, one argument). The SSD1309 has the command lock and the SSD1305 the extra ones listed above.
    const args = new Map<number, number>([[0x20, 1], [0x21, 2], [0x22, 2], [0x81, 1], [0x8d, 1], [0xd3, 1], [0xd5, 1], [0xd9, 1], [0xda, 1], [0xdb, 1], [0xa8, 1], [0x26, 6], [0x27, 6], [0x29, 5], [0x2a, 5], [0xa3, 2]]);
    if (this.controller === 'sh1106') args.set(0xad, 1);
    if (this.controller === 'ssd1309') args.set(0xfd, 1);
    if (this.controller === 'ssd1305') for (const [code, count] of [[0x82, 1], [0x91, 4], [0x23, 1], [0xab, 5], [0xd8, 1]]) args.set(code, count);
    const count = this.controller === 'sh1106' && [0x20, 0x21, 0x22, 0x26, 0x27, 0x29, 0x2a, 0xa3].includes(byte) ? undefined : args.get(byte);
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
    else if (this.controller === 'sh1106' && byte === 0xe0) this.rmw = this.column;
    else if (this.controller === 'sh1106' && byte === 0xee) {
      // The end of a read-modify-write puts the column back where the sequence began.
      if (this.rmw !== null) this.column = this.rmw;
      this.rmw = null;
    } else if (byte === 0x2e) this.scrolling = false;
    else if (byte === 0x2f) {
      this.scrolling = this.scroll !== null;
      this.scrollSince = this.timeOf?.() ?? 0;
    }
    this.edits++;
  }

  private finish(opcode: number, args: number[]): void {
    const [a, b] = args;
    if (opcode === 0x20) this.mode = a & 3;
    else if (opcode === 0xd3) this.offset = a & 63;
    else if (opcode === 0xfd) this.locked = a === 0x16;
    else if (opcode === 0xa3) {
      this.fixedRows = Math.min(a & 63, this.rows);
      this.scrollRows = Math.max(1, Math.min(b & 127, this.rows - this.fixedRows));
    } else if (opcode === 0x26 || opcode === 0x27 || opcode === 0x29 || opcode === 0x2a) {
      // Dummy byte, start page, interval, end page; then 0x00 and 0xFF (horizontal) or the rows to move up at each step.
      const vertical = opcode === 0x29 || opcode === 0x2a;
      this.scroll = {
        right: opcode === 0x26 || opcode === 0x29,
        first: args[1] & 7,
        last: args[3] & 7,
        frames: SCROLL_FRAMES[args[2] & 7],
        vertical: vertical ? args[4] & 63 : 0,
      };
      // Setting a scroll up stops the one that was running.
      this.scrolling = false;
    } else if (opcode === 0x81) this.contrast = a & 0xff;
    else if (opcode === 0x21) {
      this.columns = [a & 0xff, b & 0xff].map((v) => Math.min(v, this.stride - 1)) as [number, number];
      this.column = this.columns[0];
    } else if (opcode === 0x22) {
      this.pages = [a & 7, b & 7];
      this.page = this.pages[0];
    }
    this.edits++;
  }

  /** What the screen shows: 64 rows of 16 bytes, the leftmost pixel in the highest bit of the first byte. */
  bitmap(): Uint8Array {
    const rows = new Uint8Array(this.rows * (WIDTH / 8));
    if (!this.on) return rows;
    const steps = this.steps();
    const scroll = this.scrolling ? this.scroll : null;
    const skip = this.controller === 'sh1106' ? SH1106_SKIP : this.controller === 'ssd1305' ? SSD1305_SKIP : this.width < WIDTH ? SMALL_SKIP : 0;
    for (let column = 0; column < this.width; column++) {
      for (let row = 0; row < this.rows; row++) {
        // A vertical scroll moves the rows of its area up, and those that leave at the top come back at the bottom.
        let shown = row;
        if (scroll?.vertical && row >= this.fixedRows && row < this.fixedRows + this.scrollRows) {
          shown = this.fixedRows + ((row - this.fixedRows + scroll.vertical * steps) % this.scrollRows);
        }
        // The display offset puts the start line lower on the screen; the start line moves the picture up. Both wrap around.
        const source = (((shown - this.offset + this.startLine) % this.rows) + this.rows) % this.rows;
        // A horizontal scroll moves the pages it covers sideways, and what leaves one side comes back on the other.
        let from = column + skip;
        const page = source >> 3;
        // The memory has 128 columns whatever the module shows (the 64 wide one shows the middle of them), and the scroll wraps over all of them.
        if (scroll && page >= scroll.first && page <= scroll.last) from = (((from + (scroll.right ? -steps : steps)) % WIDTH) + WIDTH) % WIDTH;
        const lit = this.allOn || ((this.memory[page * this.stride + from] >> (source & 7)) & 1) === 1;
        if (lit === this.inverse && !this.allOn) continue;
        // The usual modules are wired so that the image is upright with both flips on, which is what libraries send.
        const x = this.flipX ? column : this.width - 1 - column;
        const y = this.flipY ? row : this.rows - 1 - row;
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
  readonly screen: Oled;
  /** The controllers read the data on the rising edge of the clock, which idles low (modes 0 and 3 both work). */
  readonly modes = [0, 3];
  private cs = 1;
  private dc = 0;
  /** The reset pin (active low); with nothing wired to it the screen is never held in reset. */
  private res = 1;

  constructor(rows = 64, controller: OledController = 'ssd1306') {
    this.screen = new Oled(rows, controller);
  }

  step([cs, , , dc, res = 1]: number[]): void {
    // A low level on RES resets the controller; it listens again when the pin goes back up.
    if (!res && this.res) this.screen.reset();
    this.res = res;
    this.cs = cs;
    this.dc = dc;
  }

  selected(): boolean {
    return this.cs === 0 && this.res === 1;
  }

  transfer(byte: number): number {
    if (this.dc) this.screen.sendData(byte);
    else this.screen.sendCommand(byte);
    return 0xff;
  }
}
