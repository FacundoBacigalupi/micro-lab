/**
 * The instructions of the fast path, as the decoder numbers them. The `switch` of `PicoFast.run` writes the same numbers as plain
 * literals, because a `switch` over literal numbers becomes a jump table and one over the members of an enum may not.
 */
export enum Op {
  Undecoded = 0,
  Stop = 1, // anything the fast path does not run: the long way takes it
  LslI = 2,
  LsrI = 3,
  AsrI = 4,
  AddR = 5,
  SubR = 6,
  AddI3 = 7,
  SubI3 = 8,
  MovI = 9,
  CmpI = 10,
  AddI8 = 11,
  SubI8 = 12,
  And = 13,
  Eor = 14,
  LslR = 15,
  LsrR = 16,
  AsrR = 17,
  Adc = 18,
  Sbc = 19,
  Ror = 20,
  Tst = 21,
  Rsb = 22,
  Cmp = 23,
  Cmn = 24,
  Orr = 25,
  Mul = 26,
  Bic = 27,
  Mvn = 28,
  AddH = 29,
  AddSp = 30, // ADD SP, Rm: the stack pointer stays aligned
  CmpH = 31,
  MovH = 32,
  MovSp = 33,
  Bx = 34,
  Blx = 35,
  Adr = 36,
  AddSpI = 37, // ADD Rd, sp, #imm
  SpAdd = 38, // ADD sp, sp, #imm
  SpSub = 39,
  Sxth = 40,
  Sxtb = 41,
  Uxth = 42,
  Uxtb = 43,
  Push = 44,
  Pop = 45,
  PopPc = 46,
  Nop = 47,
  Bcc = 48,
  B = 49,
  Bl = 50,
  MemI = 51, // loads and stores: address from a register and an immediate
  MemR = 52, // ... from two registers
  MemSp = 53, // ... from the stack pointer and an immediate
  MemLit = 54, // ... from a fixed address (LDR Rt, [pc, #imm], worked out when decoded)
  Rev = 55,
  Rev16 = 56,
  Revsh = 57,
  Cpsid = 58, // CPSID i
  Cpsie = 59, // CPSIE i: an interrupt may be taken before the next instruction
  Barrier = 60, // DMB, DSB and ISB: 32 bits, three cycles
  MrsIpsr = 61, // MRS Rd, IPSR
  MrsPm = 62, // MRS Rd, PRIMASK
  MsrPm = 63, // MSR PRIMASK, Rn: an interrupt may be taken before the next instruction
}

/** Bit of a decoded entry: a compiled block starts here. */
export const HEAD = 0x1000000;
/** Bit of a decoded entry: a block was tried here and is not worth having. */
export const NEVER = 0x2000000;
/** Bit of a decoded entry: the debugger may want to stop here. No block starts at it or goes through it. */
export const HALT = 0x4000000;
export const FLASH_START = 0x10000000;
export const RAM_START = 0x20000000;

/** For each condition code, the flag combinations (bit 3 N, bit 2 Z, bit 1 C, bit 0 V) in which it holds. */
export const CONDITIONS = new Int32Array(16);
for (let cond = 0; cond < 15; cond++) {
  for (let flags = 0; flags < 16; flags++) {
    const n = !!(flags & 8);
    const z = !!(flags & 4);
    const c = !!(flags & 2);
    const v = !!(flags & 1);
    let holds = false;
    switch (cond >> 1) {
      case 0: holds = z; break;
      case 1: holds = c; break;
      case 2: holds = n; break;
      case 3: holds = v; break;
      case 4: holds = c && !z; break;
      case 5: holds = n === v; break;
      case 6: holds = n === v && !z; break;
      default: holds = true;
    }
    if (cond & 1 && cond !== 15 ? !holds : holds) CONDITIONS[cond] |= 1 << flags;
  }
}
