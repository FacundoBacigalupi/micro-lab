import { CONDITIONS, FLASH_START, Op, RAM_START } from './pico-ops';

/** What a compiled block needs to know about the program it was made from. */
export interface BlockEnv {
  /** The decoded entry of the halfword at an index (decoding it first when needed). */
  entryAt(index: number): number;
  readonly imm: Int32Array;
  /** How many halfwords of the flash the decoder covers. */
  readonly limit: number;
  readonly ramBytes: number;
  readonly flashBytes: number;
  readonly flash32: Uint32Array;
  readonly arrays: { r: Uint32Array; ram8: Uint8Array; ram16: Uint16Array; ram32: Uint32Array; flash16: Uint16Array; flash32: Uint32Array; st: Float64Array };
}

/**
 * A block runs the instructions from one place up to a jump, with the registers in local variables. `room` is how many cycles are left
 * before the next alarm or the end of the slice; it returns the cycles it used, 0 when it did not run (too little room: the caller
 * runs the instructions one by one, so the time of each stop is the same as without blocks). It leaves the flags in `st[0]` and the next
 * program counter in `st[1]`.
 */
export type Block = (room: number) => number;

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

const MAX_INSTRUCTIONS = 64;
/** How many calls deep a block follows into the functions. */
const MAX_DEPTH = 2;

const isTerminator = (id: number) => id === Op.Bcc || id === Op.B || id === Op.Bl || id === Op.Bx || id === Op.Blx || id === Op.PopPc;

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
const canExit = (id: number) => id === Op.MemI || id === Op.MemR || id === Op.MemSp || id === Op.Push || id === Op.Pop || id === Op.PopPc || id === Op.Bx || id === Op.Blx;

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
    case Op.Bl:
      return 3;
    default:
      return 1;
  }
}

