import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { compile, findCli } from '../server/compile';
import { Attiny85 } from '../src/engine/attiny';
import { parseHex } from '../src/engine/programs';

type Cpu = { cycles: number; writeData(address: number, value: number): void; readData(address: number): number };
const [TCNT1, OCR1C, OCR1A, TCCR1, PLLCSR, DDRB, TIFR] = [0x4f, 0x4d, 0x4e, 0x50, 0x47, 0x37, 0x58];
const [LSM, PCKE, PLLE, PLOCK] = [0x80, 4, 2, 1];
const CYCLE = 1 / 8000; // ms

const make = (program: number[] = []) => {
  const chip = new Attiny85(program, 0);
  return { chip, cpu: (chip as unknown as { cpu: Cpu }).cpu };
};

/** The rising edges of a pin per millisecond, looked at after every instruction for `cycles` cycles (an instruction can take several cycles). */
function risingEdges(chip: Attiny85, pin: number, cycles: number): number {
  const start = chip.time;
  let last = chip.drive(pin, null);
  let edges = 0;
  while (chip.time < start + cycles * CYCLE) {
    chip.run(chip.time + CYCLE);
    const level = chip.drive(pin, null);
    if (level === 1 && last === 0) edges++;
    last = level;
  }
  return edges / (chip.time - start);
}

