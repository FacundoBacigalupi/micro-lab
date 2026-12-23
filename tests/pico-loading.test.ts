import { describe, expect, it } from 'vitest';
import { PICO, loadPico } from '../src/engine/pico';
import { Simulator } from '../src/engine/simulator';

describe('Pico before its emulator has loaded', () => {
  it('says it is loading, idles the I²C lines high and then runs', async () => {
    // This file never loads the emulator beforehand, so the chip starts as the idle stand-in.
    const sim = new Simulator({ parts: [{ id: 'u', type: 'pico', x: 0, y: 0 }], wires: [] }, () => undefined);
    expect(sim.chipStatus('u')).toBe('loading');
    // GP4 and GP5 (SDA and SCL) rest high, a plain pin low.
    expect(sim.pin('u', 'o', PICO.outputs.indexOf(4))).toBe(1);
    expect(sim.pin('u', 'o', PICO.outputs.indexOf(5))).toBe(1);
    expect(sim.pin('u', 'o', PICO.outputs.indexOf(2))).toBe(0);
    sim.advance(5);
    await loadPico();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sim.chipStatus('u')).toBeUndefined();
  }, 60000);
});
