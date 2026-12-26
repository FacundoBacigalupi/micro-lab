import type { Debugger, DebugInfo } from './engine/debugger';
import { Analyzer, duty } from './engine/analyzer';
import { checkProgram, modelOf } from './engine/models';
import { DETENTS } from './engine/encoder';
import { oledRows } from './engine/oled';
import { EXAMPLES } from './engine/examples';
import { annotate, spread } from './ui/annotate';
import { obstacles } from './ui/layout';
import { chipId, chipUses, pinOrderAfterSave, isGate, pinsOf } from './engine/parts';
import { wordsOf } from './engine/pico';
import { parseHex } from './engine/programs';
import { Simulator, getWireDelay, setWireDelay } from './engine/simulator';
import { Pulses, crossing, type Track } from './ui/pulses';
import type { BuiltinType, ChipDef, Circuit, Part, PinRef, Wire } from './engine/types';
import { arrowPath, BUILTINS, drawPart, encoderZone, escapeHtml, keypadKey, GRID, num, partName, pinLabel, pinPosition, size, wirePath, type Extra, type Point } from './ui/draw';
import { language, programErrorText, setLanguage, t, type Key } from './ui/i18n';
import { elbow, netJunctions, route } from './ui/router';
import { compileSketch, findAll, highlight, installCore, issuesOf, lineOf, printsText, shiftLines, type CompileIssue } from './ui/code';
import * as store from './ui/store';
import { drawWaves, namesWidth, snapToEdge, timeAt } from './ui/waves';
import { icon, type IconName } from './ui/icons';
import { cleanKeys, heldBy, keyFace, keyName, keysOf, keysText } from './ui/keys';
import { closeMenu, showMenu, type MenuItem } from './ui/menu';
import { ask, notify, promptText } from './ui/notify';
import { busGroups, busKey, busWires, canGroup, trunkOf } from './engine/bus';
import { noteText } from './engine/notes';
import * as sound from './ui/sound';
import { openChallenges } from './ui/challenges';
import { active as activeExtensions, exampleOffered, extName, groupTitle, openExtensions, partOffered } from './ui/extensions';
import { around, drawFace, screensInside, screensShown } from './ui/face';
import { openPanelEditor } from './ui/panel';
import { openQuick, type Entry } from './ui/quick';
import { Scene, type Item } from './ui/scene';
import { Split } from './ui/split';
import { setTheme, theme, THEMES, type Theme } from './ui/theme';
import './themes.css';
import './styles.css';

// The parts of the examples take their places now, since the distances are the delay of the wires; the notes come when one is shown.
spread(EXAMPLES);

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const board = $<SVGSVGElement>('#board');
const scene = $<SVGGElement>('#scene');

/** Each open board keeps its own simulation, view and history. */
interface Tab {
  doc: store.Doc;
  sim?: Simulator;
  view?: { x: number; y: number; zoom: number };
  history: string[];
  /** What undo took off, for redo; each board has its own. */
  future?: string[];
  analyzer: Analyzer;
  coding: string | null;
  /** The code has a tab of its own beside this board, and `codeFull` says it is the one shown. */
  codeTab: boolean;
  codeFull: boolean;
}

/** Milliseconds a gate takes to answer; 0 is the instant signal. Kept between visits. */
let gateDelay = Number(localStorage.getItem('micro-lab.gate-delay')) || 0;
/** How different each gate is from the nominal delay, as a fraction. Kept between visits. */
let variation = Number(localStorage.getItem('micro-lab.gate-variation') ?? 0.1);
/** Whether each kind of gate has its own delay (an inverter is faster than an XOR). Kept between visits. */
let byKind = localStorage.getItem('micro-lab.gate-by-kind') === '1';

/** Milliseconds a signal takes to cross 100 px of wire, apart from the gates; 0 is none. Kept between visits. */
setWireDelay(Number(localStorage.getItem('micro-lab.wire-delay-ms')) || 0);

const stored = store.loadTabs();
const tabOf = (it: store.Doc): Tab => {
  // The code that was open when the page was left, if its board is still there.
  const ui = it.ui && it.circuit.parts.some((p) => p.id === it.ui!.coding) ? it.ui : undefined;
  return { doc: it, history: [], analyzer: new Analyzer(), coding: ui?.coding ?? null, codeTab: ui?.codeTab ?? false, codeFull: ui?.codeFull ?? false };
};
const tabs: Tab[] = stored.docs.map(tabOf);
let active = stored.active;
let doc = tabs[active].doc;
/** Chips opened with a double click, outermost first. Read-only while inside. */
let inside: { part: string; chip: string }[] = [];
let selected = new Set<string>();
let view = { x: 40, y: 40, zoom: 1 };
let sim = new Simulator(doc.circuit, store.resolve);
let history: string[] = [];
let spaceHeld = false;
let analyzer = tabs[active].analyzer;
/** Recent history of the lights, to show PWM as brightness. */
const glow = new Analyzer(100);
/** The Arduino whose code is open. */
let coding: string | null = tabs[active].coding;
let codeTab = tabs[active].codeTab;
let codeFull = tabs[active].codeFull;

/** `io` is an Arduino pin, which can take either end of a wire. */
type PinEnd = PinRef & { side: 'i' | 'o' | 'io' };

type Drag =
  | { kind: 'pan'; start: Point; origin: Point; button: number; moved: boolean; hit?: string }
  | { kind: 'move'; start: Point; origins: Map<string, Point>; part: string; moved: boolean; before: string }
  | { kind: 'wire'; from: PinEnd; end: Point }
  | { kind: 'box'; start: Point; end: Point; keep: Set<string> }
  | { kind: 'resize'; part: string; start: Point; w: number; h: number; moved: boolean; before: string };
let drag: Drag | null = null;
/** The note that waits for a click on what it should point at. */
let pointing: string | null = null;
let lastClick = { part: '', time: 0 };

// ---------------------------------------------------------------- model

const readOnly = () => inside.length > 0;
/** A part is being held down with the pointer (the cap of an encoder): the board keeps being drawn meanwhile. */
let held = false;
/** What the pointer holds down on the part it is over: a bit for each key, as in `Simulator.press`. */
let pointed = 0;
/** The keys of the keyboard that are down and what each one holds, by its place: with Shift the letter it sends on release may be another. */
const heldKeys = new Map<string, Map<string, number>>();

function shownCircuit(): Circuit {
  const deepest = inside.at(-1);
  return deepest ? (store.resolve(deepest.chip)?.circuit ?? { parts: [], wires: [] }) : doc.circuit;
}

const pathOf = (partId: string) => (inside.length ? [...inside.map((level) => level.part), partId].join('/') : partId);
const findPart = (id: string) => shownCircuit().parts.find((p) => p.id === id);

/** Drops wires whose pins no longer exist (a chip changed its pins). */
function prune(circuit: Circuit): void {
  const pins = new Map(circuit.parts.map((p) => [p.id, pinsOf(p, store.resolve)]));
  const exists = (part: string, side: 'inputs' | 'outputs', pin: number) => {
    const found = pins.get(part);
    return !!found && pin < found[side].length && !found.gaps?.[side].includes(pin);
  };
  circuit.wires = circuit.wires.filter((w) => exists(w.from.part, 'outputs', w.from.pin) && exists(w.to.part, 'inputs', w.to.pin));
}

/** Gives every open board the delays chosen in the menu: another tab may be running in the second pane. */
function applyDelays(): void {
  sim.setGateDelay(gateDelay, variation, byKind);
  for (const tab of tabs) if (tab !== tabs[active]) tab.sim?.setGateDelay(gateDelay, variation, byKind);
}

function rebuild(): void {
  sim = new Simulator(doc.circuit, store.resolve, sim);
}

/** The same for every open board, when what changed is not only in this one. */
function rebuildAll(): void {
  rebuild();
  for (const tab of tabs) if (tab !== tabs[active] && tab.sim) tab.sim = new Simulator(tab.doc.circuit, store.resolve, tab.sim);
}

/**
 * The chips that the boards use may have changed (another page saved to the library, an extension was updated or
 * removed): the wires on pins that are gone are dropped, every simulation is built again and the board is drawn.
 */
function chipsChanged(): void {
  for (const tab of tabs) prune(tab.doc.circuit);
  rebuildAll();
  // A name being typed in the panel stays as it is: finishing it draws the panel again.
  if (!editing) renderPalette();
  render();
}

let future: string[] = [];

function remember(snapshot = JSON.stringify(doc.circuit)): void {
  future = [];
  history.push(snapshot);
  if (history.length > 100) history.shift();
}

/** Call after any structural change to the circuit. */
function changed(): void {
  doc.dirty = true;
  // Drawn first: a full storage must not keep the board from showing what was done.
  try {
    rebuild();
    render();
  } finally {
    saveDraft();
  }
}

function addPart(type: Part['type'], at: Point): void {
  if (readOnly()) return;
  const inner = chipId(type);
  if (inner && doc.chipId && chipUses(inner, doc.chipId, store.resolve)) {
    notify(t('recursion'), 'error');
    return;
  }
  remember();
  const part: Part = { id: store.newId('p'), type, x: 0, y: 0 };
  if (type === 'note') part.label = t('noteText');
  if (type === 'clock') part.freq = 1;
  if (type === 'frame') Object.assign(part, { label: t('frameTitle'), w: 240, h: 160 });
  if (type === 'switch' || type === 'button' || type === 'led' || type === 'probe' || type === 'pot') {
    // Inputs and outputs get a name, since it becomes the pin name of a chip.
    const prefix = type === 'probe' ? 'CH' : type === 'pot' ? 'P' : t(type === 'led' ? 'outputPrefix' : 'inputPrefix');
    const taken = new Set(doc.circuit.parts.map((p) => p.label));
    let n = 1;
    while (taken.has(prefix + n)) n++;
    part.label = prefix + n;
  }
  const { w, h } = size(part);
  part.x = snap(at.x - w / 2);
  part.y = snap(at.y - h / 2);
  doc.circuit.parts.push(part);
  selected = new Set([part.id]);
  store.pushRecent(type);
  changed();
  renderPalette();
}

function removeSelected(): void {
  if (readOnly() || !selected.size) return;
  remember();
  doc.circuit.parts = doc.circuit.parts.filter((p) => !selected.has(p.id));
  doc.circuit.wires = doc.circuit.wires.filter(
    (w) => !selected.has(w.id) && !selected.has(w.from.part) && !selected.has(w.to.part),
  );
  selected.clear();
  changed();
}

/** A copied note keeps pointing at the copy of its part when the part was copied with it. */
function retarget(part: Part, ids: Map<string, string>): Partial<Part> {
  if (!part.target) return {};
  const [id, pin] = part.target.split(':');
  const copy = ids.get(id);
  return copy ? { target: pin ? `${copy}:${pin}` : copy } : {};
}

function duplicateSelected(): void {
  if (readOnly()) return;
  const parts = doc.circuit.parts.filter((p) => selected.has(p.id));
  if (!parts.length) return;
  remember();
  const ids = new Map(parts.map((p) => [p.id, store.newId('p')]));
  for (const part of parts) doc.circuit.parts.push({ ...part, id: ids.get(part.id)!, x: part.x + GRID * 2, y: part.y + GRID * 2, ...retarget(part, ids) });
  for (const wire of [...doc.circuit.wires]) {
    const from = ids.get(wire.from.part);
    const to = ids.get(wire.to.part);
    if (from && to) doc.circuit.wires.push({ id: store.newId('w'), from: { ...wire.from, part: from }, to: { ...wire.to, part: to } });
  }
  selected = new Set(ids.values());
  changed();
}

function redo(): void {
  if (readOnly() || !future.length) return;
  const next = future.pop()!;
  history.push(JSON.stringify(doc.circuit));
  doc.circuit = JSON.parse(next) as Circuit;
  // A snapshot from before a chip lost a pin still has the wires that were on it.
  prune(doc.circuit);
  selected.clear();
  changed();
}

let clipboard: { parts: Part[]; wires: Wire[] } | null = null;

function copySelected(): void {
  const circuit = shownCircuit();
  const parts = circuit.parts.filter((p) => selected.has(p.id));
  if (!parts.length) return;
  const ids = new Set(parts.map((p) => p.id));
  const wires = circuit.wires.filter((w) => ids.has(w.from.part) && ids.has(w.to.part));
  clipboard = structuredClone({ parts, wires });
}

function cutSelected(): void {
  if (readOnly()) return;
  copySelected();
  removeSelected();
}

/** Pastes the copied parts with their top left corner at `at`, or a little aside from where they were. */
function paste(at?: Point): void {
  if (readOnly() || !clipboard) return;
  remember();
  const left = Math.min(...clipboard.parts.map((p) => p.x));
  const top = Math.min(...clipboard.parts.map((p) => p.y));
  const [dx, dy] = at ? [snap(at.x) - left, snap(at.y) - top] : [GRID * 2, GRID * 2];
  const ids = new Map(clipboard.parts.map((p) => [p.id, store.newId('p')]));
  for (const part of clipboard.parts) doc.circuit.parts.push({ ...structuredClone(part), id: ids.get(part.id)!, x: part.x + dx, y: part.y + dy, ...retarget(part, ids) });
  for (const wire of clipboard.wires) {
    doc.circuit.wires.push({ id: store.newId('w'), from: { ...wire.from, part: ids.get(wire.from.part)! }, to: { ...wire.to, part: ids.get(wire.to.part)! } });
  }
  selected = new Set(ids.values());
  // Pasting again puts the next copy further along.
  if (!at) clipboard = structuredClone({ parts: clipboard.parts.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })), wires: clipboard.wires });
  changed();
}

/** Draws a frame around the selected parts, with a title to change. */
function frameSelected(): void {
  const parts = doc.circuit.parts.filter((p) => selected.has(p.id) && p.type !== 'frame');
  if (!parts.length || readOnly()) return;
  remember();
  const boxes = parts.map((p) => ({ p, ...size(p) }));
  const left = Math.min(...boxes.map(({ p }) => p.x)) - GRID * 1.2;
  const top = Math.min(...boxes.map(({ p }) => p.y)) - GRID * 1.8;
  const right = Math.max(...boxes.map(({ p, w }) => p.x + w)) + GRID * 1.2;
  const bottom = Math.max(...boxes.map(({ p, h }) => p.y + h)) + GRID * 2;
  const frame: Part = { id: store.newId('p'), type: 'frame', label: t('frameTitle'), x: snap(left), y: snap(top), w: snap(right - left), h: snap(bottom - top) };
  doc.circuit.parts.push(frame);
  selected = new Set([frame.id]);
  changed();
}

/** Turns the selected parts into a chip of the library and puts it where they were. */
function chipFromSelection(): void {
  const parts = doc.circuit.parts.filter((p) => selected.has(p.id));
  if (readOnly() || !parts.length) return;
  remember();
  const picked = new Set(parts.map((p) => p.id));
  const { wires } = doc.circuit;
  const incoming = wires.filter((w) => !picked.has(w.from.part) && picked.has(w.to.part));
  const outgoing = wires.filter((w) => picked.has(w.from.part) && !picked.has(w.to.part));
  const left = Math.min(...parts.map((p) => p.x));
  const top = Math.min(...parts.map((p) => p.y));
  const right = Math.max(...parts.map((p) => p.x + size(p).w));
  const inner = { parts: structuredClone(parts), wires: structuredClone(wires.filter((w) => picked.has(w.from.part) && picked.has(w.to.part))) };

  // One switch for each signal that comes in, one light for each that goes out.
  const net = (w: Wire) => `${w.from.part}:${w.from.pin}`;
  const inputs = new Map<string, Part>();
  for (const wire of incoming) {
    if (inputs.has(net(wire))) continue;
    const n = inputs.size;
    inputs.set(net(wire), { id: store.newId('p'), type: 'switch', x: snap(left - 100), y: snap(top + n * GRID * 2), label: `${t('inputPrefix')}${n + 1}` });
  }
  const outputs = new Map<string, Part>();
  for (const wire of outgoing) {
    if (outputs.has(net(wire))) continue;
    const n = outputs.size;
    outputs.set(net(wire), { id: store.newId('p'), type: 'led', x: snap(right + 100), y: snap(top + n * GRID * 2), label: `${t('outputPrefix')}${n + 1}` });
  }
  for (const wire of incoming) inner.wires.push({ id: store.newId('w'), from: { part: inputs.get(net(wire))!.id, pin: 0 }, to: wire.to });
  for (const wire of outgoing) inner.wires.push({ id: store.newId('w'), from: wire.from, to: { part: outputs.get(net(wire))!.id, pin: 0 } });
  inner.parts.push(...inputs.values(), ...outputs.values());

  // The new pins come first, in order; switches and lights that were selected follow.
  const byPosition = (a: Part, b: Part) => a.y - b.y || a.x - b.x;
  const ports = {
    inputs: [...inputs.values(), ...parts.filter((p) => p.type === 'switch' || p.type === 'button').sort(byPosition)].map((p) => p.id),
    outputs: [...outputs.values(), ...parts.filter((p) => p.type === 'led').sort(byPosition)].map((p) => p.id),
  };
  const id = store.newId('chip');
  store.saveChip({ id, name: `${t('circuitWord')} ${store.library.length + 1}`, circuit: inner, ports });

  // The board now uses the chip, wired to the same places.
  const chip: Part = { id: store.newId('p'), type: `chip:${id}`, x: left, y: top };
  const inputIndex = new Map([...inputs.keys()].map((key, i) => [key, i]));
  const outputIndex = new Map([...outputs.keys()].map((key, i) => [key, i]));
  doc.circuit.parts = doc.circuit.parts.filter((p) => !picked.has(p.id));
  doc.circuit.wires = doc.circuit.wires.filter((w) => !picked.has(w.from.part) && !picked.has(w.to.part));
  doc.circuit.parts.push(chip);
  for (const wire of incoming) doc.circuit.wires.push({ id: store.newId('w'), from: wire.from, to: { part: chip.id, pin: inputIndex.get(net(wire))! } });
  for (const wire of outgoing) doc.circuit.wires.push({ id: store.newId('w'), from: { part: chip.id, pin: outputIndex.get(net(wire))! }, to: wire.to });
  selected = new Set([chip.id]);
  store.pushRecent(chip.type);
  changed();
  renderPalette();
  startEditing({ kind: 'chip', id });
}

function alignSelected(mode: 'left' | 'right' | 'top' | 'bottom' | 'spread'): void {
  const parts = doc.circuit.parts.filter((p) => selected.has(p.id));
  if (readOnly() || parts.length < 2) return;
  remember();
  const box = (p: Part) => ({ ...size(p), x: p.x, y: p.y });
  if (mode === 'left') for (const p of parts) p.x = Math.min(...parts.map((q) => q.x));
  else if (mode === 'top') for (const p of parts) p.y = Math.min(...parts.map((q) => q.y));
  else if (mode === 'right') {
    const edge = Math.max(...parts.map((q) => box(q).x + box(q).w));
    for (const p of parts) p.x = snap(edge - box(p).w);
  } else if (mode === 'bottom') {
    const edge = Math.max(...parts.map((q) => box(q).y + box(q).h));
    for (const p of parts) p.y = snap(edge - box(p).h);
  } else {
    // The same gap between neighbours, from the first to the last.
    const row = [...parts].sort((a, b) => a.x - b.x);
    const span = box(row[row.length - 1]).x + box(row[row.length - 1]).w - row[0].x;
    const gap = (span - row.reduce((sum, p) => sum + box(p).w, 0)) / (row.length - 1);
    let x = row[0].x;
    for (const p of row) {
      p.x = snap(x);
      x += box(p).w + gap;
    }
  }
  changed();
}

