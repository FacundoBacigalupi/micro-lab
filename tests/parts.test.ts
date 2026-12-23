import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../src/engine/examples';
import { Simulator } from '../src/engine/simulator';
import type { Circuit, Part } from '../src/engine/types';

const part = (id: string, type: Part['type']): Part => ({ id, type, x: 0, y: 0 });
const wire = (from: string, to: string, pin = 0, fromPin = 0) => ({ id: `${from}-${to}-${pin}`, from: { part: from, pin: fromPin }, to: { part: to, pin } });

describe('74HC595 shift register', () => {
  const circuit: Circuit = {
    parts: [part('ser', 'switch'), part('clk', 'switch'), part('latch', 'switch'), part('oe', 'switch'), { ...part('clr', 'switch'), on: true }, part('s', 'shift595')],
    wires: [wire('ser', 's', 0), wire('clk', 's', 1), wire('latch', 's', 2), wire('oe', 's', 3), wire('clr', 's', 4)],
  };
  const outputs = (sim: Simulator) => Array.from({ length: 9 }, (_, i) => sim.pin('s', 'o', i));
  /** Sends the bits, first one first, with a pulse of the clock for each. */
  const send = (sim: Simulator, bits: number[]) => {
    for (const bit of bits) {
      sim.setSource('ser', !!bit);
      sim.setSource('clk', true);
      sim.setSource('clk', false);
    }
  };
  const pulse = (sim: Simulator, name: string) => {
    sim.setSource(name, true);
    sim.setSource(name, false);
  };

  it('shifts on the rising edge of SRCLK and shows the bits only after RCLK', () => {
    const sim = new Simulator(circuit, () => undefined);
    // 0b10110001 sent most significant bit first, like shiftOut: bit 7 ends in Q7.
    send(sim, [1, 0, 1, 1, 0, 0, 0, 1]);
    expect(outputs(sim).slice(0, 8)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    pulse(sim, 'latch');
    expect(outputs(sim).slice(0, 8)).toEqual([1, 0, 0, 0, 1, 1, 0, 1]);
  });

  it('keeps the shown byte while the next one is shifted in, and passes the bits on through Q7S', () => {
    const sim = new Simulator(circuit, () => undefined);
    send(sim, [1, 1, 1, 1, 1, 1, 1, 1]);
    pulse(sim, 'latch');
    // The shift register is full of ones: Q7S is high.
    expect(outputs(sim)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
    send(sim, [0, 0, 0, 0]);
    expect(outputs(sim).slice(0, 8)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    expect(outputs(sim)[8]).toBe(1);
    send(sim, [0, 0, 0, 0]);
    expect(outputs(sim)[8]).toBe(0);
  });

  it('clears the shift register with SRCLR low (and not the outputs) and turns the outputs off with OE high', () => {
    const sim = new Simulator(circuit, () => undefined);
    send(sim, [1, 1, 1, 1, 1, 1, 1, 1]);
    pulse(sim, 'latch');
    expect(outputs(sim).slice(0, 8)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    sim.setSource('oe', true);
    expect(outputs(sim).slice(0, 8)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    sim.setSource('oe', false);
    expect(outputs(sim).slice(0, 8)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    sim.setSource('clr', false);
    expect(outputs(sim)[8]).toBe(0);
    pulse(sim, 'latch');
    expect(outputs(sim).slice(0, 8)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('works with nothing wired to OE and SRCLR (low OE shows the outputs, SRCLR counts as high)', () => {
    const bare: Circuit = { parts: circuit.parts.filter((p) => p.id !== 'oe' && p.id !== 'clr'), wires: circuit.wires.filter((w) => w.from.part !== 'oe' && w.from.part !== 'clr') };
    const sim = new Simulator(bare, () => undefined);
    send(sim, [0, 0, 0, 0, 0, 0, 1, 1]);
    pulse(sim, 'latch');
    expect(outputs(sim).slice(0, 8)).toEqual([1, 1, 0, 0, 0, 0, 0, 0]);
  });

  it('is driven by the shiftOut of a sketch: one light runs along the eight outputs', { timeout: 60_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-shift')!;
    const sim = new Simulator(example.circuit, () => undefined);
    const lit = () => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => sim.pin(`Q${i}`, 'i', 0));
    const seen = new Set<number>();
    for (let t = 0; t < 2400; t += 40) {
      sim.advance(40);
      const now = lit();
      expect(now.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1);
      const index = now.indexOf(1);
      if (index >= 0) seen.add(index);
    }
    // It goes all the way along and back.
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});

describe('stepper motor', () => {
  const circuit: Circuit = { parts: [part('a', 'switch'), part('b', 'switch'), part('c', 'switch'), part('d', 'switch'), part('m', 'stepper')], wires: [wire('a', 'm', 0), wire('b', 'm', 1), wire('c', 'm', 2), wire('d', 'm', 3)] };
  const coils = ['a', 'b', 'c', 'd'];
  /** Powers the coils of a pattern (bit 0 is IN1) and lets 1 ms go by. */
  const hold = (sim: Simulator, pattern: number) => {
    coils.forEach((name, i) => sim.setSource(name, !!(pattern & (1 << i))));
    sim.advance(1);
  };
  const FORWARD = [0b0001, 0b0011, 0b0010, 0b0110, 0b0100, 0b1100, 0b1000, 0b1001];

  it('turns one half step each time the field moves to the next pattern, and back for the previous one', () => {
    const sim = new Simulator(circuit, () => undefined);
    for (let i = 0; i < 8; i++) hold(sim, FORWARD[i]);
    expect(sim.shaft('m')?.steps).toBe(7);
    hold(sim, FORWARD[0]);
    expect(sim.shaft('m')?.steps).toBe(8);
    for (let i = 7; i >= 0; i--) hold(sim, FORWARD[i]);
    expect(sim.shaft('m')?.steps).toBe(0);
    // 4096 half steps are one turn of the shaft.
    for (let i = 1; i <= 4096; i++) hold(sim, FORWARD[i % 8]);
    expect(sim.shaft('m')).toMatchObject({ steps: 4096, angle: 360 });
  });

  it('takes the two-coil sequence of the Stepper library as two half steps for each step', () => {
    const sim = new Simulator(circuit, () => undefined);
    hold(sim, 0b0011);
    for (let i = 0; i < 4; i++) hold(sim, [0b0110, 0b1100, 0b1001, 0b0011][i]);
    expect(sim.shaft('m')?.steps).toBe(8);
  });

  it('ignores a pattern that only lasts while the pins of a board change one by one', () => {
    const sim = new Simulator(circuit, () => undefined);
    hold(sim, 0b0011);
    // From 0011 to 0110 through 0010: the middle one lasts no time at all.
    sim.setSource('a', false);
    sim.setSource('c', true);
    sim.advance(1);
    expect(sim.shaft('m')?.steps).toBe(2);
    // No coil at all, or opposite coils, hold the shaft.
    hold(sim, 0);
    hold(sim, 0b0101);
    expect(sim.shaft('m')?.steps).toBe(2);
  });

  it('is turned by the sketch of the example, a turn forward and then back', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-stepper')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(2000);
    const half = sim.shaft('m')!;
    expect(half.steps).toBeGreaterThan(1900);
    expect(half.steps).toBeLessThan(2100);
    sim.advance(2700);
    // The turn is over and the sketch waits (the first pattern it writes only tells where the rotor starts, so that step is not counted).
    expect(sim.shaft('m')!.steps).toBeGreaterThanOrEqual(4095);
    expect(sim.shaft('m')!.steps).toBeLessThanOrEqual(4096);
    sim.advance(5500);
    expect(Math.abs(sim.shaft('m')!.steps)).toBeLessThanOrEqual(2);
  });
});

describe('HC-SR04 distance sensor', () => {
  const circuit: Circuit = { parts: [part('t', 'switch'), { ...part('k', 'pot'), value: 0 }, part('r', 'ranger'), part('p', 'probe')], wires: [wire('t', 'r', 0), wire('k', 'r', 1), wire('r', 'p', 0)] };

  it('raises ECHO after its burst for 58 microseconds a centimetre, once TRIG has pulsed', () => {
    const sim = new Simulator(circuit, () => undefined);
    // 1023 is 400 cm.
    sim.setLevel('k', 1023);
    expect(sim.distance('r')).toBe(400);
    sim.setSource('t', true);
    sim.advance(0.012);
    sim.setSource('t', false);
    expect(sim.pin('p', 'i', 0)).toBe(0);
    sim.advance(0.1);
    expect(sim.pin('p', 'i', 0)).toBe(0);
    sim.advance(0.2);
    expect(sim.pin('p', 'i', 0)).toBe(1);
    // 400 cm is 23.3 ms of echo: still high after 20, low after 24.
    sim.advance(20);
    expect(sim.pin('p', 'i', 0)).toBe(1);
    sim.advance(4);
    expect(sim.pin('p', 'i', 0)).toBe(0);
  });

  it('measures the width of the pulse to the centimetre, and ignores a TRIG that is too short', () => {
    const sim = new Simulator(circuit, () => undefined);
    sim.setLevel('k', 256);
    const edges: number[] = [];
    const watch = () => sim.advance(0.01, () => {});
    sim.setSource('t', true);
    sim.advance(0.003);
    sim.setSource('t', false);
    sim.advance(1);
    expect(sim.flips('r', 'o', 0)).toBe(0);
    sim.setSource('t', true);
    sim.advance(0.012);
    sim.setSource('t', false);
    const start = sim.time;
    let rose = -1;
    let fell = -1;
    for (let i = 0; i < 4000 && fell < 0; i++) {
      sim.advance(0.01, () => {});
      if (rose < 0 && sim.pin('r', 'o', 0)) rose = sim.time;
      if (rose >= 0 && !sim.pin('r', 'o', 0)) fell = sim.time;
    }
    void edges;
    void watch;
    const centimetres = sim.distance('r')!;
    expect((fell - rose) / 0.0583).toBeGreaterThan(centimetres - 1);
    expect((fell - rose) / 0.0583).toBeLessThan(centimetres + 1);
    expect(rose - start).toBeGreaterThan(0.15);
    expect(rose - start).toBeLessThan(0.3);
  });

  it('is read by pulseIn in the sketch of the example: the serial port says the distance and D13 warns when it is near', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-ranger')!;
    const sim = new Simulator(example.circuit, () => undefined);
    // 512 is 201 cm; 51 is 22 cm.
    sim.setLevel('P1', 512);
    sim.advance(1000);
    const far = sim.serial('u').trim().split('\n').at(-2)!;
    expect(far).toMatch(/Distance: 20[01] cm/);
    expect(sim.pin('D13', 'i', 0)).toBe(0);
    sim.setLevel('P1', 51);
    sim.advance(1000);
    expect(sim.serial('u').trim().split('\n').at(-2)).toMatch(/Distance: 2[12] cm/);
    expect(sim.pin('D13', 'i', 0)).toBe(1);
  });
});
