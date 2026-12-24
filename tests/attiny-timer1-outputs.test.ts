import { describe, expect, it } from 'vitest';
import { Attiny85 } from '../src/engine/attiny';

type Cpu = { writeData(address: number, value: number): void; readData(address: number): number };
const [TCCR1, GTCCR, OCR1A, OCR1B, OCR1C, DDRB, PINB, GIMSK, GIFR, PCMSK] = [0x50, 0x4c, 0x4e, 0x4b, 0x4d, 0x37, 0x36, 0x5b, 0x5a, 0x35];
const CYCLE = 1 / 8000; // ms

const make = () => {
  const chip = new Attiny85([], 0);
  return { chip, cpu: (chip as unknown as { cpu: Cpu }).cpu };
};

/** The levels of some pins at each of `count` steps of `step` cycles. */
function sample(chip: Attiny85, pins: number[], count: number, step = 1): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < count; i++) {
    chip.run(chip.time + step * CYCLE);
    out.push(pins.map((pin) => chip.drive(pin, null)));
  }
  return out;
}

describe('ATtiny85 timer 1 complementary outputs', () => {
  it('COM1A = 01 in PWM mode drives PB1 and the inverted /OC1A on PB0', () => {
    const { chip, cpu } = make();
    cpu.writeData(DDRB, 0x03);
    cpu.writeData(OCR1C, 99);
    cpu.writeData(OCR1A, 30);
    cpu.writeData(TCCR1, 0x40 | 0x10 | 1);
    const levels = sample(chip, [1, 0], 400);
    expect(levels.every(([a, b]) => a !== b)).toBe(true);
    // PB1 is high 30 counts in 100.
    const high = levels.filter(([a]) => a === 1).length;
    expect(high).toBeGreaterThan(110);
    expect(high).toBeLessThan(130);
  });

  it('COM1A = 10 has no complementary output, and /OC1B is PB3 with COM1B = 01', () => {
    const { chip, cpu } = make();
    cpu.writeData(DDRB, 0x1b);
    cpu.writeData(OCR1C, 99);
    cpu.writeData(OCR1A, 30);
    cpu.writeData(TCCR1, 0x40 | 0x20 | 1);
    // PB0 is an output with a low bit and nothing else drives it.
    expect(sample(chip, [0], 200).every(([b]) => b === 0)).toBe(true);
    const second = make();
    second.cpu.writeData(DDRB, 0x18);
    second.cpu.writeData(OCR1C, 99);
    second.cpu.writeData(OCR1B, 50);
    second.cpu.writeData(GTCCR, 0x40 | 0x10);
    second.cpu.writeData(TCCR1, 1);
    const levels = sample(second.chip, [4, 3], 200);
    expect(levels.every(([a, b]) => a !== b)).toBe(true);
    expect(levels.some(([a]) => a === 1) && levels.some(([a]) => a === 0)).toBe(true);
  });

  it('holds the output low at OCR1x = 0 and high at OCR1x = OCR1C (Table 12-2), the opposite when inverted', () => {
    for (const [com, compare, level] of [[0x20, 0, 0], [0x20, 99, 1], [0x30, 0, 1], [0x30, 99, 0]] as const) {
      const { chip, cpu } = make();
      cpu.writeData(DDRB, 0x02);
      cpu.writeData(OCR1C, 99);
      cpu.writeData(OCR1A, compare);
      cpu.writeData(TCCR1, 0x40 | com | 1);
      expect(sample(chip, [1], 250).every(([a]) => a === level)).toBe(true);
    }
  });
});

describe('ATtiny85 timer 1 compare outputs without PWM', () => {
  const run = (com: number) => {
    const { chip, cpu } = make();
    cpu.writeData(DDRB, 0x02);
    cpu.writeData(OCR1C, 99);
    cpu.writeData(OCR1A, 40);
    cpu.writeData(TCCR1, 0x80 | com | 1); // CTC1: the count restarts after OCR1C
    return sample(chip, [1], 1000).map(([a]) => a);
  };
  const edges = (levels: number[]) => levels.filter((v, i) => i > 0 && v !== levels[i - 1]).length;

  it('toggles OC1A on each compare match (COM1A = 01): one square wave of the period of the count', () => {
    const levels = run(0x10);
    // Ten periods of 100 cycles, one toggle in each.
    expect(edges(levels)).toBeGreaterThanOrEqual(9);
    expect(edges(levels)).toBeLessThanOrEqual(10);
  });

  it('clears it (10) or sets it (11) at the compare match and keeps it there', () => {
    const cleared = run(0x20);
    expect(cleared.at(-1)).toBe(0);
    expect(edges(cleared)).toBe(0);
    const set = run(0x30);
    expect(set.slice(100).every((v) => v === 1)).toBe(true);
    expect(set[0]).toBe(0);
  });
});

