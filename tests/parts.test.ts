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
