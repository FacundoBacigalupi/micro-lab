import type { I2cDevice } from './i2c';
import type { SpiDevice } from './spi';

const WIDTH = 128;
/** The chip refreshes about 104 times a second; the scroll commands count their steps in these frames. */
const FRAME_MS = 1000 / 104;
/**
 * Frames between two steps of a scroll, by the 3-bit code the command carries. The tables differ between controllers:
 * - SSD1306 (rev. 1.1, Apr 2008, Table 9-1, page 28, and section 10.2.1): 5, 64, 128, 256, 3, 4, 25, 2.
 * - SSD1309 (rev. 1.1, Jul 2011, Table 9-2, page 28): 5, 64, 128, 256, 2, 3, 4, 1.
 * - SSD1305 (rev. 2.1, Mar 2011, Table 9-1, page 36, and section 10.2.1): 6, 32, 64, 128, 3, 4, 2, and 111b is invalid (taken as 6 here).
 */
const SCROLL_FRAMES: Record<string, number[]> = {
  ssd1306: [5, 64, 128, 256, 3, 4, 25, 2],
  sh1106: [5, 64, 128, 256, 3, 4, 25, 2],
  ssd1309: [5, 64, 128, 256, 2, 3, 4, 1],
  ssd1305: [6, 32, 64, 128, 3, 4, 2, 6],
};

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
  /** SA0 picks the address: 0x3C when low, 0x3D when high (the Adafruit example for the 128x64 uses 0x3D). */
  answers(address: number): boolean {
    return address === 0x3c || address === 0x3d;
  }
  /** Rows of the screen: 64, or 32 and 48 for the smaller modules, which keep less memory. The 48 one is also 64 columns wide. */
  readonly rows: number;
  /** Columns the screen shows. */
  readonly width: number;
  /**
   * The SH1106 only has the page addressing mode, no scrolling commands and 132 columns of memory. The SSD1309 (datasheet rev. 1.1)
   * is an SSD1306 with a command lock (0xFD, section 10.22), a GPIO command (0xDC), scrolls with a column window and a content
   * scroll (0x2C/0x2D, section 10.28), other scroll speeds, and no charge pump command in its table. The SSD1305 (rev. 2.1) has 132
   * columns, a 4-argument horizontal scroll that moves 1 to 4 columns a step, its own scroll speeds, the color banks (0x82, 0x91 to
   * 0x93, 0xAB, 0xAD, 0xD8, which this emulation takes and ignores), dim mode (0xAC), read-modify-write, a contrast that resets to
   * 0x80, and neither a charge pump nor fade and blink commands in its table.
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
  contrast: number;
  private startLine = 0;
  /** The display offset (command 0xD3): the row of the screen where the start line is shown. */
  private offset = 0;
  /** A scroll that was set up with commands 0x26 to 0x2A; it only runs between 0x2F and 0x2E. */
  private scroll: { right: boolean; first: number; last: number; frames: number; vertical: number; step: number; from: number; to: number } | null = null;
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
    // RESET = 7Fh on the SSD1306 and SSD1309, 80h on the SSD1305.
    this.contrast = controller === 'ssd1305' ? 0x80 : 0x7f;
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
    this.contrast = this.controller === 'ssd1305' ? 0x80 : 0x7f;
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
    // SSD1309 datasheet, note (1) of Table 9-1 (page 27): a locked interface "prohibits all commands and memory access except the FDh command".
    if (this.locked) return;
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
    // Commands that carry arguments, from the command tables of the datasheets (SSD1306 rev. 1.1 Table 9-1, SSD1309 rev. 1.1 Tables 9-1 to
    // 9-5, SSD1305 rev. 2.1 Table 9-1). The SH1106 has no addressing modes and no scrolling: those bytes take no arguments there, but it has
    // the DC-DC control (0xAD, one argument). 0x8D (charge pump) is in the SSD1306 table only; the SSD1309 and SSD1305 tables do not have it,
    // yet it keeps its argument there because the usual SSD1306 libraries send it to modules with those chips and they work (this is not
    // in the datasheets).
    const args = new Map<number, number>([[0x20, 1], [0x21, 2], [0x22, 2], [0x81, 1], [0x8d, 1], [0xd3, 1], [0xd5, 1], [0xd9, 1], [0xda, 1], [0xdb, 1], [0xa8, 1], [0x26, 6], [0x27, 6], [0x29, 5], [0x2a, 5], [0xa3, 2]]);
    if (this.controller === 'sh1106') args.set(0xad, 1);
    // Later revisions of the SSD1306 datasheet add 0x23 (fade out and blinking) and 0xD6 (zoom in), each with one argument; rev. 1.1 does not list them.
    if (this.controller === 'ssd1306') {
      args.set(0x23, 1);
      args.set(0xd6, 1);
    }
    if (this.controller === 'ssd1309') {
      // The two scroll setups and the content scroll carry seven bytes, with the first and last column of the window (section 10.23 to 10.28);
      // 0xFD is the command lock (section 10.22) and 0xDC sets the GPIO pin (Table 9-4, page 33).
      for (const [code, count] of [[0xfd, 1], [0xdc, 1], [0x26, 7], [0x27, 7], [0x29, 7], [0x2a, 7], [0x2c, 7], [0x2d, 7]]) args.set(code, count);
    }
    if (this.controller === 'ssd1305') {
      // Table 9-1 (pages 32 to 37): the horizontal scroll has four bytes (columns per step, start page, speed, end page), the others are the
      // brightness of the color banks (0x82), the look-up table (0x91), the bank colors (0x92, 0x93), the dim mode setting (0xAB, three bytes),
      // the master configuration (0xAD) and the area color mode (0xD8).
      for (const [code, count] of [[0x26, 4], [0x27, 4], [0x82, 1], [0x91, 4], [0x92, 4], [0x93, 4], [0xab, 3], [0xad, 1], [0xd8, 1]]) args.set(code, count);
    }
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
    // The SSD1305 also has 0xAC, the display on in dim mode (section 10.1.19).
    else if (byte === 0xae || byte === 0xaf || (this.controller === 'ssd1305' && byte === 0xac)) this.on = byte !== 0xae;
    else if (byte === 0xa6 || byte === 0xa7) this.inverse = byte === 0xa7;
    else if (byte === 0xa4 || byte === 0xa5) this.allOn = byte === 0xa5;
    else if (byte === 0xa0 || byte === 0xa1) this.flipX = byte === 0xa1;
    else if (byte === 0xc0 || byte === 0xc8) this.flipY = byte === 0xc8;
    else if ((this.controller === 'sh1106' || this.controller === 'ssd1305') && byte === 0xe0) this.rmw = this.column;
    else if ((this.controller === 'sh1106' || this.controller === 'ssd1305') && byte === 0xee) {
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
    // Section 10.22: FDh 16h (A[2] = 1) locks the interface, FDh 12h (A[2] = 0) unlocks it.
    else if (opcode === 0xfd) this.locked = (a & 4) !== 0;
    else if (opcode === 0xa3) {
      this.fixedRows = Math.min(a & 63, this.rows);
      this.scrollRows = Math.max(1, Math.min(b & 127, this.rows - this.fixedRows));
    } else if (opcode === 0x2c || opcode === 0x2d) {
      // SSD1309 content scroll: the memory itself moves one column within the window (section 10.28). The datasheet does not say what the
      // column that is left behind holds; the program writes it afterwards in its examples, so it keeps what it had here.
      const [, first, , last, , from, to] = args;
      for (let page = first & 7; page <= (last & 7) && page < this.pageCount; page++) {
        const row = this.memory.subarray(page * this.stride, (page + 1) * this.stride);
        const start = Math.min(from & 0x7f, this.stride - 1);
        const end = Math.min(to & 0x7f, this.stride - 1);
        if (end <= start) continue;
        if (opcode === 0x2d) row.copyWithin(start, start + 1, end + 1);
        else row.copyWithin(start + 1, start, end);
      }
    } else if (opcode === 0x26 || opcode === 0x27 || opcode === 0x29 || opcode === 0x2a) {
      // The first byte is a dummy (SSD1306, SSD1309; on the SSD1309 only its bit 0 is the column offset of 0x29/0x2A) or, on the SSD1305,
      // the number of columns a step moves; then the start page, the interval, the end page. The SSD1306 follows with 0x00 and 0xFF
      // (horizontal) or the rows to move up at each step (vertical); the SSD1309 with the rows (vertical only), then the first and last
      // column of the window (bytes F and G of Table 9-2).
      const vertical = opcode === 0x29 || opcode === 0x2a;
      const step = this.controller === 'ssd1305' ? ((args[0] & 7) <= 4 ? args[0] & 7 : 0) : this.controller === 'ssd1309' && vertical ? args[0] & 1 : 1;
      const window: [number, number] =
        this.controller === 'ssd1309' ? [Math.min(args[5] & 0x7f, WIDTH - 1), Math.min(args[6] & 0x7f, WIDTH - 1)] : [0, this.stride - 1];
      this.scroll = {
        right: opcode === 0x26 || opcode === 0x29,
        first: args[1] & 7,
        last: args[3] & 7,
        frames: SCROLL_FRAMES[this.controller][args[2] & 7],
        vertical: vertical ? args[4] & 63 : 0,
        step,
        from: window[0],
        to: Math.max(window[0], window[1]),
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
        // The memory has 128 columns whatever the module shows (the 64 wide one shows the middle of them), and the scroll wraps over all of them
        // (132 on the SSD1305, whose horizontal scroll "is designed for 132 columns", and the window of the SSD1309).
        if (scroll && scroll.step && page >= scroll.first && page <= scroll.last && from >= scroll.from && from <= scroll.to) {
          const length = scroll.to - scroll.from + 1;
          const moved = (from - scroll.from + (scroll.right ? -steps : steps) * scroll.step) % length;
          from = scroll.from + ((moved + length) % length);
        }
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
