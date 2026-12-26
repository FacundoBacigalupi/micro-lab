import { describe, expect, it, vi } from 'vitest';
import { cleanKeys, heldBy, keyName, keysOf, keysText } from '../src/ui/keys';
import { cleanPanel, panelSize, pianoPanel } from '../src/engine/panel';
import { EXAMPLES } from '../src/engine/examples';
import { Simulator } from '../src/engine/simulator';
import type { ChipDef, Part } from '../src/engine/types';

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
vi.stubGlobal('navigator', { language: 'en' });
const { namesWidth, shortName } = await import('../src/ui/waves');
const { drawPart, keypadKey } = await import('../src/ui/draw');
const { savedPanel, TEMPLATES } = await import('../src/ui/panel');
const { cleanPart } = await import('../src/ui/sanitize');
const face = await import('../src/ui/face');
const { obstacles } = await import('../src/ui/layout');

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
    expect([...heldBy(example('ex-breakout'), 'ArrowLeft')]).toEqual([['k', 1 << 1]]);
    expect([...heldBy(example('ex-breakout'), 'ArrowRight')]).toEqual([['k', 1 << 2]]);
    expect([...heldBy(example('ex-breakout'), ' ')]).toEqual([['k', 1 << 6]]);
    [' ', 's', 'a', 'q', 'w', 'e', 'd', 'r'].forEach((key, i) => expect([...heldBy(example('ex-drums'), key)]).toEqual([['k', 1 << i]]));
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

describe('a panel of keys', () => {
  it('has the keys of the piano side by side, with the black ones over the white', () => {
    const piano = pianoPanel();
    const at = (key: number) => piano.find((k) => k.key === key)!;
    for (const { key, x, y, w, h } of piano) expect(keypadKey(44 + x + w / 2, 14 + y + h - 5, piano)).toBe(key);
    expect(piano.filter((k) => k.h < 100).map((k) => k.key)).toEqual([1, 3, 6, 8, 10, 13, 15]);
    expect(at(0).x + at(0).w).toBe(at(2).x);
    expect(keypadKey(44 + at(2).x + 2, 30, piano)).toBe(1);
    expect(keypadKey(10, 30, piano)).toBeNull();
    expect(panelSize(piano)).toEqual({ w: 340, h: 170 });
  });

  it('is only pressed inside a round key, not at its corners', () => {
    const panel = [{ key: 5, x: 0, y: 0, w: 40, h: 40, round: true, color: '#ffffff' }];
    expect(keypadKey(64, 34, panel)).toBe(5);
    expect(keypadKey(46, 16, panel)).toBeNull();
  });

  it('cleans a design that comes from a file', () => {
    const good = { key: 3, x: 10.4, y: 0, w: 30, h: 30, color: '#a0b1c2', round: true, text: 'Kick' };
    expect(cleanPanel([good])).toEqual([{ ...good, x: 10 }]);
    expect(cleanPanel([good, { ...good, x: 60 }, { ...good, key: 16 }, { ...good, key: 1.5 }, { ...good, key: 4, w: NaN }, null, 'x'])).toHaveLength(1);
    expect(cleanPanel([{ ...good, color: '"/><script>', text: 'a very long text', x: 9999, w: 1, h: 9999 }])).toEqual([{ key: 3, x: 586, y: 0, w: 14, h: 200, color: '#888888', round: true, text: 'a very lon' }]);
    for (const none of [undefined, 'piano', [], [{}]]) expect(cleanPanel(none)).toBeUndefined();
    const part = (extra: object) => cleanPart({ id: 'k', type: 'keypad', x: 0, y: 0, ...extra })!;
    expect(part({ panel: [good] }).panel).toHaveLength(1);
    expect(cleanPart({ id: 'b', type: 'button', panel: [good] })!.panel).toBeUndefined();
    // Circuits saved when the piano was only a name.
    expect(part({ look: 'piano' }).panel).toEqual(pianoPanel());
    expect(part({})).not.toHaveProperty('panel');
  });

  it('starts from designs that are saved whole, and draws their text safely', () => {
    for (const [name, make] of Object.entries(TEMPLATES)) {
      const { panel, keys } = savedPanel(make());
      expect(panel, name).toHaveLength(make().length);
      expect(cleanPanel(panel)).toEqual(panel);
      expect(cleanKeys(keys, 'keypad') ?? []).toEqual(name === 'grid' ? [] : keys.slice(0, (cleanKeys(keys, 'keypad') ?? []).length));
    }
    const drawn = drawPart({ id: 'k', type: 'keypad', x: 0, y: 0, panel: [{ key: 0, x: 0, y: 0, w: 40, h: 40, color: '#ffffff', text: '<b>&' }] }, () => 0, { keys: 1 });
    expect(drawn).not.toContain('<b>');
    expect(drawn).toContain('panel-key lit');
  });
});

describe('the screens above a chip', () => {
  const { around, faceBox, screensInside, screensShown } = face;
  const game: Part = { id: 'g', type: 'chip:ex-breakout', x: 100, y: 200 };
  const paths = (part: Part) => screensShown(part).map((s) => s.path);

  it('are the graphic ones, unless others are chosen', () => {
    expect(paths(game)).toEqual(['d']);
    expect(screensInside(game).map((s) => s.path)).toEqual(['d', 'lvl']);
    expect(paths({ ...game, screens: ['lvl', 'gone', 'L1', 'd/x'] })).toEqual(['lvl']);
    expect(paths({ ...game, screens: [] })).toEqual([]);
    expect(paths({ id: 'a', type: 'and', x: 0, y: 0 })).toEqual([]);
    expect(faceBox({ ...game, screens: [] })).toBeNull();
  });

  it('are over the chip, whose pins do not move, and wires go around them', () => {
    const box = faceBox(game)!;
    expect(box.y + box.h).toBeLessThan(0);
    expect(faceBox({ ...game, screens: ['d', 'lvl'] })!.w).toBeGreaterThan(box.w);
    expect(around([game]).top).toBeCloseTo(200 + box.y);
    expect(obstacles({ parts: [game], wires: [] })).toHaveLength(2);
  });

  it('are cleaned when they come from a file', () => {
    expect(cleanPart({ id: 'g', type: 'chip:x', screens: ['a/b', 3, null] })!.screens).toEqual(['a/b']);
    expect(cleanPart({ id: 'g', type: 'chip:x', screens: 'a' })).not.toHaveProperty('screens');
    expect(cleanPart({ id: 'g', type: 'and', screens: ['a'] })).not.toHaveProperty('screens');
  });
});
