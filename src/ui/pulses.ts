import type { Wire } from '../engine/types';

/** A pulse runs along a wire for this long (simulated ms) after its level changes, or for what the delay of the wire says. */
export const PULSE_MS = 300;
/** At most this many pulses ride one wire at once: a wire that flips thousands of times a second shows a train, not a blur. */
const TRAIN = 6;

interface Pulse {
  start: number;
  high: boolean;
}

/** What the animation needs to know about a wire (or a bus drawn as one line): where it goes and how long a signal takes. */
export interface Track {
  /** The key of the wire, or of the bus. */
  id: string;
  /** The path of the line, as the `d` of an SVG path. */
  d: string;
  /** How long a pulse takes to cross it, in simulated ms. */
  duration: number;
  /** The wires whose changes are shown on this line (the one wire, or every wire of the bus). */
  wires: Wire[];
  /** Drawn thicker, along the line of a bus. */
  bus?: boolean;
}

/**
 * The pulses that run along wires when their level changes. They are made from the count of changes of each wire (not from
 * comparing levels between two redraws, which loses a change that came back), and drawn in a layer of their own that is
 * refreshed every frame, so they stay smooth while the board is drawn only when something flips.
 */
export class Pulses {
  /** The count of changes each line had when it was last looked at. */
  private seen = new Map<string, number>();
  private running = new Map<string, Pulse[]>();

  /** Forgets everything: another circuit, or the pulses were turned off. */
  clear(): void {
    this.seen.clear();
    this.running.clear();
  }

  get busy(): boolean {
    return this.running.size > 0;
  }

  /**
   * Looks at the lines and starts a pulse for every change since the last look.
   * `count` is the number of changes of a wire, `level` its level now and `time` the simulated time.
   */
  observe(tracks: Track[], count: (w: Wire) => number, level: (w: Wire) => boolean, time: number): void {
    const alive = new Set<string>();
    for (const track of tracks) {
      alive.add(track.id);
      const now = track.wires.reduce((sum, w) => sum + count(w), 0);
      const before = this.seen.get(track.id);
      this.seen.set(track.id, now);
      // The first look, or a simulation made again (its counts start from zero): nothing to show.
      if (before === undefined || now < before) continue;
      const fresh = now - before;
      if (!fresh) continue;
      const shown = Math.min(fresh, TRAIN);
      const pulses = this.running.get(track.id) ?? [];
      const final = level(track.wires[0]);
      // The newest change is the level now; the ones before it alternate. They are spread over the crossing time.
      for (let i = 0; i < shown; i++) {
        pulses.push({ start: time - ((shown - 1 - i) * track.duration) / (shown + 1), high: (shown - 1 - i) % 2 === 0 ? final : !final });
      }
      this.running.set(track.id, pulses.slice(-TRAIN * 2));
    }
    // A wire that is gone takes its pulses with it.
    for (const id of [...this.seen.keys()]) if (!alive.has(id)) {
      this.seen.delete(id);
      this.running.delete(id);
    }
  }

  /** The SVG of the pulses on their way at `time`; the ones that arrived are dropped. */
  markup(tracks: Track[], time: number): string {
    let out = '';
    for (const track of tracks) {
      const pulses = this.running.get(track.id);
      if (!pulses) continue;
      const left = pulses.filter((p) => time - p.start < track.duration);
      if (!left.length) this.running.delete(track.id);
      else this.running.set(track.id, left);
      for (const p of left) {
        const progress = (time - p.start) / track.duration;
        if (progress < 0) continue;
        out += `<path class="pulse ${p.high ? 'high' : ''} ${track.bus ? 'bus' : ''}" d="${track.d}" pathLength="100" style="stroke-dasharray:8 200;stroke-dashoffset:${(8 - progress * 108).toFixed(1)}"/>`;
      }
    }
    return out;
  }
}

/** How long a pulse takes along a wire between two parts: what its delay says, or a fixed time when wires have none. */
export function crossing(a: { x: number; y: number } | undefined, b: { x: number; y: number } | undefined, delayPer100px: number): number {
  return delayPer100px > 0 && a && b ? Math.max(20, (delayPer100px * Math.hypot(a.x - b.x, a.y - b.y)) / 100) : PULSE_MS;
}
