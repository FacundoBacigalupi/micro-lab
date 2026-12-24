import { beforeAll, describe, expect, it } from 'vitest';
import { loadPico } from '../src/engine/pico';
import type { Mcu } from '../src/engine/mcu';

// On the RP2040 GPIO_IN reflects the pad, so an output pin reads back the level it drives (the pad input must be enabled, as arduino-pico does).
// `digitalWrite(p, !digitalRead(p))` depends on it. The pin has nothing wired, so the simulator never gives it an outside level.

const FLASH = 0x10000000;
const at = (n: number) => FLASH + n * 2;
const ldrLit = (rt: number, imm: number) => 0x4800 | (rt << 8) | imm;
const mem = (op: number, rt: number, rn: number, imm5: number) => op | (imm5 << 6) | (rn << 3) | rt;

/** Sets GPIO25 to SIO with the pad input enabled, makes it an output, and then for ever: r1 = GPIO_IN; r1 = ~r1; GPIO_OUT = r1. */
function program(): number[] {
  const code: number[] = new Array(0x60).fill(0xbf00);
  const lit = (n: number) => 0x40 + n * 2;
  let s = 0;
  const put = (v: number) => (code[s++] = v);
  const load = (rt: number, n: number) => {
    const slot = s;
    put(ldrLit(rt, (at(lit(n)) - ((at(slot) + 4) & ~3)) >> 2));
  };
  const L = [0x400140cc, 0x4001c068, 0x56, 0xd0000000, 1 << 25];
  load(0, 0); put(0x2000 | (1 << 8) | 5); put(mem(0x6000, 1, 0, 0)); // function SIO
  load(0, 1); load(1, 2); put(mem(0x6000, 1, 0, 0)); // pad: input enabled
  load(6, 3); load(1, 4); put(mem(0x6000, 1, 6, 0x24 / 4)); // OE set
  const loop = s;
  put(mem(0x6800, 1, 6, 1)); // GPIO_IN
  put(0x43c0 | (1 << 3) | 1); // mvns r1, r1
  put(mem(0x6000, 1, 6, 4)); // GPIO_OUT
  put(0xe000 | (((at(loop) - at(s) - 4) >> 1) & 0x7ff));
  L.forEach((v, n) => {
    code[lit(n)] = v & 0xffff;
    code[lit(n) + 1] = v >>> 16;
  });
  const out: number[] = [];
  for (let i = 0; i < code.length; i += 2) out.push(((code[i + 1] << 16) | code[i]) >>> 0);
  return out;
}

type Inner = Mcu & { fast: boolean; chip: { gpio: { rawInputValue: boolean; irqStatus: number; addListener(f: () => void): void }[] } };
let createPico: (program: number[], start: number) => Mcu;
beforeAll(async () => {
  createPico = (await loadPico()).createPico;
});

describe.each([true, false])('an output pin of the Pico reads back its own level (fast path: %s)', (fast) => {
  it('read, invert, write toggles the pin on every pass', () => {
    const chip = createPico(program(), 0) as Inner;
    chip.fast = fast;
    let changes = 0;
    chip.chip.gpio[25].addListener(() => changes++);
    chip.run(1);
    expect(changes).toBeGreaterThan(100);
  });

  it('the pin raises its own edge interrupts (latched when the level changes)', () => {
    const chip = createPico(program(), 0) as Inner;
    chip.fast = fast;
    chip.run(0.01);
    const pin = chip.chip.gpio[25];
    expect(pin.irqStatus & 0b1100).toBe(0b1100);
  });
});

it('the fast path and the full decoder agree on the pin changes', () => {
  const trace = (fast: boolean) => {
    const chip = createPico(program(), 0) as Inner;
    chip.fast = fast;
    const seen: string[] = [];
    chip.chip.gpio[25].addListener(() => seen.push(String(chip.time)));
    chip.run(0.5);
    return [seen.join(), chip.chip.gpio[25].irqStatus, chip.chip.gpio[25].rawInputValue];
  };
  expect(trace(true)).toEqual(trace(false));
});
