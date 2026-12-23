/** The currents in the four coils (IN1 is bit 0) for the eight half steps of a turn of the field, one coil and then two. */
const HALF_STEPS = [0b0001, 0b0011, 0b0010, 0b0110, 0b0100, 0b1100, 0b1000, 0b1001];

/** A pattern has to last this long (ms) before the rotor follows it: the pins of a board change one after the other, and the rotor is far too slow to follow that. */
const HOLD = 0.1;

/**
 * A 28BYJ-48 stepper motor with its ULN2003 driver: four inputs, one for each coil. The rotor follows the field: when the pattern
 * of the coils moves to the next half step it turns one half step (1/4096 of a turn at the shaft, with the gearbox), and to the
 * previous one it turns back. Patterns that are not one of the eight (no coil, or opposite coils) hold the rotor where it is, and
 * so does a jump of four half steps, which could go either way (it counts as forward).
 */
export class StepperMotor {
  /** Half steps taken from the start: forward is positive. */
  position = 0;
  /** The half step (0 to 7) the field was last at, or -1 before there is one. */
  private phase = -1;
  private pattern = 0;
  private since = 0;

  step(inputs: number[], time: number): void {
    const pattern = inputs.reduce((sum, level, i) => sum | (level ? 1 << i : 0), 0);
    if (pattern === this.pattern) return;
    this.settle(time);
    this.pattern = pattern;
    this.since = time;
  }

  /** The rotor follows the pattern that has held for long enough. */
  private settle(time: number): void {
    if (time - this.since < HOLD) return;
    const index = HALF_STEPS.indexOf(this.pattern);
    if (index < 0) return;
    if (this.phase >= 0) {
      let delta = (index - this.phase + 8) % 8;
      if (delta > 4) delta -= 8;
      this.position += delta;
    }
    this.phase = index;
  }

  /** Where the shaft is at a time: degrees from the start (they keep counting past a full turn), and half steps. */
  at(time: number): { angle: number; steps: number } {
    this.settle(time);
    return { angle: (this.position / 4096) * 360, steps: this.position };
  }
}
