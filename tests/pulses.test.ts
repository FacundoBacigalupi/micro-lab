import { describe, expect, it } from 'vitest';
import { Simulator } from '../src/engine/simulator';
import type { Circuit, Wire } from '../src/engine/types';
import { Pulses, type Track } from '../src/ui/pulses';

const wire: Wire = { id: 'w', from: { part: 's', pin: 0 }, to: { part: 'l', pin: 0 } };
const track: Track = { id: 'w', d: 'M0 0 L100 0', duration: 300, wires: [wire] };

describe('pulses along wires', () => {
  it('counts the changes of a wire, also when it came back between two looks', () => {
    const circuit: Circuit = { parts: [{ id: 's', type: 'switch', x: 0, y: 0 }, { id: 'l', type: 'led', x: 0, y: 0 }], wires: [wire] };
    const sim = new Simulator(circuit, () => undefined);
    const before = sim.flips('s', 'o', 0);
    sim.setSource('s', true);
    sim.setSource('s', false);
    // The level is the same as before, but it changed twice.
    expect(sim.pin('s', 'o', 0)).toBe(0);
    expect(sim.flips('s', 'o', 0) - before).toBe(2);
  });

  it('starts one pulse per change, a train at most, and drops them when they arrive', () => {
    const pulses = new Pulses();
    let count = 0;
    const look = (time: number) => pulses.observe([track], () => count, () => false, time);
    look(0);
    expect(pulses.markup([track], 0)).toBe('');
    count = 2;
    look(10);
    expect(pulses.markup([track], 20).match(/class="pulse/g)).toHaveLength(2);
    expect(pulses.markup([track], 1000)).toBe('');
    expect(pulses.busy).toBe(false);
    count = 1000;
    look(2000);
    expect(pulses.markup([track], 2010).match(/class="pulse/g)!.length).toBeLessThanOrEqual(6);
  });

  it('forgets a simulation that started again with a smaller count', () => {
    const pulses = new Pulses();
    let count = 50;
    pulses.observe([track], () => count, () => true, 0);
    count = 0;
    pulses.observe([track], () => count, () => true, 5);
    expect(pulses.markup([track], 6)).toBe('');
  });
});
