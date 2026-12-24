/**
 * Orthogonal wire router: A* over a grid, going around parts. Wires from the
 * same output share their path; wires from different outputs avoid running on
 * top of each other.
 */
export interface Point {
  x: number;
  y: number;
}

export interface Box extends Point {
  w: number;
  h: number;
}

export interface Request {
  from: Point;
  to: Point;
  /** Side of the part the wire leaves from and arrives at: -1 left, 1 right. */
  fromSide?: number;
  toSide?: number;
  /** Wires with the same net come from the same output. */
  net: string;
}

export const STEP = 10;
const MARGIN = 6; // free cells around the outermost parts
/** The four directions, in the order the search numbers them: right, down, left, up. */
const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

const TURN = 4;
const CROSS = 3;
const OVERLAP = 40;
const NEAR_PART = 2;
const FOREIGN_PIN = 40;
const WINDOW = 8; // cells of room around the box that holds both ends of a wire

/** A plain three-segment wire, used while dragging and when there is no way through. */
export function elbow(from: Point, to: Point): Point[] {
  const x = to.x > from.x ? Math.round((from.x + to.x) / 2 / STEP) * STEP : from.x + STEP * 2;
  return [from, { x, y: from.y }, { x, y: to.y }, to];
}

export function route(boxes: Box[], requests: Request[]): Point[][] {
  const points = [...requests.flatMap((r) => [r.from, r.to]), ...boxes, ...boxes.map((b) => ({ x: b.x + b.w, y: b.y + b.h }))];
  if (!requests.length) return [];
  const left = Math.floor(Math.min(...points.map((p) => p.x)) / STEP) - MARGIN;
  const top = Math.floor(Math.min(...points.map((p) => p.y)) / STEP) - MARGIN;
  const cols = Math.ceil(Math.max(...points.map((p) => p.x)) / STEP) - left + MARGIN + 1;
  const rows = Math.ceil(Math.max(...points.map((p) => p.y)) / STEP) - top + MARGIN + 1;
  const cells = cols * rows;
  // Absurdly spread out boards are not worth searching.
  if (cells > 250_000) return requests.map((r) => elbow(r.from, r.to));

  const cellOf = (p: Point) => (Math.round(p.y / STEP) - top) * cols + Math.round(p.x / STEP) - left;

  const blocked = new Uint8Array(cells);
  const base = new Float32Array(cells);
  for (const box of boxes) {
    const x0 = Math.round(box.x / STEP) - left;
    const y0 = Math.round(box.y / STEP) - top;
    const x1 = Math.round((box.x + box.w) / STEP) - left;
    const y1 = Math.round((box.y + box.h) / STEP) - top;
    for (let y = y0 - 1; y <= y1 + 1; y++) {
      for (let x = x0 - 1; x <= x1 + 1; x++) {
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) blocked[y * cols + x] = 1;
        else base[y * cols + x] = NEAR_PART;
      }
    }
  }

  // A pin squeezed between two parts still has to be reachable: its stub cell is free even inside the margin of a neighbour.
  for (const r of requests) {
    blocked[cellOf(r.from) + (r.fromSide ?? 1)] = 0;
    blocked[cellOf(r.to) + (r.toSide ?? -1)] = 0;
  }

  // Nets are numbered: comparing numbers in the search is much cheaper than comparing names.
  const netNumbers = new Map<string, number>();
  const numberOf = (net: string) => netNumbers.get(net) ?? (netNumbers.set(net, netNumbers.size), netNumbers.size - 1);

  // The cell right after an output and right before an input belong to that net (-1: no net).
  const stubs = new Int32Array(cells).fill(-1);
  for (const r of requests) {
    stubs[cellOf(r.from) + (r.fromSide ?? 1)] = numberOf(r.net);
    stubs[cellOf(r.to) + (r.toSide ?? -1)] = numberOf(r.net);
  }

  // Per cell and orientation (0 horizontal, 1 vertical), the nets already there.
  const used: (Set<number> | undefined)[] = new Array(cells * 2);
  const result: Point[][] = new Array(requests.length);
  const length = (r: Request) => Math.abs(r.to.x - r.from.x) + Math.abs(r.to.y - r.from.y);
  const order = requests.map((_, i) => i).sort((a, b) => length(requests[a]) - length(requests[b]));

  // `best[state]` only counts when `seen[state]` is the number of the current search: no need to clear the array for each of them.
  const best = new Float64Array(cells * 4);
  const seen = new Uint32Array(cells * 4);
  let search = 0;
  const parent = new Int32Array(cells * 4);
  // A binary heap in typed arrays (priority, cost so far, state): searching makes millions of entries, and objects would cost far more.
  let heapSize = 0;
  let hPriority = new Float64Array(4096);
  let hCost = new Float64Array(4096);
  let hState = new Int32Array(4096);

  const push = (priority: number, cost: number, state: number) => {
    if (heapSize === hPriority.length) {
      const grow = <T extends Float64Array | Int32Array>(array: T): T => {
        const bigger = new (array.constructor as new (n: number) => T)(array.length * 2);
        bigger.set(array);
        return bigger;
      };
      hPriority = grow(hPriority);
      hCost = grow(hCost);
      hState = grow(hState);
    }
    let i = heapSize++;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (hPriority[up] <= priority) break;
      hPriority[i] = hPriority[up];
      hCost[i] = hCost[up];
      hState[i] = hState[up];
      i = up;
    }
    hPriority[i] = priority;
    hCost[i] = cost;
    hState[i] = state;
  };
  /** Takes the entry with the lowest priority; its cost and state are left in `topCost` and `topState`. */
  let topCost = 0;
  let topState = 0;
  const pop = () => {
    topCost = hCost[0];
    topState = hState[0];
    heapSize--;
    if (heapSize) {
      const priority = hPriority[heapSize];
      const cost = hCost[heapSize];
      const state = hState[heapSize];
      let i = 0;
      for (;;) {
        let down = i * 2 + 1;
        if (down >= heapSize) break;
        if (down + 1 < heapSize && hPriority[down + 1] < hPriority[down]) down++;
        if (hPriority[down] >= priority) break;
        hPriority[i] = hPriority[down];
        hCost[i] = hCost[down];
        hState[i] = hState[down];
        i = down;
      }
      hPriority[i] = priority;
      hCost[i] = cost;
      hState[i] = state;
    }
  };

  for (const index of order) {
    const { from, to, fromSide = 1, toSide = -1 } = requests[index];
    const net = numberOf(requests[index].net);
    const start = cellOf(from) + fromSide;
    const goal = cellOf(to) + toSide;
    // Index in DX and DY of the direction the wire leaves in.
    const heading = fromSide > 0 ? 0 : 2;
    const gx = goal % cols;
    const gy = Math.floor(goal / cols);
    const estimate = (cell: number) => (Math.abs((cell % cols) - gx) + Math.abs(Math.floor(cell / cols) - gy));

    let end = -1;
    const sx = start % cols;
    const sy = Math.floor(start / cols);
    // Most wires fit in a window around their two ends: search there first and widen it only if there is no way through.
    for (const room of [WINDOW, WINDOW * 3, Infinity]) {
      const x0 = Math.max(0, Math.min(sx, gx) - room);
      const x1 = Math.min(cols - 1, Math.max(sx, gx) + room);
      const y0 = Math.max(0, Math.min(sy, gy) - room);
      const y1 = Math.min(rows - 1, Math.max(sy, gy) + room);
      search++;
      heapSize = 0;
      seen[start * 4 + heading] = search;
      best[start * 4 + heading] = 0;
      parent[start * 4 + heading] = -1;
      push(estimate(start), 0, start * 4 + heading);

      while (heapSize) {
        pop();
        const cost = topCost;
        const state = topState;
        if (cost > best[state]) continue;
        const cell = state >> 2;
        const dir = state & 3;
        if (cell === goal) {
          end = state;
          break;
        }
        const cy = (cell / cols) | 0;
        const cx = cell - cy * cols;
        for (let next = 0; next < 4; next++) {
          if (next === (dir ^ 2)) continue;
          const x = cx + DX[next];
          const y = cy + DY[next];
          if (x < x0 || y < y0 || x > x1 || y > y1) continue;
          const to = y * cols + x;
          if (blocked[to]) continue;
          const axis = next & 1;
          const along = used[to * 2 + axis];
          const across = used[to * 2 + 1 - axis];
          const shared = along?.has(net) ?? false;
          let step = shared ? 0.5 : 1;
          step += base[to];
          if (next !== dir) step += TURN;
          if (along && !shared) step += OVERLAP;
          if (across && !across.has(net)) step += CROSS;
          const owner = stubs[to];
          if (owner >= 0 && owner !== net) step += FOREIGN_PIN;
          const total = cost + step;
          const key = to * 4 + next;
          if (seen[key] !== search || total < best[key]) {
            seen[key] = search;
            best[key] = total;
            parent[key] = state;
            push(total + estimate(to), total, key);
          }
        }
      }
      if (end >= 0) break;
    }

    if (end < 0) {
      result[index] = elbow(from, to);
      continue;
    }

    const path: number[] = [];
    for (let state = end; state >= 0; state = parent[state]) path.push(state >> 2);
    path.reverse();
    const all = [cellOf(from), ...path, cellOf(to)];
    for (let i = 1; i < all.length; i++) {
      const axis = Math.abs(all[i] - all[i - 1]) === 1 ? 0 : 1;
      for (const cell of [all[i - 1], all[i]]) (used[cell * 2 + axis] ??= new Set()).add(net);
    }
    result[index] = corners(all.map((c) => ({ x: ((c % cols) + left) * STEP, y: (Math.floor(c / cols) + top) * STEP })));
  }
  return result;
}

