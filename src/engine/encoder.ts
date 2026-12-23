/** How long the output stays at each of the four levels of a turn (ms): fast enough for a hand, slow enough for a sketch that polls. */
const PHASE = 1;
/** One detent turns the pair (A, B) through these levels when the knob goes clockwise: A falls first, and both come back high. */
const CLOCKWISE: [number, number][] = [
  [0, 1],
  [0, 0],
  [1, 0],
  [1, 1],
];

/** Positions of the shaft in a turn, as the KY-040 module has: every detent is one cycle of the outputs. */
export const DETENTS = 20;

/**
 * A rotary encoder with a push switch, like the KY-040 module. A and B are the two outputs of the quadrature: at rest both
 * are high, and each detent turns them through the four levels of a cycle, 1 ms each. Clockwise A falls first; counter
 * clockwise it is B. SW is low while the shaft is pushed. The module has pull-ups, so the outputs idle high with nothing
 * wired. `turn` queues the cycle, so a turn that is still going out is followed by the next one, not mixed with it.
 */
export class Encoder {
  /** Detents turned from where it started: positive clockwise. */
  position = 0;
  /** The shaft is pushed in. */
  pushed = false;
  private a = 1;
  private b = 1;
  private queue: { time: number; a: number; b: number }[] = [];

  /** Turns one detent: `1` clockwise, `-1` counter clockwise, starting at `time` or when the turns before it have finished. */
  turn(direction: number, time: number): void {
    const forward = direction >= 0;
    this.position += forward ? 1 : -1;
    let at = Math.max(time, this.queue.length ? this.queue[this.queue.length - 1].time + PHASE : time);
    for (const [a, b] of CLOCKWISE) {
      this.queue.push({ time: at, a: forward ? a : b, b: forward ? b : a });
      at += PHASE;
    }
    // The last level of the cycle is the rest one: it lasts until the next turn, so it is not followed by anything.
  }

  /** Bit 0 of `mask` is the push switch. */
  press(mask: number): void {
    this.pushed = (mask & 1) === 1;
  }

  /** Nothing to read: the encoder has outputs only. */
  step(): void {}

  /** The levels of A, B and SW at `time`. */
  levels(time: number): number[] {
    while (this.queue.length && this.queue[0].time <= time + 1e-9) {
      const { a, b } = this.queue.shift()!;
      this.a = a;
      this.b = b;
    }
    return [this.a, this.b, this.pushed ? 0 : 1];
  }

  /** When the levels change next. */
  nextChange(time: number): number {
    return this.queue.length ? Math.max(this.queue[0].time, time) : Infinity;
  }
}
