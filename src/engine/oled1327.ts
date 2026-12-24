import type { I2cDevice } from './i2c';

const SIZE = 128;

/** The commands that take arguments, and how many. */
const ARGUMENTS = new Map<number, number>([
  [0x15, 2], // column address, in bytes of two pixels
  [0x75, 2], // row address
  [0x81, 1], // contrast
  [0xa0, 1], // re-map
  [0xa1, 1], // display start line
  [0xa2, 1], // display offset
  [0xa8, 1], // multiplex ratio
  [0xab, 1], // function select A (the internal regulator)
  [0xb1, 1], // phase length
  [0xb3, 1], // clock divider
  [0xb6, 1], // second pre-charge period
  [0xb8, 15], // gray scale table
  [0xbc, 1], // pre-charge voltage
  [0xbe, 1], // VCOMH
  [0xd5, 1], // function select B
  [0xfd, 1], // command lock
  [0x23, 1], // graphic acceleration
  [0x26, 7], // horizontal scroll (taken and ignored)
  [0x27, 7],
]);

/**
 * An SSD1327 OLED screen of 128 by 128 pixels in 16 levels of gray, on I²C at address 0x3C (0x3D too, as the module sets it). Every
 * pixel is four bits and a byte holds two, so the column addresses (command 0x15) count pairs of pixels, from 0 to 63. The commands the usual libraries send
 * are understood: the addressing windows, the re-map (bit 0 flips the columns, bit 1 swaps the two pixels of a byte, bit 2 writes down the
 * rows before going to the next column, bit 4 flips the rows), the start line and offset, contrast, the normal, all on, all off and
 * inverse modes, sleep, the gray scale table and the command lock. The scroll commands are accepted and not carried out. As with the
 * SSD1306 of `Oled`, the modules are wired so that the picture is upright with the re-map bits that the libraries send (0x51).
 * Pins SDA and SCL are not read as signals: the bus of the chip delivers the bytes to `write`.
 */
export class Oled1327 implements I2cDevice {
  readonly address = 0x3c;
  /** One byte per pixel (0 to 15), row by row, as written in the memory. */
  private memory = new Uint8Array(SIZE * SIZE);
  private on = false;
  /** 0 normal, 1 all on, 2 all off, 3 inverse. */
  private display: 0 | 1 | 2 | 3 = 0;
  private remap = 0;
  private startLine = 0;
  private offset = 0;
  private locked = false;
  /** The brightness set with command 0x81, 0 to 255. */
  contrast = 0x7f;
  /** The gray table the program set (the brightness of levels 1 to 15), or none for the linear one. */
  private table: number[] | null = null;
  private columns: [number, number] = [0, SIZE / 2 - 1];
  private rows: [number, number] = [0, SIZE - 1];
  private column = 0;
  private row = 0;
  private state: 'control' | 'command' | 'data' = 'control';
  private single = false;
  private pending: number[] = [];
  private needed = 0;
  private opcode = 0;
  /** Counts what the program has drawn, so that the page knows when to draw it again. */
  version = 0;

  /** The chip answers at both addresses its SA0 pin allows. */
  answers(address: number): boolean {
    return address === 0x3c || address === 0x3d;
  }

  step(): void {}

  start(): void {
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
    // SSD1327 datasheet 9.1.23: while locked there is no memory access either.
    if (this.locked) return;
    // Which of the two pixels of the byte is the first one: the high half, unless the nibble re-map is on.
    const first = this.remap & 2 ? byte & 0xf : byte >> 4;
    const second = this.remap & 2 ? byte >> 4 : byte & 0xf;
    if (this.row < SIZE && this.column * 2 + 1 < SIZE) {
      this.memory[this.row * SIZE + this.column * 2] = first;
      this.memory[this.row * SIZE + this.column * 2 + 1] = second;
    }
    this.version++;
    if (this.remap & 4) {
      // Down the rows, then to the next column.
      if (this.row >= this.rows[1]) {
        this.row = this.rows[0];
        this.column = this.column >= this.columns[1] ? this.columns[0] : this.column + 1;
      } else this.row++;
    } else if (this.column >= this.columns[1]) {
      this.column = this.columns[0];
      this.row = this.row >= this.rows[1] ? this.rows[0] : this.row + 1;
    } else this.column++;
  }

  private command(byte: number): void {
    if (this.needed) {
      this.pending.push(byte);
      if (--this.needed === 0) this.finish(this.opcode, this.pending);
      return;
    }
    // A locked controller only listens to the command that unlocks it.
    if (this.locked && byte !== 0xfd) return;
    const count = ARGUMENTS.get(byte);
    if (count) {
      this.opcode = byte;
      this.pending = [];
      this.needed = count;
      return;
    }
    if (byte === 0xae || byte === 0xaf) this.on = byte === 0xaf;
    else if (byte >= 0xa4 && byte <= 0xa7) this.display = (byte - 0xa4) as 0 | 1 | 2 | 3;
    else if (byte === 0xb9) this.table = null;
    this.version++;
  }

  private finish(opcode: number, args: number[]): void {
    const [a, b] = args;
    if (opcode === 0x15) {
      this.columns = [Math.min(a & 0x7f, SIZE / 2 - 1), Math.min(b & 0x7f, SIZE / 2 - 1)];
      this.column = this.columns[0];
    } else if (opcode === 0x75) {
      this.rows = [a & 0x7f, b & 0x7f];
      this.row = this.rows[0];
    } else if (opcode === 0x81) this.contrast = a & 0xff;
    else if (opcode === 0xa0) this.remap = a & 0xff;
    else if (opcode === 0xa1) this.startLine = a & 0x7f;
    else if (opcode === 0xa2) this.offset = a & 0x7f;
    else if (opcode === 0xb8) this.table = args.slice();
    else if (opcode === 0xfd) this.locked = (a & 4) !== 0;
    this.version++;
  }

  /** What the screen shows: 128 rows of 128 pixels, each a level from 0 to 15, as the contrast, the flips and the mode make it. */
  gray(): Uint8Array {
    const shown = new Uint8Array(SIZE * SIZE);
    if (!this.on || this.display === 2) return shown;
    const flipX = (this.remap & 1) !== 0;
    const flipY = (this.remap & 0x10) !== 0;
    for (let row = 0; row < SIZE; row++) {
      // The offset puts the start line lower on the screen; the start line moves the picture up. Both wrap around.
      const source = (((row - this.offset + this.startLine) % SIZE) + SIZE) % SIZE;
      const y = flipY ? row : SIZE - 1 - row;
      for (let column = 0; column < SIZE; column++) {
        let level = this.display === 1 ? 15 : this.memory[source * SIZE + column];
        if (this.table && level > 0) level = Math.min(15, Math.round(this.table[level - 1] / 2));
        if (this.display === 3) level = 15 - level;
        shown[y * SIZE + (flipX ? column : SIZE - 1 - column)] = level;
      }
    }
    return shown;
  }
}
