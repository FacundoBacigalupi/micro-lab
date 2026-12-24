import { describe, expect, it, vi } from 'vitest';
import { junctions, netJunctions } from '../src/ui/router';

/** The editor draws every frame: what it can keep between frames has to give the same answer as working it out again. */
describe('junctions of a net', () => {
  // A trunk from (0,0) to (60,0) with a branch that leaves it at (30,0).
  const trunk = [{ x: 0, y: 0 }, { x: 60, y: 0 }];
  const branch = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 40 }];

  it('are the same as working them out, and are kept for the same routes', () => {
    const paths = new Map([['a', trunk], ['b', branch]]);
    const first = netJunctions(paths, 'n1', ['a', 'b']);
    expect(first).toEqual(junctions([trunk, branch]));
    expect(first.length).toBeGreaterThan(0);
    expect(netJunctions(paths, 'n1', ['a', 'b'])).toBe(first);
  });

  it('are worked out again when the routes change, even for the same net and wires', () => {
    const before = new Map([['a', trunk], ['b', branch]]);
    expect(netJunctions(before, 'n1', ['a', 'b'])).toHaveLength(1);
    const moved = new Map([['a', trunk], ['b', [{ x: 0, y: 0 }, { x: 30, y: 0 }]]]);
    expect(netJunctions(moved, 'n1', ['a', 'b'])).toEqual(junctions([trunk, [{ x: 0, y: 0 }, { x: 30, y: 0 }]]));
    expect(netJunctions(moved, 'n1', ['a', 'b'])).toHaveLength(0);
  });

  it('keeps one answer per net', () => {
    const paths = new Map([['a', trunk], ['b', branch], ['c', trunk]]);
    expect(netJunctions(paths, 'n1', ['a', 'b'])).toHaveLength(1);
    expect(netJunctions(paths, 'n2', ['c'])).toHaveLength(0);
    expect(netJunctions(paths, 'n1', ['a', 'b'])).toHaveLength(1);
  });
});

describe('looking up a chip', () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
  vi.stubGlobal('navigator', { language: 'en' });
  const pack = (id: string, name: string) =>
    JSON.stringify({ format: 'micro-lab-extension', version: 1, id, name, groups: [{ id: '0', title: 'List', chips: [{ id: 'c', name, circuit: { parts: [{ id: 's', type: 'switch', x: 0, y: 0 }], wires: [] } }] }] });

  it('finds every example, and the ones of an extension as long as it is installed', async () => {
    vi.resetModules();
    const store = await import('../src/ui/store');
    const { EXAMPLES } = await import('../src/engine/examples');
    for (const example of EXAMPLES) expect(store.resolve(example.id)).toBe(example);
    const first = store.installExtension(pack('one', 'First'));
    const chip = first.groups[0].chips[0];
    expect(store.resolve(chip.id)).toBe(chip);
    expect(store.extensionChips()).toContain(chip);
    expect(store.chipName(chip.id)).toBe('First');
    // Installing the same pack again replaces its chips: the old ones are gone and the new ones are found.
    const again = store.installExtension(pack('one', 'Second'));
    expect(store.resolve(chip.id)).toBe(again.groups[0].chips[0]);
    expect(store.extensionChips()).toEqual(again.groups[0].chips);
    store.removeExtension('one');
    expect(store.resolve(chip.id)).toBeUndefined();
    expect(store.extensionChips()).toEqual([]);
  });

  it('prefers the chips of the library to the examples with the same id', async () => {
    vi.resetModules();
    const store = await import('../src/ui/store');
    const example = (await import('../src/engine/examples')).EXAMPLES[0];
    store.saveChip({ id: example.id, name: 'Mine', circuit: { parts: [], wires: [] } });
    expect(store.resolve(example.id)?.name).toBe('Mine');
    store.deleteChip(example.id);
    expect(store.resolve(example.id)).toBe(example);
  });
});