/** Makes the block that starts at the halfword `start`, or returns null when there is nothing worth compiling there. */
export function compileBlock(env: BlockEnv, start: number): Block | null {
  const list: Ins[] = [];
  let index = start;
  let terminated = false;
  const calls: number[] = [];
  while (list.length < MAX_INSTRUCTIONS && index < env.limit) {
    const entry = env.entryAt(index);
    const id = entry & 0xff;
    if (id === Op.Stop) break;
    const ins: Ins = { index, pc: FLASH_START + index * 2, id, a: (entry >> 8) & 0xf, b: (entry >> 12) & 0xf, c: (entry >> 16) & 0xf, d: (entry >> 20) & 0xf, imm: env.imm[index], cost: 0 };
    ins.cost = cost(id, ins.a);
    // A literal that is not in the flash is left to the long way.
    if (id === Op.MemLit && !(ins.imm >= FLASH_START && ins.imm - FLASH_START + 4 <= env.flashBytes)) break;
    list.push(ins);
    index += id === Op.Bl ? 2 : 1;
    // A jump forward does not end the block: a conditional one leaves it when taken, and an unconditional one is followed.
    if ((id === Op.Bcc || id === Op.B) && ins.imm > ins.pc && ins.imm < FLASH_START + env.limit * 2) {
      if (id === Op.B) index = (ins.imm - FLASH_START) >> 1;
      ins.through = true;
      continue;
    }
    // A call is followed into the function (up to a depth), and the return that comes back to it goes on after the call.
    if (id === Op.Bl && calls.length < MAX_DEPTH && ins.imm >= FLASH_START && ins.imm < FLASH_START + env.limit * 2) {
      calls.push(index);
      index = (ins.imm - FLASH_START) >> 1;
      ins.through = true;
      continue;
    }
    if (((id === Op.PopPc || (id === Op.Bx && ins.b === 14)) && calls.length > 0)) {
      const back = calls.pop()!;
      ins.expected = (FLASH_START + back * 2) | 1;
      index = back;
      ins.through = true;
      continue;
    }
    if (isTerminator(id)) {
      terminated = true;
      break;
    }
  }
  if (list.length < 2) return null;
  const last = list[list.length - 1];
  const nextPc = FLASH_START + index * 2;
  // The cycles before the last instruction starts: the block only runs when there is room for them.
  const pre = list.slice(0, -1).reduce((sum, ins) => sum + ins.cost, 0);
  const startPc = FLASH_START + start * 2;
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

  const generate = (known: { reads: Set<number>; writes: Set<number> }) => {
    const reads = new Set<number>();
    const writes = new Set<number>();
    const rd = (n: number) => {
      reads.add(n);
      return `r${n}`;
    };
    const wr = (n: number) => {
      writes.add(n);
      return `r${n}`;
    };
    const writeBack = () => [...known.writes].map((n) => `r[${n}] = r${n};`).join(' ') + (setsFlags ? ' st[0] = f;' : '');
    /** Leaves the block with the program counter at `pc` and `spent` more cycles. */
    const leave = (pc: string, spent: string) => `{ ${writeBack()} st[1] = ${pc}; return ${spent}; }`;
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

    const memory = (ins: Ins, address: string, kind: number, exit: string) => {
      const size = kind === 1 || kind === 4 ? 4 : kind === 2 || kind === 5 || kind === 8 ? 2 : 1;
      if (kind <= 3) {
        const rt = rd(ins.a);
        const array = size === 4 ? 'ram32' : size === 2 ? 'ram16' : 'ram8';
        const shift = size === 4 ? ' >> 2' : size === 2 ? ' >> 1' : '';
        return `{ const i = ((${address}) - ${RAM_START}) | 0; if (${inside('i', size, RB)}) ${array}[i${shift}] = ${rt}; else ${exit} }`;
      }
      const rt = wr(ins.a);
      const ramRead = size === 4 ? 'ram32[i >> 2]' : size === 2 ? 'ram16[i >> 1]' : 'ram8[i]';
      const flashRead = size === 4 ? 'flash32[j >> 2]' : size === 2 ? 'flash16[j >> 1]' : '((flash16[j >> 1] >> ((j & 1) * 8)) & 255)';
      const extend = kind === 7 ? '(v << 24) >> 24' : kind === 8 ? '(v << 16) >> 16' : 'v | 0';
      return `{ const t = ${address}; const i = (t - ${RAM_START}) | 0; let v; if (${inside('i', size, RB)}) v = ${ramRead}; else { const j = (t - ${FLASH_START}) | 0; if (${inside('j', size, FB)}) v = ${flashRead}; else ${exit} } ${rt} = ${extend}; }`;
    };

    for (let k = 0; k < list.length; k++) {
      const ins = list[k];
      const { a, b, c, imm } = ins;
      const want = need[k];
      const exit = leave(String(ins.pc), `u + ${prefix}`);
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
        case Op.MemLit:
          // The literal is part of the program: it goes into the code as a number.
          code = `${wr(a)} = ${env.flash32[(imm - FLASH_START) >> 2] | 0};`;
          break;
        case Op.MemI:
          code = memory(ins, `(${rd(b)} + ${imm}) | 0`, ins.d, exit);
          break;
        case Op.MemR:
          code = memory(ins, `(${rd(b)} + ${rd(c)}) | 0`, ins.d, exit);
          break;
        case Op.MemSp:
          code = memory(ins, `(${rd(13)} + ${imm}) | 0`, ins.d, exit);
          break;
        case Op.Push: {
          const words = ins.a + ((imm >> 8) & 1);
          const stores: string[] = [];
          let slot = 0;
          for (let r = 0; r < 8; r++) if (imm & (1 << r)) stores.push(`ram32[(i >> 2) + ${slot++}] = ${rd(r)};`);
          if (imm & 0x100) stores.push(`ram32[(i >> 2) + ${slot}] = ${rd(14)};`);
          code = `{ const s = (${rd(13)} - ${4 * words}) | 0; const i = (s - ${RAM_START}) | 0; if (${inside('i', 4 * words, RB, 4)}) { ${stores.join(' ')} ${wr(13)} = s & -4; } else ${exit} }`;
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
          const go = leave('t & -2', `u + ${prefix + ins.cost}`);
          code =
            `{ const s = ${rd(13)}; const i = (s - ${RAM_START}) | 0; if (!(${inside('i', 4 * words, RB, 4)})) ${exit} ` +
            `const t = ram32[(i >> 2) + ${ins.a}]; if ((t >>> 28) === 15) ${exit} ${loads.join(' ')} ${wr(13)} = (s + ${4 * words}) & -4; ${ins.through ? `if (t !== ${ins.expected}) ${go}` : go} }`;
          break;
        }
        case Op.Bx: {
          const go = leave('t & -2', `u + ${prefix + 2}`);
          code = ins.through
            ? `{ const t = ${rd(b)}; if (t !== ${ins.expected}) { if ((t >>> 28) === 15) ${exit} ${go} } }`
            : `{ const t = ${rd(b)}; if ((t >>> 28) === 15) ${exit} ${go} }`;
          break;
        }
        case Op.Blx:
          code = `{ const t = ${rd(b)}; if ((t >>> 28) === 15) ${exit} ${wr(14)} = ${(ins.pc + 2) | 1}; ${leave('t & -2', `u + ${prefix + 2}`)} }`;
          break;
        case Op.Bl:
          code = `${wr(14)} = ${(ins.pc + 4) | 1};${ins.through ? '' : ` ${leave(String(imm), `u + ${prefix + 3}`)}`}`;
          break;
        case Op.B:
          code = ins.through
            ? ''
            : selfLoop
              ? `u += ${prefix + 2}; if (u + ${pre} < room) continue; ${leave(String(startPc), 'u')}`
              : leave(String(imm), `u + ${prefix + 2}`);
          break;
        case Op.Bcc: {
          const taken = `((${CONDITIONS[a]} >> f) & 1) !== 0`;
          code = ins.through
            ? `if (${taken}) ${leave(String(imm), `u + ${prefix + 2}`)}`
            : selfLoop
              ? `if (${taken}) { u += ${prefix + 2}; if (u + ${pre} < room) continue; ${leave(String(startPc), 'u')} } ${leave(String(nextPc), `u + ${prefix + 1}`)}`
              : `if (${taken}) ${leave(String(imm), `u + ${prefix + 2}`)} ${leave(String(nextPc), `u + ${prefix + 1}`)}`;
          break;
        }
        default:
          throw new Error(`Unknown instruction ${ins.id}`);
      }
      lines.push(code);
      prefix += ins.cost;
    }
    if (!terminated) lines.push(leave(String(nextPc), `u + ${prefix}`));
    return { lines, reads, writes };
  };

  const first = generate({ reads: new Set(), writes: new Set() });
  const known = { reads: first.reads, writes: first.writes };
  const second = generate(known);
  const registers = new Set([...second.reads, ...second.writes]);
  const loads = [...registers].map((n) => `let r${n} = r[${n}] | 0;`).join(' ');
  const body = second.lines.join('\n');
  const source =
    `return function (room) {\n if (!(room > ${pre})) return 0;\n let u = 0;\n ${usesFlags ? 'let f = st[0];' : ''} ${loads}\n` +
    (selfLoop ? ` for (;;) {\n${body}\n }\n` : `${body}\n`) +
    '}';
  try {
    const { r, ram8, ram16, ram32, flash16, flash32, st } = env.arrays;
    return new Function('r', 'ram8', 'ram16', 'ram32', 'flash16', 'flash32', 'st', source)(r, ram8, ram16, ram32, flash16, flash32, st) as Block;
  } catch (error) {
    throw new Error(`Block at ${start} did not compile: ${(error as Error).message}\n${source}`);
  }
}
