import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
vi.stubGlobal('navigator', { language: 'en' });

/** The examples with a board read and show the same with the slowest wires of the menu as with instant ones. */
const { EXAMPLES } = await import('../src/engine/examples');
const { Simulator, setWireDelay } = await import('../src/engine/simulator');
const { spread } = await import('../src/ui/annotate');
const find = (id: string) => EXAMPLES.find((e) => e.id === id);

beforeAll(() => spread(EXAMPLES));
afterEach(() => setWireDelay(0));

describe.each([5, 100])('examples with a board and %i ms for every 100 px of wire', (wire) => {
  const start = (id: string) => {
    setWireDelay(wire);
    return new Simulator(find(id)!.circuit, find);
  };
  it('the thermometer reads the level of its knob', () => {
    const sim = start('ex-thermo');
    sim.advance(700);
    expect(sim.serial('u')).toContain('Temperature: 25.0 C');
  }, 60000);
  it('the distance sensor answers in time', () => {
    const sim = start('ex-ranger');
    sim.advance(300);
    expect(sim.serial('u')).toMatch(/^Distance: 20\d cm/);
  }, 60000);
  it('the DHT11 is read over its single wire', () => {
    const sim = start('ex-dht11');
    sim.advance(2400);
    expect(sim.serial('u')).toContain('Humidity: 55 %  Temperature: 25 C');
  }, 60000);
  it('the keypad finds the key', () => {
    const sim = start('ex-keypad');
    sim.advance(100);
    sim.press('k', 1 << 6);
    sim.advance(150);
    expect(sim.serial('u')).toContain('Key: 6');
  }, 60000);
  it('the encoder counts a turn', () => {
    const run = (ms: number) => {
      setWireDelay(ms);
      const sim = new Simulator(find('ex-encoder')!.circuit, find);
      sim.advance(500);
      const id = find('ex-encoder')!.circuit.parts.find((p) => p.type === 'encoder')!.id;
      const before = sim.serial('u').length;
      sim.turn(id, 1);
      sim.advance(1500);
      return sim.serial('u').slice(before);
    };
    const instant = run(0);
    expect(instant.length).toBeGreaterThan(0);
    expect(run(wire)).toBe(instant);
  }, 60000);
});