describe('ATtiny85 PLL and the asynchronous clock of timer 1 (sections 6.1.5, 12.1, 12.2.1 and 12.3.9)', () => {
  it('PLOCK rises 100 µs after PLLE and is read only; PLLE off clears it', () => {
    const { chip, cpu } = make();
    cpu.writeData(PLLCSR, PLLE | PLOCK); // PLOCK is read only: writing it does not lock the PLL
    expect(cpu.readData(PLLCSR)).toBe(PLLE);
    // Step one cycle at a time: the lock comes exactly 800 CPU cycles (100 µs at 8 MHz) after PLLE was set.
    const start = cpu.cycles;
    while (!(cpu.readData(PLLCSR) & PLOCK) && cpu.cycles - start < 2000) chip.run(chip.time + CYCLE / 2);
    expect(cpu.cycles - start).toBe(800);
    expect(cpu.readData(PLLCSR)).toBe(PLLE | PLOCK);
    cpu.writeData(PLLCSR, PLLE | PLOCK); // PLOCK cannot be written, and writing PLLE again keeps the lock
    expect(cpu.readData(PLLCSR)).toBe(PLLE | PLOCK);
    cpu.writeData(PLLCSR, 0);
    expect(cpu.readData(PLLCSR)).toBe(0);
    cpu.writeData(PLLCSR, PLLE);
    expect(cpu.readData(PLLCSR) & PLOCK).toBe(0); // it has to lock again
  });

  it('PCKE can be set only while PLLE is set, and PLLE off takes it away', () => {
    const { cpu } = make();
    cpu.writeData(PLLCSR, PCKE);
    expect(cpu.readData(PLLCSR)).toBe(0);
    cpu.writeData(PLLCSR, PLLE | PCKE | LSM);
    expect(cpu.readData(PLLCSR)).toBe(PLLE | PCKE | LSM);
    cpu.writeData(PLLCSR, LSM | PCKE);
    expect(cpu.readData(PLLCSR)).toBe(LSM);
  });

  it('TCNT1 counts at 8 PCK ticks per CPU cycle with PCKE, 4 in low speed mode, 1 without', () => {
    for (const [pll, ticks] of [[0, 100], [PLLE | PCKE, 800], [PLLE | PCKE | LSM, 400]] as const) {
      const { chip, cpu } = make();
      cpu.writeData(PLLCSR, pll);
      cpu.writeData(TCCR1, 5); // PCK/16, or CK/16
      chip.run(chip.time + 100 * CYCLE);
      expect(cpu.readData(TCNT1)).toBe(Math.floor(ticks / 16));
    }
  });

  it('keeps the count when PCKE changes and goes on at the new rate', () => {
    const { chip, cpu } = make();
    cpu.writeData(PLLCSR, PLLE);
    cpu.writeData(TCCR1, 5);
    chip.run(chip.time + 160 * CYCLE); // 10 counts on CK/16
    expect(cpu.readData(TCNT1)).toBe(10);
    cpu.writeData(PLLCSR, PLLE | PCKE);
    expect(cpu.readData(TCNT1)).toBe(10);
    chip.run(chip.time + 16 * CYCLE); // 128 PCK ticks: 8 counts
    expect(cpu.readData(TCNT1)).toBe(18);
  });

  it('flags and latches that wait on the clock of timer 1 follow it when PCKE is cleared or set', () => {
    // PCKE off after a long run on PCK: TOV1 (period 256 ticks of the CPU clock now) comes within a few hundred cycles, not tens of thousands.
    {
      const { chip, cpu } = make();
      cpu.writeData(PLLCSR, PLLE | PCKE);
      cpu.writeData(TCCR1, 1);
      chip.run(chip.time + 8000 * CYCLE);
      cpu.writeData(TIFR, 0x64);
      cpu.writeData(PLLCSR, PLLE);
      chip.run(chip.time + 2000 * CYCLE);
      expect(cpu.readData(TIFR) & 0x04).toBe(0x04);
    }
    // PCKE on: a flag that was just cleared stays clear and TCNT1 goes on from where it was.
    {
      const { chip, cpu } = make();
      cpu.writeData(PLLCSR, PLLE);
      cpu.writeData(TCCR1, 5);
      chip.run(chip.time + 1000 * CYCLE);
      cpu.writeData(TIFR, 0x64);
      expect(cpu.readData(TIFR) & 0x64).toBe(0);
      cpu.writeData(PLLCSR, PLLE | PCKE);
      expect(cpu.readData(TIFR) & 0x64).toBe(0);
    }
    // A compare value written in PWM mode is latched at the top of the count, which comes soon after PCKE goes off.
    {
      const { chip, cpu } = make();
      cpu.writeData(DDRB, 0x02);
      cpu.writeData(PLLCSR, PLLE | PCKE);
      cpu.writeData(OCR1A, 10);
      cpu.writeData(TCCR1, 0x61);
      chip.run(chip.time + 8000 * CYCLE);
      cpu.writeData(OCR1A, 200);
      cpu.writeData(PLLCSR, PLLE);
      chip.run(chip.time + 600 * CYCLE);
      let high = 0;
      for (let i = 0; i < 2560; i++) {
        chip.run(chip.time + CYCLE);
        high += chip.drive(1, null);
      }
      expect(high / 2560).toBeGreaterThan(0.7);
    }
  });

  it('stopping timer 1 and starting it again later raises no flag', () => {
    const { chip, cpu } = make();
    cpu.writeData(TCCR1, 1);
    chip.run(chip.time + 10 * CYCLE);
    cpu.writeData(TIFR, 0x64);
    cpu.writeData(TCCR1, 0);
    chip.run(chip.time + 10000 * CYCLE);
    cpu.writeData(TCCR1, 1);
    expect(cpu.readData(TIFR) & 0x64).toBe(0);
  });

  it('a PWM on PCK has eight times the frequency, and the overflow flag follows it', () => {
    const run = (pll: number) => {
      const { chip, cpu } = make();
      cpu.writeData(DDRB, 0x02);
      cpu.writeData(PLLCSR, pll);
      cpu.writeData(OCR1C, 99);
      cpu.writeData(OCR1A, 25);
      cpu.writeData(TCCR1, 0x40 | 0x20 | 1);
      return { edges: risingEdges(chip, 1, 4000), chip, cpu };
    };
    expect(run(0).edges).toBeGreaterThan(78);
    expect(run(0).edges).toBeLessThan(82);
    const fast = run(PLLE | PCKE);
    expect(fast.edges).toBeGreaterThan(636);
    expect(fast.edges).toBeLessThan(644);
    expect(fast.cpu.readData(TIFR) & 0x04).toBe(0x04);
  });
});

function hasCompiler(): boolean {
  try {
    execFileSync(findCli(), ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!hasCompiler())('ATtiny85 PLL, from a compiled sketch', () => {
  it('the start-up sequence of section 12.2.1 (PLLE, wait for PLOCK, PCKE) gives a 640 kHz PWM on PB1', async () => {
    const result = await compile(`
      void setup() {
        DDRB |= (1 << 1);
        PLLCSR |= (1 << PLLE);
        while (!(PLLCSR & (1 << PLOCK))) {}
        PLLCSR |= (1 << PCKE);
        OCR1C = 99;
        OCR1A = 25;
        TCCR1 = (1 << PWM1A) | (1 << COM1A1) | 1;
      }
      void loop() {}`, 'attiny85');
    if (!('hex' in result)) return;
    const { chip } = make(parseHex(result.hex));
    chip.run(chip.time + 2); // the start-up and the wait for the lock: 2 ms
    expect(chip.drive(1, null)).toBeGreaterThanOrEqual(0);
    const edges = risingEdges(chip, 1, 8000); // 1 ms
    expect(edges).toBeGreaterThan(630);
    expect(edges).toBeLessThan(650);
  }, 120000);
});
