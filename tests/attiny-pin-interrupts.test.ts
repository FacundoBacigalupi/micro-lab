import { describe, expect, it } from 'vitest';
import { compile } from '../server/compile';
import { assertHex, hasCompiler } from './compiler';
import { Attiny85 } from '../src/engine/attiny';
import { parseHex } from '../src/engine/programs';

type Cpu = { data: Uint8Array; writeData(address: number, value: number): void; readData(address: number): number };
const [MCUCR, GIMSK, GIFR, PCMSK, DDRB] = [0x55, 0x5b, 0x5a, 0x35, 0x37];
const cpuOf = (chip: Attiny85) => (chip as unknown as { cpu: Cpu }).cpu;

async function build(source: string): Promise<number[]> {
  const result = await compile(source, 'attiny85');
  assertHex(result);
  return parseHex(result.hex);
}

describe('ATtiny85 INT0 and pin-change interrupts, by hand', () => {
  const sense = (mode: number, steps: number[]) => {
    const chip = new Attiny85([], 0);
    const cpu = cpuOf(chip);
    cpu.writeData(MCUCR, mode);
    cpu.writeData(GIMSK, 0x40);
    steps.forEach((level) => chip.drive(2, level));
    return (cpu.readData(GIFR) & 0x40) !== 0;
  };

  it('INT0 follows ISC01:0 on PB2', () => {
    // The pin starts low (nothing wired, no pull-up): a rise then a fall.
    expect(sense(1, [1])).toBe(true); // any change
    expect(sense(2, [1])).toBe(false); // falling edge: a rise does nothing
    expect(sense(2, [1, 0])).toBe(true);
    expect(sense(3, [1])).toBe(true); // rising edge
    expect(sense(3, [1, 0])).toBe(true); // the rise stays flagged
  });

  it('INT0 does not flag while its enable bit is clear, and a one written to GIFR clears the flag', () => {
    const chip = new Attiny85([], 0);
    const cpu = cpuOf(chip);
    cpu.writeData(MCUCR, 1);
    chip.drive(2, 1);
    expect(cpu.readData(GIFR) & 0x40).toBe(0);
    cpu.writeData(GIMSK, 0x40);
    chip.drive(2, 0);
    expect(cpu.readData(GIFR) & 0x40).toBe(0x40);
    cpu.writeData(GIFR, 0x40);
    expect(cpu.readData(GIFR) & 0x40).toBe(0);
  });

  it('the low-level mode is a request that lasts while the pin is low and leaves no flag', () => {
    const chip = new Attiny85([], 0);
    const cpu = cpuOf(chip) as unknown as Cpu & { pendingInterrupts: unknown[] };
    chip.drive(2, 1);
    cpu.writeData(GIMSK, 0x40); // MCUCR is 0: low level
    expect(cpu.pendingInterrupts[1]).toBeFalsy();
    chip.drive(2, 0);
    expect(cpu.pendingInterrupts[1]).toBeTruthy();
    expect(cpu.readData(GIFR) & 0x40).toBe(0);
    chip.drive(2, 1);
    expect(cpu.pendingInterrupts[1]).toBeFalsy();
  });

  it('a write to GIFR does not cancel the low-level request while the pin is still low', () => {
    const chip = new Attiny85([], 0);
    const cpu = cpuOf(chip) as unknown as Cpu & { pendingInterrupts: unknown[] };
    chip.drive(2, 0);
    cpu.writeData(GIMSK, 0x40);
    expect(cpu.pendingInterrupts[1]).toBeTruthy();
    cpu.writeData(GIFR, 0x40);
    expect(cpu.pendingInterrupts[1]).toBeTruthy();
    chip.drive(2, 1);
    expect(cpu.pendingInterrupts[1]).toBeFalsy();
  });

  it('INTF0 reads zero in the low-level mode, also when it was raised by an edge mode before', () => {
    const chip = new Attiny85([], 0);
    const cpu = cpuOf(chip) as unknown as Cpu & { pendingInterrupts: unknown[] };
    cpu.writeData(MCUCR, 1);
    cpu.writeData(GIMSK, 0x40);
    chip.drive(2, 1);
    expect(cpu.readData(GIFR) & 0x40).toBe(0x40);
    cpu.writeData(MCUCR, 0);
    expect(cpu.readData(GIFR) & 0x40).toBe(0);
    expect(cpu.pendingInterrupts[1]).toBeFalsy(); // the pin is high: no level request either
  });

  it('writing PORTB on a pin that timer 1 drives raises no pin change: the pin does not move', () => {
    const chip = new Attiny85([], 0);
    const cpu = cpuOf(chip);
    cpu.writeData(DDRB, 2);
    cpu.writeData(0x4e, 200); // OCR1A
    cpu.writeData(0x50, 0x61); // PWM1A, COM1A = 10, no prescaler: PB1 is high from the start of the count
    cpu.writeData(PCMSK, 0x02);
    cpu.writeData(GIFR, 0x20);
    expect(chip.drive(1, null)).toBe(1);
    cpu.writeData(0x38, 2); // PORTB bit 1 high
    expect(chip.drive(1, null)).toBe(1);
    expect(cpu.readData(GIFR) & 0x20).toBe(0);
  });

  it('PCINT0..4 flag only the pins that PCMSK enables, and PCIE gates the request', () => {
    const chip = new Attiny85([], 0);
    const cpu = cpuOf(chip) as unknown as Cpu & { pendingInterrupts: unknown[] };
    cpu.writeData(PCMSK, 0x10); // PB4
    chip.drive(3, 1);
    expect(cpu.readData(GIFR) & 0x20).toBe(0);
    chip.drive(4, 1);
    expect(cpu.readData(GIFR) & 0x20).toBe(0x20);
    expect(cpu.pendingInterrupts[2]).toBeFalsy(); // PCIE is off
    cpu.writeData(GIMSK, 0x20); // enabling with the flag up asks for it
    expect(cpu.pendingInterrupts[2]).toBeTruthy();
    cpu.writeData(GIFR, 0x20);
    expect(cpu.readData(GIFR) & 0x20).toBe(0);
    expect(cpu.pendingInterrupts[2]).toBeFalsy();
    // An output toggled by the program changes the pin as well.
    cpu.writeData(DDRB, 0x10);
    cpu.writeData(0x36, 0x10);
    expect(cpu.readData(GIFR) & 0x20).toBe(0x20);
  });
});

