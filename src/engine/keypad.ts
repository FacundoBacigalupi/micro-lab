/** The labels on the keys, row by row: the usual 4×4 membrane keypad. */
export const KEYS = ['1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', 'C', '*', '0', '#', 'D'];

/**
 * A 4×4 matrix keypad: sixteen keys, each one a switch between a row and a column. It has four inputs, the columns C1 to C4,
 * and four outputs, the rows R1 to R4. A board scans it by pulling one column low at a time and reading the rows, which it
 * keeps pulled up: a row goes low only while a key of that row is held down and its column is pulled low. A column that
 * is not being driven (the pin is an input, or high) does nothing, which is why the simulator tells the keypad which
 * columns its board is really pulling down. Keys are numbered by row: key 0 is the first of row 1 and key 15 the last of row 4.
 */
export class Keypad {
  /** The keys held down, as bits: bit `row * 4 + column`. */
  held = 0;
  /** Which columns are pulled low right now. */
  private low = [false, false, false, false];

  /** Holds down the keys of the bits set in `mask` (and lets go of the others). */
  press(mask: number): void {
    this.held = mask & 0xffff;
  }

  /** Reads the columns: a level of 0 is a column that is pulled low (the simulator gives 1 for one that is not driven). */
  step(columns: number[]): void {
    this.low = [0, 1, 2, 3].map((c) => columns[c] === 0);
  }

  /** The level of each row: low when a held key joins it to a column that is low, high otherwise (the board's pull-up). */
  levels(): number[] {
    return [0, 1, 2, 3].map((row) => ([0, 1, 2, 3].some((column) => this.low[column] && (this.held >> (row * 4 + column)) & 1) ? 0 : 1));
  }
}
