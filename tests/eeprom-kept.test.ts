import { describe, expect, it } from 'vitest';
import { Simulator } from '../src/engine/simulator';
import type { Circuit, Part } from '../src/engine/types';

const circuit = (type: Part['type'], program?: string): Circuit => ({ parts: [{ id: 'u', type, x: 0, y: 0, program }], wires: [] });
const bytes = (sim: Simulator) => (sim as unknown as { boards: { arduino: { eeprom: Uint8Array } }[] }).boards[0].arduino.eeprom;

describe('the EEPROM of a board', () => {
  it('survives flashing another program on the same board, and a plain edit', () => {
    let sim = new Simulator(circuit('arduino', 'blink'), () => undefined);
    expect(bytes(sim)[3]).toBe(0xff);
    bytes(sim)[3] = 0x42;
    sim = new Simulator(circuit('arduino', 'blink'), () => undefined, sim);
    expect(bytes(sim)[3]).toBe(0x42);
    const other = Object.keys((sim as any).boards[0].model.programs).find((k) => k !== 'blink')!;
    sim = new Simulator(circuit('arduino', other), () => undefined, sim);
    expect(bytes(sim)[3]).toBe(0x42);
  });
  it('starts empty on another model and on a build without a previous simulator', () => {
    const uno = new Simulator(circuit('arduino'), () => undefined);
    bytes(uno)[3] = 0x42;
    const tiny = new Simulator(circuit('attiny85'), () => undefined, uno);
    expect(bytes(tiny)[3]).toBe(0xff);
    expect(bytes(tiny).length).toBe(512);
    bytes(tiny)[7] = 1;
    const fresh = new Simulator(circuit('attiny85'), () => undefined);
    expect(bytes(fresh)[7]).toBe(0xff);
  });
});
