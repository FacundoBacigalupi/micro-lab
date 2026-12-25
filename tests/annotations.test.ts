import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ChipDef, Part } from '../src/engine/types';

// The interface code reads the browser's storage when it loads: give it an empty one.
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
vi.stubGlobal('navigator', { language: 'es' });

let EXAMPLES: ChipDef[];
let CALLOUTS: typeof import('../src/engine/annotations').CALLOUTS;
let GROUPS: typeof import('../src/engine/annotations').GROUPS;
let draw: typeof import('../src/ui/draw');

beforeAll(async () => {
  ({ EXAMPLES } = await import('../src/engine/examples'));
  ({ CALLOUTS, GROUPS } = await import('../src/engine/annotations'));
  draw = await import('../src/ui/draw');
  const { annotate } = await import('../src/ui/annotate');
  annotate(EXAMPLES);
}, 120000);

const box = (part: Part) => ({ x: part.x, y: part.y, ...draw.size(part) });
const overlap = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

describe('annotated examples', () => {
  it('are left as they are by a second pass', async () => {
    const { annotate } = await import('../src/ui/annotate');
    const before = JSON.stringify(EXAMPLES);
    annotate(EXAMPLES);
    expect(JSON.stringify(EXAMPLES) === before).toBe(true);
  });
  it('only mention examples, parts and pins that exist', () => {
    for (const id of new Set([...Object.keys(CALLOUTS), ...Object.keys(GROUPS)])) {
      const def = EXAMPLES.find((e) => e.id === id);
      expect(def, `example ${id}`).toBeDefined();
      const parts = def!.circuit.parts;
      for (const { target } of CALLOUTS[id] ?? []) {
        const [part, pin] = target.split(':');
        const found = parts.find((p) => p.id === part);
        expect(found, `${id}: ${target}`).toBeDefined();
        for (const name of pin ? pin.split(',') : []) expect(draw.pinByLabel(found!, name), `${id}: pin ${target}`).not.toBeNull();
      }
      for (const group of GROUPS[id] ?? []) for (const part of group.parts) expect(parts.some((p) => p.id === part), `${id}: ${part}`).toBe(true);
    }
  });
  it('write every text in both languages', () => {
    for (const list of Object.values(CALLOUTS)) for (const { text } of list) expect(text.es.length > 3 && text.en.length > 3).toBe(true);
    for (const list of Object.values(GROUPS)) for (const { title } of list) expect(title.es.length > 1 && title.en.length > 1).toBe(true);
  });
  it('put each note that points where it covers no part and no other note', () => {
    for (const def of EXAMPLES) {
      const notes = def.circuit.parts.filter((p) => p.type === 'note');
      const solid = def.circuit.parts.filter((p) => p.type !== 'frame' && p.type !== 'note');
      for (const note of notes.filter((n) => n.target)) {
        for (const part of solid) expect(overlap(box(note), box(part)), `${def.id}: ${note.id} over ${part.id}`).toBe(false);
        for (const other of notes.filter((n) => n !== note)) expect(overlap(box(note), box(other)), `${def.id}: ${note.id} over ${other.id}`).toBe(false);
      }
    }
  });
  it('leave a gap between the parts of every example', () => {
    const bad: string[] = [];
    for (const def of EXAMPLES) {
      const solid = def.circuit.parts.filter((p) => p.type !== 'frame' && p.type !== 'note');
      solid.forEach((a, i) => {
        for (const b of solid.slice(i + 1)) if (overlap(box(a), { x: box(b).x - 10, y: box(b).y - 4, w: box(b).w + 20, h: box(b).h + 8 })) bad.push(`${def.id}: ${a.id} and ${b.id}`);
      });
    }
    expect(bad).toEqual([]);
  });
  it('draw an arrow for every note that points', () => {
    for (const def of EXAMPLES) for (const note of def.circuit.parts.filter((p) => p.target)) expect(draw.arrowPath(note, def.circuit.parts), `${def.id}: ${note.id}`).not.toBeNull();
  });
  it('draw each arrow without crossing another note, another arrow or a part that is not its target', () => {
    type Segment = [number, number, number, number];
    const shaft = (path: string): Segment => {
      const [, a, b, c, d] = /M([-\d.]+) ([-\d.]+) L([-\d.]+) ([-\d.]+)/.exec(path.slice(path.lastIndexOf('M', path.indexOf('L') )))!.map(Number) as number[];
      return [a, b, c, d] as Segment;
    };
    const crossesBox = ([x1, y1, x2, y2]: Segment, b: ReturnType<typeof box>) => {
      // Sample along the segment, leaving the ends out: an arrow starts on the edge of its note and ends at its target.
      for (let i = 1; i < 40; i++) {
        const x = x1 + ((x2 - x1) * i) / 40;
        const y = y1 + ((y2 - y1) * i) / 40;
        if (x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h) return true;
      }
      return false;
    };
    const cross = (p: Segment, q: Segment) => {
      const d = (p[2] - p[0]) * (q[3] - q[1]) - (p[3] - p[1]) * (q[2] - q[0]);
      if (d === 0) return false;
      const t = ((q[0] - p[0]) * (q[3] - q[1]) - (q[1] - p[1]) * (q[2] - q[0])) / d;
      const u = ((q[0] - p[0]) * (p[3] - p[1]) - (q[1] - p[1]) * (p[2] - p[0])) / d;
      return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
    };
    const bad: string[] = [];
    for (const def of EXAMPLES) {
      const parts = def.circuit.parts;
      const arrows = parts.filter((p) => p.target).map((note) => ({ note, segment: shaft(draw.arrowPath(note, parts)!) }));
      for (const { note, segment } of arrows) {
        const target = note.target!.split(':')[0];
        for (const part of parts.filter((p) => p.type !== 'frame' && p.id !== note.id && p.id !== target)) {
          if (crossesBox(segment, box(part))) bad.push(`${def.id}: arrow of ${note.id} crosses ${part.type === 'note' ? 'note' : 'part'} ${part.id}`);
        }
        for (const other of arrows.filter((a) => a.note.id > note.id)) if (cross(segment, other.segment)) bad.push(`${def.id}: arrow of ${note.id} crosses the arrow of ${other.note.id}`);
      }
    }
    expect(bad).toEqual([]);
  });
  it('surround the parts of a frame with room to spare', () => {
    for (const def of EXAMPLES) {
      (GROUPS[def.id] ?? []).forEach((group, i) => {
        const frame = def.circuit.parts.find((p) => p.id === `frame-${i}`)!;
        for (const id of group.parts) {
          const part = box(def.circuit.parts.find((p) => p.id === id)!);
          expect(part.x >= frame.x && part.y >= frame.y && part.x + part.w <= frame.x + frame.w! && part.y + part.h <= frame.y + frame.h!, `${def.id}: ${id} in frame ${i}`).toBe(true);
        }
      });
    }
  });
  it('keep a frame clear of the parts that do not belong to it', () => {
    const bad: string[] = [];
    for (const def of EXAMPLES) {
      (GROUPS[def.id] ?? []).forEach((group, i) => {
        const frame = box(def.circuit.parts.find((p) => p.id === `frame-${i}`)!);
        for (const part of def.circuit.parts.filter((p) => p.type !== 'frame' && p.type !== 'note' && !group.parts.includes(p.id))) {
          if (overlap(frame, box(part))) bad.push(`${def.id}: frame ${i} over ${part.id}`);
        }
      });
    }
    expect(bad).toEqual([]);
  });
});

describe('wave drawing', () => {
  it('keeps the drawing small when a bus leaves hundreds of thousands of changes', async () => {
    const changes = Array.from({ length: 400_000 }, (_, i) => ({ time: i * 0.01, value: i % 2 }));
    const started = Date.now();
    const { drawWaves } = await import('../src/ui/waves');
    const { svg } = drawWaves([{ name: 'scl', changes }], 4000, 10_000, 800);
    expect(Date.now() - started).toBeLessThan(500);
    expect(svg.length).toBeLessThan(20_000);
  });
  it('still draws plain edges as they are', async () => {
    const { drawWaves } = await import('../src/ui/waves');
    const { svg } = drawWaves([{ name: 'a', changes: [{ time: 0, value: 0 }, { time: 1000, value: 1 }, { time: 2000, value: 0 }] }], 3000, 10_000, 800);
    const line = /class="wave-line" d="([^"]*)"/.exec(svg)![1];
    expect(line.match(/ V/g)).toHaveLength(2);
  });
});