describe('ATtiny85 timer 1 on the pins as the program reads them', () => {
  it('PINB shows the level of an output that timer 1 drives', () => {
    const { chip, cpu } = make();
    cpu.writeData(DDRB, 0x02);
    cpu.writeData(OCR1C, 99);
    cpu.writeData(OCR1A, 50);
    cpu.writeData(TCCR1, 0x40 | 0x20 | 1);
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      chip.run(chip.time + CYCLE);
      const level = chip.drive(1, null);
      expect((cpu.readData(PINB) >> 1) & 1).toBe(level);
      seen.add(level);
    }
    expect(seen.size).toBe(2);
  });

  it('the pin-change interrupt follows the PWM on PB1 when PCMSK has it', () => {
    const { chip, cpu } = make();
    cpu.writeData(DDRB, 0x02);
    cpu.writeData(PCMSK, 0x02);
    cpu.writeData(GIMSK, 0x20);
    cpu.writeData(OCR1C, 99);
    cpu.writeData(OCR1A, 50);
    cpu.writeData(TCCR1, 0x40 | 0x20 | 1);
    cpu.writeData(GIFR, 0x20); // starting the PWM moved the pin once already
    expect(cpu.readData(GIFR) & 0x20).toBe(0);
    chip.run(chip.time + 250 * CYCLE);
    expect(cpu.readData(GIFR) & 0x20).toBe(0x20);
  });
});

describe('ATtiny85 timer 1 forced output compare (section 12.3.2)', () => {
  const FOC1A = 0x04;
  const FOC1B = 0x08;
  it('FOC1A toggles, clears or sets OC1A at once by COM1A, reads as zero and raises no flag', () => {
    const { chip, cpu } = make();
    cpu.writeData(DDRB, 0x02);
    cpu.writeData(OCR1A, 200);
    cpu.writeData(TCCR1, 0x10 | 1); // toggle on a match, far away
    expect(chip.drive(1, null)).toBe(0);
    cpu.writeData(GTCCR, FOC1A);
    expect(chip.drive(1, null)).toBe(1);
    cpu.writeData(GTCCR, FOC1A);
    expect(chip.drive(1, null)).toBe(0);
    expect(cpu.readData(GTCCR) & 0x0c).toBe(0);
    cpu.writeData(TCCR1, 0x30 | 1); // set
    cpu.writeData(GTCCR, FOC1A);
    expect(chip.drive(1, null)).toBe(1);
    cpu.writeData(TCCR1, 0x20 | 1); // clear
    cpu.writeData(GTCCR, FOC1A);
    expect(chip.drive(1, null)).toBe(0);
    expect(cpu.readData(0x58) & 0x60).toBe(0);
  });

  it('FOC1B works on PB4 with the new COM1B written in the same cycle, and a write without it does nothing', () => {
    const { chip, cpu } = make();
    cpu.writeData(DDRB, 0x10);
    cpu.writeData(OCR1B, 200);
    cpu.writeData(TCCR1, 1);
    cpu.writeData(GTCCR, 0x30);
    expect(chip.drive(4, null)).toBe(0);
    cpu.writeData(GTCCR, 0x30 | FOC1B);
    expect(chip.drive(4, null)).toBe(1);
    cpu.writeData(GTCCR, 0x20);
    expect(chip.drive(4, null)).toBe(1);
  });

  it('FOC1x is not in use when the channel is in PWM mode', () => {
    // Non-inverted (COM1A = 10): high at the start of the period. A forced clear would take it down.
    for (const [com, level] of [[0x20, 1], [0x30, 0]] as const) {
      const { chip, cpu } = make();
      cpu.writeData(DDRB, 0x02);
      cpu.writeData(OCR1C, 99);
      cpu.writeData(OCR1A, 50);
      cpu.writeData(TCCR1, 0x40 | com | 1); // inverted (11): low at the start, and a forced set would raise it
      cpu.writeData(PCMSK, 0x02);
      chip.run(chip.time + 2 * CYCLE);
      expect(chip.drive(1, null)).toBe(level);
      cpu.writeData(GIFR, 0x20);
      cpu.writeData(GTCCR, FOC1A);
      expect(chip.drive(1, null)).toBe(level);
      // A forced compare would move the pin, if only for an instant, and the pin-change interrupt would see it.
      expect(cpu.readData(GIFR) & 0x20).toBe(0);
      cpu.writeData(GTCCR, FOC1A);
      expect(chip.drive(1, null)).toBe(level);
    }
  });
});

