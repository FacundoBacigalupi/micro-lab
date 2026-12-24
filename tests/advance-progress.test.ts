import { describe, expect, it } from 'vitest';
import { Simulator } from '../src/engine/simulator';
import type { Circuit, Part } from '../src/engine/types';

const part = (id: string, type: Part['type']): Part => ({ id, type, x: 0, y: 0 });
const wire = (from: string, to: string, pin: number, fromPin: number) => ({ id: `${from}-${to}`, from: { part: from, pin: fromPin }, to: { part: to, pin } });

describe('advance always makes progress', () => {
  it('does not stay at one instant when a loop through a board pin never settles and an encoder has a turn due', () => {
    const circuit: Circuit = { parts: [part('u', 'arduino'), part('n', 'not'), part('e', 'encoder')], wires: [wire('u', 'n', 0, 6), wire('n', 'u', 0, 0)] };
    const sim = new Simulator(circuit, () => undefined);
    sim.advance(5);
    sim.turn('e', 1);
    let calls = 0;
    const original = (sim as any).nextSquare.bind(sim);
    (sim as any).nextSquare = () => {
      if (++calls > 100000) throw new Error(`advance stuck at ${sim.time}`);
      return original();
    };
    sim.advance(10);
    expect(sim.time).toBeCloseTo(15);
    expect(sim.knob('e')?.position).toBe(1);
  });
});