/** Puts a gate in the middle of a wire: it keeps connecting the same two pins, through the gate. */
function insertGate(wireId: string, type: Part['type']): void {
  const wire = doc.circuit.wires.find((w) => w.id === wireId);
  const path = wirePaths(doc.circuit).get(wireId);
  if (readOnly() || !wire || !path) return;
  remember();
  const part: Part = { id: store.newId('p'), type, x: 0, y: 0 };
  const { w, h } = size(part);
  const [a, b] = [path[0], path[path.length - 1]];
  part.x = snap((a.x + b.x) / 2 - w / 2);
  part.y = snap((a.y + b.y) / 2 - h / 2);
  doc.circuit.parts.push(part);
  doc.circuit.wires = doc.circuit.wires.filter((it) => it.id !== wireId);
  doc.circuit.wires.push(
    { id: store.newId('w'), from: wire.from, to: { part: part.id, pin: 0 } },
    { id: store.newId('w'), from: { part: part.id, pin: 0 }, to: wire.to },
  );
  selected = new Set([part.id]);
  store.pushRecent(type);
  changed();
}

function undo(): void {
  if (readOnly() || !history.length) return;
  const previous = history.pop()!;
  future.push(JSON.stringify(doc.circuit));
  doc.circuit = JSON.parse(previous) as Circuit;
  prune(doc.circuit);
  selected.clear();
  changed();
}

function connect(a: PinEnd, b: PinEnd): void {
  if ((a.side === b.side && a.side !== 'io') || (a.part === b.part && a.pin === b.pin && a.side === b.side)) return;
  // The wire starts at the output; between two board pins, where the drag started.
  const forward = a.side === 'o' || b.side === 'i' || (a.side === 'io' && b.side === 'io');
  const [from, input] = forward ? [a, b] : [b, a];
  // A board pin has a different index as an output than as an input.
  const mcu = from.side === 'io' ? modelOf(findPart(from.part)?.type ?? '') : undefined;
  const out =
    from.side === 'io' && mcu
      ? { part: from.part, pin: from.pin < mcu.inputs.length ? mcu.outputs.indexOf(mcu.inputs[from.pin]) : from.pin - mcu.inputs.length + mcu.outputs.length }
      : from;
  remember();
  // An input takes a single wire: the new one replaces the old one.
  doc.circuit.wires = doc.circuit.wires.filter((w) => !(w.to.part === input.part && w.to.pin === input.pin));
  doc.circuit.wires.push({
    id: store.newId('w'),
    from: { part: out.part, pin: out.pin },
    to: { part: input.part, pin: input.pin },
  });
  changed();
}

/** Joins the two selected parts pin to pin, in order, like a bus. */
function connectBus(): void {
  const ids = [...selected];
  const made = ids.length === 2 ? busWires(doc.circuit, store.resolve, [ids[0], ids[1]], () => store.newId('w'), t('busName')) : null;
  if (!made) return notify(t('busNone'), 'error');
  remember();
  const taken = new Set(made.wires.map((w) => w.to.pin));
  doc.circuit.wires = doc.circuit.wires.filter((w) => !(w.to.part === made.to && taken.has(w.to.pin)));
  doc.circuit.wires.push(...made.wires);
  // A pin left empty in a chip takes no wire, however the bus was made.
  prune(doc.circuit);
  changed();
  notify(t('busDone', { n: made.wires.length }));
}

/** The ids of all the wires of the bus that a wire belongs to; undefined for any other part or wire. */
function busOf(id: string): string[] | undefined {
  const circuit = shownCircuit();
  const wire = circuit.wires.find((w) => w.id === id);
  return wire?.bus ? busGroups(circuit).get(busKey(wire))?.map((w) => w.id) : undefined;
}

/** Gives these wires a bus name (or none), so that they are drawn as one thick line. */
function setBus(wires: Wire[], name: string | undefined): void {
  remember();
  for (const w of wires) {
    if (name) w.bus = name;
    else delete w.bus;
  }
  changed();
}

async function renameBus(wires: Wire[]): Promise<void> {
  const name = await promptText(t('busNameAsk'), wires[0].bus ?? t('busName'), t('busNameOk'), t('cancel'));
  if (name?.trim()) setBus(wires, name.trim().slice(0, 24));
}

// ---------------------------------------------------------------- documents

/** Offers a text as a file to save. */
function download(file: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file;
  link.click();
  // The browser starts the download after the click has returned: letting the address go at once can cancel it.
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function saveDraft(): void {
  if (doc.dirty) doc.preview = false;
  tabs[active].doc = doc;
  doc.ui = { coding, codeTab, codeFull, selected: [...selected] };
  store.saveTabs(tabs.map((tab) => tab.doc), active);
}

/** Puts the current board away, keeping its memory, view and undo history. */
function stash(): void {
  dropBreaks();
  // The tab object stays the same, so that references to it (a tab about to be shown) keep working.
  Object.assign(tabs[active], { doc, sim, view, history, future, analyzer, coding, codeTab, codeFull });
  doc.ui = { coding, codeTab, codeFull, selected: [...selected] };
}

function show(index: number): void {
  releaseKeys();
  active = index;
  const tab = tabs[index];
  ({ doc, history, analyzer, coding, codeTab, codeFull } = tab);
  prune(doc.circuit);
  inside = [];
  future = tab.future ?? [];
  cursors = [];
  // What was selected in this tab when it was left, for the parts that are still there.
  selected = new Set((doc.ui?.selected ?? []).filter((id) => doc.circuit.parts.some((p) => p.id === id)));
  // Rebuilt from the previous one, since the chips it uses may have changed.
  sim = new Simulator(doc.circuit, store.resolve, tab.sim);
  sim.setGateDelay(gateDelay, variation, byKind);
  $('#compile-output').textContent = '';
  glow.clear();
  saveDraft();
  render();
  if (tab.view) view = tab.view;
  else fit();
  render();
  renderPalette();
}

const blank = (): store.Doc => ({ chipId: null, name: '', circuit: { parts: [], wires: [] }, dirty: false });
const newTab = (next: store.Doc): Tab => ({ doc: next, history: [], analyzer: new Analyzer(), coding: null, codeTab: false, codeFull: false });

/** Changes tab; a preview that is left behind is closed. */
function switchTo(target: Tab): void {
  stash();
  const current = tabs[active];
  if (current !== target && current.doc.preview) tabs.splice(active, 1);
  show(tabs.indexOf(target));
}

/** Shows a board in its own tab, without touching the others. */
function open(next: store.Doc): void {
  stash();
  const same = next.chipId ? tabs.find((tab) => tab.doc.chipId === next.chipId) : undefined;
  if (same) return switchTo(same);
  const tab = newTab(next);
  // Something to look at goes into the preview tab, wherever it is; the rest into a new tab beside this one.
  const preview = next.preview ? tabs.findIndex((it) => it.doc.preview) : -1;
  if (preview >= 0) tabs[preview] = tab;
  else if (!doc.chipId && !doc.circuit.parts.length && !doc.preview) tabs[active] = tab;
  else tabs.splice(active + 1, 0, tab);
  show(tabs.indexOf(tab));
}

async function closeTab(at: number): Promise<void> {
  stash();
  const tab = tabs[at];
  const { doc: closing } = tab;
  if (closing.dirty && closing.circuit.parts.length && !(await ask(t('discard'), t('discardButton'), t('cancel'), true))) return;
  // Tabs may have moved while the question was open.
  const index = tabs.indexOf(tab);
  if (index < 0) return;
  const shown = tabs[active];
  tabs.splice(index, 1);
  if (!tabs.length) tabs.push(newTab(blank()));
  // Another tab was closed: the one being edited stays as it is (open chip, redo, view), only its position may change.
  if (shown !== tab && tabs.includes(shown)) {
    active = tabs.indexOf(shown);
    saveDraft();
    render();
    return;
  }
  show(index < active || active >= tabs.length ? Math.max(0, active - 1) : active);
}

/** Closes the tabs besides this one, or only those to its right. */
async function closeOthers(index: number, which: 'others' | 'right'): Promise<void> {
  stash();
  const keep = tabs[index];
  for (let i = tabs.length - 1; i >= 0; i--) {
    if (tabs[i] === keep || (which === 'right' && i < index)) continue;
    await closeTab(i);
  }
}

/** Takes the code out of its tab; it goes back beside the board. */
function closeCodeTab(index: number): void {
  if (index !== active) switchTo(tabs[index]);
  codeTab = codeFull = false;
  render();
}

/** Opens the code of an Arduino in a tab of its own. */
function editCodeInTab(id: string): void {
  coding = id;
  codeTab = true;
  codeFull = true;
  $('#compile-output').textContent = '';
  render();
}

function keepOpen(index: number): void {
  if (index === active) doc.preview = false;
  else tabs[index].doc.preview = false;
  saveDraft();
  render();
}

function duplicateTab(index: number): void {
  stash();
  const from = tabs[index].doc;
  open({ chipId: null, name: nameOf(from), circuit: structuredClone(from.circuit), dirty: true });
}

function openChip(id: string): void {
  const chip = store.resolve(id);
  if (!chip) return;
  // Examples get their frames and notes the first time they are shown, not when the page loads.
  if (!store.isOwn(id)) annotate([chip]);
  const isNewTab = !tabs.some((tab, i) => (i === active ? doc : tab.doc).chipId === id);
  open({ chipId: id, name: chip.name, circuit: structuredClone(chip.circuit), dirty: false, preview: true });
  // Examples written as sketches open with their code and serial monitor in view.
  const board = isNewTab && !store.isOwn(id) ? doc.circuit.parts.find((p) => p.source) : undefined;
  if (!board) return;
  coding = board.id;
  render();
  fit();
  render();
}

/** Replaces the contents only when they differ, so that clicks are not lost while running. */
function fill(selector: string, html: string): void {
  const element = $(selector);
  if (element.dataset.html === html) return;
  element.dataset.html = html;
  element.innerHTML = html;
}

function renderTabs(): void {
  fill(
    '#tabs',
    tabs
      .map((tab, i) => {
        const it = i === active ? doc : tab.doc;
        const has = i === active ? codeTab : tab.codeTab;
        const full = i === active && codeFull;
        const name = escapeHtml((nameOf(it) || t('untitled')) + (it.dirty ? ' •' : ''));
        const board = `<span data-index="${i}" draggable="true" class="tab ${i === active && !full ? 'active' : ''} ${it.preview ? 'preview' : ''}"><button data-tab="${i}">${name}</button><button data-close="${i}" title="${t('close')}">✕</button></span>`;
        const code = has
          ? `<span data-index="${i}" data-code="1" class="tab code ${full ? 'active' : ''}"><button data-tab="${i}" data-code="1">${escapeHtml(`${nameOf(it) || t('codeTabName')}.ino`)}</button><button data-close-code="${i}" title="${t('close')}">✕</button></span>`
          : '';
        return board + code;
      })
      .join('') + `<button data-tab="new" title="${t('new')}">+</button>`,
  );
}

/** Name of the board; empty while it has none. Examples are translated. */
function nameOf(it: store.Doc): string {
  if (it.chipId && store.resolve(it.chipId)) return store.chipName(it.chipId)!;
  // Drafts saved before there was a second language stored the Spanish word.
  return it.name === 'Sin nombre' ? '' : it.name;
}

const docName = () => nameOf(doc);

/**
 * Pins that already existed keep their index when a chip is saved again, and new ones go last,
 * so wires that use the chip in other circuits (connected by index) stay in place.
 */
function keepPinOrder(id: string, circuit: Circuit): ChipDef['ports'] {
  return pinOrderAfterSave(store.resolve(id), circuit);
}

function save(asNew: boolean): void {
  if (!doc.circuit.parts.length) return notify(t('emptyCircuit'), 'error');
  const fresh = asNew || !doc.chipId || !store.isOwn(doc.chipId);
  // A new circuit is named by typing in the panel, where it appears.
  const id = fresh ? store.newId('chip') : doc.chipId!;
  const name = fresh ? docName() || `${t('circuitWord')} ${store.library.length + 1}` : doc.name;
  store.saveChip({ id, name, circuit: doc.circuit, ports: fresh ? undefined : keepPinOrder(id, doc.circuit) });
  doc = { ...doc, chipId: id, name, dirty: false, preview: false };
  saveDraft();
  rebuild();
  render();
  renderPalette();
  if (fresh) startEditing({ kind: 'chip', id });
}

async function removeChip(id: string): Promise<void> {
  const users = store.usersOf(id);
  if (users.length) return notify(t('usedBy', { names: users.map((c) => c.name).join(', ') }), 'error');
  stash();
  if (tabs.some((tab) => tab.doc.circuit.parts.some((p) => chipId(p.type) === id))) return notify(t('onBoard'), 'error');
  if (!(await ask(t('confirmDelete', { name: store.chipName(id) ?? '' }), t('delete'), t('cancel'), true))) return;
  store.deleteChip(id);
  for (const tab of tabs) if (tab.doc.chipId === id) tab.doc = { ...tab.doc, chipId: null, dirty: true };
  doc = tabs[active].doc;
  saveDraft();
  render();
  renderPalette();
}

// ---------------------------------------------------------------- view

const snap = (value: number) => Math.round(value / GRID) * GRID;

function toWorld(event: { clientX: number; clientY: number }): Point {
  const box = board.getBoundingClientRect();
  return { x: (event.clientX - box.left - view.x) / view.zoom, y: (event.clientY - box.top - view.y) / view.zoom };
}

function fit(): void {
  const { parts } = shownCircuit();
  const box = board.getBoundingClientRect();
  // Hidden behind the code that has the whole area: the view stays as it was.
  if (box.width <= 80 || box.height <= 80) return;
  if (!parts.length) {
    view = { x: 40, y: 40, zoom: 1 };
    return;
  }
  const { left, top, width, height } = around(parts, 20);
  const zoom = Math.min(1.2, (box.width - 80) / width, (box.height - 80) / height);
  view = { zoom, x: (box.width - width * zoom) / 2 - left * zoom, y: (box.height - height * zoom) / 2 - top * zoom };
}

function pinPoint(ref: PinRef, side: 'i' | 'o'): Point {
  const part = findPart(ref.part)!;
  const p = pinPosition(part, side, ref.pin);
  return { x: part.x + p.x, y: part.y + p.y };
}

let routed = { key: '', paths: new Map<string, Point[]>() };
let dragRoute = { time: 0, paths: new Map<string, Point[]>() };
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

/**
 * The path of every wire. Routing is only redone when the geometry changes;
 * while parts are being dragged, their wires are drawn as simple elbows.
 */
function wirePaths(circuit: Circuit): Map<string, Point[]> {
  const sideOf = (ref: PinRef, side: 'i' | 'o') => (pinPosition(findPart(ref.part)!, side, ref.pin).x === 0 ? -1 : 1);
  const ends = (w: Wire) => ({
    from: pinPoint(w.from, 'o'),
    to: pinPoint(w.to, 'i'),
    fromSide: sideOf(w.from, 'o'),
    toSide: sideOf(w.to, 'i'),
    net: `${w.from.part}:${w.from.pin}`,
  });
  if (drag?.kind === 'move' && drag.moved) {
    // Only the wires of the parts being dragged are routed again, and at most every 40 ms;
    // in between they keep their last route when their ends have not moved, or a simple elbow.
    const moving = circuit.wires.filter((w) => selected.has(w.from.part) || selected.has(w.to.part));
    const now = performance.now();
    if (now - dragRoute.time > 40) {
      const paths = route(obstacles(circuit), moving.map(ends));
      dragRoute = { time: performance.now(), paths: new Map(moving.map((w, i) => [w.id, paths[i]])) };
    }
    return new Map(
      circuit.wires.map((w) => {
        const { from, to } = ends(w);
        const fresh = moving.includes(w) ? dragRoute.paths.get(w.id) : routed.paths.get(w.id);
        const fits = fresh && same(fresh[0], from) && same(fresh[fresh.length - 1], to);
        return [w.id, fits ? fresh! : elbow(from, to)];
      }),
    );
  }
  dragRoute = { time: 0, paths: new Map() };
  const boxes = obstacles(circuit);
  const requests = circuit.wires.map(ends);
  const key = JSON.stringify([boxes, requests, circuit.wires.map((w) => w.id)]);
  if (key !== routed.key) {
    const paths = route(boxes, requests);
    routed = { key, paths: new Map(circuit.wires.map((w, i) => [w.id, paths[i]])) };
  }
  return routed.paths;
}

/** Net under the pointer: all the wires that leave the same output pin light up together. */
let hoverNet = '';

function setHoverNet(net: string): void {
  if (net === hoverNet) return;
  hoverNet = net;
  for (const g of board.querySelectorAll<SVGElement>('.wire')) g.classList.toggle('net', !!net && g.dataset.net === net);
}

board.addEventListener('pointerover', (e) => setHoverNet((e.target as Element).closest<SVGElement>('.wire')?.dataset.net ?? ''));
board.addEventListener('pointerleave', () => setHoverNet(''));

let drawnEdges = 0;

let showPulses = localStorage.getItem('micro-lab.pulses') === '1';
const pulses = new Pulses();
/** The lines the pulses run along (made by `render`), the simulation they were counted in and the layer they are drawn in. */
let pulseTracks: Track[] = [];
let pulseSim: Simulator | undefined;

/** Starts a pulse for every change of a wire since the last frame, and draws the ones on their way; the board itself is not redrawn. */
function drawPulses(): void {
  const layer = document.getElementById('pulse-layer');
  if (!layer) return;
  if (!showPulses) {
    if (layer.firstChild) layer.innerHTML = '';
    return;
  }
  if (pulseSim !== sim) {
    pulses.clear();
    pulseSim = sim;
  }
  const level = (w: Wire) => !!sim.pin(pathOf(w.from.part), 'o', w.from.pin);
  pulses.observe(pulseTracks, (w) => sim.flips(pathOf(w.from.part), 'o', w.from.pin), level, sim.time);
  const markup = pulses.markup(pulseTracks, sim.time);
  if (markup || layer.firstChild) layer.innerHTML = markup;
}

/** Ten periods of Arduino's usual PWM. */
const GLOW_WINDOW = 20.4;
/**
 * The simulated time at which the board is drawn once more to let the glow of a light settle (its brightness looks back
 * over `GLOW_WINDOW`, so a light that stopped changing would stay as bright as it was at its last flip); 0 for never.
 * Simulated time, not the clock of the page: a circuit that runs slower than real time has not yet left the window
 * when the same time has passed on the wall.
 */
let glowSettle = 0;
/** The circuit changed since the board was last drawn: what the drawing in progress shows is not settled yet. */
let drawingFresh = false;

/** What a part shows besides its pins, read from simulation `s`; the main board also has the glow of its lights. */
function extraOf(part: Part, s: Simulator = sim, path: string = pathOf(part.id), main = true): Extra {
  if (chipId(part.type) !== undefined) {
    return { face: drawFace(part, (at, screen) => ({ level: (side, i) => s.pin(`${path}/${at}`, side, i), extra: extraOf(screen, s, `${path}/${at}`, false) })) };
  }
  if (part.type === 'matrix') return { pixels: s.pixels(path) };
  if (part.type === 'servo') return { angle: s.angle(path) };
  if (part.type === 'oled1327') return { gray: s.gray(path)?.levels, contrast: s.gray(path)?.contrast };
  if (part.type === 'ranger') return { distance: s.distance(path) };
  if (part.type === 'stepper') return { angle: s.shaft(path)?.angle, steps: s.shaft(path)?.steps };
  if (part.type === 'keypad') return { keys: s.held(path) };
  if (part.type === 'dht11') return { temp: s.climate(path)?.celsius, humidity: s.climate(path)?.percent };
  if (part.type === 'encoder') return { angle: (s.knob(path)?.position ?? 0) * (360 / DETENTS), steps: s.knob(path)?.position, pushed: s.knob(path)?.pushed };
  if (part.type === 'buzzer') return { pitch: running ? (s.pitches().get(path) ?? 0) : 0 };
  if (part.type === 'lcd') return { lines: s.lines(path) };
  if (part.type === 'eeprom') return { bytes: [...(s.eeprom(path)?.slice(0, 8) ?? [])] };
  if (part.type === 'oled' || part.type === 'oledspi') return { bits: s.screen(path)?.bits, contrast: s.screen(path)?.contrast };
  if (part.type === 'thermo') return { temp: s.temperature(path) };
  if (part.type === 'rtc') return { clock: s.clockText(path) };
  if (modelOf(part.type)) return { chip: s.chipStatus(path) };
  const trace = glow.trace(part.id);
  // Only the lights of the board itself are recorded; a switch shows at once.
  if (main && part.type === 'led' && !readOnly() && running && trace.length > 2) {
    if (drawingFresh) glowSettle = s.time + GLOW_WINDOW + 1;
    return { brightness: duty(trace, s.time, GLOW_WINDOW) };
  }
  return {};
}

/** What `scene` holds: only what changed is drawn again. */
const drawing = new Scene(scene);

function render(): void {
  drawingFresh = sim.edges !== drawnEdges;
  drawnEdges = sim.edges;
  watching = undefined;
  const circuit = shownCircuit();
  scene.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.zoom})`);
  board.style.backgroundSize = `${GRID * view.zoom}px ${GRID * view.zoom}px`;
  board.style.backgroundPosition = `${view.x}px ${view.y}px`;

  const paths = wirePaths(circuit);
  const buses = busGroups(circuit);
  const inBus = new Set([...buses.values()].flat().map((w) => w.id));
  const wire = (w: Wire) => {
    const d = 'M' + paths.get(w.id)!.map((p) => `${p.x} ${p.y}`).join(' L');
    const high = sim.pin(pathOf(w.from.part), 'o', w.from.pin);
    const net = `${w.from.part}:${w.from.pin}`;
    return `<g data-wire="${escapeHtml(w.id)}" data-net="${escapeHtml(net)}" class="wire ${high ? 'high' : ''} ${net === hoverNet ? 'net' : ''} ${selected.has(w.id) ? 'selected' : ''} ${inBus.has(w.id) ? 'member' : ''}"><path class="grab" d="${d}"/><path class="line" d="${d}"/></g>`;
  };
  /** One thick line for a bus, along the middle wire of the group, with its name and how many wires it carries. */
  const bus = (wires: Wire[]) => {
    const middle = wires[wires.length >> 1];
    const points = paths.get(middle.id)!;
    // A trunk along each end joins the pins of every wire of the bus to the line of the middle one.
    const trunks = [trunkOf(wires.map((w) => pinPoint(w.from, 'o'))), trunkOf(wires.map((w) => pinPoint(w.to, 'i')))]
      .map((t) => (t ? ` M${t[0].x} ${t[0].y} L${t[1].x} ${t[1].y}` : ''))
      .join('');
    const d = 'M' + points.map((p) => `${p.x} ${p.y}`).join(' L') + trunks;
    const high = wires.some((w) => sim.pin(pathOf(w.from.part), 'o', w.from.pin));
    // The label sits on the middle of the longest straight stretch.
    let best = [points[0], points[1] ?? points[0]];
    for (let i = 1; i < points.length; i++) if (Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y) > Math.hypot(best[1].x - best[0].x, best[1].y - best[0].y)) best = [points[i - 1], points[i]];
    const at = { x: (best[0].x + best[1].x) / 2, y: (best[0].y + best[1].y) / 2 };
    return `<g data-wire="${escapeHtml(middle.id)}" data-bus="${escapeHtml(busKey(middle))}" class="wire bus ${high ? 'high' : ''} ${wires.some((w) => selected.has(w.id)) ? 'selected' : ''}"><path class="grab" d="${d}"/><path class="line" d="${d}"/><text class="bus-label" x="${at.x}" y="${at.y - 8}">${escapeHtml(middle.bus ?? '')} ×${wires.length}</text></g>`;
  };
  // The lines the pulses run along: each wire that is not part of a bus, and each bus as one thick line.
  const partById = new Map<string, Part>();
  for (const p of circuit.parts) if (!partById.has(p.id)) partById.set(p.id, p);
  const at = (id: string) => partById.get(id);
  const delay = getWireDelay();
  pulseTracks = [
    ...circuit.wires
      .filter((w) => !inBus.has(w.id))
      .map((w) => ({ id: w.id, d: 'M' + paths.get(w.id)!.map((p) => `${p.x} ${p.y}`).join(' L'), duration: crossing(at(w.from.part), at(w.to.part), delay), wires: [w] })),
    ...[...buses.values()].map((wires) => {
      const middle = wires[wires.length >> 1];
      return { id: 'bus:' + busKey(middle), d: 'M' + paths.get(middle.id)!.map((p) => `${p.x} ${p.y}`).join(' L'), duration: crossing(at(middle.from.part), at(middle.to.part), delay), wires, bus: true };
    }),
  ];
  const part = (p: Part) =>
    `<g data-part="${escapeHtml(p.id)}" class="part ${selected.has(p.id) ? 'selected' : ''}" transform="translate(${num(p.x, 0)} ${num(p.y, 0)})">${drawPart(p, (side, i) => sim.pin(pathOf(p.id), side, i), extraOf(p))}</g>`;

  let overlay = '';
  if (drag?.kind === 'wire') {
    const start = pinPoint(drag.from, drag.from.side === 'o' ? 'o' : 'i');
    const d = drag.from.side === 'i' ? wirePath(drag.end, start) : wirePath(start, drag.end);
    overlay = `<path class="ghost" d="${d}"/>`;
  } else if (drag?.kind === 'box') {
    const { start, end } = drag;
    overlay = `<rect class="selection" x="${Math.min(start.x, end.x)}" y="${Math.min(start.y, end.y)}" width="${Math.abs(end.x - start.x)}" height="${Math.abs(end.y - start.y)}"/>`;
  }
  const nets = new Map<string, Wire[]>();
  for (const w of circuit.wires) {
    const net = `${w.from.part}:${w.from.pin}`;
    const list = nets.get(net);
    if (list) list.push(w);
    else nets.set(net, [w]);
  }
  const dots = [...nets].flatMap(([net, wires]) => {
    const high = sim.pin(pathOf(wires[0].from.part), 'o', wires[0].from.pin);
    return netJunctions(paths, net, wires.map((w) => w.id)).map(
      (p, i): Item => [`dot ${net} ${i}`, `<circle class="junction ${high ? 'high' : ''}" cx="${p.x}" cy="${p.y}" r="3.5"/>`],
    );
  });

  // Live wires are drawn last so that they stay visible where paths meet.
  const level = (w: Wire) => sim.pin(pathOf(w.from.part), 'o', w.from.pin);
  // Frames and the notes that point go behind the wires, so that a wire that crosses one is still seen; the arrows go on top.
  const behind = (p: Part) => p.type === 'frame' || (p.type === 'note' && !!p.target);
  const arrows = circuit.parts
    .map((p) => arrowPath(p, circuit.parts))
    .filter((d): d is string => d !== null)
    .map((d, i): Item => [`arrow ${i}`, `<path class="callout-arrow" d="${d}"/>`]);
  const parts = (list: Part[]) => list.map((p): Item => [`part ${p.id}`, part(p)]);
  drawing.draw([
    ...parts(circuit.parts.filter(behind)),
    // The level is in the name, because a wire that flips changes its place in the order.
    ...circuit.wires.filter((w) => !level(w)).map((w): Item => [`low ${w.id}`, wire(w)]),
    ...circuit.wires.filter(level).map((w): Item => [`high ${w.id}`, wire(w)]),
    ...[...buses].map(([key, wires]): Item => [`bus ${key}`, bus(wires)]),
    ['pulses', '<g id="pulse-layer" class="pulse-layer"></g>'],
    ...dots,
    ...parts(circuit.parts.filter((p) => !behind(p))),
    ...arrows,
    ...(overlay ? [['overlay', overlay] satisfies Item] : []),
  ]);
  drawPulses();

  const crumbs = [(docName() || t('untitled')) + (doc.dirty ? ' •' : ''), ...inside.map((level) => store.chipName(level.chip) ?? '?')];
  fill(
    '#crumbs',
    crumbs
      .map((name, i) => `<button data-depth="${i}" ${i === inside.length ? 'disabled' : ''}>${escapeHtml(name)}</button>`)
      .join('<span>›</span>'),
  );
  const slow = sim.tooFast();
  const paced = slow ? null : sim.slowed();
  $('#status').textContent = sim.unstable
    ? t('oscillates')
    : slow
      ? t('tooFast', { path: Math.round(slow.path), half: Math.round(slow.half) })
      : paced && !readOnly()
        ? t('clockSlowed', { path: Math.round(paced.path), hertz: Number(paced.hertz.toPrecision(2)) })
        : readOnly()
          ? t('readOnly')
          : '';
  $('#empty').hidden = circuit.parts.length > 0;
  renderStatus();
  renderTabs();
  split.sync();
  renderInspector();
  renderBoardOptions();
  renderCodePanel();
  renderAnalyzer();
}

/** A probe on the board or inside a chip: where the simulation finds it, and the name of its channel. */
interface Channel {
  path: string;
  name: string;
}

/** The analyzer's channels, top to bottom; the probes inside a chip come where the chip is, named after it. */
function probeChannels(): Channel[] {
  return watched().channels;
}

/**
 * The analyzer's channels and the LEDs that are sampled, for the simulation that is running. The board is walked (through
 * every chip) to find them, and the simulator asks on every edge, so the answer is kept until the board is drawn again
 * or the simulation is replaced, which is when anything that changes it (a new part, a name, a moved probe) shows.
 */
let watching: { sim: Simulator; channels: Channel[]; leds: string[] } | undefined;

function watched(): { channels: Channel[]; leds: string[] } {
  if (!watching || watching.sim !== sim) {
    watching = { sim, channels: findChannels(), leds: doc.circuit.parts.filter((p) => p.type === 'led').map((p) => p.id) };
  }
  return watching;
}

function findChannels(): Channel[] {
  const seen = new Map<string, number>();
  const walk = (circuit: Circuit, prefix: string, owner: string, depth: number): Channel[] =>
    [...circuit.parts]
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .flatMap((part) => {
        if (part.type === 'probe') return [{ path: prefix + part.id, name: owner + (part.label ?? '') }];
        const inner = chipId(part.type);
        const chip = inner ? store.resolve(inner) : undefined;
        if (!inner || !chip || depth > 8) return [];
        // Two copies of one chip are told apart by a number.
        const name = store.chipName(inner) ?? '?';
        const count = (seen.get(prefix + name) ?? 0) + 1;
        seen.set(prefix + name, count);
        return walk(chip.circuit, `${prefix}${part.id}/`, `${owner}${name}${count > 1 ? `#${count}` : ''}.`, depth + 1);
      });
  return walk(doc.circuit, '', '', 0);
}

function record(): void {
  const { channels, leds } = watched();
  for (const id of leds) glow.sample(id, sim.time, sim.pin(id, 'i', 0));
  for (const { path } of channels) analyzer.sample(path, sim.time, sim.pin(path, 'i', 0));
}

/** The two cursors of the analyzer, in simulated milliseconds. */
let cursors: number[] = [];

function formatTime(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2).replace(/\.?0+$/, '')} s` : `${Math.round(ms)} ms`;
}

