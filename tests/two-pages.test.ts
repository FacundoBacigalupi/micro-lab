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
  it('keeps the extensions each page installed, and a removal', async () => {
    data.delete('micro-lab.user-extensions');
    const a = await page();
    const b = await page();
    const pack = (id: string) => JSON.stringify({ format: 'micro-lab-extension', id, name: id, groups: [{ title: 't', chips: [chip(`c-${id}`)] }] });
    const ids = () => (JSON.parse(data.get('micro-lab.user-extensions')!) as { id: string }[]).map((e) => e.id).sort();
    a.installExtension(pack('one'));
    b.installExtension(pack('two'));
    expect(ids()).toEqual(['one', 'two']);
    a.removeExtension('one');
    b.installExtension(pack('three'));
    expect(ids()).toEqual(['three', 'two']);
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

    it('takes in a board the other page opens while this one runs, once, without touching its own', async () => {
      data.delete('micro-lab.tabs');
      const a = await page();
      const b = await page();
      const mine = [doc('from-a')];
      a.saveTabs(mine, 0);
      const seen: string[][] = [];
      a.onTabsOpenedElsewhere((docs) => seen.push(docs.map((d) => d.name)));
      // Nothing new yet: the storage holds only what this page has.
      expect(a.takeInTabs()).toEqual([]);
      const theirs = [doc('from-b')];
      b.saveTabs(theirs, 0);
      expect(a.takeInTabs().map((d) => d.name)).toEqual(['from-b']);
      // The same event again, or a second one with nothing new, adds nothing.
      expect(a.takeInTabs()).toEqual([]);
      b.saveTabs(theirs, 0);
      expect(a.takeInTabs()).toEqual([]);
      expect(seen).toEqual([['from-b']]);
      // This page now saves its own board and the one it took in: one copy of each.
      const taken = JSON.parse(data.get('micro-lab.tabs')!).docs.find((d: { name: string }) => d.name === 'from-b');
      a.saveTabs([...mine, taken], 0);
      expect(names()).toEqual(['from-a', 'from-b']);
      // A board this page closed does not come back from the storage when the other page saves.
      a.saveTabs(mine, 0);
      b.saveTabs([taken], 0);
      expect(a.takeInTabs()).toEqual([]);
      // An empty untouched board of the other page is not taken in.
      b.saveTabs([{ chipId: null, name: '', circuit: { parts: [], wires: [] }, dirty: false }], 0);
      expect(a.takeInTabs()).toEqual([]);
    });

    it('does not write over a board this page never edited with an old copy', async () => {
      data.delete('micro-lab.tabs');
      const board = (n: number) => ({ chipId: null, name: 'shared', tabId: 'shared-1', circuit: { parts: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, type: 'and' as const, x: i, y: 0 })), wires: [] }, dirty: true });
      const parts = () => (JSON.parse(data.get('micro-lab.tabs')!).docs as { circuit: { parts: unknown[] } }[]).map((d) => d.circuit.parts.length);
      data.set('micro-lab.tabs', JSON.stringify({ docs: [board(1)], active: 0 }));
      // Both pages load the board at the start.
      const a = await page();
      const b = await page();
      const mineA = a.loadTabs().docs;
      const mineB = b.loadTabs().docs;
      // Page A adds four parts and saves; page B never edits it and is closed after.
      mineA[0].circuit = board(5).circuit;
      a.saveTabs(mineA, 0);
      expect(parts()).toEqual([5]);
      b.saveTabs(mineB, 0);
      expect(parts()).toEqual([5]);
      // What B does change is written.
      mineB[0].circuit = board(7).circuit;
      b.saveTabs(mineB, 0);
      expect(parts()).toEqual([7]);
      // A board taken in from the other page counts as not edited here as well.
      const c = await page();
      const mineC = [{ ...board(2), tabId: 'own-c', name: 'c' }];
      c.saveTabs(mineC, 0);
      const taken: ReturnType<typeof c.takeInTabs> = [];
      a.onTabsOpenedElsewhere((docs) => taken.push(...docs));
      a.takeInTabs();
      const d = await page();
      const mineD = d.loadTabs().docs.filter((x) => x.tabId === 'own-c');
      mineC[0].circuit = board(3).circuit;
      c.saveTabs(mineC, 0);
      d.saveTabs(mineD, 0);
      expect(JSON.parse(data.get('micro-lab.tabs')!).docs.find((x: { tabId: string }) => x.tabId === 'own-c').circuit.parts.length).toBe(3);
    });

    it('refreshes a board that the other page changed and this one never edited, and keeps local edits', async () => {
      data.delete('micro-lab.tabs');
      const board = (n: number, extra = {}) => ({ chipId: null, name: 'shared', tabId: 'look-1', circuit: { parts: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, type: 'and' as const, x: i, y: 0 })), wires: [] }, dirty: true, ...extra });
      const parts = () => (JSON.parse(data.get('micro-lab.tabs')!).docs as { circuit: { parts: unknown[] } }[]).map((d) => d.circuit.parts.length);
      data.set('micro-lab.tabs', JSON.stringify({ docs: [board(1)], active: 0 }));
      const a = await page();
      const b = await page();
      const mineA = a.loadTabs().docs;
      const mineB = b.loadTabs().docs;
      // Nothing changed yet: nothing to take in.
      expect(a.takeInChanges(mineA)).toEqual([]);
      // B edits and saves; A only looked.
      mineB[0].circuit = board(4).circuit;
      b.saveTabs(mineB, 0);
      const seen: number[] = [];
      a.onTabsChangedElsewhere(() => mineA, (docs) => seen.push(...docs.map((d) => d.circuit.parts.length)));
      a.takeInStorageEvent();
      expect(seen).toEqual([4]);
      // Reported once; A applies it and its next save does not write an old copy.
      a.takeInStorageEvent();
      expect(seen).toEqual([4]);
      mineA[0].circuit = board(4).circuit;
      a.saveTabs(mineA, 0);
      expect(parts()).toEqual([4]);
      // Now A edits, and B changes the board again: A keeps its edit, and its save is the one that stays.
      mineA[0].circuit = board(6).circuit;
      b.saveTabs([{ ...mineB[0], circuit: board(9).circuit }], 0);
      expect(a.takeInChanges(mineA)).toEqual([]);
      a.saveTabs(mineA, 0);
      expect(parts()).toEqual([6]);
    });

    it('does not pass a preview tab to the other page', async () => {
      data.delete('micro-lab.tabs');
      const a = await page();
      const b = await page();
      const seen: string[] = [];
      a.onTabsOpenedElsewhere((docs) => seen.push(...docs.map((d) => d.name)));
      a.saveTabs([doc('mine')], 0);
      b.saveTabs([{ ...doc('looking'), preview: true }, doc('kept')], 0);
      const taken = a.takeInTabs();
      expect(taken.map((d) => d.name)).toEqual(['kept']);
      a.saveTabs([doc('mine'), ...taken], 0);
      expect(names()).toEqual(['kept', 'mine']);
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
