import { EXAMPLES } from '../engine/examples';
import { chipId } from '../engine/parts';
import type { ChipDef, Circuit } from '../engine/types';
import { t, type Key } from './i18n';

const LIBRARY_KEY = 'micro-lab.library';
const DRAFT_KEY = 'micro-lab.draft';
const TABS_KEY = 'micro-lab.tabs';

/** What is on the board. `chipId` is set once it has been saved or opened. */
export interface Doc {
  chipId: string | null;
  name: string;
  circuit: Circuit;
  dirty: boolean;
  /** Shown in a tab that closes on leaving it, until changed or double clicked. */
  preview?: boolean;
}

function read<T>(key: string, fallback: T): T {
  try {
    const text = localStorage.getItem(key);
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
}

export const library: ChipDef[] = read<ChipDef[]>(LIBRARY_KEY, []);

export const resolve = (id: string): ChipDef | undefined =>
  library.find((c) => c.id === id) ?? EXAMPLES.find((c) => c.id === id);

export const isOwn = (id: string | null): boolean => library.some((c) => c.id === id);

/** Name to show: examples are translated, own chips keep the name given. */
export function chipName(id: string): string | undefined {
  const chip = resolve(id);
  return chip && (isOwn(id) ? chip.name : t(id as Key));
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function persist(): void {
  localStorage.setItem(LIBRARY_KEY, JSON.stringify(library));
}

export function saveChip(chip: ChipDef): void {
  const copy = structuredClone(chip);
  const index = library.findIndex((c) => c.id === chip.id);
  if (index >= 0) library[index] = copy;
  else library.push(copy);
  persist();
}

/** Own chips that place chip `id` directly. */
export function usersOf(id: string): ChipDef[] {
  return library.filter((c) => c.circuit.parts.some((p) => chipId(p.type) === id));
}

export function deleteChip(id: string): void {
  const index = library.findIndex((c) => c.id === id);
  if (index >= 0) library.splice(index, 1);
  persist();
}

export function loadTabs(): { docs: Doc[]; active: number } {
  // Before there were tabs, only one board was kept.
  const single = read<Doc>(DRAFT_KEY, { chipId: null, name: '', circuit: { parts: [], wires: [] }, dirty: false });
  const saved = read(TABS_KEY, { docs: [single], active: 0 });
  return saved.docs.length ? { docs: saved.docs, active: Math.min(saved.active, saved.docs.length - 1) } : { docs: [single], active: 0 };
}

export function saveTabs(docs: Doc[], active: number): void {
  localStorage.setItem(TABS_KEY, JSON.stringify({ docs, active }));
}

export function exportLibrary(): string {
  return JSON.stringify({ format: 'logic-lab', version: 1, chips: library }, null, 2);
}

/** Adds or replaces the chips of an exported file. Returns how many were read. */
export function importLibrary(text: string): number {
  const data = JSON.parse(text) as { format?: string; chips?: ChipDef[] };
  const valid =
    data.format === 'logic-lab' &&
    Array.isArray(data.chips) &&
    data.chips.every((c) => typeof c.id === 'string' && typeof c.name === 'string' && Array.isArray(c.circuit?.parts) && Array.isArray(c.circuit?.wires));
  if (!valid) throw new Error(t('badFile'));
  data.chips!.forEach(saveChip);
  return data.chips!.length;
}
