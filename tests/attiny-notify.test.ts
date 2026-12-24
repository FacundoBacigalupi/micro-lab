import { describe, expect, it } from 'vitest';
import { Attiny85 } from '../src/engine/attiny';

type Cpu = { writeData(address: number, value: number): void };
const [DDRB, PORTB, USICR, USIDR] = [0x37, 0x38, 0x2d, 0x2f];

/** A chip in the two-wire mode with SCL held low from outside, so that SDA moving is data and not a start condition. */
function twoWire() {
  const chip = new Attiny85([], 0);
  const cpu = (chip as unknown as { cpu: Cpu }).cpu;
  let calls = 0;
  cpu.writeData(USIDR, 0xff);
  cpu.writeData(PORTB, 0x05);
  cpu.writeData(USICR, 0x20);
  chip.drive(2, 0);
  chip.onChange = () => calls++;
  return { chip, cpu, calls: () => calls, reset: () => (calls = 0) };
}

describe('ATtiny85 tells the circuit once for a change of a pin', () => {
  it('once when a write moves a line of the two-wire bus (it was twice)', () => {
    const { cpu, calls, reset } = twoWire();
    cpu.writeData(DDRB, 0x01); // SDA becomes an output with a high bit: the line does not move
    expect(calls()).toBe(1);
    reset();
    cpu.writeData(PORTB, 0x04); // SDA goes low
    expect(calls()).toBe(1);
  });

  it('still tells the circuit when the chip lets go of a line that something else holds low', () => {
    const { chip, cpu, calls, reset } = twoWire();
    cpu.writeData(PORTB, 0x04);
    cpu.writeData(DDRB, 0x01);
    chip.drive(0, 0); // the other chip holds SDA low as well
    expect(chip.drive(0, 0)).toBe(0);
    reset();
    cpu.writeData(PORTB, 0x05); // this side lets go: the line does not move, but what this side pulls does
    expect(calls()).toBe(1);
    expect(chip.drive(0, 0)).toBe(1);
  });

  it('once for a plain pin outside the USI', () => {
    const chip = new Attiny85([], 0);
    const cpu = (chip as unknown as { cpu: Cpu }).cpu;
    let calls = 0;
    chip.onChange = () => calls++;
    cpu.writeData(DDRB, 0x08);
    calls = 0;
    cpu.writeData(PORTB, 0x08);
    expect(calls).toBe(1);
  });
});
