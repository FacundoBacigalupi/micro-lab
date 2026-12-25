import { describe, expect, it } from 'vitest';
import { busWires } from '../src/engine/bus';
import { chipPorts, chipSlots, pinOrderAfterSave, pinsOf } from '../src/engine/parts';
import { Simulator } from '../src/engine/simulator';
import type { ChipDef, Circuit } from '../src/engine/types';

// A chip with three switches wired straight to three LEDs: a to x, b to y, c to z.
const inner = (extra: Partial<ChipDef> = {}): ChipDef => {
  const parts = ['a', 'b', 'c'].flatMap((n, i) => [
    { id: n, type: 'switch' as const, x: 0, y: i * 40, label: n.toUpperCase() },
    { id: 'o' + n, type: 'led' as const, x: 100, y: i * 40, label: 'O' + n.toUpperCase() },
  ]);
  const wires = ['a', 'b', 'c'].map((n) => ({ id: 'w' + n, from: { part: n, pin: 0 }, to: { part: 'o' + n, pin: 0 } }));
  return { id: 'k', name: 'K', circuit: { parts, wires }, ...extra };
};

describe('a deleted pin of a saved chip keeps its place', () => {
  it('leaves an empty pin so the later pins keep their number', () => {
    const chip = inner({ ports: { inputs: ['a', '', 'c'], outputs: ['oa', '', 'oc'] } });
    chip.circuit.parts = chip.circuit.parts.filter((p) => p.id !== 'b' && p.id !== 'ob');
    const pins = pinsOf({ id: 'u', type: 'chip:k', x: 0, y: 0 }, () => chip);
    expect(pins.inputs).toEqual(['A', '', 'C']);
    expect(pins.gaps).toEqual({ inputs: [1], outputs: [1] });
    expect(chipSlots(chip).inputs.map((p) => p?.id ?? null)).toEqual(['a', null, 'c']);
    expect(chipPorts(chip).inputs.map((p) => p.id)).toEqual(['a', 'c']);

    // The wire that went to the third pin still reaches the third pin.
    const outer: Circuit = {
      parts: [{ id: 's', type: 'switch', x: 0, y: 0 }, { id: 'u', type: 'chip:k', x: 100, y: 0 }, { id: 'l', type: 'led', x: 300, y: 0 }],
      wires: [{ id: 'w1', from: { part: 's', pin: 0 }, to: { part: 'u', pin: 2 } }, { id: 'w2', from: { part: 'u', pin: 2 }, to: { part: 'l', pin: 0 } }],
    };
    const sim = new Simulator(outer, () => chip);
    sim.setSource('s', true);
    sim.advance(50);
    expect(sim.pin('l', 'i', 0)).toBe(1);
  });

  it('puts the parts that the saved order does not name last, and loads old orders unchanged', () => {
    expect(chipPorts(inner({ ports: { inputs: ['c'], outputs: ['oc', 'ob'] } })).inputs.map((p) => p.id)).toEqual(['c', 'a', 'b']);
    expect(chipPorts(inner({ ports: { inputs: ['c', 'a', 'b'], outputs: ['oc', 'ob', 'oa'] } })).outputs.map((p) => p.id)).toEqual(['oc', 'ob', 'oa']);
    expect(chipPorts(inner()).inputs.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    // A name that no part has takes no place, as before.
    expect(chipPorts(inner({ ports: { inputs: ['zz', 'b', 'a', 'c'], outputs: [] } })).inputs.map((p) => p.id)).toEqual(['b', 'a', 'c']);
  });

  it('saving again after deleting a pin stores an empty place, and a later pin goes last', () => {
    const old = inner();
    const without = { parts: old.circuit.parts.filter((p) => p.id !== 'b' && p.id !== 'ob'), wires: [] };
    const first = pinOrderAfterSave(old, without)!;
    expect(first).toEqual({ inputs: ['a', '~b', 'c'], outputs: ['oa', '~ob', 'oc'] });
    // Saved, then a new switch is added and 'a' deleted: the gap stays, 'a' leaves one too, the new pin is last.
    const saved: ChipDef = { ...old, circuit: without, ports: first };
    const next = { parts: [...without.parts.filter((p) => p.id !== 'a'), { id: 'd', type: 'switch' as const, x: 0, y: -50 }], wires: [] };
    expect(pinOrderAfterSave(saved, next)!.inputs).toEqual(['~a', '~b', 'c', 'd']);
    expect(pinOrderAfterSave(undefined, next)).toBeUndefined();
  });

  it('puts a pin back in its old place when it comes back (delete, save, undo, save)', () => {
    const old = inner();
    const without = { parts: old.circuit.parts.filter((p) => p.id !== 'b' && p.id !== 'ob'), wires: [] };
    const saved: ChipDef = { ...old, circuit: without, ports: pinOrderAfterSave(old, without) };
    // The deletion is undone: the same parts are back, at other places on the board.
    const back = { parts: [...without.parts, { id: 'b', type: 'switch' as const, x: 0, y: 500 }, { id: 'ob', type: 'led' as const, x: 100, y: 500 }], wires: [] };
    expect(chipPorts({ ...saved, circuit: back }).inputs.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(pinOrderAfterSave(saved, back)).toEqual({ inputs: ['a', 'b', 'c'], outputs: ['oa', 'ob', 'oc'] });
    // A chip saved before ids were kept (an empty name) still loads, and a gap that nobody fills stays a gap.
    expect(chipSlots(inner({ ports: { inputs: ['a', '', 'c'], outputs: [] } })).inputs.map((p) => p?.id ?? null)).toEqual(['a', null, 'c', 'b']);
    expect(chipSlots(inner({ ports: { inputs: ['a', '~zz', 'c'], outputs: [] } })).inputs.map((p) => p?.id ?? null)).toEqual(['a', null, 'c', 'b']);
  });
});

describe('a bus leaves the empty pins of a chip out', () => {
  it('makes no wire to or from a pin that was deleted, on either side', () => {
    const chip = inner({ ports: { inputs: ['a', '', 'c'], outputs: ['oa', '', 'oc'] } });
    chip.circuit.parts = chip.circuit.parts.filter((p) => p.id !== 'b' && p.id !== 'ob');
    const part = (id: string, type: string, x: number) => ({ id, type: type as 'arduino', x, y: 0 });
    const circuit: Circuit = { parts: [part('u', 'arduino', 0), part('k', 'chip:k', 300), part('v', 'chip:k', 600)], wires: [] };
    const resolve = () => chip;
    const fromBoard = busWires(circuit, resolve, ['u', 'k'], () => 'w')!;
    expect(fromBoard.wires.map((w) => w.to.pin)).toEqual([0, 2]);
    const between = busWires(circuit, resolve, ['k', 'v'], () => 'w')!;
    expect(between.wires.map((w) => [w.from.pin, w.to.pin])).toEqual([[0, 0], [2, 2]]);
  });
});