/** When the waves were last drawn, in the time of the animation frames. */
let lastWaves = -Infinity;

/**
 * The width of the chart, told by the browser when it changes (0 while it is hidden): asking for it on every frame would make
 * it lay out the board, just drawn, once more.
 */
let wavesWidth = 0;
new ResizeObserver(([entry]) => {
  const width = Math.round(entry.contentRect.width);
  if (width === wavesWidth) return;
  wavesWidth = width;
  if (width) renderAnalyzer();
}).observe($('#waves'));

function renderAnalyzer(): void {
  lastWaves = performance.now();
  const channels = probeChannels();
  $('#analyzer').hidden = !channels.length;
  $('#split-analyzer').hidden = !channels.length;
  if (!channels.length) return;
  record();
  const chart = $<SVGSVGElement>('#waves');
  const { svg, height } = drawWaves(
    channels.map(({ path, name }) => ({ name, changes: analyzer.trace(path) })),
    sim.time,
    Number($<HTMLSelectElement>('#span').value),
    wavesWidth || chart.clientWidth,
    cursors,
  );
  chart.setAttribute('height', String(height));
  chart.innerHTML = svg;
  const [a, b] = cursors;
  $('#measure').textContent =
    b === undefined
      ? t('measureHint')
      : `A ${formatTime(a)} · B ${formatTime(b)} · Δ ${formatTime(Math.abs(b - a))}${a !== b ? ` · ${(1000 / Math.abs(b - a)).toFixed(2).replace(/\.?0+$/, '')} Hz` : ''}`;
}

/** The gates in the selection, when that is all it holds: their delay can be set. */
const selectedGates = () => {
  const parts = shownCircuit().parts.filter((p) => selected.has(p.id));
  return parts.length && parts.every((p) => isGate(p.type)) && !readOnly() ? parts : [];
};

function renderInspector(): void {
  const inspector = $('#inspector');
  const only = selected.size === 1 ? findPart([...selected][0]) : undefined;
  const nameable = only && NAMEABLE.includes(only.type) && !readOnly();
  const gates = selectedGates();
  const screen = only && (only.type === 'oled' || only.type === 'oledspi') && !readOnly() ? only : undefined;
  const keypad = only?.type === 'keypad' && !readOnly() ? only : undefined;
  inspector.hidden = !nameable && !gates.length && !screen && !keypad;
  $('#key-label').hidden = !(nameable && only.type === 'button');
  if (only?.type === 'button') showKey(only);
  $('#keys-label').hidden = !keypad;
  $('#panel-edit').hidden = !keypad;
  const keys = $<HTMLInputElement>('#keys');
  keys.title = t('keysTip');
  if (keypad && document.activeElement !== keys) keys.value = keysText(keypad.keys);
  $('#rows-label').hidden = !screen;
  if (screen) $<HTMLSelectElement>('#rows').value = screen.controller ?? String(oledRows(screen.rows));
  // Only the I²C screen has an address: the SPI one is picked by its CS pin.
  $('#address-label').hidden = screen?.type !== 'oled';
  if (screen?.type === 'oled') $<HTMLSelectElement>('#address').value = screen.address === 0x3d ? '61' : '60';
  $('#delay-label').hidden = !gates.length;
  $('#name-label').hidden = !nameable;
  $('#freq-label').hidden = !(only?.type === 'clock' && !readOnly());
  if (only?.type === 'clock' && document.activeElement !== $('#freq')) $<HTMLInputElement>('#freq').value = String(only.freq ?? 1);
  if (gates.length) {
    const input = $<HTMLInputElement>('#delay');
    $('#knob').hidden = true;
    input.placeholder = String(gateDelay);
    input.title = t('gateDelayTip');
    const first = gates[0].delay;
    // Several gates with different delays show nothing.
    const value = gates.every((g) => g.delay === first) && first !== undefined ? String(first) : '';
    if (document.activeElement !== input) input.value = value;
    return;
  }
  if (!nameable) {
    if (screen || keypad) $('#knob').hidden = true;
    return;
  }
  const knob = $<HTMLInputElement>('#knob');
  knob.hidden = only.type !== 'pot';
  knob.value = String(only.value ?? 512);
  const input = $<HTMLInputElement>('#label');
  // A note is a sentence; the names of pins are short.
  input.maxLength = only.type === 'note' ? 160 : only.type === 'frame' ? 40 : 12;
  if (input.dataset.of !== only.id) {
    input.dataset.of = only.id;
    input.value = only.type === 'note' || only.type === 'frame' ? noteText(only.label, language) : (only.label ?? '');
  }
}

/** The key of a button in its field, which waits for one while it has the focus. */
function showKey(button: Part): void {
  const input = $<HTMLInputElement>('#key');
  const key = button.keys?.[0];
  input.title = t('keyTip');
  input.placeholder = document.activeElement === input ? t('keyPress') : t('keyNone');
  input.value = key === undefined ? '' : key === ' ' ? t('keySpace') : keyFace(key);
}

/** The selected part, if it is an Arduino. */
function selectedBoard(): Part | undefined {
  const only = selected.size === 1 ? findPart([...selected][0]) : undefined;
  return only && modelOf(only.type) ? only : undefined;
}

function renderBoardOptions(): void {
  const part = selectedBoard();
  $('#board-options').hidden = !part;
  if (!part) return;
  const select = $<HTMLSelectElement>('#program');
  const model = modelOf(part.type)!;
  // The built-in programs of this chip, and «code» for what was compiled or loaded.
  select.replaceChildren(
    ...[...Object.keys(model.programs), 'custom'].map((name) => {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = t(name as Key);
      option.disabled = name === 'custom';
      return option;
    }),
  );
  select.value = part.program ?? model.defaultProgram;
  // Inside a chip the code can only be read.
  for (const selector of ['#program-label', '#load-hex', '#reset-board']) $(selector).hidden = readOnly();
}

const codingPart = () => shownCircuit().parts.find((p) => p.id === coding && modelOf(p.type) !== undefined);

function renderCodePanel(): void {
  const part = codingPart();
  const panel = $('#code-panel');
  // With its own tab the code shows only while that tab is the one in view.
  const shown = !!part && (!codeTab || codeFull);
  panel.hidden = !shown;
  $('#split-code').hidden = !shown;
  $('#work').classList.toggle('code-full', shown && codeTab);
  // Only the code that has a tab to itself is wide enough for two columns.
  panel.classList.toggle('side', codeTab && toolsSide);
  $('#tools-place').hidden = !codeTab;
  setIcon($('#tools-place'), toolsSide ? 'dockBottom' : 'dock', t(toolsSide ? 'toolsBelow' : 'toolsRight'));
  const monitor = $('#monitor');
  monitor.hidden = serialHidden;
  $('#show-serial').hidden = !serialHidden;
  const hide = $('#hide-serial');
  setIcon(hide, codeTab ? 'close' : 'minimize', t(codeTab ? 'close' : 'minimize'));
  const place = $('#code-place');
  setIcon(place, codeTab ? 'dock' : 'popout', t(codeTab ? 'codeBeside' : 'codeInTab'));
  if (!part) {
    coding = null;
    codeTab = codeFull = false;
    return;
  }
  const source = $<HTMLTextAreaElement>('#source');
  source.readOnly = readOnly();
  $('#compile').hidden = readOnly();
  if (source.dataset.of !== part.id || document.activeElement !== source) {
    source.dataset.of = part.id;
    const text = part.source ?? modelOf(part.type)!.defaultSketch;
    if (source.value !== text) source.value = text;
    if (!paintedCode || !sameCode(paintedCode, codeShown())) paintCode();
  }
  renderSerial();
  renderDebug();
}

// ---- the debugger: breakpoints by line, and the variables of the sketch

/** The lines each board of a tab stops at. They last while the page is open. */
const breaksIn = new WeakMap<Tab, Map<string, Set<number>>>();
function tabBreaks(): Map<string, Set<number>> {
  const tab = tabs[active];
  if (!breaksIn.has(tab)) breaksIn.set(tab, new Map());
  return breaksIn.get(tab)!;
}
const breaksOf = (path: string): Set<number> => tabBreaks().get(path) ?? new Set();
/** What each debugger was last told, so that it is told again only when it changes (or when the chip is a new one). */
const told = new WeakMap<Debugger, string>();

/** Gives the boards of the shown tab their breakpoints. */
function syncBreaks(): void {
  for (const [path, lines] of tabBreaks()) {
    const debug = sim.debugger(path);
    const key = [...lines].join();
    if (!debug || (told.get(debug) ?? '') === key) continue;
    told.set(debug, key);
    debug.setBreakpoints(lines);
  }
}

/** A tab that is left does not stop at its breakpoints: nobody would see why. */
function dropBreaks(): void {
  for (const path of tabBreaks().keys()) {
    const debug = sim.debugger(path);
    if (!debug) continue;
    told.delete(debug);
    debug.setBreakpoints([]);
  }
  sim.resume();
}

function toggleBreak(line: number): void {
  if (!coding) return;
  const path = pathOf(coding);
  const debug = sim.debugger(path);
  if (!debug) return notify(t(codingPart()?.type === 'pico' ? 'debugPico' : 'debugCompile'), 'error');
  const target = debug.lineWithCode(line);
  if (target === undefined) return notify(t('debugNoLine'), 'error');
  const lines = new Set(breaksOf(path));
  if (!lines.delete(target)) lines.add(target);
  tabBreaks().set(path, lines);
  syncBreaks();
  paintMarks();
}

