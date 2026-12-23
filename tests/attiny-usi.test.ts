import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compile, findCli } from '../server/compile';
import { ATTINY_PROGRAMS, Attiny85 } from '../src/engine/attiny';
import { Eeprom25 } from '../src/engine/eeprom';
import { EXAMPLES } from '../src/engine/examples';
import { parseHex } from '../src/engine/programs';
import { Simulator } from '../src/engine/simulator';
import sketches from '../src/engine/sketches.json';

const code = (name: string) => parseHex((sketches as unknown as Record<string, { hex: string }>)[name].hex);

/** Two chips wired both ways on the three lines of the USI. */
function pair(master: string, slave: string, lines: [number, number][]) {
  const wires = lines.flatMap(([from, to], i) => [
    { id: `a${i}`, from: { part: 'm', pin: from }, to: { part: 's', pin: to } },
    { id: `b${i}`, from: { part: 's', pin: to }, to: { part: 'm', pin: from } },
  ]);
  return new Simulator({
    parts: [
      { id: 'm', type: 'attiny85', x: 0, y: 0, program: 'custom', code: code(master) },
      { id: 's', type: 'attiny85', x: 0, y: 0, program: 'custom', code: code(slave) },
    ],
    wires,
  }, () => undefined);
}

describe('ATtiny85 USI as a slave', () => {
  it('answers an SPI master that moves the clock from outside, with the overflow interrupt', () => {
    // MOSI (the master's PB1) goes to the slave's DI (PB0); the answer comes back from DO (PB1) to the master's DI (PB0).
    const sim = new Simulator({
      parts: [
        { id: 'm', type: 'attiny85', x: 0, y: 0, program: 'custom', code: code('tiny-spi-master') },
        { id: 's', type: 'attiny85', x: 0, y: 0, program: 'custom', code: code('tiny-spi-slave') },
      ],
      wires: [
        { id: '1', from: { part: 'm', pin: 1 }, to: { part: 's', pin: 0 } },
        { id: '2', from: { part: 'm', pin: 2 }, to: { part: 's', pin: 2 } },
        { id: '3', from: { part: 's', pin: 1 }, to: { part: 'm', pin: 0 } },
      ],
    }, () => undefined);
    sim.advance(400);
    // The slave got 0x5A, and the master got the 0x5B that the slave prepared in its interrupt.
    expect(sim.pin('s', 'o', 4)).toBe(1);
    expect(sim.pin('m', 'o', 4)).toBe(1);
  }, 120000);

  it('is an I²C device that holds SCL low while it is busy, with the start and overflow interrupts', () => {
    const sim = pair('tiny-i2c-master', 'tiny-i2c-slave', [[0, 0], [2, 2]]);
    // The slave pulls SCL down (the start detector, then the counter overflow) while the master has let it go: clock stretching.
    let stretched = 0;
    sim.advance(600, () => {
      if (sim.pin('s', 'o', 2) === 0 && sim.pin('m', 'o', 2) === 1) stretched++;
    });
    expect(stretched).toBeGreaterThan(0);
    // The slave kept the byte 0x3C that was written to it and gave back 0x3D when it was read.
    expect(sim.pin('s', 'o', 4)).toBe(1);
    expect(sim.pin('m', 'o', 4)).toBe(1);
  }, 120000);
});

