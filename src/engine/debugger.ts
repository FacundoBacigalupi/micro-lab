/** Stops the program of a board at a line of its sketch, goes on line by line and reads the variables of the sketch. */

/**
 * How to read a variable: a kind and its size in bytes (`i` signed, `u` unsigned, `f` decimal, `b` true or false, `c` character, `p` pointer,
 * `t` the String of Arduino), an array (`a`, how many, of what) or a structure (`s`, its size, and the name, place and shape of its fields).
 */
export type Shape = ['i' | 'u' | 'f' | 'b' | 'c' | 'p' | 't', number] | ['a', number, Shape] | ['s', number, [name: string, offset: number, shape: Shape][]];

export interface Variable {
  name: string;
  /** Address in the memory of the chip: in the RAM of an AVR chip, or in all the memory of the Pico. */
  at: number;
  shape: Shape;
  /** The function a `static` variable belongs to. */
  inside?: string;
}

/** What the compiler says about a sketch (see `scripts/debug-info.mjs`). */
export interface DebugInfo {
  /** Line of the sketch and address in bytes of an instruction that starts it, by turns, in order of address. A line may be more than once. */
  lines: number[];
  vars: Variable[];
}

/** What the core of a chip offers to be stopped. Addresses of instructions are in bytes. */
export interface Stoppable {
  /** Address of the instruction the chip is stopped before, or null while it runs. */
  readonly stoppedAt: number | null;
  /** Asks `accept` before running each instruction at these addresses; if it says yes the chip stops there, until `go`. */
  stopAt(addresses: Iterable<number>, accept: (address: number) => boolean): void;
  go(): void;
  /** Bytes of the RAM, without side effects. */
  peek(address: number, size: number): Uint8Array;
}

/** The most elements of an array that are written out. */
const MOST = 32;

export class Debugger {
  private readonly lineAt = new Map<number, number>();
  private readonly withCode: number[];
  private breaks = new Set<number>();
  /** Going line by line: the next line stops whatever it is. */
  private stepping = false;
  /** The last start of a line that the program went through. */
  private last = { line: 0, address: -1 };

  constructor(
    private readonly chip: Stoppable,
    readonly info: DebugInfo,
  ) {
    for (let i = 0; i < info.lines.length; i += 2) this.lineAt.set(info.lines[i + 1], info.lines[i]);
    this.withCode = [...new Set(this.lineAt.values())].sort((a, b) => a - b);
    this.apply();
  }

  /** The line the program is stopped at (it has not run yet), or null while it runs. */
  get line(): number | null {
    return this.chip.stoppedAt === null ? null : (this.lineAt.get(this.chip.stoppedAt) ?? null);
  }

  /** The line where a program can stop for a line of the text: itself, or the next one that has instructions (a comment has none). */
  lineWithCode(line: number): number | undefined {
    return this.withCode.find((other) => other >= line);
  }

  setBreakpoints(lines: Iterable<number>): void {
    this.breaks = new Set(lines);
    this.apply();
  }

  /** Runs until the next breakpoint. */
  go(): void {
    this.stepping = false;
    this.apply();
    this.chip.go();
  }

  /** Runs until another line of the sketch starts (or the same one again, in a loop of a single line). What a library does is not stopped at. */
  next(): void {
    this.stepping = true;
    this.apply();
    this.chip.go();
  }

  /**
   * The compiler splits a line in pieces and moves some of them out of a loop, so no single instruction stands for a line: the program is in
   * a new line when it comes to a piece of another line than the last one, or back to the same piece.
   */
  private apply(): void {
    this.chip.stopAt(this.stepping || this.breaks.size ? this.lineAt.keys() : [], (address) => {
      const line = this.lineAt.get(address)!;
      const enters = line !== this.last.line || address === this.last.address;
      if (enters) this.last = { line, address };
      if (!enters || !(this.stepping || this.breaks.has(line))) return false;
      this.stepping = false;
      return true;
    });
  }

  /** The variables as text, in the order of the memory. */
  values(): { name: string; inside?: string; text: string }[] {
    return this.info.vars.map(({ name, inside, at, shape }) => ({ name, inside, text: this.read(at, shape) }));
  }