/** Puts a breakpoint at the line of the cursor, or takes it away. */
function breakAtCaret(): void {
  const source = $<HTMLTextAreaElement>('#source');
  toggleBreak(lineOf(source.value, source.selectionStart).line + 1);
}

/** The breakpoints below an edit move with their lines. */
function moveBreaks(before: string, after: string, caret: number): void {
  const lines = coding ? tabBreaks().get(pathOf(coding)) : undefined;
  if (!lines?.size || before === after) return;
  const count = (text: string) => text.split('\n').length;
  const added = count(after) - count(before);
  if (!added) return;
  const at = lineOf(after, caret).line + 1 - Math.max(0, added);
  tabBreaks().set(pathOf(coding!), new Set([...lines].map((line) => (line > at ? Math.max(at, line + added) : line))));
}

/** The line the board whose code is open is stopped at. */
const stoppedLine = (): number | null => (coding ? (sim.debugger(pathOf(coding))?.line ?? null) : null);

/** A board came to a breakpoint: everything waits, and its code shows the line. */
function showStop(): void {
  running = false;
  showRunning();
  const levels = sim.stopped!.split('/');
  const id = levels.pop()!;
  // A board inside a chip that is not being looked at is only told in the status bar.
  if (levels.join('/') === inside.map((level) => level.part).join('/') && id !== coding) coding = id;
  render();
  const line = stoppedLine();
  if (line !== null) scrollToLine(line);
}

function scrollToLine(line: number): void {
  const source = $<HTMLTextAreaElement>('#source');
  const top = (line - 1) * 18;
  if (top < source.scrollTop || top > source.scrollTop + source.clientHeight - 40) source.scrollTop = Math.max(0, top - Math.min(90, source.clientHeight / 3));
  paintMarks();
}

/** Goes on after a stop, or stops at the next line of the sketch when it is running. */
function debugGo(): void {
  if (running) return debugNext();
  running = true;
  sim.resume();
  showRunning();
  render();
}

function debugNext(): void {
  const debug = coding && sim.debugger(pathOf(coding));
  if (!debug) return;
  if (sim.stopped !== undefined && sim.stopped !== pathOf(coding!)) sim.resume();
  debug.next();
  running = true;
  showRunning();
}

/** With the code in a tab, whether the debugger and the serial monitor are beside it or below it. */
let toolsSide = localStorage.getItem('micro-lab.tools-side') !== '0';
$('#tools-place').addEventListener('click', () => {
  toolsSide = !toolsSide;
  store.safeSet('micro-lab.tools-side', toolsSide ? '1' : '0');
  render();
  paintMarks();
});
let debugHidden = localStorage.getItem('micro-lab.debug-hidden') === '1';
/** The variables as they were at the last stop: the ones that changed since are marked. */
let valuesBefore: { of: Debugger; at: number; texts: string[]; marks: Set<number> } | undefined;
let lastDebug = 0;

function renderDebug(): void {
  const part = codingPart();
  if (!part) return;
  const debug = sim.debugger(pathOf(part.id));
  const line = debug?.line ?? null;
  setText('#debug-state', line === null ? '' : t('debugStopped', { line }));
  setIcon($('#debug-go'), running ? 'pause' : 'play', `${t(running ? 'debugPause' : 'debugGo')} (F8)`);
  for (const id of ['#debug-break', '#debug-go', '#debug-next']) $<HTMLButtonElement>(id).disabled = !debug;
  setIcon($('#hide-debug'), debugHidden ? 'expand' : 'minimize', t(debugHidden ? 'debugShow' : 'minimize'));
  const body = $('#debug-body');
  body.hidden = debugHidden;
  $('#split-debug').classList.toggle('off', debugHidden);
  if (debugHidden) return;
  let html: string;
  if (!debug) html = `<p>${escapeHtml(t(part.type === 'pico' ? 'debugPico' : 'debugCompile'))}</p>`;
  else {
    const values = debug.values();
    const texts = values.map((v) => v.text);
    if (line !== null && (valuesBefore?.of !== debug || valuesBefore.at !== sim.time)) {
      const old = valuesBefore?.of === debug ? valuesBefore.texts : texts;
      valuesBefore = { of: debug, at: sim.time, texts, marks: new Set(texts.flatMap((text, i) => (text === old[i] ? [] : [i]))) };
    }
    const marks = line !== null ? valuesBefore!.marks : new Set<number>();
    const rows = values.map(({ name, inside: owner, text }, i) => `<tr${marks.has(i) ? ' class="new"' : ''}><td>${escapeHtml(name)}${owner ? ` <small>${escapeHtml(owner)}()</small>` : ''}</td><td>${escapeHtml(text)}</td></tr>`);
    html = (breaksOf(pathOf(part.id)).size || line !== null ? '' : `<p>${escapeHtml(t('debugHint'))}</p>`) + (rows.length ? `<table>${rows.join('')}</table>` : `<p>${escapeHtml(t('debugNoVars'))}</p>`);
  }
  if (body.dataset.shown === html) return;
  body.dataset.shown = html;
  body.innerHTML = html;
}
$('#debug-go').addEventListener('click', debugGo);
$('#debug-next').addEventListener('click', debugNext);
$('#hide-debug').addEventListener('click', () => {
  debugHidden = !debugHidden;
  store.safeSet('micro-lab.debug-hidden', debugHidden ? '1' : '0');
  renderDebug();
});

/** How much of each board's serial text was cleared from the monitor (the board keeps sending; only the view starts later). */
const clearedIn = new WeakMap<Tab, Map<string, number>>();
/** The one of the shown tab: boards of different tabs share their ids (the board of every example is `u`). */
function serialCleared(): Map<string, number> {
  const tab = tabs[active];
  if (!clearedIn.has(tab)) clearedIn.set(tab, new Map());
  return clearedIn.get(tab)!;
}

function renderSerial(): void {
  if (!coding) return;
  const serial = $('#serial');
  const all = sim.serial(pathOf(coding));
  // A shorter text means the board was reset: what was cleared no longer applies.
  const from = Math.min(serialCleared().get(pathOf(coding)) ?? 0, all.length);
  serialCleared().set(pathOf(coding), from);
  if (serialOf?.tab !== tabs[active] || serialOf.path !== pathOf(coding)) {
    serialOf = { tab: tabs[active], path: pathOf(coding) };
    serialFrozen = null;
  }
  const baud = sim.baud(pathOf(coding));
  $('#serial-baud').textContent = [baud ? t('serialBaud', { baud }) : '', serialFrozen === null ? '' : t('serialPaused')].filter(Boolean).join(' · ');
  setIcon($('#pause-serial'), serialFrozen === null ? 'pause' : 'play', t(serialFrozen === null ? 'pauseSerial' : 'resumeSerial'));
  const text = serialFrozen ?? all.slice(from);
  // An empty monitor says why: most sketches print nothing, and the ATtiny85 has no serial port.
  const part = codingPart();
  const prints = !!part && printsText(part.source ?? modelOf(part.type)!.defaultSketch);
  serial.dataset.hint = t(serialFrozen !== null ? 'serialHintPaused' : prints ? 'serialHintWaiting' : part?.type === 'attiny85' ? 'serialHintTiny' : 'serialHintSilent');
  if (serial.textContent !== text) {
    serial.textContent = text;
    serial.scrollTop = serial.scrollHeight;
  }
}

/** The text the monitor holds still while it is paused (the board keeps sending), and the board it belongs to. */
let serialFrozen: string | null = null;
let serialOf: { tab: Tab; path: string } | null = null;

/** The serial monitor can be closed (code in a tab) or minimized (code beside the board). */
let serialHidden = localStorage.getItem('micro-lab.serial-hidden') === '1';

function setSerialHidden(hidden: boolean): void {
  serialHidden = hidden;
  store.safeSet('micro-lab.serial-hidden', hidden ? '1' : '0');
  render();
}
$('#hide-serial').addEventListener('click', () => setSerialHidden(true));
$('#clear-serial').addEventListener('click', () => {
  if (coding) serialCleared().set(pathOf(coding), sim.serial(pathOf(coding)).length);
  if (serialFrozen !== null) serialFrozen = '';
  renderSerial();
});
$('#pause-serial').addEventListener('click', () => {
  serialFrozen = serialFrozen === null ? $('#serial').textContent : null;
  renderSerial();
});
$('#save-serial').addEventListener('click', () => download('serial.txt', $('#serial').textContent ?? '', 'text/plain'));
const ENDINGS = { none: '', lf: '\n', crlf: '\r\n' } as const;
const ending = $<HTMLSelectElement>('#serial-ending');
ending.value = localStorage.getItem('micro-lab.serial-ending') ?? 'lf';
if (!ending.value) ending.value = 'lf';
ending.addEventListener('change', () => store.safeSet('micro-lab.serial-ending', ending.value));
$('#show-serial').addEventListener('click', () => setSerialHidden(false));

async function compileCode(): Promise<void> {
  const part = codingPart();
  const button = $<HTMLButtonElement>('#compile');
  if (!part || readOnly() || button.disabled) return;
  const board = doc;
  const source = $<HTMLTextAreaElement>('#source').value;
  const output = $('#compile-output');
  output.textContent = t('compiling');
  button.disabled = true;
  let result = await compileSketch(source, part.type, () => (output.textContent = t('compilerLoading')));
  // A missing core is installed only after saying what it is and where it goes, and the person agreeing.
  if (result.install) {
    const offer = result.install;
    const question = t('coreAsk')
      .replace('{title}', offer.title)
      .replace('{core}', offer.core)
      .replace('{note}', offer.note)
      .replace('{url}', offer.url)
      .replace('{where}', offer.where ?? 'arduino-cli');
    if (!confirm(question)) {
      output.textContent = t('coreDeclined');
      button.disabled = false;
      return;
    }
    output.textContent = t('coreInstalling');
    const failure = await installCore(offer.board);
    if (failure) {
      output.textContent = t('coreFailed') + failure;
      button.disabled = false;
      return;
    }
    output.textContent = t('coreDone');
    result = await compileSketch(source, part.type);
  }
  button.disabled = false;
  // Another circuit may have been opened, or the board deleted, meanwhile.
  if (doc !== board || !doc.circuit.parts.includes(part)) return;
  if (!result.hex && !result.bin) {
    // A sketch that was refused (an #include that leaves the sketch) is told in the language of the page.
    output.textContent = result.reason ? t(({ include: 'includeRefused', incbin: 'incbinRefused', other: 'otherRefused', long: 'sketchTooLong' } as const)[result.reason], { name: result.name ?? '' }) : (result.error ?? t('noCompiler')) + (result.noLibrary ? `\n\n${t('noLibrary')}` : '');
    markIssues(part.id, issuesOf(output.textContent));
    return;
  }
  output.textContent = result.seconds === undefined ? t('compiled') : `${t('compiled')} ${t('compiledHere', { seconds: result.seconds.toLocaleString(language, { maximumFractionDigits: 1, minimumFractionDigits: 1 }) })}`;
  markIssues(part.id, []);
  part.source = source;
  setProgram(part, 'custom', result.bin ? wordsOf(Uint8Array.from(atob(result.bin), (c) => c.charCodeAt(0))) : parseHex(result.hex!), result.debug);
  running = true;
  showRunning();
}

function setProgram(part: Part, program: string, code?: number[], debug?: DebugInfo): void {
  remember();
  part.debug = debug;
  part.program = program;
  part.code = code;
  part.codeRef = undefined;
  changed();
}

const CLOSED_KEY = 'micro-lab.closed-groups';
const closedGroups = new Set<string>(store.readStrings(CLOSED_KEY));

/** What is being named in the side panel, in place. */
type Editing = { kind: 'new-folder'; parent?: string } | { kind: 'folder'; name: string } | { kind: 'chip'; id: string };
let editing: Editing | null = null;

function startEditing(what: Editing): void {
  editing = what;
  closedGroups.delete('mine');
  if (what.kind === 'chip') {
    const folder = store.library.find((c) => c.id === what.id)?.folder;
    if (folder) closedGroups.delete(`folder:${folder}`);
  }
  // The folders on the way down to where the name is typed are open.
  for (let at = what.kind === 'new-folder' ? what.parent : undefined; at; at = store.parentFolder(at)) closedGroups.delete(`folder:${at}`);
  renderPalette();
  const input = $<HTMLInputElement>('#palette input.inline');
  input.focus();
  input.select();
}

