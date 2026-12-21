import { Analyzer } from './engine/analyzer';
import { ARDUINO_INPUTS, ARDUINO_OUTPUTS } from './engine/arduino';
import { EXAMPLES } from './engine/examples';
import { chipId, chipUses, isGate, pinsOf } from './engine/parts';
import { parseHex } from './engine/programs';
import { Simulator } from './engine/simulator';
import type { BuiltinType, Circuit, Part, PinRef, Wire } from './engine/types';
import { BUILTINS, drawPart, escapeHtml, GRID, partName, pinPosition, size, wirePath, type Point } from './ui/draw';
import { language, setLanguage, t, type Key } from './ui/i18n';
import { elbow, junctions, route } from './ui/router';
import { compileSketch, DEFAULT_SKETCH } from './ui/code';
import * as store from './ui/store';
import { drawWaves } from './ui/waves';
import { theme, toggleTheme } from './ui/theme';
import './styles.css';

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const board = $<SVGSVGElement>('#board');
const scene = $<SVGGElement>('#scene');

let doc = store.loadDraft();
/** Chips opened with a double click, outermost first. Read-only while inside. */
let inside: { part: string; chip: string }[] = [];
let selected = new Set<string>();
let view = { x: 40, y: 40, zoom: 1 };
let sim = new Simulator(doc.circuit, store.resolve);
let history: string[] = [];
let spaceHeld = false;
const analyzer = new Analyzer();

/** `io` is an Arduino pin, which can take either end of a wire. */
type PinEnd = PinRef & { side: 'i' | 'o' | 'io' };

type Drag =
  | { kind: 'pan'; start: Point; origin: Point }
  | { kind: 'move'; start: Point; origins: Map<string, Point>; part: string; moved: boolean; before: string }
  | { kind: 'wire'; from: PinEnd; end: Point }
  | { kind: 'box'; start: Point; end: Point; keep: Set<string> };
let drag: Drag | null = null;
let lastClick = { part: '', time: 0 };

// ---------------------------------------------------------------- model

const readOnly = () => inside.length > 0;

function shownCircuit(): Circuit {
  const deepest = inside.at(-1);
  return deepest ? (store.resolve(deepest.chip)?.circuit ?? { parts: [], wires: [] }) : doc.circuit;
}

const pathOf = (partId: string) => [...inside.map((level) => level.part), partId].join('/');
const findPart = (id: string) => shownCircuit().parts.find((p) => p.id === id);

/** Drops wires whose pins no longer exist (a chip changed its pins). */
function prune(circuit: Circuit): void {
  const pins = new Map(circuit.parts.map((p) => [p.id, pinsOf(p, store.resolve)]));
  circuit.wires = circuit.wires.filter(
    (w) => w.from.pin < (pins.get(w.from.part)?.outputs.length ?? 0) && w.to.pin < (pins.get(w.to.part)?.inputs.length ?? 0),
  );
}

function rebuild(): void {
  sim = new Simulator(doc.circuit, store.resolve, sim);
}

function remember(snapshot = JSON.stringify(doc.circuit)): void {
  history.push(snapshot);
  if (history.length > 100) history.shift();
}

/** Call after any structural change to the circuit. */
function changed(): void {
  doc.dirty = true;
  store.saveDraft(doc);
  rebuild();
  render();
}

