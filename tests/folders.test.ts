import { beforeAll, describe, expect, it, vi } from 'vitest';

// The store reads the browser's storage when it loads: give it one that remembers.
const data = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
vi.stubGlobal('navigator', { language: 'es' });

let store: typeof import('../src/ui/store');

beforeAll(async () => {
  store = await import('../src/ui/store');
});

describe('folders inside folders', () => {
  it('lists the parents of a nested folder and tells the title from the path', () => {
    store.addFolder('A/B/C');
    expect(store.folders()).toEqual(['A', 'A/B', 'A/B/C']);
    expect(store.parentFolder('A/B/C')).toBe('A/B');
    expect(store.parentFolder('A')).toBeUndefined();
    expect(store.folderTitle('A/B/C')).toBe('C');
  });
  it('renames a folder with what is inside it, and moves the content up when it is removed', () => {
    store.library.push({ id: 'c1', name: 'chip', circuit: { parts: [], wires: [] }, folder: 'A/B' });
    store.changeFolder('A', 'Z');
    expect(store.folders()).toEqual(['Z', 'Z/B', 'Z/B/C']);
    expect(store.library.find((c) => c.id === 'c1')!.folder).toBe('Z/B');
    store.changeFolder('Z/B');
    expect(store.folders()).toEqual(['Z', 'Z/C']);
    expect(store.library.find((c) => c.id === 'c1')!.folder).toBe('Z');
    store.changeFolder('Z');
    expect(store.folders()).toEqual(['C']);
    expect(store.library.find((c) => c.id === 'c1')!.folder).toBeUndefined();
  });
});
