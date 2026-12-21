import { describe, expect, it } from 'vitest';
import { Analyzer } from '../src/engine/analyzer';
import { EXAMPLES } from '../src/engine/examples';
import { pinsOf } from '../src/engine/parts';
import { parseHex } from '../src/engine/programs';
import { Simulator } from '../src/engine/simulator';
import { route } from '../src/ui/router';
import type { ChipDef, Circuit } from '../src/engine/types';

const resolve = (id: string) => EXAMPLES.find((c) => c.id === id);

/** Places one example chip on an empty board with a switch per input. */
function bench(id: string, extra: ChipDef[] = []) {
  const find = (key: string) => extra.find((c) => c.id === key) ?? resolve(key);
  const pins = pinsOf({ id: 'u', type: `chip:${id}`, x: 0, y: 0 }, find);
  const circuit: Circuit = {
    parts: [
      { id: 'u', type: `chip:${id}`, x: 0, y: 0 },
      ...pins.inputs.map((name, i) => ({ id: name, type: 'switch' as const, x: 0, y: i })),
    ],
    wires: pins.inputs.map((name, i) => ({ id: name, from: { part: name, pin: 0 }, to: { part: 'u', pin: i } })),
  };
  const sim = new Simulator(circuit, find);
  return {
    set: (name: string, value: number) => sim.setSource(name, value === 1),
    get: (name: string) => sim.pin('u', 'o', pins.outputs.indexOf(name)),
    write: (prefix: string, value: number) => {
      for (let i = 0; i < 4; i++) sim.setSource(`${prefix}${i}`, ((value >> i) & 1) === 1);
    },
    read: (prefix: string) => [0, 1, 2, 3].reduce((n, i) => n | (sim.pin('u', 'o', pins.outputs.indexOf(`${prefix}${i}`)) << i), 0),
    sim,
  };
}

describe('library', () => {
  it('adds every pair of 4-bit numbers', () => {
    const t = bench('ex-adder-4');
    for (let a = 0; a < 16; a++) {
      for (let b = 0; b < 16; b++) {
        t.write('A', a);
        t.write('B', b);
        expect(t.read('S') + 16 * t.get('Cout')).toBe(a + b);
      }
    }
  });

  it('runs the four ALU operations', () => {
    const t = bench('ex-alu-4');
    const ops = [
      (a: number, b: number) => (a + b) & 15,
      (a: number, b: number) => (a - b) & 15,
      (a: number, b: number) => a & b,
      (a: number, b: number) => a | b,
    ];
    ops.forEach((op, code) => {
      t.set('OP0', code & 1);
      t.set('OP1', code >> 1);
      for (let a = 0; a < 16; a++) {
        for (let b = 0; b < 16; b++) {
          t.write('A', a);
          t.write('B', b);
          expect(t.read('Y'), `op ${code}: ${a}, ${b}`).toBe(op(a, b));
        }
      }
    });
  });

  it('stores bits in the SR latch', () => {
    const t = bench('ex-sr-latch');
    t.set('S', 1);
    t.set('S', 0);
    expect(t.get('Q')).toBe(1);
    t.set('R', 1);
    t.set('R', 0);
    expect(t.get('Q')).toBe(0);
  });

  it('captures D only on the rising edge', () => {
    const t = bench('ex-d-flip-flop');
    t.set('D', 1);
    expect(t.get('Q')).toBe(0);
    t.set('CLK', 1);
    expect(t.get('Q')).toBe(1);
    t.set('D', 0);
    expect(t.get('Q')).toBe(1);
    t.set('CLK', 0);
    expect(t.get('Q')).toBe(1);
    t.set('CLK', 1);
    expect(t.get('Q')).toBe(0);
  });

  it('loads the register', () => {
    const t = bench('ex-register-4');
    for (const value of [5, 10, 15, 0, 9]) {
      t.write('D', value);
      t.set('CLK', 1);
      t.set('CLK', 0);
      t.write('D', ~value & 15);
      expect(t.read('Q')).toBe(value);
    }
  });

  it('counts clock cycles', () => {
    const t = bench('ex-counter-4');
    const start = t.read('Q');
    for (let cycle = 1; cycle <= 20; cycle++) {
      t.sim.tick();
      t.sim.tick();
      expect(t.read('Q')).toBe((start + cycle) % 16);
    }
  });
});

