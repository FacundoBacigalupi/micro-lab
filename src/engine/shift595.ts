/**
 * A 74HC595 shift register: a serial input (SER) that moves into an 8-bit register on each rising edge of SRCLK, and a
 * second register (the outputs Q0 to Q7) that copies the first one on each rising edge of RCLK. OE (active low) puts the
 * outputs to high impedance, which here shows as low, and SRCLR (active low) clears the shift register. Q7S is the bit that
 * falls off the end of the shift register, to chain another one. This is the order the `shiftOut` function of Arduino
 * sends: with `MSBFIRST` the first bit sent ends up in Q7.
 */
export class ShiftRegister {
  /** The shift register, bit 0 is the one next to SER (the one that Q0 shows once latched). */
  private shift = 0;
  /** What the outputs show. */
  private latch = 0;
  private clock = 0;
  private strobe = 0;
  /** OE is high: the outputs are off. */
  private disabled = 0;

  /** The inputs are SER, SRCLK, RCLK, OE and SRCLR; the last one is high when nothing is wired to it (the circuit says so). */
  step([ser, srclk, rclk, oe, srclr]: number[]): void {
    const before = this.shift;
    if (!srclr) {
      this.shift = 0;
    } else if (srclk && !this.clock) {
      this.shift = ((this.shift << 1) | ser) & 0xff;
    }
    // The register that holds the outputs copies the shift register on the rising edge of RCLK. The datasheet says the shift
    // register is always one clock pulse ahead of the storage register: when both edges come together (clocks tied), the
    // storage register takes the value from before this shift.
    if (rclk && !this.strobe) this.latch = srclk && !this.clock ? before : this.shift;
    this.clock = srclk;
    this.strobe = rclk;
    this.disabled = oe;
  }

  /** The levels of Q0 to Q7 and Q7S. */
  levels(): number[] {
    const out: number[] = [];
    for (let i = 0; i < 8; i++) out.push(this.disabled ? 0 : (this.latch >> i) & 1);
    // Bit 7 of the shift register is the one that Q7S shows.
    out.push((this.shift >> 7) & 1);
    return out;
  }
}
