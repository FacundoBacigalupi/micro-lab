import { CONDITIONS, FLASH_START, Op, RAM_START } from './pico-ops';

/** What a compiled block needs to know about the program it was made from. */
export interface BlockEnv {
  /** The decoded entry of the halfword at an index (decoding it first when needed). */
  entryAt(index: number): number;
  readonly imm: Int32Array;
  /** The program counter of the halfword at an index: the indexes run over the program in the flash and then, after a gap, over the RAM. */
  pcOf(index: number): number;
  /** The index of the instruction at an address, or -1 when it is not in the part of the flash or the RAM the decoder covers. */
  indexOf(address: number): number;
  /** The index after the last halfword of the flash that is covered (the place the flash ends and the gap begins). */
  readonly split: number;
  /** How many halfwords the decoder covers, the gap and the RAM included. */
  readonly limit: number;
  /** Whether code from the RAM has been decoded: then stores to the RAM must check that they do not hit it. */
  readonly ramCode: boolean;
  readonly ramBytes: number;
  readonly flashBytes: number;
  readonly flash32: Uint32Array;
  readonly arrays: {
    r: Uint32Array;
    ram8: Uint8Array;
    ram16: Uint16Array;
    ram32: Uint32Array;
    flash16: Uint16Array;
    flash32: Uint32Array;
    st: Float64Array;
    /** The block that starts at each index of the program (undefined where there is none yet): a block that ends at a known place goes on in the one there. */
    blocks: (Block | undefined)[];
    io: (address: number, value: number, kind: number, spent: number, room: number) => number;
    /** The core, for the instructions that read or set what is not a register (the interrupt mask). */
    core: { PM: boolean; IPSR: number; interruptsUpdated: boolean };
    /** The first and the last byte (as an offset in the RAM) that hold code, and a store to the RAM there drops everything decoded (true when it did). */
    range: Int32Array;
    smc: (offset: number, size: number) => boolean;
  };
}

/**
 * A block runs the instructions from one place up to a jump, with the registers in local variables. `room` is how many cycles are left
 * before the next alarm or the end of the slice; it returns the cycles it used, 0 when it did not run (too little room: the caller
 * runs the instructions one by one, so the time of each stop is the same as without blocks). It leaves the flags in `st[0]` and the next
 * program counter in `st[1]`. `base` is the cycles already used before it starts, by the blocks that went on into this one without going back to the
 * caller (0 from the caller); the cycles it returns count from there too, and `room` counts from the very start.
 */
export type Block = (room: number, base: number) => number;

interface Ins {
  index: number;
  pc: number;
  id: number;
  a: number;
  b: number;
  c: number;
  d: number;
  imm: number;
  /** The cycles it takes (for a conditional branch, the ones when not taken). */
  cost: number;
  /** For a call that is followed into the function: nothing more. For a return that is followed: the address it must go to (with the low bit set, as the link register has it). */
  expected?: number;
  /** The block goes on after it (a jump that is followed, or a branch that leaves only when taken). */
  through?: boolean;
}

const MAX_INSTRUCTIONS = 160;
/** How many calls deep a block follows into the functions. */
const MAX_DEPTH = 6;

const isTerminator = (id: number) => id === Op.Bcc || id === Op.B || id === Op.Bl || id === Op.Bx || id === Op.Blx || id === Op.PopPc || id === Op.Cpsie || id === Op.MsrPm;

/** The instructions of 32 bits: two halfwords. */
export const isWide = (id: number) => id === Op.Bl || id === Op.Barrier || id === Op.MrsIpsr || id === Op.MrsPm || id === Op.MsrPm;

/** 0: leaves the flags alone; 1: sets all four; 2: sets some and keeps the rest; 3: reads them and sets all; 4: only reads them. */
function flagKind(id: number): number {
  switch (id) {
    case Op.AddR: case Op.SubR: case Op.AddI3: case Op.SubI3: case Op.CmpI: case Op.AddI8: case Op.SubI8: case Op.Rsb: case Op.Cmp: case Op.Cmn: case Op.CmpH:
      return 1;
    case Op.LslI: case Op.LsrI: case Op.AsrI: case Op.MovI: case Op.And: case Op.Eor: case Op.LslR: case Op.LsrR: case Op.AsrR: case Op.Ror: case Op.Tst: case Op.Orr: case Op.Mul: case Op.Bic: case Op.Mvn:
      return 2;
    case Op.Adc: case Op.Sbc:
      return 3;
    case Op.Bcc:
      return 4;
    default:
      return 0;
  }
}