function finishEditing(value: string | null): void {
  const what = editing;
  editing = null;
  const name = value?.trim();
  if (what && name) {
    // A folder keeps the folder it is in: only its own name is typed.
    const inside = (parent?: string) => (parent ? `${parent}/${name.replace(/\//g, '-')}` : name.replace(/\//g, '-'));
    if (what.kind === 'new-folder') store.addFolder(inside(what.parent));
    else if (what.kind === 'folder' && inside(store.parentFolder(what.name)) !== what.name) store.changeFolder(what.name, inside(store.parentFolder(what.name)));
    else if (what.kind === 'chip') store.renameChip(what.id, name);
  }
  renderPalette();
  render();
}

function renderPalette(): void {
  const nameBox = (value: string) => `<input class="inline" value="${escapeHtml(value)}" maxlength="40" />`;
  const item = (type: string, name: string, extra = '') =>
    `<li><button class="item" draggable="${placeable(type)}" data-type="${escapeHtml(type)}">${escapeHtml(name)}</button>${extra}</li>`;
  // A click opens an example; the ones with something to wire can also be placed on the board, as a chip.
  const chipItem = (id: string, name: string, own: boolean, editable = true) =>
    editable && editing?.kind === 'chip' && editing.id === id
      ? `<li>${nameBox(name)}</li>`
      : item(
          `chip:${id}`,
          name,
          '<span class="hover-tools">' +
            (own || !placeable(`chip:${id}`) ? '' : `<button class="small" data-place="${escapeHtml(id)}" title="${t('placeTitle')}">+</button>`) +
            (own ? `<button class="small" data-open="${escapeHtml(id)}" title="${t('openTitle')}">↗</button>` : '') +
            (own ? `<button class="small" data-delete="${escapeHtml(id)}" title="${t('delete')}">✕</button>` : '') +
            '</span>',
        );
  const group = (id: string, title: string, items: string, level = 'top', tools = '', extra = '') =>
    `<details data-group="${escapeHtml(id)}" class="${level}" ${closedGroups.has(id) ? '' : 'open'} ${extra}><summary><span>${title}</span>${tools ? `<span class="hover-tools">${tools}</span>` : ''}</summary>${items}</details>`;
  const list = (items: string) => `<ul>${items}</ul>`;
  const builtins = (types: BuiltinType[]) => list(types.map((type) => item(type, partName(type))).join(''));
  // An id the storage lists but that no circuit has (a hand-edited or damaged pack) is left out, not drawn.
  const examples = (ids: string[]) => list(ids.flatMap((id) => (store.chipName(`ex-${id}`) === undefined ? [] : [chipItem(`ex-${id}`, store.chipName(`ex-${id}`)!, false)])).join(''));
  const own = (folder?: string) =>
    list(store.library.filter((c) => c.folder === folder).map((c) => chipItem(c.id, c.name, true)).join(''));

  const tool = (action: string, name: string, icon: string, title: string) =>
    `<button class="tool" data-${action}="${escapeHtml(name)}" title="${title}">${icon}</button>`;
  const newFolder = (parent?: string) => (editing?.kind === 'new-folder' && editing.parent === parent ? `<div class="folder-new">${nameBox('')}</div>` : '');
  const allFolders = store.folders();
  /** A folder with the folders inside it, and then its circuits. */
  const folderGroup = (name: string): string =>
    group(
      `folder:${name}`,
      editing?.kind === 'folder' && editing.name === name ? nameBox(store.folderTitle(name)) : escapeHtml(store.folderTitle(name)),
      newFolder(name) + allFolders.filter((other) => store.parentFolder(other) === name).map(folderGroup).join('') + own(name),
      'sub folder',
      tool('rename', name, '✎', t('rename')) + tool('remove', name, '✕', t('delete')),
      `data-folder="${escapeHtml(name)}"`,
    );
  const folders = allFolders.filter((name) => store.parentFolder(name) === undefined).map(folderGroup).join('');
  /** A shortcut to a part or circuit, listed again where it is used often. */
  const quick = (types: string[]) =>
    list(
      types
        .filter(isKnown)
        .map((type) => {
          const inner = chipId(type as Part['type']);
          return inner ? chipItem(inner, store.chipName(inner)!, store.isOwn(inner), false) : item(type, partName(type as BuiltinType));
        })
        .join(''),
    );
  const pinned = store.favourites.filter(isKnown);
  const recents = store.recent.filter((type) => isKnown(type) && !pinned.includes(type)).slice(0, 5);
  const hint = store.library.length || store.folders().length || editing ? '' : `<p class="hint">${t('none')}</p>`;

  // What the extensions that are on offer.
  const partGroups = activeExtensions()
    .filter((e) => e.parts.length)
    .map((e) => group(`x-${e.id}`, escapeHtml(extName(e)), builtins(e.parts), 'sub'))
    .join('');
  const exampleGroups = activeExtensions()
    .flatMap((e) => e.examples.map((g) => group(`ex-${g.id}`, escapeHtml(groupTitle(e, g.title)), examples(g.ids), 'sub')))
    .join('');

  $('#palette').innerHTML =
    (pinned.length ? group('favourites', t('favourites'), quick(pinned)) : '') +
    (recents.length ? group('recent', t('recent'), quick(recents)) : '') +
    // Dropping a circuit on the heading takes it out of its folder.
    group('mine', t('mine'), newFolder() + folders + own(undefined) + hint, 'top', tool('new-folder', '', '+', t('newFolder')), 'data-folder=""') +
    (partGroups ? group('parts', t('parts'), partGroups) : '') +
    (exampleGroups ? group('examples', t('examples'), exampleGroups) : '') +
    (partGroups || exampleGroups ? '' : `<p class="hint">${t('extNone')}</p>`);
  if (filtering) applyFilter();
}

// ---------------------------------------------------------------- pointer

function pinAt(x: number, y: number): PinEnd | null {
  const element = document.elementFromPoint(x, y);
  const part = element?.closest<SVGElement>('[data-part]')?.dataset.part;
  const data = (element as SVGElement | null)?.dataset;
  if (!part || data?.pin === undefined) return null;
  return { part, side: data.side as PinEnd['side'], pin: Number(data.pin) };
}

board.addEventListener('pointerdown', (event) => {
  const target = event.target as SVGElement;
  const at = toWorld(event);
  (document.activeElement as HTMLElement | null)?.blur();
  board.setPointerCapture(event.pointerId);

  const partId = target.closest<SVGElement>('[data-part]')?.dataset.part;
  const wireId = target.closest<SVGElement>('[data-wire]')?.dataset.wire;
  const hit = partId ?? wireId;
  if (event.button === 1) {
    // Stops the browser's autoscroll mode.
    event.preventDefault();
    if (hit && !readOnly()) {
      if (!selected.has(hit)) selected = new Set([hit]);
      removeSelected();
      return;
    }
  }
  if (pointing && event.button === 0) {
    // «Point at»: the next part or pin that is clicked is what the note points to.
    const note = findPart(pointing);
    const part = partId ? findPart(partId) : undefined;
    pointing = null;
    if (note && part && part.id !== note.id) {
      remember();
      const pin = target.dataset.pin !== undefined ? pinLabel(part, target.dataset.side === 'o' ? 'o' : 'i', Number(target.dataset.pin)) : '';
      note.target = pin ? `${part.id}:${pin}` : part.id;
      changed();
    }
    render();
    return;
  }
  const touch = event.pointerType === 'touch';
  if (event.button !== 0 || spaceHeld || (touch && !hit)) {
    // A right click that does not drag opens the menu where it ends.
    if (event.button === 2 && hit && !selected.has(hit)) selected = new Set(busOf(hit) ?? [hit]);
    drag = { kind: 'pan', start: { x: event.clientX, y: event.clientY }, origin: { x: view.x, y: view.y }, button: event.button, moved: false, hit };
    render();
    return;
  }
  if (partId && target.dataset.grip !== undefined) {
    const frame = findPart(partId);
    if (frame && !readOnly()) {
      selected = new Set([partId]);
      drag = { kind: 'resize', part: partId, start: at, w: size(frame).w, h: size(frame).h, moved: false, before: JSON.stringify(doc.circuit) };
    }
  } else if (partId && target.dataset.pin !== undefined) {
    if (!readOnly()) drag = { kind: 'wire', from: { part: partId, side: target.dataset.side as PinEnd['side'], pin: Number(target.dataset.pin) }, end: at };
  } else if (partId) {
    if (event.shiftKey || multi) {
      if (!selected.delete(partId)) selected.add(partId);
    } else if (!selected.has(partId)) selected = new Set([partId]);
    const origins = new Map(shownCircuit().parts.filter((p) => selected.has(p.id)).map((p) => [p.id, { x: p.x, y: p.y }]));
    drag = { kind: 'move', start: at, origins, part: partId, moved: false, before: JSON.stringify(doc.circuit) };
    pointed = 0;
    // The controls work inside an open chip too, where nothing is edited.
    if (findPart(partId)?.type === 'button') {
      pointed = 1;
      held = true;
      press(partId);
    }
    // A key of a keypad is held down while the pointer is.
    const keypad = findPart(partId);
    const key = keypad?.type === 'keypad' ? keypadKey(at.x - keypad.x, at.y - keypad.y, keypad.panel) : null;
    if (key !== null) {
      pointed = 1 << key;
      held = true;
      press(partId);
    }
    // The cap of an encoder is held down while the pointer is.
    if (findPart(partId)?.type === 'encoder' && encoderZone(at.x - findPart(partId)!.x, at.y - findPart(partId)!.y) === 'push') {
      pointed = 1;
      held = true;
      press(partId);
    }
  } else if (wireId) {
    // A bus is picked whole.
    selected = new Set(busOf(wireId) ?? [wireId]);
  } else {
    const keep = event.shiftKey ? new Set(selected) : new Set<string>();
    selected = new Set(keep);
    drag = { kind: 'box', start: at, end: at, keep };
  }
  if (touch && drag?.kind !== 'wire') longPress(event.clientX, event.clientY, hit);
  render();
});

// ---------------------------------------------------------------- touch

let pressTimer = 0;
/** «Select several»: a touch adds the part to the selection or takes it out, as Shift does with a mouse. */
let multi = false;

function toggleMulti(): void {
  multi = !multi;
  if (multi) notify(t('selectSeveralOn'));
  renderStatus();
}

/** A finger held still opens the menu a right click would. */
function longPress(x: number, y: number, hit?: string): void {
  clearTimeout(pressTimer);
  pressTimer = window.setTimeout(() => {
    const still = drag && (drag.kind === 'pan' || drag.kind === 'move' ? !drag.moved : drag.kind === 'box');
    if (!still) return;
    release(new PointerEvent('pointercancel'));
    if (hit && !selected.has(hit)) selected = multi ? new Set([...selected, hit]) : new Set([hit]);
    render();
    boardMenu(x, y, hit);
  }, 550);
}

const fingers = new Map<number, Point>();
let pinch: { dist: number; zoom: number; at: Point } | null = null;

const centre = (): { c: Point; dist: number } => {
  const [a, b] = [...fingers.values()];
  return { c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
};

board.addEventListener('pointerdown', (event) => {
  if (event.pointerType !== 'touch') return;
  fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (fingers.size !== 2) return;
  // Two fingers zoom and pan, whatever the first one had started.
  clearTimeout(pressTimer);
  if (drag) release(new PointerEvent('pointercancel'));
  const { c, dist } = centre();
  const rect = board.getBoundingClientRect();
  pinch = { dist, zoom: view.zoom, at: { x: (c.x - rect.left - view.x) / view.zoom, y: (c.y - rect.top - view.y) / view.zoom } };
});

board.addEventListener('pointermove', (event) => {
  if (!fingers.has(event.pointerId)) return;
  fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (!pinch || fingers.size !== 2) return;
  const { c, dist } = centre();
  const rect = board.getBoundingClientRect();
  view.zoom = Math.min(3, Math.max(0.2, (pinch.zoom * dist) / pinch.dist));
  view.x = c.x - rect.left - pinch.at.x * view.zoom;
  view.y = c.y - rect.top - pinch.at.y * view.zoom;
  render();
});

const lift = (event: PointerEvent) => {
  fingers.delete(event.pointerId);
  clearTimeout(pressTimer);
  if (fingers.size < 2) pinch = null;
};
board.addEventListener('pointerup', lift);
board.addEventListener('pointercancel', lift);

board.addEventListener('pointermove', (event) => {
  if (!drag) return;
  const at = toWorld(event);
  if (drag.kind === 'pan') {
    if (!drag.moved && Math.hypot(event.clientX - drag.start.x, event.clientY - drag.start.y) < 4) return;
    drag.moved = true;
    view.x = drag.origin.x + event.clientX - drag.start.x;
    view.y = drag.origin.y + event.clientY - drag.start.y;
  } else if (drag.kind === 'move' && pointed && findPart(drag.part)?.panel) {
    // On a panel (a piano) the pointer slides from key to key; it is moved by what is around them.
    const panel = findPart(drag.part)!;
    const key = keypadKey(at.x - panel.x, at.y - panel.y, panel.panel);
    if (key === null || pointed === 1 << key) return;
    pointed = 1 << key;
    press(panel.id);
  } else if (drag.kind === 'move') {
    const dx = at.x - drag.start.x;
    const dy = at.y - drag.start.y;
    if (!drag.moved && Math.hypot(dx, dy) * view.zoom < 4) return;
    if (readOnly()) return;
    drag.moved = true;
    for (const part of doc.circuit.parts) {
      const origin = drag.origins.get(part.id);
      if (origin) Object.assign(part, { x: snap(origin.x + dx), y: snap(origin.y + dy) });
    }
  } else if (drag.kind === 'resize') {
    const frame = doc.circuit.parts.find((p) => p.id === (drag as { part: string }).part);
    if (frame) {
      const w = Math.max(80, snap(drag.w + at.x - drag.start.x));
      const h = Math.max(60, snap(drag.h + at.y - drag.start.y));
      // A click on the grip, or a move that comes back to the size it had, is not a change: no undo step, no unsaved mark.
      drag.moved = w !== drag.w || h !== drag.h;
      if (drag.moved) Object.assign(frame, { w, h });
      else Object.assign(frame, { w: drag.w, h: drag.h });
    }
  } else if (drag.kind === 'wire') {
    drag.end = at;
  } else {
    drag.end = at;
    const [left, right] = [drag.start.x, at.x].sort((a, b) => a - b);
    const [top, bottom] = [drag.start.y, at.y].sort((a, b) => a - b);
    const hit = shownCircuit().parts.filter((p) => {
      const { w, h } = size(p);
      return p.x < right && p.x + w > left && p.y < bottom && p.y + h > top;
    });
    selected = new Set([...drag.keep, ...hit.map((p) => p.id)]);
  }
  render();
});

function release(event: PointerEvent): void {
  const done = drag;
  drag = null;
  if (done?.kind === 'pan' && done.button === 2 && !done.moved && event.type === 'pointerup') {
    boardMenu(event.clientX, event.clientY, done.hit);
  } else if (done?.kind === 'pan' && !done.moved && !done.hit && event.pointerType === 'touch' && event.type === 'pointerup' && !multi) {
    // A tap on the bare board drops the selection, since a finger cannot draw a box.
    selected.clear();
  } else if (done?.kind === 'wire') {
    const to = pinAt(event.clientX, event.clientY);
    if (to) connect(done.from, to);
    // Dropped on empty board: search for the part to connect it to.
    else if (event.type === 'pointerup' && !readOnly() && !(document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-part]')) && Math.hypot(done.end.x - pinPoint(done.from, done.from.side === 'o' ? 'o' : 'i').x, done.end.y - pinPoint(done.from, done.from.side === 'o' ? 'o' : 'i').y) > 30) {
      quickSearch(done.end, done.from);
    }
  } else if (done?.kind === 'resize') {
    if (done.moved) {
      remember(done.before);
      doc.dirty = true;
      saveDraft();
    }
  } else if (done?.kind === 'move') {
    const part = findPart(done.part);
    pointed = 0;
    held = false;
    if (part?.type === 'button' || part?.type === 'encoder' || part?.type === 'keypad') press(part.id);
    if (done.moved) {
      remember(done.before);
      doc.dirty = true;
      saveDraft();
    } else if (part && event.type === 'pointerup') {
      click(part, toWorld(event));
    }
  }
  render();
}
board.addEventListener('pointerup', release);
board.addEventListener('pointercancel', release);

/** Holds down on a part what the pointer and the keyboard hold together. */
function press(id: string): void {
  let mask = drag?.kind === 'move' && drag.part === id ? pointed : 0;
  for (const parts of heldKeys.values()) mask |= parts.get(id) ?? 0;
  if (findPart(id)?.type === 'button') sim.setSource(pathOf(id), mask !== 0);
  else sim.press(pathOf(id), mask);
  record();
}

/** Lets go of a key of the keyboard (by its place, `KeyboardEvent.code`), or of all of them. */
function releaseKeys(code?: string): boolean {
  const freed = new Set<string>();
  for (const [held, parts] of [...heldKeys]) {
    if (code !== undefined && held !== code) continue;
    heldKeys.delete(held);
    for (const id of parts.keys()) freed.add(id);
  }
  for (const id of freed) press(id);
  return freed.size > 0;
}

/** Shows the inside of a chip of the board, live and read-only. */
function enterChip(part: string, chip: string): void {
  releaseKeys();
  const def = store.resolve(chip);
  // The inside of an example has its frames and notes too, when it was never opened in a tab.
  if (def && EXAMPLES.includes(def)) annotate([def]);
  inside.push({ part, chip });
  coding = null;
  selected.clear();
  fit();
}

function click(part: Part, at?: Point): void {
  const now = performance.now();
  const double = lastClick.part === part.id && now - lastClick.time < 350;
  lastClick = { part: part.id, time: now };
  const inner = chipId(part.type);
  if (inner && double && store.resolve(inner)) {
    enterChip(part.id, inner);
  } else if (part.type === 'note' && double && !readOnly()) {
    selected = new Set([part.id]);
    render();
    $<HTMLInputElement>('#label').focus();
    $<HTMLInputElement>('#label').select();
  } else if (part.type === 'encoder' && at) {
    // A click on a half of the ring turns the knob one detent that way.
    const zone = encoderZone(at.x - part.x, at.y - part.y);
    if (zone === 'left' || zone === 'right') sim.turn(pathOf(part.id), zone === 'left' ? -1 : 1);
  } else if (part.type === 'switch' && readOnly()) {
    // Only this copy of the chip changes: the circuit it is made of is not edited.
    sim.setSource(pathOf(part.id), !sim.pin(pathOf(part.id), 'o', 0));
  } else if (part.type === 'switch') {
    part.on = !part.on;
    sim.setSource(part.id, part.on);
    saveDraft();
  }
}

board.addEventListener('contextmenu', (event) => event.preventDefault());
board.addEventListener('dblclick', (event) => {
  if ((event.target as Element).closest('[data-part],[data-wire]') || readOnly()) return;
  quickSearch(toWorld(event));
});

const GATES = BUILTINS.filter(isGate);

/** Submenu that adds a part at `at`; used by the board menu and the quick search. */
function addMenu(at: Point): MenuItem[] {
  const entry = (type: string): MenuItem => {
    const inner = chipId(type as Part['type']);
    return { label: inner ? (store.chipName(inner) ?? '?') : partName(type as BuiltinType), run: () => addPart(type as Part['type'], at) };
  };
  const group = (label: string, types: string[]): MenuItem => ({ label, items: types.length ? types.map(entry) : [{ label: t('nothingYet'), disabled: true }] });
  const own = (folder?: string) => store.library.filter((c) => c.folder === folder).map((c) => `chip:${c.id}`);
  const recents = store.recent.filter(isKnown);
  return [
    ...(recents.length ? [...recents.slice(0, 4).map(entry), 'separator' as const] : []),
    ...activeExtensions().filter((e) => e.parts.length).map((e) => group(extName(e), e.parts)),
    { label: t('mine'), items: [...store.folders().map((name) => group(name, own(name))), ...own(undefined).map(entry)] },
  ];
}

/** Whether a stored part type still exists. */
function isKnown(type: string): boolean {
  const inner = chipId(type as Part['type']);
  return inner ? !!store.resolve(inner) : (BUILTINS as string[]).includes(type);
}

const SHORTCUT_ROWS = 17;

function showShortcuts(): void {
  const rows = Array.from({ length: SHORTCUT_ROWS }, (_, i) => `<tr><td><kbd>${escapeHtml(t(`scKeys${i}` as Key))}</kbd></td><td>${escapeHtml(t(`scText${i}` as Key))}</td></tr>`);
  const dialog = document.createElement('div');
  dialog.className = 'quick';
  dialog.innerHTML = `<div class="quick-box help"><h2>${t('shortcuts')}</h2><table>${rows.join('')}</table><p>${t('compilerCredits')} <a href="https://github.com/FacundoBacigalupi/micro-lab/releases/tag/compiler-1" target="_blank" rel="noopener">${t('compilerSources')}</a></p></div>`;
  const close = () => {
    dialog.remove();
    window.removeEventListener('keydown', onKey, true);
  };
  const onKey = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === '?') close();
  };
  dialog.addEventListener('pointerdown', (event) => event.target === dialog && close());
  window.addEventListener('keydown', onKey, true);
  document.body.append(dialog);
}

/** Where the pointer was last over the board, for parts added with a key. */
let pointerAt: Point | null = null;
board.addEventListener('pointermove', (event) => (pointerAt = toWorld(event)));

const HOTKEYS: Record<string, Part['type']> = { n: 'not', a: 'and', o: 'or', x: 'xor', s: 'switch', l: 'led', c: 'clock', b: 'button' };
let lastAdded: Part['type'] | null = null;

/** The search box: parts and circuits are added at `at`; `from` is a pin to connect them to. */
function quickSearch(at: Point | null = pointerAt, from?: PinEnd): void {
  const where = at ?? toWorld({ clientX: board.getBoundingClientRect().left + 300, clientY: board.getBoundingClientRect().top + 200 });
  const add = (type: Part['type']) => () => {
    if (readOnly()) return;
    addPart(type, where);
    const added = doc.circuit.parts.at(-1);
    if (!from || !added) return;
    const pins = pinsOf(added, store.resolve);
    // The first pin that is there: a chip may have an empty place first.
    const first = (count: number, gaps: number[] = []) => Array.from({ length: count }, (_, i) => i).find((i) => !gaps.includes(i));
    const input = first(pins.inputs.length, pins.gaps?.inputs);
    const output = first(pins.outputs.length, pins.gaps?.outputs);
    if (from.side === 'o' && input !== undefined) connect(from, { part: added.id, side: 'i', pin: input });
    else if (from.side === 'i' && output !== undefined) connect({ part: added.id, side: 'o', pin: output }, from);
  };
  const part = (type: string, group: string): Entry => {
    const inner = chipId(type as Part['type']);
    const name = inner ? (store.chipName(inner) ?? '?') : partName(type as BuiltinType);
    // An example opens, as in the panel; at the end of a wire what is wanted is something to connect.
    return { label: name, group, run: inner && !from && !store.isOwn(inner) ? () => openChip(inner) : add(type as Part['type']) };
  };
  const offered = (type: string) => !from || placeable(type);
  const recents = store.recent.filter(isKnown).filter(offered).map((type) => part(type, t('recent')));
  const everything = [
    ...BUILTINS.filter(partOffered).map((type) => part(type, t('groupPart'))),
    ...store.library.map((c) => part(`chip:${c.id}`, t('groupCircuit'))),
    ...[...EXAMPLES, ...store.extensionChips()].filter((c) => exampleOffered(c.id) && offered(`chip:${c.id}`)).map((c) => part(`chip:${c.id}`, t('groupExample'))),
  ];
  const actions: Entry[] = from
    ? []
    : [
        ['new', () => open(blank())],
        ['save', () => save(false)],
        ['saveAs', () => save(true)],
        ['undo', undo],
        ['redo', redo],
        ['fit', () => (fit(), render())],
        ['pause2', togglePlay],
        ['step', stepOnce],
        ['shortcuts', showShortcuts],
        ['exportLibrary', exportLibrary],
        ['importLibrary', () => $('#file').click()],
        ...THEMES.map((it): [Key, () => void] => [it.label, () => switchTheme(it.id)]),
        ['languageLabel', () => switchLanguage(language === 'es' ? 'en' : 'es')],
      ].map(([key, run]) => ({ label: t(key as Key).replace(/^[▶⏸] /, ''), group: t('groupAction'), run: run as () => void }));
  openQuick(from || !recents.length ? [...everything, ...actions] : [...recents, ...everything, ...actions], t('search'), t('noMatch'));
}

/** Makes a splitter drag the CSS variable `name` on the root; the size is remembered. */
function makeSplitter(id: string, name: string, options: { target: string; vertical?: boolean; grow: 1 | -1; min: number; max: number }): void {
  const bar = $(id);
  const key = `micro-lab.size${name}`;
  const saved = Number(localStorage.getItem(key));
  const root = document.documentElement.style;
  if (saved) root.setProperty(name, `${saved}px`);
  const size = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;
  let lastDown = 0;
  // Pressing twice quickly goes back to the default size.
  const reset = () => {
    root.removeProperty(name);
    localStorage.removeItem(key);
    render();
  };
  bar.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (performance.now() - lastDown < 350) {
      lastDown = 0;
      return reset();
    }
    lastDown = performance.now();
    const start = options.vertical ? event.clientY : event.clientX;
    const box = $(options.target).getBoundingClientRect();
    const origin = options.vertical ? box.height : box.width;
    bar.classList.add('dragging');
    document.body.classList.add('resizing', ...(options.vertical ? ['row'] : []));
    const move = (e: PointerEvent) => {
      const delta = ((options.vertical ? e.clientY : e.clientX) - start) * options.grow;
      root.setProperty(name, `${Math.round(Math.min(options.max, Math.max(options.min, origin + delta)))}px`);
      render();
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      bar.classList.remove('dragging');
      document.body.classList.remove('resizing', 'row');
      store.safeSet(key, String(size()));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
}
makeSplitter('#split-side', '--side-width', { target: '#sidebar', grow: 1, min: 160, max: 600 });
makeSplitter('#split-code', '--code-width', { target: '#code-panel', grow: -1, min: 260, max: 1200 });
makeSplitter('#split-serial', '--serial-height', { target: '#serial', vertical: true, grow: -1, min: 40, max: 700 });
makeSplitter('#split-debug', '--debug-height', { target: '#debug-body', vertical: true, grow: -1, min: 40, max: 700 });
makeSplitter('#split-tools', '--tools-width', { target: '#tools', grow: -1, min: 240, max: 1000 });
makeSplitter('#split-analyzer', '--analyzer-height', { target: '#analyzer', vertical: true, grow: -1, min: 80, max: 600 });

const NAMEABLE = ['switch', 'button', 'led', 'clock', 'probe', 'pot', 'note', 'frame'];

function boardMenu(x: number, y: number, hit?: string): void {
  const at = toWorld({ clientX: x, clientY: y });
  const part = hit ? findPart(hit) : undefined;
  const locked = readOnly();
  const items: MenuItem[] = [];
  if (part) {
    const inner = chipId(part.type);
    if (inner && store.resolve(inner)) items.push({ label: t('enterChip'), run: () => {
      enterChip(part.id, inner);
      render();
    } });
    const screens = inner ? screensInside(part) : [];
    if (screens.length) {
      const shown = screensShown(part).map((s) => s.path);
      const show = (paths: string[]) => () => {
        remember();
        // In the order they have inside, whatever the order they were chosen in.
        part.screens = screens.map((s) => s.path).filter((path) => paths.includes(path));
        changed();
      };
      items.push({
        label: t('screensAbove'),
        disabled: locked,
        items: [
          ...screens.map(({ path, name }) => ({ label: name, checked: shown.includes(path), run: show(shown.includes(path) ? shown.filter((p) => p !== path) : [...shown, path]) })),
          'separator' as const,
          { label: t('screensAll'), run: show(screens.map((s) => s.path)) },
          { label: t('screensNone'), run: show([]) },
        ],
      });
    }
    if (modelOf(part.type)) {
      items.push(
        { label: t('editCode'), run: () => { coding = part.id; codeTab = codeFull = false; render(); fit(); render(); } },
        { label: t('editCodeTab'), run: () => editCodeInTab(part.id) },
      );
    }
    if (NAMEABLE.includes(part.type) && !locked) items.push({ label: t('rename'), run: () => { $<HTMLInputElement>('#label').focus(); $<HTMLInputElement>('#label').select(); } });
    if (part.type === 'keypad' && !locked) items.push({ label: t('panelEdit'), run: () => editPanel(part.id) });
    if (part.type === 'note' && !locked) {
      items.push(
        { label: t('pointAt'), run: () => { pointing = part.id; notify(t('pointHint')); } },
        { label: t('removeArrow'), disabled: !part.target, run: () => { remember(); delete part.target; changed(); } },
      );
    }
    if (selected.size > 1 && !locked) {
      items.push({
        label: t('alignMenu'),
        items: [
          { label: t('alignLeft'), run: () => alignSelected('left') },
          { label: t('alignRight'), run: () => alignSelected('right') },
          { label: t('alignTop'), run: () => alignSelected('top') },
          { label: t('alignBottom'), run: () => alignSelected('bottom') },
          'separator',
          { label: t('spread'), run: () => alignSelected('spread') },
        ],
      });
    }
    items.push(
      'separator',
      { label: t('busConnect'), disabled: locked || selected.size !== 2, run: connectBus },
      { label: t('chipFromSelection'), disabled: locked, run: chipFromSelection },
      { label: t('frameSelection'), disabled: locked, run: frameSelected },
      { label: t('selectSeveral'), checked: multi, run: toggleMulti },
      { label: t('duplicate'), hint: 'Ctrl+D', disabled: locked, run: duplicateSelected },
      { label: t('copy'), hint: 'Ctrl+C', run: copySelected },
      { label: t('cut'), hint: 'Ctrl+X', disabled: locked, run: cutSelected },
      { label: t('delete'), hint: 'Del', disabled: locked, run: removeSelected },
    );
  } else if (hit) {
    const wire = shownCircuit().wires.find((w) => w.id === hit);
    const chosen = shownCircuit().wires.filter((w) => selected.has(w.id));
    const group = wire?.bus ? busGroups(shownCircuit()).get(busKey(wire)) : undefined;
    items.push(
      { label: t('insertGate'), disabled: locked || !!group, items: GATES.map((type) => ({ label: partName(type), run: () => insertGate(hit, type) })) },
    );
    if (group) {
      items.push(
        { label: t('busRename'), disabled: locked, run: () => renameBus(group) },
        { label: t('busUngroup'), disabled: locked, run: () => setBus(group, undefined) },
      );
    } else if (canGroup(chosen) && !locked) {
      items.push({ label: t('busGroup'), run: () => renameBus(chosen) });
    }
    items.push(
      'separator',
      { label: t('delete'), hint: 'Del', disabled: locked, run: removeSelected },
    );
  } else {
    items.push(
      { label: t('addPart'), disabled: locked, items: addMenu(at) },
      { label: t('pasteHere'), hint: 'Ctrl+V', disabled: locked || !clipboard, run: () => paste(at) },
      'separator',
      { label: t('selectAll'), hint: 'Ctrl+A', run: () => { selected = new Set(shownCircuit().parts.map((p) => p.id)); render(); } },
      { label: t('selectSeveral'), checked: multi, run: toggleMulti },
      { label: t('fit'), run: () => { fit(); render(); } },
      'separator',
      { label: t('undo'), hint: 'Ctrl+Z', disabled: locked || !history.length, run: undo },
      { label: t('redo'), hint: 'Ctrl+Y', disabled: locked || !future.length, run: redo },
    );
  }
  showMenu(x, y, items);
}

board.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    // Over a potentiometer, the wheel turns it instead of zooming.
    const over = (event.target as Element).closest<SVGElement>('[data-part]')?.dataset.part;
    const pot = over ? findPart(over) : undefined;
    if (pot?.type === 'pot' && !readOnly()) return turn(pot, (pot.value ?? 512) - Math.sign(event.deltaY) * 32);
    // The same over a rotary encoder: a notch of the wheel is a detent (down is clockwise).
    if (pot?.type === 'encoder' && !readOnly()) {
      sim.turn(pot.id, event.deltaY > 0 ? 1 : -1);
      return render();
    }
    const before = toWorld(event);
    view.zoom = Math.min(3, Math.max(0.2, view.zoom * Math.exp(-event.deltaY * 0.0015)));
    const after = toWorld(event);
    view.x += (after.x - before.x) * view.zoom;
    view.y += (after.y - before.y) * view.zoom;
    render();
  },
  { passive: false },
);