describe('time and analyzer', () => {
  it('flips clocks at exact instants and records them', () => {
    const circuit: Circuit = { parts: [{ id: 'c', type: 'clock', x: 0, y: 0 }], wires: [] };
    const sim = new Simulator(circuit, resolve);
    const analyzer = new Analyzer();
    const record = () => analyzer.sample('c', sim.time, sim.pin('c', 'o', 0));
    sim.setFrequency(2);
    record();
    sim.advance(600, record);
    expect(sim.time).toBe(600);
    expect(analyzer.trace('c')).toEqual([
      { time: 0, value: 0 },
      { time: 250, value: 1 },
      { time: 500, value: 0 },
    ]);
    sim.step(record);
    expect(sim.time).toBe(750);
  });

  it('shows each counter bit at half the frequency of the previous one', () => {
    const sim = new Simulator(resolve('ex-waves')!.circuit, resolve);
    const analyzer = new Analyzer();
    const channels = ['reloj', 'Q0', 'Q1', 'Q2'];
    const record = () => channels.forEach((id) => analyzer.sample(id, sim.time, sim.pin(id, 'i', 0)));
    sim.setFrequency(1);
    record();
    sim.advance(16_000, record);
    const flips = channels.map((id) => analyzer.trace(id).length - 1);
    expect(flips).toEqual([32, 16, 8, 4]);
  });
});

describe('arduino', () => {
  /** Runs an example and returns the changes seen on a pin of its board. */
  function watch(id: string, output: number, ms: number) {
    const sim = new Simulator(resolve(id)!.circuit, resolve);
    const analyzer = new Analyzer();
    const record = () => analyzer.sample('p', sim.time, sim.pin('u', 'o', output));
    record();
    sim.advance(ms, record);
    return { sim, changes: analyzer.trace('p') };
  }

  it('blinks pin 13 every half second', () => {
    const { changes } = watch('ex-blink', 5, 1900);
    expect(changes.map((c) => c.value)).toEqual([0, 1, 0, 1, 0]);
    expect(changes[2].time - changes[1].time).toBeCloseTo(500, 0);
    expect(changes[4].time - changes[3].time).toBeCloseTo(500, 0);
  });

  it('counts on pins 8 to 13', () => {
    const { sim } = watch('ex-binary', 0, 2200);
    const value = [0, 1, 2, 3, 4, 5].reduce((n, i) => n | (sim.pin('u', 'o', i) << i), 0);
    expect(value).toBe(5);
  });

  it('copies the button to the light, and keeps running after an edit', () => {
    const circuit = resolve('ex-echo')!.circuit;
    const first = new Simulator(circuit, resolve);
    first.advance(5);
    first.setSource('D2', true);
    first.advance(5);
    expect(first.pin('D13', 'i', 0)).toBe(1);
    const second = new Simulator(circuit, resolve, first);
    expect(second.pin('D13', 'i', 0)).toBe(1);
    second.setSource('D2', false);
    second.advance(5);
    expect(second.pin('D13', 'i', 0)).toBe(0);
  });

  it('reads Intel HEX files', () => {
    expect(parseHex(':04000000259A1D9A86\n:00000001FF\n')).toEqual([0x9a25, 0x9a1d]);
    expect(() => parseHex(':04000000259A1D9A00')).toThrow();
    expect(() => parseHex('hello')).toThrow();
  });
});

describe('router', () => {
  it('goes around a part with straight segments', () => {
    const box = { x: 100, y: 0, w: 60, h: 100 };
    const [path] = route([box], [{ from: { x: 40, y: 50 }, to: { x: 240, y: 50 }, net: 'a' }]);
    expect(path[0]).toEqual({ x: 40, y: 50 });
    expect(path.at(-1)).toEqual({ x: 240, y: 50 });
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1], path[i]];
      expect(a.x === b.x || a.y === b.y).toBe(true);
      const crosses =
        Math.max(a.x, b.x) >= box.x && Math.min(a.x, b.x) <= box.x + box.w &&
        Math.max(a.y, b.y) >= box.y && Math.min(a.y, b.y) <= box.y + box.h;
      expect(crosses).toBe(false);
    }
  });
});

describe('simulator', () => {
  const loop: Circuit = {
    parts: [{ id: 'n', type: 'not', x: 0, y: 0 }],
    wires: [{ id: 'w', from: { part: 'n', pin: 0 }, to: { part: 'n', pin: 0 } }],
  };

  it('reports oscillation instead of hanging', () => {
    expect(new Simulator(loop, resolve).unstable).toBe(true);
  });

  it('keeps memory state when the circuit is rebuilt', () => {
    const circuit = resolve('ex-sr-latch')!.circuit;
    const first = new Simulator(circuit, resolve);
    first.setSource('S', true);
    first.setSource('S', false);
    const second = new Simulator(circuit, resolve, first);
    expect(second.pin('q', 'o', 0)).toBe(1);
  });
});
