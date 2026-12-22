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

/** Examples with more wires than this are annotated when they are opened, not when the page loads. */
const HEAVY = 120;

/** The room a part takes, with the name it shows under it. */
const boxOf = (part: Part): Box => {
  const { w, h } = size(part);
  return { x: part.x, y: part.y, w, h: part.label && part.type !== 'note' && part.type !== 'frame' ? h + 18 : h };
};
const touches = (a: Box, b: Box, margin: number) => a.x < b.x + b.w + margin && a.x + a.w + margin > b.x && a.y < b.y + b.h + margin && a.y + a.h + margin > b.y;
const snap = (value: number) => Math.round(value / GRID) * GRID;
const centre = (box: Box): Point => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** How much an example with notes is spread out, sideways and down: less the bigger it already is. */
const stretch = (extent: number, most: number, budget: number) => Math.min(most, Math.max(1.15, budget / Math.max(extent, 1)));

/**
 * Puts the frames and the notes that point on the examples that have them (`GROUPS` and `CALLOUTS`): a frame
 * is drawn around its parts, and each note goes to a free spot beside the part it explains, so that nothing
 * needs a position written by hand. Run once, after the examples are built.
 */
export function annotate(defs: ChipDef[], includeHeavy = false): void {
  for (const def of defs) {
    if (def.circuit.parts.some((p) => p.type === 'frame' || p.target)) continue;
    // Routing every wire of a big example takes seconds: it is left for when the example is opened.
    const heavy = def.circuit.wires.length > HEAVY;
    if (heavy && !includeHeavy) continue;
    const parts = def.circuit.parts;
    // Room for the notes: the parts of an example that has notes are spread apart from the top left corner.
    if (CALLOUTS[def.id]?.length) {
      const solid = parts.filter((p) => !(p.type === 'note' && !p.target));
      const left = Math.min(...solid.map((p) => p.x));
      const top = Math.min(...solid.map((p) => p.y));
      const width = Math.max(...solid.map((p) => p.x + size(p).w)) - left;
      const height = Math.max(...solid.map((p) => p.y + size(p).h)) - top;
      const sx = stretch(width, 1.7, 1250);
      const sy = stretch(height, 1.35, 650);
      for (const part of solid) Object.assign(part, { x: snap(left + (part.x - left) * sx), y: snap(top + (part.y - top) * sy) });
    }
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
    const taken: Box[] = parts.filter((p) => p.type !== 'frame').map(boxOf);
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
    // Where the wires run (before the notes: they go around them later), so that a note keeps off them.
    const wires: Box[] = [];
    // A big circuit is not routed here either: the notes only keep a little less clear of its wires.
    if (CALLOUTS[def.id]?.length && !heavy) {
      for (const path of routeCircuit(def.circuit).values()) {
        for (let k = 1; k < path.length; k++) {
          const [p, q] = [path[k - 1], path[k]];
          wires.push({ x: Math.min(p.x, q.x) - 3, y: Math.min(p.y, q.y) - 3, w: Math.abs(p.x - q.x) + 6, h: Math.abs(p.y - q.y) + 6 });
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
      Object.assign(note, place(note, parts, boxOf(target), side, aim, !!on, taken, lines, edges, wires));
      // The arrow as it is drawn: it leaves the edge of the note nearest to what it points at.
      const shaft = arrowShaft(note, parts);
      lines.push(shaft ? [shaft.start, shaft.tip] : [centre(boxOf(note)), aim]);
      parts.push(note);
      taken.push(boxOf(note));
    });
    // Nothing starts left of or above the corner of the board.
    const left = Math.min(...parts.map((p) => p.x));
    const top = Math.min(...parts.map((p) => p.y - (p.type === 'frame' ? 13 : 0)));
    const dx = left < GRID ? snap(GRID - left) : 0;
    const dy = top < GRID ? snap(GRID - top) : 0;
    if (dx || dy) for (const part of parts) Object.assign(part, { x: part.x + dx, y: part.y + dy });
  }
}

/** Whether the segment `a`-`b` crosses the segment `c`-`d` (they do not count when they only share an end). */
function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const side = (p: Point, q: Point, r: Point) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const near = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y) < 2;
  if (near(a, c) || near(a, d) || near(b, c) || near(b, d)) return false;
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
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
function place(noteOf: Part, parts: Part[], target: Box, wanted: 'top' | 'bottom' | 'left' | 'right', aim: Point, toPin: boolean, taken: Box[], lines: [Point, Point][], edges: Box[], wires: Box[]): Point {
  const note = boxOf(noteOf);
  let best: (Point & { cost: number }) | undefined;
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
        const cost = Math.hypot(from.x - aim.x, from.y - aim.y) + (side === wanted ? 0 : 120) + (crosses(from, to, solid) ? 400 : 0) + (lines.some(([a, b]) => crosses(a, b, [box])) ? 400 : 0) + (wires.some((wire) => touches(box, wire, 2)) ? 250 : 0) + (crosses(from, to, wires) ? 40 : 0) + lines.filter(([a, b]) => segmentsCross(a, b, from, to)).length * 300;
        if (!best || cost < best.cost) best = { x: box.x, y: box.y, cost };
      }
    }
    // A spot found at this distance that crosses nothing is as good as it gets: farther ones only lengthen the arrow.
    if (best && best.cost < 400) break;
  }
  return best ?? { x: target.x, y: target.y - note.h - GRID * 12 };
}
