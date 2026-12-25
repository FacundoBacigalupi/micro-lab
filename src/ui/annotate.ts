import { CALLOUTS, GROUPS } from '../engine/annotations';
import type { ChipDef, Part } from '../engine/types';
import { GRID, arrowShaft, pointOnPins, size } from './draw';
import { routeCircuit } from './layout';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Point {
  x: number;
  y: number;
}

/** Examples with more wires than this are spread out less: they already have room between their parts. */
const HEAVY = 120;

/** What was spread out and what was annotated already: a second pass would move the parts and the notes again. */
const wide = new WeakSet<ChipDef>();
const done = new WeakSet<ChipDef>();

/** The room a part takes, with the name it shows under it. */
const boxOf = (part: Part): Box => {
  const { w, h } = size(part);
  return { x: part.x, y: part.y, w, h: part.label && part.type !== 'note' && part.type !== 'frame' ? h + 18 : h };
};
const touches = (a: Box, b: Box, margin: number) => a.x < b.x + b.w + margin && a.x + a.w + margin > b.x && a.y < b.y + b.h + margin && a.y + a.h + margin > b.y;
const snap = (value: number) => Math.round(value / GRID) * GRID;
const centre = (box: Box): Point => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** How much an example with notes is spread out, sideways and down: less the bigger it already is. */
const stretch = (extent: number, most: number, budget: number, least: number) => Math.min(most, Math.max(least, budget / Math.max(extent, 1)));

/**
 * Spreads apart, from the top left corner, the parts of the examples that have notes, to make room for them. It is quick, and
 * done when the page loads: the distances between the parts are the delay of the wires, which must be the same inside a chip
 * whether its example was opened or not.
 */
export function spread(defs: ChipDef[]): void {
  for (const def of defs) {
    if (wide.has(def)) continue;
    wide.add(def);
    if (!CALLOUTS[def.id]?.length || def.circuit.parts.some((p) => p.type === 'frame' || p.target)) continue;
    const heavy = def.circuit.wires.length > HEAVY;
    const solid = def.circuit.parts.filter((p) => !(p.type === 'note' && !p.target));
    const left = Math.min(...solid.map((p) => p.x));
    const top = Math.min(...solid.map((p) => p.y));
    const width = Math.max(...solid.map((p) => p.x + size(p).w)) - left;
    const height = Math.max(...solid.map((p) => p.y + size(p).h)) - top;
    // A big circuit already has room between its parts: it is spread less, so that it opens at a size that can be read.
    const sx = stretch(width, 1.7, 1250, heavy ? 1 : 1.05);
    const sy = stretch(height, 1.35, 650, heavy ? 1 : 1.05);
    for (const part of solid) Object.assign(part, { x: snap(left + (part.x - left) * sx), y: snap(top + (part.y - top) * sy) });
  }
}

/**
 * Puts the frames and the notes that point on the examples that have them (`GROUPS` and `CALLOUTS`): a frame
 * is drawn around its parts, and each note goes to a free spot beside the part it explains, so that nothing
 * needs a position written by hand. It routes the wires, which takes up to a few tenths of a second for a big example,
 * so the page asks for it when an example is shown and not when it loads. It never changes the pins of the chip.
 */
