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

const RECENT_KEY = 'micro-lab.recent';
const FAVOURITES_KEY = 'micro-lab.favourites';
/** Part types (or `chip:id`) used last, newest first, and the ones the user pinned. */
export const recent = read<string[]>(RECENT_KEY, []);
export const favourites = read<string[]>(FAVOURITES_KEY, []);

export function pushRecent(type: string): void {
  const rest = recent.filter((it) => it !== type);
  recent.splice(0, recent.length, type, ...rest.slice(0, 7));
  localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
}

export function toggleFavourite(type: string): void {
  const index = favourites.indexOf(type);
  if (index >= 0) favourites.splice(index, 1);
  else favourites.push(type);
  localStorage.setItem(FAVOURITES_KEY, JSON.stringify(favourites));
}

function persist(): void {
  localStorage.setItem(LIBRARY_KEY, JSON.stringify(library));
}

export function saveChip(chip: ChipDef): void {
  const copy = structuredClone(chip);
  const index = library.findIndex((c) => c.id === chip.id);
  // Saving a chip again leaves it in its folder.
  if (index >= 0) library[index] = { folder: library[index].folder, ...copy };
  else library.push(copy);
  persist();
}

export function renameChip(id: string, name: string): void {
  const chip = library.find((c) => c.id === id);
  if (!chip) return;
  chip.name = name;
  persist();
}

const FOLDERS_KEY = 'micro-lab.folders';
const created = read<string[]>(FOLDERS_KEY, []);

/** Folders of the library, the empty ones included. */
export const folders = (): string[] =>
  [...new Set([...created, ...library.flatMap((c) => c.folder ?? [])])].sort((a, b) => a.localeCompare(b));

function persistFolders(): void {
  localStorage.setItem(FOLDERS_KEY, JSON.stringify(created));
}

export function addFolder(name: string): void {
  if (!folders().includes(name)) created.push(name);
  persistFolders();
}

/** Renames a folder, or removes it when `to` is undefined; its chips are kept. */
export function changeFolder(from: string, to?: string): void {
  if (to) addFolder(to);
  const index = created.indexOf(from);
  if (index >= 0 && from !== to) created.splice(index, 1);
  persistFolders();
  for (const chip of library) if (chip.folder === from) chip.folder = to;
  persist();
}

export function moveChip(id: string, folder?: string): void {
  const chip = library.find((c) => c.id === id);
  if (!chip) return;
  // The folder left behind stays, even if it is now empty.
  if (chip.folder) addFolder(chip.folder);
  chip.folder = folder;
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
