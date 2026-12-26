// Reads the debugging information (DWARF 2 to 4) that the compiler leaves in the ELF file of a sketch: which instruction starts each
// line of the sketch, and where its variables are in memory. Only what was written in the .ino counts, not the libraries.

/** An unsigned little-endian number. It also runs in the page, which has no `Buffer`. */
const number = (bytes, at, size) => {
  let value = 0;
  for (let i = size - 1; i >= 0; i--) {
    if (at + i >= bytes.length) throw new RangeError('The file ends too soon');
    value = value * 256 + bytes[at + i];
  }
  return value;
};

const text = (bytes, at) => {
  let end = at;
  while (bytes[end]) end++;
  return new TextDecoder().decode(bytes.subarray(at, end));
};

/** The sections of a little-endian 32-bit ELF file, by name. */
function sectionsOf(elf) {
  if (elf.length < 52 || number(elf, 0, 4) !== 0x464c457f || elf[4] !== 1 || elf[5] !== 1) return undefined;
  const table = number(elf, 32, 4);
  const size = number(elf, 46, 2);
  const header = (i) => {
    const at = table + i * size;
    return { name: number(elf, at, 4), offset: number(elf, at + 16, 4), size: number(elf, at + 20, 4) };
  };
  const body = ({ offset, size: length }) => elf.subarray(offset, offset + length);
  const names = body(header(number(elf, 50, 2)));
  const sections = {};
  for (let i = 1; i < number(elf, 48, 2); i++) sections[text(names, header(i).name)] = body(header(i));
  return sections;
}

/** Reads values one after the other. */
class Reader {
  constructor(bytes, at = 0) {
    this.bytes = bytes;
    this.at = at;
  }
  uint(size) {
    // An 8-byte value only has to be skipped: no address or offset here needs more than 4.
    const value = number(this.bytes, this.at, Math.min(size, 6));
    this.at += size;
    return value;
  }
  uleb() {
    let value = 0;
    for (let shift = 1; ; shift *= 128) {
      const byte = this.uint(1);
      value += (byte & 127) * shift;
      if (byte < 128) return value;
    }
  }
  sleb() {
    let value = 0;
    for (let shift = 1; ; shift *= 128) {
      const byte = this.uint(1);
      value += (byte & 127) * shift;
      if (byte < 128) return byte & 64 ? value - shift * 128 : value;
    }
  }
  string() {
    const value = text(this.bytes, this.at);
    while (this.bytes[this.at++]);
    return value;
  }
  block(size) {
    this.at += size;
    return this.bytes.subarray(this.at - size, this.at);
  }
}

/** One table of lines: its files (numbered from 1) and, for each sequence of instructions, its rows. */
function lineTable(bytes, offset) {
  const r = new Reader(bytes, offset);
  const length = r.uint(4);
  const end = r.at + length;
  const version = r.uint(2);
  if (version < 2 || version > 4) return { end, files: [], sequences: [] };
  const headerLength = r.uint(4);
  const program = r.at + headerLength;
  const step = r.uint(1);
  if (version === 4) r.uint(1);
  const byDefault = r.uint(1) !== 0;
  const base = (r.uint(1) << 24) >> 24;
  const range = r.uint(1);
  const opcodeBase = r.uint(1);
  const lengths = [0];
  for (let i = 1; i < opcodeBase; i++) lengths.push(r.uint(1));
  while (r.bytes[r.at]) r.string();
  r.at++;
  const files = [''];
  const file = () => {
    files.push(r.string());
    r.uleb();
    r.uleb();
    r.uleb();
  };
  while (r.bytes[r.at]) file();
  r.at = program;
  const sequences = [];
  let rows = [];
  let state;
  const reset = () => (state = { address: 0, file: 1, line: 1, statement: byDefault });
  const row = () => rows.push({ ...state });
  reset();
  while (r.at < end) {
    const op = r.uint(1);
    if (op >= opcodeBase) {
      const special = op - opcodeBase;
      state.address += Math.floor(special / range) * step;
      state.line += base + (special % range);
      row();
    } else if (op === 0) {
      const size = r.uleb();
      const next = r.at + size;
      const what = r.uint(1);
      if (what === 1) {
        sequences.push(rows);
        rows = [];
        reset();
      } else if (what === 2) state.address = r.uint(size - 1);
      else if (what === 3) file();
      r.at = next;
    } else if (op === 1) row();
    else if (op === 2) state.address += r.uleb() * step;
    else if (op === 3) state.line += r.sleb();
    else if (op === 4) state.file = r.uleb();
    else if (op === 6) state.statement = !state.statement;
    else if (op === 8) state.address += Math.floor((255 - opcodeBase) / range) * step;
    else if (op === 9) state.address += r.uint(2);
    else for (let i = 0; i < lengths[op]; i++) r.uleb();
  }
  return { end, files, sequences };
}

const isSketch = (file) => /\.ino$/.test(file ?? '');