// ---------------------------------------------------------------- panels

const palette = $('#palette');
let cascade = 0;

function showExtensions(): void {
  openExtensions(chipsChanged);
}
$('#extensions').addEventListener('click', showExtensions);

const filterBox = $<HTMLInputElement>('#filter');
let filtering = false;

/** Shows only the entries that match the filter, with their lists opened; an empty filter restores the panel. */
function applyFilter(): void {
  const query = filterBox.value.trim().toLowerCase();
  if (!query) {
    if (filtering) {
      filtering = false;
      renderPalette();
    }
    return;
  }
  filtering = true;
  for (const row of palette.querySelectorAll<HTMLElement>('li')) row.hidden = !row.textContent!.toLowerCase().includes(query);
  for (const list of [...palette.querySelectorAll<HTMLDetailsElement>('details')].reverse()) {
    const any = list.querySelector('li:not([hidden]), details:not([hidden])');
    list.hidden = !any;
    if (any) list.open = true;
  }
}
filterBox.addEventListener('input', applyFilter);

// The toggle event does not bubble, so it is caught on the way down.
palette.addEventListener(
  'toggle',
  (event) => {
    // Lists opened by the filter are not the user's choice.
    if (filtering) return;
    const list = event.target as HTMLDetailsElement;
    const id = list.dataset.group!;
    if (list.open) closedGroups.delete(id);
    else closedGroups.add(id);
    store.safeSet(CLOSED_KEY, JSON.stringify([...closedGroups]));
  },
  true,
);

palette.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  // Typing a name inside a heading must not fold the list.
  if (target.matches('input.inline')) return event.preventDefault();
  // After a click with the mouse the board has the keys again; with the keyboard (no pointer) they stay in the panel.
  if (event.detail > 0) target.closest<HTMLElement>('summary, button')?.blur();
  const button = target.closest('button');
  if (!button) return;
  const { newFolder, rename, remove } = button.dataset;
  if (newFolder !== undefined || rename || remove) {
    // A button in a heading must not fold the list.
    event.preventDefault();
    if (remove) {
      store.changeFolder(remove);
      renderPalette();
    } else startEditing(rename ? { kind: 'folder', name: rename } : { kind: 'new-folder' });
    return;
  }
  const { type, open: toOpen, place: toPlace, delete: toDelete } = button.dataset;
  const example = type ? chipId(type as Part['type']) : undefined;
  if (toOpen) openChip(toOpen);
  else if (toPlace) placeFromPanel(`chip:${toPlace}`);
  else if (example && !store.isOwn(example)) openChip(example);
  else if (toDelete) removeChip(toDelete);
  else if (type) placeFromPanel(type as Part['type']);
});

/**
 * Whether an entry of the panel makes sense as a part of another circuit. An example with a board (an Arduino with its button and its
 * light) or that takes nothing from outside (a clock that runs by itself) is only for looking at; the ones made of gates are pieces of
 * bigger circuits. The circuits of the user and of the packs they installed are theirs to place.
 */
function placeable(type: string): boolean {
  const inner = chipId(type as Part['type']);
  if (inner === undefined || store.isOwn(inner)) return true;
  const pins = pinsOf({ id: '', type: type as Part['type'], x: 0, y: 0 }, store.resolve);
  const example = EXAMPLES.find((e) => e.id === inner);
  if (!example) return pins.inputs.length + pins.outputs.length > 0;
  return pins.inputs.length > 0 && !example.circuit.parts.some((p) => modelOf(p.type));
}

/** Adds a part at the centre of the board. */
function placeFromPanel(type: Part['type']): void {
  const box = board.getBoundingClientRect();
  const offset = (cascade++ % 6) * GRID;
  const center = toWorld({ clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 });
  addPart(type, { x: center.x + offset, y: center.y + offset });
}

palette.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  const target = event.target as HTMLElement;
  if (target.matches('input.inline')) return;
  const type = target.closest<HTMLElement>('[data-type]')?.dataset.type as Part['type'] | undefined;
  const folder = target.closest<HTMLElement>('[data-folder]');
  const inner = type ? chipId(type) : null;
  const items: MenuItem[] = [];
  if (type) {
    if (placeable(type)) items.push({ label: t('addToBoard'), run: () => placeFromPanel(type) });
    items.push({ label: t(store.favourites.includes(type) ? 'unfavourite' : 'favourite'), run: () => (store.toggleFavourite(type), renderPalette()) });
    if (inner) items.push({ label: t('openInTab'), run: () => openChip(inner) });
    if (inner && store.isOwn(inner)) {
      const current = store.library.find((c) => c.id === inner)?.folder;
      const targets = ['', ...store.folders()].filter((name) => (name || undefined) !== current);
      items.push(
        'separator',
        { label: t('rename'), run: () => startEditing({ kind: 'chip', id: inner }) },
        { label: t('moveTo'), items: targets.map((name) => ({ label: name || t('noFolder'), run: () => (store.moveChip(inner, name || undefined), renderPalette()) })) },
        { label: t('delete'), run: () => removeChip(inner) },
      );
    }
  } else if (folder && folder.dataset.folder) {
    const name = folder.dataset.folder;
    items.push(
      { label: t('rename'), run: () => startEditing({ kind: 'folder', name }) },
      { label: t('newFolderInside'), run: () => startEditing({ kind: 'new-folder', parent: name }) },
      { label: t('deleteFolder'), run: () => (store.changeFolder(name), renderPalette()) },
    );
  } else if (target.closest('[data-group="mine"]') || !target.closest('[data-group]')) {
    items.push(
      { label: t('newCircuit'), run: () => open(blank()) },
      { label: t('newFolder'), run: () => startEditing({ kind: 'new-folder' }) },
    );
  }
  if (items.length) showMenu(event.clientX, event.clientY, items);
});

/** Headings and entries of the panel that can be reached now (not inside a closed or filtered-out list). */
function panelStops(): HTMLElement[] {
  return [...palette.querySelectorAll<HTMLElement>('summary, button.item')].filter((el) => el.offsetParent !== null);
}

/** Arrows move through the panel; Right and Left open and close lists, or go to the heading that holds the entry. */
function panelKey(event: KeyboardEvent, target: HTMLElement): void {
  const stops = panelStops();
  const here = stops.indexOf(target.closest<HTMLElement>('summary, button.item')!);
  if (here < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
  const go = (i: number) => {
    event.preventDefault();
    stops[Math.max(0, Math.min(stops.length - 1, i))]?.focus();
  };
  const list = target.closest('summary')?.parentElement as HTMLDetailsElement | null | undefined;
  if (event.key === 'ArrowDown') go(here + 1);
  else if (event.key === 'ArrowUp') go(here - 1);
  else if (event.key === 'Home') go(0);
  else if (event.key === 'End') go(stops.length - 1);
  else if (event.key === 'ArrowRight' && list && !list.open) {
    event.preventDefault();
    list.open = true;
  } else if (event.key === 'ArrowRight' && list) go(here + 1);
  else if (event.key === 'ArrowLeft' && list?.open) {
    event.preventDefault();
    list.open = false;
  } else if (event.key === 'ArrowLeft') {
    // From an entry or a closed list: up to the heading of the list that holds it.
    const holding = (list ? list.parentElement : target)?.closest('details');
    const heading = holding?.querySelector<HTMLElement>(':scope > summary');
    if (heading) {
      event.preventDefault();
      heading.focus();
    }
  }
}

// From the filter box, Down goes into the panel.
filterBox.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowDown') return;
  event.preventDefault();
  panelStops()[0]?.focus();
});

palette.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement;
  if (!target.matches('input.inline')) {
    // The buttons inside a heading (rename, remove) keep their own keys.
    if (target.matches('summary, button.item')) panelKey(event, target);
    return;
  }
  if (event.key === 'Enter') finishEditing((event.target as HTMLInputElement).value);
  else if (event.key === 'Escape') finishEditing(null);
  event.stopPropagation();
});
palette.addEventListener('focusout', (event) => {
  if (editing && (event.target as HTMLElement).matches('input.inline')) finishEditing((event.target as HTMLInputElement).value);
});

palette.addEventListener('dragstart', (event) => {
  const type = (event.target as HTMLElement).dataset.type;
  if (type) event.dataTransfer?.setData('text/plain', type);
});
/** The folder under the pointer, and the chip being dragged, when it is one of ours. */
function folderDrop(event: DragEvent): HTMLElement | null {
  return event.dataTransfer?.types.includes('text/plain') ? (event.target as HTMLElement).closest<HTMLElement>('[data-folder]') : null;
}
palette.addEventListener('dragover', (event) => {
  if (folderDrop(event)) event.preventDefault();
});
palette.addEventListener('drop', (event) => {
  const target = folderDrop(event);
  const id = chipId((event.dataTransfer?.getData('text/plain') ?? '') as Part['type']);
  if (!target || !id || !store.isOwn(id)) return;
  event.preventDefault();
  store.moveChip(id, target.dataset.folder || undefined);
  renderPalette();
});

board.addEventListener('dragover', (event) => event.preventDefault());
board.addEventListener('drop', (event) => {
  event.preventDefault();
  const type = event.dataTransfer?.getData('text/plain') ?? '';
  const inner = chipId(type as Part['type']);
  if ((BUILTINS as string[]).includes(type) || (inner && store.resolve(inner) && placeable(type))) addPart(type as Part['type'], toWorld(event));
});

$('#crumbs').addEventListener('click', (event) => {
  const depth = (event.target as HTMLElement).dataset.depth;
  if (depth === undefined) return;
  releaseKeys();
  inside = inside.slice(0, Number(depth));
  coding = null;
  selected.clear();
  fit();
  render();
});

// The field of a button takes the next key that is pressed as its key.
const keyInput = $<HTMLInputElement>('#key');
keyInput.addEventListener('keydown', (event) => {
  const part = selected.size === 1 ? findPart([...selected][0]) : undefined;
  if (part?.type !== 'button' || readOnly() || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'Escape') return keyInput.blur();
  const removes = event.key === 'Delete' || event.key === 'Backspace';
  const name = keyName(event.key);
  if (!removes && name === null) return;
  event.preventDefault();
  setKeys(part, removes ? [] : [name]);
  keyInput.blur();
});
for (const type of ['focus', 'blur']) keyInput.addEventListener(type, () => renderInspector());
$<HTMLInputElement>('#keys').addEventListener('change', (event) => {
  const part = selected.size === 1 ? findPart([...selected][0]) : undefined;
  if (part?.type === 'keypad' && !readOnly()) setKeys(part, keysOf((event.target as HTMLInputElement).value));
});
$<HTMLInputElement>('#keys').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === 'Escape') (event.target as HTMLInputElement).blur();
});
/** The window that designs the keys of a keypad. */
function editPanel(id: string): void {
  const part = findPart(id);
  if (part?.type !== 'keypad' || readOnly()) return;
  openPanelEditor(part, (panel, keys) => {
    const now = findPart(id);
    if (now?.type !== 'keypad' || readOnly()) return;
    releaseKeys();
    remember();
    now.keys = cleanKeys(keys, now.type);
    if (panel) now.panel = panel;
    else delete now.panel;
    changed();
  });
}
$('#panel-edit').addEventListener('click', () => selected.size === 1 && editPanel([...selected][0]));
function setKeys(part: Part, keys: unknown[]): void {
  releaseKeys();
  remember();
  part.keys = cleanKeys(keys, part.type);
  changed();
}

$<HTMLInputElement>('#delay').addEventListener('change', (event) => {
  const gates = selectedGates();
  if (!gates.length) return;
  const text = (event.target as HTMLInputElement).value.trim();
  remember();
  for (const gate of gates) gate.delay = text === '' ? undefined : Math.max(0, Number(text) || 0);
  changed();
});

$<HTMLSelectElement>('#rows').addEventListener('change', (event) => {
  const part = selected.size === 1 ? findPart([...selected][0]) : undefined;
  if ((part?.type !== 'oled' && part?.type !== 'oledspi') || readOnly()) return;
  remember();
  const size = (event.target as HTMLSelectElement).value;
  part.rows = size === '32' ? 32 : size === '48' ? 48 : undefined;
  part.controller = size === 'sh1106' || size === 'ssd1309' || size === 'ssd1305' ? size : undefined;
  changed();
});

$<HTMLSelectElement>('#address').addEventListener('change', (event) => {
  const part = selected.size === 1 ? findPart([...selected][0]) : undefined;
  if (part?.type !== 'oled' || readOnly()) return;
  remember();
  part.address = (event.target as HTMLSelectElement).value === '61' ? 0x3d : undefined;
  changed();
});

$<HTMLInputElement>('#freq').addEventListener('change', (event) => {
  const part = selected.size === 1 ? findPart([...selected][0]) : undefined;
  const hertz = Number((event.target as HTMLInputElement).value);
  if (part?.type !== 'clock' || readOnly() || !(hertz > 0)) return;
  remember();
  part.freq = Math.min(hertz, 1000);
  // A frequency chosen by hand is kept, also when the circuit cannot follow it.
  delete part.paced;
  changed();
});

$<HTMLInputElement>('#label').addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  const part = findPart(input.dataset.of ?? '');
  if (!part || readOnly()) return;
  remember();
  part.label = input.value.trim() || undefined;
  changed();
});

$<HTMLSelectElement>('#program').addEventListener('change', (event) => {
  const part = selectedBoard();
  if (part && !readOnly()) setProgram(part, (event.target as HTMLSelectElement).value);
});
$('#code-place').addEventListener('click', () => {
  codeTab = !codeTab;
  codeFull = codeTab;
  render();
  fit();
  render();
});
$('#edit-code').addEventListener('click', () => {
  coding = selectedBoard()?.id ?? null;
  $('#compile-output').textContent = '';
  render();
  fit();
  render();
});
$('#close-code').addEventListener('click', () => {
  coding = null;
  codeTab = codeFull = false;
  render();
  fit();
  render();
});
$('#compile').addEventListener('click', compileCode);
$('#serial-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $<HTMLInputElement>('#serial-input');
  if (coding) sim.send(pathOf(coding), input.value + ENDINGS[ending.value as keyof typeof ENDINGS]);
  input.value = '';
});
/** Repaints the colours under the textarea and keeps them scrolled with it. */
function paintCode(): void {
  const source = $<HTMLTextAreaElement>('#source');
  const shown = $('#highlight');
  shown.innerHTML = highlight(source.value) + '\n';
  paintMarks();
  paintedCode = codeShown();
}

