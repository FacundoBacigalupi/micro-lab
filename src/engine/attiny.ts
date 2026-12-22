import { AVRADC, AVRIOPort, AVRTimer, ADCMuxInputType, ADCReference, avrInstruction, CPU, PinState, timer0Config, type ADCConfig, type AVRPortConfig, type AVRTimerConfig } from 'avr8js';
import type { Mcu, McuModel } from './mcu';

type AVRInterruptConfig = Parameters<CPU['queueInterrupt']>[0];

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

/**
 * Timer 1 of the ATtiny85, as far as PWM on PB4 (OC1B) and PB1 (OC1A) goes. Registers, in the data space: TCCR1 0x50
 * (CS13:0 are the prescaler, COM1A1:0 bits 5:4, PWM1A bit 6), GTCCR 0x4C (PWM1B is bit 6, COM1B1:0 bits 5:4), TCNT1 0x4F,
 * OCR1A 0x4E, OCR1B 0x4B and OCR1C 0x4D (the top of the count).
 */
const T1 = { TCCR1: 0x50, GTCCR: 0x4c, TCNT1: 0x4f, OCR1A: 0x4e, OCR1B: 0x4b, OCR1C: 0x4d };

/** Timer 1 interrupts: flags in TIFR (0x58), enables in TIMSK (0x59), vectors one word apart (compare A the 4th, overflow the 5th, compare B the 10th). */
const T1_INTERRUPTS: Record<'A' | 'B' | 'OVF', AVRInterruptConfig> = {
  A: { address: 3, flagRegister: 0x58, flagMask: 1 << 6, enableRegister: 0x59, enableMask: 1 << 6 },
  B: { address: 9, flagRegister: 0x58, flagMask: 1 << 5, enableRegister: 0x59, enableMask: 1 << 5 },
  OVF: { address: 4, flagRegister: 0x58, flagMask: 1 << 2, enableRegister: 0x59, enableMask: 1 << 2 },
};

/** The two PWM outputs of timer 1: where their mode bits are, their compare register and their pin. */
const CHANNELS = [
  { control: T1.TCCR1, ocr: T1.OCR1A, pin: 1 },
  { control: T1.GTCCR, ocr: T1.OCR1B, pin: 4 },
];

