import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../src/engine/examples';
import { Simulator } from '../src/engine/simulator';

const find = (id: string) => EXAMPLES.find((e) => e.id === id);

/** The notes that sound, in Hz, each one once: a new one is a pitch that lasts and is not the one before, or the same after a silence. */
function listen(sim: Simulator, ms: number): number[] {
  const heard: number[] = [];
  let last = 0;
  for (let t = 0; t < ms; t += 10) {
    sim.advance(10);
    const hertz = sim.pitches().get('b') ?? 0;
    if (hertz && (!last || Math.abs(hertz / last - 1) > 0.03)) heard.push(hertz);
    last = hertz;
  }
  return heard;
}
const near = (heard: number[], wanted: number[]) => {
  expect(heard.length).toBeGreaterThanOrEqual(wanted.length);
  wanted.forEach((hertz, i) => expect(Math.abs(heard[i] / hertz - 1), `note ${i}: ${heard[i]} for ${hertz}`).toBeLessThan(0.02));
};

describe('musical Fibonacci', () => {
  const SERIES = [1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233];

  it('waits for the switch, stores the series, starts again from 1 after 233, and stops with the switch', () => {
    const sim = new Simulator(find('ex-fibonacci')!.circuit, find);
    sim.advance(1000);
    expect(sim.lines('l')![0].trim()).toBe('Waiting...');
    sim.setSource('ON', true);
    const stored: number[] = [];
    let was = 0;
    const run = (ms: number) => {
      for (let t = 0; t < ms; t += 5) {
        sim.advance(5);
        const writing = sim.pin('ctl', 'o', 5) || sim.pin('ctl', 'o', 6);
        if (writing && !was) stored.push([0, 1, 2, 3, 4, 5, 6, 7].reduce((v, i) => v | (sim.pin('acc', 'o', i) << i), 0));
        was = writing;
      }
    };
    run(9000);
    expect(stored.length).toBeGreaterThan(16);
    expect(stored).toEqual(stored.map((_, i) => SERIES[i % 13]));
    // The board read the same number and wrote it, with the ones before it.
    const [first, second] = sim.lines('l')!;
    expect(first).toMatch(new RegExp(`^RAM [01] = ${stored.at(-1)} *$`));
    expect(second.trim().split(' ').map(Number)).toEqual(stored.slice(-second.trim().split(' ').length));
    // The bar of 233 or of 1, on the right, is as tall as the bits of the number.
    expect(sim.pixels('m').filter((row) => row & 1)).toHaveLength(stored.at(-1)!.toString(2).length);
    sim.setSource('ON', false);
    const before = stored.length;
    run(1500);
    expect(stored.length).toBeLessThanOrEqual(before + 1);
    expect(listen(sim, 500)).toEqual([]);
  }, 60000);

  it('plays a higher note for each number', () => {
    const sim = new Simulator(find('ex-fibonacci')!.circuit, find);
    sim.setSource('ON', true);
    // The two ones come one right after the other and sound as one note.
    near(listen(sim, 5600), [131, 147, 165, 196, 220, 262, 294, 330, 392, 440, 523, 587]);
  }, 60000);
});

describe('piano', () => {
  it('sounds while a key is held, with the pitch and the name of the note', () => {
    const sim = new Simulator(find('ex-piano')!.circuit, find);
    sim.advance(300);
    expect(sim.lines('l')![0]).toBe('Piano: hold keys');
    const keys: [number, number, string][] = [[0, 262, 'Do (C4) 262 Hz'], [1, 277, 'Do# (C4) 277 Hz'], [9, 440, 'La (A4) 440 Hz'], [12, 523, 'Do (C5) 523 Hz'], [15, 622, 'Re# (D5) 622 Hz']];
    for (const [key, hertz, text] of keys) {
      sim.press('k', 1 << key);
      near(listen(sim, 200), [hertz]);
      expect(sim.lines('l')![1].trim()).toBe(text);
      sim.press('k', 0);
      sim.advance(100);
      expect(listen(sim, 100)).toEqual([]);
      expect(sim.lines('l')![1].trim()).toBe('');
    }
  }, 60000);

  it('plays the last key that went down, and goes back to one that is still held', () => {
    const sim = new Simulator(find('ex-piano')!.circuit, find);
    sim.advance(300);
    const steps: [number[], number][] = [[[7], 392], [[7, 0], 262], [[7, 0, 4], 330], [[7, 4], 330], [[7], 392]];
    for (const [keys, hertz] of steps) {
      sim.press('k', keys.reduce((mask, key) => mask | (1 << key), 0));
      sim.advance(60);
      near(listen(sim, 100), [hertz]);
    }
  }, 60000);

  it('plays the song while the switch is on, and gives the keys back when it goes off', () => {
    const sim = new Simulator(find('ex-piano')!.circuit, find);
    sim.setSource('SONG', true);
    const [C, D, E, F, G] = [262, 294, 330, 349, 392];
    near(listen(sim, 12820), [E, E, F, G, G, F, E, D, C, C, D, E, E, D, D, E, E, F, G, G, F, E, D, C, C, D, E, D, C, C]);
    // The third line goes down to the G below.
    near(listen(sim, 6400), [D, D, E, C, D, E, F, E, C, D, E, F, E, D, C, D, G / 2]);
    sim.setSource('SONG', false);
    sim.advance(50);
    expect(listen(sim, 300)).toEqual([]);
    sim.press('k', 1 << 7);
    near(listen(sim, 200), [G]);
  }, 60000);
});

