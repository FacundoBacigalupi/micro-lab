import { AVRADC, AVRIOPort, AVRTimer, ADCMuxInputType, ADCReference, avrInstruction, CPU, PinState, timer0Config, type ADCConfig, type AVRPortConfig, type AVRTimerConfig } from 'avr8js';
import type { Mcu, McuModel } from './mcu';

/** The internal oscillator, 8 MHz, which is how the usual ATtiny cores run it. */
const CYCLES_PER_MS = 8_000;

// The ATtiny85 has the same AVR core as the Uno's chip but other registers: these are the
// addresses of the data space, which are the I/O addresses of the datasheet plus 0x20.
const portB: AVRPortConfig = { PIN: 0x36, DDR: 0x37, PORT: 0x38, externalInterrupts: [] };

/** Timer 0, which millis() and delay() run on. Its flags share TIFR and TIMSK with timer 1. */
const timer0: AVRTimerConfig = {
  ...timer0Config,
  // Vectors are one word apart on this chip: overflow is the 6th, compare A the 11th and B the 12th.
  compAInterrupt: 0x0a,
  compBInterrupt: 0x0b,
  ovfInterrupt: 0x05,
  TIFR: 0x58,
  TIMSK: 0x59,
  TCCRA: 0x4a,
  TCCRB: 0x53,
  TCNT: 0x52,
  OCRA: 0x49,
  OCRB: 0x48,
  TOV: 1 << 1,
  OCFA: 1 << 4,
  OCFB: 1 << 3,
  TOIE: 1 << 1,
  OCIEA: 1 << 4,
  OCIEB: 1 << 3,
  compPortA: portB.PORT,
  compPinA: 0,
  compPortB: portB.PORT,
  compPinB: 1,
  externalClockPort: portB.PORT,
  externalClockPin: 2,
};

/**
 * The converter, with the layout of the ATmega's that avr8js emulates: the registers are the ones of the
 * datasheet plus 0x20. Channels 1 to 3 are PB2, PB4 and PB3 (channel 0 is the reset pin, not wired here).
 */
const adc: ADCConfig = {
  ADMUX: 0x27,
  ADCSRA: 0x26,
  ADCSRB: 0x23,
  ADCL: 0x24,
  ADCH: 0x25,
  DIDR0: 0x34,
  adcInterrupt: 0x08,
  numChannels: 4,
  muxInputMask: 0xf,
  muxChannels: Object.fromEntries([0, 1, 2, 3].map((channel) => [channel, { type: ADCMuxInputType.SingleEnded as const, channel }])),
  // REFS1:0 = 00 is Vcc; 01 is the AREF pin; 10 is the internal 1.1 V.
  adcReferences: [ADCReference.AVCC, ADCReference.AREF, ADCReference.Internal1V1, ADCReference.Internal1V1],
};

/** An emulated ATtiny85: pins PB0 to PB4, timer 0, an analog converter and no serial port. */
export class Attiny85 implements Mcu {
  private cpu: CPU;
  private port: AVRIOPort;
  private adc: AVRADC;
  onChange: (time: number) => void = () => {};
  /** The chip has no serial port. */
  readonly serial = '';

  constructor(
    program: number[],
    private readonly start: number,
  ) {
    const flash = new Uint16Array(0x1000);
    flash.set(program.slice(0, flash.length));
    // 512 bytes of RAM, which start at 0x60 in the data space.
    this.cpu = new CPU(flash, 512);
    this.port = new AVRIOPort(this.cpu, portB);
    new AVRTimer(this.cpu, timer0);
    this.adc = new AVRADC(this.cpu, adc);
    this.port.addListener(() => this.onChange(this.time));
  }

  get time(): number {
    return this.start + this.cpu.cycles / CYCLES_PER_MS;
  }

  run(until: number): void {
    const cycles = (until - this.start) * CYCLES_PER_MS;
    while (this.cpu.cycles < cycles) {
      avrInstruction(this.cpu);
      this.cpu.tick();
    }
  }

  send(): void {}

  setAnalog(pin: number, level: number): void {
    // The middle of the step, so that analogRead returns exactly `level`.
    this.adc.channelValues[pin] = ((level + 0.5) / 1024) * 5;
  }

  analogOutput(): number | null {
    return null;
  }

  drive(pin: number, external: number | null): number {
    const state = this.port.pinState(pin);
    // With nothing wired, the internal pull-up holds the pin high.
    const input = external ?? (state === PinState.InputPullUp ? 1 : 0);
    this.port.setPin(pin, input === 1);
    if (state === PinState.High) return 1;
    return state === PinState.Low ? 0 : input;
  }
}

// Waits half a second at 8 MHz: 800 000 (0x0C3500) turns of a 5-cycle loop.
const HALF_SECOND = [
  0xe020, // ldi r18, 0x00
  0xe335, // ldi r19, 0x35
  0xe04c, // ldi r20, 0x0C
  0x5021, // subi r18, 1
  0x4030, // sbci r19, 0
  0x4040, // sbci r20, 0
  0xf7e1, // brne back to subi
];

/** Small programs, hand-assembled like the Uno's, so that no compiler is needed. */
export const ATTINY_PROGRAMS: Record<string, number[]> = {
  /** Toggles PB0 every half second. */
  tinyBlink: [
    0x9ab8, // sbi DDRB, 0
    0x9ab0, // loop: sbi PINB, 0 (toggles the pin)
    ...HALF_SECOND,
    0xcff7, // rjmp loop
  ],
  /** Two lights, on PB0 and PB1, that take turns. */
  tinyAlternate: [
    0x9ab8, // sbi DDRB, 0
    0x9ab9, // sbi DDRB, 1
    0x9ac1, // sbi PORTB, 1 (the first toggle below turns PB0 on and PB1 off)
    0x9ab0, // loop: sbi PINB, 0
    0x9ab1, // sbi PINB, 1
    ...HALF_SECOND,
    0xcff6, // rjmp loop
  ],
};

export const ATTINY85: McuModel = {
  type: 'attiny85',
  title: 'ATtiny85',
  inputs: [0, 1, 2, 3, 4],
  outputs: [0, 1, 2, 3, 4],
  analog: [1, 2, 3],
  rows: 5,
  // As in the package: PB3 and PB4 on the left, PB0 to PB2 on the right.
  place: (pin, analog) => (analog ? { right: false, row: 1 + pin } : pin >= 3 ? { right: false, row: pin - 3 } : { right: true, row: pin }),
  // Analog channel 1 is PB2, 2 is PB4 and 3 is PB3.
  pinName: (pin, analog) => (analog ? `A${pin}` : `PB${pin}`),
  fqbn: 'attiny:avr:ATtinyX5:cpu=attiny85,clock=internal8',
  image: 'hex',
  programs: ATTINY_PROGRAMS,
  defaultProgram: 'tinyBlink',
  defaultSketch: `// PB0 to PB4 are pins 0 to 4 and are wired to the board on screen.
void setup() {
  pinMode(0, OUTPUT);
}

void loop() {
  digitalWrite(0, HIGH);
  delay(500);
  digitalWrite(0, LOW);
  delay(500);
}
`,
  create: (program, start) => new Attiny85(program, start),
};
