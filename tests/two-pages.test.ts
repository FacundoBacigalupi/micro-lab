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
});
