import { describe, expect, it } from 'vitest';
import { Attiny85 } from '../src/engine/attiny';

type Cpu = { writeData(address: number, value: number): void; readData(address: number): number };
const [TCCR1, GTCCR, OCR1A, OCR1C, DDRB, DTPS1, DT1B, DT1A, PLLCSR] = [0x50, 0x4c, 0x4e, 0x4d, 0x37, 0x43, 0x44, 0x45, 0x47];
const CYCLE = 1 / 8000; // ms

const make = () => {
  const chip = new Attiny85([], 0);
  return { chip, cpu: (chip as unknown as { cpu: Cpu }).cpu };
};

/** PB1 (OC1A) and PB0 (/OC1A) after each of `count` CPU cycles. */
function pair(chip: Attiny85, count: number): [number, number][] {
  const out: [number, number][] = [];
  const t0 = chip.time;
  for (let i = 0; i < count; i++) {
    chip.run(t0 + (i + 1) * CYCLE);
    out.push([chip.drive(1, null), chip.drive(0, null)]);
  }
  return out;
}

const count = (levels: [number, number][], test: (pair: [number, number]) => boolean) => levels.filter(test).length;

describe('ATtiny85 timer 1 dead time generator (chapter 14)', () => {
  const start = (dt: number, dtps: number) => {
    const made = make();
    made.cpu.writeData(DDRB, 0x03);
    made.cpu.writeData(OCR1C, 99);
    made.cpu.writeData(OCR1A, 50);
    made.cpu.writeData(DTPS1, dtps);
    made.cpu.writeData(DT1A, dt);
    made.cpu.writeData(TCCR1, 0x40 | 0x10 | 1);
    return made;
  };

  it('without dead time the pair never overlaps and never leaves a gap', () => {
    const { chip } = start(0, 0);
    const levels = pair(chip, 300);
    expect(count(levels, ([a, b]) => a === b)).toBe(0);
  });

  it('delays the rising edge of OC1A by DT1AH and of /OC1A by DT1AL prescaled clocks, with both low in between', () => {
    // DT1AH = 2 and DT1AL = 3 clocks, divided by 2: 4 and 6 CPU cycles, in each period of 100.
    const { chip } = start(0x23, 1);
    const levels = pair(chip, 200);
    expect(count(levels, ([a, b]) => a === 1 && b === 1)).toBe(0); // never both high
    const dead = count(levels, ([a, b]) => a === 0 && b === 0);
    expect(dead).toBeGreaterThanOrEqual(18);
    expect(dead).toBeLessThanOrEqual(22); // two periods of 4 + 6
    // Right after the PWM goes high: OC1A is still low for 4 cycles. After the fall at 50: /OC1A waits 6 cycles.
    const second = levels.slice(100);
    const risesAt = second.findIndex(([a]) => a === 1);
    const invRisesAt = second.findIndex(([, b], i) => i > 50 && b === 1);
    expect(risesAt).toBeGreaterThanOrEqual(2);
    expect(risesAt).toBeLessThanOrEqual(5);
    expect(invRisesAt - 50).toBeGreaterThanOrEqual(4);
    expect(invRisesAt - 50).toBeLessThanOrEqual(7);
  });

  it('DT1B and its own prescaler setting work on OC1B and /OC1B (PB4 and PB3)', () => {
    const { chip, cpu } = make();
    cpu.writeData(DDRB, 0x18);
    cpu.writeData(OCR1C, 99);
    cpu.writeData(0x4b, 50);
    cpu.writeData(DTPS1, 3); // divide by 8
    cpu.writeData(DT1B, 0x11); // 8 CPU cycles both ways
    cpu.writeData(GTCCR, 0x40 | 0x10);
    cpu.writeData(TCCR1, 1);
    const levels: [number, number][] = [];
    const t0 = chip.time;
    for (let i = 0; i < 200; i++) {
      chip.run(t0 + (i + 1) * CYCLE);
      levels.push([chip.drive(4, null), chip.drive(3, null)]);
    }
    expect(count(levels, ([a, b]) => a === 1 && b === 1)).toBe(0);
    const dead = count(levels, ([a, b]) => a === 0 && b === 0);
    expect(dead).toBeGreaterThanOrEqual(30);
    expect(dead).toBeLessThanOrEqual(34);
  });

  it('counts the dead time on the PCK clock once PCKE is set', () => {
    const { chip, cpu } = make();
    cpu.writeData(DDRB, 0x03);
    cpu.writeData(PLLCSR, 2);
    chip.run(chip.time + 900 * CYCLE);
    cpu.writeData(PLLCSR, 6);
    cpu.writeData(OCR1C, 255);
    cpu.writeData(OCR1A, 128);
    cpu.writeData(DTPS1, 3);
    cpu.writeData(DT1A, 0xf0); // 15 * 8 = 120 ticks of PCK = 15 CPU cycles
    cpu.writeData(TCCR1, 0x40 | 0x10 | 2); // PCK/2: a period of 64 cycles, the fall at 32
    const levels = pair(chip, 64);
    const dead = count(levels, ([a, b]) => a === 0 && b === 0);
    expect(dead).toBeGreaterThanOrEqual(14);
    expect(dead).toBeLessThanOrEqual(17);
  });

  it('does nothing without COM1A = 01: OC1A alone rises at once', () => {
    const { chip, cpu } = make();
    cpu.writeData(DDRB, 0x02);
    cpu.writeData(OCR1C, 99);
    cpu.writeData(OCR1A, 50);
    cpu.writeData(DT1A, 0xff);
    cpu.writeData(DTPS1, 3);
    cpu.writeData(TCCR1, 0x40 | 0x20 | 1);
    const levels = pair(chip, 100);
    expect(count(levels, ([a]) => a === 1)).toBeGreaterThanOrEqual(48);
  });

  it('DTPS1 keeps two bits', () => {
    const { cpu } = make();
    cpu.writeData(DTPS1, 0xff);
    expect(cpu.readData(DTPS1)).toBe(3);
  });

  it('leaving the complementary mode ends a dead time at once: there is none outside it', () => {
    const { chip, cpu } = start(200, 0); // DT1AH is 12 cycles: OC1A waits that long after the PWM signal rises
    chip.run(chip.time + 3 * CYCLE);
    expect(chip.drive(1, null)).toBe(0);
    cpu.writeData(TCCR1, 0x40 | 0x20 | 1); // COM1A1:0 = 10: the signal's own level, with no wait
    expect(chip.drive(1, null)).toBe(1);
  });
});