/** The lowest address of a list of ranges. */
function lowest(bytes, offset, base) {
  if (!bytes || offset === undefined) return undefined;
  let least;
  for (let at = offset; ; at += 8) {
    const [from, to] = [number(bytes, at, 4), number(bytes, at + 4, 4)];
    if (!from && !to) return least;
    if (from === 0xffffffff) base = to;
    else if (from !== to && !(least <= base + from)) least = base + from;
  }
}

/** Pairs of line and address, one after the other: where the instructions of each line of the sketch start, in order of address. */
function linesOf(sections, entries) {
  const bytes = sections['.debug_line'];
  const starts = new Map();
  for (let at = 0; at < bytes.length; ) {
    const { end, files, sequences } = lineTable(bytes, at);
    for (const rows of sequences) {
      // A function that was thrown away keeps its lines, at address 0.
      if (!rows.length || rows[0].address === 0) continue;
      let before = 0;
      rows.forEach((row, i) => {
        const line = isSketch(files[row.file]) ? row.line : 0;
        // Of several rows for the same instruction the last one counts, but one of the sketch goes before one of a library.
        // (A newer GCC adds rows that start no statement after the one that does: they do not take its place.)
        for (let j = i + 1; rows[j]?.address === row.address; j++) if (!line || (rows[j].statement && isSketch(files[rows[j].file]))) return;
        if (line && line !== before && row.statement) starts.set(row.address, line);
        if (row.statement || !line) before = line;
      });
    }
    at = end;
  }
  // A call whose function was put in place of it may have no row of its own: the entry of that function says where it was called.
  for (const { tag, at, files, unit } of entries.values()) {
    if (tag !== TAG.inlined || !isSketch(files[at[AT.callFile]])) continue;
    const address = at[AT.low] ?? lowest(sections['.debug_ranges'], at[AT.ranges], unit.at[AT.low] ?? 0);
    if (address && !starts.has(address)) starts.set(address, at[AT.callLine]);
  }
  return [...starts].sort((a, b) => a[0] - b[0]).flatMap(([address, line]) => [line, address]);
}

const TAG = { array: 0x01, class: 0x02, enumeration: 0x04, member: 0x0d, pointer: 0x0f, reference: 0x10, structure: 0x13, typedef: 0x16, union: 0x17, inlined: 0x1d, subrange: 0x21, base: 0x24, constant: 0x26, subprogram: 0x2e, variable: 0x34, volatile: 0x35 };
const AT = { location: 0x02, name: 0x03, byteSize: 0x0b, lines: 0x10, low: 0x11, upper: 0x2f, origin: 0x31, count: 0x37, place: 0x38, file: 0x3a, encoding: 0x3e, specification: 0x47, type: 0x49, ranges: 0x55, callFile: 0x58, callLine: 0x59 };

/** Every entry of `.debug_info` by its offset: tag, attributes, children and parent. */
function entriesOf(sections) {
  const info = sections['.debug_info'];
  const strings = sections['.debug_str'];
  const entries = new Map();
  for (let start = 0; start < info.length; ) {
    const r = new Reader(info, start);
    const end = r.uint(4) + r.at;
    const version = r.uint(2);
    const abbreviations = r.uint(4);
    const addressSize = r.uint(1);
    if (version >= 2 && version <= 4) {
      const kinds = new Map();
      const a = new Reader(sections['.debug_abbrev'], abbreviations);
      for (let code = a.uleb(); code; code = a.uleb()) {
        const kind = { tag: a.uleb(), children: a.uint(1), fields: [] };
        for (let name = a.uleb(), form = a.uleb(); name || form; name = a.uleb(), form = a.uleb()) kind.fields.push([name, form]);
        kinds.set(code, kind);
      }
      const read = (form) => {
        switch (form) {
          case 0x01: return r.uint(addressSize);
          case 0x03: return r.block(r.uint(2));
          case 0x04: return r.block(r.uint(4));
          case 0x05: return r.uint(2);
          case 0x06: case 0x17: return r.uint(4);
          case 0x07: case 0x20: return r.uint(8);
          case 0x08: return r.string();
          case 0x09: case 0x18: return r.block(r.uleb());
          case 0x0a: return r.block(r.uint(1));
          case 0x0b: case 0x0c: return r.uint(1);
          case 0x0d: return r.sleb();
          case 0x0e: return text(strings, r.uint(4));
          case 0x0f: return r.uleb();
          case 0x10: return r.uint(version === 2 ? addressSize : 4);
          case 0x11: return start + r.uint(1);
          case 0x12: return start + r.uint(2);
          case 0x13: return start + r.uint(4);
          case 0x14: return start + r.uint(8);
          case 0x15: return start + r.uleb();
          case 0x16: return read(r.uleb());
          case 0x19: return 1;
          default: throw new Error(`Unknown DWARF form ${form}`);
        }
      };
      let parent;
      let files = [];
      let unit;
      while (r.at < end) {
        const offset = r.at;
        const kind = kinds.get(r.uleb());
        if (!kind) {
          parent = parent?.parent;
          continue;
        }
        const entry = { tag: kind.tag, at: {}, children: [], parent, files };
        entry.unit = unit ??= entry;
        for (const [name, form] of kind.fields) entry.at[name] = read(form);
        if (!parent && entry.at[AT.lines] !== undefined) files = entry.files = lineTable(sections['.debug_line'], entry.at[AT.lines]).files;
        entries.set(offset, entry);
        parent?.children.push(entry);
        if (kind.children) parent = entry;
      }
    }
    start = end;
  }
  return entries;
}