describe.skipIf(!hasCompiler('attiny85'))('ATtiny85 interrupts, from compiled sketches', () => {
  it('ISR(INT0_vect) runs on each falling edge of PB2 and ISR(PCINT0_vect) on a change of an enabled pin', async () => {
    const program = await build(`
      volatile unsigned int falls = 0, changes = 0;
      ISR(INT0_vect) { falls++; }
      ISR(PCINT0_vect) { changes++; }
      void setup() {
        DDRB |= (1 << 0) | (1 << 1);
        PORTB |= (1 << 2);                 // PB2 pulled up
        MCUCR |= (1 << ISC01);             // falling edge
        PCMSK |= (1 << PCINT3);
        GIMSK |= (1 << INT0) | (1 << PCIE);
        sei();
      }
      void loop() {
        // PB0 and PB1 show the low bits of the counters
        PORTB = (PORTB & ~3) | (falls & 1) | ((changes & 1) << 1);
      }`);
    const chip = new Attiny85(program, 0);
    const level = (pin: number, value: number, ms = 1) => {
      chip.drive(pin, value);
      chip.run(chip.time + ms);
    };
    const outs = () => chip.drive(0, null) | (chip.drive(1, null) << 1);
    level(2, 1);
    level(3, 0);
    chip.run(chip.time + 1);
    const base = outs();
    level(2, 0); // a fall: INT0
    expect(outs()).toBe(base ^ 1);
    level(2, 1); // a rise: nothing
    expect(outs()).toBe(base ^ 1);
    level(2, 0);
    expect(outs()).toBe(base);
    level(3, 1); // PCINT3
    expect(outs()).toBe(base ^ 2);
    level(3, 0);
    expect(outs()).toBe(base);
    level(4, 1); // PB4 is not in PCMSK
    expect(outs()).toBe(base);
  }, 120000);

  it('attachInterrupt(0, ...) works when the core has it', async () => {
    const program = await build(`
      volatile byte hits = 0;
      void onFall() { hits++; }
      void setup() {
        pinMode(0, OUTPUT);
        pinMode(2, INPUT_PULLUP);
        attachInterrupt(0, onFall, FALLING);
      }
      void loop() { digitalWrite(0, hits & 1); }`);
    const chip = new Attiny85(program, 0);
    chip.drive(2, 1);
    chip.run(chip.time + 2);
    expect(chip.drive(0, null)).toBe(0);
    chip.drive(2, 0);
    chip.run(chip.time + 1);
    expect(chip.drive(0, null)).toBe(1);
  }, 120000);
});

describe('ATtiny85 INT0 request while the sense is changed, and the EEPROM ready interrupt', () => {
  it('changing the sense in MCUCR makes or withdraws the low-level request at once', () => {
    const chip = new Attiny85([], 0);
    const cpu = cpuOf(chip) as unknown as Cpu & { pendingInterrupts: unknown[] };
    chip.drive(2, 0);
    cpu.writeData(MCUCR, 1);
    cpu.writeData(GIMSK, 0x40);
    expect(cpu.pendingInterrupts[1]).toBeFalsy(); // any change: no level request
    cpu.writeData(MCUCR, 0);
    expect(cpu.pendingInterrupts[1]).toBeTruthy(); // low level with the pin low
    cpu.writeData(MCUCR, 2);
    expect(cpu.pendingInterrupts[1]).toBeFalsy();
  });

  it('the EEPROM ready interrupt is vector 6 and is asked for while the EEPROM is idle and EERIE is set', () => {
    const chip = new Attiny85([], 0);
    const cpu = cpuOf(chip) as unknown as Cpu & { pendingInterrupts: unknown[] };
    expect(cpu.pendingInterrupts[6]).toBeFalsy();
    cpu.writeData(0x3c, 0x08); // EECR: EERIE
    expect(cpu.pendingInterrupts[6]).toBeTruthy();
  });
});
