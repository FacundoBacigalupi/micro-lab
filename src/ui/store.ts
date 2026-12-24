import { EXAMPLES } from '../engine/examples';
import { chipId } from '../engine/parts';
import type { ChipDef, Circuit, Part } from '../engine/types';
import { t, type Key } from './i18n';
import { cleanChip, cleanCircuit } from './sanitize';

const LIBRARY_KEY = 'micro-lab.library';
const DRAFT_KEY = 'micro-lab.draft';
const TABS_KEY = 'micro-lab.tabs';

/** What is on the board. `chipId` is set once it has been saved or opened. */
export interface Doc {
  chipId: string | null;
  name: string;
  circuit: Circuit;
  dirty: boolean;
  /** Names this board among the open ones, so that two pages of the app can merge what each has open. Given when first saved. */
  tabId?: string;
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

/** The parsed value of a key; `undefined` when it is missing and `UNREADABLE` when it cannot be read or is not JSON. */
const UNREADABLE = Symbol('unreadable');
function readStored(key: string): unknown {
  try {
    const text = localStorage.getItem(key);
    return text === null ? undefined : JSON.parse(text);
  } catch {
    return UNREADABLE;
  }
}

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
/** The chips of the installed extensions, and by id; kept until an extension is installed or removed (see `saveExtensions`). */
let extensionCache: { list: ChipDef[]; byId: Map<string, ChipDef> } | undefined;
const extensionIndex = () => {
  if (!extensionCache) {
    const list = userExtensions.flatMap((e) => e.groups.flatMap((g) => g.chips));
    const byId = new Map<string, ChipDef>();
    for (const c of list) if (!byId.has(c.id)) byId.set(c.id, c);
    extensionCache = { list, byId };
  }
  return extensionCache;
};
export const extensionChips = (): ChipDef[] => extensionIndex().list;
/** As the library: what the storage held when this page last read or wrote it, so that a save keeps what another page installed. */
let extensionsBase = new Map<string, string>(userExtensions.map((e) => [e.id, JSON.stringify(e)]));
const saveExtensions = () => {
  extensionCache = undefined;
  const raw = readStored(USER_EXTENSIONS_KEY);
  const readable = raw === undefined || Array.isArray(raw);
  const storedList = readable ? readExtensions() : [];
  if (readable) userExtensions.splice(0, userExtensions.length, ...mergeById(storedList, userExtensions, extensionsBase));
  if (safeSet(USER_EXTENSIONS_KEY, JSON.stringify(userExtensions))) {
    extensionsBase = baseOf(userExtensions);
    return true;
  }
  if (readable) extensionsBase = baseOf(storedList);
  return false;
};

/** The built-in examples by id: the list never changes after the page loads. */
const exampleById = new Map<string, ChipDef>();
for (const c of EXAMPLES) if (!exampleById.has(c.id)) exampleById.set(c.id, c);

export const resolve = (id: string): ChipDef | undefined => library.find((c) => c.id === id) ?? exampleById.get(id) ?? extensionIndex().byId.get(id);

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
export const recent = readStrings(RECENT_KEY);
export const favourites = readStrings(FAVOURITES_KEY);

export function pushRecent(type: string): void {
  const rest = recent.filter((it) => it !== type);
  recent.splice(0, recent.length, type, ...rest.slice(0, 7));
  safeSet(RECENT_KEY, JSON.stringify(recent));
}

export function toggleFavourite(type: string): void {
  const index = favourites.indexOf(type);
  if (index >= 0) favourites.splice(index, 1);
  else favourites.push(type);
  safeSet(FAVOURITES_KEY, JSON.stringify(favourites));
}

/**
 * What the library looked like when this page last read or wrote the storage, by chip id. Another page of the app
 * (another browser tab) may have saved since: comparing with this lets a write keep what the other one did.
 */
let libraryBase = new Map<string, string>(library.map((c) => [c.id, JSON.stringify(c)]));

/**
 * What is stored merged with what this page has, by `id`: what this page changed since `base` wins; what it deleted
 * stays deleted; what is new in the storage is kept, and what only this page has is kept unless the other page deleted it.
 */
function mergeById<T extends { id: string }>(stored: T[], here: T[], base: Map<string, string>): T[] {
  const mine = new Map(here.map((c) => [c.id, c]));
  const merged: T[] = [];
  const seen = new Set<string>();
  for (const item of stored) {
    seen.add(item.id);
    const mineItem = mine.get(item.id);
    // Deleted here since the base: gone. Changed here: this page's copy. Otherwise the stored one is the newest.
    if (!mineItem) {
      if (base.get(item.id) === undefined) merged.push(item);
    } else merged.push(JSON.stringify(mineItem) !== base.get(item.id) ? mineItem : item);
  }
  // What this page has that the storage lacks: new here, or deleted by the other page while untouched here.
  for (const item of here) if (!seen.has(item.id) && JSON.stringify(item) !== base.get(item.id)) merged.push(item);
  return merged;
}
const baseOf = <T extends { id: string }>(list: T[]) => new Map(list.map((c) => [c.id, JSON.stringify(c)]));

/**
 * The storage as it is now, merged with this page's changes since `libraryBase`: what this page changed wins. `stored`
 * is what the storage held (null when it cannot be read, which tells nothing: this page's library is kept as it is).
 */
function mergeLibrary(): { merged: ChipDef[]; stored: Map<string, string> | null } {
  const raw = readStored(LIBRARY_KEY);
  if (raw === UNREADABLE || (raw !== undefined && !Array.isArray(raw))) return { merged: [...library], stored: null };
  const storedChips = Array.isArray(raw) ? raw.flatMap((c) => cleanChip(c) ?? []) : [];
  return { merged: mergeById(storedChips, library, libraryBase), stored: baseOf(storedChips) };
}

let onQuota: (() => void) | undefined;
/** Called when the browser refuses to store something because its storage is full. */
export function onStorageFull(callback: () => void): void {
  onQuota = callback;
}

/** Stores a value; returns false (and tells the page) when the storage is full or not available. */
export function safeSet(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    onQuota?.();
    return false;
  }
}

