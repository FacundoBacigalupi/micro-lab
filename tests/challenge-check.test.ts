import { afterEach, describe, expect, it } from 'vitest';
import { CHALLENGES, check } from '../src/engine/challenges';
import { getWireDelay, setWireDelay } from '../src/engine/simulator';
import type { Circuit, Part, Wire } from '../src/engine/types';

const find = (id: string) => CHALLENGES.find((c) => c.id === id)!;
const part = (id: string, type: Part['type'], x: number, y: number, label?: string): Part => ({ id, type, x, y, label });
const wire = (from: string, to: string, pin = 0): Wire => ({ id: `${from}-${to}-${pin}`, from: { part: from, pin: 0 }, to: { part: to, pin } });

/** A 2-way multiplexer with the select switch at the top, above A and B (the challenge lists A, B, S). */
const mux = (): Circuit => ({
  parts: [
    part('s', 'switch', 0, 0, 'S'), part('a', 'switch', 0, 100, 'A'), part('b', 'switch', 0, 200, 'B'),
    part('ns', 'not', 100, 0), part('x', 'and', 200, 100), part('y', 'and', 200, 200), part('o', 'or', 300, 150), part('q', 'led', 400, 150, 'Q'),
  ],
  wires: [wire('s', 'ns'), wire('ns', 'x', 0), wire('a', 'x', 1), wire('s', 'y', 0), wire('b', 'y', 1), wire('x', 'o', 0), wire('y', 'o', 1), wire('o', 'q')],
});

afterEach(() => setWireDelay(0));

describe('checking a challenge', () => {
  it('matches the switches by label, not by their order from the top', () => {
    expect(check(find('mux2'), mux(), () => undefined)).toEqual({ ok: true });
  });
  it('still reports a circuit that is wrong', () => {
    const circuit = mux();
    circuit.parts.find((p) => p.id === 'o')!.type = 'and';
    expect(check(find('mux2'), circuit, () => undefined)).toMatchObject({ ok: false, problem: 'wrong' });
  });
  it('does not accept extra inputs or outputs next to the right ones', () => {
    const extraIn = mux();
    extraIn.parts.push(part('e', 'switch', 0, 300, 'EXTRA'));
    expect(check(find('mux2'), extraIn, () => undefined)).toEqual({ ok: false, problem: 'inputs', expected: 3, found: 4 });
    const extraOut = mux();
    extraOut.parts.push(part('q2', 'led', 400, 250, 'Q2'));
    expect(check(find('mux2'), extraOut, () => undefined)).toEqual({ ok: false, problem: 'outputs', expected: 1, found: 2 });
  });
  it('falls back to the position when the labels do not match', () => {
    const circuit = mux();
    circuit.parts.forEach((p) => { if (p.type === 'switch') p.label = undefined; });
    // Top to bottom is S, A, B: the challenge reads them as A, B, S, so this one fails.
    expect(check(find('mux2'), circuit, () => undefined)).toMatchObject({ ok: false, problem: 'wrong' });
  });
  it('judges the circuit with the wires instant, and puts the wire delay back', () => {
    setWireDelay(50);
    expect(check(find('mux2'), mux(), () => undefined)).toEqual({ ok: true });
    expect(getWireDelay()).toBe(50);
  });
});