describe('ATtiny85 timer 1 latching of OCR1A and OCR1B in PWM mode (section 12.2.2)', () => {
  const start = (extra = 0) => {
    const made = make();
    made.cpu.writeData(DDRB, 0x12);
    made.cpu.writeData(OCR1C, 99);
    made.cpu.writeData(OCR1A, 10);
    made.cpu.writeData(OCR1B, 10);
    made.cpu.writeData(GTCCR, 0x40 | 0x20);
    made.cpu.writeData(TCCR1, 0x40 | 0x20 | 1 | extra);
    return made;
  };

  it('a new OCR1A written mid-period reads back at once but takes effect when the count goes back to zero', () => {
    const { chip, cpu } = start();
    chip.run(chip.time + 50 * CYCLE); // count 50, past the compare value 10: low
    expect(chip.drive(1, null)).toBe(0);
    cpu.writeData(OCR1A, 80);
    expect(cpu.readData(OCR1A)).toBe(80);
    expect(chip.drive(1, null)).toBe(0); // an immediate write would raise the pin here
    chip.run(chip.time + 20 * CYCLE); // count 70
    expect(chip.drive(1, null)).toBe(0);
    chip.run(chip.time + 40 * CYCLE); // count 10 of the next period: the new value 80 is high until 80
    expect(chip.drive(1, null)).toBe(1);
    chip.run(chip.time + 60 * CYCLE); // count 70
    expect(chip.drive(1, null)).toBe(1);
    chip.run(chip.time + 20 * CYCLE); // count 90
    expect(chip.drive(1, null)).toBe(0);
  });

  it('OCR1B is latched the same way, and the last write before the top wins', () => {
    const { chip, cpu } = start();
    chip.run(chip.time + 50 * CYCLE);
    cpu.writeData(OCR1B, 60);
    cpu.writeData(OCR1B, 90);
    expect(chip.drive(4, null)).toBe(0);
    chip.run(chip.time + 50 * CYCLE); // count 0 of the next period (cycle 100) plus nothing; run to count 80
    chip.run(chip.time + 80 * CYCLE);
    expect(chip.drive(4, null)).toBe(1);
    chip.run(chip.time + 15 * CYCLE);
    expect(chip.drive(4, null)).toBe(0);
  });

  it('a write while the clock is stopped, or without PWM, is used at once', () => {
    const { chip, cpu } = make();
    cpu.writeData(DDRB, 0x02);
    cpu.writeData(OCR1C, 99);
    cpu.writeData(TCCR1, 0x40 | 0x20); // PWM on, clock stopped
    cpu.writeData(OCR1A, 80);
    cpu.writeData(TCCR1, 0x40 | 0x20 | 1);
    chip.run(chip.time + 50 * CYCLE);
    expect(chip.drive(1, null)).toBe(1);
  });
});

describe('ATtiny85 timer 1 complementary outputs and the pin-change interrupt', () => {
  it('PB0 (/OC1A) and PB3 (/OC1B) raise it when they move, as PB1 and PB4 do', () => {
    for (const [pin, ddr, setup] of [
      [0, 0x03, () => 0x40 | 0x10 | 1],
      [3, 0x18, () => 0x40 | 1],
    ] as const) {
      const { chip, cpu } = make();
      cpu.writeData(DDRB, ddr);
      cpu.writeData(OCR1C, 99);
      cpu.writeData(OCR1A, 50);
      cpu.writeData(OCR1B, 50);
      cpu.writeData(PCMSK, 1 << pin);
      if (pin === 3) cpu.writeData(GTCCR, 0x40 | 0x10); // PWM1B with COM1B = 01
      cpu.writeData(TCCR1, setup());
      cpu.writeData(GIFR, 0x20);
      expect(cpu.readData(GIFR) & 0x20).toBe(0);
      chip.run(chip.time + 250 * CYCLE);
      expect(cpu.readData(GIFR) & 0x20, `PB${pin}`).toBe(0x20);
    }
  });
});