export function annotate(defs: ChipDef[]): void {
  for (const def of defs) {
    if (done.has(def)) continue;
    done.add(def);
    if (def.circuit.parts.some((p) => p.type === 'frame' || p.target)) continue;
    spread([def]);
    const parts = def.circuit.parts;
    const find = (id: string) => parts.find((p) => p.id === id);
    const frames: Part[] = [];
    (GROUPS[def.id] ?? []).forEach((group, i) => {
      const boxes = group.parts.map((id) => find(id)).filter((p): p is Part => !!p).map(boxOf);
      if (!boxes.length) return;
      const left = Math.min(...boxes.map((b) => b.x)) - GRID * 1.2;
      const top = Math.min(...boxes.map((b) => b.y)) - GRID * 1.8;
      const right = Math.max(...boxes.map((b) => b.x + b.w)) + GRID * 1.2;
      const bottom = Math.max(...boxes.map((b) => b.y + b.h)) + GRID * 2;
      frames.push({ id: `frame-${i}`, type: 'frame', label: `frame:${def.id}:${i}`, x: snap(left), y: snap(top), w: snap(right - left), h: snap(bottom - top) });
    });
    // Frames first in the list: they are drawn behind the rest.
    parts.unshift(...frames);

    // What a note must stay clear of: every part that is not a frame, the title tabs of the frames, and the notes put before it.
    // The notes about the whole example are not in the way: they go where there is room once the others are placed.
    const plain = (p: Part) => p.type === 'note' && !p.target;
    const taken: Box[] = parts.filter((p) => p.type !== 'frame' && !plain(p)).map(boxOf);
    // The arrows already drawn, so that a note put later does not sit on one.
    const lines: [Point, Point][] = [];
    // Frame edges and title tabs: a note keeps off them, but an arrow may cross them.
    const edges: Box[] = [];
    frames.forEach((frame, i) => {
      const { title } = GROUPS[def.id][i];
      edges.push({ x: frame.x + 14, y: frame.y - 13, w: Math.max(title.es.length, title.en.length) * 8 + 20, h: 26 });
      // A note goes wholly inside a frame or wholly outside it: its four edges are in the way too.
      const { w, h } = size(frame);
      edges.push({ x: frame.x - 3, y: frame.y - 3, w: w + 6, h: 6 }, { x: frame.x - 3, y: frame.y + h - 3, w: w + 6, h: 6 });
      edges.push({ x: frame.x - 3, y: frame.y - 3, w: 6, h: h + 6 }, { x: frame.x + w - 3, y: frame.y - 3, w: 6, h: h + 6 });
    });
    // Where the wires run (before the notes: they go around them later), so that a note and its arrow keep off them.
    const wires: Box[] = [];
    const runs: [Point, Point][] = [];
    if (CALLOUTS[def.id]?.length || parts.some((p) => p.type === 'note')) {
      for (const path of routeCircuit(def.circuit).values()) {
        for (let k = 1; k < path.length; k++) {
          const [p, q] = [path[k - 1], path[k]];
          wires.push({ x: Math.min(p.x, q.x) - 3, y: Math.min(p.y, q.y) - 3, w: Math.abs(p.x - q.x) + 6, h: Math.abs(p.y - q.y) + 6 });
          runs.push([p, q]);
        }
      }
    }
    (CALLOUTS[def.id] ?? []).forEach((callout, i) => {
      const [id, pin] = callout.target.split(':');
      const target = find(id);
      if (!target) return;
      const note: Part = { id: `callout-${i}`, type: 'note', x: 0, y: 0, label: `callout:${def.id}:${i}`, target: callout.target };
      // A note about a pin goes on the side of the part where the pin is, so that its arrow does not cross the part.
      const on = pin ? pointOnPins(target, pin) : null;
      const aim = on ? on.end : centre(boxOf(target));
      const side = on ? on.side : (callout.side ?? 'top');
      Object.assign(note, place(note, parts, boxOf(target), side, aim, !!on, taken, lines, edges, wires, runs, parts.filter((p) => p.type === 'note' && !plain(p)).map(boxOf)));
      // The arrow as it is drawn: it leaves the edge of the note nearest to what it points at.
      const shaft = arrowShaft(note, parts);
      lines.push(shaft ? [shaft.start, shaft.tip] : [centre(boxOf(note)), aim]);
      parts.push(note);
      taken.push(boxOf(note));
    });
    arrangeNotes(parts, wires, lines);
    // Nothing starts left of or above the corner of the board.
    const left = Math.min(...parts.map((p) => p.x));
    const top = Math.min(...parts.map((p) => p.y - (p.type === 'frame' ? 13 : 0)));
    const dx = left < GRID ? snap(GRID - left) : 0;
    const dy = top < GRID ? snap(GRID - top) : 0;
    if (dx || dy) for (const part of parts) Object.assign(part, { x: part.x + dx, y: part.y + dy });
  }
}

/** The window the board is judged against when choosing where the explanatory notes go: what a laptop leaves for the circuit. */
const VIEW = { w: 1150, h: 760 };

/**
 * Puts the plain notes (the explanation of the whole example) in one column where the example opens at the biggest
 * zoom: above it, beside it or, when the circuit has a gap, in the gap, but never over a part, a frame or a wire.
 */
