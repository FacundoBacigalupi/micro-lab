/** A passive buzzer: it sounds at the pitch of the pulses that reach it, as `tone()` makes them. */
export class Buzzer {
  private high = 0;
  private lastRise = -Infinity;
  private period = 0;
  /** The middle of the last periods, which is what is heard of a noise. */
  private middle = 0;
  private counted = 0;
  /** How long the last pulse was up, and the part of its period that was. */
  private width = 0;
  private duty = 0.5;
  /** When, lately, a pulse was much longer (1) or much shorter (-1) than the one before. */
  private changes: { time: number; way: number }[] = [];

  step([signal]: number[], time: number): void {
    if (signal && !this.high) {
      if (this.lastRise > -Infinity) {
        const period = time - this.lastRise;
        const way = period > this.period * 1.08 ? 1 : period < this.period * 0.92 ? -1 : 0;
        // After a silence it is another sound.
        // A pulse of quite another size begins another sound; within a noise they are never that far from the middle.
        if (!this.changes.length || period > this.middle * 4 || period < this.middle / 4) this.counted = 0;
        this.counted++;
        this.middle += (period - this.middle) * Math.max(0.05, 1 / this.counted);
        if (period > 30) this.changes = [];
        if (way && period <= 30) this.changes.push({ time, way });
        while (this.changes.length && time - this.changes[0].time > 15) this.changes.shift();
        this.period = period;
        this.duty = this.width / period;
      }
      this.lastRise = time;
    } else if (!signal && this.high) this.width = time - this.lastRise;
    this.high = signal;
  }

  /** Whether the pulses go longer and shorter without order, which is heard as noise (a snare drum) and not as a note or a slide. */
  noisy(now: number): boolean {
    let longer = 0;
    let shorter = 0;
    for (const { time, way } of this.changes) {
      if (now - time > 15) continue;
      if (way > 0) longer++;
      else shorter++;
    }
    return longer >= 2 && shorter >= 2;
  }

  /** How loud it is, from 0 to 1: the most when the pulse is up half of the time, as `tone()` makes it, and less the narrower it is. */
  loudness(now: number): number {
    return this.pitch(now) ? Math.sin(Math.PI * this.duty) : 0;
  }

  /** The frequency it sounds at in Hz, or 0 when no pulses have come lately. */
  pitch(now: number): number {
    if (this.period <= 0) return 0;
    // Silent once three periods go by without a pulse (and never sooner than 30 ms: slow beeps are not tones).
    if (now - this.lastRise > Math.max(30, this.period * 3)) return 0;
    const hertz = 1000 / (this.noisy(now) ? this.middle : this.period);
    // Below this it is a blink, not a sound; above it nobody hears.
    return hertz >= 20 && hertz <= 20000 ? hertz : 0;
  }
}
