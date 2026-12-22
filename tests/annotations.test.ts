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
});

const box = (part: Part) => ({ x: part.x, y: part.y, ...draw.size(part) });
const overlap = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

describe('annotated examples', () => {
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
  it('draw an arrow for every note that points', () => {
    for (const def of EXAMPLES) for (const note of def.circuit.parts.filter((p) => p.target)) expect(draw.arrowPath(note, def.circuit.parts), `${def.id}: ${note.id}`).not.toBeNull();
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
