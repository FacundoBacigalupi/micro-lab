import { describe, expect, it } from 'vitest';
import { ATTINY85 } from '../src/engine/attiny';
import { UNO } from '../src/engine/arduino';
import { Dht11 } from '../src/engine/dht11';
import { Eeprom25 } from '../src/engine/eeprom';
import { EXAMPLES } from '../src/engine/examples';
import { Keypad } from '../src/engine/keypad';
import { I2cBus } from '../src/engine/i2c';
import { Oled } from '../src/engine/oled';
import { Oled1327 } from '../src/engine/oled1327';
import { cleanPart } from '../src/ui/sanitize';
import { Ranger } from '../src/engine/ranger';
import { PICO, PICO_TEST_BLINK, loadPico } from '../src/engine/pico';
import { Simulator } from '../src/engine/simulator';
import type { Circuit, Part } from '../src/engine/types';

const part = (id: string, type: Part['type']): Part => ({ id, type, x: 0, y: 0 });
const wire = (from: string, to: string, pin = 0, fromPin = 0) => ({ id: `${from}-${to}-${pin}`, from: { part: from, pin: fromPin }, to: { part: to, pin } });

describe('74HC595 shift register', () => {
  const circuit: Circuit = {
    parts: [part('ser', 'switch'), part('clk', 'switch'), part('latch', 'switch'), part('oe', 'switch'), { ...part('clr', 'switch'), on: true }, part('s', 'shift595')],
    wires: [wire('ser', 's', 0), wire('clk', 's', 1), wire('latch', 's', 2), wire('oe', 's', 3), wire('clr', 's', 4)],
  };
  const outputs = (sim: Simulator) => Array.from({ length: 9 }, (_, i) => sim.pin('s', 'o', i));
  /** Sends the bits, first one first, with a pulse of the clock for each. */
  const send = (sim: Simulator, bits: number[]) => {
    for (const bit of bits) {
      sim.setSource('ser', !!bit);
      sim.setSource('clk', true);
      sim.setSource('clk', false);
    }
  };
  const pulse = (sim: Simulator, name: string) => {
    sim.setSource(name, true);
    sim.setSource(name, false);
  };

  it('shifts on the rising edge of SRCLK and shows the bits only after RCLK', () => {
    const sim = new Simulator(circuit, () => undefined);
    // 0b10110001 sent most significant bit first, like shiftOut: bit 7 ends in Q7.
    send(sim, [1, 0, 1, 1, 0, 0, 0, 1]);
    expect(outputs(sim).slice(0, 8)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    pulse(sim, 'latch');
    expect(outputs(sim).slice(0, 8)).toEqual([1, 0, 0, 0, 1, 1, 0, 1]);
  });

  it('keeps the shown byte while the next one is shifted in, and passes the bits on through Q7S', () => {
    const sim = new Simulator(circuit, () => undefined);
    send(sim, [1, 1, 1, 1, 1, 1, 1, 1]);
    pulse(sim, 'latch');
    // The shift register is full of ones: Q7S is high.
    expect(outputs(sim)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
    send(sim, [0, 0, 0, 0]);
    expect(outputs(sim).slice(0, 8)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    expect(outputs(sim)[8]).toBe(1);
    send(sim, [0, 0, 0, 0]);
    expect(outputs(sim)[8]).toBe(0);
  });

  it('clears the shift register with SRCLR low (and not the outputs) and turns the outputs off with OE high', () => {
    const sim = new Simulator(circuit, () => undefined);
    send(sim, [1, 1, 1, 1, 1, 1, 1, 1]);
    pulse(sim, 'latch');
    expect(outputs(sim).slice(0, 8)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    sim.setSource('oe', true);
    expect(outputs(sim).slice(0, 8)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    sim.setSource('oe', false);
    expect(outputs(sim).slice(0, 8)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    sim.setSource('clr', false);
    expect(outputs(sim)[8]).toBe(0);
    pulse(sim, 'latch');
    expect(outputs(sim).slice(0, 8)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('works with nothing wired to OE and SRCLR (low OE shows the outputs, SRCLR counts as high)', () => {
    const bare: Circuit = { parts: circuit.parts.filter((p) => p.id !== 'oe' && p.id !== 'clr'), wires: circuit.wires.filter((w) => w.from.part !== 'oe' && w.from.part !== 'clr') };
    const sim = new Simulator(bare, () => undefined);
    send(sim, [0, 0, 0, 0, 0, 0, 1, 1]);
    pulse(sim, 'latch');
    expect(outputs(sim).slice(0, 8)).toEqual([1, 1, 0, 0, 0, 0, 0, 0]);
  });

  it('is driven by the shiftOut of a sketch: one light runs along the eight outputs', { timeout: 60_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-shift')!;
    const sim = new Simulator(example.circuit, () => undefined);
    const lit = () => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => sim.pin(`Q${i}`, 'i', 0));
    const seen = new Set<number>();
    for (let t = 0; t < 2400; t += 40) {
      sim.advance(40);
      const now = lit();
      expect(now.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1);
      const index = now.indexOf(1);
      if (index >= 0) seen.add(index);
    }
    // It goes all the way along and back.
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});

describe('stepper motor', () => {
  const circuit: Circuit = { parts: [part('a', 'switch'), part('b', 'switch'), part('c', 'switch'), part('d', 'switch'), part('m', 'stepper')], wires: [wire('a', 'm', 0), wire('b', 'm', 1), wire('c', 'm', 2), wire('d', 'm', 3)] };
  const coils = ['a', 'b', 'c', 'd'];
  /** Powers the coils of a pattern (bit 0 is IN1) and lets 1 ms go by. */
  const hold = (sim: Simulator, pattern: number) => {
    coils.forEach((name, i) => sim.setSource(name, !!(pattern & (1 << i))));
    sim.advance(1);
  };
  const FORWARD = [0b0001, 0b0011, 0b0010, 0b0110, 0b0100, 0b1100, 0b1000, 0b1001];

  it('turns one half step each time the field moves to the next pattern, and back for the previous one', () => {
    const sim = new Simulator(circuit, () => undefined);
    for (let i = 0; i < 8; i++) hold(sim, FORWARD[i]);
    expect(sim.shaft('m')?.steps).toBe(7);
    hold(sim, FORWARD[0]);
    expect(sim.shaft('m')?.steps).toBe(8);
    for (let i = 7; i >= 0; i--) hold(sim, FORWARD[i]);
    expect(sim.shaft('m')?.steps).toBe(0);
    // 4096 half steps are one turn of the shaft.
    for (let i = 1; i <= 4096; i++) hold(sim, FORWARD[i % 8]);
    expect(sim.shaft('m')).toMatchObject({ steps: 4096, angle: 360 });
  });

  it('takes the two-coil sequence of the Stepper library as two half steps for each step', () => {
    const sim = new Simulator(circuit, () => undefined);
    hold(sim, 0b0011);
    for (let i = 0; i < 4; i++) hold(sim, [0b0110, 0b1100, 0b1001, 0b0011][i]);
    expect(sim.shaft('m')?.steps).toBe(8);
  });

  it('ignores a pattern that only lasts while the pins of a board change one by one', () => {
    const sim = new Simulator(circuit, () => undefined);
    hold(sim, 0b0011);
    // From 0011 to 0110 through 0010: the middle one lasts no time at all.
    sim.setSource('a', false);
    sim.setSource('c', true);
    sim.advance(1);
    expect(sim.shaft('m')?.steps).toBe(2);
    // No coil at all, or opposite coils, hold the shaft.
    hold(sim, 0);
    hold(sim, 0b0101);
    expect(sim.shaft('m')?.steps).toBe(2);
  });

  it('is turned by the sketch of the example, a turn forward and then back', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-stepper')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(2000);
    const half = sim.shaft('m')!;
    expect(half.steps).toBeGreaterThan(1900);
    expect(half.steps).toBeLessThan(2100);
    sim.advance(2700);
    // The turn is over and the sketch waits (the first pattern it writes only tells where the rotor starts, so that step is not counted).
    expect(sim.shaft('m')!.steps).toBeGreaterThanOrEqual(4095);
    expect(sim.shaft('m')!.steps).toBeLessThanOrEqual(4096);
    sim.advance(5500);
    expect(Math.abs(sim.shaft('m')!.steps)).toBeLessThanOrEqual(2);
  });
});

describe('HC-SR04 distance sensor', () => {
  const circuit: Circuit = { parts: [part('t', 'switch'), { ...part('k', 'pot'), value: 0 }, part('r', 'ranger'), part('p', 'probe')], wires: [wire('t', 'r', 0), wire('k', 'r', 1), wire('r', 'p', 0)] };

  it('raises ECHO after its burst for 58 microseconds a centimetre, once TRIG has pulsed', () => {
    const sim = new Simulator(circuit, () => undefined);
    // 1023 is 400 cm.
    sim.setLevel('k', 1023);
    expect(sim.distance('r')).toBe(400);
    sim.setSource('t', true);
    sim.advance(0.012);
    sim.setSource('t', false);
    expect(sim.pin('p', 'i', 0)).toBe(0);
    sim.advance(0.1);
    expect(sim.pin('p', 'i', 0)).toBe(0);
    sim.advance(0.2);
    expect(sim.pin('p', 'i', 0)).toBe(1);
    // 400 cm is 23.3 ms of echo: still high after 20, low after 24.
    sim.advance(20);
    expect(sim.pin('p', 'i', 0)).toBe(1);
    sim.advance(4);
    expect(sim.pin('p', 'i', 0)).toBe(0);
  });

  it('measures the width of the pulse to the centimetre, and ignores a TRIG that is too short', () => {
    const sim = new Simulator(circuit, () => undefined);
    sim.setLevel('k', 256);
    const edges: number[] = [];
    const watch = () => sim.advance(0.01, () => {});
    sim.setSource('t', true);
    sim.advance(0.003);
    sim.setSource('t', false);
    sim.advance(1);
    expect(sim.flips('r', 'o', 0)).toBe(0);
    sim.setSource('t', true);
    sim.advance(0.012);
    sim.setSource('t', false);
    const start = sim.time;
    let rose = -1;
    let fell = -1;
    for (let i = 0; i < 4000 && fell < 0; i++) {
      sim.advance(0.01, () => {});
      if (rose < 0 && sim.pin('r', 'o', 0)) rose = sim.time;
      if (rose >= 0 && !sim.pin('r', 'o', 0)) fell = sim.time;
    }
    void edges;
    void watch;
    const centimetres = sim.distance('r')!;
    expect((fell - rose) / 0.0583).toBeGreaterThan(centimetres - 1);
    expect((fell - rose) / 0.0583).toBeLessThan(centimetres + 1);
    expect(rose - start).toBeGreaterThan(0.15);
    expect(rose - start).toBeLessThan(0.3);
  });

  it('is read by pulseIn in the sketch of the example: the serial port says the distance and D13 warns when it is near', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-ranger')!;
    const sim = new Simulator(example.circuit, () => undefined);
    // 512 is 201 cm; 51 is 22 cm.
    sim.setLevel('P1', 512);
    sim.advance(1000);
    const far = sim.serial('u').trim().split('\n').at(-2)!;
    expect(far).toMatch(/Distance: 20[01] cm/);
    expect(sim.pin('D13', 'i', 0)).toBe(0);
    sim.setLevel('P1', 51);
    sim.advance(1000);
    expect(sim.serial('u').trim().split('\n').at(-2)).toMatch(/Distance: 2[12] cm/);
    expect(sim.pin('D13', 'i', 0)).toBe(1);
  });
});

describe('SSD1327 16-gray OLED screen', () => {
  const command = (screen: Oled1327, ...bytes: number[]) => {
    screen.start();
    for (const byte of bytes) {
      screen.write(0x80);
      screen.write(byte);
    }
    screen.stop();
  };
  const data = (screen: Oled1327, bytes: number[]) => {
    screen.start();
    screen.write(0x40);
    for (const byte of bytes) screen.write(byte);
    screen.stop();
  };
  /** What the libraries send first: the sequence of Adafruit_SSD1327 (re-map 0x51), then display on. */
  const init = (screen: Oled1327) => command(screen, 0xae, 0x81, 0x80, 0xa0, 0x51, 0xa1, 0x00, 0xa2, 0x00, 0xa6, 0xa8, 0x7f, 0xb1, 0x11, 0xb3, 0x00, 0xab, 0x01, 0xb6, 0x04, 0xbe, 0x0f, 0xbc, 0x08, 0xd5, 0x62, 0xfd, 0x12, 0xa4, 0xaf);

  it('answers at both of its addresses and shows nothing until it is on', () => {
    const screen = new Oled1327();
    expect([0x3c, 0x3d, 0x3e].map((a) => screen.answers(a))).toEqual([true, true, false]);
    data(screen, [0xff]);
    expect([...screen.gray()].every((level) => level === 0)).toBe(true);
  });

  it('keeps two pixels in each byte, high half first, and counts columns in pairs', () => {
    const screen = new Oled1327();
    init(screen);
    command(screen, 0x15, 0, 63, 0x75, 0, 127);
    data(screen, [0x1f, 0x80]);
    const shown = screen.gray();
    // With the re-map of the libraries the picture is upright: memory column 0 is the left one, row 0 the top one.
    expect([shown[0], shown[1], shown[2], shown[3]]).toEqual([1, 15, 8, 0]);
  });

  it('wraps inside the window it was given, row by row, or column by column with the vertical bit', () => {
    const screen = new Oled1327();
    init(screen);
    // A window of two bytes by two rows.
    command(screen, 0x15, 10, 11, 0x75, 20, 21);
    data(screen, [0x11, 0x22, 0x33, 0x44, 0x55]);
    const shown = screen.gray();
    expect(shown[20 * 128 + 22]).toBe(2);
    expect(shown[21 * 128 + 20]).toBe(3);
    expect(shown[21 * 128 + 22]).toBe(4);
    // The fifth byte is back at the start of the window.
    expect(shown[20 * 128 + 20]).toBe(5);
  });

  it('turns the picture with the re-map, goes down the rows with bit 2 and swaps the pixels of a byte with bit 1', () => {
    const screen = new Oled1327();
    init(screen);
    command(screen, 0x15, 0, 1, 0x75, 0, 1, 0xa0, 0x51 | 0x04);
    data(screen, [0x12, 0x34, 0x56, 0x78]);
    // Down first: bytes 0x12 and 0x34 are the column 0, rows 0 and 1; 0x56 and 0x78 the next column.
    let shown = screen.gray();
    expect([shown[0], shown[1], shown[128], shown[129], shown[2], shown[3]]).toEqual([1, 2, 3, 4, 5, 6]);
    command(screen, 0xa0, 0x51 | 0x02, 0x15, 0, 0, 0x75, 0, 0);
    data(screen, [0x12]);
    shown = screen.gray();
    expect([shown[0], shown[1]]).toEqual([2, 1]);
    // Without bit 0 the columns are mirrored, and without bit 4 the rows.
    command(screen, 0xa0, 0x00);
    shown = screen.gray();
    expect(shown[127 * 128 + 127]).toBe(2);
  });

  it('shows the modes: inverse, all on, all off, the sleep command, the start line and the gray table', () => {
    const screen = new Oled1327();
    init(screen);
    command(screen, 0x15, 0, 0, 0x75, 0, 0);
    data(screen, [0x4c]);
    const level = () => [screen.gray()[0], screen.gray()[1]];
    expect(level()).toEqual([4, 12]);
    command(screen, 0xa7);
    expect(level()).toEqual([11, 3]);
    command(screen, 0xa5);
    expect(level()).toEqual([15, 15]);
    command(screen, 0xa6);
    expect(level()).toEqual([0, 0]);
    command(screen, 0xa4);
    command(screen, 0xae);
    expect(level()).toEqual([0, 0]);
    command(screen, 0xaf);
    // A table with brighter levels: level n shows as the table says (the default table is 2, 4, 6...).
    command(screen, 0xb8, ...[2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30].map((v, i) => (i === 3 ? 30 : v)));
    expect(level()).toEqual([15, 12]);
    command(screen, 0xb9);
    expect(level()).toEqual([4, 12]);
    // The start line moves the picture up, wrapping around.
    command(screen, 0xa1, 1);
    expect(screen.gray()[127 * 128 + 127]).toBe(0);
    expect(screen.gray()[(127 - 127) * 128 + 127]).toBe(0);
    command(screen, 0xa1, 0);
    command(screen, 0x81, 0x10);
    expect(screen.contrast).toBe(0x10);
  });

  it('ignores every command but the unlock while it is locked', () => {
    const screen = new Oled1327();
    init(screen);
    command(screen, 0xfd, 0x16, 0x81, 0x01);
    expect(screen.contrast).toBe(0x80);
    command(screen, 0xfd, 0x12, 0x81, 0x01);
    expect(screen.contrast).toBe(1);
  });

  it('locks on bit 2 of the argument (datasheet 9.1.23) and refuses picture data while locked', () => {
    const screen = new Oled1327();
    init(screen);
    command(screen, 0xfd, 0x06);
    data(screen, [0xff]);
    expect([...screen.gray()].every((level) => level === 0)).toBe(true);
    command(screen, 0x81, 0x01);
    expect(screen.contrast).toBe(0x80);
    command(screen, 0xfd, 0x02);
    command(screen, 0x81, 0x01);
    expect(screen.contrast).toBe(1);
  });

  it('is drawn by the sketch of the example: the bars, the ramp and the disc, with the contrast moving', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-oled-gray')!;
    const sim = new Simulator(example.circuit, () => undefined);
    // The picture takes a second to send over I²C at 100 kHz.
    sim.advance(1500);
    const { levels } = sim.gray('d')!;
    // Sixteen bars of 8 columns in the top rows: the bar of level n is n.
    for (let n = 0; n < 16; n++) expect(levels[10 * 128 + n * 8 + 3]).toBe(n);
    // The ramp in the middle follows (x + y) / 4.
    expect(levels[40 * 128 + 20]).toBe(((20 + 40) >> 2) & 15);
    // The disc is brightest in its middle and fades out; outside it is black.
    expect(levels[96 * 128 + 64]).toBe(15);
    expect(levels[96 * 128 + 64 + 25]).toBe(5);
    expect(levels[96 * 128 + 64 + 25]).toBeGreaterThan(0);
    expect(levels[96 * 128 + 5]).toBe(0);
    const contrast = sim.gray('d')!.contrast;
    sim.advance(300);
    expect(sim.gray('d')!.contrast).not.toBe(contrast);
  });
});

describe('rotary encoder', () => {
  const circuit: Circuit = { parts: [part('e', 'encoder'), part('a', 'probe'), part('b', 'probe'), part('s', 'probe')], wires: [wire('e', 'a', 0, 0), wire('e', 'b', 0, 1), wire('e', 's', 0, 2)] };
  /** The levels of A and B each 0.25 ms while the shaft turns, as a text such as `11 01 00 10 11`. */
  const sequence = (sim: Simulator, direction: number) => {
    const seen = [`${sim.pin('a', 'i', 0)}${sim.pin('b', 'i', 0)}`];
    sim.turn('e', direction);
    for (let i = 0; i < 24; i++) {
      sim.advance(0.25);
      const now = `${sim.pin('a', 'i', 0)}${sim.pin('b', 'i', 0)}`;
      if (now !== seen[seen.length - 1]) seen.push(now);
    }
    return seen.join(' ');
  };

  it('idles high, and a detent clockwise lowers A first: 11 01 00 10 11', () => {
    const sim = new Simulator(circuit, () => undefined);
    expect([sim.pin('a', 'i', 0), sim.pin('b', 'i', 0), sim.pin('s', 'i', 0)]).toEqual([1, 1, 1]);
    expect(sequence(sim, 1)).toBe('11 01 00 10 11');
    expect(sim.knob('e')!.position).toBe(1);
  });

  it('lowers B first counter clockwise, and keeps count', () => {
    const sim = new Simulator(circuit, () => undefined);
    expect(sequence(sim, -1)).toBe('11 10 00 01 11');
    expect(sim.knob('e')!.position).toBe(-1);
  });

  it('queues turns one after the other instead of mixing them', () => {
    const sim = new Simulator(circuit, () => undefined);
    sim.turn('e', 1);
    sim.turn('e', 1);
    const seen = ['11'];
    for (let i = 0; i < 80; i++) {
      sim.advance(0.25);
      const now = `${sim.pin('a', 'i', 0)}${sim.pin('b', 'i', 0)}`;
      if (now !== seen[seen.length - 1]) seen.push(now);
    }
    expect(seen.join(' ')).toBe('11 01 00 10 11 01 00 10 11');
    expect(sim.knob('e')!.position).toBe(2);
  });

  it('pulls SW low while the shaft is pushed', () => {
    const sim = new Simulator(circuit, () => undefined);
    sim.press('e', 1);
    expect(sim.pin('s', 'i', 0)).toBe(0);
    expect(sim.knob('e')!.pushed).toBe(true);
    sim.press('e', 0);
    expect(sim.pin('s', 'i', 0)).toBe(1);
  });

  it('is read by the sketch of the example: positions count both ways and the push lights D13', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-encoder')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(50);
    const turn = (direction: number) => {
      sim.turn('e', direction);
      sim.advance(20);
    };
    turn(1);
    turn(1);
    turn(1);
    turn(-1);
    expect(sim.serial('u')).toContain('Position: 3\r\n');
    expect(sim.serial('u')).toContain('Position: 2\r\n');
    turn(-1);
    turn(-1);
    turn(-1);
    expect(sim.serial('u').trim().split('\n').at(-1)).toContain('Position: -1');
    expect(sim.pin('D13', 'i', 0)).toBe(0);
    sim.press('e', 1);
    sim.advance(20);
    expect(sim.pin('D13', 'i', 0)).toBe(1);
    expect(sim.serial('u')).toContain('Pushed');
    sim.press('e', 0);
    sim.advance(20);
    expect(sim.pin('D13', 'i', 0)).toBe(0);
  });
});

describe('pins that a program leaves alone', () => {
  it('are floating on the Uno until the sketch makes them outputs', () => {
    const chip = UNO.create(UNO.programs.blink, 0);
    expect(chip.floating!(13)).toBe(true);
    chip.run(5);
    // The blink program makes D13 an output; D2 stays an input.
    expect(chip.floating!(13)).toBe(false);
    expect(chip.floating!(2)).toBe(true);
    // Whatever the board reads on an input is not something it drives.
    chip.drive(2, 0);
    expect(chip.floating!(2)).toBe(true);
  });

  it('are floating on the ATtiny85 until the program makes them outputs', () => {
    const chip = ATTINY85.create(ATTINY85.programs.tinyAlternate, 0);
    chip.run(5);
    expect(chip.floating!(0)).toBe(false);
    expect(chip.floating!(1)).toBe(false);
    expect(chip.floating!(3)).toBe(true);
  });

  it('are floating on the Pico until the program makes them outputs', async () => {
    const { createPico } = await loadPico();
    const chip = createPico(PICO_TEST_BLINK, 0);
    expect(chip.floating!(25)).toBe(true);
    chip.run(2);
    expect(chip.floating!(25)).toBe(false);
    expect(chip.floating!(2)).toBe(true);
    expect(PICO.outputs).toContain(25);
  });
});

describe('4x4 keypad', () => {
  it('pulls a row low only while a key of that row is held and its column is low', () => {
    const pad = new Keypad();
    pad.press(1 << 6);
    // Key 6 is row 2, column 3 (the 6 of the keys).
    pad.step([1, 1, 1, 1]);
    expect(pad.levels()).toEqual([1, 1, 1, 1]);
    pad.step([1, 1, 0, 1]);
    expect(pad.levels()).toEqual([1, 0, 1, 1]);
    pad.step([0, 1, 1, 0]);
    expect(pad.levels()).toEqual([1, 1, 1, 1]);
    pad.press(0);
    pad.step([0, 0, 0, 0]);
    expect(pad.levels()).toEqual([1, 1, 1, 1]);
  });

  const circuit: Circuit = {
    parts: [part('c1', 'switch'), part('c2', 'switch'), part('c3', 'switch'), part('c4', 'switch'), part('k', 'keypad'), part('r1', 'probe'), part('r2', 'probe'), part('r3', 'probe'), part('r4', 'probe')],
    wires: [wire('c1', 'k', 0), wire('c2', 'k', 1), wire('c3', 'k', 2), wire('c4', 'k', 3), wire('k', 'r1', 0, 0), wire('k', 'r2', 0, 1), wire('k', 'r3', 0, 2), wire('k', 'r4', 0, 3)],
  };
  const rows = (sim: Simulator) => [1, 2, 3, 4].map((n) => sim.pin('r' + n, 'i', 0)).join('');

  it('joins a row to a column that a source holds low', () => {
    const sim = new Simulator(circuit, () => undefined);
    // A switch that is off is a low level: every column is low, so a held key shows on its row.
    expect(rows(sim)).toBe('1111');
    sim.press('k', 1 << 9);
    expect(sim.held('k')).toBe(1 << 9);
    expect(rows(sim)).toBe('1101');
    sim.setSource('c2', true);
    expect(rows(sim)).toBe('1111');
    sim.setSource('c2', false);
    sim.press('k', 0);
    expect(rows(sim)).toBe('1111');
  });

  it('is scanned by the sketch of the example, which lets go of each column it has looked at', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-keypad')!;
    const sim = new Simulator(example.circuit, () => undefined);
    sim.advance(200);
    // With no key held nothing is reported, although every column is low at some moment of the scan.
    expect(sim.serial('u')).toBe('Press a key\r\n');
    expect(sim.pin('D13', 'i', 0)).toBe(0);
    // The 7 is the first key of the third row, on column 1; the D is the last key.
    sim.press('k', 1 << 8);
    sim.advance(200);
    expect(sim.serial('u')).toContain('Key: 7\r\n');
    expect(sim.pin('D13', 'i', 0)).toBe(1);
    sim.press('k', 0);
    sim.advance(200);
    expect(sim.pin('D13', 'i', 0)).toBe(0);
    sim.press('k', 1 << 15);
    sim.advance(200);
    expect(sim.serial('u')).toContain('Key: D\r\n');
    sim.press('k', 1 << 0);
    sim.advance(200);
    expect(sim.serial('u').trim().split('\n').at(-1)).toContain('Key: 1');
    // The sketch scanned thirty times or more without once mistaking a floating column for a low one.
    expect(sim.serial('u').match(/Key:/g)).toHaveLength(3);
  });
});

describe('DHT11 temperature and humidity sensor', () => {
  const line = (sim: Simulator) => sim.pin('p', 'i', 0);
  const circuit: Circuit = { parts: [part('h', 'switch'), part('s', 'dht11'), part('p', 'probe')], wires: [wire('h', 's', 0), wire('h', 'p', 0)] };

  it('answers a start signal with the 40 bits of its data, on the same wire', () => {
    const sim = new Simulator(circuit, () => undefined);
    // The switch off is the host holding the line low. Nothing is wired to a board, so the answer is only seen by the sensor's own bookkeeping.
    const dht = (sim as unknown as { devices: Map<string, { device: Dht11 }> }).devices.get('s')!.device;
    sim.advance(20);
    sim.setSource('h', true);
    const edges: number[] = [];
    let was = false;
    for (let i = 0; i < 2000; i++) {
      sim.advance(0.005);
      const low = dht.pulling(sim.time);
      if (low !== was) edges.push(sim.time);
      was = low;
    }
    // Pull and release for the answer, a pull for the first bit, 80 for the 40 bits, and the last release.
    expect(edges.length).toBe(1 + 1 + 1 + 80 + 1);
    const bits: number[] = [];
    // The edges after the answer come as pull, release, pull, release...: the high of each bit is from a release to a pull.
    for (let i = 3; i + 1 < edges.length; i += 2) bits.push(edges[i + 1] - edges[i] > 0.05 ? 1 : 0);
    const bytes = Array.from({ length: 5 }, (_, b) => bits.slice(b * 8, b * 8 + 8).reduce((a, bit) => a * 2 + bit, 0));
    expect(bytes).toEqual(dht.bytes);
    expect(bytes[4]).toBe((bytes[0] + bytes[1] + bytes[2] + bytes[3]) & 0xff);
    expect(line(sim)).toBe(1);
  });

  it('ignores a start signal that is too short', () => {
    const sim = new Simulator(circuit, () => undefined);
    const dht = (sim as unknown as { devices: Map<string, { device: Dht11 }> }).devices.get('s')!.device;
    sim.advance(5);
    sim.setSource('h', true);
    sim.advance(1);
    expect(dht.nextChange(sim.time)).toBe(Infinity);
    expect(dht.version).toBe(0);
  });

  it('reports a temperature and humidity that follow the knobs, 24 degrees and 50 percent with none', () => {
    const wired: Circuit = { parts: [part('s', 'dht11'), { ...part('t', 'pot'), value: 0 }, { ...part('u', 'pot'), value: 1023 }], wires: [wire('t', 's', 1), wire('u', 's', 2)] };
    const sim = new Simulator(wired, () => undefined);
    expect(sim.climate('s')).toEqual({ celsius: 0, percent: 90 });
    sim.setLevel('t', 1023);
    sim.setLevel('u', 0);
    sim.advance(1);
    expect(sim.climate('s')).toEqual({ celsius: 50, percent: 20 });
    const alone = new Simulator({ parts: [part('s', 'dht11')], wires: [] }, () => undefined);
    expect(alone.climate('s')).toEqual({ celsius: 24, percent: 50 });
  });

  it('is read by the DHT library in the sketch of the example, over a single wire, following the knobs', { timeout: 120_000 }, () => {
    const example = EXAMPLES.find((e) => e.id === 'ex-dht11')!;
    const sim = new Simulator(example.circuit, () => undefined);
    // The knobs start in the middle: 25 degrees and 55 percent.
    sim.advance(2600);
    expect(sim.serial('u')).toContain('Humidity: 55 %  Temperature: 25 C\r\n');
    expect(sim.pin('D13', 'i', 0)).toBe(0);
    sim.setLevel('T', 1023);
    sim.setLevel('H', 0);
    sim.advance(2200);
    expect(sim.serial('u')).toContain('Humidity: 20 %  Temperature: 50 C\r\n');
    expect(sim.pin('D13', 'i', 0)).toBe(1);
    expect(sim.serial('u')).not.toContain('Read failed');
  });
});

describe('74HC595 with SRCLK and RCLK tied together', () => {
  it('shows the storage register one pulse behind the shift register', () => {
    const circuit: Circuit = {
      parts: [part('ser', 'switch'), part('clk', 'switch'), part('s', 'shift595')],
      wires: [wire('ser', 's', 0), wire('clk', 's', 1), wire('clk', 's', 2)],
    };
    const sim = new Simulator(circuit, () => undefined);
    const q = (i: number) => sim.pin('s', 'o', i);
    sim.setSource('ser', true);
    sim.setSource('clk', true);
    sim.setSource('clk', false);
    expect(q(0)).toBe(0);
    sim.setSource('clk', true);
    sim.setSource('clk', false);
    expect(q(0)).toBe(1);
    expect(q(1)).toBe(0);
  });
});

describe('SSD1306 address', () => {
  it('answers at 0x3C by default and at 0x3D when the part says so (SA0)', () => {
    const bus = new I2cBus();
    bus.set([new Oled()]);
    expect([0x3c, 0x3d].map((a) => bus.connect(a, true))).toEqual([true, false]);
    bus.stop();
    const high = new Oled(64, 'ssd1306', 0x3d);
    bus.set([high]);
    expect([0x3c, 0x3d].map((a) => bus.connect(a, true))).toEqual([false, true]);
    bus.stop();
    bus.connect(0x3d, true);
    bus.write(0x00);
    bus.write(0xaf);
    bus.stop();
    bus.connect(0x3d, true);
    bus.write(0x40);
    bus.write(0xff);
    bus.stop();
    expect(high.bitmap().some((b) => b !== 0)).toBe(true);
  });
  it('keeps the address of a saved part', () => {
    expect(cleanPart({ id: 'o', type: 'oled', x: 0, y: 0, address: 0x3d })?.address).toBe(0x3d);
  });
});

describe('25LC256 block protection', () => {
  const run = (e: Eeprom25, ...bytes: number[]) => {
    e.step([1]);
    e.step([0]);
    const out = bytes.map((b) => e.transfer(b));
    e.step([1]);
    return out;
  };
  const write = (e: Eeprom25, at: number, value: number) => {
    run(e, 0x06);
    run(e, 0x02, at >> 8, at & 255, value);
  };
  it.each([
    [0, [true, true, true, true]],
    [1, [true, true, false, false]],
    [2, [true, false, false, false]],
    [3, [false, false, false, false]],
  ])('BP=%i ignores the writes inside the protected area', (bp, writable) => {
    const e = new Eeprom25();
    run(e, 0x06);
    run(e, 0x01, bp << 2);
    expect(run(e, 0x05, 0)[1] & 0x0c).toBe(bp << 2);
    [0x0000, 0x4000, 0x6000, 0x7fff].forEach((at) => write(e, at, 0x55));
    expect([0x0000, 0x4000, 0x6000, 0x7fff].map((at) => e.memory[at] === 0x55)).toEqual(writable);
  });
});

describe('HC-SR04 default distance', () => {
  it('puts the object at 100 cm with nothing wired to DIST', () => {
    expect(new Ranger().centimetres).toBe(100);
  });
});

describe('SSD1306 fade and zoom commands', () => {
  it('take one argument, which is not read as a command', () => {
    const screen = new Oled();
    const send = (...bytes: number[]) => {
      screen.start();
      screen.write(0x00);
      bytes.forEach((b) => screen.write(b));
      screen.stop();
    };
    // 0x20 as an argument would be taken as "addressing mode" and swallow the next byte.
    send(0x23, 0x20, 0x81, 0x40);
    expect(screen.contrast).toBe(0x40);
    send(0xd6, 0x81, 0x81, 0x30);
    expect(screen.contrast).toBe(0x30);
  });
});
