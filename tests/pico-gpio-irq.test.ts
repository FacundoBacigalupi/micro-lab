import { beforeAll, describe, expect, it } from 'vitest';
import { loadPico } from '../src/engine/pico';
import type { Mcu } from '../src/engine/mcu';

// The simulator drives every input pin on every circuit change. A pin that is held at the same level must not raise its edge interrupt
// again (rp2040js latches the edge bits on every setInputValue call), but a real change, and the level interrupts, must still work.

const FLASH = 0x10000000;
const RAM = 0x20000000;
const t = {
  movs: (rd: number, imm: number) => 0x2000 | (rd << 8) | imm,
  addi8: (rd: number, imm: number) => 0x3000 | (rd << 8) | imm,
  subi8: (rd: number, imm: number) => 0x3800 | (rd << 8) | imm,
  ldrLit: (rt: number, imm: number) => 0x4800 | (rt << 8) | imm,
  memImm: (op: number, rt: number, rn: number, imm5: number) => op | (imm5 << 6) | (rn << 3) | rt,
  nop: () => 0xbf00,
  bcc: (cond: number, from: number, to: number) => 0xd000 | (cond << 8) | (((to - from - 4) >> 1) & 0xff),
  b: (from: number, to: number) => 0xe000 | (((to - from - 4) >> 1) & 0x7ff),
  bx: (rm: number) => 0x4700 | (rm << 3),
};
const at = (n: number) => FLASH + n * 2;

function words(halves: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < halves.length; i += 2) out.push((((halves[i + 1] ?? 0xe7fe) << 16) | halves[i]) >>> 0);
  return out;
}

/**
 * GPIO2 is an input whose interrupt `mask` (PROC0_INTE0 bits) is enabled; the main loop toggles GPIO25 for ever. The handler counts
 * in RAM 0x300 and, for an edge, clears it; for a level (which cannot be cleared) it switches the interrupt off.
 */
function program(mask: number, level: boolean, pad = true): number[] {
  const code: number[] = new Array(0x100).fill(t.nop());
  const lit = (n: number) => 0xc0 + n * 2;
  let s = 0;
  const put = (v: number) => (code[s++] = v);
  const load = (rt: number, n: number) => {
    const slot = s;
    put(t.ldrLit(rt, (at(lit(n)) - ((at(slot) + 4) & ~3)) >> 2));
  };
  const L = [0xe000ed08, at(0x80), 0x40014000, 0x4001c00c, 0x56, 0x40014100, mask, 0xe000e100, 1 << 13, 0xd0000000, 1 << 25, 0x400140f0, RAM + 0x300, 0x400140cc];
  load(0, 0); load(1, 1); put(t.memImm(0x6000, 1, 0, 0)); // VTOR
  load(0, 2); put(t.movs(1, 5)); put(t.memImm(0x6000, 1, 0, 0x14 / 4)); load(0, 13); put(t.memImm(0x6000, 1, 0, 0)); // GPIO2 and GPIO25: SIO
  if (pad) { load(0, 3); load(1, 4); put(t.memImm(0x6000, 1, 0, 0)); } // pad 2: input enabled
  load(0, 5); load(1, 6); put(t.memImm(0x6000, 1, 0, 0)); // PROC0_INTE0
  load(0, 7); load(1, 8); put(t.memImm(0x6000, 1, 0, 0)); // NVIC: IO_IRQ_BANK0
  load(6, 9); load(1, 10); put(t.memImm(0x6000, 1, 6, 0x24 / 4)); // OE set on GPIO25
  const loop = s;
  put(t.memImm(0x6000, 1, 6, 0x1c / 4)); // XOR GPIO25
  put(t.movs(3, 200));
  const d = s;
  put(t.subi8(3, 1));
  put(t.bcc(1, at(s), at(d)));
  put(t.b(at(s), at(loop)));
  s = 0x40;
  const handler = s;
  if (level) {
    load(0, 5); put(t.movs(2, 0)); put(t.memImm(0x6000, 2, 0, 0)); // INTE0 = 0
  } else {
    load(0, 11); load(2, 6); put(t.memImm(0x6000, 2, 0, 0)); // INTR0: clear the edge
  }
  load(2, 12); put(t.memImm(0x6800, 3, 2, 0)); put(t.addi8(3, 1)); put(t.memImm(0x6000, 3, 2, 0)); put(t.bx(14));
  for (let i = 0; i < 32; i++) {
    const v = i === 29 ? at(handler) | 1 : at(loop) | 1;
    code[0x80 + i * 2] = v & 0xffff;
    code[0x80 + i * 2 + 1] = v >>> 16;
  }
  L.forEach((v, n) => {
    code[lit(n)] = v & 0xffff;
    code[lit(n) + 1] = v >>> 16;
  });
  return words(code);
}

type Inner = Mcu & { chip: { sram: Uint8Array } };
let createPico: (program: number[], start: number) => Mcu;
beforeAll(async () => {
  createPico = (await loadPico()).createPico;
});
const count = (chip: Inner) => chip.chip.sram[0x300] | (chip.chip.sram[0x301] << 8);

/** Runs with the pin driven to each level in `levels`, 1 ms apart, re-driving the latest level on every change of the LED. */
function interrupts(mask: number, level: boolean, levels: number[], redrive: boolean, fast: boolean, pad = true): number {
  const chip = createPico(program(mask, level, pad), 0) as Inner & { fast: boolean };
  chip.fast = fast;
  chip.run(0.05);
  let current = levels[0];
  chip.drive(2, current);
  chip.onChange = () => {
    if (redrive) chip.drive(2, current);
  };
  let time = 0.05;
  for (const next of levels.slice(1).concat([])) {
    time += 1;
    chip.run(time);
    current = next;
    chip.drive(2, next);
  }
  chip.run(time + 1);
  return count(chip);
}

describe.each([true, false])('GPIO interrupts of the Pico (fast path: %s)', (fast) => {
  it('a held level raises the edge interrupt once, however often it is driven again', () => {
    expect(interrupts(0x800, false, [1], false, fast)).toBe(1);
    expect(interrupts(0x800, false, [1], true, fast)).toBe(1);
  });

  it('a real change still raises the edge each time', () => {
    for (const redrive of [false, true]) {
      expect(interrupts(0x800, false, [1, 0, 1, 0, 1], redrive, fast)).toBe(3); // rising edges
      expect(interrupts(0x400, false, [1, 0, 1, 0, 1], redrive, fast)).toBe(3); // falling edges: two, and the one the library latches when the pad is enabled at 0
    }
  });

  it('the level interrupts still fire, with the pin driven or left at the level it starts with', () => {
    expect(interrupts(0x200, true, [1], true, fast)).toBe(1); // high
    expect(interrupts(0x100, true, [0], true, fast)).toBe(1); // low: the first drive of an input at 0 counts
  });

  it('a pin whose pad the program never touched still gets its level interrupts from the first level it is given, and no phantom edge', () => {
    expect(interrupts(0x100, true, [0], true, fast, false)).toBe(1); // low level: nothing else set the level bits
    expect(interrupts(0x400, false, [0], true, fast, false)).toBe(0); // held at 0: not a falling edge
    expect(interrupts(0x800, false, [0], true, fast, false)).toBe(0);
  });
});
