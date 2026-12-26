import { beforeAll, describe, expect, it } from 'vitest';
import { compile } from '../server/compile';
import { assertHex, hasCompiler } from './compiler';
import { UNO } from '../src/engine/arduino';
import { PICO_TEST_BLINK, loadPico, loadPicoSketch, wordsOf } from '../src/engine/pico';
import { Analyzer, duty } from '../src/engine/analyzer';
import { busGroups, busWires, canGroup, trunkOf } from '../src/engine/bus';
import { CHALLENGES, TUTORIAL, check } from '../src/engine/challenges';
import { EXAMPLES, chip } from '../src/engine/examples';
import { NOTES, noteText } from '../src/engine/notes';
import { pinsOf } from '../src/engine/parts';
import { Eeprom25 } from '../src/engine/eeprom';
import { i2cBits, i2cWaveform } from '../src/engine/i2c';
import { waveform } from '../src/engine/spi';
import { Oled, OledSpi } from '../src/engine/oled';
import { I2cBus } from '../src/engine/i2c';
import { RealTimeClock } from '../src/engine/rtc';
import { Thermometer } from '../src/engine/thermo';
import { parseHex } from '../src/engine/programs';
import { Simulator, setWireDelay } from '../src/engine/simulator';
import { route } from '../src/ui/router';
import type { ChipDef, Circuit } from '../src/engine/types';

// The Pico emulator loads on demand, so tests that run one wait for it first.
beforeAll(async () => {
  await loadPico();
  await loadPicoSketch();
});

describe('propagation delay', () => {
  const chain: Circuit = {
    parts: [
      { id: 's', type: 'switch', x: 0, y: 0 },
      { id: 'n1', type: 'not', x: 0, y: 0 },
      { id: 'n2', type: 'not', x: 0, y: 0 },
      { id: 'l', type: 'led', x: 0, y: 0 },
    ],
    wires: [
      { id: 'a', from: { part: 's', pin: 0 }, to: { part: 'n1', pin: 0 } },
      { id: 'b', from: { part: 'n1', pin: 0 }, to: { part: 'n2', pin: 0 } },
      { id: 'c', from: { part: 'n2', pin: 0 }, to: { part: 'l', pin: 0 } },
    ],
  };

  it('is instant by default', () => {
    const sim = new Simulator(structuredClone(chain), () => undefined);
    sim.setSource('s', true);
    expect(sim.pin('l', 'i', 0)).toBe(1);
  });

  it('passes the change through one gate at a time', () => {
    const sim = new Simulator(structuredClone(chain), () => undefined);
    sim.setGateDelay(20);
    sim.setSource('s', true);
    sim.advance(10);
    expect(sim.pin('n1', 'o', 0)).toBe(1);
    expect(sim.pin('l', 'i', 0)).toBe(0);
    sim.advance(15); // 25 ms: the first gate has answered
    expect(sim.pin('n1', 'o', 0)).toBe(0);
    expect(sim.pin('l', 'i', 0)).toBe(0);
    sim.advance(20); // 45 ms: so has the second
    expect(sim.pin('l', 'i', 0)).toBe(1);
  });

  it('swallows a pulse shorter than the delay', () => {
    const sim = new Simulator(structuredClone(chain), () => undefined);
    sim.setGateDelay(20);
    sim.setSource('s', true);
    sim.advance(5);
    sim.setSource('s', false);
    sim.advance(100);
    expect(sim.pin('l', 'i', 0)).toBe(0);
    expect(sim.pin('n1', 'o', 0)).toBe(1);
  });

  it('lets one gate have a delay of its own', () => {
    const circuit = structuredClone(chain);
    circuit.parts.find((p) => p.id === 'n1')!.delay = 50;
    const sim = new Simulator(circuit, () => undefined);
    // No general delay: only the first gate is slow.
    sim.setSource('s', true);
    sim.advance(40);
    expect(sim.pin('n1', 'o', 0)).toBe(1);
    expect(sim.pin('l', 'i', 0)).toBe(0);
    sim.advance(15);
    // The gate without a delay of its own answers at once, once its input has changed.
    expect(sim.pin('n1', 'o', 0)).toBe(0);
    expect(sim.pin('l', 'i', 0)).toBe(1);
  });

  it('makes every gate a little different, always the same way', () => {
    const arrival = () => {
      const sim = new Simulator(structuredClone(chain), () => undefined);
      sim.setGateDelay(20, 0.5);
      sim.setSource('s', true);
      let ms = 0;
      while (sim.pin('l', 'i', 0) === 0 && ms < 200) {
        sim.advance(0.5);
        ms += 0.5;
      }
      return ms;
    };
    const exact = (() => {
      const sim = new Simulator(structuredClone(chain), () => undefined);
      sim.setGateDelay(20);
      sim.setSource('s', true);
      let ms = 0;
      while (sim.pin('l', 'i', 0) === 0 && ms < 200) {
        sim.advance(0.5);
        ms += 0.5;
      }
      return ms;
    })();
    expect(arrival()).toBe(arrival());
    expect(arrival()).not.toBe(exact);
  });

  it('goes back to instant, keeping the state', () => {
    const sim = new Simulator(structuredClone(chain), () => undefined);
    sim.setGateDelay(20);
    sim.setSource('s', true);
    sim.setGateDelay(0);
    expect(sim.pin('l', 'i', 0)).toBe(1);
  });
});

