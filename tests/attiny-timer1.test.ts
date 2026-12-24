import { describe, expect, it } from 'vitest';
import { Attiny85 } from '../src/engine/attiny';
import { Simulator } from '../src/engine/simulator';

type Cpu = { writeData(address: number, value: number): void; readData(address: number): number };
const make = () => {
  const chip = new Attiny85([], 0);
  return { chip, cpu: (chip as unknown as { cpu: Cpu }).cpu };
};
const [TCNT1, OCR1A, TCCR1, TIFR, DDRB, TCCR0B] = [0x4f, 0x4e, 0x50, 0x58, 0x37, 0x53];

describe('ATtiny85 timer 1 when it is switched off', () => {
  it('tells the circuit when the PWM stops driving a pin, by COM1A or by stopping the clock', () => {
    for (const off of [0x40 | 1, 0x40 | 0x20]) {
      const { chip, cpu } = make();
      let changes = 0;
      chip.onChange = () => changes++;
      cpu.writeData(DDRB, 0x02);
      cpu.writeData(OCR1A, 200);
      cpu.writeData(TCCR1, 0x40 | 0x20 | 1);
      chip.run(0.001);
      expect(chip.drive(1, null)).toBe(1);
      changes = 0;
      cpu.writeData(TCCR1, off);
      expect(chip.drive(1, null)).toBe(0);
      expect(changes).toBeGreaterThan(0);
    }
  });

  it('lights an LED only while the PWM drives it, in the simulator', () => {
    const sim = new Simulator({
      parts: [{ id: 'u', type: 'attiny85', x: 0, y: 0 }, { id: 'l', type: 'led', x: 0, y: 0 }],
      wires: [{ id: 'w', from: { part: 'u', pin: 1 }, to: { part: 'l', pin: 0 } }],
    }, () => undefined);
    const cpu = ((sim as unknown as { boards: { arduino: object }[] }).boards[0].arduino as unknown as { cpu: Cpu }).cpu;
    cpu.writeData(DDRB, 0x02);
    cpu.writeData(OCR1A, 255);
    cpu.writeData(TCCR1, 0x40 | 0x20 | 1);
    sim.advance(1);
    expect(sim.pin('l', 'i', 0)).toBe(1);
    cpu.writeData(TCCR1, 0x40 | 1);
    sim.advance(1);
    expect(sim.pin('l', 'i', 0)).toBe(0);
  });

  it('keeps the count while the clock is stopped and goes on from it', () => {
    const { chip, cpu } = make();
    cpu.writeData(TCCR1, 1);
    chip.run(0.01); // 80 cycles
    const running = cpu.readData(TCNT1);
    expect(running).toBe(80);
    cpu.writeData(TCCR1, 0);
    expect(cpu.readData(TCNT1)).toBe(80);
    chip.run(0.02);
    expect(cpu.readData(TCNT1)).toBe(80);
    cpu.writeData(TCCR1, 1);
    expect(cpu.readData(TCNT1)).toBe(80);
  });
});

describe('ATtiny85 TIFR is shared by the two timers', () => {
  it('clearing a flag of timer 1 leaves the flags of timer 0', () => {
    const { chip, cpu } = make();
    cpu.writeData(TCCR0B, 1); // timer 0 overflows every 256 cycles
    chip.run(0.05);
    const before = cpu.readData(TIFR);
    expect(before & 0x02).toBe(0x02);
    cpu.writeData(TIFR, 1 << 2); // clears TOV1 only
    expect(cpu.readData(TIFR)).toBe(before & ~(1 << 2));
    cpu.writeData(TIFR, 0x02); // and clearing TOV0 leaves the rest
    expect(cpu.readData(TIFR) & 0x02).toBe(0);
  });
});
