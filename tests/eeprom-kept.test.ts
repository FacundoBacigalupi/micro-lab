import { describe, expect, it } from 'vitest';
import { PICO_TEST_BLINK, loadPico } from '../src/engine/pico';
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

describe('Simulator.resetBoard', () => {
  it('puts the EEPROM back to FF and restarts the chip, keeping the program', () => {
    for (const type of ['arduino', 'attiny85'] as const) {
      const sim = new Simulator(circuit(type, 'blink'), () => undefined);
      sim.advance(50);
      const before = (sim as any).boards[0].arduino;
      bytes(sim)[3] = 0x42;
      expect(sim.resetBoard('u')).toBe(true);
      const after = (sim as any).boards[0].arduino;
      expect(after).not.toBe(before);
      expect(bytes(sim)[3]).toBe(0xff);
      expect(after.time).toBe(sim.time);
      // The program runs again from the start.
      sim.advance(50);
      expect((sim as any).boards[0].arduino.time).toBeGreaterThan(sim.time - 1);
    }
  });
  it('returns false for a path with no board, and leaves other boards alone', () => {
    const two: Circuit = { parts: [{ id: 'a', type: 'arduino', x: 0, y: 0, program: 'blink' }, { id: 'b', type: 'arduino', x: 0, y: 0, program: 'blink' }], wires: [] };
    const sim = new Simulator(two, () => undefined);
    const boards = (sim as any).boards as { path: string; arduino: { eeprom: Uint8Array } }[];
    boards[0].arduino.eeprom[1] = 7;
    boards[1].arduino.eeprom[1] = 9;
    expect(sim.resetBoard('nope')).toBe(false);
    expect(sim.resetBoard('b')).toBe(true);
    expect(boards.length).toBe(2);
    expect(boards.map((b) => b.path)).toEqual(['a', 'b']);
    expect([boards[0].arduino.eeprom[1], boards[1].arduino.eeprom[1]]).toEqual([7, 0xff]);
  });
  it('erases the flash EEPROM sector of a Pico', async () => {
    await loadPico();
    const sim = new Simulator({ parts: [{ id: 'u', type: 'pico', x: 0, y: 0, program: 'custom', code: PICO_TEST_BLINK }], wires: [] }, () => undefined);
    bytes(sim)[0] = 0x5a;
    expect(sim.resetBoard('u')).toBe(true);
    expect(bytes(sim)[0]).toBe(0xff);
    sim.advance(5);
  });
});
