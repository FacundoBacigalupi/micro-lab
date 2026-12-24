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

describe('the oscillating flag', () => {
  it('stays set while a ring of NOT gates is still unsettled, also after an unrelated change', () => {
    const circuit: Circuit = {
      parts: [part('n1', 'not'), part('n2', 'not'), part('n3', 'not'), part('s', 'switch'), part('l', 'led')],
      wires: [wire('n1', 'n2', 0, 0), wire('n2', 'n3', 0, 0), wire('n3', 'n1', 0, 0), wire('s', 'l', 0, 0)],
    };
    const sim = new Simulator(circuit, () => undefined);
    expect(sim.unstable).toBe(true);
    sim.setSource('s', true);
    expect(sim.unstable).toBe(true);
    sim.advance(10);
    expect(sim.unstable).toBe(true);
  });
  it('clears when a ring that was switched on and then off has settled, whatever its length', () => {
    for (const n of [2, 4, 6, 8, 10]) {
      const parts: Part[] = [part('s', 'switch'), part('g', 'nand')];
      const wires = [wire('s', 'g', 0, 0)];
      let last = 'g';
      for (let i = 0; i < n; i++) {
        parts.push(part(`n${i}`, 'not'));
        wires.push(wire(last, `n${i}`, 0, 0));
        last = `n${i}`;
      }
      wires.push({ id: 'back', from: { part: last, pin: 0 }, to: { part: 'g', pin: 1 } });
      const sim = new Simulator({ parts, wires }, () => undefined);
      expect(sim.unstable, `n=${n} at rest`).toBe(false);
      sim.setSource('s', true);
      expect(sim.unstable, `n=${n} on`).toBe(true);
      sim.setSource('s', false);
      sim.advance(20);
      expect(sim.unstable, `n=${n} off`).toBe(false);
    }
  });
  it('is clear for a circuit that settles', () => {
    const circuit: Circuit = { parts: [part('s', 'switch'), part('n', 'not'), part('l', 'led')], wires: [wire('s', 'n', 0, 0), wire('n', 'l', 0, 0)] };
    const sim = new Simulator(circuit, () => undefined);
    sim.setSource('s', true);
    expect(sim.unstable).toBe(false);
  });
});
