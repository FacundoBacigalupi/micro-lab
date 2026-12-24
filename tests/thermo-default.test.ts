import { describe, expect, it } from 'vitest';
import { Simulator } from '../src/engine/simulator';

describe('LM75 thermometer with nothing on its T pin', () => {
  it('keeps its default reading instead of dropping to the bottom of the range', () => {
    const sim = new Simulator({ parts: [{ id: 't', type: 'thermo', x: 0, y: 0 }], wires: [] }, () => undefined);
    sim.advance(10);
    expect(sim.temperature('t')).toBeCloseTo(25, 0);
  });
});
