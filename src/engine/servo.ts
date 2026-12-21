/** A hobby servo: the width of each pulse sets the angle, as with the Servo library. */
export class Servo {
  /** Degrees, 0 to 180. */
  angle = 90;
  private high = 0;
  private since = 0;

  step([signal]: number[], time: number): void {
    if (signal && !this.high) this.since = time;
    if (!signal && this.high) {
      const width = time - this.since;
      // Anything else is not a servo pulse, such as a switch or a slow blink.
      if (width > 0.4 && width < 2.6) this.angle = Math.round(Math.min(180, Math.max(0, ((width - 0.544) / (2.4 - 0.544)) * 180)));
    }
    this.high = signal;
  }
}