function hasCompiler(): boolean {
  try {
    execFileSync(findCli(), ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Compiles a sketch for the ATtiny85; undefined when the core is not installed (not a failure of the emulator). */
async function build(source: string): Promise<number[] | undefined> {
  const result = await compile(source, 'attiny85');
  return 'hex' in result ? parseHex(result.hex) : undefined;
}

describe.skipIf(!hasCompiler())('ATtiny85 USI flags and clock sources', () => {
  it('raises USIPF at a stop and holds SCL low after a start until the program clears USISIF', async () => {
    const program = await build(`
      void setup() {
        pinMode(3, OUTPUT); pinMode(4, OUTPUT);
        PORTB |= 5; DDRB |= 4;  // SCL is an output, so that the start detector can hold it
        USICR = (1 << USIWM1) | (1 << USICS1);
      }
      void loop() {
        digitalWrite(3, (USISR & (1 << USIPF)) != 0);
        if (USISR & (1 << USISIF)) {
          digitalWrite(4, HIGH);
          delay(20);                 // busy: SCL stays low meanwhile
          USISR = (1 << USISIF);     // writing a one clears the flag and lets SCL go
        }
      }`);
    if (!program) return;
    const chip = new Attiny85(program, 0);
    const step = (sda: number, scl: number, ms = 1) => {
      chip.drive(0, sda);
      chip.drive(1, null);
      chip.drive(2, scl);
      chip.run(chip.time + ms);
    };
    step(1, 1);
    expect(chip.drive(3, null)).toBe(0);
    step(0, 1); // a start: SDA falls while SCL is high
    expect(chip.drive(4, null)).toBe(1);
    // The start detector holds SCL low: this side pulls the line.
    expect(chip.drive(2, 1)).toBe(0);
    step(0, 1, 30);
    expect(chip.drive(2, 1)).toBe(1);
    step(0, 0);
    step(0, 1);
    expect(chip.drive(3, null)).toBe(0);
    step(1, 1); // a stop: SDA rises while SCL is high
    expect(chip.drive(3, null)).toBe(1);
  }, 120000);

  it('counts the compare matches of timer 0 when they are the clock', async () => {
    const program = await build(`
      void setup() {
        pinMode(4, OUTPUT);
        TCCR0A = (1 << WGM01);                  // compare match A clears the count
        TCCR0B = (1 << CS02) | (1 << CS00);     // 8 MHz / 1024
        OCR0A = 77;                             // a match about every 10 ms
        USICR = (1 << USICS0);                  // the shift register and the counter run on the matches
        USISR = (1 << USIOIF) | 8;              // eight steps to the overflow
      }
      void loop() {
        if (USISR & (1 << USIOIF)) {
          USISR = (1 << USIOIF) | 8;
          PINB = (1 << 4);
        }
      }`);
    if (!program) return;
    const chip = new Attiny85(program, 0);
    let flips = 0;
    let before = chip.drive(4, null);
    for (let ms = 1; ms <= 400; ms++) {
      chip.run(ms);
      const now = chip.drive(4, null);
      if (now !== before) flips++;
      before = now;
    }
    // Eight matches (80 ms) per flip: about five in 400 ms.
    expect(flips).toBeGreaterThanOrEqual(4);
    expect(flips).toBeLessThanOrEqual(6);
  }, 120000);
});

describe.skipIf(!hasCompiler())('ATtiny85 SPI mode through the USI', () => {
  const tiny = readFileSync('sketches/tiny-spi.ino', 'utf8');
  const STROBE = 'const byte STROBE = (1 << USIWM0) | (1 << USICS1) | (1 << USICLK) | (1 << USITC);';

  /** Runs the sketch of the EEPROM example with the clock idle level (CPOL) and sampling edge (USICS0) of an SPI mode. */
  async function store(mode: number): Promise<{ text: string; light: number } | undefined> {
    expect(tiny).toContain(STROBE);
    const idleHigh = (mode & 2) !== 0;
    // Idle low samples on the rising edge in modes 0 and 3 (the second needs the clock to idle high); the other two sample on the falling edge.
    const fallingEdge = mode === 1 || mode === 2;
    let source = tiny.replace(STROBE, STROBE.replace('(1 << USITC)', fallingEdge ? '(1 << USITC) | (1 << USICS0)' : '(1 << USITC)'));
    if (idleHigh) source = source.replace('pinMode(2, OUTPUT);  // USCK', 'pinMode(2, OUTPUT);\n  digitalWrite(2, HIGH);  // USCK idles high');
    const program = await build(source);
    if (!program) return undefined;
    const sim = new Simulator({
      parts: [
        { id: 'u', type: 'attiny85', x: 0, y: 0, program: 'custom', code: program },
        { id: 'm', type: 'eeprom', x: 0, y: 0 },
        { id: 'l', type: 'led', x: 0, y: 0 },
      ],
      wires: [
        { id: '1', from: { part: 'u', pin: 3 }, to: { part: 'm', pin: 0 } },
        { id: '2', from: { part: 'u', pin: 2 }, to: { part: 'm', pin: 1 } },
        { id: '3', from: { part: 'u', pin: 1 }, to: { part: 'm', pin: 2 } },
        { id: '4', from: { part: 'm', pin: 0 }, to: { part: 'u', pin: 0 } },
        { id: '5', from: { part: 'u', pin: 4 }, to: { part: 'l', pin: 0 } },
      ],
    }, () => undefined);
    sim.advance(100);
    return { text: new TextDecoder().decode(sim.eeprom('m')!.slice(0, 9)), light: sim.pin('l', 'i', 0) };
  }

  it('talks to a memory that works in modes 0 and 3', async () => {
    for (const mode of [0, 3]) {
      const result = await store(mode);
      if (!result) return;
      expect(result, `mode ${mode}`).toEqual({ text: 'MICRO LAB', light: 1 });
    }
  }, 180000);

  it('is not heard by a memory when the clock idle level and the sampling edge make mode 1 or 2', async () => {
    for (const mode of [1, 2]) {
      const result = await store(mode);
      if (!result) return;
      expect(result.text, `mode ${mode}`).not.toBe('MICRO LAB');
      expect(result.light, `mode ${mode}`).toBe(0);
    }
  }, 180000);
});

describe('ATtiny85 SPI answers before the first edge', () => {
  it('shows the first bit of what the memory will answer, and the memory can tell its answer without taking a byte', () => {
    const memory = new Eeprom25();
    memory.step([0]);
    for (const byte of [0x03, 0, 0]) memory.transfer(byte);
    memory.memory[0] = 0x80;
    expect(memory.reply()).toBe(0x80);
    // Asking changes nothing: the real answer is the same one.
    expect(memory.reply()).toBe(0x80);
    const chip = new Attiny85([], 0);
    chip.attachSpi(0, [memory]);
    expect(chip.spiMiso()).toBe(1);
    memory.memory[0] = 0x7f;
    expect(chip.spiMiso()).toBe(0);
    expect(memory.transfer(0)).toBe(0x7f);
  });
});

describe('ATtiny85 examples with two chips', () => {
  it.each(['ex-tiny-spi-link', 'ex-tiny-i2c-link'])('%s: both lights turn on, from the compiled sketches', (id) => {
    const example = EXAMPLES.find((e) => e.id === id)!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(600);
    expect(sim.pin('M4', 'i', 0)).toBe(1);
    expect(sim.pin('S4', 'i', 0)).toBe(1);
  }, 120000);
});

describe.skipIf(!hasCompiler())('ATtiny85 timer 1 top of the count', () => {
  const sketch = (config: string) => `
    // The Arduino core starts with PWM1B on: switch it off first.
    void setup() { pinMode(4, OUTPUT); OCR1C = 99; GTCCR = 0; ${config} }
    void loop() { if (TCNT1 > 150) digitalWrite(4, HIGH); }`;

  async function reachesHigh(config: string): Promise<number | undefined> {
    const program = await build(sketch(config));
    if (!program) return undefined;
    const chip = new Attiny85(program, 0);
    chip.run(20);
    return chip.drive(4, null);
  }

  it('counts to 255 unless the count is cleared at OCR1C (CTC1) or a PWM is on', async () => {
    // Free running: the count goes past OCR1C, up to 255.
    const free = await reachesHigh('TCCR1 = (1 << CS10);');
    if (free === undefined) return;
    expect(free).toBe(1);
    // CTC1 clears it at OCR1C = 99, and PWM1A and PWM1B make the top OCR1C as well.
    expect(await reachesHigh('TCCR1 = (1 << CTC1) | (1 << CS10);')).toBe(0);
    expect(await reachesHigh('TCCR1 = (1 << PWM1A) | (1 << CS10);')).toBe(0);
    expect(await reachesHigh('GTCCR = (1 << PWM1B); TCCR1 = (1 << CS10);')).toBe(0);
  }, 180000);
});

describe('ATtiny85 serial port in software', () => {
  it('shows the text a sketch sends with a bit-banged serial line at 9600 baud', () => {
    const chip = new Attiny85(code('tiny-serial'), 0);
    // The simulator feeds the pins to the chip whenever one changes; the pull-up of RX is what keeps it high.
    chip.onChange = () => chip.drive(2, null);
    chip.run(2500);
    expect(chip.serial).toBe('Hello from the ATtiny85, line 1\nHello from the ATtiny85, line 2\nHello from the ATtiny85, line 3\n');
  });

  it('shows it from the example, which the page runs as it is', () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-tiny-serial')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(1500);
    expect(sim.serial('u')).toContain('Hello from the ATtiny85, line 1\nHello from the ATtiny85, line 2\n');
  });

  it('answers what is typed in the monitor, and finds the baud rate by itself', () => {
    const chip = new Attiny85(code('tiny-serial'), 0);
    // The simulator feeds the pins to the chip whenever one changes; the pull-up of RX is what keeps it high.
    chip.onChange = () => chip.drive(2, null);
    chip.run(1200);
    chip.send('k');
    chip.run(3200);
    expect(chip.serial).toContain('You typed: k\n');
  });

  it('reads a sketch that sends at 115200 baud', async () => {
    if (!hasCompiler()) return;
    const program = await build(`
      void setup() { pinMode(3, OUTPUT); PORTB |= 8; }
      void loop() {
        const char* text = "fast text\n";
        for (const char* c = text; *c; c++) {
          byte v = *c;
          noInterrupts();
          PORTB &= ~8; delayMicroseconds(6);
          for (byte i = 0; i < 8; i++) { if (v & 1) PORTB |= 8; else PORTB &= ~8; v >>= 1; delayMicroseconds(6); }
          PORTB |= 8; delayMicroseconds(12);
          interrupts();
        }
        delay(50);
      }`);
    if (!program) return;
    const chip = new Attiny85(program, 0);
    chip.run(400);
    expect(chip.serial).toContain('fast text\nfast text\n');
  }, 120000);

  it('does not take a blinking pin for a serial line', () => {
    const chip = new Attiny85(ATTINY_PROGRAMS.tinyBlink, 0);
    chip.run(3000);
    expect(chip.serial).toBe('');
  });
});

describe('ATtiny85 timer 1 prescaler', () => {
  it('goes on counting at the beats of the prescaler after TCNT1 is written', () => {
    // An empty program (nops) keeps the processor running.
    const chip = new Attiny85([], 0);
    const cpu = (chip as unknown as { cpu: { cycles: number; writeData(address: number, value: number): void; readData(address: number): number } }).cpu;
    cpu.writeData(0x50, 15); // TCCR1: prescaler CK/16384
    chip.run(2); // 16000 cycles: 384 before the next beat of the prescaler
    cpu.writeData(0x4f, 10);
    expect(cpu.readData(0x4f)).toBe(10);
    chip.run(2.06); // a whole step would take until 32384 cycles, but the beat is only 384 away
    expect(cpu.readData(0x4f)).toBe(11);
  });
});
