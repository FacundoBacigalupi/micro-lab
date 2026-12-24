import { describe, expect, it, vi } from 'vitest';

// Two pages of the app share one storage: each loads its own copy of the store.
const data = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
vi.stubGlobal('navigator', { language: 'en' });

const page = async () => {
  vi.resetModules();
  return import('../src/ui/store');
};
const chip = (id: string) => ({ id, name: id, circuit: { parts: [], wires: [] } });
const stored = () => (JSON.parse(data.get('micro-lab.library') ?? '[]') as { id: string }[]).map((c) => c.id).sort();

describe('two pages of the app on one storage', () => {
  it('keeps what each one saved', async () => {
    const a = await page();
    const b = await page();
    a.saveChip(chip('from-a'));
    b.saveChip(chip('from-b'));
    expect(stored()).toEqual(['from-a', 'from-b']);
    expect(b.library.map((c) => c.id).sort()).toEqual(['from-a', 'from-b']);
  });

  it('keeps a deletion and does not bring a deleted chip back', async () => {
    const a = await page();
    const b = await page();
    expect(a.library.map((c) => c.id).sort()).toEqual(['from-a', 'from-b']);
    a.deleteChip('from-a');
    b.saveChip(chip('from-b2'));
    expect(stored()).toEqual(['from-b', 'from-b2']);
    // A rename in one page and a new chip in the other.
    a.renameChip('from-b', 'Renamed');
    b.saveChip(chip('from-b3'));
    a.saveChip(chip('from-a2'));
    expect(stored()).toEqual(['from-a2', 'from-b', 'from-b2', 'from-b3']);
    expect(JSON.parse(data.get('micro-lab.library')!).find((c: { id: string }) => c.id === 'from-b').name).toBe('Renamed');
  });

  it('keeps the folders of both pages', async () => {
    const a = await page();
    const b = await page();
    a.addFolder('One');
    b.addFolder('Two');
    expect(JSON.parse(data.get('micro-lab.folders')!).sort()).toEqual(['One', 'Two']);
    a.changeFolder('One');
    expect(JSON.parse(data.get('micro-lab.folders')!)).toEqual(['Two']);
  });
  describe('the open boards', () => {
    const doc = (name: string) => ({ chipId: null, name, circuit: { parts: [{ id: 'p', type: 'and' as const, x: 0, y: 0 }], wires: [] }, dirty: true });
    const names = () => (JSON.parse(data.get('micro-lab.tabs')!).docs as { name: string }[]).map((d) => d.name).sort();

    it('keeps the boards of both pages when each saves', async () => {
      data.delete('micro-lab.tabs');
      const a = await page();
      const b = await page();
      const mine = [doc('from-a')];
      const theirs = [doc('from-b')];
      a.saveTabs(mine, 0);
      b.saveTabs(theirs, 0);
      expect(names()).toEqual(['from-a', 'from-b']);
      // Each page goes on with its own list, and the other one's board is still stored.
      a.saveTabs(mine, 0);
      expect(names()).toEqual(['from-a', 'from-b']);
      expect(JSON.parse(data.get('micro-lab.tabs')!).active).toBe(0);
    });

    it('drops a board its own page closed, and takes the edits of the board it keeps', async () => {
      const a = await page();
      const loaded = a.loadTabs();
      expect(loaded.docs.map((d) => d.name).sort()).toEqual(['from-a', 'from-b']);
      const keep = loaded.docs.find((d) => d.name === 'from-a')!;
      keep.name = 'edited';
      a.saveTabs([keep], 0);
      expect(names()).toEqual(['edited']);
    });

    it('does not keep an empty untouched board for the other page, and loads old data without ids', async () => {
      data.set('micro-lab.tabs', JSON.stringify({ docs: [{ chipId: null, name: 'old', circuit: { parts: [], wires: [] }, dirty: false }], active: 0 }));
      const a = await page();
      const b = await page();
      const loaded = a.loadTabs();
      expect(loaded.docs[0].name).toBe('old');
      expect(loaded.docs[0].tabId).toBeTruthy();
      b.saveTabs([{ chipId: null, name: '', circuit: { parts: [], wires: [] }, dirty: false }], 0);
      a.saveTabs([doc('real')], 0);
      expect(names()).toEqual(['real']);
    });
  });
});
