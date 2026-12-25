import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ChipDef, Circuit } from '../src/engine/types';

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
vi.stubGlobal('navigator', { language: 'en' });

/** Delays change when a result arrives, never which one: every example made of gates is compared with instant propagation. */
const { EXAMPLES } = await import('../src/engine/examples');
const { Simulator, setWireDelay } = await import('../src/engine/simulator');
const { pinsOf } = await import('../src/engine/parts');
const { annotate, spread } = await import('../src/ui/annotate');

const find = (id: string) => EXAMPLES.find((e) => e.id === id);
const GATES_ONLY = /^(switch|button|clock|led|not|and|or|xor|nand|nor|xnor|note|frame|high|low|hex|seg7|probe)$/;
const onlyGates = (c: Circuit): boolean => c.parts.every((p) => GATES_ONLY.test(p.type) || (p.type.startsWith('chip:') && onlyGates(find(p.type.slice(5))!.circuit)));
const shown = (c: Circuit) => c.parts.filter((p) => /^(led|hex|seg7|probe)$/.test(p.type)).flatMap((p) => pinsOf(p, find).inputs.map((_, i) => [p.id, i] as const));
const isClocked = (e: ChipDef) => e.circuit.parts.some((p) => p.type === 'clock');
// The ring oscillates by design: it has no result to compare.
const examples = EXAMPLES.filter((e) => e.id !== 'ex-ring' && onlyGates(e.circuit));

/** Gate delay, variation, by kind and wire delay (ms for every 100 px): the values of the menus, alone and together. */
const CONFIGS: [number, number, boolean, number][] = [[5, 0, false, 0], [20, 0.1, false, 0], [100, 0.5, true, 0], [300, 0.1, false, 0], [0, 0, false, 1], [0, 0, false, 5], [0, 0, false, 20], [0, 0, false, 100], [5, 0.1, false, 1], [20, 0.25, true, 20], [300, 0.5, true, 100]];

beforeAll(() => spread(EXAMPLES));
afterEach(() => setWireDelay(0));

describe('examples of gates with delays', () => {
  it.each(examples.filter((e) => !isClocked(e)).map((e) => [e.id, e] as const))('%s settles on the same levels as with no delay', (_, { circuit }) => {
    const inputs = circuit.parts.filter((p) => p.type === 'switch' || p.type === 'button');
    const sinks = shown(circuit);
    // One input changes at a time, in a fixed random order, and the circuit has the time of its slowest path to settle.
    const run = ([gate, variation, byKind, wire]: (typeof CONFIGS)[number]) => {
      setWireDelay(wire);
      const sim = new Simulator(circuit, find);
      sim.setGateDelay(gate, variation, byKind);
      const settle = sim.longestPath() * 2 + 1;
      const on = new Map(inputs.map((p) => [p.id, !!p.on]));
      const read = () => sinks.map(([part, pin]) => sim.pin(part, 'i', pin)).join('');
      const seen = [read()];
      for (let i = 0, seed = 7; i < 60; i++) {
        seed = (seed * 1103515245 + 12345) % 2 ** 31;
        const { id } = inputs[Math.floor((seed / 2 ** 31) * inputs.length)];
        on.set(id, !on.get(id));
        sim.setSource(id, on.get(id)!);
        sim.advance(settle);
        seen.push(read());
      }
      return seen;
    };
    const instant = run([0, 0, false, 0]);
    expect(new Set(instant).size).toBeGreaterThan(1);
    for (const config of CONFIGS) expect(run(config), String(config)).toEqual(instant);
  }, 60000);

  it.each(examples.filter(isClocked).map((e) => [e.id, e] as const))('%s counts the same with any delay of the menus, since its clock waits', (_, { circuit }) => {
    const sinks = shown(circuit);
    const clock = circuit.parts.find((p) => p.type === 'clock')!;
    const run = ([gate, variation, byKind, wire]: (typeof CONFIGS)[number]) => {
      setWireDelay(wire);
      const sim = new Simulator(circuit, find);
      sim.setGateDelay(gate, variation, byKind);
      expect(sim.tooFast()).toBeNull();
      const half = 500 / (sim.slowed()?.hertz ?? clock.freq!);
      const seen: string[] = [];
      // What is shown just before each edge.
      sim.advance(half - 0.01);
      for (let i = 0; i < 20; i++) {
        seen.push(sinks.map(([part, pin]) => sim.pin(part, 'i', pin)).join(''));
        sim.advance(half);
      }
      return seen;
    };
    const instant = run([0, 0, false, 0]);
    expect(new Set(instant).size).toBeGreaterThan(4);
    for (const config of CONFIGS) expect(run(config), String(config)).toEqual(instant);
  }, 120000);
});

describe('the clock of an example', () => {
  const clocked = (paced: boolean) => {
    const circuit = structuredClone(find('ex-counter-4')!.circuit);
    if (!paced) delete circuit.parts.find((p) => p.type === 'clock')!.paced;
    return new Simulator(circuit, find);
  };
  it('slows down only while the delays need it', () => {
    const sim = clocked(true);
    expect(sim.slowed()).toBeNull();
    sim.setGateDelay(5, 0);
    expect(sim.slowed()).toBeNull();
    sim.setGateDelay(100, 0);
    expect(500 / sim.slowed()!.hertz).toBeGreaterThan(sim.longestPath());
    sim.setGateDelay(0, 0);
    expect(sim.slowed()).toBeNull();
  });
  it('keeps the frequency chosen by hand, and warns', () => {
    const sim = clocked(false);
    sim.setGateDelay(100, 0);
    expect(sim.slowed()).toBeNull();
    expect(sim.tooFast()).not.toBeNull();
  });
});

describe('a wire with delay', () => {
  it('carries every change, also one shorter than its delay', () => {
    // 300 px at 100 ms for every 100 px: 300 ms, more than the 100 ms that each level of a 5 Hz clock lasts.
    setWireDelay(100);
    const sim = new Simulator({
      parts: [{ id: 'c', type: 'clock', x: 0, y: 0, freq: 5 }, { id: 'l', type: 'led', x: 300, y: 0 }],
      wires: [{ id: 'w', from: { part: 'c', pin: 0 }, to: { part: 'l', pin: 0 } }],
    }, () => undefined);
    const flips: number[] = [];
    let last = 0;
    for (let ms = 1; ms <= 1050; ms++) {
      sim.advance(1);
      if (sim.pin('l', 'i', 0) !== last) flips.push(ms), (last ^= 1);
    }
    expect(flips).toEqual([400, 500, 600, 700, 800, 900, 1000]);
  });
  it('takes the same time inside an example before and after its notes are placed', () => {
    setWireDelay(10);
    const paths = () => examples.map((e) => new Simulator({ parts: [{ id: 'u', type: `chip:${e.id}`, x: 0, y: 0 }], wires: [] }, find).longestPath());
    const before = paths();
    annotate(EXAMPLES);
    expect(paths()).toEqual(before);
  }, 60000);
});
