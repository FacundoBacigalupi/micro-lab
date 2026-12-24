import { describe, expect, it } from 'vitest';
import { Attiny85 } from '../src/engine/attiny';

describe('ATtiny85 text typed in the serial monitor', () => {
  it('holds an unwired input high only while it is being sent, then lets it float again', () => {
    const chip = new Attiny85([], 0);
    chip.onChange = () => chip.drive(3, null);
    expect(chip.drive(3, null)).toBe(0);
    chip.send('a');
    expect(chip.drive(3, null)).toBe(1);
    // 9600 baud: ten bits and one of idle line take about 1.15 ms.
    chip.run(3);
    expect(chip.drive(3, null)).toBe(0);
    // And it works again for what is typed next.
    chip.send('b');
    expect(chip.drive(3, null)).toBe(1);
  });

  it('does not keep more than 256 characters that the sketch has not read', () => {
    const chip = new Attiny85([], 0);
    chip.send('x'.repeat(5000));
    expect((chip as unknown as { rxQueue: number[] }).rxQueue.length).toBeLessThanOrEqual(256);
  });
});