  private read(at: number, shape: Shape): string {
    if (shape[0] === 'a') {
      const [, count, of] = shape;
      if (of[0] === 'c') {
        const bytes = this.chip.peek(at, count);
        const end = bytes.indexOf(0);
        return quote(bytes.subarray(0, end < 0 ? count : end));
      }
      const size = sizeOf(of);
      const items = Array.from({ length: Math.min(count, MOST) }, (_, i) => this.read(at + i * size, of));
      return `[${items.join(', ')}${count > MOST ? ', …' : ''}]`;
    }
    if (shape[0] === 's') return `{ ${shape[2].map(([name, offset, of]) => `${name}: ${this.read(at + offset, of)}`).join(', ')} }`;
    const [kind, size] = shape;
    const bytes = this.chip.peek(at, size);
    if (bytes.length < size) return '?';
    const view = new DataView(bytes.buffer, bytes.byteOffset, size);
    if (size === 8 && kind === 'i') return String(view.getBigInt64(0, true));
    if (size === 8 && kind === 'u') return String(view.getBigUint64(0, true));
    let value = 0;
    for (let i = size - 1; i >= 0; i--) value = value * 256 + bytes[i];
    switch (kind) {
      case 'i': return String(value >= 2 ** (size * 8 - 1) ? value - 2 ** (size * 8) : value);
      case 'f': return size === 4 ? String(Number(view.getFloat32(0, true).toPrecision(7))) : size === 8 ? String(Number(view.getFloat64(0, true).toPrecision(15))) : '?';
      case 'b': return value ? 'true' : 'false';
      case 'c': return value >= 32 && value < 127 ? `'${String.fromCharCode(value)}' (${value})` : String(value);
      case 'p': return value ? `0x${value.toString(16).toUpperCase().padStart(size * 2, '0')}` : 'null';
      // A String is a pointer to its text, the room it has and the length: three numbers of 2 bytes, or of 4 on the Pico.
      case 't': {
        const [text, , length] = size === 12 ? [0, 4, 8].map((i) => view.getUint32(i, true)) : [0, 2, 4].map((i) => view.getUint16(i, true));
        return quote(this.chip.peek(text, Math.min(length, 200)));
      }
      default: return String(value);
    }
  }
}

const quote = (bytes: Uint8Array): string => JSON.stringify(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));

function sizeOf(shape: Shape): number {
  return shape[0] === 'a' ? shape[1] * sizeOf(shape[2]) : shape[1];
}

const KINDS = 'iufbcpt';
const whole = (v: unknown, most: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= most;

function isShape(raw: unknown, depth = 0): raw is Shape {
  if (!Array.isArray(raw) || depth > 10) return false;
  if (raw[0] === 'a') return raw.length === 3 && whole(raw[1], 0xffff) && isShape(raw[2], depth + 1);
  if (raw[0] === 's') return raw.length === 3 && whole(raw[1], 0xffff) && Array.isArray(raw[2]) && raw[2].length <= 100 && raw[2].every((f) => Array.isArray(f) && typeof f[0] === 'string' && whole(f[1], 0xffff) && isShape(f[2], depth + 1));
  return raw.length === 2 && typeof raw[0] === 'string' && raw[0].length === 1 && KINDS.includes(raw[0]) && whole(raw[1], raw[0] === 't' ? 12 : 8) && raw[1] >= (raw[0] === 't' ? 6 : 1);
}

/** The end of the RAM of the Pico, the highest address of any chip. */
const HIGHEST = 0x20042000;

/** The debugging information of a saved part, or undefined when it cannot be used (it may come from a file somebody else made). */
export function cleanDebug(raw: unknown): DebugInfo | undefined {
  const { lines, vars } = (raw ?? {}) as { lines?: unknown; vars?: unknown };
  if (!Array.isArray(lines) || !lines.length || lines.length % 2 || lines.length > 40_000 || !lines.every((n) => whole(n, HIGHEST))) return undefined;
  if (!Array.isArray(vars) || vars.length > 2000) return undefined;
  const good = vars.filter((v) => v && typeof v.name === 'string' && whole(v.at, HIGHEST) && isShape(v.shape));
  return { lines, vars: good.map(({ name, at, shape, inside }) => ({ name, at, shape, ...(typeof inside === 'string' ? { inside } : {}) })) };
}