/** An emulated ATtiny85: pins PB0 to PB4, timers 0 and 1 (PWM only), an analog converter and no serial port. */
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
    this.startTimer1();
    this.port.addListener(() => {
      // The pin may have just become an output: the PWM of timer 1 starts driving it then.
      if (!this.pwmEvent && CHANNELS.some((channel) => this.cpu.data[channel.control] & 0x40)) this.plan();
      this.onChange(this.time);
    });
  }

  /** The level timer 1 puts on each of its pins while its PWM is on, and the cycle at which its count was last at zero. */
  private pwm = [0, 0];
  private origin = 0;
  private pwmEvent: ReturnType<CPU['addClockEvent']> | null = null;

  private startTimer1(): void {
    const { cpu } = this;
    // After a reset the top of the count is 255.
    cpu.data[T1.OCR1C] = 0xff;
    const prescale = () => (cpu.data[T1.TCCR1] & 15 ? 1 << ((cpu.data[T1.TCCR1] & 15) - 1) : 0);
    // A register write keeps the count where it was, even if the prescaler or the top changes with it.
    const watch = (address: number, after?: (value: number) => void) => {
      cpu.writeHooks[address] = (value) => {
        const before = this.count();
        cpu.data[address] = value;
        after?.(value);
        if (prescale()) this.origin = cpu.cycles - before * prescale();
        this.plan();
        return true;
      };
    };
    for (const address of [T1.TCCR1, T1.GTCCR, T1.OCR1A, T1.OCR1B, T1.OCR1C]) watch(address);
    cpu.writeHooks[T1.TCNT1] = (value) => {
      cpu.data[T1.TCNT1] = value;
      this.origin = cpu.cycles - value * (prescale() || 1);
      this.plan();
      return true;
    };
    cpu.readHooks[T1.TCNT1] = () => this.count();
    // TIFR and TIMSK are shared with timer 0, whose hooks stay: after them, the bits of timer 1 are taken care of here.
    const flags = Object.values(T1_INTERRUPTS);
    const ownFlags = flags.reduce((mask, interrupt) => mask | interrupt.flagMask, 0);
    const timer0Flags = cpu.writeHooks[0x58];
    cpu.writeHooks[0x58] = (value, oldValue, address, mask) => {
      const before = cpu.data[0x58];
      timer0Flags?.(value, oldValue, address, mask);
      // Writing a one clears a flag; the other flags of timer 1 stay as they were.
      cpu.data[0x58] = (cpu.data[0x58] & ~ownFlags) | (before & ownFlags & ~value);
      for (const interrupt of flags) {
        if (!(value & interrupt.flagMask)) continue;
        cpu.clearInterrupt(interrupt);
        this.since.set(interrupt, cpu.cycles);
      }
      return true;
    };
    // A program that polls TIFR sees the flags of the events that happened since it cleared them (or since they were raised).
    cpu.readHooks[0x58] = (address) => {
      this.catchUp();
      return cpu.data[address];
    };
    const timer0Enables = cpu.writeHooks[0x59];
    cpu.writeHooks[0x59] = (value, oldValue, address, mask) => {
      const done = timer0Enables?.(value, oldValue, address, mask);
      for (const interrupt of flags) cpu.updateInterruptEnable(interrupt, value);
      cpu.data[0x59] = value;
      this.plan();
      return done ?? true;
    };
  }

  /** The cycle from which the events of a flag of timer 1 still count: when it was last cleared or raised. */
  private since = new Map<AVRInterruptConfig, number>();

  /** Raises the flags whose event (the count reaching a compare value or going back to zero) came since they were last looked at. */
  private catchUp(): void {
    const { cpu } = this;
    const { data } = cpu;
    const code = data[T1.TCCR1] & 15;
    if (!code) return;
    const prescale = 1 << (code - 1);
    const period = (data[T1.OCR1C] + 1) * prescale;
    const events: [AVRInterruptConfig, number | null][] = [
      [T1_INTERRUPTS.OVF, 0],
      [T1_INTERRUPTS.A, data[T1.OCR1A] <= data[T1.OCR1C] ? data[T1.OCR1A] * prescale : null],
      [T1_INTERRUPTS.B, data[T1.OCR1B] <= data[T1.OCR1C] ? data[T1.OCR1B] * prescale : null],
    ];
    for (const [interrupt, offset] of events) {
      if (offset === null || data[interrupt.flagRegister] & interrupt.flagMask) continue;
      const since = this.since.get(interrupt) ?? this.origin;
      const turns = (cycle: number) => Math.floor((cycle - this.origin - offset) / period);
      if (turns(cpu.cycles) > turns(since)) this.raise(interrupt);
    }
  }

  /** Raises a flag of timer 1 and, if its interrupt is enabled, asks the processor for it. */
  private raise(interrupt: AVRInterruptConfig): void {
    const { cpu } = this;
    this.since.set(interrupt, cpu.cycles);
    cpu.data[interrupt.flagRegister] |= interrupt.flagMask;
    if (cpu.data[interrupt.enableRegister] & interrupt.enableMask) cpu.queueInterrupt(interrupt);
  }

  /** The value of TCNT1 now: the cycles since the count was at zero, in steps of the prescaler, up to the top. */
  private count(): number {
    const { data } = this.cpu;
    const code = data[T1.TCCR1] & 15;
    if (!code) return data[T1.TCNT1];
    const top = data[T1.OCR1C];
    return Math.floor((this.cpu.cycles - this.origin) / (1 << (code - 1))) % (top + 1);
  }

  /** Whether a channel of timer 1 drives its pin: PWM on, a compare mode chosen and the pin an output. */
  private pwmOn(channel: number): boolean {
    const { data } = this.cpu;
    const { control, pin } = CHANNELS[channel];
    return (data[control] & 0x40) !== 0 && (data[control] & 0x30) !== 0 && (data[portB.DDR] & (1 << pin)) !== 0 && (data[T1.TCCR1] & 15) !== 0;
  }

  /** Works out the level of each channel now and schedules the next time one changes or a flag is raised. */
  private plan(): void {
    const { cpu } = this;
    if (this.pwmEvent) cpu.clearClockEvent(this.pwmEvent);
    this.pwmEvent = null;
    const { data } = cpu;
    const code = data[T1.TCCR1] & 15;
    if (!code) return;
    const prescale = 1 << (code - 1);
    const top = data[T1.OCR1C];
    const period = (top + 1) * prescale;
    const phase = (((cpu.cycles - this.origin) % period) + period) % period;
    const counter = Math.floor(phase / prescale);
    let wait = Infinity;
    // Only the flags whose interrupt is enabled are followed: a sketch that polls TIFR is not supported.
    const watched = (interrupt: AVRInterruptConfig) => (data[interrupt.enableRegister] & interrupt.enableMask) !== 0;
    const due: { interrupt: AVRInterruptConfig; cycle: number }[] = [];
    const ahead = (interrupt: AVRInterruptConfig, at: number) => {
      const delta = at > phase ? at - phase : at + period - phase;
      due.push({ interrupt, cycle: cpu.cycles + delta });
      wait = Math.min(wait, delta);
    };
    if (watched(T1_INTERRUPTS.OVF)) ahead(T1_INTERRUPTS.OVF, period);
    if (watched(T1_INTERRUPTS.A) && data[T1.OCR1A] <= top) ahead(T1_INTERRUPTS.A, data[T1.OCR1A] * prescale);
    if (watched(T1_INTERRUPTS.B) && data[T1.OCR1B] <= top) ahead(T1_INTERRUPTS.B, data[T1.OCR1B] * prescale);
    CHANNELS.forEach(({ control, ocr }, channel) => {
      if (!this.pwmOn(channel)) return;
      const compare = data[ocr];
      // Non-inverting (COM1x1:0 = 10): set at zero, cleared when the count reaches OCR1x. Inverting (11) is the opposite.
      const inverted = (data[control] & 0x30) === 0x30;
      const high = counter < compare;
      const level = high !== inverted ? 1 : 0;
      if (level !== this.pwm[channel]) {
        this.pwm[channel] = level;
        this.onChange(this.time);
      }
      // A compare value of 0 or above the top never changes the output within the period.
      if (compare === 0 || compare > top) return;
      wait = Math.min(wait, (high ? compare * prescale : period) - phase);
    });
    if (wait === Infinity) return;
    this.pwmEvent = cpu.addClockEvent(() => {
      this.pwmEvent = null;
      // The flags whose time has come; an instruction may have run past it, so this is not an equality.
      for (const { interrupt, cycle } of due) if (cycle <= cpu.cycles) this.raise(interrupt);
      this.plan();
    }, Math.max(1, wait));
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
    // While the PWM of timer 1 is on, it drives PB1 or PB4 whatever the port says.
    const channel = CHANNELS.findIndex((c) => c.pin === pin);
    if (channel >= 0 && this.pwmOn(channel)) return this.pwm[channel];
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