/** Whether the instruction can leave the block before it runs (an access that is not to the RAM or the flash, or a jump somewhere odd). */
const canExit = (id: number) => id === Op.Cpsie || id === Op.MsrPm || id === Op.MemI || id === Op.MemR || id === Op.MemSp || id === Op.Push || id === Op.Pop || id === Op.PopPc || id === Op.Bx || id === Op.Blx;

function cost(id: number, a: number): number {
  switch (id) {
    case Op.MemI: case Op.MemR: case Op.MemSp: case Op.MemLit:
      return 2;
    case Op.Push: case Op.Pop:
      return 1 + a;
    case Op.PopPc:
      return 3 + a;
    case Op.Bcc:
      return 1;
    case Op.B: case Op.Bx: case Op.Blx:
      return 2;
    case Op.Bl: case Op.Barrier: case Op.MrsIpsr: case Op.MrsPm: case Op.MsrPm:
      return 3;
    default:
      return 1;
  }
}

/** The registers an instruction reads and writes (the program counter is not one of them: the block knows where it is). */
function registersOf(ins: Ins): { reads: number[]; writes: number[] } {
  const { a, b, c, imm } = ins;
  const list = (n: number) => [...Array(8).keys()].filter((r) => imm & (1 << r)).concat(n ? [n] : []);
  switch (ins.id) {
    case Op.LslI: case Op.LsrI: case Op.AsrI: case Op.Mvn: case Op.MovH: case Op.Sxth: case Op.Sxtb: case Op.Uxth: case Op.Uxtb: case Op.Rev: case Op.Rev16: case Op.Revsh: case Op.Rsb:
      return { reads: [b], writes: [a] };
    case Op.AddR: case Op.SubR:
      return { reads: [b, c], writes: [a] };
    case Op.AddI3: case Op.SubI3:
      return { reads: [b], writes: [a] };
    case Op.MovI: case Op.Adr: case Op.MemLit:
      return { reads: [], writes: [a] };
    case Op.CmpI:
      return { reads: [a], writes: [] };
    case Op.AddI8: case Op.SubI8:
      return { reads: [a], writes: [a] };
    case Op.And: case Op.Eor: case Op.Orr: case Op.Bic: case Op.LslR: case Op.LsrR: case Op.AsrR: case Op.Ror: case Op.Adc: case Op.Sbc: case Op.Mul: case Op.AddH:
      return { reads: [a, b], writes: [a] };
    case Op.Tst: case Op.Cmp: case Op.CmpH: case Op.Cmn:
      return { reads: [a, b], writes: [] };
    case Op.AddSp:
      return { reads: [13, b], writes: [13] };
    case Op.MovSp:
      return { reads: [b], writes: [13] };
    case Op.AddSpI:
      return { reads: [13], writes: [a] };
    case Op.SpAdd: case Op.SpSub:
      return { reads: [13], writes: [13] };
    case Op.MemI: case Op.MemSp: {
      const base = ins.id === Op.MemI ? b : 13;
      return ins.d <= 3 ? { reads: [base, a], writes: [] } : { reads: [base], writes: [a] };
    }
    case Op.MemR:
      return ins.d <= 3 ? { reads: [b, c, a], writes: [] } : { reads: [b, c], writes: [a] };
    case Op.Push:
      return { reads: [13, ...list(imm & 0x100 ? 14 : 0)], writes: [13] };
    case Op.Pop: case Op.PopPc:
      return { reads: [13], writes: [13, ...list(0)] };
    case Op.Bx:
      return { reads: [b], writes: [] };
    case Op.Blx:
      return { reads: [b], writes: [14] };
    case Op.Bl:
      return { reads: [], writes: [14] };
    case Op.MrsIpsr: case Op.MrsPm:
      return { reads: [], writes: [a] };
    case Op.MsrPm:
      return { reads: [b], writes: [] };
    default:
      return { reads: [], writes: [] };
  }
}

