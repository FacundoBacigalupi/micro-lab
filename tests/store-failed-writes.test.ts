import { describe, expect, it, vi } from 'vitest';

// A full storage, and a stored value that stops being readable while the page runs.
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
const chip = (id: string, name = id) => ({ id, name, circuit: { parts: [], wires: [] } });
const stored = () => (JSON.parse(data.get('micro-lab.library') ?? '[]') as { id: string; name: string }[]).map((c) => `${c.id}:${c.name}`).sort();

describe('a write that failed is still this page\'s change', () => {
  it('keeps a circuit saved while the storage was full when a later save works', async () => {
    data.clear();
    data.set('micro-lab.library', JSON.stringify([chip('Old1'), chip('Old2')]));
    const s = await fresh();
    full = true;
    s.saveChip(chip('Precious'));
    full = false;
    // The person frees room by deleting a circuit, as the message suggests.
    s.deleteChip('Old1');
    expect(s.library.map((c) => c.id).sort()).toEqual(['Old2', 'Precious']);
    expect(stored()).toEqual(['Old2:Old2', 'Precious:Precious']);
  });

  it('keeps a rename made while the storage was full', async () => {
    data.clear();
    data.set('micro-lab.library', JSON.stringify([chip('a'), chip('b')]));
    const s = await fresh();
    full = true;
    s.renameChip('a', 'A2');
    full = false;
    s.renameChip('b', 'B2');
    expect(stored()).toEqual(['a:A2', 'b:B2']);
  });

  it('keeps a folder made while the storage was full', async () => {
    data.clear();
    const s = await fresh();
    full = true;
    s.addFolder('F');
    full = false;
    s.addFolder('G');
    expect(JSON.parse(data.get('micro-lab.folders')!).sort()).toEqual(['F', 'G']);
  });

  it('does not empty the library when the stored one turns unreadable while the page runs', async () => {
    data.clear();
    data.set('micro-lab.library', JSON.stringify([chip('a'), chip('b')]));
    const s = await fresh();
    for (const damage of ['not json', '{"a":1}']) {
      data.set('micro-lab.library', damage);
      s.saveChip(chip('c', damage));
      expect(s.library.map((c) => c.id).sort()).toEqual(['a', 'b', 'c']);
      expect(stored()).toEqual(['a:a', 'b:b', `c:${damage}`]);
      data.set('micro-lab.library', JSON.stringify([chip('a'), chip('b'), chip('c')]));
    }
    // Folders: the same.
    data.set('micro-lab.folders', 'not json');
    s.addFolder('F');
    expect(JSON.parse(data.get('micro-lab.folders')!)).toEqual(['F']);
  });
});