/** Keeps only the ends and the turns of a path. */
function corners(path: Point[]): Point[] {
  return path.filter((p, i) => {
    const a = path[i - 1];
    const b = path[i + 1];
    return !a || !b || !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
  });
}

/** Points where the wires of one net branch, to tell them apart from crossings. */
export function junctions(paths: Point[][]): Point[] {
  const neighbours = new Map<string, Set<string>>();
  const link = (a: string, b: string) => (neighbours.get(a) ?? neighbours.set(a, new Set()).get(a)!).add(b);
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1];
      const b = path[i];
      const steps = (Math.abs(b.x - a.x) + Math.abs(b.y - a.y)) / STEP;
      for (let s = 0; s < steps; s++) {
        const at = (k: number) => `${a.x + ((b.x - a.x) * k) / steps},${a.y + ((b.y - a.y) * k) / steps}`;
        link(at(s), at(s + 1));
        link(at(s + 1), at(s));
      }
    }
  }
  return [...neighbours]
    .filter(([, others]) => others.size > 2)
    .map(([key]) => {
      const [x, y] = key.split(',').map(Number);
      return { x, y };
    });
}

let junctionCache = { paths: new Map<string, Point[]>(), nets: new Map<string, Point[]>() };

/**
 * The junctions of one net, kept while `paths` is the same map: they only change when the routes do,
 * and the editor draws them on every frame. Routes that are drawn while dragging come in a new map each time, so they are never reused.
 */
export function netJunctions(paths: Map<string, Point[]>, net: string, wires: string[]): Point[] {
  if (junctionCache.paths !== paths) junctionCache = { paths, nets: new Map() };
  let dots = junctionCache.nets.get(net);
  if (!dots) junctionCache.nets.set(net, (dots = junctions(wires.map((id) => paths.get(id)!))));
  return dots;
}
