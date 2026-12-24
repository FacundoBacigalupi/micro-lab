import { describe, expect, it } from 'vitest';
import { Attiny85 } from '../src/engine/attiny';

type Cpu = { writeData(address: number, value: number): void };
const [DDRB, PORTB] = [0x37, 0x38];

/** A chip whose PB3 is driven by hand like a software serial TX line, with the time going by the way a sketch's delays would. */
function line() {
  const chip = new Attiny85([], 0);
  const cpu = (chip as unknown as { cpu: Cpu }).cpu;
  cpu.writeData(DDRB, 0x08);
  const set = (level: number) => cpu.writeData(PORTB, level ? 0x08 : 0);
  set(1);
  const wait = (ms: number) => chip.run(chip.time + ms);
  const send = (text: string, baud: number) => {
    const bit = 1000 / baud;
    for (const char of text) {
      const byte = char.charCodeAt(0);
      set(0);
      wait(bit);
      for (let i = 0; i < 8; i++) {
        set((byte >> i) & 1);
        wait(bit);
      }
      set(1);
      wait(bit * 2);
    }
  };
  return { chip, send, wait };
}

describe('ATtiny85 software serial baud rate', () => {
  it('finds the rate and keeps it across a pause when the rate is the same', () => {
    const { chip, send, wait } = line();
    send('Hello world\n', 9600);
    expect(chip.serial).toBe('Hello world\n');
    expect(chip.baud).toBe(9600);
    wait(50);
    send('again\n', 9600);
    expect(chip.serial).toBe('Hello world\nagain\n');
    expect(chip.baud).toBe(9600);
  });

  it('follows a sketch that changes its baud rate after a pause, losing none of the new text', () => {
    const { chip, send, wait } = line();
    send('Hello world\n', 9600);
    expect(chip.baud).toBe(9600);
    wait(20);
    send('Now faster than before\n', 115200);
    expect(chip.baud).toBe(115200);
    expect(chip.serial.endsWith('Now faster than before\n')).toBe(true);
    wait(20);
    send('and slow again\n', 4800);
    expect(chip.baud).toBe(4800);
    expect(chip.serial.endsWith('and slow again\n')).toBe(true);
  });

  it('does not take the pause itself for a change, and still reads short words after it', () => {
    const { chip, send, wait } = line();
    send('First line\n', 19200);
    for (let i = 0; i < 5; i++) {
      wait(300);
      send('ok\n', 19200);
    }
    expect(chip.baud).toBe(19200);
    expect(chip.serial).toBe('First line\n' + 'ok\n'.repeat(5));
  });

  it('sends what is typed at the new rate', () => {
    const { chip, send, wait } = line();
    send('Hello world\n', 9600);
    wait(20);
    send('Hello again\n', 57600);
    expect(chip.baud).toBe(57600);
    const levels: number[] = [];
    chip.onChange = () => levels.push(chip.drive(2, null));
    chip.send('a');
    wait(0.5);
    // At 57600 a bit lasts 17 microseconds: the whole frame is over in 0.2 ms, which at 9600 it would not be.
    expect(levels.at(-1)).toBe(0);
    expect(levels.length).toBeGreaterThan(8);
  });
});

describe('ATtiny85 software serial trial of other baud rates', () => {
  it('ends when the locked rate reads good bytes again, so another rate cannot take over without a new pause', () => {
    const { chip, send, wait } = line();
    send('Hello world\n', 9600);
    wait(20); // a pause opens the trial
    send('abcdefg\n', 9600); // five good bytes at the locked rate end it
    expect(chip.baud).toBe(9600);
    send('ghijklmnopq\n', 115200); // no pause before it: nothing reads at the other rates now
    expect(chip.baud).toBe(9600);
    expect(chip.serial).not.toContain('ghijkl');
  });
});
