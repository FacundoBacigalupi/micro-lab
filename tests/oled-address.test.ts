import { describe, expect, it } from 'vitest';
import { Simulator } from '../src/engine/simulator';
import type { Circuit, Part } from '../src/engine/types';

const circuit = (address?: number): Circuit => ({ parts: [{ id: 'u', type: 'arduino', x: 0, y: 0 }, { id: 'o', type: 'oled', x: 0, y: 0, address } as Part], wires: [] });
const screen = (sim: Simulator) => (sim as unknown as { devices: Map<string, { device: { address: number } }> }).devices.get('o')!.device;

describe('an OLED screen at 0x3D in a circuit', () => {
  it('answers at 0x3D only, and a rebuild with the other address replaces the screen', () => {
    let sim = new Simulator(circuit(0x3d), () => undefined);
    expect([0x3c, 0x3d].map((a) => screen(sim).address === a)).toEqual([false, true]);
    sim = new Simulator(circuit(), () => undefined, sim);
    expect([0x3c, 0x3d].map((a) => screen(sim).address === a)).toEqual([true, false]);
  });
});
