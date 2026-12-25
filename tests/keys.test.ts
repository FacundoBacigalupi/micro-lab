import { describe, expect, it, vi } from 'vitest';
import { cleanKeys, heldBy, keyName, keysOf, keysText } from '../src/ui/keys';
import { EXAMPLES } from '../src/engine/examples';
import { Simulator } from '../src/engine/simulator';
import type { ChipDef } from '../src/engine/types';

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
vi.stubGlobal('navigator', { language: 'en' });
const { namesWidth, shortName } = await import('../src/ui/waves');
const { keypadKey, PIANO_KEYS } = await import('../src/ui/draw');

const example = (id: string) => EXAMPLES.find((e) => e.id === id)!.circuit.parts;

describe('keys of the keyboard on buttons', () => {
  it('takes characters, arrows, space and Enter, and no other key', () => {
    expect(['A', 'ñ', '7', '<', ' ', 'ArrowLeft', 'Enter'].map(keyName)).toEqual(['a', 'ñ', '7', '<', ' ', 'arrowleft', 'enter']);
    for (const key of ['Shift', 'Tab', 'Escape', 'Delete', 'Dead', 'F5', '', '\n', '\u0000', 'constructor']) expect(keyName(key)).toBeNull();
  });

  it('writes the keys of a keypad as text and reads them back', () => {
    const keys = ['z', '', 'arrowup', ' ', 'ñ'];
    expect(keysText(keys)).toBe('Z ↑␣Ñ');
    expect(keysOf(keysText(keys))).toEqual(keys);
  });

  it('cleans what a file brings', () => {
    expect(cleanKeys(['Q', 5, 'Escape', 'w', ''], 'keypad')).toEqual(['q', '', '', 'w']);
    expect(cleanKeys(['a', 'b'], 'button')).toEqual(['a']);
    expect(cleanKeys(['a'], 'led')).toBeUndefined();
    expect(cleanKeys(['', ''], 'keypad')).toBeUndefined();
    expect(cleanKeys('abc', 'keypad')).toBeUndefined();
  });

  it('finds what each key holds, also when several share it', () => {
    const part = (id: string, keys: string[]) => ({ id, type: 'keypad' as const, x: 0, y: 0, keys });
    expect([...heldBy([part('one', ['a', 'b', 'a']), part('two', ['b'])], 'B')]).toEqual([['one', 2], ['two', 1]]);
    expect([...heldBy([part('one', ['a', '', 'a'])], 'a')]).toEqual([['one', 5]]);
    expect(heldBy([part('one', ['a', ''])], 'Shift').size).toBe(0);
  });

  it('comes ready in the game and the piano', () => {
    expect([...heldBy(example('ex-breakout'), 'ArrowLeft').keys()]).toEqual(['LEFT']);
    expect([...heldBy(example('ex-breakout'), 'ArrowRight').keys()]).toEqual(['RIGHT']);
    expect([...heldBy(example('ex-breakout'), ' ').keys()]).toEqual(['LAUNCH']);
    [...'awsedftgyhujkolp'].forEach((key, i) => expect(heldBy(example('ex-piano'), key).get('k')).toBe(1 << i));
  });
});

describe('the controls inside a chip', () => {
  const chip: ChipDef = { id: 'c', name: 'C', circuit: { parts: [{ id: 'b', type: 'button', x: 0, y: 0 }, { id: 's', type: 'switch', x: 0, y: 40, on: true }, { id: 'o', type: 'or', x: 60, y: 0 }, { id: 'l', type: 'led', x: 120, y: 0 }], wires: [
    { id: '1', from: { part: 'b', pin: 0 }, to: { part: 'o', pin: 0 } },
    { id: '2', from: { part: 's', pin: 0 }, to: { part: 'o', pin: 1 } },
    { id: '3', from: { part: 'o', pin: 0 }, to: { part: 'l', pin: 0 } },
  ] } };
  const resolve = (id: string) => (id === 'c' ? chip : undefined);
  const placed = { id: 'k', type: 'chip:c' as const, x: 100, y: 0 };

  it('work when their pin is not wired outside, and are kept across a rebuild', () => {
    const board = { parts: [placed], wires: [] };
    const sim = new Simulator(board, resolve);
    expect(sim.pin('k', 'o', 0)).toBe(0);
    sim.setSource('k/b', true);
    expect(sim.pin('k', 'o', 0)).toBe(1);
    sim.setSource('k/b', false);
    expect(sim.pin('k', 'o', 0)).toBe(0);
    sim.setSource('k/s', true);
    expect(new Simulator(board, resolve, sim).pin('k', 'o', 0)).toBe(1);
  });

  it('follow the wire outside when there is one', () => {
    const sim = new Simulator({ parts: [placed, { id: 'x', type: 'switch', x: 0, y: 0 }], wires: [{ id: 'w', from: { part: 'x', pin: 0 }, to: { part: 'k', pin: 0 } }] }, resolve);
    sim.setSource('k/b', true);
    expect(sim.pin('k', 'o', 0)).toBe(0);
    sim.setSource('x', true);
    expect(sim.pin('k', 'o', 0)).toBe(1);
  });
});

describe('names of the channels', () => {
  it('keep the end, where the probe is, and fit', () => {
    const name = 'Arduino: game console (Breakout).sda';
    const width = namesWidth([{ name, changes: [] }]);
    expect(shortName(name, width)).toMatch(/^Arduino: .*….*\.sda$/);
    expect(shortName('CH1', namesWidth([{ name: 'CH1', changes: [] }]))).toBe('CH1');
    expect(shortName('x'.repeat(80), width).length).toBeLessThan(25);
  });
});

describe('the piano', () => {
  it('has its keys side by side, with the black ones over the white', () => {
    const at = (key: number) => PIANO_KEYS.find((k) => k.key === key)!;
    for (const { key, x, y, w, h } of PIANO_KEYS) expect(keypadKey(x + w / 2, y + h - 5, 'piano')).toBe(key);
    expect(PIANO_KEYS.filter((k) => k.black).map((k) => k.key)).toEqual([1, 3, 6, 8, 10, 13, 15]);
    expect(at(0).x + at(0).w).toBe(at(2).x);
    expect(keypadKey(at(2).x + 2, 30, 'piano')).toBe(1);
    expect(keypadKey(10, 30, 'piano')).toBeNull();
  });
});