/**
 * Where the variables of a chip may be, and what to take from their addresses, by the kind of machine of the ELF file: avr-gcc keeps the RAM
 * apart from the flash by adding 0x800000. On the ARM of the Pico the constants are in the flash.
 */
const MEMORY = { 83: { from: 0x800000, to: 0x80ffff, less: 0x800000 }, 40: { from: 0x10000000, to: 0x20041fff, less: 0 } };

/** The variables of the sketch with a fixed place in memory: the global ones and the `static` ones of a function. */
function variablesOf(entries, { from, to, less }) {
  /** An attribute of an entry, or of the one it completes. */
  const attribute = (entry, name) => {
    for (let at = entry, i = 0; at && i < 5; i++) {
      if (at.at[name] !== undefined) return { value: at.at[name], entry: at };
      at = entries.get(at.at[AT.origin] ?? at.at[AT.specification]);
    }
    return undefined;
  };
  const inSketch = (entry) => {
    const file = attribute(entry, AT.file);
    return !!file && isSketch(file.entry.files[file.value]);
  };
  /** How to read a type, or undefined for what is not worth showing (the objects of the libraries). */
  const shapeOf = (offset, depth = 0) => {
    const entry = entries.get(offset);
    if (!entry || depth > 8) return undefined;
    const size = entry.at[AT.byteSize];
    switch (entry.tag) {
      case TAG.typedef: case TAG.constant: case TAG.volatile:
        return shapeOf(entry.at[AT.type], depth);
      case TAG.pointer: case TAG.reference:
        return ['p', size ?? 2];
      case TAG.enumeration:
        return ['u', size];
      case TAG.base: {
        const encoding = entry.at[AT.encoding];
        if (encoding === 2) return ['b', size];
        if (encoding === 4) return ['f', size];
        if (entry.at[AT.name] === 'char') return ['c', size];
        return [encoding === 5 || encoding === 6 ? 'i' : 'u', size];
      }
      case TAG.array: {
        let shape = shapeOf(entry.at[AT.type], depth + 1);
        const counts = entry.children.filter((c) => c.tag === TAG.subrange).map((c) => c.at[AT.count] ?? (c.at[AT.upper] ?? -1) + 1);
        for (const count of counts.reverse()) if (shape) shape = count > 0 && count < 65536 ? ['a', count, shape] : undefined;
        return shape;
      }
      case TAG.structure: case TAG.class: {
        if (entry.at[AT.name] === 'String') return ['t', size];
        if (!inSketch(entry)) return undefined;
        const fields = [];
        for (const member of entry.children) {
          const place = member.at[AT.place];
          if (member.tag !== TAG.member || place === undefined || !member.at[AT.name]) continue;
          const shape = shapeOf(member.at[AT.type], depth + 1);
          // DWARF 2 gives the place as an expression: "plus so much".
          const offset = typeof place === 'number' ? place : place[0] === 0x23 ? new Reader(place, 1).uleb() : undefined;
          if (shape && offset !== undefined) fields.push([member.at[AT.name], offset, shape]);
        }
        return fields.length ? ['s', size, fields] : undefined;
      }
      default:
        return undefined;
    }
  };
  const found = new Map();
  for (const entry of entries.values()) {
    const where = entry.at[AT.location];
    if (entry.tag !== TAG.variable || typeof where !== 'object' || where[0] !== 3 || where.length !== 5 || !inSketch(entry)) continue;
    const address = number(where, 1, 4);
    const at = address - less;
    const name = attribute(entry, AT.name)?.value;
    const type = attribute(entry, AT.type)?.value;
    if (address < from || address > to || !name || type === undefined || found.has(at)) continue;
    const shape = shapeOf(type);
    if (!shape) continue;
    // The name of the function a `static` variable belongs to.
    let owner = entry.parent;
    while (owner && attribute(owner, AT.name) === undefined) owner = owner.parent;
    const inside = owner?.parent ? attribute(owner, AT.name)?.value : undefined;
    found.set(at, { name, at, shape, ...(inside ? { inside } : {}) });
  }
  return [...found.values()].sort((a, b) => a.at - b.at);
}

/** What the debugger needs to know about a sketch, for an AVR chip or the Pico; undefined when the file has nothing that can be used. */
export function debugInfo(elf) {
  try {
    const sections = sectionsOf(elf);
    if (!sections?.['.debug_line'] || !sections['.debug_info'] || !sections['.debug_abbrev']) return undefined;
    const entries = entriesOf(sections);
    const lines = linesOf(sections, entries);
    const memory = MEMORY[number(elf, 18, 2)];
    return lines.length && memory ? { lines, vars: variablesOf(entries, memory) } : undefined;
  } catch {
    // A sketch that cannot be debugged still runs.
    return undefined;
  }
}