function addPart(type: Part['type'], at: Point): void {
  if (readOnly()) return;
  const inner = chipId(type);
  if (inner && doc.chipId && chipUses(inner, doc.chipId, store.resolve)) {
    alert(t('recursion'));
    return;
  }
  remember();
  const part: Part = { id: store.newId('p'), type, x: 0, y: 0 };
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
  changed();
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

function duplicateSelected(): void {
  if (readOnly()) return;
  const parts = doc.circuit.parts.filter((p) => selected.has(p.id));
  if (!parts.length) return;
  remember();
  const ids = new Map(parts.map((p) => [p.id, store.newId('p')]));
  for (const part of parts) doc.circuit.parts.push({ ...part, id: ids.get(part.id)!, x: part.x + GRID * 2, y: part.y + GRID * 2 });
  for (const wire of [...doc.circuit.wires]) {
    const from = ids.get(wire.from.part);
    const to = ids.get(wire.to.part);
    if (from && to) doc.circuit.wires.push({ id: store.newId('w'), from: { ...wire.from, part: from }, to: { ...wire.to, part: to } });
  }
  selected = new Set(ids.values());
  changed();
}

function undo(): void {
  const previous = history.pop();
  if (!previous || readOnly()) return;
  doc.circuit = JSON.parse(previous) as Circuit;
  selected.clear();
  changed();
}

function connect(a: PinEnd, b: PinEnd): void {
  if ((a.side === b.side && a.side !== 'io') || (a.part === b.part && a.pin === b.pin && a.side === b.side)) return;
  // The wire starts at the output; between two board pins, where the drag started.
  const forward = a.side === 'o' || b.side === 'i' || (a.side === 'io' && b.side === 'io');
  const [from, input] = forward ? [a, b] : [b, a];
  // A board pin has a different index as an output than as an input.
  const out = from.side === 'io' ? { part: from.part, pin: ARDUINO_OUTPUTS.indexOf(ARDUINO_INPUTS[from.pin]) } : from;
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

// ---------------------------------------------------------------- documents

function open(next: store.Doc): void {
  if (doc.dirty && doc.circuit.parts.length && !confirm(t('discard'))) return;
  doc = next;
  prune(doc.circuit);
  inside = [];
  selected.clear();
  history = [];
  sim = new Simulator(doc.circuit, store.resolve);
  sim.setFrequency(frequency());
  analyzer.clear();
  store.saveDraft(doc);
  render();
  fit();
  render();
  renderPalette();
}

function openChip(id: string): void {
  const chip = store.resolve(id);
  if (!chip) return;
  open({ chipId: id, name: chip.name, circuit: structuredClone(chip.circuit), dirty: false });
  // Examples written as sketches open with their code and serial monitor in view.
  const board = store.isOwn(id) ? undefined : doc.circuit.parts.find((p) => p.source);
  coding = board && doc.chipId === id ? board.id : null;
  $('#compile-output').textContent = '';
  render();
  fit();
  render();
}

/** Name of the board; empty while it has none. Examples are translated. */
function docName(): string {
  if (doc.chipId && store.resolve(doc.chipId)) return store.chipName(doc.chipId)!;
  // Drafts saved before there was a second language stored the Spanish word.
  return doc.name === 'Sin nombre' ? '' : doc.name;
}

function save(asNew: boolean): void {
  if (!doc.circuit.parts.length) return alert(t('emptyCircuit'));
  let { chipId: id, name } = doc;
  if (asNew || !id || !store.isOwn(id)) {
    const answer = prompt(t('chipName'), docName())?.trim();
    if (!answer) return;
    name = answer;
    id = store.newId('chip');
  }
  store.saveChip({ id, name, circuit: doc.circuit });
  doc = { ...doc, chipId: id, name, dirty: false };
  store.saveDraft(doc);
  rebuild();
  render();
  renderPalette();
}

function removeChip(id: string): void {
  const users = store.usersOf(id);
  if (users.length) return alert(t('usedBy', { names: users.map((c) => c.name).join(', ') }));
  if (doc.circuit.parts.some((p) => chipId(p.type) === id)) return alert(t('onBoard'));
  if (!confirm(t('confirmDelete', { name: store.chipName(id) ?? '' }))) return;
  store.deleteChip(id);
  if (doc.chipId === id) {
    doc = { ...doc, chipId: null, dirty: true };
    store.saveDraft(doc);
  }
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
  if (!parts.length) {
    view = { x: 40, y: 40, zoom: 1 };
    return;
  }
  const left = Math.min(...parts.map((p) => p.x));
  const top = Math.min(...parts.map((p) => p.y));
  const width = Math.max(...parts.map((p) => p.x + size(p).w)) - left;
  const height = Math.max(...parts.map((p) => p.y + size(p).h + 20)) - top;
  const zoom = Math.min(1.2, (box.width - 80) / width, (box.height - 80) / height);
  view = { zoom, x: (box.width - width * zoom) / 2 - left * zoom, y: (box.height - height * zoom) / 2 - top * zoom };
}

function pinPoint(ref: PinRef, side: 'i' | 'o'): Point {
  const part = findPart(ref.part)!;
  const p = pinPosition(part, side, ref.pin);
  return { x: part.x + p.x, y: part.y + p.y };
}

let routed = { key: '', paths: new Map<string, Point[]>() };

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
    return new Map(
      circuit.wires.map((w) => {
        const { from, to } = ends(w);
        const moving = selected.has(w.from.part) || selected.has(w.to.part);
        return [w.id, (!moving && routed.paths.get(w.id)) || elbow(from, to)];
      }),
    );
  }
  const boxes = circuit.parts.map((p) => ({ x: p.x, y: p.y, ...size(p) }));
  const requests = circuit.wires.map(ends);
  const key = JSON.stringify([boxes, requests, circuit.wires.map((w) => w.id)]);
  if (key !== routed.key) {
    const paths = route(boxes, requests);
    routed = { key, paths: new Map(circuit.wires.map((w, i) => [w.id, paths[i]])) };
  }
  return routed.paths;
}

