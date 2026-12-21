/**
 * An 8x8 LED matrix driven by a MAX7219: bits are shifted in on the rising edge
 * of CLK and the last 16 are stored on the rising edge of CS.
 */
export class Matrix {
  /** One byte per row, the most significant bit on the left. */
  readonly rows = new Array<number>(8).fill(0);
  private on = true;
  private shift = 0;
  private clk = 0;
  private cs = 1;

  step(din: number, cs: number, clk: number): void {
    if (clk && !this.clk) this.shift = ((this.shift << 1) | din) & 0xffff;
    if (cs && !this.cs) this.store(this.shift >> 8, this.shift & 0xff);
    this.clk = clk;
    this.cs = cs;
  }

  private store(address: number, data: number): void {
    const register = address & 0x0f;
    if (register >= 1 && register <= 8) this.rows[register - 1] = data;
    // Register 12 turns the display off and on. The real chip starts off.
    if (register === 12) this.on = (data & 1) === 1;
  }

  /** The rows as they light up. */
  pixels(): number[] {
    return this.on ? this.rows : this.rows.map(() => 0);
  }
}
