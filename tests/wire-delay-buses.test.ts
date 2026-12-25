import { afterEach, describe, expect, it } from 'vitest';
import { EXAMPLES } from '../src/engine/examples';
import { Simulator, setWireDelay } from '../src/engine/simulator';

const resolve = (id: string) => EXAMPLES.find((e) => e.id === id);
const lit = (bits?: Uint8Array) => (bits ? [...bits].reduce((sum, byte) => sum + byte.toString(2).replace(/0/g, '').length, 0) : -1);

afterEach(() => setWireDelay(0));

describe('buses keep working with wire delay on', () => {
  it('draws on an SPI screen', () => {
    for (const delay of [0, 5]) {
      setWireDelay(delay);
      const example = resolve('ex-oled-spi')!;
      const sim = new Simulator(structuredClone(example.circuit), resolve);
      sim.advance(1500);
      const screen = example.circuit.parts.find((p) => p.type === 'oledspi')!;
      expect(lit(sim.screen(screen.id)?.bits)).toBeGreaterThan(100);
    }
  }, 120000);

  it('writes to an SPI memory', () => {
    setWireDelay(5);
    const example = resolve('ex-eeprom')!;
    const sim = new Simulator(structuredClone(example.circuit), resolve);
    sim.advance(1500);
    const memory = example.circuit.parts.find((p) => p.type === 'eeprom')!;
    expect(String.fromCharCode(...sim.eeprom(memory.id)!.slice(0, 9))).toMatch(/^(MICRO LAB|HELLO SPI)$/);
  }, 120000);

  it('delays the digital pins D4 and D5 of an Uno, which are not its I2C lines', () => {
    setWireDelay(10);
    const sim = new Simulator({
      parts: [{ id: 's', type: 'switch', x: 0, y: 0 }, { id: 'u', type: 'arduino', x: 300, y: 0 }],
      wires: [{ id: 'a', from: { part: 's', pin: 0 }, to: { part: 'u', pin: 2 } }],
    }, () => undefined);
    sim.setSource('s', true);
    expect(sim.pin('u', 'i', 2)).toBe(0);
    sim.advance(100);
    expect(sim.pin('u', 'i', 2)).toBe(1);
  });
});