function persist(): void {
  const { merged, stored } = mergeLibrary();
  library.splice(0, library.length, ...merged);
  // The base moves only when the write went through: after a failed one, what was not stored still counts as this
  // page's change, so the next merge keeps it instead of reading it as something the other page deleted.
  if (safeSet(LIBRARY_KEY, JSON.stringify(library))) libraryBase = new Map(library.map((c) => [c.id, JSON.stringify(c)]));
  else if (stored) libraryBase = stored;
}

let onOtherPage: (() => void) | undefined;
/** Called when another page of the app changed the library or the folders, after this page has taken it in. */
export function onLibraryChanged(callback: () => void): void {
  onOtherPage = callback;
}
if (typeof addEventListener === 'function') {
  addEventListener('storage', (event) => {
    if (event.key !== LIBRARY_KEY && event.key !== FOLDERS_KEY) return;
    const { merged, stored } = mergeLibrary();
    library.splice(0, library.length, ...merged);
    // What the storage holds, not the merge: this page's changes that were not stored yet stay changes.
    if (stored) libraryBase = stored;
    const others = mergeFolders();
    if (others) foldersBase = others;
    onOtherPage?.();
  });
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
const created = ((): string[] => {
  const list = read<unknown>(FOLDERS_KEY, []);
  return Array.isArray(list) ? list.filter((n): n is string => typeof n === 'string') : [];
})();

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

let foldersBase = new Set(created);

/**
 * The folders in storage now, with what this page added or removed since `foldersBase`. Returns what the storage held
 * (null when it cannot be read: then this page's folders stay as they are).
 */
function mergeFolders(): Set<string> | null {
  const raw = readStored(FOLDERS_KEY);
  if (raw === UNREADABLE || (raw !== undefined && !Array.isArray(raw))) return null;
  const others = new Set(Array.isArray(raw) ? raw.filter((n): n is string => typeof n === 'string') : []);
  const mine = new Set(created);
  const result = [...new Set([...others, ...mine, ...foldersBase])].filter((name) => {
    if (mine.has(name) && !foldersBase.has(name)) return true;
    if (!mine.has(name) && foldersBase.has(name)) return false;
    return others.has(name);
  });
  created.splice(0, created.length, ...result);
  return others;
}

function persistFolders(): void {
  const others = mergeFolders();
  // As with the library, the base moves only when the write went through.
  if (safeSet(FOLDERS_KEY, JSON.stringify(created))) foldersBase = new Set(created);
  else if (others) foldersBase = others;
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

/** A board as stored, with every field of the right kind; null when it has no circuit to speak of. */
function cleanDoc(raw: unknown): Doc | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const d = raw as Partial<Doc> & { ui?: Partial<NonNullable<Doc['ui']>> };
  const circuit = cleanCircuit(d.circuit);
  if (!circuit) return null;
  const doc: Doc = { chipId: typeof d.chipId === 'string' ? d.chipId : null, name: typeof d.name === 'string' ? d.name : '', circuit, dirty: d.dirty === true };
  if (d.preview === true) doc.preview = true;
  if (typeof d.tabId === 'string' && d.tabId) doc.tabId = d.tabId;
  const ui = d.ui;
  if (ui && typeof ui === 'object' && Array.isArray(ui.selected) && ui.selected.every((id) => typeof id === 'string')) {
    doc.ui = { coding: typeof ui.coding === 'string' ? ui.coding : null, codeTab: ui.codeTab === true, codeFull: ui.codeFull === true, selected: ui.selected };
  }
  return doc;
}

/** Ids of the open boards this page has held: one that is in the storage but not here and was never held here belongs to another page. */
const heldTabs = new Set<string>();
let tabCounter = 0;
const newTabId = () => `${Date.now().toString(36)}-${(tabCounter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * What each board looked like when this page last read it from the storage or wrote it there, by tab id. A board that
 * is still like this was not changed here, so a copy another page stored since is newer and is the one to keep.
 */
const tabBase = new Map<string, string>();
/** The part of a board that an edit changes (not the open code and selection, which change with no edit), as text. */
const fingerprint = (doc: Doc, circuit = JSON.stringify(doc.circuit)): string => `${doc.chipId}\u0000${doc.name}\u0000${doc.dirty}\u0000${circuit}`;

function readTabs(): { docs: Doc[]; active: number } | null {
  const saved = read<{ docs?: unknown; active?: unknown } | null>(TABS_KEY, null);
  const docs = Array.isArray(saved?.docs) ? saved.docs.flatMap((d) => cleanDoc(d) ?? []) : [];
  if (!docs.length) return null;
  for (const doc of docs) doc.tabId ??= newTabId();
  const active = typeof saved?.active === 'number' && Number.isFinite(saved.active) ? Math.trunc(saved.active) : 0;
  return { docs, active: Math.max(0, Math.min(active, docs.length - 1)) };
}

/** The boards that were open. Whatever cannot be read is left out, and there is always at least one board. */
export function loadTabs(): { docs: Doc[]; active: number } {
  const saved = readTabs();
  if (saved) {
    for (const doc of saved.docs) {
      heldTabs.add(doc.tabId!);
      tabBase.set(doc.tabId!, fingerprint(doc));
    }
    return saved;
  }
  // Before there were tabs, only one board was kept.
  const single = cleanDoc(read<unknown>(DRAFT_KEY, null)) ?? { chipId: null, name: '', circuit: { parts: [], wires: [] }, dirty: false };
  single.tabId ??= newTabId();
  heldTabs.add(single.tabId);
  return { docs: [single], active: 0 };
}

/** What this page last wrote to the storage, and the boards of other pages in it, so that a save need not read it all again. */
let lastWritten: string | undefined;
let lastForeign: Doc[] = [];

/** A board as text, the circuit given as text already made (it is the big part, and is needed for the comparison too). */
const docText = (doc: Doc, circuit: string): string =>
  JSON.stringify({ chipId: doc.chipId, name: doc.name, circuit: null, dirty: doc.dirty, tabId: doc.tabId, preview: doc.preview, ui: doc.ui }).replace('"circuit":null', () => `"circuit":${circuit}`);

/**
 * Stores the open boards; false when the browser has no room left for them.
 * Two pages of the app share this storage, so the boards are merged by id instead of written over: what this page has
 * open is kept as it is, a board it closed is dropped, and a board that another page opened (one this page never held)
 * stays, so that no page loses work when the other saves. A board that this page did not change, and that another page
 * stored a newer copy of, keeps that copy; one this page changed is written (the last to save wins).
 */
export function saveTabs(docs: Doc[], active: number): boolean {
  for (const doc of docs) {
    doc.tabId ??= newTabId();
    heldTabs.add(doc.tabId);
  }
  const mine = new Set(docs.map((d) => d.tabId));
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(TABS_KEY);
  } catch {
    /* nothing stored that can be read */
  }
  // Nobody wrote since this page did: what the storage holds is known. Otherwise it is read once, and its boards compared.
  let stored: Map<string, Doc> | undefined;
  if (raw === null || raw !== lastWritten) {
    const read = readTabs();
    stored = new Map((read?.docs ?? []).map((d) => [d.tabId!, d]));
    lastForeign = (read?.docs ?? []).filter((d) => !d.preview && !heldTabs.has(d.tabId!) && (d.dirty || d.chipId || d.circuit.parts.length));
  }
  const texts: string[] = [];
  const now = new Map<string, string>();
  for (const doc of docs) {
    const circuit = JSON.stringify(doc.circuit);
    const print = fingerprint(doc, circuit);
    const theirs = stored?.get(doc.tabId!);
    if (theirs && print === tabBase.get(doc.tabId!) && fingerprint(theirs) !== print) {
      // Not changed here, and another page stored a newer one since: that one stays. The base stays too, so a later
      // edit here still counts as this page's change.
      texts.push(JSON.stringify({ ...theirs, ui: doc.ui ?? theirs.ui, preview: doc.preview }));
    } else {
      texts.push(docText(doc, circuit));
      now.set(doc.tabId!, print);
    }
  }
  for (const d of lastForeign) if (!mine.has(d.tabId) && !heldTabs.has(d.tabId!)) texts.push(JSON.stringify(d));
  const text = `{"docs":[${texts.join(',')}],"active":${JSON.stringify(active)}}`;
  if (text === raw) {
    for (const [id, print] of now) tabBase.set(id, print);
    lastWritten = raw;
    return true;
  }
  if (!safeSet(TABS_KEY, text)) {
    lastWritten = undefined;
    return false;
  }
  lastWritten = text;
  for (const [id, print] of now) tabBase.set(id, print);
  return true;
}

let onTabsFromOtherPage: ((docs: Doc[]) => void) | undefined;
/**
 * Called with the boards that another page opened while this one runs, after this page has made them its own (so the
 * next save keeps them once and does not duplicate them). They come last, so no tab of this page moves. A board
 * that both pages edit is the one that was saved last: its text in the storage is taken as it is on a load only.
 */
export function onTabsOpenedElsewhere(callback: (docs: Doc[]) => void): void {
  onTabsFromOtherPage = callback;
}
/** Takes in the boards another page opened (the work of the `storage` event, apart so that a test can call it). */
export function takeInTabs(): Doc[] {
  // The stored boards that another page opened and previews of its own (which belong to that page) are not taken in.
  const fresh = (readTabs()?.docs ?? []).filter((d) => !d.preview && !heldTabs.has(d.tabId!) && (d.dirty || d.chipId || d.circuit.parts.length));
  for (const doc of fresh) {
    heldTabs.add(doc.tabId!);
    tabBase.set(doc.tabId!, fingerprint(doc));
  }
  if (fresh.length) onTabsFromOtherPage?.(fresh);
  return fresh;
}

/**
 * The stored copies of the boards this page holds that another page changed since, for the boards that were not edited
 * here (the copy this page last read or wrote is still what it has). Each one is now the copy this page knows, so the
 * same change is reported once. A board with edits here is left alone, and the next save of this page writes it (the
 * last to save wins), so no local edit is lost.
 */
export function takeInChanges(open: Doc[]): Doc[] {
  const stored = new Map((readTabs()?.docs ?? []).map((d) => [d.tabId!, d]));
  const changed: Doc[] = [];
  for (const doc of open) {
    const theirs = doc.tabId ? stored.get(doc.tabId) : undefined;
    if (!theirs || doc.preview || fingerprint(doc) !== tabBase.get(doc.tabId!) || fingerprint(theirs) === fingerprint(doc)) continue;
    tabBase.set(doc.tabId!, fingerprint(theirs));
    changed.push(theirs);
  }
  return changed;
}

let openBoards: (() => Doc[]) | undefined;
let onBoardsChanged: ((docs: Doc[]) => void) | undefined;
/** Called with the stored copy of each open board that another page changed and this page had not edited (see `takeInChanges`). */
export function onTabsChangedElsewhere(open: () => Doc[], callback: (docs: Doc[]) => void): void {
  openBoards = open;
  onBoardsChanged = callback;
}
/** The work of the `storage` event on the boards, apart so that a test can call it. */
export function takeInStorageEvent(): void {
  takeInTabs();
  if (!openBoards) return;
  const changed = takeInChanges(openBoards());
  if (changed.length) onBoardsChanged?.(changed);
}
if (typeof addEventListener === 'function') {
  addEventListener('storage', (event) => {
    if (event.key === TABS_KEY) takeInStorageEvent();
  });
}

/** A list of texts kept in the storage; empty when it is missing or damaged. */
export function readStrings(key: string): string[] {
  const list = read<unknown>(key, []);
  return Array.isArray(list) ? list.filter((n): n is string => typeof n === 'string') : [];
}

/** Removes what the app keeps about the open boards and the panel, never the library. Used to start over after a failure. */
export function resetBoard(): void {
  for (const key of [TABS_KEY, DRAFT_KEY, RECENT_KEY, FAVOURITES_KEY, 'micro-lab.closed-groups', 'micro-lab.extensions-off']) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* nothing else to do */
    }
  }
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
