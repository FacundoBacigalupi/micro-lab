/** A passive buzzer: it sounds at the pitch of the pulses that reach it, as `tone()` makes them. */
export class Buzzer {
  private high = 0;
  private lastRise = -Infinity;
  private period = 0;

  step([signal]: number[], time: number): void {
    if (signal && !this.high) {
      if (this.lastRise > -Infinity) this.period = time - this.lastRise;
      this.lastRise = time;
    }
    this.high = signal;
  }

  /** The frequency it sounds at in Hz, or 0 when no pulses have come lately. */
  pitch(now: number): number {
    if (this.period <= 0) return 0;
    // Silent once three periods go by without a pulse (and never sooner than 30 ms: slow beeps are not tones).
    if (now - this.lastRise > Math.max(30, this.period * 3)) return 0;
    const hertz = 1000 / this.period;
    // Below this it is a blink, not a sound; above it nobody hears.
    return hertz >= 20 && hertz <= 20000 ? hertz : 0;
  }
}
