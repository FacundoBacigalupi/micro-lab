import { describe, expect, it, vi } from 'vitest';

const data = new Map<string, string>();
let full = false;
vi.stubGlobal('localStorage', {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (full) throw new DOMException('quota', 'QuotaExceededError');
    data.set(k, v);
  },
  removeItem: (k: string) => void data.delete(k),
});
vi.stubGlobal('navigator', { language: 'en' });

const fresh = async () => {
  vi.resetModules();
  return import('../src/ui/store');
};
const circuit = { parts: [{ id: 's', type: 'switch', x: 0, y: 0 }], wires: [] };

describe('damaged values in the storage', () => {
  it('opens a board for every kind of damage in the open tabs', async () => {
    for (const tabs of [
      'not json',
      'null',
      '{"docs":[{"name":"no circuit"}],"active":0}',
      '{"docs":[],"active":3}',
      '{"docs":"x"}',
      `{"docs":[{"name":"ok","circuit":${JSON.stringify(circuit)},"chipId":null,"dirty":false}],"active":-1}`,
      `{"docs":[null,{"name":"ok","circuit":${JSON.stringify(circuit)}}],"active":7}`,
    ]) {
      data.set('micro-lab.tabs', tabs);
      const { loadTabs } = await fresh();
      const loaded = loadTabs();
      expect(loaded.docs.length).toBeGreaterThan(0);
      expect(loaded.active).toBeGreaterThanOrEqual(0);
      expect(loaded.active).toBeLessThan(loaded.docs.length);
      expect(Array.isArray(loaded.docs[loaded.active].circuit.parts)).toBe(true);
    }
  });

  it('reads lists of texts without throwing', async () => {
    const { readStrings } = await fresh();
    data.set('k', 'not json');
    expect(readStrings('k')).toEqual([]);
    data.set('k', '{"a":1}');
    expect(readStrings('k')).toEqual([]);
    data.set('k', '["a",3,"b"]');
    expect(readStrings('k')).toEqual(['a', 'b']);
  });

  it('survives a full storage and says so', async () => {
    const store = await fresh();
    const told = vi.fn();
    store.onStorageFull(told);
    full = true;
    expect(() => store.saveChip({ id: 'x', name: 'X', circuit } as never)).not.toThrow();
    expect(store.saveTabs([{ chipId: null, name: '', circuit, dirty: true } as never], 0)).toBe(false);
    expect(told).toHaveBeenCalledTimes(2);
    // What was saved stays in this page.
    expect(store.library.some((c) => c.id === 'x')).toBe(true);
    full = false;
  });

  it('reads damaged recent and favourite lists as empty or keeps the texts, and resets them', async () => {
    for (const bad of ['{}', 'null', '[1,null]', '"x"', '[null]', 'not json']) {
      data.set('micro-lab.recent', bad);
      data.set('micro-lab.favourites', bad);
      const { recent, favourites, pushRecent, toggleFavourite, resetBoard } = await fresh();
      expect(Array.isArray(recent) && recent.every((x) => typeof x === 'string')).toBe(true);
      expect(Array.isArray(favourites) && favourites.every((x) => typeof x === 'string')).toBe(true);
      pushRecent('and');
      toggleFavourite('or');
      resetBoard();
      expect(data.has('micro-lab.recent')).toBe(false);
      expect(data.has('micro-lab.favourites')).toBe(false);
    }
  });

  it('resets the boards but never the library', async () => {
    data.set('micro-lab.library', '[]');
    data.set('micro-lab.tabs', 'x');
    data.set('micro-lab.closed-groups', 'x');
    const { resetBoard } = await fresh();
    resetBoard();
    expect(data.has('micro-lab.tabs')).toBe(false);
    expect(data.has('micro-lab.closed-groups')).toBe(false);
    expect(data.has('micro-lab.library')).toBe(true);
  });
});