/** What the colours, numbers and marks of the code editor were last painted for: a render that finds all of it the same leaves them alone. */
interface CodeShown {
  of: string | undefined;
  text: string;
  language: string;
  panel: boolean;
  find: string | null;
  /** The line the board is stopped at and its breakpoints. */
  debug: string;
}
let paintedCode: CodeShown | undefined;
const codeShown = (): CodeShown => ({
  of: $('#source').dataset.of,
  text: $<HTMLTextAreaElement>('#source').value,
  language,
  panel: !$('#code-panel').hidden,
  find: $('#find-bar').hidden ? null : $<HTMLInputElement>('#find-input').value,
  debug: coding ? `${stoppedLine()} ${[...breaksOf(pathOf(coding))].join()}` : '',
});
const sameCode = (a: CodeShown, b: CodeShown) => a.of === b.of && a.text === b.text && a.language === b.language && a.panel === b.panel && a.find === b.find && a.debug === b.debug;

/** The lines the compiler complained about, and the board they belong to (the marks go when the text changes). */
let issues: { of: string; list: CompileIssue[] } = { of: '', list: [] };

function markIssues(of: string, list: CompileIssue[]): void {
  issues = { of, list };
  paintMarks();
  const source = $<HTMLTextAreaElement>('#source');
  // Bring the first complaint into view.
  if (list.length && source.dataset.of === of) {
    const top = (list[0].line - 1) * 18;
    if (top < source.scrollTop || top > source.scrollTop + source.clientHeight - 40) source.scrollTop = Math.max(0, top - 36);
  }
}

/** Width of a character of the editor's font, in pixels. */
function charWidth(): number {
  const ruler = $('#ruler');
  if (!ruler.textContent) ruler.textContent = 'x'.repeat(100);
  return ruler.getBoundingClientRect().width / 100 || 7.2;
}

/** Line numbers, error lines and search matches, laid over the text and kept in step with its scrolling. */
function paintMarks(): void {
  const source = $<HTMLTextAreaElement>('#source');
  const text = source.value;
  const count = text.split('\n').length;
  const bad = new Set(issues.of === source.dataset.of ? issues.list.map((i) => i.line) : []);
  const gutter = $('#gutter');
  const digits = Math.max(2, String(count).length);
  gutter.parentElement!.style.setProperty('--gutter', `${digits * 7.4 + 22}px`);
  const stops = coding ? breaksOf(pathOf(coding)) : new Set<number>();
  let numbers = '';
  for (let n = 1; n <= count; n++) numbers += (stops.has(n) || bad.has(n) ? `<span class="${stops.has(n) ? 'bp' : 'err'}">${n}</span>` : String(n)) + '\n';
  if (gutter.dataset.shown !== numbers) {
    gutter.dataset.shown = numbers;
    gutter.innerHTML = numbers;
  }
  const shown = $('#highlight');
  shown.scrollTop = source.scrollTop;
  shown.scrollLeft = source.scrollLeft;
  gutter.scrollTop = source.scrollTop;
  let marks = '';
  const now = stoppedLine();
  if (now !== null) marks += `<div class="mark-line now" style="top:${8 + (now - 1) * 18 - source.scrollTop}px"></div>`;
  const message = new Map(issues.list.map((i) => [i.line, i.message]));
  for (const line of bad) marks += `<div class="mark-line" style="top:${8 + (line - 1) * 18 - source.scrollTop}px" title="${message.get(line)!.replace(/[&<>"]/g, '')}"></div>`;
  const found = findAll(text, $<HTMLInputElement>('#find-input').value);
  const length = $<HTMLInputElement>('#find-input').value.length;
  const bar = !$('#find-bar').hidden;
  if (bar) {
    const cw = charWidth();
    const left = source.getBoundingClientRect().width ? parseFloat(getComputedStyle(source).paddingLeft) : 0;
    for (const at of found) {
      const { line, column } = lineOf(text, at);
      const current = at === source.selectionStart && at + length === source.selectionEnd;
      marks += `<div class="mark-find${current ? ' current' : ''}" style="top:${8 + line * 18 - source.scrollTop}px;left:${left + column * cw - source.scrollLeft}px;width:${length * cw}px"></div>`;
    }
  }
  $('#marks').innerHTML = marks;
  if (bar) {
    const query = $<HTMLInputElement>('#find-input').value;
    const index = found.findIndex((at) => at === source.selectionStart && at + length === source.selectionEnd);
    $('#find-count').textContent = !query ? '' : found.length ? (index >= 0 ? t('findCount', { n: index + 1, total: found.length }) : String(found.length)) : t('findNone');
  }
}
$<HTMLTextAreaElement>('#source').addEventListener('scroll', paintMarks);
// The text covers the line numbers: a press on them is a press at its left edge.
const overNumbers = (event: MouseEvent) => event.clientX - $('#source').getBoundingClientRect().left < $('#gutter').offsetWidth;
const lineUnder = (event: MouseEvent) => {
  const source = $<HTMLTextAreaElement>('#source');
  return Math.floor((event.clientY - source.getBoundingClientRect().top + source.scrollTop - 8) / 18) + 1;
};
/** Over the numbers, a dot shows that a press puts a breakpoint there. */
function showBreakHere(event?: MouseEvent): void {
  const source = $<HTMLTextAreaElement>('#source');
  const over = !!event && overNumbers(event);
  const line = over ? lineUnder(event!) : 0;
  const shown = over && line >= 1 && line <= source.value.split('\n').length && !!coding && !!sim.debugger(pathOf(coding));
  source.style.cursor = over ? 'pointer' : '';
  source.title = shown ? t('debugBreakHere') : '';
  const dot = $('#break-here');
  dot.hidden = !shown;
  if (shown) dot.style.top = `${8 + (line - 1) * 18 + 5 - source.scrollTop}px`;
}
$('#source').addEventListener('mousemove', showBreakHere);
$('#source').addEventListener('mouseleave', () => showBreakHere());
$('#source').addEventListener('scroll', () => showBreakHere());
$('#debug-break').addEventListener('click', () => breakAtCaret());
$('#source').addEventListener('mousedown', (event) => {
  if (event.button !== 0 || !overNumbers(event)) return;
  event.preventDefault();
  const source = $<HTMLTextAreaElement>('#source');
  const line = lineUnder(event);
  if (line >= 1 && line <= source.value.split('\n').length) toggleBreak(line);
});

// ---- find and replace (Ctrl+F in the editor)
const findInput = $<HTMLInputElement>('#find-input');
const replaceInput = $<HTMLInputElement>('#replace-input');

function openFind(): void {
  const source = $<HTMLTextAreaElement>('#source');
  $('#find-bar').hidden = false;
  const picked = source.value.slice(source.selectionStart, source.selectionEnd);
  if (picked && !picked.includes('\n')) findInput.value = picked;
  for (const id of ['#replace-input', '#replace-one', '#replace-all']) $(id).hidden = source.readOnly;
  findInput.focus();
  findInput.select();
  paintMarks();
}

function closeFind(): void {
  $('#find-bar').hidden = true;
  $<HTMLTextAreaElement>('#source').focus();
  paintMarks();
}

/** Selects the next (1) or previous (-1) match from the caret, or (0) the one at or after it, and brings it into view. */
function goToMatch(step: -1 | 0 | 1): void {
  const source = $<HTMLTextAreaElement>('#source');
  const found = findAll(source.value, findInput.value);
  if (found.length) {
    const length = findInput.value.length;
    const from = source.selectionStart;
    const to = source.selectionEnd;
    const next =
      step === 1 ? found.find((at) => at >= to && !(at === from && at + length === to)) ?? found[0]
      : step === -1 ? [...found].reverse().find((at) => at < from) ?? found[found.length - 1]
      : found.find((at) => at >= from) ?? found[0];
    source.setSelectionRange(next, next + length);
    const { line, column } = lineOf(source.value, next);
    const y = line * 18;
    if (y < source.scrollTop || y > source.scrollTop + source.clientHeight - 50) source.scrollTop = Math.max(0, y - source.clientHeight / 2);
    const x = parseFloat(getComputedStyle(source).paddingLeft) + column * charWidth();
    if (x < source.scrollLeft || x > source.scrollLeft + source.clientWidth - 40) source.scrollLeft = Math.max(0, x - source.clientWidth / 2);
  }
  paintMarks();
}

function replaceMatches(all: boolean): void {
  const source = $<HTMLTextAreaElement>('#source');
  if (source.readOnly || !findInput.value) return;
  const length = findInput.value.length;
  const isMatch = source.value.slice(source.selectionStart, source.selectionEnd).toLowerCase() === findInput.value.toLowerCase();
  if (all) {
    const found = findAll(source.value, findInput.value);
    if (!found.length) return;
    let text = '';
    let last = 0;
    for (const at of found) {
      text += source.value.slice(last, at) + replaceInput.value;
      last = at + length;
    }
    source.value = text + source.value.slice(last);
    source.setSelectionRange(0, 0);
  } else if (isMatch) {
    source.setRangeText(replaceInput.value, source.selectionStart, source.selectionEnd, 'end');
  } else {
    goToMatch(0);
    return;
  }
  source.dispatchEvent(new Event('input'));
  if (!all) goToMatch(0);
}

findInput.addEventListener('input', () => goToMatch(0));
for (const input of [findInput, replaceInput]) {
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeFind();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (input === replaceInput) replaceMatches(false);
      else goToMatch(event.shiftKey ? -1 : 1);
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      findInput.select();
    }
  });
}
$('#find-next').addEventListener('click', () => goToMatch(1));
$('#find-prev').addEventListener('click', () => goToMatch(-1));
$('#replace-one').addEventListener('click', () => replaceMatches(false));
$('#replace-all').addEventListener('click', () => replaceMatches(true));
$('#find-close').addEventListener('click', closeFind);
$<HTMLTextAreaElement>('#source').addEventListener('input', (event) => {
  issues = { of: '', list: [] };
  const part = codingPart();
  const text = event.target as HTMLTextAreaElement;
  if (part && !readOnly()) {
    if (paintedCode?.of === part.id) moveBreaks(paintedCode.text, text.value, text.selectionStart);
    if (part.debug) {
      // The program that runs is no longer the one on screen: its lines mean nothing until it is compiled again.
      sim.debugger(pathOf(part.id))?.setBreakpoints([]);
      sim.resume();
      part.debug = undefined;
      renderDebug();
    }
  }
  paintCode();
  if (!part || readOnly()) return;
  part.source = (event.target as HTMLTextAreaElement).value;
  doc.dirty = true;
  saveDraft();
});
$<HTMLTextAreaElement>('#source').addEventListener('keydown', (event) => {
  const source = event.target as HTMLTextAreaElement;
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f') {
    event.preventDefault();
    openFind();
  } else if (event.key === 'Tab') {
    event.preventDefault();
    const { selectionStart: from, selectionEnd: to } = source;
    if (source.readOnly) return;
    if (event.shiftKey || source.value.slice(from, to).includes('\n')) {
      // Several lines (or Shift+Tab) move whole lines one level.
      const moved = shiftLines(source.value, from, to, event.shiftKey);
      source.value = moved.text;
      source.setSelectionRange(moved.from, moved.to);
    } else source.setRangeText('  ', from, to, 'end');
    source.dispatchEvent(new Event('input'));
  } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    compileCode();
  } else if (event.key === 'Enter' && !event.shiftKey && !event.altKey && source.selectionStart === source.selectionEnd) {
    // A new line keeps the indentation of the one above, and goes one level deeper after an opening brace.
    event.preventDefault();
    const before = source.value.slice(0, source.selectionStart);
    const line = before.slice(before.lastIndexOf('\n') + 1);
    const indent = /^[ \t]*/.exec(line)![0] + (/\{\s*$/.test(line) ? '  ' : '');
    source.setRangeText('\n' + indent, source.selectionStart, source.selectionEnd, 'end');
    source.dispatchEvent(new Event('input'));
  }
});

$('#reset-board').addEventListener('click', () => {
  const part = selectedBoard();
  if (!part || readOnly()) return;
  // The chip starts again with the program it has and its EEPROM goes back to FF (the simulator does it, not an edit of the board).
  if (sim.resetBoard(pathOf(part.id))) {
    glow.clear();
    render();
    notify(t('boardReset'));
  }
});
$('#load-hex').addEventListener('click', () => $<HTMLInputElement>('#hex-file').click());
$<HTMLInputElement>('#hex-file').addEventListener('change', async (event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  const part = selectedBoard();
  if (!file || !part) return;
  try {
    // A flash image (.bin) for the Pico, or an Intel .hex for the AVR chips.
    const code = file.name.toLowerCase().endsWith('.bin') ? wordsOf(new Uint8Array(await file.arrayBuffer())) : parseHex(await file.text());
    // A program larger than the flash of the chip is refused, not cut.
    checkProgram(part.type, code);
    setProgram(part, 'custom', code);
  } catch (error) {
    notify(t('hexFailed', { error: programErrorText(error) }), 'error');
  }
  input.value = '';
});

function turn(part: Part, value: number): void {
  part.value = Math.max(0, Math.min(1023, Math.round(value)));
  sim.setLevel(part.id, part.value);
  saveDraft();
  record();
  render();
}

$<HTMLInputElement>('#knob').addEventListener('input', (event) => {
  const part = selected.size === 1 ? findPart([...selected][0]) : undefined;
  if (part?.type === 'pot' && !readOnly()) turn(part, Number((event.target as HTMLInputElement).value));
});

$('#tabs').addEventListener('click', (event) => {
  const { tab, close, closeCode, code } = (event.target as HTMLElement).dataset;
  if (close !== undefined) closeTab(Number(close));
  else if (closeCode !== undefined) closeCodeTab(Number(closeCode));
  else if (tab === 'new') open(blank());
  else if (tab !== undefined) {
    if (Number(tab) !== active) switchTo(tabs[Number(tab)]);
    // The board and its code are two tabs over the same circuit.
    if (codeTab) {
      codeFull = code !== undefined;
      render();
    }
  }
});
// Middle click closes a tab, instead of starting the browser's autoscroll.
$('#tabs').addEventListener('mousedown', (event) => {
  if (event.button === 1) event.preventDefault();
});
$('#tabs').addEventListener('auxclick', (event) => {
  const tab = (event.target as HTMLElement).closest<HTMLElement>('[data-index]');
  if (event.button !== 1 || !tab) return;
  if (tab.dataset.code) closeCodeTab(Number(tab.dataset.index));
  else closeTab(Number(tab.dataset.index));
});
$('#tabs').addEventListener('contextmenu', (event) => {
  event.preventDefault();
  const index = Number((event.target as HTMLElement).closest<HTMLElement>('[data-index]')?.dataset.index ?? -1);
  if (index < 0) return showMenu(event.clientX, event.clientY, [{ label: t('newCircuit'), run: () => open(blank()) }]);
  const tab = tabs[index];
  const it = index === active ? doc : tab.doc;
  showMenu(event.clientX, event.clientY, [
    { label: t('close'), run: () => closeTab(index) },
    { label: t('closeOthers'), disabled: tabs.length < 2, run: () => closeOthers(index, 'others') },
    { label: t('closeRight'), disabled: index === tabs.length - 1, run: () => closeOthers(index, 'right') },
    'separator',
    { label: t('keepOpen'), disabled: !it.preview, run: () => keepOpen(index) },
    { label: t('duplicateTab'), run: () => duplicateTab(index) },
  ]);
});
// Tabs can be dragged to a new place.
let draggingTab = -1;
/** Where a dragged tab would land: before or after the tab under the pointer. */
function tabSlot(event: DragEvent): { index: number; after: boolean; element: HTMLElement } | null {
  const element = (event.target as HTMLElement).closest<HTMLElement>('[data-index]');
  if (draggingTab < 0 || !element) return null;
  const box = element.getBoundingClientRect();
  // The tab of the code stays next to its board, so it only has an "after".
  return { index: Number(element.dataset.index), after: !!element.dataset.code || event.clientX > box.left + box.width / 2, element };
}
$('#tabs').addEventListener('dragstart', (event) => {
  const tab = (event.target as HTMLElement).closest<HTMLElement>('[data-index]');
  if (!tab || tab.dataset.code) return;
  draggingTab = Number(tab.dataset.index);
  event.dataTransfer?.setData('application/x-micro-tab', String(draggingTab));
  tab.classList.add('dragging');
});
$('#tabs').addEventListener('dragover', (event) => {
  const slot = tabSlot(event);
  if (!slot) return;
  event.preventDefault();
  for (const element of $('#tabs').querySelectorAll('.drop-before, .drop-after')) element.classList.remove('drop-before', 'drop-after');
  slot.element.classList.add(slot.after ? 'drop-after' : 'drop-before');
});
$('#tabs').addEventListener('drop', (event) => {
  const slot = tabSlot(event);
  if (!slot) return;
  event.preventDefault();
  const from = draggingTab;
  draggingTab = -1;
  let to = slot.index + (slot.after ? 1 : 0);
  if (from < to) to--;
  if (to === from) return renderTabs();
  stash();
  const current = tabs[active];
  tabs.splice(to, 0, ...tabs.splice(from, 1));
  active = tabs.indexOf(current);
  saveDraft();
  renderTabs();
});
$('#tabs').addEventListener('dragend', () => {
  draggingTab = -1;
  renderTabs();
});
$('#tabs').addEventListener('dblclick', (event) => {
  if ((event.target as HTMLElement).dataset.tab === undefined || !doc.preview) return;
  doc.preview = false;
  saveDraft();
  render();
});
$('#search').addEventListener('click', () => quickSearch(null));
$('#settings').addEventListener('click', (event) => {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const mark = (on: boolean, label: string) => (on ? `✓ ${label}` : `    ${label}`);
  showMenu(box.right - 200, box.bottom + 4, [
    {
      label: t('languageLabel'),
      items: [
        { label: mark(language === 'es', 'Español'), run: () => switchLanguage('es') },
        { label: mark(language === 'en', 'English'), run: () => switchLanguage('en') },
      ],
    },
    {
      label: t('themeLabel'),
      items: THEMES.map((it) => ({ label: mark(theme === it.id, t(it.label)), run: () => switchTheme(it.id) })),
    },
  ]);
});

