import { EXAMPLES } from '../engine/examples';
import { chipId } from '../engine/parts';
import type { ChipDef, Circuit, Part } from '../engine/types';
import { t, type Key } from './i18n';
import { cleanChip } from './sanitize';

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
  /** What was open in the tab when the page was left: the board whose code is shown, how, and the selection. */
  ui?: { coding: string | null; codeTab: boolean; codeFull: boolean; selected: string[] };
}

function read<T>(key: string, fallback: T): T {
  try {
    const text = localStorage.getItem(key);
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
}

const readChips = (key: string): ChipDef[] => {
  const list = read<unknown>(key, []);
  return Array.isArray(list) ? list.flatMap((c) => cleanChip(c) ?? []) : [];
};

export const library: ChipDef[] = readChips(LIBRARY_KEY);

/**
 * A pack of circuits that someone shared as a file. It is plain data, with no code, so installing
 * one cannot run anything: its circuits show up as examples under the extension's name.
 */
export interface UserExtension {
  format: 'micro-lab-extension';
  version: 1;
  id: string;
  name: string;
  description: string;
  groups: { id: string; title: string; chips: ChipDef[] }[];
}

const USER_EXTENSIONS_KEY = 'micro-lab.user-extensions';
/** Installed extensions as stored; anything that is not a pack, or has chips that cannot be read, is left out. */
const readExtensions = (): UserExtension[] => {
  const list = read<unknown>(USER_EXTENSIONS_KEY, []);
  if (!Array.isArray(list)) return [];
  return list.flatMap((e): UserExtension[] => {
    if (typeof e?.id !== 'string' || typeof e.name !== 'string' || !Array.isArray(e.groups)) return [];
    const groups = e.groups.flatMap((g: { id?: unknown; title?: unknown; chips?: unknown }) =>
      typeof g?.id === 'string' && typeof g.title === 'string' && Array.isArray(g.chips) ? [{ id: g.id, title: g.title, chips: g.chips.flatMap((c) => cleanChip(c) ?? []) }] : [],
    );
    return [{ format: 'micro-lab-extension', version: 1, id: e.id, name: e.name, description: typeof e.description === 'string' ? e.description : '', groups }];
  });
};
export const userExtensions: UserExtension[] = readExtensions();
export const extensionChips = (): ChipDef[] => userExtensions.flatMap((e) => e.groups.flatMap((g) => g.chips));
const saveExtensions = () => localStorage.setItem(USER_EXTENSIONS_KEY, JSON.stringify(userExtensions));

export const resolve = (id: string): ChipDef | undefined =>
  library.find((c) => c.id === id) ?? EXAMPLES.find((c) => c.id === id) ?? extensionChips().find((c) => c.id === id);

export const isOwn = (id: string | null): boolean => library.some((c) => c.id === id);

/** Name to show: examples are translated, own chips keep the name given. */
export function chipName(id: string): string | undefined {
  const chip = resolve(id);
  return chip && (isOwn(id) || extensionChips().includes(chip) ? chip.name : t(id as Key));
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

/** A folder inside another is named with the path of its parent, `Parent/Child`. */
export const parentFolder = (name: string): string | undefined => (name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : undefined);
export const folderTitle = (name: string): string => name.slice(name.lastIndexOf('/') + 1);

/** Folders of the library, the empty ones and the parents of the nested ones included. */
export const folders = (): string[] => {
  const all = new Set<string>();
  for (const name of [...created, ...library.flatMap((c) => c.folder ?? [])]) {
    // Every folder on the way down to this one exists too.
    for (let at = name.indexOf('/'); at >= 0; at = name.indexOf('/', at + 1)) all.add(name.slice(0, at));
    all.add(name);
  }
  return [...all].sort((a, b) => a.localeCompare(b));
};

function persistFolders(): void {
  localStorage.setItem(FOLDERS_KEY, JSON.stringify(created));
}

export function addFolder(name: string): void {
  if (!folders().includes(name)) created.push(name);
  persistFolders();
}

/**
 * Renames a folder, or removes it when `to` is undefined; its chips are kept. What is inside it follows: renamed
 * with it, or, when it is removed, moved up to the folder it was in.
 */
export function changeFolder(from: string, to?: string): void {
  const target = to ?? parentFolder(from);
  const move = (name: string): string | undefined => {
    if (name === from) return to;
    if (!name.startsWith(`${from}/`)) return name;
    const rest = name.slice(from.length + 1);
    return target ? `${target}/${rest}` : rest;
  };
  const moved = created.flatMap((name) => move(name) ?? []);
  created.splice(0, created.length, ...new Set(moved));
  if (to && !created.includes(to)) created.push(to);
  persistFolders();
  // The circuits of a removed folder go up to the folder it was in.
  for (const chip of library) if (chip.folder) chip.folder = chip.folder === from ? target : move(chip.folder);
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
  const data = JSON.parse(text) as { format?: string; chips?: unknown };
  const chips = Array.isArray(data?.chips) ? data.chips.map(cleanChip) : [];
  if (data?.format !== 'logic-lab' || !Array.isArray(data.chips) || chips.some((c) => c === null)) throw new Error(t('badFile'));
  const clean = chips as ChipDef[];
  clean.forEach(saveChip);
  return clean.length;
}

/** Reads an extension file and installs it, replacing an older one with the same id. Returns it. */
export function installExtension(text: string): UserExtension {
  const data = JSON.parse(text) as Partial<UserExtension>;
  const valid =
    data.format === 'micro-lab-extension' &&
    typeof data.id === 'string' &&
    /^[a-z0-9-]{1,40}$/.test(data.id) &&
    typeof data.name === 'string' &&
    Array.isArray(data.groups) &&
    data.groups.every((g) => typeof g?.title === 'string' && Array.isArray(g.chips) && g.chips.every((c) => cleanChip(c) !== null));
  if (!valid) throw new Error(t('badExtension'));
  // From here on only the checked copy of every chip is used.
  const groups = data.groups!.map((g) => ({ title: g.title, chips: g.chips.map((c) => cleanChip(c)!) }));
  // Chip ids get the extension's name in front, so that they never collide with the user's own.
  const renamed = new Map<string, string>();
  for (const g of groups) for (const c of g.chips) renamed.set(c.id, `ex-x.${data.id}.${c.id}`);
  const extension: UserExtension = {
    format: 'micro-lab-extension',
    version: 1,
    id: data.id!,
    name: data.name!,
    description: typeof data.description === 'string' ? data.description : '',
    groups: groups.map((g, i) => ({
      id: `x.${data.id}.${i}`,
      title: g.title,
      chips: g.chips.map((c) => ({
        id: renamed.get(c.id)!,
        name: c.name,
        ports: c.ports,
        circuit: {
          wires: c.circuit.wires,
          parts: c.circuit.parts.map((p) => {
            const inner = chipId(p.type);
            return inner && renamed.has(inner) ? { ...p, type: `chip:${renamed.get(inner)}` as Part['type'] } : p;
          }),
        },
      })),
    })),
  };
  const at = userExtensions.findIndex((e) => e.id === extension.id);
  if (at >= 0) userExtensions.splice(at, 1, extension);
  else userExtensions.push(extension);
  saveExtensions();
  return extension;
}

export function removeExtension(id: string): void {
  const at = userExtensions.findIndex((e) => e.id === id);
  if (at >= 0) userExtensions.splice(at, 1);
  saveExtensions();
}

/** The user's own circuits as an extension file; the folders become its lists. */
export function exportExtension(name: string, description: string): string {
  const groups = new Map<string, ChipDef[]>();
  for (const c of library) {
    const list = groups.get(c.folder ?? name) ?? [];
    list.push({ id: c.id, name: c.name, ports: c.ports, circuit: c.circuit });
    groups.set(c.folder ?? name, list);
  }
  const slug = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'pack';
  const pack: UserExtension = {
    format: 'micro-lab-extension',
    version: 1,
    id: slug,
    name,
    description,
    groups: [...groups].map(([title, chips], i) => ({ id: String(i), title, chips })),
  };
  return JSON.stringify(pack, null, 2);
}