function arrangeNotes(parts: Part[], wires: Box[], arrows: [Point, Point][]): void {
  const notes = parts.filter((p) => p.type === 'note' && !p.target);
  if (!notes.length) return;
  const rest = parts.filter((p) => !notes.includes(p));
  const boxes: Box[] = rest.map((p) => (p.type === 'frame' ? { x: p.x, y: p.y - 13, ...size(p) } : boxOf(p)));
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.w));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  const sizes = notes.map(size);
  const stack = sizes.reduce((sum, s) => sum + s.h + 10, -10);
  const wide = Math.max(...sizes.map((s) => s.w));
  const gap = GRID * 3;
  // Above the circuit is the way notes have always gone: the others must be clearly better to be chosen.
  let best = { x: left, y: top - gap - stack, score: 0 };
  const zoomOf = (x: number, y: number) => Math.min(1.2, VIEW.w / (Math.max(right, x + wide) - Math.min(left, x)), VIEW.h / (Math.max(bottom, y + stack) - Math.min(top, y)));
  best.score = zoomOf(best.x, best.y);
  const spot = (x: number, y: number) => {
    const box = { x, y, w: wide, h: stack };
    const score = zoomOf(x, y) * (x > left || y > top ? 0.97 : 1);
    if (score <= best.score * 1.02) return;
    if (boxes.some((b) => touches(box, b, 20)) || wires.some((w) => touches(box, w, 6)) || arrows.some(([a, b]) => crosses(a, b, [{ x: x - 6, y: y - 6, w: wide + 12, h: stack + 12 }]))) return;
    best = { x, y, score };
  };
  // Candidates: every spot of a coarse grid in and around the circuit.
  for (let x = snap(left - gap - wide); x <= right; x += GRID * 2) for (let y = snap(top - gap - stack); y <= bottom; y += GRID * 2) spot(x, y);
  let y = best.y;
  notes.forEach((note, i) => {
    Object.assign(note, { x: snap(best.x), y: snap(y) });
    y += sizes[i].h + 10;
  });
}

/** Whether the segment `a`-`b` crosses the segment `c`-`d` (they do not count when they only share an end). */
function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const side = (p: Point, q: Point, r: Point) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const near = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y) < 2;
  if (near(a, c) || near(a, d) || near(b, c) || near(b, d)) return false;
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** Whether the segments `a`-`b` and `c`-`d` run side by side, closer than 10 px apart, for a good stretch. */
function runsBeside(a: Point, b: Point, c: Point, d: Point): boolean {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  let close = 0;
  for (let step = 1; step < 12; step++) {
    const x = a.x + ((b.x - a.x) * step) / 12;
    const y = a.y + ((b.y - a.y) * step) / 12;
    const t = Math.max(0, Math.min(1, ((x - c.x) * (d.x - c.x) + (y - c.y) * (d.y - c.y)) / Math.max((d.x - c.x) ** 2 + (d.y - c.y) ** 2, 1)));
    if (Math.hypot(x - (c.x + t * (d.x - c.x)), y - (c.y + t * (d.y - c.y))) < 10 && length > 40) close++;
  }
  return close >= 3;
}

/** How many wires the arrow `a`-`b` crosses, counting a run along a wire as ten. */
function wireTrouble(a: Point, b: Point, runs: [Point, Point][]): number {
  let trouble = 0;
  for (const [p, q] of runs) {
    if (segmentsCross(a, b, p, q)) trouble++;
    else if (a.x === b.x && p.x === q.x && Math.abs(a.x - p.x) < 5 && Math.min(a.y, b.y) < Math.max(p.y, q.y) && Math.max(a.y, b.y) > Math.min(p.y, q.y)) trouble += 10;
    else if (a.y === b.y && p.y === q.y && Math.abs(a.y - p.y) < 5 && Math.min(a.x, b.x) < Math.max(p.x, q.x) && Math.max(a.x, b.x) > Math.min(p.x, q.x)) trouble += 10;
  }
  return trouble;
}