/** The menu bar: what the program does lives here, and settings keep to how it looks. */
function topMenu(name: string): MenuItem[] {
  const locked = readOnly();
  const mark = (on: boolean, label: string) => (on ? `✓ ${label}` : `    ${label}`);
  if (name === 'file') {
    return [
      { label: t('newCircuit'), run: () => open(blank()) },
      'separator',
      { label: t('save'), hint: 'Ctrl+S', run: () => save(false) },
      { label: t('saveAs'), run: () => save(true) },
      'separator',
      { label: t('exportLibrary'), run: exportLibrary },
      { label: t('extExportMenu'), run: exportAsExtension },
      { label: t('importLibrary'), run: () => $('#file').click() },
    ];
  }
  if (name === 'edit') {
    return [
      { label: t('undo'), hint: 'Ctrl+Z', disabled: locked || !history.length, run: undo },
      { label: t('redo'), hint: 'Ctrl+Y', disabled: locked || !future.length, run: redo },
      'separator',
      { label: t('cut'), hint: 'Ctrl+X', disabled: locked || !selected.size, run: cutSelected },
      { label: t('copy'), hint: 'Ctrl+C', disabled: !selected.size, run: copySelected },
      { label: t('pasteHere'), hint: 'Ctrl+V', disabled: locked || !clipboard, run: () => paste() },
      { label: t('duplicate'), hint: 'Ctrl+D', disabled: locked || !selected.size, run: duplicateSelected },
      { label: t('delete'), hint: 'Del', disabled: locked || !selected.size, run: removeSelected },
      'separator',
      { label: t('selectAll'), hint: 'Ctrl+A', run: () => { selected = new Set(shownCircuit().parts.map((p) => p.id)); render(); } },
    ];
  }
  if (name === 'view') {
    return [
      { label: t('searchLabel'), hint: 'Ctrl+K', run: () => quickSearch(null) },
      { label: t('extensions'), hint: 'Ctrl+Shift+X', run: showExtensions },
      { label: t('challenges'), run: () => openChallenges(shownCircuit, (challenge) => {
        stash();
        open({ chipId: null, name: challenge.title[language], circuit: structuredClone(challenge.start!), dirty: true });
      }) },
      { label: t('fit'), run: () => { fit(); render(); } },
      { label: mark(split.on, t('splitView')), run: () => { split.toggle(); fit(); render(); } },
      'separator',
      { label: mark(!serialHidden, t('showSerial')), run: () => setSerialHidden(!serialHidden) },
      { label: mark(sound.soundOn(), t('soundMenu')), run: () => sound.setSound(!sound.soundOn()) },
    ];
  }
  if (name === 'sim') {
    return [
      { label: t(running ? 'pause' : 'play').replace(/^[▶⏸]\s*/, ''), run: togglePlay },
      { label: t('step'), run: stepOnce },
      'separator',
      {
        label: t('clockSpeed'),
        items: [0.25, 0.5, 1, 2, 5, 10].map((times) => ({
          label: mark(speed() === times, `×${times}`),
          run: () => {
            $<HTMLSelectElement>('#speed').value = String(times);
          },
        })),
      },
      {
        label: t('propagation'),
        items: [0, 5, 20, 100, 300].map((ms) => ({
          label: mark(gateDelay === ms, ms ? t('delayed', { ms }) : t('instant')),
          run: () => {
            gateDelay = ms;
            store.safeSet('micro-lab.gate-delay', String(ms));
            applyDelays();
            render();
          },
        })),
      },
      {
        label: t('wireDelay'),
        items: [0, 1, 5, 20, 100].map((ms) => ({
          label: mark(getWireDelay() === ms, ms ? t('wireDelayMs', { ms }) : t('noWireDelay')),
          run: () => {
            setWireDelay(ms);
            store.safeSet('micro-lab.wire-delay-ms', String(ms));
            // Wires are part of the circuit's structure: build it again, keeping what the memories hold.
            rebuildAll();
            render();
          },
        })),
      },
      {
        label: t('pulses'),
        checked: showPulses,
        run: () => {
          showPulses = !showPulses;
          store.safeSet('micro-lab.pulses', showPulses ? '1' : '0');
          pulses.clear();
          drawPulses();
          render();
        },
      },
      {
        label: t('variation'),
        items: [0, 0.1, 0.25, 0.5].map((fraction) => ({
          label: mark(variation === fraction, `${fraction * 100} %`),
          run: () => {
            variation = fraction;
            store.safeSet('micro-lab.gate-variation', String(fraction));
            applyDelays();
            render();
          },
        })),
      },
      {
        label: mark(byKind, t('delayByKind')),
        run: () => {
          byKind = !byKind;
          store.safeSet('micro-lab.gate-by-kind', byKind ? '1' : '0');
          applyDelays();
          render();
        },
      },
    ];
  }
  return [{ label: t('shortcuts'), hint: '?', run: showShortcuts }];
}

let openTop: string | null = null;
function openTopMenu(button: HTMLElement): void {
  const name = button.dataset.menuTop!;
  const box = button.getBoundingClientRect();
  showMenu(box.left, box.bottom + 2, topMenu(name), () => {
    button.classList.remove('open');
    if (openTop === name) openTop = null;
  });
  openTop = name;
  button.classList.add('open');
}
for (const button of document.querySelectorAll<HTMLElement>('[data-menu-top]')) {
  button.addEventListener('click', () => (openTop === button.dataset.menuTop ? closeMenu() : openTopMenu(button)));
  // With a menu open, moving over another title opens that one, as in VS Code.
  button.addEventListener('pointerenter', () => openTop && openTop !== button.dataset.menuTop && openTopMenu(button));
}
async function exportAsExtension(): Promise<void> {
  if (!store.library.length) return notify(t('nothingToExport'), 'error');
  const name = await promptText(t('extExportAsk'), '', t('extExport'), t('cancel'));
  if (!name) return;
  download(`${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pack'}.micro-lab-extension.json`, store.exportExtension(name, ''), 'application/json');
}

function exportLibrary(): void {
  download('logic-lab-library.json', store.exportLibrary(), 'application/json');
}
$<HTMLInputElement>('#file').addEventListener('change', async (event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const count = store.importLibrary(await file.text());
    prune(doc.circuit);
    rebuild();
    render();
    renderPalette();
    notify(t('imported', { count }));
  } catch (error) {
    notify(t('importFailed', { error: (error as Error).message }), 'error');
  }
  input.value = '';
});

/**
 * The focus was put where it is with the pointer. A click on an example of the panel or on a button of the bar leaves the focus there,
 * and the keys of the board that opens must work all the same; someone who moves with the keyboard keeps its keys.
 */
let focusByPointer = false;
window.addEventListener('pointerdown', () => (focusByPointer = true), true);

/** Whether letters play something on this board: a key pressed next to one of them must not add a part. */
const lettersTaken = () => shownCircuit().parts.some((part) => part.keys?.some((key) => /^\p{L}$/u.test(key)));

/** Holds down the buttons that have this key; false when no part of the board takes it. */
function pressKey(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || codeFull) return false;
  if (document.querySelector('dialog[open], .quick, [role=dialog], [role=alertdialog], [role=menu]')) return false;
  if (!focusByPointer && event.target instanceof HTMLElement && event.target.closest('#palette, button, summary, a[href], [role=button]')) return false;
  if (heldKeys.has(event.code)) return true;
  const parts = heldBy(shownCircuit().parts, event.key);
  if (!parts.size) return false;
  // Held down since before the board could take it: it is not a new press, nor a shortcut.
  if (event.repeat) return true;
  heldKeys.set(event.code, parts);
  for (const id of parts.keys()) press(id);
  render();
  return true;
}

/** The keys of the debugger work wherever the focus is, while the code of a board is open. */
window.addEventListener('keydown', (event) => {
  if (!coding || $('#code-panel').hidden || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  if (document.querySelector('dialog[open], .quick, [role=dialog], [role=alertdialog]')) return;
  if (event.key === 'F8' && sim.debugger(pathOf(coding))) debugGo();
  else if (event.key === 'F10') debugNext();
  else if (event.key === 'F9' && event.target === $('#source')) breakAtCaret();
  else return;
  event.preventDefault();
}, true);

window.addEventListener('keydown', (event) => {
  const typing = event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches('input, textarea, select'));
  if (!typing && pressKey(event)) return event.preventDefault();
  if (event.key !== 'Shift') focusByPointer = false;
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) return;
  const command = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (event.target instanceof HTMLElement) {
    // Text being edited in place keeps every key.
    if (event.target.isContentEditable) return;
    // In the side panel or a dialog the keys are theirs; Ctrl and Cmd shortcuts still work.
    if (!command && event.target.closest('#palette, dialog, .quick, [role=dialog], [role=alertdialog]')) return;
    // Space presses a focused button, summary or link: it must not be taken away to pan the board.
    if (key === ' ' && event.target.closest('button, summary, a[href], [role=button], [role=menuitem]')) return;
  }
  // The board is hidden while the code has the whole area.
  if (codeFull && !command) return;
  // Behind a question or a window the board is not being worked on: undo would change it out of sight.
  if (command && (key === 'z' || key === 'y') && document.querySelector('dialog[open], .quick, [role=dialog], [role=alertdialog]')) return;
  if (key === ' ') spaceHeld = true;
  else if (key === 'delete' || key === 'backspace') removeSelected();
  else if (key === '?') showShortcuts();
  else if (command && event.shiftKey && key === 'x') showExtensions();
  else if (command && key === 'k') quickSearch();
  else if (command && event.shiftKey && key === 'p') quickSearch();
  else if (!command && !event.altKey && HOTKEYS[key] && partOffered(HOTKEYS[key]) && !readOnly() && !lettersTaken()) {
    lastAdded = HOTKEYS[key];
    addPart(lastAdded, pointerAt ?? toWorld({ clientX: board.getBoundingClientRect().left + 300, clientY: board.getBoundingClientRect().top + 200 }));
  } else if (!command && key === 'r' && lastAdded && !readOnly() && !lettersTaken()) addPart(lastAdded, pointerAt ?? { x: 0, y: 0 });
  else if (command && key === 'z' && event.shiftKey) redo();
  else if (command && key === 'z') undo();
  else if (command && key === 'y') redo();
  else if (command && key === 'c') copySelected();
  else if (command && key === 'x') cutSelected();
  else if (command && key === 'v') paste();
  else if (command && key === 'd') duplicateSelected();
  else if (command && key === 's') save(false);
  else if (command && key === 'a') {
    selected = new Set(shownCircuit().parts.map((p) => p.id));
    render();
  } else if (key === 'escape') {
    selected.clear();
    multi = false;
    render();
  } else return;
  event.preventDefault();
});
window.addEventListener('keyup', (event) => {
  if (event.key === ' ') spaceHeld = false;
  if (!releaseKeys(event.code)) return;
  // A button that has the focus would take the release of the space bar as a click.
  event.preventDefault();
  render();
});
// The release of a key goes to the window that is in front by then.
window.addEventListener('blur', () => {
  spaceHeld = false;
  if (releaseKeys()) render();
});
window.addEventListener('resize', () => render());

// ---------------------------------------------------------------- clock

let running = true;
let last = performance.now();

/** How many times faster than real time the simulation runs. */
function speed(): number {
  return Number($<HTMLSelectElement>('#speed').value);
}

let lastStatus = 0;
/** The waves move with time but are not worth redrawing on every frame: about 30 times a second. */
const WAVES_EVERY = 33;
let lastDraw = 0;

function frame(now: number): void {
  // A background tab gets no frames: do not replay the gap when it returns. A slow frame is made up for, up to a tenth of a second.
  const elapsed = Math.min(100, Math.max(0, now - last));
  last = now;
  if (running) {
    syncBreaks();
    // A busy board may not keep up at high speeds: advance in pieces and stop when the frame has used its share of
    // wall time. The simulated time left over is dropped, so the circuit simply runs slower than the speed chosen.
    const total = elapsed * speed();
    const piece = Math.max(1, speed());
    const began = performance.now();
    let done = 0;
    let heard = 0;
    const buzzing = sim.pitches().size > 0;
    while (done < total) {
      const step = Math.min(piece, total - done);
      sim.advance(step, record);
      done += step;
      // The buzzers are listened to every 4 ms of real time, for a rhythm to keep its time.
      const unheard = (done - heard) / speed();
      if (buzzing && (unheard >= 4 || done >= total)) {
        heard = done;
        sound.update(sim.pitches(), sim.noises(), sim.loudness(), unheard);
      }
      if (sim.stopped !== undefined) break;
      if (performance.now() - began > 30) break;
    }
    split.tick(done, now);
    if (sim.stopped !== undefined) showStop();
    // While dragging, the next pointer event redraws anyway; a part held down (the shaft of an encoder) does not move the pointer, so it is drawn.
    if (!drag || held) {
      // Redrawing the board is only needed when something on it flipped.
      // A bus moves thousands of times a second: the board is redrawn at most about 20 times a second, the waves every frame.
      if (sim.edges !== drawnEdges && now - lastDraw >= 50) {
        lastDraw = now;
        render();
      } else if (glowSettle && (sim.time >= glowSettle || sim.time < glowSettle - GLOW_WINDOW - 1)) {
        // The lights that stopped changing are drawn as they are now.
        glowSettle = 0;
        lastDraw = now;
        render();
      } else if (now - lastWaves >= WAVES_EVERY) renderAnalyzer();
      drawPulses();
      renderSerial();
      if (now - lastDebug > 150) {
        lastDebug = now;
        renderDebug();
      }
    }
    // The clock in the status bar moves with simulated time.
    if (now - lastStatus > 200) {
      lastStatus = now;
      renderStatus();
    }
  }
  // Buzzers go quiet when paused or gone; the part is drawn again when its sound changes.
  const pitches = running ? sim.pitches() : new Map<string, number>();
  if (!running || !pitches.size || sim.stopped !== undefined) sound.update(sim.stopped === undefined ? pitches : new Map());
  // An OLED screen changes without any pin flipping: look at how much was written to it.
  const written = sim.screenVersion();
  if (written !== lastWritten && now - lastDraw >= 50) {
    lastWritten = written;
    lastDraw = now;
    if (!drag) render();
  }
  const sounding = [...pitches.values()].map((hertz) => Math.round(hertz)).join();
  if (sounding !== lastSounding && now - lastDraw >= 50) {
    lastDraw = now;
    lastSounding = sounding;
    if (!drag) render();
  }
  requestAnimationFrame(frame);
}

/** The second pane, with another tab running beside the one being edited. */
const split = new Split({
  tabs: () => tabs.map((tab, i) => ({ name: nameOf(i === active ? doc : tab.doc) || t('untitled'), doc: tab.doc })),
  active: () => active,
  simOf: (index) => {
    const tab = tabs[index];
    if (!tab.sim) {
      tab.sim = new Simulator(tab.doc.circuit, store.resolve);
      tab.sim.setGateDelay(gateDelay, variation, byKind);
    }
    return tab.sim;
  },
  activate: (index, shown) => {
    const left = { ...view };
    switchTo(tabs[index]);
    // The tab keeps the view it had in the pane, so that nothing moves; otherwise the board may be another width.
    if (shown) view = shown;
    else fit();
    render();
    return left;
  },
  extra: (s, part) => extraOf(part, s, part.id, false),
  running: () => running,
  pulses: () => showPulses,
  save: saveDraft,
});

let lastSounding = '';
let lastWritten = 0;

/** Sets a text only when it changed, so that the page is not touched every frame for nothing. */
function setText(selector: string, text: string): void {
  const element = $(selector);
  if (element.textContent !== text) element.textContent = text;
}

function renderStatus(): void {
  const stopped = sim.stopped === undefined ? null : sim.debugger(sim.stopped)?.line;
  setText('#status-run', running ? t('statusRunning') : stopped ? t('statusStopped', { line: stopped }) : t('statusPaused'));
  $('#status-run').classList.toggle('paused', !running);
  setText('#status-time', `${(sim.time / 1000).toFixed(1)} s · ×${speed()}`);
  setText('#status-prop', t('propagation') + ': ' + (gateDelay ? t('delayed', { ms: gateDelay }) : t('instant')) + (getWireDelay() ? ' · ' + t('wireDelayMs', { ms: getWireDelay() }) : ''));
  setText('#status-sel', multi ? t('selectingSeveral', { n: selected.size }) : selected.size ? t('statusSelected', { n: selected.size }) : '');
  setText('#status-zoom', `${Math.round(view.zoom * 100)} %`);
}

function showRunning(): void {
  renderStatus();
  setIcon($('#play'), running ? 'pause' : 'play', t(running ? 'pause' : 'play').replace(/^[▶⏸]\s*/, ''));
}

function togglePlay(): void {
  running = !running;
  if (running) sim.resume();
  showRunning();
}

function stepOnce(): void {
  running = false;
  showRunning();
  syncBreaks();
  sim.resume();
  sim.step(record);
  render();
}

$('#play').addEventListener('click', togglePlay);
$('#step').addEventListener('click', stepOnce);
$('#span').addEventListener('change', renderAnalyzer);
$('#waves').addEventListener('click', (event) => {
  const chart = $<SVGSVGElement>('#waves');
  const span = Number($<HTMLSelectElement>('#span').value);
  const channels = probeChannels().map(({ path, name }) => ({ name, changes: analyzer.trace(path) }));
  // Nothing has happened to the right of "now".
  const raw = Math.min(sim.time, timeAt(event.clientX - chart.getBoundingClientRect().left, sim.time, span, chart.clientWidth, namesWidth(channels)));
  // Near an edge, the cursor sticks to it.
  const time = snapToEdge(channels, raw, (span / chart.clientWidth) * 8);
  cursors = cursors.length === 1 ? [cursors[0], time] : [time];
  renderAnalyzer();
});
$('#clear').addEventListener('click', () => {
  cursors = [];
  analyzer.clear();
  renderAnalyzer();
});

/** Sets an icon button's picture and tooltip, only when they change (so clicks are not lost while it redraws). */
function setIcon(button: HTMLElement, name: IconName, title: string): void {
  if (button.dataset.icon !== name) {
    button.dataset.icon = name;
    button.innerHTML = icon(name);
  }
  button.title = button.ariaLabel = title;
}

/** Fills the texts that are written in the page itself. */
function translate(): void {
  document.documentElement.lang = language;
  for (const element of document.querySelectorAll<HTMLElement>('[data-text]')) element.innerHTML = t(element.dataset.text as Key);
  $<HTMLSelectElement>('#speed').title = t('speed');
  for (const element of document.querySelectorAll<HTMLInputElement>('[data-placeholder]')) element.placeholder = t(element.dataset.placeholder as Key);
  for (const element of document.querySelectorAll<HTMLElement>('[data-title]')) element.title = t(element.dataset.title as Key);
  document.title = t('title');
  filterBox.placeholder = t('filterParts');
  for (const element of document.querySelectorAll<HTMLElement>('[data-icon]')) {
    element.innerHTML = icon(element.dataset.icon as IconName);
    if (element.dataset.tip) {
      const hint = element.dataset.hint ? ` (${element.dataset.hint})` : '';
      element.title = element.ariaLabel = t(element.dataset.tip as Key) + hint;
    }
  }
}

function switchTheme(next: Theme): void {
  setTheme(next);
  translate();
}

function switchLanguage(next: 'es' | 'en'): void {
  setLanguage(next);
  translate();
  // The text of a selected note or frame is shown in the new language the next time the inspector is filled.
  delete $('#label').dataset.of;
  renderPalette();
  render();
  showRunning();
}

prune(doc.circuit);
// The selection the page was left with.
for (const id of doc.ui?.selected ?? []) if (doc.circuit.parts.some((p) => p.id === id)) selected.add(id);
// Saved when the page is left, since the selection and the open code change without any edit.
addEventListener('pagehide', saveDraft);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveDraft();
});
// Nothing is kept when the browser's storage is full: say so, but not at every edit.
let lastFullNotice = 0;
store.onStorageFull(() => {
  if (Date.now() - lastFullNotice < 20000) return;
  lastFullNotice = Date.now();
  notify(t('storageFull'), 'error');
});
// Another page of the app opened boards: they join the tab bar, after the ones here, and nothing else moves.
store.onTabsOpenedElsewhere((docs) => {
  tabs.push(...docs.map(tabOf));
  renderTabs();
});
// Another page of the app changed a board that this page only looked at: it is loaded again. A board with edits here
// stays as it is (the next save of this page writes it, the last to save wins).
store.onTabsChangedElsewhere(
  () => tabs.map((tab) => tab.doc),
  (fresh) => {
    for (const theirs of fresh) {
      const tab = tabs.find((it) => it.doc.tabId === theirs.tabId);
      if (!tab) continue;
      Object.assign(tab.doc, { chipId: theirs.chipId, name: theirs.name, circuit: theirs.circuit, dirty: theirs.dirty });
      const shown = tab === tabs[active];
      if (shown) {
        heldKeys.clear();
        history = [];
        future = [];
        inside = [];
        drag = null;
        selected = new Set([...selected].filter((id) => doc.circuit.parts.some((p) => p.id === id)));
        if (coding && !doc.circuit.parts.some((p) => p.id === coding)) coding = null;
        prune(doc.circuit);
        rebuild();
        sim.setGateDelay(gateDelay, variation, byKind);
        glow.clear();
        // The simulation starts over, so say it instead of changing the board under the user's eyes.
        notify(t('boardChangedElsewhere', { name: nameOf(doc) || t('untitled') }));
      } else {
        tab.history = [];
        tab.future = [];
        tab.sim = undefined;
        if (tab.coding && !tab.doc.circuit.parts.some((p) => p.id === tab.coding)) tab.coding = null;
      }
    }
    render();
    renderTabs();
  },
);
// Another page of the app saved to the library: take it in and draw it.
store.onLibraryChanged(chipsChanged);
translate();
renderPalette();
fit();
sim.setGateDelay(gateDelay, variation, byKind);
render();
fit();
render();
showRunning();
requestAnimationFrame(frame);