describe('constants and the seven-segment display', () => {
  it('feeds a constant into a segment', () => {
    const circuit: Circuit = {
      parts: [
        { id: 'one', type: 'high', x: 0, y: 0 },
        { id: 'zero', type: 'low', x: 0, y: 40 },
        { id: 'd', type: 'seg7', x: 100, y: 0 },
      ],
      wires: [{ id: 'w', from: { part: 'one', pin: 0 }, to: { part: 'd', pin: 2 } }],
    };
    const sim = new Simulator(circuit, () => undefined);
    expect(pinsOf(circuit.parts[2], () => undefined).inputs).toHaveLength(7);
    expect(sim.pin('one', 'o', 0)).toBe(1);
    expect(sim.pin('zero', 'o', 0)).toBe(0);
    expect(sim.pin('d', 'i', 2)).toBe(1);
    expect(sim.pin('d', 'i', 3)).toBe(0);
  });
});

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

  it('shifts bits along the register', () => {
    const t = bench('ex-shift-4');
    for (const bit of [1, 0, 1, 1]) {
      t.set('IN', bit);
      t.set('CLK', 1);
      t.set('CLK', 0);
    }
    expect([0, 1, 2, 3].map((i) => t.get(`Q${i}`))).toEqual([1, 1, 0, 1]);
  });

  it('remembers a bit in each of the four cells', () => {
    const t = bench('ex-ram-4');
    const bits = [1, 0, 1, 1];
    const write = (address: number, bit: number) => {
      t.set('A0', address & 1);
      t.set('A1', address >> 1);
      t.set('D', bit);
      t.set('WE', 1);
      t.set('WE', 0);
    };
    bits.forEach((bit, address) => write(address, bit));
    t.set('D', 0);
    bits.forEach((bit, address) => {
      t.set('A0', address & 1);
      t.set('A1', address >> 1);
      expect(t.get('Q'), `cell ${address}`).toBe(bit);
    });
    write(1, 1);
    t.set('A0', 0);
    t.set('A1', 0);
    expect(t.get('Q')).toBe(1);
  });

  it('decodes two bits into one line', () => {
    const t = bench('ex-decoder-2');
    for (let n = 0; n < 4; n++) {
      t.write('A', n);
      expect(t.read('Y')).toBe(1 << n);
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

  it('gives every clock its own frequency, and keeps its phase when the circuit is edited', () => {
    const circuit: Circuit = {
      parts: [
        { id: 'slow', type: 'clock', x: 0, y: 0, freq: 2 },
        { id: 'fast', type: 'clock', x: 0, y: 100, freq: 8 },
        { id: 'plain', type: 'clock', x: 0, y: 200 },
      ],
      wires: [],
    };
    const sim = new Simulator(circuit, resolve);
    sim.setFrequency(4); // only for the clock that has none of its own
    const flips: Record<string, number> = { slow: 0, fast: 0, plain: 0 };
    const last: Record<string, number> = { slow: 0, fast: 0, plain: 0 };
    sim.advance(2000, () => {
      for (const id of Object.keys(flips)) {
        const level = sim.pin(id, 'o', 0);
        if (level !== last[id]) flips[id]++;
        last[id] = level;
      }
    });
    // Two flips per period: 2 Hz is 8 flips in two seconds, 8 Hz is 32 and the plain one follows the general 4 Hz: 16.
    expect(flips).toEqual({ slow: 8, fast: 32, plain: 16 });
    // Editing the circuit does not restart the clocks.
    const edited = new Simulator({ ...circuit, parts: [...circuit.parts, { id: 'x', type: 'clock', x: 0, y: 300, freq: 1 }] }, resolve, sim);
    expect(edited.time).toBe(sim.time);
    edited.advance(100);
    // The slow clock's next flip (at 2250 ms) is still ahead, so it holds its level.
    expect(edited.pin('slow', 'o', 0)).toBe(sim.pin('slow', 'o', 0));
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
    expect(flips).toEqual([128, 64, 32, 16]); // the example clock runs at 4 Hz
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

  // Emulation is slower under Vitest than in the browser.
  it('blinks pin 13 every half second', { timeout: 30_000 }, () => {
    const { changes } = watch('ex-blink', 5, 1900);
    expect(changes.map((c) => c.value)).toEqual([0, 1, 0, 1, 0]);
    expect(changes[2].time - changes[1].time).toBeCloseTo(500, 0);
    expect(changes[4].time - changes[3].time).toBeCloseTo(500, 0);
  });

  it('counts on pins 8 to 13', { timeout: 30_000 }, () => {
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

  it('lets the program choose the direction of a pin', () => {
    // sbi DDRD, 5; sbi PORTD, 5; then loop forever.
    const circuit: Circuit = {
      parts: [
        { id: 'u', type: 'arduino', x: 0, y: 0, program: 'custom', code: [0x9a55, 0x9a5d, 0xcfff] },
        { id: 's', type: 'switch', x: 0, y: 0 },
      ],
      // The switch is wired to D3, which the program leaves as an input.
      wires: [{ id: 'w', from: { part: 's', pin: 0 }, to: { part: 'u', pin: 1 } }],
    };
    const sim = new Simulator(circuit, resolve);
    sim.advance(1);
    const pins = pinsOf(circuit.parts[0], resolve);
    const level = (name: string) => sim.pin('u', 'o', pins.outputs.indexOf(name));
    expect(level('D5')).toBe(1);
    expect(level('D3')).toBe(0);
    sim.setSource('s', true);
    expect(level('D3')).toBe(1);
  });

  it('reads Intel HEX files', () => {
    expect(parseHex(':04000000259A1D9A86\n:00000001FF\n')).toEqual([0x9a25, 0x9a1d]);
    expect(() => parseHex(':04000000259A1D9A00')).toThrow();
    expect(() => parseHex('hello')).toThrow();
  });
});

describe.skipIf(!hasCompiler())('compiler', () => {
  it('compiles a sketch that blinks and writes to the serial port', async () => {
    const result = await compile(UNO.defaultSketch);
    if (!('hex' in result)) throw new Error('error' in result ? result.error : 'unexpected image');
    const circuit: Circuit = {
      parts: [{ id: 'u', type: 'arduino', x: 0, y: 0, program: 'custom', code: parseHex(result.hex) }],
      wires: [],
    };
    const sim = new Simulator(circuit, resolve);
    sim.advance(250);
    expect(sim.pin('u', 'o', 5)).toBe(1);
    sim.advance(500);
    expect(sim.pin('u', 'o', 5)).toBe(0);
    expect(sim.serial('u')).toBe('on\r\noff\r\n');
  }, 120_000);

  it('handles inputs, pull-ups and outputs on any pin', async () => {
    const result = await compile(`
      void setup() { pinMode(5, OUTPUT); pinMode(8, INPUT); pinMode(3, INPUT_PULLUP); pinMode(12, OUTPUT); pinMode(13, OUTPUT); }
      void loop() { digitalWrite(5, HIGH); digitalWrite(13, digitalRead(8)); digitalWrite(12, digitalRead(3)); }
    `);
    if (!('hex' in result)) throw new Error('error' in result ? result.error : 'unexpected image');
    const circuit: Circuit = {
      parts: [
        { id: 'u', type: 'arduino', x: 0, y: 0, program: 'custom', code: parseHex(result.hex) },
        { id: 's', type: 'switch', x: 0, y: 0 },
      ],
      wires: [{ id: 'w', from: { part: 's', pin: 0 }, to: { part: 'u', pin: 6 } }],
    };
    const sim = new Simulator(circuit, resolve);
    const pins = pinsOf(circuit.parts[0], resolve);
    const level = (name: string) => sim.pin('u', 'o', pins.outputs.indexOf(name));
    sim.advance(5);
    expect([level('D5'), level('D13'), level('D12')]).toEqual([1, 0, 1]);
    sim.setSource('s', true);
    sim.advance(5);
    expect(level('D13')).toBe(1);
  }, 120_000);

  it('receives what is typed in the serial monitor', async () => {
    const result = await compile(`
      void setup() { Serial.begin(9600); }
      void loop() { if (Serial.available()) { Serial.print('<'); Serial.print((char)Serial.read()); Serial.print('>'); } }
    `);
    if (!('hex' in result)) throw new Error('error' in result ? result.error : 'unexpected image');
    const sim = new Simulator({ parts: [{ id: 'u', type: 'arduino', x: 0, y: 0, program: 'custom', code: parseHex(result.hex) }], wires: [] }, resolve);
    sim.advance(5);
    sim.send('u', 'hola');
    sim.advance(50);
    expect(sim.serial('u')).toBe('<h><o><l><a>');
  }, 120_000);

  it('reads a potentiometer on an analog pin', async () => {
    const result = await compile(`
      void setup() { Serial.begin(115200); }
      void loop() { Serial.println(analogRead(A0)); delay(20); }
    `);
    if (!('hex' in result)) throw new Error('error' in result ? result.error : 'unexpected image');
    const circuit: Circuit = {
      parts: [
        { id: 'u', type: 'arduino', x: 0, y: 0, program: 'custom', code: parseHex(result.hex) },
        { id: 'p', type: 'pot', x: 0, y: 0, value: 300 },
      ],
      wires: [{ id: 'w', from: { part: 'p', pin: 0 }, to: { part: 'u', pin: 12 } }],
    };
    const sim = new Simulator(circuit, resolve);
    const last = () => sim.serial('u').trim().split('\r\n').at(-1);
    sim.advance(50);
    expect(last()).toBe('300');
    sim.setLevel('p', 1023);
    sim.advance(50);
    expect(last()).toBe('1023');
  }, 120_000);

  it('reports the errors of a sketch', async () => {
    const result = await compile('void setup() { nope(); }\nvoid loop() {}');
    expect('error' in result && result.error).toContain('sketch.ino:1');
  }, 120_000);
});

describe('led matrix', () => {
  it('stores a row shifted in by hand', () => {
    const circuit: Circuit = {
      parts: [
        { id: 'din', type: 'switch', x: 0, y: 0 },
        { id: 'cs', type: 'switch', x: 0, y: 1 },
        { id: 'clk', type: 'switch', x: 0, y: 2 },
        { id: 'm', type: 'matrix', x: 0, y: 3 },
      ],
      wires: ['din', 'cs', 'clk'].map((id, i) => ({ id, from: { part: id, pin: 0 }, to: { part: 'm', pin: i } })),
    };
    const sim = new Simulator(circuit, resolve);
    // Register 3 (third row), data 0b10100101.
    for (const bit of '0000001110100101') {
      sim.setSource('din', bit === '1');
      sim.setSource('clk', true);
      sim.setSource('clk', false);
    }
    expect(sim.pixels('m')[2]).toBe(0);
    sim.setSource('cs', true);
    expect(sim.pixels('m')[2]).toBe(0b10100101);
  });

  it('shows what the example sketch sends', { timeout: 30_000 }, () => {
    const sim = new Simulator(resolve('ex-matrix')!.circuit, resolve);
    sim.advance(100);
    expect(sim.pixels('m')).toEqual([0x00, 0x66, 0xff, 0xff, 0x7e, 0x3c, 0x18, 0x00]);
  });
});

describe('screen, servo and PWM', () => {
  const run = (id: string, ms: number) => {
    const sim = new Simulator(resolve(id)!.circuit, resolve);
    sim.advance(ms);
    return sim;
  };

  it('writes on the screen', { timeout: 60_000 }, () => {
    const sim = run('ex-lcd', 1300);
    expect(sim.lines('l')).toEqual(['Hello, Micro Lab', '1 seconds       ']);
  });

  it('turns the servo with the knob', { timeout: 30_000 }, () => {
    const sim = run('ex-servo', 100);
    expect(Math.abs(sim.angle('s') - 90)).toBeLessThanOrEqual(2);
    sim.setLevel('P1', 1023);
    sim.advance(100);
    expect(sim.angle('s')).toBeGreaterThanOrEqual(178);
  });

  it('measures how much of the time a signal is high', () => {
    const trace = [{ time: 0, value: 1 }, { time: 1, value: 0 }, { time: 4, value: 1 }, { time: 5, value: 0 }];
    expect(duty(trace, 8, 8)).toBeCloseTo(0.25);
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

describe('router on harder boards', () => {
  const clear = (path: { x: number; y: number }[], boxes: { x: number; y: number; w: number; h: number }[]) => {
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1], path[i]];
      expect(a.x === b.x || a.y === b.y).toBe(true);
      for (const box of boxes) {
        const inside =
          Math.max(a.x, b.x) > box.x && Math.min(a.x, b.x) < box.x + box.w &&
          Math.max(a.y, b.y) > box.y && Math.min(a.y, b.y) < box.y + box.h;
        expect(inside).toBe(false);
      }
    }
  };

  it('widens its search when the way around is far from the two ends', () => {
    // A wall much taller than the search window stands between the two ends.
    const wall = { x: 100, y: -600, w: 20, h: 1300 };
    const [path] = route([wall], [{ from: { x: 60, y: 50 }, to: { x: 200, y: 50 }, net: 'a' }]);
    expect(path.length).toBeGreaterThan(3);
    clear(path, [wall]);
  });

  it('gives up quickly when a pin is walled in, and leaves the others alone', () => {
    // The input at x = 200 touches a part on its left: no wire can reach it.
    const boxes = [{ x: 140, y: 0, w: 60, h: 100 }];
    const started = Date.now();
    const [shut, free] = route(boxes, [
      { from: { x: 20, y: 50 }, to: { x: 200, y: 50 }, net: 'a' },
      { from: { x: 20, y: 150 }, to: { x: 300, y: 150 }, net: 'b' },
    ]);
    expect(shut.length).toBeGreaterThan(1);
    clear(free, boxes);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('routes the computer with jumps in reasonable time', async () => {
    (globalThis as { localStorage?: unknown }).localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
    const { routeCircuit, obstacles } = await import('../src/ui/layout');
    const circuit = resolve('ex-cpu-jump')!.circuit;
    const boxes = obstacles(circuit);
    // No two parts overlap, or a wire between them has nowhere to go.
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false);
      }
    }
    const started = Date.now();
    const paths = routeCircuit(circuit);
    expect(Date.now() - started).toBeLessThan(5000);
    for (const [id, path] of paths) {
      // An elbow fallback has exactly four points and goes through parts: every wire here has a real route.
      for (let i = 1; i < path.length; i++) expect(path[i].x === path[i - 1].x || path[i].y === path[i - 1].y, id).toBe(true);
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

describe('syntax highlighting', () => {
  it('marks comments, strings, numbers and words, and escapes the rest', async () => {
    const { highlight } = await import('../src/ui/code');
    const html = highlight('int x = 0x1F; // a < b\nSerial.println("hi"); #define X');
    expect(html).toContain('<span class="tk-ty">int</span>');
    expect(html).toContain('<span class="tk-nu">0x1F</span>');
    expect(html).toContain('<span class="tk-cm">// a &lt; b</span>');
    expect(html).toContain('<span class="tk-st">"hi"</span>');
    expect(html).toContain('<span class="tk-fn">Serial</span>');
    // A word inside a comment or a string is not coloured as code.
    expect(highlight('// if "x"')).toBe('<span class="tk-cm">// if "x"</span>');
    // Unfinished comments and strings still paint, and nothing is lost.
    expect(highlight('/* open').replace(/<[^>]+>/g, '')).toBe('/* open');
  });
});

describe('analog pins as outputs', () => {
  it('lets a program drive A0 high, and follows its wire', () => {
    // sbi DDRC, 0 ; sbi PORTC, 0 ; rjmp .
    const circuit: Circuit = {
      parts: [
        { id: 'u', type: 'arduino', x: 0, y: 0, program: 'custom', code: [0x9a38, 0x9a40, 0xcfff] },
        { id: 'led', type: 'led', x: 200, y: 0 },
      ],
      wires: [{ id: 'w', from: { part: 'u', pin: 12 }, to: { part: 'led', pin: 0 } }],
    };
    const sim = new Simulator(circuit, resolve);
    expect(sim.pin('u', 'o', 12)).toBe(0);
    sim.advance(5);
    expect(sim.pin('led', 'i', 0)).toBe(1);
    expect(sim.pin('u', 'o', 13)).toBe(0);
  });
});

describe('delay in wires', () => {
  const line = (): Circuit => ({
    parts: [
      { id: 's', type: 'switch', x: 0, y: 0 },
      { id: 'n', type: 'not', x: 200, y: 0 },
      { id: 'l', type: 'led', x: 400, y: 0 },
    ],
    wires: [
      { id: 'a', from: { part: 's', pin: 0 }, to: { part: 'n', pin: 0 } },
      { id: 'b', from: { part: 'n', pin: 0 }, to: { part: 'l', pin: 0 } },
    ],
  });
  /** Turns the switch on and says when the NOT answered, in ms. */
  const answer = (circuit: Circuit, gate: number, wire: number): number => {
    setWireDelay(wire);
    try {
      const sim = new Simulator(circuit, () => undefined);
      sim.setGateDelay(gate);
      sim.setSource('s', true);
      let time = 0;
      while (sim.pin('n', 'o', 0) === 1 && time < 500) sim.advance(1), time++;
      return time;
    } finally {
      setWireDelay(0);
    }
  };

  it('also delays the wires that end at a light', () => {
    setWireDelay(10);
    try {
      const sim = new Simulator({
        parts: [{ id: 's', type: 'switch', x: 0, y: 0 }, { id: 'l', type: 'led', x: 300, y: 0 }],
        wires: [{ id: 'a', from: { part: 's', pin: 0 }, to: { part: 'l', pin: 0 } }],
      }, () => undefined);
      sim.setSource('s', true);
      // 300 px at 10 ms per 100 px: the light comes on after 30 ms.
      sim.advance(20);
      expect(sim.pin('l', 'i', 0)).toBe(0);
      sim.advance(20);
      expect(sim.pin('l', 'i', 0)).toBe(1);
    } finally {
      setWireDelay(0);
    }
  });
  it('delays the pins of a board and keeps a screen on its bus', () => {
    setWireDelay(10);
    try {
      const example = EXAMPLES.find((e) => e.id === 'ex-oled')!;
      const sim = new Simulator(example.circuit, () => undefined);
      sim.advance(700);
      expect([...sim.screen('d')!.bits].some((byte) => byte !== 0)).toBe(true);
    } finally {
      setWireDelay(0);
    }
  }, 60000);
  it('delays the wire that ends at a board pin', () => {
    setWireDelay(10);
    try {
      const sim = new Simulator({
        parts: [{ id: 's', type: 'switch', x: 0, y: 0 }, { id: 'u', type: 'arduino', x: 300, y: 0 }],
        wires: [{ id: 'a', from: { part: 's', pin: 0 }, to: { part: 'u', pin: 0 } }],
      }, () => undefined);
      sim.setSource('s', true);
      expect(sim.pin('u', 'i', 0)).toBe(0);
      sim.advance(100);
      expect(sim.pin('u', 'i', 0)).toBe(1);
    } finally {
      setWireDelay(0);
    }
  });
  it('has a delay of its own: so many ms for every 100 px, whatever the gates take', () => {
    // 200 px at 10 ms per 100 px: 20 ms on the wire and 20 ms in the gate.
    expect(answer(line(), 20, 10)).toBe(40);
    // Slower gates do not change what the wire takes.
    expect(answer(line(), 40, 10)).toBe(60);
  });

  it('is off by default, and a shorter wire is faster', () => {
    expect(answer(line(), 20, 0)).toBe(20);
    const near = line();
    near.parts[1].x = 100;
    expect(answer(near, 20, 10)).toBe(30);
  });

  it('works with instant gates', () => {
    // The wire takes its 20 ms; the gate adds a thousandth of a millisecond, which the 1 ms steps of the test round up.
    expect(answer(line(), 0, 10)).toBeGreaterThanOrEqual(20);
    expect(answer(line(), 0, 10)).toBeLessThanOrEqual(21);
  });
});

describe('serial pins D0 and D1 of the Uno', () => {
  const board = (code: number[]): Circuit => ({
    parts: [
      { id: 'u', type: 'arduino', x: 0, y: 0, program: 'custom', code },
      { id: 'led', type: 'led', x: 200, y: 0 },
    ],
    // Output side, index 18 is D0 and 19 is D1: they come after A0 to A5 so that older wires keep their pins.
    wires: [],
  });
  const names = pinsOf({ id: 'u', type: 'arduino', x: 0, y: 0 }, resolve).inputs;

  it('lists them after the analog pins, so that saved wires stay where they were', () => {
    expect(names.slice(12, 18)).toEqual(['A0', 'A1', 'A2', 'A3', 'A4', 'A5']);
    expect(names.slice(18)).toEqual(['D0', 'D1']);
    expect(pinsOf({ id: 'u', type: 'arduino', x: 0, y: 0 }, resolve).outputs.slice(18)).toEqual(['D0', 'D1']);
  });

  it('lets a program drive D0 as an ordinary pin', () => {
    // sbi DDRD, 0 ; sbi PORTD, 0 ; rjmp .
    const circuit = board([0x9a50, 0x9a58, 0xcfff]);
    circuit.wires.push({ id: 'w', from: { part: 'u', pin: 18 }, to: { part: 'led', pin: 0 } });
    const sim = new Simulator(circuit, resolve);
    sim.advance(5);
    expect(sim.pin('led', 'i', 0)).toBe(1);
  });

  it('reads what is wired to D0', () => {
    const uno = UNO.create([0xcfff], 0);
    expect(uno.drive(0, 1)).toBe(1);
    expect(uno.drive(0, 0)).toBe(0);
  });

  it('shifts a serial byte out on D1 at the baud rate, low bit first', () => {
    // UCSR0B = TXEN ; UBRR0 = 103 (9600 baud) ; UDR0 = 'A' ; rjmp .
    const circuit = board([0xe008, 0x9300, 0x00c1, 0xe607, 0x9300, 0x00c4, 0xe401, 0x9300, 0x00c6, 0xcfff]);
    circuit.wires.push({ id: 'w', from: { part: 'u', pin: 19 }, to: { part: 'led', pin: 0 } });
    const sim = new Simulator(circuit, resolve);
    const bit = 0.104;
    const seen: number[] = [];
    sim.advance(bit / 2);
    for (let i = 0; i < 10; i++) {
      seen.push(sim.pin('led', 'i', 0));
      sim.advance(bit);
    }
    // Start bit, 0x41 = 01000001 from the low bit, stop bit.
    expect(seen).toEqual([0, 1, 0, 0, 0, 0, 0, 1, 0, 1]);
  });
});

describe.skipIf(!hasCompiler())('serial on D1 from a real sketch', () => {
  /** Reads the frames of a serial line from the times it changed: the level a bit after each start edge, 8N1, low bit first. */
  const decode = (edges: { time: number; level: number }[], bit: number): string => {
    let text = '';
    let from = 0;
    for (let i = 1; i < edges.length; i++) {
      if (edges[i].time < from || edges[i].level !== 0 || edges[i - 1].level !== 1) continue;
      const levelAt = (t: number) => edges.filter((e) => e.time <= t).at(-1)!.level;
      let byte = 0;
      for (let b = 0; b < 8; b++) byte |= levelAt(edges[i].time + (1.5 + b) * bit) << b;
      // The stop bit must be high.
      expect(levelAt(edges[i].time + 9.5 * bit)).toBe(1);
      text += String.fromCharCode(byte);
      from = edges[i].time + 9.5 * bit;
    }
    return text;
  };
  for (const [baud, bit] of [[9600, 1 / 9.6], [115200, 1 / 115.2]] as const) {
    it(`carries Serial.print at ${baud} baud as frames on D1`, async () => {
      const result = await compile(`void setup() { Serial.begin(${baud}); Serial.print("Hi, D1! "); Serial.println(1234); Serial.write(0x55); }\nvoid loop() {}`);
      if (!('hex' in result)) throw new Error('error' in result ? result.error : 'unexpected image');
      const circuit: Circuit = {
        parts: [
          { id: 'u', type: 'arduino', x: 0, y: 0, program: 'custom', code: parseHex(result.hex) },
          { id: 'led', type: 'led', x: 200, y: 0 },
        ],
        wires: [{ id: 'w', from: { part: 'u', pin: 19 }, to: { part: 'led', pin: 0 } }],
      };
      const sim = new Simulator(circuit, () => undefined);
      const edges = [{ time: 0, level: 1 }];
      sim.advance(40, () => {
        const level = sim.pin('led', 'i', 0);
        if (level !== edges.at(-1)!.level) edges.push({ time: sim.time, level });
      });
      expect(decode(edges, bit)).toBe('Hi, D1! 1234\r\nU');
      expect(sim.serial('u')).toBe('Hi, D1! 1234\r\nU');
    }, 120_000);
  }
});

describe('extension files', () => {
  const chip = (id: string, inner?: string) => ({
    id,
    name: id,
    circuit: {
      parts: [
        { id: 'a', type: 'switch', x: 0, y: 0 },
        inner ? { id: 'u', type: `chip:${inner}`, x: 100, y: 0 } : { id: 'u', type: 'not', x: 100, y: 0 },
        { id: 'y', type: 'led', x: 200, y: 0 },
      ],
      wires: [
        { id: 'w1', from: { part: 'a', pin: 0 }, to: { part: 'u', pin: 0 } },
        { id: 'w2', from: { part: 'u', pin: 0 }, to: { part: 'y', pin: 0 } },
      ],
    },
  });

  it('namespaces the chips, keeps the circuits inside working and refuses wrong files', async () => {
    const saved = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) };
    const store = await import('../src/ui/store');
    const file = JSON.stringify({ format: 'micro-lab-extension', version: 1, id: 'pack', name: 'Pack', groups: [{ title: 'List', chips: [chip('inner'), chip('outer', 'inner')] }] });
    const installed = store.installExtension(file);
    const [inner, outer] = installed.groups[0].chips;
    expect(inner.id).toBe('ex-x.pack.inner');
    expect(outer.circuit.parts[1].type).toBe('chip:ex-x.pack.inner');
    expect(store.resolve(outer.id)).toBe(outer);
    // The outer chip holds the inner one, which inverts.
    const sim = new Simulator({ parts: [{ id: 'b', type: 'switch', x: 0, y: 0 }, { id: 'c', type: `chip:${outer.id}`, x: 0, y: 0 }, { id: 'l', type: 'led', x: 0, y: 0 }], wires: [{ id: 'x', from: { part: 'b', pin: 0 }, to: { part: 'c', pin: 0 } }, { id: 'z', from: { part: 'c', pin: 0 }, to: { part: 'l', pin: 0 } }] }, store.resolve);
    sim.setSource('b', true);
    expect(sim.pin('l', 'i', 0)).toBe(0);
    sim.setSource('b', false);
    expect(sim.pin('l', 'i', 0)).toBe(1);
    expect(() => store.installExtension('{"format":"nope"}')).toThrow();
    store.removeExtension('pack');
    expect(store.resolve(outer.id)).toBeUndefined();
  });
});

describe('ATtiny85', () => {
  const chipWith = (code?: number[], program = 'tinyAlternate') => {
    const circuit: Circuit = {
      parts: [
        { id: 'u', type: 'attiny85', x: 0, y: 0, program: code ? 'custom' : program, code },
        { id: 'a', type: 'led', x: 200, y: 0 },
        { id: 'b', type: 'led', x: 200, y: 50 },
      ],
      wires: [
        { id: 'w0', from: { part: 'u', pin: 0 }, to: { part: 'a', pin: 0 } },
        { id: 'w1', from: { part: 'u', pin: 1 }, to: { part: 'b', pin: 0 } },
      ],
    };
    return new Simulator(circuit, resolve);
  };

  it('has the pins PB0 to PB4', () => {
    const pins = pinsOf({ id: 'u', type: 'attiny85', x: 0, y: 0 }, resolve);
    expect(pins.inputs).toEqual(['PB0', 'PB1', 'PB2', 'PB3', 'PB4', 'A1', 'A2', 'A3']);
    expect(pins.outputs).toEqual(pins.inputs);
  });

  it('runs a built-in program: two lights taking turns every half second', () => {
    const sim = chipWith();
    sim.advance(10);
    expect([sim.pin('a', 'i', 0), sim.pin('b', 'i', 0)]).toEqual([1, 0]);
    sim.advance(500);
    expect([sim.pin('a', 'i', 0), sim.pin('b', 'i', 0)]).toEqual([0, 1]);
    sim.advance(500);
    expect([sim.pin('a', 'i', 0), sim.pin('b', 'i', 0)]).toEqual([1, 0]);
  });

  it('runs a sketch compiled with arduino-cli, with millis() on timer 0', () => {
    const example = EXAMPLES.find((c) => c.id === 'ex-tiny-code')!;
    const sim = new Simulator(example.circuit, resolve);
    const lights = (ms: number) => {
      sim.advance(ms - sim.time);
      return [sim.pin('PB0', 'i', 0), sim.pin('PB1', 'i', 0)];
    };
    // PB0 follows (millis / 500) % 2 and PB1 follows (millis / 300) % 2.
    expect(lights(250)).toEqual([0, 0]);
    expect(lights(400)).toEqual([0, 1]);
    expect(lights(550)).toEqual([1, 1]);
    expect(lights(700)).toEqual([1, 0]);
    expect(lights(1050)).toEqual([0, 1]);
  });

  it('reads a knob on A1 and sets the brightness of PB0 with PWM', () => {
    const example = EXAMPLES.find((c) => c.id === 'ex-tiny-knob')!;
    const sim = new Simulator(example.circuit, resolve);
    // The duty of PB0 over a stretch of 40 ms: the fraction of the time it is high.
    const brightness = () => {
      let high = 0;
      let total = 0;
      sim.advance(40, () => {});
      for (let i = 0; i < 400; i++) {
        sim.advance(0.1);
        high += sim.pin('PB0', 'i', 0);
        total++;
      }
      return high / total;
    };
    sim.setLevel('P1', 0);
    sim.advance(50);
    expect(brightness()).toBeLessThan(0.1);
    expect(sim.pin('PB1', 'i', 0)).toBe(0);
    sim.setLevel('P1', 1023);
    sim.advance(50);
    expect(brightness()).toBeGreaterThan(0.9);
    expect(sim.pin('PB1', 'i', 0)).toBe(1);
    sim.setLevel('P1', 256);
    sim.advance(50);
    expect(brightness()).toBeGreaterThan(0.15);
    expect(brightness()).toBeLessThan(0.4);
    expect(sim.pin('PB1', 'i', 0)).toBe(0);
  }, 60000);

  it('sets the overflow flag of timer 0 after 256 cycles at full speed', () => {
    // sbi DDRB,0 ; TCCR0B = 1 ; loop: in r17,TIFR ; sbrs r17,1 ; rjmp loop ; clear the flag ; toggle PB0 ; rjmp loop
    const code = [0x9ab8, 0xe001, 0xbf03, 0xb718, 0xff11, 0xcffd, 0xe012, 0xbf18, 0x9ab0, 0xcff9];
    const sim = chipWith(code);
    let toggles = 0;
    let last = sim.pin('a', 'i', 0);
    for (let step = 0; step < 100; step++) {
      sim.advance(0.01);
      const now = sim.pin('a', 'i', 0);
      if (now !== last) toggles++;
      last = now;
    }
    // One toggle each 256 cycles of 8 MHz = 32 µs: about 31 in one millisecond.
    expect(toggles).toBeGreaterThan(20);
  });
});

describe('Raspberry Pi Pico', () => {
  it('runs a sketch compiled with the Pico core: delay() and the USB Serial work', () => {
    const example = EXAMPLES.find((c) => c.id === 'ex-pico-blink')!;
    const sim = new Simulator(example.circuit, resolve);
    const light = (ms: number) => {
      sim.advance(ms - sim.time);
      return sim.pin('GP25', 'i', 0);
    };
    expect([light(200), light(450), light(700), light(1200), light(1700)]).toEqual([1, 1, 0, 1, 0]);
    // The first line goes out before the computer has finished connecting, as on a real board.
    expect(sim.serial('u')).toContain('off\r\non\r\noff');
  });

  it('runs a Thumb program that toggles GP25 through the SIO block', () => {
    const circuit: Circuit = {
      parts: [
        { id: 'u', type: 'pico', x: 0, y: 0, program: 'custom', code: PICO_TEST_BLINK },
        { id: 'a', type: 'led', x: 200, y: 0 },
      ],
      // GP25 comes after GP0 to GP22 in the pin list.
      wires: [{ id: 'w', from: { part: 'u', pin: 23 }, to: { part: 'a', pin: 0 } }],
    };
    const sim = new Simulator(circuit, resolve);
    const before = sim.edges;
    sim.advance(1);
    const toggles = sim.edges - before;
    // Each half period is about 1000 passes of a 3-cycle loop at 125 MHz: 24 µs.
    expect(toggles).toBeGreaterThan(30);
    expect(toggles).toBeLessThan(60);
  });

  it('gives the same result with the fast path for simple instructions as without it', async () => {
    const { createPico } = await loadPico();
    const programs = [PICO_TEST_BLINK, ...(await Promise.all(['pico-blink', 'pico-fade', 'pico-oled', 'pico-thermo', 'pico-eeprom', 'pico-scan', 'pico-oled-spi'].map((name) => loadPicoSketch(name))))];
    for (const program of programs) {
      // (The sketches are found by the name of the file, not of the example: with another name the image is empty and nothing runs.)
      expect(program.length).toBeGreaterThan(8);
      const trace = (fast: boolean) => {
        const chip = createPico(program, 0);
        (chip as unknown as { fast: boolean }).fast = fast;
        const times: number[] = [];
        chip.onChange = (time) => times.push(time, chip.drive(23, null));
        chip.run(3);
        // Slices of a different size end the bursts in other places.
        for (let t = 3; t < (program === PICO_TEST_BLINK ? 20 : 40); t += 0.37) chip.run(t);
        // The registers, the flags, the time and the whole RAM must come out the same, not only what the pins did.
        const inner = chip as unknown as { chip: { core: { registers: Uint32Array; N: boolean; Z: boolean; C: boolean; V: boolean }; sram: Uint8Array }; clock: { nanos: number } };
        const { core, sram } = inner.chip;
        let sum = 0;
        for (let i = 0; i < sram.length; i++) sum = (sum * 31 + sram[i]) >>> 0;
        return { times, serial: chip.serial, registers: [...core.registers], flags: [core.N, core.Z, core.C, core.V], nanos: inner.clock.nanos, ram: sum };
      };
      const slow = trace(false);
      if (program === PICO_TEST_BLINK) expect(slow.times.length).toBeGreaterThan(0);
      expect(trace(true)).toEqual(slow);
    }
  }, 300_000);

  it.skipIf(!hasCompiler())('gives the same result with the fast path for loads, stores and the stack, which it runs for a busy sketch', async () => {
    const { createPico } = await loadPico();
    const result = await compile(
      `volatile unsigned int buf[64]; volatile unsigned int sum; volatile unsigned char bytes[32]; volatile unsigned short halves[16];
       int mix(int a, int b) { return (a * 31) ^ (b >> 3) ^ (a << 5); }
       void setup() { pinMode(25, OUTPUT); Serial1.begin(115200); }
       void loop() {
         for (int i = 0; i < 64; i++) { buf[i] = buf[i] * 3 + i; sum += mix(buf[i], i); }
         for (int i = 0; i < 32; i++) bytes[i] += (unsigned char)(sum >> (i & 7));
         for (int i = 0; i < 16; i++) halves[i] = (unsigned short)(halves[i] + bytes[i] - 7);
         digitalWrite(25, (sum & 0x100) ? HIGH : LOW);
         Serial1.println((int)(sum & 0xffff));
       }`,
      'pico',
    );
    if (!('bin' in result)) throw new Error('error' in result ? result.error : 'unexpected image');
    const words = wordsOf(Uint8Array.from(atob(result.bin), (c) => c.charCodeAt(0)));
    const run = (fast: boolean) => {
      const chip = createPico(words, 0);
      (chip as unknown as { fast: boolean }).fast = fast;
      const times: number[] = [];
      chip.onChange = (time) => times.push(time);
      for (let t = 0.3; t < 12; t += 0.37) chip.run(t);
      const inner = chip as unknown as { chip: { core: { registers: Uint32Array }; sram: Uint8Array }; clock: { nanos: number } };
      let sum = 0;
      for (let i = 0; i < inner.chip.sram.length; i++) sum = (sum * 31 + inner.chip.sram[i]) >>> 0;
      return { times, serial: chip.serial, registers: [...inner.chip.core.registers], nanos: inner.clock.nanos, ram: sum };
    };
    const slow = run(false);
    expect(slow.serial.length).toBeGreaterThan(20);
    const fast = run(true);
    // The cycle of this clock is not a whole number of nanoseconds, so adding them up in another order differs in the last digits.
    expect(fast.times).toHaveLength(slow.times.length);
    fast.times.forEach((time, i) => expect(Math.abs(time - slow.times[i])).toBeLessThan(1e-6));
    expect(Math.abs(fast.nanos - slow.nanos)).toBeLessThan(1e-3);
    expect({ ...fast, times: 0, nanos: 0 }).toEqual({ ...slow, times: 0, nanos: 0 });
  }, 600_000);
});

describe('challenges', () => {
  const part = (id: string, type: string, y: number) => ({ id, type, x: 0, y }) as Circuit['parts'][number];
  const wire = (id: string, a: string, b: string, pin = 0) => ({ id, from: { part: a, pin: 0 }, to: { part: b, pin } });
  const nandNot: Circuit = {
    parts: [part('s', 'switch', 0), part('g', 'nand', 0), part('l', 'led', 0)],
    wires: [wire('1', 's', 'g'), wire('2', 's', 'g', 1), wire('3', 'g', 'l')],
  };
  const find = (id: string) => CHALLENGES.find((c) => c.id === id)!;

  it('accepts a NOT made of one NAND', () => {
    expect(check(find('nand-not'), nandNot, () => undefined)).toEqual({ ok: true });
  });

  it('rejects a circuit with other gates when only NAND is allowed', () => {
    const circuit = structuredClone(nandNot);
    circuit.parts[1].type = 'not';
    expect(check(find('nand-not'), circuit, () => undefined)).toMatchObject({ ok: false, problem: 'parts', type: 'not' });
  });

  it('says when the pins do not match', () => {
    expect(check(find('nand-and'), nandNot, () => undefined)).toMatchObject({ ok: false, problem: 'inputs', expected: 2, found: 1 });
  });

  it('names the row that fails', () => {
    const andGate: Circuit = {
      parts: [part('a', 'switch', 0), part('b', 'switch', 10), part('g', 'and', 0), part('l', 'led', 0)],
      wires: [wire('1', 'a', 'g'), wire('2', 'b', 'g', 1), wire('3', 'g', 'l')],
    };
    expect(check(find('nand-and'), andGate, () => undefined)).toMatchObject({ ok: false, problem: 'parts', type: 'and' });
    const wrong = check({ ...find('nand-or'), only: undefined }, andGate, () => undefined);
    expect(wrong).toMatchObject({ ok: false, problem: 'wrong', row: { inputs: [0, 1], expected: [1], got: [0] } });
    expect(check({ ...find('nand-and'), only: undefined }, andGate, () => undefined)).toEqual({ ok: true });
  });

  it('counts the gates inside chips of the library', () => {
    const chip: ChipDef = { id: 'c1', name: 'X', circuit: nandNot };
    const circuit: Circuit = {
      parts: [part('s', 'switch', 0), part('c', 'chip:c1', 0), part('l', 'led', 0)],
      wires: [wire('1', 's', 'c'), wire('2', 'c', 'l')],
    };
    expect(check(find('nand-not'), circuit, (id) => (id === 'c1' ? chip : undefined))).toEqual({ ok: true });
  });

  it('every challenge can be solved by its own answer table', () => {
    for (const challenge of [...CHALLENGES, ...TUTORIAL]) {
      if (challenge.answer) expect(challenge.answer(challenge.inputs.map(() => 0))).toHaveLength(challenge.outputs.length);
      else expect(challenge.sequence!.every((step) => step.set.length === challenge.inputs.length && step.expect.length === challenge.outputs.length)).toBe(true);
    }
  });
});

describe('tutorial', () => {
  it('asks for the sums of 4-bit numbers', () => {
    const step = TUTORIAL.find((c) => c.id === 'tut-add4')!;
    expect(step.answer!([1, 0, 1, 1, 0, 1, 1, 1])).toEqual([1, 0, 0, 1, 0]);
  });
  it('a half adder and a full adder from the examples solve the two-bit step', () => {
    const resolve = (id: string) => EXAMPLES.find((e) => e.id === id);
    const p = (id: string, type: string, y: number) => ({ id, type, x: 0, y }) as Circuit['parts'][number];
    const w = (id: string, a: string, ap: number, b: string, bp: number) => ({ id, from: { part: a, pin: ap }, to: { part: b, pin: bp } });
    const circuit: Circuit = {
      parts: [p('a1', 'switch', 0), p('a0', 'switch', 1), p('b1', 'switch', 2), p('b0', 'switch', 3), p('h', 'chip:ex-half-adder', 0), p('f', 'chip:ex-full-adder', 0),
        p('s2', 'led', 0), p('s1', 'led', 1), p('s0', 'led', 2)],
      wires: [w('1', 'a0', 0, 'h', 0), w('2', 'b0', 0, 'h', 1), w('3', 'a1', 0, 'f', 0), w('4', 'b1', 0, 'f', 1), w('5', 'h', 1, 'f', 2),
        w('6', 'f', 1, 's2', 0), w('7', 'f', 0, 's1', 0), w('8', 'h', 0, 's0', 0)],
    };
    expect(check(TUTORIAL.find((c) => c.id === 'tut-add2')!, circuit, resolve)).toEqual({ ok: true });
  });
});

describe('gate limit', () => {
  it('a XOR of four NANDs fits and one of five does not', () => {
    const p = (id: string, type: string, y: number) => ({ id, type, x: 0, y }) as Circuit['parts'][number];
    const w = (id: string, a: string, b: string, pin = 0) => ({ id, from: { part: a, pin: 0 }, to: { part: b, pin } });
    const four: Circuit = {
      parts: [p('a', 'switch', 0), p('b', 'switch', 1), p('g1', 'nand', 0), p('g2', 'nand', 0), p('g3', 'nand', 0), p('g4', 'nand', 0), p('q', 'led', 0)],
      wires: [w('1', 'a', 'g1'), w('2', 'b', 'g1', 1), w('3', 'a', 'g2'), w('4', 'g1', 'g2', 1), w('5', 'g1', 'g3'), w('6', 'b', 'g3', 1), w('7', 'g2', 'g4'), w('8', 'g3', 'g4', 1), w('9', 'g4', 'q')],
    };
    const xor = CHALLENGES.find((c) => c.id === 'nand-xor')!;
    expect(check(xor, four, () => undefined)).toEqual({ ok: true });
    expect(check({ ...xor, max: 3 }, four, () => undefined)).toMatchObject({ ok: false, problem: 'size', expected: 3, found: 4 });
  });
});

describe('challenges that remember', () => {
  const resolve = (id: string) => EXAMPLES.find((e) => e.id === id);
  for (const [challenge, example] of [['sr-latch', 'ex-sr-latch'], ['d-latch', 'ex-d-latch'], ['d-flip-flop', 'ex-d-flip-flop']]) {
    it(`${challenge} accepts the example`, () => {
      const c = CHALLENGES.find((x) => x.id === challenge)!;
      expect(check(c, resolve(example)!.circuit, resolve)).toEqual({ ok: true });
    });
  }
  it('jk-flip-flop accepts a D flip-flop with the feedback J·!Q + !K·Q, and rejects a plain D flip-flop', () => {
    const c = CHALLENGES.find((x) => x.id === 'jk-flip-flop')!;
    const jk = chip('jk', 'JK', [
      ['J', 'switch'],
      ['K', 'switch'],
      ['CLK', 'switch'],
      ['nk', 'not', 'K'],
      ['a', 'and', 'J', ['ff', 1]],
      ['b', 'and', 'nk', ['ff', 0]],
      ['d', 'or', 'a', 'b'],
      ['ff', 'chip:ex-d-flip-flop', 'd', 'CLK'],
      ['Q', 'led', ['ff', 0]],
      ['!Q', 'led', ['ff', 1]],
    ]);
    expect(check(c, jk.circuit, resolve)).toEqual({ ok: true });
    const plain = chip('plain', 'D', [['J', 'switch'], ['K', 'switch'], ['CLK', 'switch'], ['ff', 'chip:ex-d-flip-flop', 'J', 'CLK'], ['Q', 'led', ['ff', 0]], ['!Q', 'led', ['ff', 1]]]);
    expect(check(c, plain.circuit, resolve)).toMatchObject({ ok: false, problem: 'wrong' });
  });
  it('counter2 and counter-mod3 accept counters made of D flip-flops with a reset in front of each D', () => {
    const two = chip('c2', 'C2', [
      ['RST', 'switch'], ['CLK', 'switch'],
      ['d0', 'nor', ['f0', 0], 'RST'],
      ['x', 'xor', ['f0', 0], ['f1', 0]],
      ['nr', 'not', 'RST'],
      ['d1', 'and', 'x', 'nr'],
      ['f0', 'chip:ex-d-flip-flop', 'd0', 'CLK'],
      ['f1', 'chip:ex-d-flip-flop', 'd1', 'CLK'],
      ['Q1', 'led', ['f1', 0]], ['Q0', 'led', ['f0', 0]],
    ]);
    // The second bit is the XOR of both bits: it is 1 after 01 and 10 and 0 after 00 and 11, which is the binary sequence.
    expect(check(CHALLENGES.find((x) => x.id === 'counter2')!, two.circuit, resolve)).toEqual({ ok: true });
    expect(check(CHALLENGES.find((x) => x.id === 'counter-mod3')!, two.circuit, resolve)).toMatchObject({ ok: false, problem: 'wrong' });
    const three = chip('c3', 'C3', [
      ['RST', 'switch'], ['CLK', 'switch'],
      ['nq1', 'not', ['f1', 0]],
      ['r', 'or', 'RST', ['f1', 0]],
      ['d0', 'nor', ['f0', 0], 'r'],
      ['d1', 'and', ['f0', 0], 'nq1'],
      ['f0', 'chip:ex-d-flip-flop', 'd0', 'CLK'],
      ['f1', 'chip:ex-d-flip-flop', 'd1', 'CLK'],
      ['Q1', 'led', ['f1', 0]], ['Q0', 'led', ['f0', 0]],
    ]);
    expect(check(CHALLENGES.find((x) => x.id === 'counter-mod3')!, three.circuit, resolve)).toMatchObject({ ok: true });
  });
  it('rejects a D latch that never holds', () => {
    const c = CHALLENGES.find((x) => x.id === 'd-latch')!;
    const wire = { parts: [{ id: 'd', type: 'switch', x: 0, y: 0 }, { id: 'e', type: 'switch', x: 0, y: 9 }, { id: 'q', type: 'led', x: 0, y: 0 }, { id: 'n', type: 'led', x: 0, y: 9 }],
      wires: [{ id: '1', from: { part: 'd', pin: 0 }, to: { part: 'q', pin: 0 } }, { id: '2', from: { part: 'e', pin: 0 }, to: { part: 'n', pin: 0 } }] } as Circuit;
    expect(check(c, wire, () => undefined)).toMatchObject({ ok: false, problem: 'wrong' });
  });
});

describe.skipIf(!hasCompiler('attiny85'))('ATtiny85 PWM', () => {
  it('analogWrite on PB0 and PB1 gives the duty cycle asked for', async () => {
    const result = await compile('void setup(){ pinMode(0,OUTPUT); pinMode(1,OUTPUT); analogWrite(0,64); analogWrite(1,192);} void loop(){}', 'attiny85');
    // Without the ATtiny core installed there is nothing to compile with: not a failure of the emulator.
    assertHex(result);
    const sim = new Simulator({
      parts: [{ id: 'u', type: 'attiny85', x: 0, y: 0, program: 'custom', code: parseHex(result.hex) }, { id: 'a', type: 'led', x: 0, y: 0 }, { id: 'b', type: 'led', x: 0, y: 0 }],
      wires: [{ id: '1', from: { part: 'u', pin: 0 }, to: { part: 'a', pin: 0 } }, { id: '2', from: { part: 'u', pin: 1 }, to: { part: 'b', pin: 0 } }],
    }, () => undefined);
    sim.advance(50);
    let a = 0;
    let b = 0;
    const samples = 4000;
    for (let i = 0; i < samples; i++) {
      sim.advance(0.005);
      a += sim.pin('a', 'i', 0);
      b += sim.pin('b', 'i', 0);
    }
    expect(a / samples).toBeCloseTo(0.25, 1);
    expect(b / samples).toBeCloseTo(0.75, 1);
  }, 120000);
});

describe.skipIf(!hasCompiler('attiny85'))('ATtiny85 timer 1', () => {
  const run = async (code: string, ms = 50, pin = 4) => {
    const result = await compile(code, 'attiny85');
    assertHex(result);
    const sim = new Simulator({
      parts: [{ id: 'u', type: 'attiny85', x: 0, y: 0, program: 'custom', code: parseHex(result.hex) }, { id: 'a', type: 'led', x: 0, y: 0 }],
      wires: [{ id: '1', from: { part: 'u', pin }, to: { part: 'a', pin: 0 } }],
    }, () => undefined);
    sim.advance(ms);
    let high = 0;
    const samples = 6000;
    const levels: number[] = [];
    for (let i = 0; i < samples; i++) {
      // A step that does not divide the periods under test, or the samples would always land on the same phase.
      sim.advance(0.00173);
      high += sim.pin('a', 'i', 0);
      levels.push(sim.pin('a', 'i', 0));
    }
    return { duty: high / samples, flips: levels.filter((v, i) => i && v !== levels[i - 1]).length };
  };

  it('PWM on PB4 (OC1B) gives the duty cycle OCR1B / (OCR1C + 1)', async () => {
    // Prescaler 1 and the top at 255: 31 kHz.
    const out = await run('void setup(){ pinMode(4,OUTPUT); OCR1C=255; OCR1B=64; TCCR1=(1<<CS10); GTCCR=(1<<PWM1B)|(1<<COM1B1); } void loop(){}');
    if (!out) return;
    expect(out.duty).toBeCloseTo(0.25, 1);
    expect(out.flips).toBeGreaterThan(100);
  }, 120000);

  it('follows the top of the count and the inverted mode', async () => {
    // Top 99: 25 of 100 steps high, and the inverted mode swaps them.
    const normal = await run('void setup(){ pinMode(4,OUTPUT); OCR1C=99; OCR1B=25; TCCR1=(1<<CS10); GTCCR=(1<<PWM1B)|(1<<COM1B1); } void loop(){}');
    const inverted = await run('void setup(){ pinMode(4,OUTPUT); OCR1C=99; OCR1B=25; TCCR1=(1<<CS10); GTCCR=(1<<PWM1B)|(1<<COM1B1)|(1<<COM1B0); } void loop(){}');
    if (!normal || !inverted) return;
    expect(normal.duty).toBeCloseTo(0.25, 1);
    expect(inverted.duty).toBeCloseTo(0.75, 1);
  }, 120000);

  it('keeps PB4 low or high with a compare value of 0 or above the top, and the prescaler slows it', async () => {
    const low = await run('void setup(){ pinMode(4,OUTPUT); OCR1C=255; OCR1B=0; TCCR1=(1<<CS10); GTCCR=(1<<PWM1B)|(1<<COM1B1); } void loop(){}');
    const full = await run('void setup(){ pinMode(4,OUTPUT); OCR1C=100; OCR1B=200; TCCR1=(1<<CS10); GTCCR=(1<<PWM1B)|(1<<COM1B1); } void loop(){}');
    if (!low || !full) return;
    expect(low.duty).toBe(0);
    expect(full.duty).toBe(1);
  }, 120000);

  it('PWM on PB1 (OC1A) has its own compare value, next to PB4', async () => {
    const a = await run('void setup(){ pinMode(1,OUTPUT); OCR1C=99; OCR1A=30; TCCR1=(1<<CS10)|(1<<PWM1A)|(1<<COM1A1); } void loop(){}', 50, 1);
    const both = await run('void setup(){ pinMode(1,OUTPUT); pinMode(4,OUTPUT); OCR1C=99; OCR1A=30; OCR1B=80; TCCR1=(1<<CS10)|(1<<PWM1A)|(1<<COM1A1); GTCCR=(1<<PWM1B)|(1<<COM1B1); } void loop(){}', 50, 4);
    if (!a || !both) return;
    expect(a.duty).toBeCloseTo(0.3, 1);
    expect(both.duty).toBeCloseTo(0.8, 1);
  }, 120000);

  it('raises the interrupts of compare A and of overflow', async () => {
    // 64 as prescaler and top 124: a period of 1 ms. The compare A interrupt sets PB0 at 30 and the overflow clears it.
    const out = await run(
      'ISR(TIMER1_COMPA_vect){ PORTB |= 1; } ISR(TIMER1_OVF_vect){ PORTB &= ~1; } ' +
        'void setup(){ pinMode(0,OUTPUT); OCR1C=124; OCR1A=30; TCCR1=(1<<CS12)|(1<<CS11)|(1<<CS10); TIMSK |= (1<<OCIE1A)|(1<<TOIE1); } void loop(){}',
      50,
      0,
    );
    if (!out) return;
    expect(out.duty).toBeCloseTo(1 - 31 / 125, 1);
    expect(out.flips).toBeGreaterThan(15);
  }, 120000);

  it('lets a program poll the flags of timer 1 without enabling the interrupts', async () => {
    // The same 1 ms period: PB0 goes high at the compare A flag (30) and low at the overflow flag.
    const out = await run(
      'void setup(){ pinMode(0,OUTPUT); OCR1C=124; OCR1A=30; TCCR1=(1<<CS12)|(1<<CS11)|(1<<CS10); } ' +
        'void loop(){ while(!(TIFR & (1<<OCF1A))); TIFR = (1<<OCF1A); PORTB |= 1; while(!(TIFR & (1<<TOV1))); TIFR = (1<<TOV1); PORTB &= ~1; }',
      50,
      0,
    );
    if (!out) return;
    expect(out.duty).toBeCloseTo(1 - 31 / 125, 1);
    expect(out.flips).toBeGreaterThan(15);
  }, 120000);
});

describe.skipIf(!hasCompiler('attiny85'))('ATtiny85 I²C through the USI', () => {
  it('talks to a screen and a temperature sensor with the strobed clock of TinyWireM', async () => {
    const { readFileSync } = await import('node:fs');
    const result = await compile(readFileSync('sketches/tiny-i2c.ino', 'utf8'), 'attiny85');
    assertHex(result);
    const sim = new Simulator({
      parts: [
        { id: 'u', type: 'attiny85', x: 0, y: 0, program: 'custom', code: parseHex(result.hex) },
        { id: 'd', type: 'oled', x: 0, y: 0 },
        { id: 't', type: 'thermo', x: 0, y: 0 },
        { id: 'p', type: 'pot', x: 0, y: 0, value: 900 },
        { id: 'a', type: 'led', x: 0, y: 0 },
      ],
      wires: [
        { id: '1', from: { part: 'u', pin: 0 }, to: { part: 'd', pin: 0 } },
        { id: '2', from: { part: 'u', pin: 2 }, to: { part: 'd', pin: 1 } },
        { id: '3', from: { part: 'u', pin: 0 }, to: { part: 't', pin: 0 } },
        { id: '4', from: { part: 'u', pin: 2 }, to: { part: 't', pin: 1 } },
        { id: '5', from: { part: 'p', pin: 0 }, to: { part: 't', pin: 2 } },
        { id: '6', from: { part: 'u', pin: 1 }, to: { part: 'a', pin: 0 } },
      ],
    }, () => undefined);
    sim.advance(1200);
    // The screen was turned on and shows the degrees in large digits.
    const lit = [...sim.screen('d')!.bits].reduce((sum, byte) => sum + byte.toString(2).replace(/0/g, '').length, 0);
    expect(lit).toBeGreaterThan(500);
    // 900 of 1023 is about 88 degrees: over 30, so PB1 is on; cooled down it goes off.
    expect(sim.pin('a', 'i', 0)).toBe(1);
    sim.setLevel('p', 100);
    sim.advance(400);
    expect(sim.pin('a', 'i', 0)).toBe(0);
  }, 180000);
});

describe('ATtiny85 SPI through the USI', () => {
  it('stores and reads a text on the EEPROM, from the compiled sketch of the example', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-tiny-spi')!;
    const sim = new Simulator(example.circuit, () => undefined);
    let pulses = 0;
    let before = 0;
    let answers = 0;
    sim.advance(100, () => {
      const sck = sim.pin('sck', 'i', 0);
      if (sck && !before) pulses++;
      before = sck;
      if (sim.pin('miso', 'i', 0)) answers++;
    });
    expect(new TextDecoder().decode(sim.eeprom('m')!.slice(0, 9))).toBe('MICRO LAB');
    // Off while it works, then the light says that what came back is what went out; each byte is eight clock pulses.
    expect(sim.pin('PB4', 'i', 0)).toBe(0);
    sim.advance(200);
    expect(sim.pin('PB4', 'i', 0)).toBe(1);
    // A second later it stores the other text, and the light goes off again meanwhile.
    sim.advance(800);
    expect(new TextDecoder().decode(sim.eeprom('m')!.slice(0, 9))).toBe('HELLO SPI');
    expect(sim.pin('PB4', 'i', 0)).toBe(0);
    sim.advance(200);
    expect(sim.pin('PB4', 'i', 0)).toBe(1);
    expect(pulses).toBeGreaterThan(100);
    expect(answers).toBeGreaterThan(0);
  }, 60000);
});

describe.skipIf(!hasCompiler('attiny85'))('ATtiny85 USI interrupts', () => {
  it('runs the overflow interrupt each time a byte has been shifted', async () => {
    const result = await compile(`
      volatile byte bytes = 0;
      ISR(USI_OVF_vect) { USISR = (1 << USIOIF); bytes++; digitalWrite(4, bytes & 1); }
      void setup() {
        pinMode(4, OUTPUT);
        pinMode(2, OUTPUT);
        sei();
        USICR = (1 << USIWM0) | (1 << USIOIE);
      }
      void loop() {
        USISR = (1 << USIOIF);
        for (byte i = 0; i < 16; i++) USICR = (1 << USIWM0) | (1 << USIOIE) | (1 << USICS1) | (1 << USICLK) | (1 << USITC);
        delay(10);
      }`, 'attiny85');
    assertHex(result);
    const sim = new Simulator({
      parts: [{ id: 'u', type: 'attiny85', x: 0, y: 0, program: 'custom', code: parseHex(result.hex) }, { id: 'a', type: 'led', x: 0, y: 0 }],
      wires: [{ id: '1', from: { part: 'u', pin: 4 }, to: { part: 'a', pin: 0 } }],
    }, () => undefined);
    // The light follows the parity of the interrupts: it changes about every 10 ms.
    let flips = 0;
    let before = sim.pin('a', 'i', 0);
    sim.advance(100, () => {
      const now = sim.pin('a', 'i', 0);
      if (now !== before) flips++;
      before = now;
    });
    expect(flips).toBeGreaterThan(5);
  }, 120000);
});

describe('ATtiny85 I²C example', () => {
  it('draws on the screen and follows the temperature, from the compiled sketch', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-tiny-i2c')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(400);
    /** A big digit of the screen, one text for each row of its 5 by 7 dots (each is 4 by 4 on the screen). */
    const digit = (column: number) => {
      const { bits } = sim.screen('d')!;
      return Array.from({ length: 7 }, (_, y) => Array.from({ length: 5 }, (_, x) => (bits[(16 + y * 4) * 16 + ((column + x * 4) >> 3)] & (0x80 >> ((column + x * 4) & 7)) ? '#' : '.')).join(''));
    };
    const TWO = ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'];
    const FIVE = ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'];
    // 25 degrees with the knob in the middle.
    sim.advance(800);
    expect(digit(32)).toEqual(TWO);
    expect(digit(56)).toEqual(FIVE);
    // The mark at the top moves by itself, and the digits follow the knob.
    const before = [...sim.screen('d')!.bits].join();
    sim.advance(200);
    expect([...sim.screen('d')!.bits].join()).not.toBe(before);
    sim.setLevel('P1', 1000);
    sim.advance(800);
    expect(digit(56)).not.toEqual(FIVE);
    expect(sim.pin('PB1', 'i', 0)).toBe(1);
    sim.setLevel('P1', 100);
    sim.advance(400);
    expect(sim.pin('PB1', 'i', 0)).toBe(0);
  }, 120000);
});

describe.skipIf(!hasCompiler('attiny85'))('ATtiny85 analog input', () => {
  it('analogRead(1) follows a potentiometer on A1', async () => {
    const result = await compile('void setup(){ pinMode(0,OUTPUT); } void loop(){ digitalWrite(0, analogRead(1) > 511); }', 'attiny85');
    assertHex(result);
    const sim = new Simulator({
      parts: [{ id: 'u', type: 'attiny85', x: 0, y: 0, program: 'custom', code: parseHex(result.hex) }, { id: 'p', type: 'pot', x: 0, y: 0, value: 900 }, { id: 'a', type: 'led', x: 0, y: 0 }],
      wires: [{ id: '1', from: { part: 'p', pin: 0 }, to: { part: 'u', pin: 5 } }, { id: '2', from: { part: 'u', pin: 0 }, to: { part: 'a', pin: 0 } }],
    }, () => undefined);
    sim.advance(20);
    expect(sim.pin('a', 'i', 0)).toBe(1);
    sim.setLevel('p', 100);
    sim.advance(20);
    expect(sim.pin('a', 'i', 0)).toBe(0);
  }, 120000);
});

describe('minimal computer', () => {
  const find = (id: string) => EXAMPLES.find((e) => e.id === id);
  it('runs its program: load 1, then add 3 each step, wrapping at 16', () => {
    const sim = new Simulator(find('ex-cpu')!.circuit, find);
    const seen: number[] = [];
    for (let cycle = 0; cycle < 10; cycle++) {
      sim.tick();
      sim.tick();
      seen.push([0, 1, 2, 3].reduce((value, pin) => value * 2 + sim.pin('hex', 'i', pin), 0));
    }
    expect(seen).toEqual([1, 4, 7, 10, 13, 0, 3, 6, 1, 4]);
  });
});

describe('computer with jumps', () => {
  const find = (id: string) => EXAMPLES.find((e) => e.id === id);
  const shown = (sim: Simulator) => [0, 1, 2, 3].reduce((value, pin) => value * 2 + sim.pin('hex', 'i', pin), 0);
  const cycles = (sim: Simulator, n: number) => Array.from({ length: n }, () => {
    sim.tick();
    sim.tick();
    return shown(sim);
  });

  it('counts down from 5 with a loop that jumps back while the accumulator is not zero, then starts over', () => {
    const sim = new Simulator(find('ex-cpu-jump')!.circuit, find);
    expect(cycles(sim, 15)).toEqual([5, 4, 4, 3, 3, 2, 2, 1, 1, 0, 0, 0, 5, 4, 4]);
  });

  it('runs the program that the switches hold: change a word while it runs', () => {
    const circuit = structuredClone(find('ex-cpu-jump')!.circuit);
    // Word 3 becomes 10 0001: jump to word 1 instead of back to the start, so that it never loads 5 again and goes on wrapping.
    const set = (word: number, value: number) => {
      ['o1', 'o0', 'd3', 'd2', 'd1', 'd0'].forEach((k, i) => (circuit.parts.find((p) => p.id === `s${word}${k}`)!.on = ((value >> (5 - i)) & 1) === 1));
    };
    // 0: load 3, 1: add 3, 2: jump to 1, 3: nothing.
    set(0, 0b000011);
    set(1, 0b010011);
    set(2, 0b100001);
    set(3, 0);
    const sim = new Simulator(circuit, find);
    expect(cycles(sim, 8)).toEqual([3, 6, 6, 9, 9, 12, 12, 15]);
  });
});

describe('computer with memory', () => {
  const find = (id: string) => EXAMPLES.find((e) => e.id === id);
  const value = (sim: Simulator, hex: string) => [0, 1, 2, 3].reduce((v, pin) => v * 2 + sim.pin(hex, 'i', pin), 0);

  it('runs a program that keeps numbers in the memory and adds them back', () => {
    const sim = new Simulator(find('ex-cpu-ram')!.circuit, find);
    const shown: number[] = [];
    const memory: number[][] = [];
    for (let cycle = 0; cycle < 9; cycle++) {
      sim.tick();
      sim.tick();
      shown.push(value(sim, 'hex'));
      memory.push([0, 1, 2, 3].map((i) => value(sim, `hexm${i}`)));
    }
    // load 3, store, add 4, store, add m0, add m1 (10 + 7 wraps to 1), store, jump to the start.
    expect(shown).toEqual([3, 3, 7, 7, 10, 1, 1, 1, 3]);
    expect(memory[1][0]).toBe(3);
    expect(memory[3].slice(0, 2)).toEqual([3, 7]);
    expect(memory[6].slice(0, 3)).toEqual([3, 7, 1]);
  });

  it('runs the program that the switches hold', () => {
    const circuit = structuredClone(find('ex-cpu-ram')!.circuit);
    const set = (index: number, value: number) => {
      ['o2', 'o1', 'o0', 'd3', 'd2', 'd1', 'd0'].forEach((k, i) => (circuit.parts.find((p) => p.id === `s${index}${k}`)!.on = ((value >> (6 - i)) & 1) === 1));
    };
    // load 5, store it in word 3, add it back (10), jump to word 2 and keep adding.
    [0b0000101, 0b0100011, 0b0110011, 0b1000010].forEach((w, i) => set(i, w));
    for (let i = 4; i < 8; i++) set(i, 0);
    const sim = new Simulator(circuit, find);
    const shown: number[] = [];
    for (let cycle = 0; cycle < 7; cycle++) {
      sim.tick();
      sim.tick();
      shown.push(value(sim, 'hex'));
    }
    expect(shown).toEqual([5, 5, 10, 10, 15, 15, 4]);
    expect(value(sim, 'hexm3')).toBe(5);
  });

  it('routes without a wire walled in', async () => {
    (globalThis as { localStorage?: unknown }).localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
    const { routeCircuit, obstacles } = await import('../src/ui/layout');
    const circuit = find('ex-cpu-ram')!.circuit;
    const boxes = obstacles(circuit);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${i} ${j}`).toBe(false);
      }
    }
    const started = Date.now();
    routeCircuit(circuit);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe('notes in the examples', () => {
  it('every example explains itself, in both languages, and every note has its text', () => {
    for (const example of EXAMPLES) {
      const notes = example.circuit.parts.filter((p) => p.type === 'note');
      expect(notes.length, example.id).toBeGreaterThan(0);
      for (const note of notes) {
        for (const language of ['es', 'en'] as const) expect(noteText(note.label, language).length, `${example.id} ${note.id}`).toBeGreaterThan(10);
      }
    }
    expect(Object.keys(NOTES).every((id) => EXAMPLES.some((e) => e.id === id))).toBe(true);
  });
  it('notes do not change the pins of an example', () => {
    const adder = EXAMPLES.find((e) => e.id === 'ex-full-adder')!;
    expect(pinsOf({ id: 'x', type: 'chip:ex-full-adder', x: 0, y: 0 }, (id) => EXAMPLES.find((e) => e.id === id))).toEqual({ inputs: ['A', 'B', 'Cin'], outputs: ['S', 'Cout'] });
    expect(adder.circuit.parts.some((p) => p.type === 'note')).toBe(true);
  });
});

describe('clock faster than the circuit', () => {
  const find = (id: string) => EXAMPLES.find((e) => e.id === id);
  it('says nothing when gates answer instantly', () => {
    const sim = new Simulator(find('ex-cpu')!.circuit, find);
    sim.setFrequency(50);
    expect(sim.tooFast()).toBeNull();
  });
  it('measures the slowest path in gate delays', () => {
    const sim = new Simulator(find('ex-full-adder')!.circuit, find);
    sim.setGateDelay(10, 0);
    // switch -> xor -> xor -> or: three gates deep.
    expect(sim.longestPath()).toBe(30);
  });
  it('measures a chain of registers stage by stage, not as the sum of all of them', () => {
    // Five SR latches (two NORs each) in a row: each one sets from the previous one.
    const parts: Circuit['parts'] = [{ id: 'r', type: 'switch', x: 0, y: 0 }, { id: 'first', type: 'switch', x: 0, y: 0 }];
    const wires: Circuit['wires'] = [];
    let previous = { part: 'first', pin: 0 };
    for (let k = 0; k < 5; k++) {
      parts.push({ id: `a${k}`, type: 'nor', x: 0, y: 0 }, { id: `b${k}`, type: 'nor', x: 0, y: 0 });
      // a = NOR(reset, b), b = NOR(set, a)
      wires.push(
        { id: `w${k}1`, from: { part: 'r', pin: 0 }, to: { part: `a${k}`, pin: 0 } },
        { id: `w${k}2`, from: { part: `b${k}`, pin: 0 }, to: { part: `a${k}`, pin: 1 } },
        { id: `w${k}3`, from: previous, to: { part: `b${k}`, pin: 0 } },
        { id: `w${k}4`, from: { part: `a${k}`, pin: 0 }, to: { part: `b${k}`, pin: 1 } },
      );
      previous = { part: `a${k}`, pin: 0 };
    }
    parts.push({ id: 'l', type: 'led', x: 0, y: 0 });
    wires.push({ id: 'out', from: previous, to: { part: 'l', pin: 0 } });
    const sim = new Simulator({ parts, wires }, () => undefined);
    sim.setGateDelay(10, 0);
    // One stage is about two gates inside and one to get in: far less than the ten gates of the whole chain.
    expect(sim.longestPath()).toBeLessThanOrEqual(40);
    expect(sim.longestPath()).toBeGreaterThanOrEqual(20);
  });
  it('warns when half a period is shorter than the slowest path, and only then', () => {
    // The clock of the example waits for the circuit by itself: this one does not.
    const fixed = structuredClone(find('ex-cpu')!.circuit);
    delete fixed.parts.find((p) => p.type === 'clock')!.paced;
    const slow = new Simulator(fixed, find);
    slow.setGateDelay(20, 0.1);
    slow.setFrequency(4);
    expect(slow.tooFast()).not.toBeNull();
    const fine = new Simulator(fixed, find);
    fine.setGateDelay(1, 0.1);
    fine.setFrequency(1);
    expect(fine.tooFast()).toBeNull();
  });
  it('does not warn about a circuit without a clock', () => {
    const sim = new Simulator(find('ex-full-adder')!.circuit, find);
    sim.setGateDelay(1000, 0);
    expect(sim.tooFast()).toBeNull();
  });
});

describe('bus', () => {
  const find = (id: string) => EXAMPLES.find((e) => e.id === id);
  const parts = (...list: [string, string, number][]) => list.map(([id, type, x]) => ({ id, type, x, y: 0 }) as Circuit['parts'][number]);
  it('joins output i of the left part to input i of the right one', () => {
    let n = 0;
    const circuit: Circuit = { parts: parts(['r', 'chip:ex-register-4', 400], ['a', 'chip:ex-adder-4', 0]), wires: [] };
    const made = busWires(circuit, find, ['r', 'a'], () => `w${n++}`)!;
    expect(made.from).toBe('a');
    expect(made.to).toBe('r');
    expect(made.wires).toHaveLength(5);
    expect(made.wires[2]).toMatchObject({ from: { part: 'a', pin: 2 }, to: { part: 'r', pin: 2 } });
  });
  it('uses the shorter side when the pins do not match', () => {
    const circuit: Circuit = { parts: parts(['h', 'chip:ex-half-adder', 0], ['r', 'chip:ex-register-4', 300]), wires: [] };
    expect(busWires(circuit, find, ['h', 'r'], () => 'w')!.wires).toHaveLength(2);
  });
  it('joins the digital pins of a board to a chip, and leaves parts without pins out', () => {
    const circuit: Circuit = { parts: parts(['u', 'arduino', 0], ['r', 'chip:ex-register-4', 300], ['n', 'note', 600]), wires: [] };
    const made = busWires(circuit, find, ['u', 'r'], () => 'w')!;
    expect(made.from).toBe('u');
    expect(made.wires).toHaveLength(5);
    expect(busWires(circuit, find, ['r', 'u'], () => 'w')).not.toBeNull();
    expect(busWires(circuit, find, ['r', 'n'], () => 'w')).toBeNull();
  });
  it('joins a board to a board by the real order of the pins: D2 to D2, D8 to D8', () => {
    const circuit: Circuit = { parts: parts(['a', 'arduino', 0], ['b', 'arduino', 400]), wires: [] };
    const made = busWires(circuit, find, ['a', 'b'], () => 'w')!;
    const names = (side: 'inputs' | 'outputs', key: 'from' | 'to') =>
      made.wires.map((w) => `D${UNO[side][w[key].pin]}`);
    expect(made.wires).toHaveLength(12);
    expect(names('outputs', 'from')).toEqual(names('inputs', 'to'));
    expect(names('outputs', 'from')[0]).toBe('D2');
  });
});

describe('bus trunk', () => {
  it('runs from the first pin to the last one', () => {
    expect(trunkOf([{ x: 5, y: 40 }, { x: 5, y: 10 }, { x: 5, y: 25 }])).toEqual([{ x: 5, y: 10 }, { x: 5, y: 40 }]);
  });
  it('is nothing for one pin', () => {
    expect(trunkOf([{ x: 5, y: 10 }])).toBeNull();
    expect(trunkOf([{ x: 5, y: 10 }, { x: 5, y: 10 }])).toBeNull();
  });
});

describe('challenges with a broken circuit', () => {
  const fix = (id: string) => CHALLENGES.find((c) => c.id === id)!;
  const rewire = (circuit: Circuit, wire: string, from: string) => {
    circuit.wires.find((w) => w.id === wire)!.from.part = from;
  };
  it('each one starts out wrong', () => {
    for (const id of ['fix-half-adder', 'fix-full-adder', 'fix-mux', 'fix-d-latch', 'fix-d-flip-flop']) {
      expect(check(fix(id), fix(id).start!, () => undefined)).toMatchObject({ ok: false, problem: 'wrong' });
    }
  });
  it('changing the wrong gate fixes the half adder and the full adder', () => {
    const half = structuredClone(fix('fix-half-adder').start!);
    half.parts.find((p) => p.id === 'sum')!.type = 'xor';
    expect(check(fix('fix-half-adder'), half, () => undefined)).toEqual({ ok: true });
    const full = structuredClone(fix('fix-full-adder').start!);
    full.parts.find((p) => p.id === 'c')!.type = 'or';
    expect(check(fix('fix-full-adder'), full, () => undefined)).toEqual({ ok: true });
  });
  it('a wire to the right place fixes the D latch and the D flip-flop', () => {
    const latch = structuredClone(fix('fix-d-latch').start!);
    rewire(latch, 'n2.1', 'E');
    expect(check(fix('fix-d-latch'), latch, () => undefined)).toEqual({ ok: true });
    const flipFlop = structuredClone(fix('fix-d-flip-flop').start!);
    rewire(flipFlop, 'm1.1', 'nclk');
    rewire(flipFlop, 'm2.1', 'nclk');
    expect(check(fix('fix-d-flip-flop'), flipFlop, () => undefined)).toEqual({ ok: true });
  });
  it('swapping the two wires fixes the multiplexer', () => {
    const mux = structuredClone(fix('fix-mux').start!);
    rewire(mux, 'a.1', 'n');
    rewire(mux, 'b.1', 'S');
    expect(check(fix('fix-mux'), mux, () => undefined)).toEqual({ ok: true });
  });
});

describe.skipIf(!hasCompiler())('Raspberry Pi Pico PWM', () => {
  it('analogWrite gives the duty cycle asked for', async () => {
    const result = await compile('void setup(){ analogWrite(25, 64); analogWrite(15, 192);} void loop(){ delay(1000); }', 'pico');
    // Without the Pico core installed there is nothing to compile with: not a failure of the emulator.
    if (!('bin' in result)) return;
    const code = wordsOf(Uint8Array.from(atob(result.bin), (c) => c.charCodeAt(0)));
    const sim = new Simulator({
      parts: [{ id: 'u', type: 'pico', x: 0, y: 0, program: 'custom', code }, { id: 'a', type: 'led', x: 0, y: 0 }, { id: 'b', type: 'led', x: 0, y: 0 }],
      // Pin 23 is GP25 (the light on the board) and pin 15 is GP15.
      wires: [{ id: '1', from: { part: 'u', pin: 23 }, to: { part: 'a', pin: 0 } }, { id: '2', from: { part: 'u', pin: 15 }, to: { part: 'b', pin: 0 } }],
    }, () => undefined);
    sim.advance(100);
    let a = 0;
    let b = 0;
    const samples = 2000;
    for (let i = 0; i < samples; i++) {
      sim.advance(0.05);
      a += sim.pin('a', 'i', 0);
      b += sim.pin('b', 'i', 0);
    }
    expect(a / samples).toBeCloseTo(0.25, 1);
    expect(b / samples).toBeCloseTo(0.75, 1);
  }, 120000);
});

describe('buzzer', () => {
  const circuit: Circuit = {
    parts: [{ id: 'c', type: 'clock', x: 0, y: 0 }, { id: 'z', type: 'buzzer', x: 0, y: 0 }],
    wires: [{ id: 'w', from: { part: 'c', pin: 0 }, to: { part: 'z', pin: 0 } }],
  };
  it('reads the pitch from the pulses and goes silent without them', () => {
    const sim = new Simulator(structuredClone(circuit), () => undefined);
    // The clock flips each half millisecond: a square wave of 1000 Hz.
    sim.setFrequency(1000);
    expect(sim.pitches().get('z')).toBe(0);
    sim.advance(20);
    expect(sim.pitches().get('z')).toBeCloseTo(1000, 0);
    sim.setFrequency(0.001);
    sim.advance(200);
    expect(sim.pitches().get('z')).toBe(0);
  });
  it('plays the melody of the example, each note close to its pitch (tone() rounds the timer)', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-buzzer')!;
    const sim = new Simulator(example.circuit, () => undefined);
    const heard: number[] = [];
    let last = 0;
    for (let ms = 0; ms < 3000; ms += 5) {
      sim.advance(5);
      const hertz = sim.pitches().get('b') ?? 0;
      if (hertz && !last) heard.push(hertz);
      last = hertz;
    }
    const wanted = [262, 294, 330, 349, 392, 349, 330, 294, 262];
    expect(heard.slice(0, 9).map(Math.round)).toHaveLength(9);
    heard.slice(0, 9).forEach((hertz, i) => expect(Math.abs(hertz / wanted[i] - 1)).toBeLessThan(0.02));
  }, 60000);
});

describe('OLED screen', () => {
  const send = (oled: Oled, bytes: number[]) => {
    oled.start();
    expect(bytes.every((b) => oled.write(b))).toBe(true);
    oled.stop();
  };
  const pixel = (oled: Oled, x: number, y: number) => (oled.bitmap()[y * 16 + (x >> 3)] >> (7 - (x & 7))) & 1;

  it('shows nothing until it is turned on', () => {
    const oled = new Oled();
    send(oled, [0x40, 0xff]);
    expect(oled.bitmap().every((b) => b === 0)).toBe(true);
    send(oled, [0x00, 0xaf]);
    expect(oled.bitmap().some((b) => b !== 0)).toBe(true);
  });
  it('writes a column of 8 dots at the page and column it was sent to, upright with both flips', () => {
    const oled = new Oled();
    // on, flips like the libraries, page 2, column 5; then one data byte with its two lowest dots lit
    send(oled, [0x00, 0xaf, 0xa1, 0xc8, 0xb2, 0x05, 0x10]);
    send(oled, [0x40, 0b11]);
    expect(pixel(oled, 5, 16)).toBe(1);
    expect(pixel(oled, 5, 17)).toBe(1);
    expect(pixel(oled, 5, 18)).toBe(0);
    expect(pixel(oled, 6, 16)).toBe(0);
  });
  it('a 64 by 48 module shows the middle 64 columns of the memory', () => {
    const oled = new Oled(48);
    expect(oled.rows).toBe(48);
    expect(oled.bitmap().length).toBe(48 * 16);
    // Column 32 of the memory is the first one shown; page 5 is the last page.
    send(oled, [0x00, 0xaf, 0xa1, 0xc8, 0xb5, 0x00, 0x12]);
    send(oled, [0x40, 0b1]);
    expect(pixel(oled, 0, 40)).toBe(1);
    // A page the module does not have is ignored.
    send(oled, [0x00, 0xb6, 0x00, 0x12]);
    send(oled, [0x40, 0xff]);
    expect(oled.bitmap().filter((b) => b).length).toBe(1);
  });
  it('an SH1106 shows the memory from its third column and has no addressing modes', () => {
    const oled = new Oled(64, 'sh1106');
    // Page 0, column 2 (what libraries for the SH1106 write first), one data byte; and a mode command that it does not know.
    send(oled, [0x00, 0xaf, 0xa1, 0xc8, 0x20, 0x00, 0xb0, 0x02, 0x10]);
    send(oled, [0x40, 0b1]);
    expect(pixel(oled, 0, 0)).toBe(1);
    expect(pixel(oled, 2, 0)).toBe(0);
    // The same bytes on an SSD1306 land two columns further.
    const ssd = new Oled();
    send(ssd, [0x00, 0xaf, 0xa1, 0xc8, 0xb0, 0x02, 0x10]);
    send(ssd, [0x40, 0b1]);
    expect(pixel(ssd, 2, 0)).toBe(1);
    // The last column of memory is out of sight, and page mode wraps after column 131.
    send(oled, [0x00, 0xb1, 0x00, 0x10]);
    send(oled, Array.from({ length: 133 }, (_, i) => (i === 0 ? 0x40 : 0xff)));
    expect(pixel(oled, 127, 8)).toBe(1);
  });
  it('turns the picture around without the flips, as a real module does', () => {
    const oled = new Oled();
    send(oled, [0x00, 0xaf]);
    send(oled, [0x40, 0b1]);
    expect(pixel(oled, 127, 63)).toBe(1);
  });
  it('takes a control byte before each byte when the continuation bit is set', () => {
    const oled = new Oled();
    send(oled, [0x80, 0xaf, 0x80, 0xa1, 0x80, 0xc8, 0xc0, 0b1, 0xc0, 0b1]);
    expect(pixel(oled, 0, 0)).toBe(1);
    expect(pixel(oled, 1, 0)).toBe(1);
  });
  it('shifts the picture down with the display offset, wrapping around', () => {
    const oled = new Oled();
    send(oled, [0x00, 0xaf, 0xa1, 0xc8]);
    send(oled, [0x40, 0b1]);
    expect(pixel(oled, 0, 0)).toBe(1);
    send(oled, [0x00, 0xd3, 3]);
    expect(pixel(oled, 0, 0)).toBe(0);
    expect(pixel(oled, 0, 3)).toBe(1);
    send(oled, [0x00, 0xd3, 63]);
    expect(pixel(oled, 0, 63)).toBe(1);
  });
  it('scrolls by itself between the activate and deactivate commands', () => {
    let now = 0;
    const oled = new Oled();
    oled.timeOf = () => now;
    send(oled, [0x00, 0xaf, 0xa1, 0xc8]);
    send(oled, [0x40, 0b1]);
    // Right, pages 0 to 7, every 5 frames (about 48 ms); nothing moves until it is activated.
    send(oled, [0x00, 0x26, 0, 0, 0, 7, 0, 0xff]);
    now = 100;
    expect(pixel(oled, 0, 0)).toBe(1);
    const before = oled.version;
    send(oled, [0x00, 0x2f]);
    now = 100 + 50;
    expect(pixel(oled, 0, 0)).toBe(0);
    expect(pixel(oled, 1, 0)).toBe(1);
    expect(oled.version).toBeGreaterThan(before);
    now = 100 + 5 * 48.5;
    expect(pixel(oled, 5, 0)).toBe(1);
    // It stops, and the picture is where it was written.
    send(oled, [0x00, 0x2e]);
    expect(pixel(oled, 0, 0)).toBe(1);
    expect(pixel(oled, 5, 0)).toBe(0);
  });
  it('scrolls to the left, wrapping to the other side, and only the pages asked for', () => {
    let now = 0;
    const oled = new Oled();
    oled.timeOf = () => now;
    send(oled, [0x00, 0xaf, 0xa1, 0xc8]);
    send(oled, [0x40, 0b1]);
    send(oled, [0x00, 0xb1, 0x00, 0x10]);
    send(oled, [0x40, 0b1]);
    // Left, page 0 only.
    send(oled, [0x00, 0x27, 0, 0, 0, 0, 0, 0xff, 0x2f]);
    now = 50;
    expect(pixel(oled, 127, 0)).toBe(1);
    expect(pixel(oled, 0, 0)).toBe(0);
    // Page 1 stays where it is.
    expect(pixel(oled, 0, 8)).toBe(1);
  });
  it('takes the arguments of a command from the messages that follow, as the usual libraries send them', () => {
    let now = 0;
    const oled = new Oled();
    oled.timeOf = () => now;
    send(oled, [0x00, 0xaf, 0xa1, 0xc8]);
    send(oled, [0x40, 0b1]);
    // Every byte of the scroll command in a message of its own.
    for (const byte of [0x26, 0, 0, 0, 7, 0, 0xff, 0x2f]) send(oled, [0x00, byte]);
    now = 50;
    expect(pixel(oled, 0, 0)).toBe(0);
    expect(pixel(oled, 1, 0)).toBe(1);
  });
  it('scrolls from the sketch of the example, which sends each byte of a command on its own', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-oled-scroll')!;
    const sim = new Simulator(structuredClone(example.circuit), () => undefined);
    const lit = (b: number[]) => b.reduce((sum, byte) => sum + byte.toString(2).replace(/0/g, '').length, 0);
    sim.advance(1500);
    const still = [...sim.screen('d')!.bits];
    sim.advance(2000);
    const moving = [...sim.screen('d')!.bits];
    // The picture was drawn once (a frame, a wave and a block), and it moves sideways without losing a dot.
    expect(lit(still)).toBeGreaterThan(400);
    expect(moving).not.toEqual(still);
    expect(lit(moving)).toBe(lit(still));
  }, 120000);
  it('scrolls the 64×48 module over the 128 columns of its memory, not over the 64 it shows', () => {
    let now = 0;
    const oled = new Oled(48);
    oled.timeOf = () => now;
    send(oled, [0x00, 0xaf, 0xa1, 0xc8]);
    // One dot at column 100 of the memory, which the module does not show (it shows columns 32 to 95).
    send(oled, [0x00, 0xb0, 0x04, 0x16]);
    send(oled, [0x40, 0b1]);
    expect(oled.bitmap().some((byte) => byte !== 0)).toBe(false);
    // Left, one column at each step of 5 frames: after 5 steps it is at column 95 of the memory, the last one on the screen.
    send(oled, [0x00, 0x27, 0, 0, 0, 5, 0, 0xff, 0x2f]);
    now = 5 * 48.5;
    expect(pixel(oled, 63, 0)).toBe(1);
    // What leaves on the left of the memory comes back on its right: after 150 steps the dot is at column 78, which is x = 46.
    now = 150.5 * 5 * (1000 / 104);
    expect(pixel(oled, 46, 0)).toBe(1);
  });
  it('goes back to the column where a read-modify-write began, and takes the DC-DC argument, on the SH1106', () => {
    const oled = new Oled(64, 'sh1106');
    send(oled, [0x00, 0xaf, 0xa1, 0xc8, 0xb0, 0x02, 0x10]);
    // DC-DC control with its argument (0x8B): the argument must not be taken for a command (0x0B would move the column).
    send(oled, [0x00, 0xad, 0x0b]);
    send(oled, [0x00, 0xe0]);
    send(oled, [0x40, 0b1, 0b1, 0b1]);
    send(oled, [0x00, 0xee]);
    send(oled, [0x40, 0b11]);
    // The three bytes of the sequence were written at columns 2 to 4 of memory (0 to 2 on the screen), and the next one went back to column 2.
    expect([pixel(oled, 0, 0), pixel(oled, 1, 0), pixel(oled, 2, 0)]).toEqual([1, 1, 1]);
    expect(pixel(oled, 0, 1)).toBe(1);
    expect(pixel(oled, 1, 1)).toBe(0);
  });
  it('ignores every command but the unlock while an SSD1309 is locked', () => {
    const oled = new Oled(64, 'ssd1309');
    send(oled, [0x00, 0xaf, 0xa1, 0xc8, 0xb0, 0x00, 0x10]);
    send(oled, [0x00, 0xfd, 0x16]);
    // Locked (SSD1309 datasheet, Table 9-1 note 1 and section 10.22): commands and memory access are both refused.
    send(oled, [0x00, 0x05]);
    send(oled, [0x40, 0b1]);
    expect(pixel(oled, 0, 0)).toBe(0);
    send(oled, [0x00, 0xfd, 0x12, 0xb0, 0x05, 0x10]);
    send(oled, [0x40, 0b1]);
    expect(pixel(oled, 5, 0)).toBe(1);
    expect(pixel(oled, 1, 0)).toBe(0);
  });
  it('shows the memory of an SSD1305 from its fifth column and takes the arguments of its extra commands', () => {
    const oled = new Oled(64, 'ssd1305');
    send(oled, [0x00, 0xaf, 0xa1, 0xc8, 0xb0, 0x04, 0x10]);
    // Brightness of the banks, the look-up table and the area color, each with its arguments.
    send(oled, [0x00, 0x82, 0x7f, 0x91, 0x3f, 0x3f, 0x3f, 0x3f, 0xd8, 0x00]);
    send(oled, [0x40, 0b1]);
    expect(pixel(oled, 0, 0)).toBe(1);
    expect(oled.bitmap().length).toBe(64 * 16);
  });
  it('keeps the 132 columns of an SSD1305 in horizontal mode, as U8g2 writes a page of 128 bytes from column 4', () => {
    const oled = new Oled(32, 'ssd1305');
    send(oled, [0x00, 0xaf, 0xa1, 0xc8, 0x20, 0x00, 0xb0, 0x10, 0x04]);
    send(oled, [0x40, ...new Array(127).fill(0), 0b1]);
    // The last byte of the page is the last column shown, not the start of the next page.
    expect(pixel(oled, 127, 0)).toBe(1);
  });
  it('scrolls up and sideways at once, with a vertical area', () => {
    let now = 0;
    const oled = new Oled();
    oled.timeOf = () => now;
    send(oled, [0x00, 0xaf, 0xa1, 0xc8]);
    send(oled, [0x40, 0b1]);
    // Vertical and right, one row up at each step.
    send(oled, [0x00, 0x29, 0, 0, 0, 7, 1, 0x2f]);
    now = 50;
    // The top row went up out of the screen and came back at the bottom, one column to the right.
    expect(pixel(oled, 1, 63)).toBe(1);
    expect(pixel(oled, 0, 0)).toBe(0);
  });
  it('takes the argument bytes of the SSD1305 commands as the datasheet counts them (rev. 2.1, Table 9-1)', () => {
    const oled = new Oled(64, 'ssd1305');
    // The contrast resets to 80h there (7Fh on the SSD1306).
    expect(oled.contrast).toBe(0x80);
    expect(new Oled().contrast).toBe(0x7f);
    send(oled, [0x00, 0xac, 0xa1, 0xc8, 0xb0, 0x04, 0x10]);
    send(oled, [0x40, 0b1]);
    // 0xAC is the display on in dim mode.
    expect(pixel(oled, 0, 0)).toBe(1);
    // The dim mode setting (0xAB) has three bytes, the bank colors (0x92, 0x93) four: the inverse command after them still works.
    send(oled, [0x00, 0xab, 0x00, 0x80, 0x80, 0x92, 1, 2, 3, 4, 0x93, 1, 2, 3, 4, 0xad, 0x8e, 0xa7]);
    expect(pixel(oled, 0, 0)).toBe(0);
    expect(pixel(oled, 1, 0)).toBe(1);
  });
  it('takes the GPIO command (0xDC) of the SSD1309 with one argument', () => {
    const oled = new Oled(64, 'ssd1309');
    send(oled, [0x00, 0xaf, 0xa1, 0xc8, 0xdc, 0x00, 0xa7]);
    send(oled, [0x40, 0b1]);
    expect(pixel(oled, 0, 0)).toBe(0);
    expect(pixel(oled, 1, 0)).toBe(1);
  });
  it('scrolls an SSD1305 sideways by the number of columns the command says, with its four bytes and its own speed table', () => {
    let now = 0;
    const oled = new Oled(64, 'ssd1305');
    oled.timeOf = () => now;
    send(oled, [0x00, 0xaf, 0xa1, 0xc8, 0xb0, 0x04, 0x10]);
    send(oled, [0x40, 0b1]);
    // Right, 2 columns a step, pages 0 to 7, interval code 000b = 6 frames; the activate command comes right after the fourth byte.
    send(oled, [0x00, 0x26, 2, 0, 0, 7, 0x2f]);
    now = 6 * (1000 / 104) * 1.1;
    expect(pixel(oled, 2, 0)).toBe(1);
    expect(pixel(oled, 0, 0)).toBe(0);
    // The scroll runs over the 132 columns of the memory, not 128: after 66 steps of 2 columns it is back where it started.
    now = 66 * 6 * (1000 / 104) * 1.01;
    expect(pixel(oled, 0, 0)).toBe(1);
  });
  it('has the scroll speeds of each controller (SSD1306: code 100b is 3 frames, SSD1309: 2 frames)', () => {
    const run = (controller: 'ssd1306' | 'ssd1309') => {
      let now = 0;
      const oled = new Oled(64, controller);
      oled.timeOf = () => now;
      send(oled, [0x00, 0xaf, 0xa1, 0xc8]);
      send(oled, [0x40, 0b1]);
      send(oled, [0x00, 0x26, 0, 0, 4, 7, ...(controller === 'ssd1309' ? [0, 0, 127] : [0, 0xff]), 0x2f]);
      now = 2.5 * (1000 / 104);
      return pixel(oled, 1, 0);
    };
    expect(run('ssd1306')).toBe(0);
    expect(run('ssd1309')).toBe(1);
  });
  it('scrolls only the column window of an SSD1309 and moves the memory with the content scroll (0x2C and 0x2D)', () => {
    let now = 0;
    const oled = new Oled(64, 'ssd1309');
    oled.timeOf = () => now;
    send(oled, [0x00, 0xaf, 0xa1, 0xc8]);
    // Columns 0 to 3 hold 1, 2, 4, 8 and column 10 holds 1.
    send(oled, [0x40, 1, 2, 4, 8, 0, 0, 0, 0, 0, 0, 1]);
    // Right, one frame a step, window of columns 0 to 3.
    send(oled, [0x00, 0x26, 0, 0, 7, 7, 0, 0, 3, 0x2f]);
    now = 1.2 * (1000 / 104);
    expect(pixel(oled, 1, 0)).toBe(1);
    expect(pixel(oled, 10, 0)).toBe(1);
    expect(pixel(oled, 0, 3)).toBe(1);
    // Four steps bring the window back, and the column outside never moved.
    now = 4.2 * (1000 / 104);
    expect(pixel(oled, 0, 0)).toBe(1);
    send(oled, [0x00, 0x2e]);
    // The content scroll moves the memory itself one column to the left in the window: column 0 now holds what column 1 did.
    send(oled, [0x00, 0x2d, 0, 0, 1, 7, 0, 0, 3]);
    expect(pixel(oled, 0, 0)).toBe(0);
    expect(pixel(oled, 0, 1)).toBe(1);
    expect(pixel(oled, 2, 3)).toBe(1);
    expect(pixel(oled, 10, 0)).toBe(1);
  });
  it('has a 128×32 version with half the rows: the picture wraps at 32 and the other pages are ignored', () => {
    const oled = new Oled(32);
    expect(oled.bitmap().length).toBe(32 * 16);
    send(oled, [0x00, 0xaf, 0xa1, 0xc8]);
    send(oled, [0x40, 0b1]);
    // Page 3 is the last one; page 4 does not exist and writing to it changes nothing.
    send(oled, [0x00, 0xb3, 0x00, 0x10]);
    send(oled, [0x40, 0b1]);
    send(oled, [0x00, 0xb4, 0x00, 0x10]);
    send(oled, [0x40, 0xff]);
    const lit = [...oled.bitmap()].reduce((sum, byte) => sum + byte.toString(2).replace(/0/g, '').length, 0);
    expect(lit).toBe(2);
    expect(pixel(oled, 0, 0)).toBe(1);
    expect(pixel(oled, 0, 24)).toBe(1);
    // The offset wraps at the bottom of the shorter screen.
    send(oled, [0x00, 0xd3, 31]);
    expect(pixel(oled, 0, 31)).toBe(1);
    expect(pixel(oled, 0, 23)).toBe(1);
  });
  it('follows the horizontal addressing mode and the inverse command', () => {
    const oled = new Oled();
    // horizontal mode, columns 0 to 1, pages 0 to 1: the third byte starts the second page
    send(oled, [0x00, 0xaf, 0xa1, 0xc8, 0x20, 0x00, 0x21, 0x00, 0x01, 0x22, 0x00, 0x01]);
    send(oled, [0x40, 1, 1, 1]);
    expect(pixel(oled, 0, 8)).toBe(1);
    expect(pixel(oled, 0, 0)).toBe(1);
    send(oled, [0x00, 0xa7]);
    expect(pixel(oled, 0, 0)).toBe(0);
    expect(pixel(oled, 50, 50)).toBe(1);
  });
  it('is reached by the program of the Pico through its I²C bus', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-pico-oled')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(700);
    const lit = [...sim.screen('d')!.bits].reduce((sum, byte) => sum + byte.toString(2).replace(/0/g, '').length, 0);
    // "MICRO LAB" and the rest of the text: a few hundred dots, in the top rows.
    expect(lit).toBeGreaterThan(200);
    expect([...sim.screen('d')!.bits.slice(0, 16 * 8)].some((byte) => byte !== 0)).toBe(true);
  }, 60000);
  it('lets a program light single dots and move one around', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-oled-pixels')!;
    const sim = new Simulator(example.circuit, () => undefined);
    const bits = () => [...sim.screen('d')!.bits];
    const lit = (b: number[]) => b.reduce((sum, byte) => sum + byte.toString(2).replace(/0/g, '').length, 0);
    sim.advance(2500);
    const first = bits();
    // The frame alone is 2 * 128 + 2 * 62 dots, and the wave adds more.
    expect(lit(first)).toBeGreaterThan(380);
    sim.advance(400);
    const second = bits();
    // The bouncing dot moved: the picture changed but it has the same number of dots.
    expect(second).not.toEqual(first);
    expect(Math.abs(lit(second) - lit(first))).toBeLessThanOrEqual(1);
  }, 120000);
  it('plays Breakout: the paddle follows the game pad, Start pauses, the ball breaks bricks and a missed ball costs a life', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-breakout')!;
    const sim = new Simulator(structuredClone(example.circuit), () => undefined);
    const bits = () => [...sim.screen('d')!.bits];
    const lit = (b: number[]) => b.reduce((sum, byte) => sum + byte.toString(2).replace(/0/g, '').length, 0);
    const row = (b: number[], y: number) => b.slice(y * 16, y * 16 + 16).join();
    sim.advance(1500);
    const start = bits();
    // 5 rows of 16 bricks of 7 by 3 dots, a paddle of 20 by 2 and the ball of 2 by 2.
    expect(lit(start)).toBe(80 * 21 + 40 + 4);
    expect([1, 2, 3].map((n) => sim.pin(`L${n}`, 'i', 0))).toEqual([1, 1, 1]);
    const [RIGHT, START, B, A] = [1 << 2, 1 << 4, 1 << 5, 1 << 6];
    const tap = (keys: number) => {
      sim.press('k', keys);
      sim.advance(100);
      sim.press('k', 0);
      sim.advance(100);
    };
    // The leftmost dot of the paddle: B makes it go further in the same time.
    const paddle = () => Array.from({ length: 128 }, (_, x) => x).find((x) => bits()[60 * 16 + (x >> 3)] & (128 >> (x & 7)))!;
    const home = paddle();
    tap(RIGHT);
    const slow = paddle() - home;
    tap(RIGHT | B);
    expect(slow).toBeGreaterThan(0);
    expect(paddle() - home - slow).toBeGreaterThan(slow);
    tap(START);
    const paused = paddle();
    tap(RIGHT);
    expect(paddle()).toBe(paused);
    tap(START);
    sim.advance(100);
    expect(row(bits(), 60)).not.toBe(row(start, 60));
    // The ball goes up from the middle and breaks a brick before it comes back.
    tap(A);
    sim.advance(1800);
    expect(lit(bits())).toBeLessThan(80 * 21 + 40 + 4);
    // Nobody moves the paddle, so the ball is missed sooner or later: one light goes out.
    sim.advance(3000);
    expect([1, 2, 3].map((n) => sim.pin(`L${n}`, 'i', 0))).toEqual([1, 1, 0]);
  }, 120000);
  it('draws the single dots on the small 128×32 screen', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-oled-small')!;
    const sim = new Simulator(example.circuit, () => undefined);
    const bits = () => [...sim.screen('d')!.bits];
    const lit = (b: number[]) => b.reduce((sum, byte) => sum + byte.toString(2).replace(/0/g, '').length, 0);
    sim.advance(2500);
    const first = bits();
    // Only 32 rows of 16 bytes; the frame alone is 2 * 128 + 2 * 30 dots, and the wave adds more.
    expect(first.length).toBe(32 * 16);
    expect(lit(first)).toBeGreaterThan(330);
    sim.advance(400);
    const second = bits();
    expect(second).not.toEqual(first);
    expect(Math.abs(lit(second) - lit(first))).toBeLessThanOrEqual(1);
  }, 120000);
  it('draws on the 64×48 and the SH1106 screens with the offsets of their columns', () => {
    for (const [id, length, columns] of [['ex-oled-64x48', 48 * 16, 64], ['ex-oled-sh1106', 64 * 16, 128]] as const) {
      const sim = new Simulator(EXAMPLES.find((e) => e.id === id)!.circuit, () => undefined);
      sim.advance(2500);
      const bits = [...sim.screen('d')!.bits];
      const pixel = (x: number, y: number) => (bits[y * 16 + (x >> 3)] >> (7 - (x & 7))) & 1;
      expect(bits.length).toBe(length);
      // The frame is whole: its four corners are on the screen, so the offset of the columns is the right one.
      const last = length / 16 - 1;
      expect([pixel(0, 0), pixel(columns - 1, 0), pixel(0, last), pixel(columns - 1, last)]).toEqual([1, 1, 1, 1]);
    }
  }, 120000);
  it('is reached by the program of the Arduino through TWI', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-oled')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(1500);
    const lit = [...sim.screen('d')!.bits].reduce((sum, byte) => sum + byte.toString(2).replace(/0/g, '').length, 0);
    expect(lit).toBeGreaterThan(200);
  }, 60000);
});

describe('delay by kind of gate', () => {
  it('makes an inverter answer sooner when the delays go by kind', () => {
    const circuit: Circuit = {
      parts: [{ id: 's', type: 'switch', x: 0, y: 0, on: true }, { id: 'n', type: 'not', x: 10, y: 0 }, { id: 'l', type: 'led', x: 20, y: 0 }],
      wires: [{ id: '1', from: { part: 's', pin: 0 }, to: { part: 'n', pin: 0 } }, { id: '2', from: { part: 'n', pin: 0 }, to: { part: 'l', pin: 0 } }],
    };
    // How long the light takes to follow the inverter after the switch is turned off (the inverter goes 0 -> 1).
    const wait = (byKind: boolean) => {
      const sim = new Simulator(structuredClone(circuit), () => undefined);
      sim.setGateDelay(100, 0, byKind);
      sim.advance(500);
      sim.setSource('s', false);
      for (let t = 0; t < 400; t += 5) {
        sim.advance(5);
        if (sim.pin('l', 'i', 0) === 1) return t + 5;
      }
      return Infinity;
    };
    expect(wait(false)).toBeGreaterThanOrEqual(95);
    expect(wait(true)).toBeLessThanOrEqual(55);
  });
});

describe('OLED on SPI', () => {
  it('shows what the Arduino draws through SPI, with DC telling commands from data', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-oled-spi')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(1500);
    const bits = sim.screen('d')!.bits;
    const lit = [...bits].reduce((n, byte) => n + byte.toString(2).replace(/0/g, '').length, 0);
    expect(lit).toBeGreaterThan(200);
  });
  it('shows what the Pico draws through SPI, with a pulse on RES first', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-pico-oled-spi')!;
    const sim = new Simulator(example.circuit, () => undefined);
    // The sketch pulses RES (GP21) low at the start: the screen was reset, and then it listens.
    let low = 0;
    sim.advance(1500, () => {
      if (!sim.pin('u', 'o', 21)) low++;
    });
    expect(low).toBeGreaterThan(0);
    const lit = [...sim.screen('d')!.bits].reduce((n, byte) => n + byte.toString(2).replace(/0/g, '').length, 0);
    expect(lit).toBeGreaterThan(200);
  });
  it('resets when RES goes low, listens only while it is high, and takes an unwired RES as high', () => {
    const screen = new OledSpi();
    // Nothing wired to RES: the level list has only four, as before there was a pin.
    screen.step([0, 0, 0, 0]);
    expect(screen.selected()).toBe(true);
    screen.screen.sendCommand(0xaf);
    screen.screen.sendCommand(0xa7);
    expect(screen.screen.bitmap().length).toBe(64 * 16);
    // RES low: the controller goes back to its defaults (display off, not inverted) and does not listen.
    screen.step([0, 0, 0, 0, 0]);
    expect(screen.selected()).toBe(false);
    screen.step([0, 0, 0, 0, 1]);
    expect(screen.selected()).toBe(true);
    expect([...screen.screen.bitmap()].every((byte) => byte === 0)).toBe(true);
  });
});

describe('OLED contrast and start line', () => {
  it('keeps the contrast it is told and moves the picture up with the start line', () => {
    const oled = new Oled();
    const send = (bytes: number[], data = false) => {
      oled.start();
      oled.write(data ? 0x40 : 0x00);
      for (const byte of bytes) oled.write(byte);
      oled.stop();
    };
    send([0xaf, 0xc8, 0xa1]); // on, with both flips as the libraries send
    send([0x81, 0x30]);
    expect(oled.contrast).toBe(0x30);
    // One lit pixel in the top row (bit 0 of the first byte of page 0), then the start line moves memory row 1 to the top.
    send([0x21, 0, 127, 0x22, 0, 7]);
    send([0x01, 0x02], true);
    const rows = () => [...Array(64).keys()].filter((y) => oled.bitmap().slice(y * 16, y * 16 + 16).some((byte) => byte !== 0));
    expect(rows()).toEqual([0, 1]);
    send([0x41]);
    // The pixel of memory row 1 is now at the top, and the one of row 0 has gone round to the bottom.
    expect(rows()).toEqual([0, 63]);
  });
});

describe('I²C temperature sensor registers', () => {
  it('keeps the configuration and the limits, which are read back, and the pointer stays between reads', () => {
    const sensor = new Thermometer();
    const bus = new I2cBus();
    bus.set([sensor]);
    const read = (register: number | null, count: number) => {
      if (register !== null) {
        bus.connect(0x48, true);
        bus.write(register);
        bus.stop();
      }
      bus.connect(0x48, false);
      const bytes = Array.from({ length: count }, () => bus.read());
      bus.stop();
      return bytes;
    };
    // The limits start at 75 and 80 degrees, and the configuration at 0.
    expect(read(2, 2)).toEqual([75, 0]);
    expect(read(3, 2)).toEqual([80, 0]);
    expect(read(1, 1)).toEqual([0]);
    // Write Tos = 30.5 degrees and the configuration, in one transaction each.
    bus.connect(0x48, true);
    for (const byte of [3, 30, 0x80]) bus.write(byte);
    bus.stop();
    bus.connect(0x48, true);
    for (const byte of [1, 0x02]) bus.write(byte);
    bus.stop();
    expect(read(3, 2)).toEqual([30, 0x80]);
    expect(read(1, 1)).toEqual([2]);
    // The temperature is read-only: writing to it changes nothing, and the pointer stays where it was left.
    sensor.level = 1023;
    expect(read(0, 2)).toEqual([50, 0]);
    expect(read(null, 2)).toEqual([50, 0]);
  });
});

/** The clock reads this time from now on (a clock made alone has no circuit to ask). */
const at = (clock: RealTimeClock, time: number) => {
  clock.timeOf = () => time;
};

describe('I²C real-time clock', () => {
  it('is set by a write, counts by itself and is read back in BCD', () => {
    const clock = new RealTimeClock();
    const bus = new I2cBus();
    bus.set([clock]);
    at(clock, 1000);
    // Set 23:59:50, writing registers 0, 1 and 2 in one go.
    expect(bus.connect(0x68, true)).toBe(true);
    for (const byte of [0, 0x50, 0x59, 0x23]) expect(bus.write(byte)).toBe(true);
    bus.stop();
    const read = () => {
      bus.connect(0x68, true);
      bus.write(0);
      bus.connect(0x68, false);
      const bytes = [bus.read(), bus.read(), bus.read()];
      bus.stop();
      return bytes;
    };
    expect(read()).toEqual([0x50, 0x59, 0x23]);
    at(clock, 1000 + 9500);
    expect(read()).toEqual([0x59, 0x59, 0x23]);
    at(clock, 1000 + 10500);
    // Past midnight.
    expect(read()).toEqual([0x00, 0x00, 0x00]);
    expect(clock.text).toBe('00:00:00');
  });
  it('changes the date at midnight, with leap years and the end of the year', () => {
    const set = (bytes: number[]) => {
      const clock = new RealTimeClock();
      const bus = new I2cBus();
      bus.set([clock]);
      at(clock, 0);
      bus.connect(0x68, true);
      for (const byte of bytes) bus.write(byte);
      bus.stop();
      return { clock, bus };
    };
    const registers = (bus: I2cBus) => {
      bus.connect(0x68, true);
      bus.write(3);
      bus.connect(0x68, false);
      const bytes = [bus.read(), bus.read(), bus.read(), bus.read()];
      bus.stop();
      return bytes;
    };
    // 23:59:59 on Wednesday 28 February 2024, a leap year: the next day is the 29th, and then 1 March.
    const leap = set([0, 0x59, 0x59, 0x23, 3, 0x28, 0x02, 0x24]);
    at(leap.clock, 1000);
    expect(registers(leap.bus)).toEqual([4, 0x29, 0x02, 0x24]);
    at(leap.clock, 1000 + 86_400_000);
    expect(registers(leap.bus)).toEqual([5, 0x01, 0x03, 0x24]);
    // The last second of 1999 (a Friday) is followed by Saturday 1 January 2000, and the week starts again after 7.
    const year = set([0, 0x59, 0x59, 0x23, 7, 0x31, 0x12, 0x99]);
    at(year.clock, 1000);
    expect(registers(year.bus)).toEqual([1, 0x01, 0x01, 0x00]);
    expect(year.clock.date).toBe('2000-01-01');
    // A non-leap February ends on the 28th.
    const plain = set([0, 0x59, 0x59, 0x23, 1, 0x28, 0x02, 0x23]);
    at(plain.clock, 1000);
    expect(registers(plain.bus)).toEqual([2, 0x01, 0x03, 0x23]);
  });
  it('halts with the CH bit, keeps the 12-hour format and sets one field without touching the others', () => {
    const clock = new RealTimeClock();
    const bus = new I2cBus();
    bus.set([clock]);
    at(clock, 0);
    const put = (...bytes: number[]) => {
      bus.connect(0x68, true);
      for (const byte of bytes) bus.write(byte);
      bus.stop();
    };
    const read = (from = 0, count = 3) => {
      bus.connect(0x68, true);
      bus.write(from);
      bus.connect(0x68, false);
      const bytes = Array.from({ length: count }, () => bus.read());
      bus.stop();
      return bytes;
    };
    put(0, 0x30, 0x45, 0x15);
    // Writing only the minutes leaves the seconds and the hours running.
    at(clock, 5000);
    put(1, 0x10);
    expect(read()).toEqual([0x35, 0x10, 0x15]);
    // 12-hour format: 15:10 is 3 PM.
    put(2, 0x40 | 0x20 | 0x03);
    expect(read(2, 1)).toEqual([0x63]);
    expect(clock.text).toBe('15:10:35');
    put(2, 0x40 | 0x12);
    expect(clock.text).toBe('00:10:35');
    expect(read(2, 1)).toEqual([0x52]);
    // CH set: the time stops (and reads back with the bit), clear it and it goes on from where it stopped.
    put(0, 0x80 | 0x35);
    at(clock, 60_000);
    expect(read(0, 2)).toEqual([0x80 | 0x35, 0x10]);
    put(0, 0x35);
    at(clock, 63_000);
    expect(read(0, 1)).toEqual([0x38]);
  });
  it('has a control register: OUT sets the SQW pin, SQWE makes a wave of the chosen rate', () => {
    const clock = new RealTimeClock();
    const bus = new I2cBus();
    bus.set([clock]);
    at(clock, 0);
    const put = (...bytes: number[]) => {
      bus.connect(0x68, true);
      for (const byte of bytes) bus.write(byte);
      bus.stop();
    };
    expect(clock.level(0)).toBe(0);
    put(7, 0x80);
    expect(clock.level(0)).toBe(1);
    expect(clock.nextChange(0)).toBe(Infinity);
    // 1 Hz: high for half a second, then low.
    put(7, 0x10);
    expect([clock.level(100), clock.level(600), clock.level(1100)]).toEqual([1, 0, 1]);
    expect(clock.nextChange(100)).toBeCloseTo(500);
    expect(clock.nextChange(600)).toBeCloseTo(1000);
    // 4096 Hz is followed edge by edge, 32768 Hz is not.
    put(7, 0x11);
    expect(clock.nextChange(0)).toBeCloseTo(500 / 4096);
    put(7, 0x13);
    expect(clock.nextChange(0)).toBe(Infinity);
    // The register reads back.
    bus.connect(0x68, true);
    bus.write(7);
    bus.connect(0x68, false);
    expect(bus.read()).toBe(0x13);
  });
  it('puts the square wave on the SQW pin of the circuit', () => {
    const sim = new Simulator(
      {
        parts: [
          { id: 'c', type: 'rtc', x: 300, y: 0 },
          { id: 'l', type: 'led', x: 600, y: 0 },
        ],
        wires: [{ id: 'w', from: { part: 'c', pin: 0 }, to: { part: 'l', pin: 0 } }],
      },
      () => undefined,
    );
    const clock = (sim as unknown as { devices: Map<string, { device: RealTimeClock }> }).devices.get('c')!.device;
    clock.write(7);
    clock.write(0x10);
    sim.advance(10);
    const seen = new Set<number>();
    for (let t = 0; t < 12; t++) {
      sim.advance(250);
      seen.add(sim.pin('l', 'i', 0));
    }
    expect([...seen].sort()).toEqual([0, 1]);
  });
  it('is read by the Pico, which prints the date too and goes to the 29th of a leap February at midnight', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-pico-rtc')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(3000);
    expect(sim.serial('u')).toContain('2024-02-28 23:59:5');
    sim.advance(9000);
    expect(sim.serial('u')).toContain('2024-02-29 00:00:0');
  });
  it('is read by the Arduino, which prints the time and goes past midnight', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-rtc')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(13000);
    const text = sim.serial('u');
    expect(text).toContain('23:59:50');
    expect(text).toContain('23:59:59');
    expect(text).toContain('00:00:00');
    expect(sim.clockText('c')).toMatch(/^00:00:/);
  });
});

describe('empty I²C writes on the Pico', () => {
  it('finds the devices on the bus with the scanner, which probes by hand on the SIO pins', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-pico-scan')!;
    const sim = new Simulator(example.circuit, () => undefined);
    // The first lines can go out before the computer is listening; the scan repeats every two seconds.
    sim.advance(5000);
    const text = sim.serial('u');
    expect(text).toContain('Found 0x3C');
    expect(text).toContain('Found 0x48');
    expect(text).toContain('Found 0x68');
    expect(text).toContain('Done, 3 found');
  });
  it('writes what it found on the screen, one line for each device', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-pico-scan')!;
    /** The characters of 6 dots of a line of the screen that are not blank. */
    const letters = (sim: Simulator, page: number) => {
      const bits = sim.screen('d')!.bits!;
      const dark = (column: number) => Array.from({ length: 8 }, (_, y) => bits[(page * 8 + y) * 16 + (column >> 3)] & (0x80 >> (column & 7))).every((dot) => !dot);
      return Array.from({ length: 21 }, (_, i) => ([0, 1, 2, 3, 4].every((c) => dark(2 + i * 6 + c)) ? ' ' : '#')).join('').trimEnd();
    };
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(5000);
    expect([0, 1, 2, 3, 4, 5].map((page) => letters(sim, page))).toEqual(['# #####', '', '#### ####', '#### ####', '#### ######', '']);
    // Without the clock there is one line less, and without the screen it goes on by the serial line.
    const without = (id: string) => ({ parts: example.circuit.parts.filter((p) => p.id !== id), wires: example.circuit.wires.filter((w) => w.to.part !== id && w.from.part !== id) });
    const two = new Simulator(without('c'), () => undefined);
    two.advance(5000);
    expect(letters(two, 4)).toBe('');
    const blind = new Simulator(without('d'), () => undefined);
    blind.advance(5000);
    expect(blind.serial('u')).toContain('Done, 2 found');
  });
  it('lets the Adafruit SSD1327 library start: begin() finds the screen and the picture is drawn', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-pico-oled-gray')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(4000);
    expect(sim.serial('u')).toContain('Screen found');
    const { levels } = sim.gray('d')!;
    for (let n = 0; n < 16; n++) expect(levels[10 * 128 + n * 8 + 3]).toBe(n);
  });
});

describe('I²C temperature sensor', () => {
  it('answers a read with the whole degrees and then the half degree', () => {
    const sensor = new Thermometer();
    const bus = new I2cBus();
    bus.set([sensor]);
    sensor.level = 1023 * 0.5 + 0.2; // about 25 degrees
    expect(bus.connect(0x48, true)).toBe(true);
    expect(bus.write(0)).toBe(true);
    // A repeated start, then a read.
    expect(bus.connect(0x48, false)).toBe(true);
    expect([bus.read(), bus.read()]).toEqual([25, 0]);
    sensor.level = 1023 * 0.505;
    bus.connect(0x48, false);
    expect([bus.read(), bus.read()]).toEqual([25, 0x80]);
    bus.stop();
    // Nobody answers at another address, and a device with no reads is not there to be read.
    expect(bus.connect(0x20, false)).toBe(false);
    bus.set([new Oled()]);
    expect(bus.connect(0x3c, false)).toBe(false);
    expect(bus.read()).toBe(0xff);
  });
  it('is read by the Pico too', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-pico-thermo')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.setLevel('P1', 512);
    sim.advance(3000);
    expect(sim.serial('u')).toContain('Temperature: 25.');
  });
  it('is read by the Arduino, which prints the temperature and lights D13 when it is hot', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-thermo')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.setLevel('P1', 512);
    sim.advance(2000);
    expect(sim.serial('u')).toContain('Temperature: 25.');
    expect(sim.temperature('t')).toBeCloseTo(25, 0);
    expect(sim.pin('D13', 'i', 0)).toBe(0);
    sim.setLevel('P1', 800);
    sim.advance(1500);
    expect(sim.serial('u')).toContain('Temperature: 39.');
    expect(sim.pin('D13', 'i', 0)).toBe(1);
  });
});

describe('I²C lines', () => {
  it('draws a start, a byte with its acknowledge and a stop', () => {
    expect(i2cWaveform({ kind: 'start' }).some((e) => e.sda === 0 && e.scl === 1)).toBe(true);
    const byte = i2cWaveform({ kind: 'byte', value: 0b10100000, ack: true });
    expect(byte.filter((e) => e.scl === 1)).toHaveLength(9);
    // Read while the clock is high: the eight bits, then the acknowledge pulls SDA low.
    expect(byte.filter((e) => e.scl === 1).map((e) => e.sda)).toEqual([1, 0, 1, 0, 0, 0, 0, 0, 0]);
    expect(i2cWaveform({ kind: 'byte', value: 0, ack: false }).filter((e) => e.scl === 1)[8].sda).toBe(1);
    expect(i2cWaveform({ kind: 'stop' }).at(-1)).toMatchObject({ sda: 1, scl: 1 });
  });
  for (const [id, ms] of [['ex-oled', 1500], ['ex-pico-oled', 700]] as const) {
    it(`shows SDA and SCL on the wires of ${id}, and the screen still draws`, () => {
      const example = EXAMPLES.find((e) => e.id === id)!;
      const sim = new Simulator(example.circuit, () => undefined);
      let pulses = 0;
      let before = 0;
      let data = 0;
      sim.advance(ms, () => {
        const scl = sim.pin('scl', 'i', 0);
        if (scl && !before) pulses++;
        before = scl;
        if (!sim.pin('sda', 'i', 0)) data++;
      });
      expect(pulses).toBeGreaterThan(500);
      expect(data).toBeGreaterThan(0);
      const lit = [...sim.screen('d')!.bits].reduce((sum, byte) => sum + byte.toString(2).replace(/0/g, '').length, 0);
      expect(lit).toBeGreaterThan(200);
    }, 120000);
  }
});

describe('I²C speed and clock stretching', () => {
  /** The longest time SCL stays low, and the shortest time between two rises of SCL, in microseconds, as a probe sees them. */
  const measure = (sim: Simulator, ms: number) => {
    let before = 0;
    let fell = 0;
    let rose = -1;
    let longestLow = 0;
    let shortest = Infinity;
    sim.advance(ms, () => {
      const scl = sim.pin('scl', 'i', 0);
      if (scl === before) return;
      if (scl) {
        longestLow = Math.max(longestLow, (sim.time - fell) * 1000);
        if (rose >= 0) shortest = Math.min(shortest, (sim.time - rose) * 1000);
        rose = sim.time;
      } else fell = sim.time;
      before = scl;
    });
    return { longestLow, shortest };
  };

  it('stretches the clock: the wave keeps SCL low before the acknowledge and the bus takes longer', () => {
    const plain = i2cWaveform({ kind: 'byte', value: 0x55, ack: true });
    const slow = i2cWaveform({ kind: 'byte', value: 0x55, ack: true }, 9);
    expect(slow).toHaveLength(plain.length);
    // 9 extra bit times: the acknowledge begins at 17 of 18 bit times, and SCL is low from the eighth bit to there.
    expect(slow[24].at).toBeCloseTo(17 / 18);
    expect(slow[23]).toMatchObject({ scl: 0 });
    expect(i2cBits({ kind: 'byte', value: 0, ack: true }, 9)).toBe(18);
    class Slow extends Thermometer {
      stretch = () => 250;
    }
    const bus = new I2cBus();
    bus.set([new Slow()]);
    bus.connect(0x48, true);
    expect(bus.takeStretch()).toBe(250);
    expect(bus.takeStretch()).toBe(0);
    bus.write(0);
    expect(bus.takeStretch()).toBe(250);
  });
  it('holds SCL low on the Uno and on the Pico while a device stretches it', { timeout: 120_000 }, () => {
    const prototype = Thermometer.prototype as unknown as { stretch?: () => number };
    for (const id of ['ex-thermo', 'ex-pico-thermo']) {
      const example = EXAMPLES.find((e) => e.id === id)!;
      const circuit: Circuit = { parts: [...example.circuit.parts, { id: 'scl', type: 'probe', x: 0, y: 0 }], wires: [...example.circuit.wires] };
      // The sensor's own SCL wire is the one to watch.
      const sclWire = example.circuit.wires.find((w) => w.to.part === 't' && w.to.pin === 1)!;
      circuit.wires.push({ id: 'probe-scl', from: sclWire.from, to: { part: 'scl', pin: 0 } });
      const normal = measure(new Simulator(circuit, () => undefined), 400);
      expect(normal.longestLow).toBeLessThan(1000);
      prototype.stretch = () => 3000;
      try {
        const slow = measure(new Simulator(circuit, () => undefined), 400);
        expect(slow.longestLow).toBeGreaterThan(2900);
      } finally {
        delete prototype.stretch;
      }
    }
  });
  describe.skipIf(!hasCompiler())('with a compiled sketch', () => {
    const wired = (code: number[], type: 'arduino' | 'pico'): Circuit => ({
      parts: [
        { id: 'u', type, x: 0, y: 0, program: 'custom', code },
        { id: 't', type: 'thermo', x: 0, y: 0 },
        { id: 'scl', type: 'probe', x: 0, y: 0 },
      ],
      // The Uno has A4 and A5 after the 12 digital pins; the Pico has GP4 and GP5 among the first pins.
      wires: type === 'arduino'
        ? [{ id: 'a', from: { part: 'u', pin: 16 }, to: { part: 't', pin: 0 } }, { id: 'b', from: { part: 'u', pin: 17 }, to: { part: 't', pin: 1 } }, { id: 'c', from: { part: 'u', pin: 17 }, to: { part: 'scl', pin: 0 } }]
        : [{ id: 'a', from: { part: 'u', pin: 4 }, to: { part: 't', pin: 0 } }, { id: 'b', from: { part: 'u', pin: 5 }, to: { part: 't', pin: 1 } }, { id: 'c', from: { part: 'u', pin: 5 }, to: { part: 'scl', pin: 0 } }],
    });
    const sketch = (clock: number) => `
      #include <Wire.h>
      void setup() { Wire.begin(); Wire.setClock(${clock}); }
      void loop() { Wire.beginTransmission(0x48); Wire.write(0); Wire.endTransmission(); Wire.requestFrom(0x48, 2); while (Wire.available()) Wire.read(); }
    `;
    for (const [type, bus] of [['arduino', 'arduino'], ['pico', 'pico']] as const) {
      it(`takes the speed of the bus from Wire.setClock on the ${type === 'pico' ? 'Pico' : 'Uno'}`, async () => {
        const speeds: number[] = [];
        for (const clock of [100_000, 400_000]) {
          const result = await compile(sketch(clock), bus);
          if ('error' in result) throw new Error(result.error);
          const code = 'hex' in result ? parseHex(result.hex) : wordsOf(Uint8Array.from(atob(result.bin), (c) => c.charCodeAt(0)));
          const sim = new Simulator(wired(code, type), () => undefined);
          speeds.push(1000 / measure(sim, 30).shortest);
        }
        // Rises are one bit apart: about 100 kHz and about 400 kHz.
        expect(speeds[0]).toBeGreaterThan(80_000 / 1000);
        expect(speeds[0]).toBeLessThan(125_000 / 1000);
        expect(speeds[1]).toBeGreaterThan(320_000 / 1000);
        expect(speeds[1]).toBeLessThan(500_000 / 1000);
      }, 400_000);
    }
  });
});

describe.skipIf(!hasCompiler())('SPI modes against the 25LC256', () => {
  // The memory understands modes 0 and 3 only: in mode 1 it hears nothing, so the status that follows an enable reads as 0xff.
  const status = (mode: number, board: 'arduino' | 'pico') => `
    #include <SPI.h>
    void setup() {
      ${board === 'pico' ? 'Serial1.begin(115200);' : 'Serial.begin(9600);'}
      pinMode(${board === 'pico' ? 17 : 10}, OUTPUT);
      digitalWrite(${board === 'pico' ? 17 : 10}, HIGH);
      SPI.begin();
    }
    byte talk(byte command, byte next) {
      SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE${mode}));
      digitalWrite(${board === 'pico' ? 17 : 10}, LOW);
      SPI.transfer(command);
      byte answer = next == 0xff ? 0 : SPI.transfer(next);
      digitalWrite(${board === 'pico' ? 17 : 10}, HIGH);
      SPI.endTransaction();
      return answer;
    }
    void loop() {
      talk(0x06, 0xff);
      byte value = talk(0x05, 0);
      ${board === 'pico' ? 'Serial1' : 'Serial'}.print("status=");
      ${board === 'pico' ? 'Serial1' : 'Serial'}.println(value, HEX);
      delay(50);
    }`;
  for (const board of ['arduino', 'pico'] as const) {
    it(`leaves a device of another mode unanswered on the ${board === 'pico' ? 'Pico' : 'Uno'}, and talks to it in its own`, async () => {
      const example = EXAMPLES.find((e) => e.id === (board === 'pico' ? 'ex-pico-eeprom' : 'ex-eeprom'))!;
      const run = async (mode: number) => {
        const result = await compile(status(mode, board), board);
        if ('error' in result) throw new Error(result.error);
        const code = 'hex' in result ? parseHex(result.hex) : wordsOf(Uint8Array.from(atob(result.bin), (c) => c.charCodeAt(0)));
        const parts = example.circuit.parts.map((p) => (p.id === 'u' ? { ...p, program: 'custom', code, codeRef: undefined } : p));
        const sim = new Simulator({ parts, wires: example.circuit.wires }, () => undefined);
        sim.advance(board === 'pico' ? 1500 : 300);
        return sim.serial('u');
      };
      expect(await run(0)).toContain('status=2');
      const other = await run(1);
      expect(other).toContain('status=FF');
      expect(other).not.toContain('status=2');
    }, 600_000);
  }
});

describe('SPI EEPROM 25LC256', () => {
  /** One transaction with chip-select low, as a program would do it; returns what came back on MISO. */
  const talk = (rom: Eeprom25, bytes: number[]) => {
    rom.step([0]);
    const back = bytes.map((b) => rom.transfer(b));
    rom.step([1]);
    return back;
  };

  it('answers only while its chip-select is low', () => {
    const rom = new Eeprom25();
    expect(rom.selected()).toBe(false);
    rom.step([0]);
    expect(rom.selected()).toBe(true);
  });
  it('ignores a write until it is enabled, then stores the bytes and disables itself again', () => {
    const rom = new Eeprom25();
    talk(rom, [0x02, 0x00, 0x10, 0xaa]);
    expect(rom.memory[0x10]).toBe(0xff);
    talk(rom, [0x06]);
    expect(talk(rom, [0x05, 0])[1] & 2).toBe(2);
    talk(rom, [0x02, 0x00, 0x10, 0xaa, 0xbb]);
    expect([rom.memory[0x10], rom.memory[0x11]]).toEqual([0xaa, 0xbb]);
    expect(talk(rom, [0x05, 0])[1] & 2).toBe(0);
    talk(rom, [0x02, 0x00, 0x10, 0x00]);
    expect(rom.memory[0x10]).toBe(0xaa);
  });
  it('reads from an address on, one byte per transfer', () => {
    const rom = new Eeprom25();
    talk(rom, [0x06]);
    talk(rom, [0x02, 0x01, 0x00, 1, 2, 3]);
    expect(talk(rom, [0x03, 0x01, 0x00, 0, 0, 0]).slice(3)).toEqual([1, 2, 3]);
  });
  it('wraps a write inside its 64-byte page', () => {
    const rom = new Eeprom25();
    talk(rom, [0x06]);
    talk(rom, [0x02, 0x00, 0x3f, 7, 8]);
    expect(rom.memory[0x3f]).toBe(7);
    expect(rom.memory[0x00]).toBe(8);
    expect(rom.memory[0x40]).toBe(0xff);
  });
  it('is reached by the hardware SPI of the Arduino and keeps what the program stores', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-eeprom')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(300);
    const text = new TextDecoder().decode(sim.eeprom('m')!.slice(0, 9));
    expect(text).toBe('MICRO LAB');
    expect(sim.serial('u')).toContain('read back: MICRO LAB');
    sim.advance(1000);
    expect(new TextDecoder().decode(sim.eeprom('m')!.slice(0, 9))).toBe('HELLO SPI');
  }, 60000);
  it('is reached by the SPI of the Pico', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-pico-eeprom')!;
    const sim = new Simulator(example.circuit, () => undefined);
    const seen = new Set<string>();
    for (let i = 0; i < 10; i++) {
      sim.advance(500);
      seen.add(new TextDecoder().decode(sim.eeprom('m')!.slice(0, 9)));
    }
    expect([...seen]).toEqual(expect.arrayContaining(['MICRO LAB', 'HELLO SPI']));
    expect(sim.serial('u')).toContain('read back: MICRO LAB');
    expect(sim.serial('u')).toContain('read back: HELLO SPI');
  }, 60000);
  it('draws the lines of a transfer: one clock pulse per bit, the data before each one', () => {
    const edges = waveform(0b10100000, 0b01, 8, 0, false);
    const rises = edges.filter((e, i) => e.sck === 1 && (i === 0 || edges[i - 1].sck === 0));
    expect(rises).toHaveLength(8);
    // On each rise the data line carries the bits of the byte, the most significant first.
    expect(rises.map((e) => e.mosi)).toEqual([1, 0, 1, 0, 0, 0, 0, 0]);
    expect(rises.map((e) => e.miso)).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(edges.at(-1)!.sck).toBe(0);
    // Mode 2 idles high and the clock pulses low.
    expect(waveform(0, 0, 8, 2, false)[0].sck).toBe(1);
  });
  it('shows the clock, the data and the answer on the wires of the Uno example', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-eeprom')!;
    const sim = new Simulator(example.circuit, () => undefined);
    let pulses = 0;
    let before = 0;
    let answers = 0;
    sim.advance(300, () => {
      const sck = sim.pin('sck', 'i', 0);
      if (sck && !before) pulses++;
      before = sck;
      if (sim.pin('miso', 'i', 0)) answers++;
    });
    // 1 + 3 + 10 bytes to write, 1 + 3 + 10 to read: more than a hundred clock pulses, and ones coming back from the memory.
    expect(pulses).toBeGreaterThan(100);
    expect(answers).toBeGreaterThan(0);
    expect(sim.serial('u')).toContain('read back: MICRO LAB');
  }, 60000);
  it('only wakes the circuit for the SPI lines when something besides the memory listens to them', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-eeprom')!;
    const watched = (circuit: typeof example.circuit) => {
      const sim = new Simulator(circuit, () => undefined);
      sim.advance(300);
      expect(new TextDecoder().decode(sim.eeprom('m')!.slice(0, 9))).toBe('MICRO LAB');
      return (sim as unknown as { boards: { arduino: { spiWatched: boolean } }[] }).boards[0].arduino.spiWatched;
    };
    expect(watched(example.circuit)).toBe(true);
    // Without the probes on SCK and the answer line, nothing but the memory is wired to the lines.
    const probes = new Set(['sck', 'mosi', 'miso']);
    const bare = {
      parts: example.circuit.parts.filter((p) => !probes.has(p.id)),
      wires: example.circuit.wires.filter((w) => !probes.has(w.to.part)),
    };
    expect(watched(bare)).toBe(false);
  }, 60000);
  it('shows the clock on the wires of the Pico example', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-pico-eeprom')!;
    const sim = new Simulator(example.circuit, () => undefined);
    let pulses = 0;
    let before = 0;
    sim.advance(1500, () => {
      const sck = sim.pin('sck', 'i', 0);
      if (sck && !before) pulses++;
      before = sck;
    });
    expect(pulses).toBeGreaterThan(100);
    expect(new TextDecoder().decode(sim.eeprom('m')!.slice(0, 9))).toMatch(/^(MICRO LAB|HELLO SPI)$/);
  }, 60000);
});

describe('examples of displays, delay and PWM', () => {
  it('shows a 2 on the display with constants and lights the segments that the switches set', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-seg7')!;
    const sim = new Simulator(example.circuit, () => undefined);
    // Segments a, b, d, e and g of the fixed display are high; c and f are low.
    const levels = [0, 1, 2, 3, 4, 5, 6].map((i) => sim.pin('fixed', 'i', i));
    expect(levels).toEqual([1, 1, 0, 1, 1, 0, 1]);
    sim.setSource('c', true);
    expect(sim.pin('hand', 'i', 2)).toBe(1);
  });
  it('oscillates as a ring of three gates with a delay each, once every 6 ms', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-ring')!;
    const sim = new Simulator(example.circuit, () => undefined);
    expect(sim.unstable).toBe(false);
    let rises = 0;
    let before = sim.pin('n1', 'o', 0);
    sim.advance(60, () => {
      const now = sim.pin('n1', 'o', 0);
      if (now && !before) rises++;
      before = now;
    });
    expect(rises).toBeGreaterThan(8);
    expect(rises).toBeLessThan(12);
  });
  it('fades an LED on the Pico with the PWM block', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-pico-fade')!;
    const sim = new Simulator(example.circuit, () => undefined);
    let edges = 0;
    sim.advance(400, () => edges++);
    // Hundreds of pulses at the PWM frequency, not a few blinks.
    expect(edges).toBeGreaterThan(200);
  }, 60000);
});

describe('buses with a name', () => {
  const parts: Circuit['parts'] = [
    { id: 'a', type: 'switch', x: 0, y: 0 },
    { id: 'b', type: 'led', x: 300, y: 0 },
  ];
  const wire = (id: string, pin: number, bus?: string) => ({ id, from: { part: 'a', pin }, to: { part: 'b', pin }, ...(bus ? { bus } : {}) });

  it('groups the wires with one name between the same two parts, and leaves a lone wire alone', () => {
    const circuit: Circuit = { parts, wires: [wire('w0', 0, 'Data'), wire('w1', 1, 'Data'), wire('w2', 2, 'Data'), wire('w3', 3, 'Other'), wire('w4', 4)] };
    const groups = busGroups(circuit);
    expect([...groups.values()].map((g) => g.map((w) => w.id))).toEqual([['w0', 'w1', 'w2']]);
  });

  it('gives the name to the wires that «Connect as a bus» makes', () => {
    const resolveChip = (id: string) => EXAMPLES.find((c) => c.id === id);
    const circuit: Circuit = { parts: [{ id: 'a', type: 'chip:ex-register-4', x: 0, y: 0 }, { id: 'b', type: 'chip:ex-register-4', x: 300, y: 0 }], wires: [] };
    let n = 0;
    const made = busWires(circuit, resolveChip, ['a', 'b'], () => `w${n++}`, 'Data');
    expect(made).not.toBeNull();
    expect(made!.wires.every((w) => w.bus === 'Data')).toBe(true);
  });

  it('can only group wires that join the same two parts', () => {
    expect(canGroup([wire('w0', 0), wire('w1', 1)])).toBe(true);
    expect(canGroup([wire('w0', 0), { ...wire('w1', 1), to: { part: 'c', pin: 1 } }])).toBe(false);
    expect(canGroup([wire('w0', 0)])).toBe(false);
  });
});
