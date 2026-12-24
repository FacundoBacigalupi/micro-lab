import { describe, expect, it } from 'vitest';
import { Simulator } from '../src/engine/simulator';
import { EXAMPLES } from '../src/engine/examples';
import type { Circuit, Part } from '../src/engine/types';

const part = (id: string, type: Part['type']): Part => ({ id, type, x: 0, y: 0 });
const slices = (circuit: Circuit, ms = 200) => {
  const sim = new Simulator(circuit, () => undefined);
  const board = (sim as any).boards[0].arduino;
  const run = board.run.bind(board);
  let n = 0;
  board.run = (t: number) => {
    n++;
    run(t);
  };
  sim.advance(ms);
  return n;
};

describe('boards run in short slices only when a sensor can be asking', () => {
  it('an unwired DHT11 or HC-SR04 leaves the board in 1 ms slices', () => {
    expect(slices({ parts: [part('u', 'arduino')], wires: [] })).toBeLessThanOrEqual(201);
    expect(slices({ parts: [part('u', 'arduino'), part('d', 'dht11')], wires: [] })).toBeLessThanOrEqual(201);
    expect(slices({ parts: [part('u', 'arduino'), part('r', 'ranger')], wires: [] })).toBeLessThanOrEqual(201);
  });
  it('a wired HC-SR04 and the examples that use the sensors keep the short slices', { timeout: 120_000 }, () => {
    for (const [id, ms] of [['ex-ranger', 200], ['ex-dht11', 4000]] as const) {
      const example = EXAMPLES.find((e) => e.id === id)!;
      const n = slices(example.circuit, ms);
      expect(n, id).toBeGreaterThan(ms + 10);
    }
  });
});