/** Whether the straight line from `a` to `b` goes through any of the boxes (the ends are left out). */
function crosses(a: Point, b: Point, boxes: Box[]): boolean {
  for (let step = 1; step < 24; step++) {
    const x = a.x + ((b.x - a.x) * step) / 24;
    const y = a.y + ((b.y - a.y) * step) / 24;
    if (boxes.some((box) => x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h)) return true;
  }
  return false;
}

/**
 * The spot for a note of the size `note` beside `target` that touches none of `taken`: the closest one to `aim`,
 * with a little extra cost for the sides other than the one wanted, and a lot for an arrow that would cross a part.
 */
function place(noteOf: Part, parts: Part[], target: Box, wanted: 'top' | 'bottom' | 'left' | 'right', aim: Point, toPin: boolean, taken: Box[], lines: [Point, Point][], edges: Box[], wires: Box[], runs: [Point, Point][], notes: Box[]): Point {
  const note = boxOf(noteOf);
  let best: (Point & { cost: number; onWires: number }) | undefined;
  // The part itself is no obstacle for an arrow that goes to the part, but it is for one that goes to a pin.
  const solid = toPin ? taken : taken.filter((other) => !(other.x === target.x && other.y === target.y && other.w === target.w && other.h === target.h));
  for (const reach of [1, 2, 3, 4, 6, 8, 11]) {
    const gap = reach * GRID;
    for (const side of ['top', 'bottom', 'right', 'left'] as const) {
      // Slide along the side, starting where the note is centred on the part.
      for (const slide of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 8, -8, 10, -10]) {
        const along = slide * GRID * 2;
        const x = side === 'left' ? target.x - note.w - gap : side === 'right' ? target.x + target.w + gap : snap(target.x + (target.w - note.w) / 2) + along;
        const y = side === 'top' ? target.y - note.h - gap : side === 'bottom' ? target.y + target.h + gap : snap(target.y + (target.h - note.h) / 2) + along;
        const box = { x: snap(x), y: snap(y), w: note.w, h: note.h };
        if (taken.some((other) => touches(box, other, 10)) || edges.some((other) => touches(box, other, 4))) continue;
        // The line the arrow would really follow from this spot.
        const shaft = arrowShaft({ ...noteOf, x: box.x, y: box.y }, parts);
        const from = shaft ? shaft.start : centre(box);
        const to = shaft ? shaft.tip : aim;
        // What an arrow does to the wires: it crosses some (a little), or it runs along one (a lot).
        const onWires = wireTrouble(from, to, runs) + (wires.some((wire) => touches(box, wire, 2)) ? 10 : 0);
        // An arrow that grazes a note, or runs close beside another arrow, reads as part of it: keep them apart.
        const crowded = crosses(from, to, notes.map((n) => ({ x: n.x - 8, y: n.y - 8, w: n.w + 16, h: n.h + 16 }))) ? 1 : 0;
        const beside = lines.filter(([a, b]) => runsBeside(from, to, a, b)).length;
        // An arrow to a pin comes in from the side of the part where the pin is, not along the column of pins.
        const sideways = toPin && wanted !== 'top' && wanted !== 'bottom' && (wanted === 'right' ? 1 : -1) * (from.x - to.x) < 0.34 * Math.hypot(from.x - to.x, from.y - to.y) ? 1 : 0;
        const cost = (crowded + beside) * 150 + sideways * 520 + Math.hypot(from.x - aim.x, from.y - aim.y) + (side === wanted ? 0 : 120) + (crosses(from, to, solid) ? 1000 : 0) + (lines.some(([a, b]) => crosses(a, b, [box])) ? 1000 : 0) + (wires.some((wire) => touches(box, wire, 2)) ? 250 : 0) + onWires * 15 + lines.filter(([a, b]) => segmentsCross(a, b, from, to)).length * 800;
        if (!best || cost < best.cost) best = { x: box.x, y: box.y, cost, onWires };
      }
    }
    // A spot found at this distance that crosses nothing is as good as it gets: farther ones only lengthen the arrow.
    // (a spot whose arrow still crosses wires is worth a look farther away, up to a point).
    if (best && best.cost < 400 && (best.onWires === 0 || reach >= 4) && best.cost < 400) break;
  }
  return best ? { x: best.x, y: best.y } : { x: target.x, y: target.y - note.h - GRID * 12 };
}
