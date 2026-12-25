import { chipId } from '../engine/parts';
import type { Part } from '../engine/types';
import { drawPart, partName, size, type Extra } from './draw';
import { chipName, resolve } from './store';

/**
 * The screens of what is inside a chip, shown live above it, so that what goes on inside is seen from outside. Which ones is a choice
 * of each placed chip (`Part.screens`, by path inside it); they are only drawn, so the pins of the chip do not move.
 */
const SCREENS = new Set<string>(['lcd', 'oled', 'oledspi', 'oled1327', 'matrix', 'hex', 'seg7']);
/** Shown without being asked for: a digit is often only a part of what a chip does. */
const AT_ONCE = new Set<string>(['lcd', 'oled', 'oledspi', 'oled1327', 'matrix']);
const SCALE = 0.7;
const SPACE = 8;
/** A row of screens is not wider than this. */
const ROW = 480;

export interface InnerScreen {
  /** Where it is inside the chip, such as `a/b`. */
  path: string;
  part: Part;
}

const inner = (part: Part): Part[] => {
  const id = chipId(part.type);
  return (id !== undefined && resolve(id)?.circuit.parts) || [];
};

/** Every screen inside a chip, through the chips it has, with a name that tells them apart. */
export function screensInside(part: Part): (InnerScreen & { name: string })[] {
  const walk = (owner: Part, path: string, title: string, seen: string[]): (InnerScreen & { name: string })[] =>
    inner(owner).flatMap((p) => {
      if (SCREENS.has(p.type)) return [{ path: path + p.id, part: p, name: `${title}${partName(p.type as Parameters<typeof partName>[0])}` }];
      const id = chipId(p.type);
      return id === undefined || seen.includes(id) || seen.length > 8 ? [] : walk(p, `${path}${p.id}/`, `${title}${chipName(id) ?? '?'} › `, [...seen, id]);
    });
  const found = walk(part, '', '', []);
  // Two with one name are told apart by their id.
  return found.map((s) => (found.some((o) => o !== s && o.name === s.name) ? { ...s, name: `${s.name} (${s.path})` } : s));
}

/** The screens a placed chip shows: the ones chosen that are still there, or the ones it shows at once. */
export function screensShown(part: Part): InnerScreen[] {
  if (chipId(part.type) === undefined) return [];
  if (!part.screens) return inner(part).filter((p) => AT_ONCE.has(p.type)).map((p) => ({ path: p.id, part: p }));
  return part.screens.flatMap((path) => {
    const found = path.split('/').reduce<Part | undefined>((at, id) => at && inner(at).find((p) => p.id === id), part);
    return found && SCREENS.has(found.type) ? [{ path, part: found }] : [];
  });
}

interface Placed extends InnerScreen {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where the screens go, from the corner of the chip: in rows above it, centred. */
function placed(part: Part): Placed[] {
  const rows: Placed[][] = [];
  let wide = Infinity;
  for (const screen of screensShown(part)) {
    const { w, h } = size(screen.part);
    const box = { ...screen, x: 0, y: 0, w: w * SCALE, h: h * SCALE };
    if (wide + SPACE + box.w > ROW) {
      rows.push([]);
      wide = -SPACE;
    }
    rows.at(-1)!.push(box);
    wide += SPACE + box.w;
  }
  const middle = size(part).w / 2;
  let bottom = -SPACE;
  for (const row of rows.reverse()) {
    const width = row.reduce((sum, box) => sum + box.w + SPACE, -SPACE);
    const height = Math.max(...row.map((box) => box.h));
    let x = middle - width / 2;
    for (const box of row) {
      Object.assign(box, { x, y: bottom - box.h });
      x += box.w + SPACE;
    }
    bottom -= height + SPACE;
  }
  return rows.flat();
}

/** The box of the screens above a chip, from the corner of the chip; null when it shows none. */
export function faceBox(part: Part): { x: number; y: number; w: number; h: number } | null {
  const boxes = placed(part);
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

/** The box that parts take on the board, with the screens above the chips. */
export function around(parts: Part[], below = 0): { left: number; top: number; width: number; height: number } {
  const boxes = parts.flatMap((p) => {
    const face = faceBox(p);
    const { w, h } = size(p);
    return [{ x: p.x, y: p.y, w, h: h + below }, ...(face ? [{ ...face, x: p.x + face.x, y: p.y + face.y }] : [])];
  });
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  return { left, top, width: Math.max(...boxes.map((b) => b.x + b.w)) - left, height: Math.max(...boxes.map((b) => b.y + b.h)) - top };
}

/** The drawing of the screens above a chip; `read` gives the live values of the part at a path inside it. */
export function drawFace(part: Part, read: (path: string, screen: Part) => { level: (side: 'i' | 'o', index: number) => number; extra: Extra }): string {
  return placed(part)
    .map(({ path, part: screen, x, y }) => {
      const { level, extra } = read(path, screen);
      return `<g class="face" transform="translate(${x} ${y}) scale(${SCALE})">${drawPart(screen, level, { ...extra, bare: true })}</g>`;
    })
    .join('');
}