describe('drum kit', () => {
  it('makes a falling tone for the kick, noise for the snare, and lights the row of the drum', () => {
    const sim = new Simulator(find('ex-drums')!.circuit, find);
    sim.advance(200);
    expect(sim.pixels('m')).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    const strike = (drum: number) => {
      sim.press('k', 1 << drum);
      const heard: number[] = [];
      let noise = 0;
      let rows: number[] = [];
      for (let i = 0; i < 24; i++) {
        sim.advance(5);
        heard.push(sim.pitches().get('b')!);
        if (sim.noises().has('b')) noise++;
        if (i === 6) rows = [...sim.pixels('m')];
      }
      sim.press('k', 0);
      sim.advance(1000);
      expect(sim.pitches().get('b')).toBe(0);
      return { heard: heard.filter(Boolean), noise, rows };
    };
    const kick = strike(0);
    expect(kick.noise).toBe(0);
    expect(kick.heard[0]).toBeGreaterThan(130);
    expect(kick.heard.at(-1)).toBeLessThan(80);
    expect(kick.rows).toEqual([255, 0, 0, 0, 0, 0, 0, 0]);
    const snare = strike(1);
    expect(snare.noise).toBeGreaterThan(12);
    expect(snare.rows).toEqual([0, 255, 0, 0, 0, 0, 0, 0]);
    for (const tom of [4, 5, 6]) expect(strike(tom).noise).toBe(0);
    for (const cymbal of [2, 3, 7]) expect(strike(cymbal).noise).toBeGreaterThan(4);
  }, 60000);

  it('fades every drum: loud when it is struck, and quieter all along', () => {
    const sim = new Simulator(find('ex-drums')!.circuit, find);
    sim.advance(200);
    for (let drum = 0; drum < 8; drum++) {
      sim.press('k', 1 << drum);
      const loud: number[] = [];
      for (let i = 0; i < 100; i++) {
        sim.advance(10);
        loud.push(sim.loudness().get('b')!);
      }
      sim.press('k', 0);
      sim.advance(100);
      expect(Math.max(...loud.slice(0, 2)), `drum ${drum}`).toBeGreaterThan(0.75);
      for (let i = 2; i < loud.length; i++) expect(loud[i], `drum ${drum} at ${i * 10} ms`).toBeLessThan(loud[i - 1] + 0.05);
      expect(loud.at(-1)).toBe(0);
    }
  }, 60000);

  it('plays the rhythm while BEAT is on', () => {
    const sim = new Simulator(find('ex-drums')!.circuit, find);
    sim.advance(100);
    sim.setSource('BEAT', true);
    // The first bar and the fourth, which goes down the toms: what is struck, and on which step of 140 ms.
    const bar = () => {
      const hits: string[] = [];
      let was = -1;
      for (let i = 0; i < 448; i++) {
        sim.advance(5);
        const now = sim.pixels('m').indexOf(255);
        if (now >= 0 && now !== was) hits.push(`${Math.floor((i * 5 + 5) / 140)}:${now}`);
        was = now;
      }
      return hits;
    };
    expect(bar()).toEqual(['0:0', '2:2', '4:1', '6:2', '7:0', '8:2', '10:0', '12:1', '14:2', '15:2']);
    bar();
    bar();
    const fill = bar();
    expect(fill.filter((hit) => /:[456]$/.test(hit)).map((hit) => hit.split(':')[1])).toEqual(expect.arrayContaining(['4', '5', '6']));
    sim.setSource('BEAT', false);
    sim.advance(800);
    expect(sim.pixels('m')).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(sim.pitches().get('b')).toBe(0);
  }, 60000);

  it('hears no noise in a tune', () => {
    const sim = new Simulator(find('ex-piano')!.circuit, find);
    sim.setSource('SONG', true);
    for (let i = 0; i < 600; i++) {
      sim.advance(5);
      expect(sim.noises().size).toBe(0);
    }
  }, 60000);
});