let drawnEdges = 0;

function render(): void {
  drawnEdges = sim.edges;
  const circuit = shownCircuit();
  scene.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.zoom})`);
  board.style.backgroundSize = `${GRID * view.zoom}px ${GRID * view.zoom}px`;
  board.style.backgroundPosition = `${view.x}px ${view.y}px`;

  const paths = wirePaths(circuit);
  const wire = (w: Wire) => {
    const d = 'M' + paths.get(w.id)!.map((p) => `${p.x} ${p.y}`).join(' L');
    const high = sim.pin(pathOf(w.from.part), 'o', w.from.pin);
    return `<g data-wire="${escapeHtml(w.id)}" class="wire ${high ? 'high' : ''} ${selected.has(w.id) ? 'selected' : ''}"><path class="grab" d="${d}"/><path class="line" d="${d}"/></g>`;
  };
  const part = (p: Part) =>
    `<g data-part="${escapeHtml(p.id)}" class="part ${selected.has(p.id) ? 'selected' : ''}" transform="translate(${p.x} ${p.y})">${drawPart(p, (side, i) => sim.pin(pathOf(p.id), side, i), p.type === 'matrix' ? sim.pixels(pathOf(p.id)) : [])}</g>`;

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
    nets.set(net, [...(nets.get(net) ?? []), w]);
  }
  const dots = [...nets.values()]
    .flatMap((wires) => {
      const high = sim.pin(pathOf(wires[0].from.part), 'o', wires[0].from.pin);
      return junctions(wires.map((w) => paths.get(w.id)!)).map(
        (p) => `<circle class="junction ${high ? 'high' : ''}" cx="${p.x}" cy="${p.y}" r="3.5"/>`,
      );
    })
    .join('');

  // Live wires are drawn last so that they stay visible where paths meet.
  const level = (w: Wire) => sim.pin(pathOf(w.from.part), 'o', w.from.pin);
  scene.innerHTML = [...circuit.wires].sort((a, b) => level(a) - level(b)).map(wire).join('') + dots + circuit.parts.map(part).join('') + overlay;

  const crumbs = [(docName() || t('untitled')) + (doc.dirty ? ' •' : ''), ...inside.map((level) => store.chipName(level.chip) ?? '?')];
  $('#crumbs').innerHTML = crumbs
    .map((name, i) => `<button data-depth="${i}" ${i === inside.length ? 'disabled' : ''}>${escapeHtml(name)}</button>`)
    .join('<span>›</span>');
  $('#status').textContent = sim.unstable
    ? t('oscillates')
    : readOnly()
      ? t('readOnly')
      : '';
  $('#empty').hidden = circuit.parts.length > 0;
  renderInspector();
  renderBoardOptions();
  renderCodePanel();
  renderAnalyzer();
}

/** Probes on the top level of the board, top to bottom: the analyzer's channels. */
const probes = () => doc.circuit.parts.filter((p) => p.type === 'probe').sort((a, b) => a.y - b.y || a.x - b.x);

function record(): void {
  for (const probe of probes()) analyzer.sample(probe.id, sim.time, sim.pin(probe.id, 'i', 0));
}

function renderAnalyzer(): void {
  const channels = probes();
  $('#analyzer').hidden = !channels.length;
  if (!channels.length) return;
  record();
  const chart = $<SVGSVGElement>('#waves');
  const { svg, height } = drawWaves(
    channels.map((p) => ({ name: p.label ?? '', changes: analyzer.trace(p.id) })),
    sim.time,
    Number($<HTMLSelectElement>('#span').value),
    chart.clientWidth,
  );
  chart.setAttribute('height', String(height));
  chart.innerHTML = svg;
}

function renderInspector(): void {
  const inspector = $('#inspector');
  const only = selected.size === 1 ? findPart([...selected][0]) : undefined;
  const nameable = only && ['switch', 'button', 'led', 'clock', 'probe', 'pot'].includes(only.type) && !readOnly();
  inspector.hidden = !nameable;
  if (!nameable) return;
  const knob = $<HTMLInputElement>('#knob');
  knob.hidden = only.type !== 'pot';
  knob.value = String(only.value ?? 512);
  const input = $<HTMLInputElement>('#label');
  if (input.dataset.part !== only.id) {
    input.dataset.part = only.id;
    input.value = only.label ?? '';
  }
}

/** The selected part, if it is an Arduino that can be changed. */
function selectedBoard(): Part | undefined {
  const only = selected.size === 1 ? findPart([...selected][0]) : undefined;
  return only?.type === 'arduino' && !readOnly() ? only : undefined;
}

function renderBoardOptions(): void {
  const part = selectedBoard();
  $('#board-options').hidden = !part;
  if (part) $<HTMLSelectElement>('#program').value = part.program ?? 'blink';
}

/** The Arduino whose code is open. */
let coding: string | null = null;

const codingPart = () => doc.circuit.parts.find((p) => p.id === coding && p.type === 'arduino');

function renderCodePanel(): void {
  const part = codingPart();
  const panel = $('#code-panel');
  panel.hidden = !part;
  if (!part) {
    coding = null;
    return;
  }
  const source = $<HTMLTextAreaElement>('#source');
  if (source.dataset.part !== part.id || document.activeElement !== source) {
    source.dataset.part = part.id;
    const text = part.source ?? DEFAULT_SKETCH;
    if (source.value !== text) source.value = text;
  }
  renderSerial();
}

function renderSerial(): void {
  if (!coding) return;
  const serial = $('#serial');
  const text = sim.serial(coding);
  if (serial.textContent !== text) {
    serial.textContent = text;
    serial.scrollTop = serial.scrollHeight;
  }
}

async function compileCode(): Promise<void> {
  const part = codingPart();
  const button = $<HTMLButtonElement>('#compile');
  if (!part || button.disabled) return;
  const board = doc;
  const source = $<HTMLTextAreaElement>('#source').value;
  const output = $('#compile-output');
  output.textContent = t('compiling');
  button.disabled = true;
  const result = await compileSketch(source);
  button.disabled = false;
  // Another circuit may have been opened, or the board deleted, meanwhile.
  if (doc !== board || !doc.circuit.parts.includes(part)) return;
  if (!result.hex) {
    output.textContent = result.error ?? t('noCompiler');
    return;
  }
  output.textContent = t('compiled');
  part.source = source;
  setProgram(part, 'custom', parseHex(result.hex));
  running = true;
  showRunning();
}

function setProgram(part: Part, program: string, code?: number[]): void {
  remember();
  part.program = program;
  part.code = code;
  changed();
}

const CLOSED_KEY = 'micro-lab.closed-groups';
const closedGroups = new Set<string>(JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]') as string[]);

function renderPalette(): void {
  const item = (type: string, name: string, extra = '') =>
    `<li><button class="item" draggable="true" data-type="${escapeHtml(type)}">${escapeHtml(name)}</button>${extra}</li>`;
  const chipItem = (id: string, name: string, own: boolean) =>
    item(
      `chip:${id}`,
      name,
      `<button class="small" data-open="${escapeHtml(id)}" title="${t('openTitle')}">${t('open')}</button>` +
        (own ? `<button class="small" data-delete="${escapeHtml(id)}" title="${t('delete')}">✕</button>` : ''),
    );
  const group = (id: string, title: string, items: string, fresh = false) =>
    `<details data-group="${id}" class="${fresh ? 'fresh' : ''}" ${closedGroups.has(id) ? '' : 'open'}><summary>${title}</summary><ul>${items}</ul></details>`;
  const builtins = (types: BuiltinType[]) => types.map((type) => item(type, partName(type))).join('');
  const examples = (list: typeof EXAMPLES) => list.map((c) => chipItem(c.id, store.chipName(c.id)!, false)).join('');
  // What Micro Lab adds to Logic Lab goes first and is marked as new.
  const isNew = (id: string) => ['ex-waves', 'ex-blink', 'ex-binary', 'ex-echo', 'ex-knob', 'ex-serial', 'ex-matrix'].includes(id);
  $('#palette').innerHTML =
    group('micro', t('micro'), builtins(['arduino', 'matrix', 'pot', 'probe']), true) +
    group('micro-examples', t('microExamples'), examples(EXAMPLES.filter((c) => isNew(c.id))), true) +
    group('io', t('io'), builtins(BUILTINS.slice(0, 5))) +
    group('gates', t('gates'), builtins(BUILTINS.filter(isGate))) +
    group(
      'mine',
      t('mine'),
      store.library.map((c) => chipItem(c.id, c.name, true)).join('') || `<li class="hint">${t('none')}</li>`,
    ) +
    group('examples', t('examples'), examples(EXAMPLES.filter((c) => !isNew(c.id))));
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
  if (event.button !== 0 || spaceHeld) {
    drag = { kind: 'pan', start: { x: event.clientX, y: event.clientY }, origin: { x: view.x, y: view.y } };
    return;
  }
  if (partId && target.dataset.pin !== undefined) {
    if (!readOnly()) drag = { kind: 'wire', from: { part: partId, side: target.dataset.side as PinEnd['side'], pin: Number(target.dataset.pin) }, end: at };
  } else if (partId) {
    if (event.shiftKey) {
      if (!selected.delete(partId)) selected.add(partId);
    } else if (!selected.has(partId)) selected = new Set([partId]);
    const origins = new Map(shownCircuit().parts.filter((p) => selected.has(p.id)).map((p) => [p.id, { x: p.x, y: p.y }]));
    drag = { kind: 'move', start: at, origins, part: partId, moved: false, before: JSON.stringify(doc.circuit) };
    if (findPart(partId)?.type === 'button' && !readOnly()) {
      sim.setSource(partId, true);
      record();
    }
  } else if (wireId) {
    selected = new Set([wireId]);
  } else {
    const keep = event.shiftKey ? new Set(selected) : new Set<string>();
    selected = new Set(keep);
    drag = { kind: 'box', start: at, end: at, keep };
  }
  render();
});

board.addEventListener('pointermove', (event) => {
  if (!drag) return;
  const at = toWorld(event);
  if (drag.kind === 'pan') {
    view.x = drag.origin.x + event.clientX - drag.start.x;
    view.y = drag.origin.y + event.clientY - drag.start.y;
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
  if (done?.kind === 'wire') {
    const to = pinAt(event.clientX, event.clientY);
    if (to) connect(done.from, to);
  } else if (done?.kind === 'move') {
    const part = findPart(done.part);
    if (part?.type === 'button') {
      sim.setSource(part.id, false);
      record();
    }
    if (done.moved) {
      remember(done.before);
      doc.dirty = true;
      store.saveDraft(doc);
    } else if (part && event.type === 'pointerup') {
      click(part);
    }
  }
  render();
}
board.addEventListener('pointerup', release);
board.addEventListener('pointercancel', release);

function click(part: Part): void {
  const now = performance.now();
  const double = lastClick.part === part.id && now - lastClick.time < 350;
  lastClick = { part: part.id, time: now };
  const inner = chipId(part.type);
  if (inner && double && store.resolve(inner)) {
    inside.push({ part: part.id, chip: inner });
    selected.clear();
    fit();
  } else if (part.type === 'switch' && !readOnly()) {
    part.on = !part.on;
    sim.setSource(part.id, part.on);
    store.saveDraft(doc);
  }
}

board.addEventListener('contextmenu', (event) => event.preventDefault());

board.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    // Over a potentiometer, the wheel turns it instead of zooming.
    const over = (event.target as Element).closest<SVGElement>('[data-part]')?.dataset.part;
    const pot = over ? findPart(over) : undefined;
    if (pot?.type === 'pot' && !readOnly()) return turn(pot, (pot.value ?? 512) - Math.sign(event.deltaY) * 32);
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

// The toggle event does not bubble, so it is caught on the way down.
palette.addEventListener(
  'toggle',
  (event) => {
    const list = event.target as HTMLDetailsElement;
    const id = list.dataset.group!;
    if (list.open) closedGroups.delete(id);
    else closedGroups.add(id);
    localStorage.setItem(CLOSED_KEY, JSON.stringify([...closedGroups]));
  },
  true,
);

palette.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest('button');
  if (!button) return;
  const { type, open: toOpen, delete: toDelete } = button.dataset;
  if (toOpen) openChip(toOpen);
  else if (toDelete) removeChip(toDelete);
  else if (type) {
    const inner = chipId(type as Part['type']);
    const probe: Part = { id: '', type: type as Part['type'], x: 0, y: 0 };
    const pins = pinsOf(probe, store.resolve);
    if (inner && !pins.inputs.length && !pins.outputs.length) return openChip(inner);
    const box = board.getBoundingClientRect();
    const offset = (cascade++ % 6) * GRID;
    const center = toWorld({ clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 });
    addPart(type as Part['type'], { x: center.x + offset, y: center.y + offset });
  }
});

palette.addEventListener('dragstart', (event) => {
  const type = (event.target as HTMLElement).dataset.type;
  if (type) event.dataTransfer?.setData('text/plain', type);
});
board.addEventListener('dragover', (event) => event.preventDefault());
board.addEventListener('drop', (event) => {
  event.preventDefault();
  const type = event.dataTransfer?.getData('text/plain') ?? '';
  const inner = chipId(type as Part['type']);
  if ((BUILTINS as string[]).includes(type) || (inner && store.resolve(inner))) addPart(type as Part['type'], toWorld(event));
});

$('#crumbs').addEventListener('click', (event) => {
  const depth = (event.target as HTMLElement).dataset.depth;
  if (depth === undefined) return;
  inside = inside.slice(0, Number(depth));
  selected.clear();
  fit();
  render();
});

$<HTMLInputElement>('#label').addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  const part = findPart(input.dataset.part ?? '');
  if (!part || readOnly()) return;
  remember();
  part.label = input.value.trim() || undefined;
  changed();
});

$<HTMLSelectElement>('#program').addEventListener('change', (event) => {
  const part = selectedBoard();
  if (part) setProgram(part, (event.target as HTMLSelectElement).value);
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
  render();
  fit();
  render();
});
$('#compile').addEventListener('click', compileCode);
$('#serial-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $<HTMLInputElement>('#serial-input');
  if (coding) sim.send(coding, input.value + '\n');
  input.value = '';
});
$<HTMLTextAreaElement>('#source').addEventListener('input', (event) => {
  const part = codingPart();
  if (!part) return;
  part.source = (event.target as HTMLTextAreaElement).value;
  doc.dirty = true;
  store.saveDraft(doc);
});
$<HTMLTextAreaElement>('#source').addEventListener('keydown', (event) => {
  const source = event.target as HTMLTextAreaElement;
  if (event.key === 'Tab') {
    event.preventDefault();
    source.setRangeText('  ', source.selectionStart, source.selectionEnd, 'end');
    source.dispatchEvent(new Event('input'));
  } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    compileCode();
  }
});

$('#load-hex').addEventListener('click', () => $<HTMLInputElement>('#hex-file').click());
$<HTMLInputElement>('#hex-file').addEventListener('change', async (event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  const part = selectedBoard();
  if (!file || !part) return;
  try {
    setProgram(part, 'custom', parseHex(await file.text()));
  } catch (error) {
    alert(t('hexFailed', { error: (error as Error).message }));
  }
  input.value = '';
});

function turn(part: Part, value: number): void {
  part.value = Math.max(0, Math.min(1023, Math.round(value)));
  sim.setLevel(part.id, part.value);
  store.saveDraft(doc);
  record();
  render();
}

$<HTMLInputElement>('#knob').addEventListener('input', (event) => {
  const part = selected.size === 1 ? findPart([...selected][0]) : undefined;
  if (part?.type === 'pot' && !readOnly()) turn(part, Number((event.target as HTMLInputElement).value));
});

$('#new').addEventListener('click', () =>
  open({ chipId: null, name: '', circuit: { parts: [], wires: [] }, dirty: false }),
);
$('#save').addEventListener('click', () => save(false));
$('#save-as').addEventListener('click', () => save(true));
$('#undo').addEventListener('click', undo);
$('#fit').addEventListener('click', () => {
  fit();
  render();
});

$('#export').addEventListener('click', () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([store.exportLibrary()], { type: 'application/json' }));
  link.download = 'logic-lab-library.json';
  link.click();
  URL.revokeObjectURL(link.href);
});
$('#import').addEventListener('click', () => $<HTMLInputElement>('#file').click());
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
    alert(t('imported', { count }));
  } catch (error) {
    alert(t('importFailed', { error: (error as Error).message }));
  }
  input.value = '';
});

window.addEventListener('keydown', (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) return;
  const command = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (key === ' ') spaceHeld = true;
  else if (key === 'delete' || key === 'backspace') removeSelected();
  else if (command && key === 'z') undo();
  else if (command && key === 'd') duplicateSelected();
  else if (command && key === 's') save(false);
  else if (command && key === 'a') {
    selected = new Set(shownCircuit().parts.map((p) => p.id));
    render();
  } else if (key === 'escape') {
    selected.clear();
    render();
  } else return;
  event.preventDefault();
});
window.addEventListener('keyup', (event) => {
  if (event.key === ' ') spaceHeld = false;
});
window.addEventListener('resize', () => render());

// ---------------------------------------------------------------- clock

let running = true;
let last = performance.now();

function frequency(): number {
  return Number($<HTMLSelectElement>('#speed').value);
}

function frame(now: number): void {
  // A background tab gets no frames: do not replay the gap when it returns.
  const elapsed = Math.min(50, Math.max(0, now - last));
  last = now;
  if (running) {
    sim.advance(elapsed, record);
    // While dragging, the next pointer event redraws anyway.
    if (!drag) {
      // Redrawing the board is only needed when something on it flipped.
      if (sim.edges !== drawnEdges) render();
      else renderAnalyzer();
      renderSerial();
    }
  }
  requestAnimationFrame(frame);
}

function showRunning(): void {
  $('#play').textContent = t(running ? 'pause' : 'play');
}

$('#play').addEventListener('click', () => {
  running = !running;
  showRunning();
});
$('#step').addEventListener('click', () => {
  running = false;
  showRunning();
  sim.step(record);
  render();
});
$('#speed').addEventListener('change', () => sim.setFrequency(frequency()));
$('#span').addEventListener('change', renderAnalyzer);
$('#clear').addEventListener('click', () => {
  analyzer.clear();
  renderAnalyzer();
});

/** Fills the texts that are written in the page itself. */
function translate(): void {
  document.documentElement.lang = language;
  for (const element of document.querySelectorAll<HTMLElement>('[data-text]')) element.innerHTML = t(element.dataset.text as Key);
  $<HTMLSelectElement>('#speed').title = t('speed');
  document.title = t('title');
  const button = $<HTMLButtonElement>('#theme');
  button.textContent = theme === 'dark' ? '☀️' : '🌙';
  button.title = button.ariaLabel = t(theme === 'dark' ? 'toLight' : 'toDark');
}

$('#theme').addEventListener('click', () => {
  toggleTheme();
  translate();
});

$('#language').addEventListener('click', () => {
  setLanguage(language === 'es' ? 'en' : 'es');
  translate();
  renderPalette();
  render();
  showRunning();
});

prune(doc.circuit);
translate();
renderPalette();
fit();
sim.setFrequency(frequency());
render();
fit();
render();
showRunning();
requestAnimationFrame(frame);
