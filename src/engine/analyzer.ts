/** A level change on one channel, at a time in simulated milliseconds. */
export interface Change {
  time: number;
  value: number;
}

/** Fraction of the last `window` milliseconds that a trace was high, as the eye sees PWM. */
export function duty(trace: readonly Change[], now: number, window: number): number {
  const start = now - window;
  let high = 0;
  for (let i = 0; i < trace.length; i++) {
    const from = Math.max(start, trace[i].time);
    const to = Math.min(now, trace[i + 1]?.time ?? now);
    if (trace[i].value && to > from) high += to - from;
  }
  return high / Math.min(window, Math.max(now - (trace[0]?.time ?? now), 1e-9));
}

/** Records the history of the probed signals, like a logic analyzer. */
export class Analyzer {
  private traces = new Map<string, Change[]>();

  constructor(private readonly keep = 60_000) {}

  /** Stores a channel's level if it differs from the last one stored. */
  sample(channel: string, time: number, value: number): void {
    const trace = this.traces.get(channel) ?? [];
    if (!trace.length) this.traces.set(channel, trace);
    if (trace.at(-1)?.value === value) return;
    trace.push({ time, value });
    // Drop what is too old, keeping the level at the start of the window.
    while (trace.length > 1 && trace[1].time < time - this.keep) trace.shift();
  }

  trace(channel: string): readonly Change[] {
    return this.traces.get(channel) ?? [];
  }

  clear(): void {
    this.traces.clear();
  }
}