/** Makes the block that starts at the halfword `start`, or returns null when there is nothing worth compiling there. */
export function compileBlock(env: BlockEnv, start: number): Block | null {
  const list: Ins[] = [];
  let index = start;
  let terminated = false;
  const calls: number[] = [];
  while (list.length < MAX_INSTRUCTIONS && index < env.limit && index !== env.split) {
    const entry = env.entryAt(index);
    const id = entry & 0xff;
    if (id === Op.Stop) break;
    const ins: Ins = { index, pc: env.pcOf(index), id, a: (entry >> 8) & 0xf, b: (entry >> 12) & 0xf, c: (entry >> 16) & 0xf, d: (entry >> 20) & 0xf, imm: env.imm[index], cost: 0 };
    ins.cost = cost(id, ins.a);
    // A literal that is not in the flash is left to the long way.
    // A literal in the flash is part of the program and goes into the code as a number; one in the RAM is read when the block runs.
    if (id === Op.MemLit && !(ins.imm >= FLASH_START && ins.imm - FLASH_START + 4 <= env.flashBytes) && !(ins.imm >= RAM_START && ins.imm - RAM_START + 4 <= env.ramBytes)) break;
    list.push(ins);
    index += isWide(id) ? 2 : 1;
    // A jump forward does not end the block: a conditional one leaves it when taken, and an unconditional one is followed.
    const target = id === Op.Bcc || id === Op.B || id === Op.Bl ? env.indexOf(ins.imm) : -1;
    if ((id === Op.Bcc || id === Op.B) && ins.imm > ins.pc && target >= 0) {
      if (id === Op.B) index = target;
      ins.through = true;
      continue;
    }
    // A call is followed into the function (up to a depth), and the return that comes back to it goes on after the call.
    if (id === Op.Bl && calls.length < MAX_DEPTH && target >= 0) {
      calls.push(index);
      index = target;
      ins.through = true;
      continue;
    }
    if (((id === Op.PopPc || (id === Op.Bx && ins.b === 14)) && calls.length > 0)) {
      const back = calls.pop()!;
      ins.expected = env.pcOf(back) | 1;
      index = back;
      ins.through = true;
      continue;
    }
    if (isTerminator(id)) {
      terminated = true;
      break;
    }
  }
  // One instruction is worth a block only when it jumps: the blocks that follow it start where it lands.
  if (list.length < 2 && !terminated) return null;
  const last = list[list.length - 1];
  const nextPc = env.pcOf(index);
  // The cycles before the last instruction starts: the block only runs when there is room for them.
  const pre = list.slice(0, -1).reduce((sum, ins) => sum + ins.cost, 0);
  const startPc = env.pcOf(start);
  const selfLoop = terminated && (last.id === Op.Bcc || last.id === Op.B) && last.imm === startPc;

  // Which flags an instruction sets are needed only if something reads them before the next instruction that sets them all.
  const need = new Array<boolean>(list.length).fill(false);
  let live = true;
  for (let k = list.length - 1; k >= 0; k--) {
    const ins = list[k];
    const kind = flagKind(ins.id);
    if (kind === 1) {
      need[k] = live;
      live = false;
    } else if (kind === 2) need[k] = live;
    else if (kind === 3) {
      need[k] = live;
      live = true;
    } else if (kind === 4) live = true;
    if (canExit(ins.id)) live = true;
  }
  const usesFlags = list.some((ins) => flagKind(ins.id) !== 0);
  const setsFlags = need.some(Boolean);
  const defsFlags = list.some((ins) => [1, 2, 3].includes(flagKind(ins.id)));

  // The registers that were written before each instruction: only those go back to the array when the block leaves there (in a loop, any
  // instruction may have run in an earlier turn, so all of them do). A register is loaded at the start only when something reads it before writing it.
  const writtenBefore: Set<number>[] = [new Set()];
  const loaded = new Set<number>();
  const allWrites = new Set<number>();
  for (const ins of list) {
    const use = registersOf(ins);
    const written = new Set(writtenBefore[writtenBefore.length - 1]);
    for (const n of use.reads) if (!written.has(n)) loaded.add(n);
    for (const n of use.writes) {
      written.add(n);
      allWrites.add(n);
    }
    writtenBefore.push(written);
  }
  if (selfLoop) for (const n of allWrites) loaded.add(n);

  const generate = (careful: boolean) => {
    const rd = (n: number) => `r${n}`;
    const wr = (n: number) => `r${n}`;
    /** The instruction being written: what `leave` puts back depends on where it is. */
    let current = 0;
    const writeBack = (own: boolean) => [...(selfLoop ? allWrites : writtenBefore[current + (own ? 1 : 0)])].map((n) => `r[${n}] = r${n};`).join(' ') + ((careful ? defsFlags : setsFlags) ? ' st[0] = f;' : '');
    /** Leaves the block with the program counter at `pc` and `spent` more cycles; `own` is true after the instruction has written its registers. */
    const leave = (pc: string, spent: string, own = false) => `{ ${writeBack(own)} st[1] = ${pc}; return ${spent}; }`;
    /**
     * Leaves the block like `leave`, but when a block already exists where it goes (a known place, or `null` for one only known when it runs, in `t`) and
     * there is room, calls it from here: the dispatch loop is skipped, and the registers and flags are in the arrays as the next block wants them. The
     * chain is cut every 48 blocks so that the stack stays small.
     */
    const chainTo = (pc: string, spent: string, own: boolean, target: number | null) => {
      if (target === null) return leave(pc, spent, own);
      const look = target >= 0 ? `blocks[${target}]` : `(ix = indexOf(${pc})) >= 0 ? blocks[ix] : undefined`;
      return `{ ${writeBack(own)} st[1] = ${pc}; ${target >= 0 ? '' : 'let ix = 0; '}const nb = ${look}; if (nb !== undefined && ${spent} < room && st[7]++ < 48) return nb(room, ${spent}); return ${spent}; }`;
    };
    /** The index of the block a jump to `pc` goes to, for `chainTo` (null when it is not in the program). */
    const place = (pc: number) => {
      const at = env.indexOf(pc);
      return at >= 0 ? at : null;
    };
    const n = (res = 'res') => `((${res} >>> 28) & 8)`;
    const z = (res = 'res') => `(${res} === 0 ? 4 : 0)`;
    const addFlags = 'f = ((res >>> 28) & 8) | (res === 0 ? 4 : 0) | ((res >>> 0) < (x >>> 0) ? 2 : 0) | (((x ^ res) & (y ^ res)) < 0 ? 1 : 0);';
    const subFlags = 'f = ((res >>> 28) & 8) | (res === 0 ? 4 : 0) | ((x >>> 0) >= (y >>> 0) ? 2 : 0) | (((x ^ y) & (x ^ res)) < 0 ? 1 : 0);';
    const lines: string[] = [];
    let prefix = 0;
    const RB = env.ramBytes;
    const FB = env.flashBytes;

    /** The test that an access of this size at `i` (an offset in a memory) is inside it and aligned. */
    const inside = (v: string, size: number, bytes: number, align = size) => `${v} >= 0 && ${v} <= ${bytes - size}` + (align > 1 ? ` && (${v} & ${align - 1}) === 0` : '');

    const memory = (ins: Ins, address: string, kind: number, exit: string, spent: string) => {
      const size = kind === 1 || kind === 4 ? 4 : kind === 2 || kind === 5 || kind === 8 ? 2 : 1;
      // The SIO and the peripherals: the chip's own code does the access (`io`, which first brings the clock up to the time the instruction
      // starts, so a pin that changes does so at the right instant). The block goes on after it unless the access changed what comes next
      // (`st[6]`: an interrupt is pending, the clock changed, the program was written) or an alarm now falls inside the block (`st[3]` is the
      // room again). The access takes the cycles the chip says, not the two of a RAM access that the block counted. Anything else, or a
      // misaligned address, is left to the long way.
      const peripheral = `((t >>> 28) === 13 || (t >>> 28) === 4)` + (size > 1 ? ` && (t & ${size - 1}) === 0` : '');
      const after = (assign: string) =>
        `u += st[5] - 2; if (st[2] !== 0) room = st[3]; ${assign}if (st[6] !== 0${careful ? '' : ` || !(u + ${pre} < room)`}) ${leave(String(ins.pc + 2), `u + ${prefix + 2}`, true)}`;
      if (kind <= 3) {
        const rt = rd(ins.a);
        const array = size === 4 ? 'ram32' : size === 2 ? 'ram16' : 'ram8';
        const shift = size === 4 ? ' >> 2' : size === 2 ? ' >> 1' : '';
        // A store that lands on code that was decoded from the RAM drops everything decoded, and the block stops after it.
        const hit = env.ramCode ? ` if (i < range[1] && i + ${size} > range[0] && smc(i, ${size})) ${leave(String(ins.pc + 2), `u + ${prefix + 2}`, true)}` : '';
        return `{ const t = ${address}; const i = (t - ${RAM_START}) | 0; if (${inside('i', size, RB)}) {${array}[i${shift}] = ${rt};${hit} } else if (${peripheral}) { io(t >>> 0, ${rt} >>> 0, ${kind}, ${spent}, room); ${after('')} } else ${exit} }`;
      }
      const rt = wr(ins.a);
      const ramRead = size === 4 ? 'ram32[i >> 2]' : size === 2 ? 'ram16[i >> 1]' : 'ram8[i]';
      const flashRead = size === 4 ? 'flash32[j >> 2]' : size === 2 ? 'flash16[j >> 1]' : '((flash16[j >> 1] >> ((j & 1) * 8)) & 255)';
      const extend = kind === 7 ? '(v << 24) >> 24' : kind === 8 ? '(v << 16) >> 16' : 'v | 0';
      return (
        `{ const t = ${address}; const i = (t - ${RAM_START}) | 0; let v; if (${inside('i', size, RB)}) v = ${ramRead}; else { const j = (t - ${FLASH_START}) | 0; ` +
        `if (${inside('j', size, FB)}) v = ${flashRead}; else if (${peripheral}) { v = io(t >>> 0, 0, ${kind}, ${spent}, room); ${after(`${rt} = ${extend}; `)} } else ${exit} } ${rt} = ${extend}; }`
      );
    };

    for (let k = 0; k < list.length; k++) {
      const ins = list[k];
      current = k;
      const { a, b, c, imm } = ins;
      // The careful version can stop anywhere, so every instruction leaves the flags right.
      const want = careful ? flagKind(ins.id) !== 0 : need[k];
      const exit = leave(String(ins.pc), `u + ${prefix}`);
      // The careful version stops before the very instruction that the time runs out at, as one instruction at a time does.
      if (careful && (selfLoop || k > 0)) lines.push(`if (u + ${prefix} >= room) ${exit}`);
      let code = '';
      switch (ins.id) {
        case Op.LslI:
          code = `{ const x = ${rd(b)}; const res = x << ${imm}; ${wr(a)} = res; ${want ? `f = (f & ${imm ? 1 : 3}) | ${n()} | ${z()}${imm ? ` | ((x & ${1 << (32 - imm)}) !== 0 ? 2 : 0)` : ''};` : ''} }`;
          break;
        case Op.LsrI:
          code = `{ const x = ${rd(b)}; const res = ${imm ? `(x >>> ${imm}) | 0` : '0'}; ${wr(a)} = res; ${want ? `f = (f & 1) | ${n()} | ${z()} | (((x >>> ${imm ? imm - 1 : 31}) & 1) !== 0 ? 2 : 0);` : ''} }`;
          break;
        case Op.AsrI: {
          const shift = imm ? imm : 32;
          code = `{ const x = ${rd(b)}; const res = x >> ${shift < 32 ? shift : 31}; ${wr(a)} = res; ${want ? `f = (f & 1) | ${n()} | ${z()} | ((x & ${1 << (shift - 1)}) !== 0 ? 2 : 0);` : ''} }`;
          break;
        }
        case Op.AddR:
          code = `{ const x = ${rd(b)}; const y = ${rd(c)}; const res = (x + y) | 0; ${wr(a)} = res; ${want ? addFlags : ''} }`;
          break;
        case Op.SubR:
          code = `{ const x = ${rd(b)}; const y = ${rd(c)}; const res = (x - y) | 0; ${wr(a)} = res; ${want ? subFlags : ''} }`;
          break;
        case Op.AddI3:
          code = `{ const x = ${rd(b)}; const y = ${imm}; const res = (x + y) | 0; ${wr(a)} = res; ${want ? addFlags : ''} }`;
          break;
        case Op.SubI3:
          code = `{ const x = ${rd(b)}; const y = ${imm}; const res = (x - y) | 0; ${wr(a)} = res; ${want ? subFlags : ''} }`;
          break;
        case Op.MovI:
          code = `${wr(a)} = ${imm};${want ? ` f = (f & 3) | ${imm === 0 ? 4 : 0};` : ''}`;
          break;
        case Op.CmpI:
          code = want ? `{ const x = ${rd(a)}; const y = ${imm}; const res = (x - y) | 0; ${subFlags} }` : '';
          if (!want) rd(a);
          break;
        case Op.AddI8:
          code = `{ const x = ${rd(a)}; const y = ${imm}; const res = (x + y) | 0; ${wr(a)} = res; ${want ? addFlags : ''} }`;
          break;
        case Op.SubI8:
          code = `{ const x = ${rd(a)}; const y = ${imm}; const res = (x - y) | 0; ${wr(a)} = res; ${want ? subFlags : ''} }`;
          break;
        case Op.And:
          code = `{ const res = ${rd(a)} & ${rd(b)}; ${wr(a)} = res; ${want ? `f = (f & 3) | ${n()} | ${z()};` : ''} }`;
          break;
        case Op.Eor:
          code = `{ const res = ${rd(a)} ^ ${rd(b)}; ${wr(a)} = res; ${want ? `f = (f & 3) | ${n()} | ${z()};` : ''} }`;
          break;
        case Op.Orr:
          code = `{ const res = ${rd(a)} | ${rd(b)}; ${wr(a)} = res; ${want ? `f = (f & 3) | ${n()} | ${z()};` : ''} }`;
          break;
        case Op.Bic:
          code = `{ const res = ${rd(a)} & ~${rd(b)}; ${wr(a)} = res; ${want ? `f = (f & 3) | ${n()} | ${z()};` : ''} }`;
          break;
        case Op.Mvn:
          code = `{ const res = ~${rd(b)}; ${wr(a)} = res; ${want ? `f = (f & 3) | ${n()} | ${z()};` : ''} }`;
          break;
        case Op.Mul:
          code = `{ const res = Math.imul(${rd(b)}, ${rd(a)}); ${wr(a)} = res; ${want ? `f = (f & 3) | ${n()} | ${z()};` : ''} }`;
          break;
        case Op.Tst:
          code = want ? `{ const res = ${rd(a)} & ${rd(b)}; f = (f & 3) | ${n()} | ${z()}; }` : '';
          if (!want) {
            rd(a);
            rd(b);
          }
          break;
        case Op.LslR:
          code = `{ const x = ${rd(a)}; const count = ${rd(b)} & 255; const res = count >= 32 ? 0 : x << count; ${wr(a)} = res; ${want ? `f = (f & 1) | ${n()} | ${z()} | (count !== 0 ? (count <= 32 && (x & (1 << (32 - count))) !== 0 ? 2 : 0) : f & 2);` : ''} }`;
          break;
        case Op.LsrR:
          code = `{ const x = ${rd(a)}; const count = ${rd(b)} & 255; const res = count < 32 ? (x >>> count) | 0 : 0; ${wr(a)} = res; ${want ? `f = (f & 1) | ${n()} | ${z()} | (count !== 0 ? (count <= 32 && ((x >>> (count - 1)) & 1) !== 0 ? 2 : 0) : f & 2);` : ''} }`;
          break;
        case Op.AsrR:
          code = `{ const x = ${rd(a)}; const y = ${rd(b)} & 255; const count = y < 32 ? y : 32; const res = count < 32 ? x >> count : x >> 31; ${wr(a)} = res; ${want ? `f = (f & 1) | ${n()} | ${z()} | (count !== 0 ? ((x & (1 << (count - 1))) !== 0 ? 2 : 0) : f & 2);` : ''} }`;
          break;
        case Op.Ror:
          code = `{ const x = ${rd(a)}; const count = ${rd(b)} & 255; const shift = count % 32; const res = (x >>> shift) | (x << (32 - shift)); ${wr(a)} = res; ${want ? `f = (f & 1) | ${n()} | ${z()} | (count !== 0 ? (res < 0 ? 2 : 0) : f & 2);` : ''} }`;
          break;
        case Op.Adc:
          code = `{ const x = ${rd(a)}; const y = ${rd(b)}; const carry = (f & 2) !== 0 ? 1 : 0; const sum = (x >>> 0) + (y >>> 0) + carry; const res = sum | 0; ${wr(a)} = res; ${want ? `f = ${n()} | ${z()} | (sum > 4294967295 ? 2 : 0) | (res !== x + y + carry ? 1 : 0);` : ''} }`;
          break;
        case Op.Sbc:
          code = `{ const x = ${rd(a)}; const y = ${rd(b)}; const borrow = (f & 2) !== 0 ? 0 : 1; const res = ((x >>> 0) - (y >>> 0) - borrow) | 0; ${wr(a)} = res; ${want ? `f = ${n()} | ${z()} | ((x >>> 0) >= (y >>> 0) + borrow ? 2 : 0) | ((res < 0 && x >= 0 && y < 0) || (res >= 0 && x < 0 && y >= 0) ? 1 : 0);` : ''} }`;
          break;
        case Op.Rsb:
          code = `{ const y = ${rd(b)}; const res = (0 - y) | 0; ${wr(a)} = res; ${want ? `f = ${n()} | ${z()} | (y === 0 ? 2 : 0) | ((y & res) < 0 ? 1 : 0);` : ''} }`;
          break;
        case Op.Cmp:
        case Op.CmpH:
          code = want ? `{ const x = ${rd(a)}; const y = ${rd(b)}; const res = (x - y) | 0; ${subFlags} }` : '';
          if (!want) {
            rd(a);
            rd(b);
          }
          break;
        case Op.Cmn:
          code = want ? `{ const x = ${rd(a)}; const y = ${rd(b)}; const res = (x + y) | 0; ${addFlags} }` : '';
          if (!want) {
            rd(a);
            rd(b);
          }
          break;
        case Op.AddH:
          code = `${wr(a)} = (${rd(a)} + ${rd(b)}) | 0;`;
          break;
        case Op.AddSp:
          code = `${wr(13)} = (${rd(13)} + ${rd(b)}) & -4;`;
          break;
        case Op.MovH:
          code = `${wr(a)} = ${rd(b)};`;
          break;
        case Op.MovSp:
          code = `${wr(13)} = ${rd(b)} & -4;`;
          break;
        case Op.Adr:
          code = `${wr(a)} = ${imm | 0};`;
          break;
        case Op.AddSpI:
          code = `${wr(a)} = (${rd(13)} + ${imm}) | 0;`;
          break;
        case Op.SpAdd:
          code = `${wr(13)} = (${rd(13)} + ${imm}) & -4;`;
          break;
        case Op.SpSub:
          code = `${wr(13)} = (${rd(13)} - ${imm}) & -4;`;
          break;
        case Op.Sxth:
          code = `${wr(a)} = (${rd(b)} << 16) >> 16;`;
          break;
        case Op.Sxtb:
          code = `${wr(a)} = (${rd(b)} << 24) >> 24;`;
          break;
        case Op.Uxth:
          code = `${wr(a)} = ${rd(b)} & 65535;`;
          break;
        case Op.Uxtb:
          code = `${wr(a)} = ${rd(b)} & 255;`;
          break;
        case Op.Rev:
          code = `{ const x = ${rd(b)}; ${wr(a)} = ((x << 24) | ((x & 65280) << 8) | ((x >>> 8) & 65280) | (x >>> 24)) | 0; }`;
          break;
        case Op.Rev16:
          code = `{ const x = ${rd(b)}; ${wr(a)} = (((x & 16711935) << 8) | ((x >>> 8) & 16711935)) | 0; }`;
          break;
        case Op.Revsh:
          code = `{ const x = ${rd(b)}; ${wr(a)} = ((((x & 255) << 8) | ((x >>> 8) & 255)) << 16) >> 16; }`;
          break;
        case Op.Nop:
          break;
        case Op.Cpsid:
          code = 'core.PM = true;';
          break;
        case Op.Cpsie:
          code = `core.PM = false; core.interruptsUpdated = true; ${leave(String(ins.pc + 2), `u + ${prefix + 1}`, true)}`;
          break;
        case Op.Barrier:
          break;
        case Op.MrsIpsr:
          code = `${wr(a)} = core.IPSR | 0;`;
          break;
        case Op.MrsPm:
          code = `${wr(a)} = core.PM ? 1 : 0;`;
          break;
        case Op.MsrPm:
          code = `core.PM = (${rd(b)} & 1) !== 0; core.interruptsUpdated = true; ${leave(String(ins.pc + 4), `u + ${prefix + 3}`, true)}`;
          break;
        case Op.MemLit:
          // A literal inside the image is part of the program (a write there drops the block): it goes into the code as a number. One past the end
          // of the image, or in the RAM, can change without the block noticing, so it is read when the block runs.
          code =
            imm >= RAM_START
              ? `${wr(a)} = ram32[${(imm - RAM_START) >> 2}] | 0;`
              : imm - FLASH_START + 4 <= env.split * 2
                ? `${wr(a)} = ${env.flash32[(imm - FLASH_START) >> 2] | 0};`
                : `${wr(a)} = flash32[${(imm - FLASH_START) >> 2}] | 0;`;
          break;
        case Op.MemI:
          code = memory(ins, `(${rd(b)} + ${imm}) | 0`, ins.d, exit, `u + ${prefix}`);
          break;
        case Op.MemR:
          code = memory(ins, `(${rd(b)} + ${rd(c)}) | 0`, ins.d, exit, `u + ${prefix}`);
          break;
        case Op.MemSp:
          code = memory(ins, `(${rd(13)} + ${imm}) | 0`, ins.d, exit, `u + ${prefix}`);
          break;
        case Op.Push: {
          const words = ins.a + ((imm >> 8) & 1);
          const stores: string[] = [];
          let slot = 0;
          for (let r = 0; r < 8; r++) if (imm & (1 << r)) stores.push(`ram32[(i >> 2) + ${slot++}] = ${rd(r)};`);
          if (imm & 0x100) stores.push(`ram32[(i >> 2) + ${slot}] = ${rd(14)};`);
          code = `{ const s = (${rd(13)} - ${4 * words}) | 0; const i = (s - ${RAM_START}) | 0; if (${inside('i', 4 * words, RB, 4)}) { ${stores.join(' ')} ${wr(13)} = s & -4;${env.ramCode ? ` if (i < range[1] && i + ${4 * words} > range[0] && smc(i, ${4 * words})) ${leave(String(ins.pc + 2), `u + ${prefix + ins.cost}`, true)}` : ''} } else ${exit} }`;
          break;
        }
        case Op.Pop: {
          const loads: string[] = [];
          let slot = 0;
          for (let r = 0; r < 8; r++) if (imm & (1 << r)) loads.push(`${wr(r)} = ram32[(i >> 2) + ${slot++}] | 0;`);
          code = `{ const s = ${rd(13)}; const i = (s - ${RAM_START}) | 0; if (${inside('i', 4 * ins.a, RB, 4)}) { ${loads.join(' ')} ${wr(13)} = (s + ${4 * ins.a}) & -4; } else ${exit} }`;
          break;
        }
        case Op.PopPc: {
          const loads: string[] = [];
          let slot = 0;
          for (let r = 0; r < 8; r++) if (imm & (1 << r)) loads.push(`${wr(r)} = ram32[(i >> 2) + ${slot++}] | 0;`);
          const words = ins.a + 1;
          const go = chainTo('t & -2', `u + ${prefix + ins.cost}`, true, -1);
          code =
            `{ const s = ${rd(13)}; const i = (s - ${RAM_START}) | 0; if (!(${inside('i', 4 * words, RB, 4)})) ${exit} ` +
            `const t = ram32[(i >> 2) + ${ins.a}]; if ((t >>> 28) === 15) ${exit} ${loads.join(' ')} ${wr(13)} = (s + ${4 * words}) & -4; ${ins.through ? `if (t !== ${ins.expected}) ${go}` : go} }`;
          break;
        }
        case Op.Bx: {
          const go = chainTo('t & -2', `u + ${prefix + 2}`, false, -1);
          code = ins.through
            ? `{ const t = ${rd(b)}; if (t !== ${ins.expected}) { if ((t >>> 28) === 15) ${exit} ${go} } }`
            : `{ const t = ${rd(b)}; if ((t >>> 28) === 15) ${exit} ${go} }`;
          break;
        }
        case Op.Blx:
          code = `{ const t = ${rd(b)}; if ((t >>> 28) === 15) ${exit} ${wr(14)} = ${(ins.pc + 2) | 1}; ${leave('t & -2', `u + ${prefix + 2}`, true)} }`;
          break;
        case Op.Bl:
          code = `${wr(14)} = ${(ins.pc + 4) | 1};${ins.through ? '' : ` ${chainTo(String(imm), `u + ${prefix + 3}`, true, place(imm))}`}`;
          break;
        case Op.B:
          code = ins.through
            ? ''
            : selfLoop
              ? `u += ${prefix + 2}; ${careful ? '' : `if (u + ${pre} < room) `}continue; ${leave(String(startPc), 'u')}`
              : chainTo(String(imm), `u + ${prefix + 2}`, false, place(imm));
          break;
        case Op.Bcc: {
          const taken = `((${CONDITIONS[a]} >> f) & 1) !== 0`;
          code = ins.through
            ? `if (${taken}) ${chainTo(String(imm), `u + ${prefix + 2}`, false, place(imm))}`
            : selfLoop
              ? `if (${taken}) { u += ${prefix + 2}; ${careful ? '' : `if (u + ${pre} < room) `}continue; ${leave(String(startPc), 'u')} } ${chainTo(String(nextPc), `u + ${prefix + 1}`, false, place(nextPc))}`
              : `if (${taken}) ${chainTo(String(imm), `u + ${prefix + 2}`, false, place(imm))} ${chainTo(String(nextPc), `u + ${prefix + 1}`, false, place(nextPc))}`;
          break;
        }
        default:
          throw new Error(`Unknown instruction ${ins.id}`);
      }
      lines.push(code);
      prefix += ins.cost;
    }
    current = list.length - 1;
    if (!terminated) lines.push(chainTo(String(nextPc), `u + ${prefix}`, true, place(nextPc)));
    return { lines };
  };

  // Every register a block touches is its own variable: loaded when something reads it first, else started at 0 (it is written before it is read).
  const loads = [...loaded]
    .map((n) => `let r${n} = r[${n}] | 0;`)
    .concat([...allWrites].filter((n) => !loaded.has(n)).map((n) => `let r${n} = 0;`))
    .join(' ');
  const variant = (careful: boolean) => {
    const body = generate(careful).lines.join('\n');
    return (
      ` let u = base;\n ${usesFlags ? 'let f = st[0];' : ''} ${loads}\n` + (selfLoop ? ` for (;;) {\n${body}\n }\n` : `${body}\n`)
    );
  };
  // The quick version runs when there is room for the whole block; with less, the careful one checks before each instruction.
  // Strict mode, so that a register that was not declared throws instead of becoming a global of every chip.
  const source =
    `'use strict';\nconst careful = function (room, base) {\n${variant(true)}};\n` +
    `return function (room, base) {\n if (!(room > base + ${pre})) return careful(room, base);\n${variant(false)}}`;
  try {
    const { r, ram8, ram16, ram32, flash16, flash32, st, blocks, io, range, smc, core } = env.arrays;
    return new Function('r', 'ram8', 'ram16', 'ram32', 'flash16', 'flash32', 'st', 'blocks', 'indexOf', 'io', 'range', 'smc', 'core', source)(r, ram8, ram16, ram32, flash16, flash32, st, blocks, env.indexOf, io, range, smc, core) as Block;
  } catch (error) {
    throw new Error(`Block at ${start} did not compile: ${(error as Error).message}\n${source}`);
  }
}
