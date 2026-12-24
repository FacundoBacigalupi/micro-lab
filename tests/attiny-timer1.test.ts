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

describe('ATtiny85 analog reference', () => {
  /** What analogRead of PB2 (channel 1) gives for 2.5 V with the reference bits of ADMUX (REFS2 is bit 4 on this chip). */
  const read = (refs: number) => {
    const { chip, cpu } = make();
    chip.setAnalog(1, 512);
    cpu.writeData(0x27, refs | 1);
    cpu.writeData(0x26, 0x87);
    cpu.writeData(0x26, 0xc7);
    chip.run(5);
    return cpu.readData(0x24) | (cpu.readData(0x25) << 8);
  };
  it('uses 2.56 V when REFS2:0 = 11x and 1.1 V when it is 010, and Vcc otherwise', () => {
    expect(read(0x00)).toBe(512);
    expect(read(0x10)).toBe(512); // REFS2 alone is still Vcc
    expect(read(0x80)).toBe(1023); // 1.1 V: 2.5 V is past the top
    expect(read(0x80 | 0x40 | 0x10)).toBe(1000); // 2.56 V, with the capacitor
    expect(read(0x80 | 0x10)).toBe(1000); // 2.56 V
  });
});

describe('ATtiny85 timer 1 compare value waiting to be latched (section 12.2.2)', () => {
  const [OCR1C, TIMSK] = [0x4d, 0x59];
  const start = () => {
    const made = make();
    made.cpu.writeData(OCR1C, 99);
    made.cpu.writeData(OCR1A, 10);
    made.cpu.writeData(TCCR1, 0x40 | 0x20 | 1); // PWM1A, no prescaler: one count per CPU cycle
    return made;
  };
  const CYCLE = 1 / 8000;

  it('a polled OCF1A comes at the compare value in use, not at the one just written', () => {
    const { chip, cpu } = start();
    cpu.writeData(TIFR, 0x40);
    chip.run(chip.time + 5 * CYCLE);
    cpu.writeData(OCR1A, 60); // waits for the top of the count: the match of the old value, 10, still comes
    chip.run(chip.time + 15 * CYCLE); // the count is near 20
    expect(cpu.readData(TIFR) & 0x40).toBe(0x40);
  });

  it('the compare interrupt is asked for at the compare value in use too', () => {
    const { chip, cpu } = start();
    const pending = () => (cpu as unknown as { pendingInterrupts: unknown[] }).pendingInterrupts[3];
    cpu.writeData(TIFR, 0x40);
    cpu.writeData(TIMSK, 0x40);
    chip.run(chip.time + 5 * CYCLE);
    cpu.writeData(OCR1A, 60);
    expect(pending()).toBeFalsy();
    chip.run(chip.time + 15 * CYCLE); // no `sei`: the request stays pending
    expect(pending()).toBeTruthy();
  });
});
