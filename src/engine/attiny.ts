import { AVRADC, AVREEPROM, AVRIOPort, EEPROMMemoryBackend, eepromConfig, AVRTimer, ADCMuxInputType, ADCReference, CPU, PinState, timer0Config, type ADCConfig, type AVRPortConfig, type AVRTimerConfig } from 'avr8js';
import { AvrFast } from './avr-fast';
import { I2cBus, type I2cDevice } from './i2c';
import { SpiBus, type SpiDevice } from './spi';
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
  // Indexed by REFS1:0 and, from 4, REFS2 (datasheet table 17-3): x00 is Vcc, x01 the AREF pin, 010 the internal 1.1 V, 11x the internal 2.56 V.
  adcReferences: [ADCReference.AVCC, ADCReference.AREF, ADCReference.Internal1V1, ADCReference.Reserved, ADCReference.AVCC, ADCReference.AREF, ADCReference.Internal2V56, ADCReference.Internal2V56],
};

/** The EEPROM (datasheet DS40002196, section 5.3): EECR, EEDR, EEARL and EEARH are I/O 0x1C to 0x1F; the ready interrupt is vector 6. */
const eeprom = { ...eepromConfig, eepromReadyInterrupt: 0x06, EECR: 0x3c, EEDR: 0x3d, EEARL: 0x3e, EEARH: 0x3f, eraseCycles: 14400, writeCycles: 14400 };

/**
 * Timer 1 of the ATtiny85, as far as PWM on PB4 (OC1B) and PB1 (OC1A) goes. Registers, in the data space: TCCR1 0x50
 * (CS13:0 are the prescaler, COM1A1:0 bits 5:4, PWM1A bit 6), GTCCR 0x4C (PWM1B is bit 6, COM1B1:0 bits 5:4), TCNT1 0x4F,
 * OCR1A 0x4E, OCR1B 0x4B and OCR1C 0x4D (the top of the count).
 */
const T1 = { TCCR1: 0x50, GTCCR: 0x4c, TCNT1: 0x4f, OCR1A: 0x4e, OCR1B: 0x4b, OCR1C: 0x4d, PLLCSR: 0x47, DTPS1: 0x43, DT1B: 0x44, DT1A: 0x45 };
/** PLLCSR (I/O 0x27, section 12.3.9): LSM bit 7 (PCK at 32 MHz), PCKE bit 2 (timer 1 on PCK), PLLE bit 1 (PLL on), PLOCK bit 0 (locked, read only). */
const PLL = { LSM: 0x80, PCKE: 4, PLLE: 2, PLOCK: 1 };
/** The PLL is steady within 100 µs of being enabled (section 12.3.9); PLOCK is raised after this many CPU cycles at 8 MHz. */
const PLL_LOCK_CYCLES = 800;

/** Timer 1 interrupts: flags in TIFR (0x58), enables in TIMSK (0x59), vectors one word apart (compare A the 4th, overflow the 5th, compare B the 10th). */
const T1_INTERRUPTS: Record<'A' | 'B' | 'OVF', AVRInterruptConfig> = {
  A: { address: 3, flagRegister: 0x58, flagMask: 1 << 6, enableRegister: 0x59, enableMask: 1 << 6 },
  B: { address: 9, flagRegister: 0x58, flagMask: 1 << 5, enableRegister: 0x59, enableMask: 1 << 5 },
  OVF: { address: 4, flagRegister: 0x58, flagMask: 1 << 2, enableRegister: 0x59, enableMask: 1 << 2 },
};

/**
 * The two output compare units of timer 1: where their mode bits are, their compare register, their pin (OC1A is PB1, OC1B is PB4)
 * and the pin of the complementary output (/OC1A is PB0, /OC1B is PB3), which exists in PWM mode with COM1x1:0 = 01 only (datasheet
 * DS40002196, section 12.2.2 and Table 12-1). Dead time (chapter 14): `dt` is the register DT1A or DT1B.
 */
const CHANNELS = [
  { control: T1.TCCR1, ocr: T1.OCR1A, pin: 1, inverse: 0, dt: T1.DT1A },
  { control: T1.GTCCR, ocr: T1.OCR1B, pin: 4, inverse: 3, dt: T1.DT1B },
];

/**
 * The USI, as far as the I²C master of the usual libraries (TinyWireM, the application note AVR310) uses it: two-wire mode
 * with the clock strobed by software. Registers: USICR 0x2D (USIWM1:0 are bits 5:4, USICS1:0 bits 3:2, USICLK bit 1, USITC
 * bit 0), USISR 0x2E (flags USISIF, USIOIF and USIPF in bits 7:5, the 4-bit counter in bits 3:0) and USIDR 0x2F.
 * SDA is PB0 and SCL is PB2. In three-wire mode (USIWM = 1, SPI) DI is PB0, DO is PB1 and USCK is PB2.
 *
 * Checked against the datasheet DS40002196 (ATtiny25/45/85, document 2586Q-AVR-08/2013, chapter 15, pages 108 to 118) and the
 * application notes AVR307 (4300A-AVR-10/03, half-duplex UART) and AVR310 (2561B-AVR-09/04, TWI master), see Docs/usage.md. Where
 * the documents say nothing the code follows what avr8js and the usual libraries expect, and the comments say so.
 */
const USI = { USICR: 0x2d, USISR: 0x2e, USIDR: 0x2f, USIBR: 0x30 };
/**
 * USI interrupts: the start condition (USISIF, enabled by USISIE) and the counter overflow (USIOIF, enabled by USIOIE), vectors 14 and
 * 15 (the 14th and 15th after reset). Unlike the timers' flags, these two are only cleared by writing a one to them (`constant`: the
 * processor does not clear them on entering the handler), and until then they also hold SCL low in the two-wire mode.
 */
const USI_INTERRUPTS: AVRInterruptConfig[] = [
  { address: 13, flagRegister: USI.USISR, flagMask: 1 << 7, enableRegister: USI.USICR, enableMask: 1 << 7, constant: true },
  { address: 14, flagRegister: USI.USISR, flagMask: 1 << 6, enableRegister: USI.USICR, enableMask: 1 << 6, constant: true },
];
const [USI_START, USI_OVF] = USI_INTERRUPTS;
/**
 * External interrupt INT0 (PB2) and the pin-change interrupts PCINT0..5 (PB0..PB5), datasheet DS40002196 section 9. Data space addresses:
 * MCUCR 0x55 (ISC01:0 in bits 1:0: 00 low level, 01 any change, 10 falling edge, 11 rising edge), GIMSK 0x5B and GIFR 0x5A (INT0 is bit 6, PCIE
 * and PCIF are bit 5) and PCMSK 0x35. The vectors are the 2nd and 3rd after reset (the 0-based numbering of the rest of this file).
 * avr8js has configs for these, but they share no register layout with this chip (its flag and enable registers would collide), so the
 * port's own handling is replaced by `pinEdge`.
 */
const GI = { MCUCR: 0x55, GIMSK: 0x5b, GIFR: 0x5a, PCMSK: 0x35 };
const INT0_INTERRUPT: AVRInterruptConfig = { address: 1, flagRegister: GI.GIFR, flagMask: 1 << 6, enableRegister: GI.GIMSK, enableMask: 1 << 6 };
const INT0_LEVEL: AVRInterruptConfig = { ...INT0_INTERRUPT, constant: true };
const PCINT_INTERRUPT: AVRInterruptConfig = { address: 2, flagRegister: GI.GIFR, flagMask: 1 << 5, enableRegister: GI.GIMSK, enableMask: 1 << 5 };
/** The baud rates a software serial port is looked for at, and how many printable bytes in a row make one of them the right one. */
const BAUDS = [9600, 115200, 57600, 38400, 19200, 4800, 2400, 1200];
const SERIAL_LOCK = 5;
/** A line idle for this many bit times at the locked baud rate (four characters) makes the next frame a chance to look for another rate. */
const SERIAL_IDLE = 40;
const SDA = 1 << 0;
const SCL = 1 << 2;

/** An emulated ATtiny85: pins PB0 to PB4, timers 0 and 1 (PWM only), an analog converter and no serial port. */
export class Attiny85 implements Mcu {
  private cpu: CPU;
  private readonly fast: AvrFast;
  get core(): AvrFast {
    return this.fast;
  }
  private port: AVRIOPort;
  private adc: AVRADC;
  readonly eeprom: Uint8Array;
  onChange: (time: number) => void = () => {};
  /** The chip has no serial port: this is what a sketch sends with a serial port made in software (see `watchSerial`), the latest part of it. */
  get serial(): string {
    return this.output.length > 4000 ? this.output.slice(-4000) : this.output;
  }
  /** The text is cut back only now and then: cutting it at every character costs more than the rest of a chatty sketch. */
  private output = '';

  private print(text: string): void {
    this.output += text;
    if (this.output.length > 8000) this.output = this.output.slice(-4000);
  }

  constructor(
    program: number[],
    private readonly start: number,
  ) {
    const flash = new Uint16Array(0x1000);
    flash.set(program.slice(0, flash.length));
    // 512 bytes of RAM, which start at 0x60 in the data space.
    this.cpu = new CPU(flash, 512);
    this.fast = new AvrFast(this.cpu);
    this.port = new AVRIOPort(this.cpu, portB);
    new AVRTimer(this.cpu, timer0);
    // The compare match of timer 0 can clock the USI: the timer raises its flag through the processor, so look there.
    const raise = this.cpu.setInterruptFlag.bind(this.cpu);
    this.cpu.setInterruptFlag = (interrupt) => {
      raise(interrupt);
      if (interrupt.address === timer0.compAInterrupt && interrupt.flagRegister === timer0.TIFR) this.compareMatch();
    };
    this.adc = new AVRADC(this.cpu, adc);
    // avr8js takes REFS2 from bit 3 of ADMUX, as the ATmegas have it; on this chip it is bit 4 (bit 3 is MUX3).
    Object.defineProperty(this.adc, 'referenceVoltageType', {
      get: () => {
        const admux = this.cpu.data[adc.ADMUX];
        return adc.adcReferences[(admux >> 6) | ((admux >> 4) & 1) << 2] ?? ADCReference.Reserved;
      },
    });
    // 512 bytes of EEPROM, at a clock of 8 MHz: 1.8 ms for each of the erase and the write.
    const memory = new EEPROMMemoryBackend(512);
    this.eeprom = memory.memory;
    new AVREEPROM(this.cpu, memory, eeprom);
    this.startTimer1();
    this.startUsi();
    this.startPinInterrupts();
    this.port.addListener(() => {
      const told = this.refreshLines();
      this.watchSerial();
      // The pin may have just become an output: the PWM of timer 1 starts driving it then.
      if (!this.pwmEvent && CHANNELS.some((channel) => this.cpu.data[channel.control] & 0x30)) this.plan();
      if (!told) this.onChange(this.time);
    });
  }

  private startPinInterrupts(): void {
    const { cpu } = this;
    // The port reports every change of a PIN bit (an input moving, or an output toggled by the program) here.
    (this.port as unknown as { toggleInterrupt: (pin: number, rising: boolean) => void }).toggleInterrupt = (pin, rising) => {
      // A pin that timer 1 drives does not move when the port is written: its edges come from the timer (`moved`).
      if (this.outputLevel(pin) < 0) this.pinEdge(pin, rising);
    };
    cpu.writeHooks[GI.GIFR] = (value) => {
      // Writing a one clears a flag; INT0 in the low-level mode has no flag to clear (the request follows the pin).
      for (const interrupt of [INT0_INTERRUPT, PCINT_INTERRUPT]) cpu.clearInterruptByFlag(interrupt, value);
      // The clearing took the request of the low-level mode with it (they share the vector): the pin still asks while it is low.
      this.levelInterrupt();
      return true;
    };
    cpu.writeHooks[GI.GIMSK] = (value) => {
      cpu.data[GI.GIMSK] = value;
      cpu.updateInterruptEnable(INT0_INTERRUPT, value);
      cpu.updateInterruptEnable(PCINT_INTERRUPT, value);
      this.levelInterrupt();
      return true;
    };
    cpu.writeHooks[GI.MCUCR] = (value) => {
      cpu.data[GI.MCUCR] = value;
      this.levelInterrupt();
      return true;
    };
  }

  /** The INT0 request of the low-level mode: pending for as long as the pin is low (and enabled), and not a flag. */
  private levelInterrupt(): void {
    const { cpu } = this;
    const level = (cpu.data[GI.MCUCR] & 3) === 0;
    const low = level && (cpu.data[GI.GIMSK] & INT0_INTERRUPT.enableMask) !== 0 && !(cpu.data[portB.PIN] & 4);
    const pending = (cpu as unknown as { pendingInterrupts: (AVRInterruptConfig | null)[] }).pendingInterrupts[INT0_LEVEL.address];
    // INTF0 is always cleared when INT0 is a level interrupt (section 9.3.2): a flag raised by an edge mode goes away with the mode.
    if (level) cpu.data[GI.GIFR] &= ~INT0_INTERRUPT.flagMask;
    if (low) cpu.queueInterrupt(INT0_LEVEL);
    else if (pending?.constant || (level && pending)) cpu.clearInterrupt(INT0_LEVEL, false);
  }

  /** A pin of port B changed (`rising`: to high): INT0 on PB2 by the sense of MCUCR, and any pin enabled in PCMSK for the pin-change interrupt. */
  private pinEdge(pin: number, rising: boolean): void {
    const { cpu } = this;
    const { data } = cpu;
    if (pin === 2) {
      if ((data[GI.MCUCR] & 3) === 0) this.levelInterrupt();
      else if (data[GI.GIMSK] & INT0_INTERRUPT.enableMask) {
        const sense = data[GI.MCUCR] & 3;
        if (sense === 1 || (sense === 2 && !rising) || (sense === 3 && rising)) cpu.setInterruptFlag(INT0_INTERRUPT);
      }
    }
    if (pin < 6 && data[GI.PCMSK] & (1 << pin)) cpu.setInterruptFlag(PCINT_INTERRUPT);
  }

  // The I²C bus the USI talks on: what the program sends is decoded from the two lines, bit by bit, as a device would.
  private readonly bus = new I2cBus();
  /** The level of PB0 (SDA or DI) and PB2 (SCL or USCK) as the chip sees them, the output latch of the shift register, and whether a device holds SDA low. */
  private sda = 1;
  private scl = 1;
  private latch = 1;
  private slaveLow = false;
  /** What the circuit puts on PB0 to PB2 (null: nothing wired) as of the last time the simulator asked. */
  private readonly wired: (number | null)[] = [null, null, null];
  /** The level the clock pin had before the first edge of the byte being shifted, which is the SPI clock polarity. */
  private idle = 0;
  private firstEdge = true;
  /** USICLK as last written: with an external clock source it makes USITC, not the edges, count (the bit itself reads as zero). */
  private strobeCounts = false;
  private wakeQueued = false;
  /** Whether the USI has looked at the lines since the circuit last changed them. */
  private looked = true;
  /** Where the decoder is in a transaction. */
  private phase: 'idle' | 'recv' | 'ackwait' | 'ack' | 'send' | 'mack' = 'idle';
  private byte = 0;
  private bits = 0;
  private first = true;
  private reading = false;
  private acked = false;
  private masterAck = false;

  // The SPI bus of the three-wire mode: the chip is the master, DO (PB1) is MOSI and DI (PB0) is MISO.
  private readonly spiBus = new SpiBus();
  /** The byte the selected device answers to the one being shifted out, how many bits of it have been sampled, and the byte sent. */
  private answer: number | null = null;
  private sampled = 0;
  private sent = 0;
  /** Whether the device took the byte already (one that cannot tell its answer ahead of time gets it at the first bit). */
  private delivered = false;

  /** USIWM = 1: the three-wire mode, in which DO (PB1) carries the top bit of the shift register. */
  private spiOn(): boolean {
    return ((this.cpu.data[USI.USICR] >> 4) & 3) === 1;
  }

  /** USIWM = 2 or 3: the two-wire mode, in which SDA and SCL are open-drain and belong to the USI. */
  private usiOn(): boolean {
    return ((this.cpu.data[USI.USICR] >> 4) & 3) >= 2;
  }

  /** The level of PB0 to PB2 as an input sees it: what the chip drives if the pin is an output, else what is wired (the pull-up if nothing is). */
  private pinIn(pin: number): number {
    const { data } = this.cpu;
    const bit = 1 << pin;
    if (data[portB.DDR] & bit) return data[portB.PORT] & bit ? 1 : 0;
    return this.wired[pin] ?? (data[portB.PORT] & bit ? 1 : 0);
  }

  /** Whether the start detector (or, in mode 3, the counter overflow) is holding SCL low: it follows the flags one step later, as the hardware does. */
  private held = false;

  private holdWanted(): boolean {
    const { data } = this.cpu;
    const flags = data[USI.USISR];
    return this.usiOn() && ((flags & 0x80) !== 0 || (((data[USI.USICR] >> 4) & 3) === 3 && (flags & 0x40) !== 0));
  }

  /** What pulls the two lines down from this side: the chip (an output with a low bit, the latch of the shift register for SDA), a device on the bus, and the hold. */
  private pulls(): { sda: boolean; scl: boolean } {
    const { data } = this.cpu;
    const ddr = data[portB.DDR];
    const port = data[portB.PORT];
    return {
      sda: ((ddr & SDA) !== 0 && (!(port & SDA) || !this.latch)) || this.slaveLow,
      scl: (ddr & SCL) !== 0 && (!(port & SCL) || this.held),
    };
  }

  /** The levels of SDA and SCL: a line is low when this chip or a device pulls it down, or whatever else is wired to it. */
  private lines(): { sda: number; scl: number } {
    const own = this.pulls();
    return { sda: own.sda || this.wired[0] === 0 ? 0 : 1, scl: own.scl || this.wired[2] === 0 ? 0 : 1 };
  }

  /**
   * Remembers what the circuit puts on a pin and lets the USI follow it, without waking the circuit (the simulator is already
   * looking at it). The simulator hands over the pins one by one, SDA before SCL: the USI looks at both once SCL is in, so that a
   * data change that comes with a falling clock is not taken for a stop.
   */
  private listen(pin: number, external: number | null): void {
    if (pin === 1) return;
    if (this.wired[pin] !== external) {
      this.wired[pin] = external;
      this.looked = false;
    }
    if (pin === 2 && !this.looked) {
      this.looked = true;
      this.refreshLines(false);
    }
  }

  /** Tells the circuit that something the chip drives has changed, from a moment when the simulator is in the middle of a pass. */
  private wake(): void {
    if (this.wakeQueued) return;
    this.wakeQueued = true;
    this.cpu.addClockEvent(() => {
      this.wakeQueued = false;
      this.onChange(this.time);
    }, 1);
  }

  /**
   * Looks at the lines again after anything that can move them, and lets the bus decoder and the clock of the USI follow the changes.
   * Returns whether it told the circuit (each round that moved a line does, with the state of that moment, and the last round leaves the
   * chip as it is): the port listener then does not tell it a second time. When no line moved, what this side pulls may still have
   * (it let go of a line that another device holds low), so the listener tells the circuit itself.
   */
  private refreshLines(notify = true): boolean {
    let told = false;
    for (let round = 0; round < 4; round++) {
      const two = this.usiOn();
      const held = this.held;
      this.held = this.holdWanted();
      const level = two ? this.lines() : { sda: this.pinIn(0), scl: this.pinIn(2) };
      if (level.sda === this.sda && level.scl === this.scl && held === this.held) return told;
      const before = { sda: this.sda, scl: this.scl };
      this.sda = level.sda;
      this.scl = level.scl;
      if (two) this.follow(before.sda, before.scl);
      if (this.scl !== before.scl) this.clockEdge(this.scl === 1);
      if (notify) {
        this.onChange(this.time);
        told = true;
      } else this.wake();
    }
    return told;
  }

  /** The device side of the bus: a start, a stop, or a clock edge with SDA steady. */
  private follow(previousSda: number, previousScl: number): void {
    const { sda, scl } = this;
    if (scl && previousScl && sda !== previousSda) {
      if (!sda) {
        // Start (or repeated start): an address comes next.
        this.raiseUsi(USI_START);
        this.phase = 'recv';
        this.bits = 0;
        this.byte = 0;
        this.first = true;
      } else {
        this.cpu.data[USI.USISR] |= 0x20;
        if (this.phase !== 'idle') {
          this.bus.stop();
          this.phase = 'idle';
          this.slaveLow = false;
        }
      }
      return;
    }
    if (!previousScl && scl) {
      // Rising edge: the bit on SDA is read.
      if (this.phase === 'recv') {
        this.byte = ((this.byte << 1) | sda) & 0xff;
        if (++this.bits === 8) {
          if (this.first) {
            this.reading = (this.byte & 1) === 1;
            this.acked = this.bus.connect(this.byte >> 1, !this.reading);
            this.first = false;
          } else this.acked = this.bus.write(this.byte);
          this.phase = 'ackwait';
        }
      } else if (this.phase === 'mack') this.masterAck = sda === 0;
    } else if (previousScl && !scl) {
      // Falling edge: the device changes what it drives.
      if (this.phase === 'ackwait') {
        this.slaveLow = this.acked;
        this.phase = 'ack';
      } else if (this.phase === 'ack') {
        this.slaveLow = false;
        if (this.reading && this.acked) this.startSending();
        else {
          this.phase = 'recv';
          this.bits = 0;
          this.byte = 0;
        }
      } else if (this.phase === 'send') {
        if (++this.bits < 8) this.slaveLow = ((this.byte >> (7 - this.bits)) & 1) === 0;
        else {
          this.slaveLow = false;
          this.phase = 'mack';
        }
      } else if (this.phase === 'mack') {
        if (this.masterAck) this.startSending();
        else {
          this.phase = 'recv';
          this.bits = 0;
          this.byte = 0;
        }
      }
    }
  }

  /** Reads the next byte from the device and puts its first bit on SDA. */
  private startSending(): void {
    this.byte = this.bus.read();
    this.bits = 0;
    this.slaveLow = (this.byte & 0x80) === 0;
    this.phase = 'send';
  }

  private startUsi(): void {
    const { cpu } = this;
    // Writing one to a flag clears it; the counter takes the four low bits written.
    cpu.writeHooks[USI.USISR] = (value) => {
      // Clearing the counter starts a new byte.
      this.sampled = 0;
      this.answer = null;
      this.firstEdge = true;
      const old = cpu.data[USI.USISR];
      cpu.data[USI.USISR] = (old & 0xe0 & ~(value & 0xe0)) | (value & 0x0f);
      for (const interrupt of USI_INTERRUPTS) if (value & interrupt.flagMask) cpu.clearInterrupt(interrupt);
      // A flag that was holding SCL low may have been cleared.
      this.refreshLines();
      return true;
    };
    // USIDC (bit 4) is not stored: in the two-wire mode it says that the top bit of the shift register is not what is on SDA.
    cpu.readHooks[USI.USISR] = () => {
      const flags = cpu.data[USI.USISR] & ~0x10;
      return this.usiOn() && ((cpu.data[USI.USIDR] >> 7) & 1) !== this.lines().sda ? flags | 0x10 : flags;
    };
    // In the two-wire mode a program reads the lines, not what the chip drives: an output that something else holds down reads low.
    cpu.readHooks[portB.PIN] = () => {
      let pins = cpu.data[portB.PIN];
      // What timer 1 drives on its pins is what PINB shows there.
      for (let pin = 0; pin < 5; pin++) {
        const level = this.outputLevel(pin);
        if (level >= 0) pins = level ? pins | (1 << pin) : pins & ~(1 << pin);
      }
      return this.usiOn() ? (pins & ~(SDA | SCL)) | (this.sda ? SDA : 0) | (this.scl ? SCL : 0) : pins;
    };
    // USIBR is read only: it takes a copy of USIDR when the counter overflows.
    cpu.writeHooks[USI.USIBR] = () => true;
    cpu.writeHooks[USI.USIDR] = (value) => {
      cpu.data[USI.USIDR] = value;
      this.updateLatch();
      this.refreshLines();
      this.watchSerial();
      this.onChange(this.time);
      return true;
    };
    cpu.writeHooks[USI.USICR] = (value) => {
      // USITC and USICLK are strobes: they read as zero.
      cpu.data[USI.USICR] = value & ~3;
      this.strobeCounts = (value & 2) !== 0;
      for (const interrupt of USI_INTERRUPTS) cpu.updateInterruptEnable(interrupt, value);
      // Changing the mode is not an edge on the lines, and with an internal clock source the output latch is open from then on.
      this.updateLatch();
      const level = this.usiOn() ? this.lines() : { sda: this.pinIn(0), scl: this.pinIn(2) };
      this.sda = level.sda;
      this.scl = level.scl;
      const source = (value >> 2) & 3;
      // Writing USITC toggles SCL the way writing a one to its PIN bit does: with an external source that is a clock edge.
      if (value & 1) cpu.writeData(portB.PIN, SCL);
      if (value & 2) {
        // The software strobe of the source 00 shifts and counts at once; with an external source USITC counts.
        if (source === 0) this.shiftAndCount();
        else if (source & 2 && value & 1) this.countUsi();
      }
      this.refreshLines();
      if (!this.usiOn() && value & 3) this.onChange(this.time);
      return true;
    };
  }

  /** Raises a flag of the USI and, if its interrupt is enabled, asks the processor for it. */
  private raiseUsi(interrupt: AVRInterruptConfig): void {
    const { cpu } = this;
    cpu.data[interrupt.flagRegister] |= interrupt.flagMask;
    if (cpu.data[interrupt.enableRegister] & interrupt.enableMask) cpu.queueInterrupt(interrupt);
  }

  /**
   * The 4-bit counter takes a step; going from 15 to 0 raises USIOIF (datasheet section 15.5.3, page 116: "at the transition from 15 to 0")
   * and the next byte starts. Section 15.5.2 (page 116): "The content of the USI Data Register is loaded to the USI Buffer Register when
   * the transfer has been completed", which is what USIBR (0x30 in the data space) holds from then on.
   */
  private countUsi(): void {
    const { cpu } = this;
    const count = ((cpu.data[USI.USISR] & 0x0f) + 1) & 0x0f;
    cpu.data[USI.USISR] = (cpu.data[USI.USISR] & 0xf0) | count;
    if (count === 0) {
      this.firstEdge = true;
      cpu.data[USI.USIBR] = cpu.data[USI.USIDR];
      this.raiseUsi(USI_OVF);
    }
  }

  /**
   * The output latch between the top bit of USIDR and DO or SDA. Datasheet DS40002196 (ATtiny25/45/85, rev. 2586Q), section 15.5.1 (page 115):
   * "The latch is open (transparent) during the first half of a serial clock cycle when an external clock source is selected (USICS1 = 1)
   * and constantly open when an internal clock source is used (USICS1 = 0)." So with an external clock it is open while the clock is low
   * (high if the register samples on the falling edge, USICS0 = 1), and with the software strobe or timer 0 it always follows the register.
   */
  private updateLatch(): void {
    const source = (this.cpu.data[USI.USICR] >> 2) & 3;
    const open = source & 2 ? (source === 3 ? this.scl === 1 : this.scl === 0) : true;
    if (open) this.latch = (this.cpu.data[USI.USIDR] >> 7) & 1;
  }

  /** A step of the shift register and the counter at once: the software strobe, the compare match of timer 0 without a pin. */
  private shiftAndCount(): void {
    this.shiftIn();
    this.latch = (this.cpu.data[USI.USIDR] >> 7) & 1;
    this.countUsi();
    // DO may have changed without any pin being written: a software serial line sent with the shift register is read here.
    this.watchSerial();
  }

  /**
   * An edge on the clock pin. Datasheet section 15.5.3 (page 115), USISIF: "When three-wire mode or output disable mode has been
   * selected any edge on the SCK pin will set the flag", whatever the clock source. With an external source (USICS1 = 1, Table 15-2 on
   * page 118) the shift register samples on the edge the program chose and the counter counts both edges, unless USICLK = 1 makes
   * the USITC strobe the counter's clock. With the software strobe or timer 0 (USICS1 = 0) the pin is not a clock at all.
   */
  private clockEdge(rising: boolean): void {
    const source = (this.cpu.data[USI.USICR] >> 2) & 3;
    if (this.firstEdge) {
      this.idle = rising ? 0 : 1;
      this.firstEdge = false;
    }
    if (!this.usiOn()) this.raiseUsi(USI_START);
    if (source & 2) {
      if (rising === !(source & 1)) this.shiftIn();
      if (!this.strobeCounts) this.countUsi();
    }
    // The port pins are plain pins in mode 0: the register does not drive them.
    if (this.usiOn() || this.spiOn()) this.updateLatch();
  }

  /**
   * The compare match of timer 0 (USICS1:0 = 01, whatever USICLK is: Table 15-2, page 118): each one clocks the shift register and the
   * counter once, in every wire mode, which is how the half-duplex UART of application note AVR307 (section "USI Counter", USICS1:0 = 01)
   * takes one bit per timer event. Nothing in the datasheet or the notes says that USCK toggles by itself then (the pin only moves with
   * USITC or PORTB; a report in the Arduino forum, thread "ATtiny85 USI in Two-wire mode with Timer0", has SCL staying low), and the
   * output latch is transparent, so DO or SDA shows the new top bit at once.
   */
  private compareMatch(): void {
    if (((this.cpu.data[USI.USICR] >> 2) & 3) !== 1) return;
    this.shiftAndCount();
    this.wake();
  }

  /** The SPI mode the bits are going by, from the idle level of the clock and the edge that samples; undefined while the clock is not a pin's. */
  private spiMode(): number | undefined {
    const source = (this.cpu.data[USI.USICR] >> 2) & 3;
    if (!(source & 2)) return undefined;
    const idle = this.firstEdge ? this.scl : this.idle;
    const sampleRising = !(source & 1);
    // The leading edge is the first one away from the idle level.
    return (idle << 1) | (sampleRising === (idle === 0) ? 0 : 1);
  }

  /** Shifts one bit in at the bottom of the register: the level of DI (SDA in two-wire mode), or for an SPI device the next bit of its answer. */
  private shiftIn(): void {
    const { cpu } = this;
    let bit = this.sda;
    if (this.spiOn() && this.spiBus.selected()) bit = this.exchange();
    cpu.data[USI.USIDR] = ((cpu.data[USI.USIDR] << 1) | bit) & 0xff;
  }

  /**
   * The selected SPI device and the byte being shifted out: at the first bit its answer is known (a device that can say it ahead of time
   * says it without taking the byte, so a byte that never finishes changes nothing), and it takes the whole byte at the eighth. One that
   * does not understand the SPI mode the program is using hears nothing and answers with a line left high.
   */
  private exchange(): number {
    if (this.sampled === 0) {
      this.sent = this.cpu.data[USI.USIDR];
      this.delivered = false;
      if (!this.spiBus.accepts(this.spiMode())) this.answer = 0xff;
      else {
        const ahead = this.spiBus.reply();
        this.delivered = ahead === undefined;
        this.answer = ahead ?? this.spiBus.transfer(this.sent);
      }
    }
    const bit = ((this.answer ?? 0xff) >> (7 - this.sampled)) & 1;
    if (++this.sampled === 8) {
      if (!this.delivered && this.spiBus.accepts(this.spiMode())) this.spiBus.transfer(this.sent);
      this.sampled = 0;
      this.answer = null;
    }
    return bit;
  }

  // A serial port made in software (the chip has none): any pin that the program drives like a TX line (a high line, a low start bit,
  // eight data bits from the lowest, no parity, a high stop bit) shows its text in `serial`. The baud rate is not known: every one of
  // BAUDS reads the frames on its own, and the first that gets SERIAL_LOCK printable bytes in a row is the one taken from then on.
  private serialLevel = [0, 0, 0, 0, 0];
  /** When each pin last went high (-Infinity: never). */
  private serialRise = [-Infinity, -Infinity, -Infinity, -Infinity, -Infinity];
  /** For each baud rate and pin: when a frame started (or -1) and the changes of level since; and the text and run of good bytes of each rate. */
  private serialStart = BAUDS.map(() => [-1, -1, -1, -1, -1]);
  private serialEdges: [number, number][][][] = BAUDS.map(() => [[], [], [], [], []]);
  private serialPending = BAUDS.map(() => '');
  private serialRun = BAUDS.map(() => 0);
  private serialLocked = -1;
  /** After a pause the other baud rates read again next to the locked one, which keeps printing: until one of them gets SERIAL_LOCK good bytes in a row while the locked one does not, or the locked one does. */
  private serialTrial = false;
  /** When each pin last changed level. */
  private serialLast = [-Infinity, -Infinity, -Infinity, -Infinity, -Infinity];
  /** Whether a baud rate reads frames now: all do until one is locked, then only that one (and the others too during a trial). */
  private serialActive(rate: number): boolean {
    return this.serialLocked < 0 || this.serialLocked === rate || this.serialTrial;
  }
  /** The baud rate the frames were read at (the one that decoded text), or 0 while none has. */
  get baud(): number {
    return this.serialLocked >= 0 ? BAUDS[this.serialLocked] : 0;
  }

  /** Follows what the program drives on its output pins, to find the frames of a serial port among the changes. */
  private watchSerial(): void {
    const { cpu } = this;
    const { data } = cpu;
    for (let pin = 0; pin < 5; pin++) {
      // The USI owns some pins: its clock and bus lines are not text, and in the three-wire mode DO shows the shift register, not the port.
      if ((pin === 2 && (this.spiOn() || this.usiOn())) || (pin === 0 && this.usiOn())) continue;
      const bit = 1 << pin;
      const level = pin === 1 && this.spiOn() && data[portB.DDR] & bit ? this.latch : data[portB.DDR] & bit && data[portB.PORT] & bit ? 1 : 0;
      if (level === this.serialLevel[pin]) continue;
      this.serialLevel[pin] = level;
      const idle = cpu.cycles - this.serialLast[pin];
      this.serialLast[pin] = cpu.cycles;
      if (level) this.serialRise[pin] = cpu.cycles;
      else if (this.serialLocked >= 0 && !this.serialTrial && idle > SERIAL_IDLE * ((CYCLES_PER_MS * 1000) / BAUDS[this.serialLocked])) {
        // The line was quiet for a while: this frame may come at another rate. The locked rate goes on printing, nothing is held back.
        this.serialTrial = true;
        BAUDS.forEach((_, rate) => {
          if (rate === this.serialLocked) this.serialRun[rate] = 0;
          else {
            this.serialPending[rate] = '';
            this.serialRun[rate] = 0;
          }
        });
      }
      BAUDS.forEach((baud, rate) => {
        if (!this.serialActive(rate)) return;
        if (this.serialStart[rate][pin] >= 0) this.serialEdges[rate][pin].push([cpu.cycles, level]);
        else if (!level && this.serialRise[pin] > -Infinity) {
          // A fall of a line that was high: the start bit of a frame, which is read when its stop bit is over.
          const bit = (CYCLES_PER_MS * 1000) / baud;
          this.serialStart[rate][pin] = cpu.cycles;
          this.serialEdges[rate][pin] = [];
          cpu.addClockEvent(() => this.readFrame(rate, pin, bit), Math.round(9.8 * bit));
        }
      });
    }
  }

  private endTrial(): void {
    this.serialTrial = false;
    BAUDS.forEach((_, rate) => {
      this.serialPending[rate] = '';
      this.serialRun[rate] = 0;
    });
  }

  private readFrame(rate: number, pin: number, bit: number): void {
    const start = this.serialStart[rate][pin];
    const edges = this.serialEdges[rate][pin];
    this.serialStart[rate][pin] = -1;
    if (!this.serialActive(rate)) return;
    // The level in the middle of each bit time: the start bit, then the data and the stop bit.
    const at = (index: number) => {
      const time = start + (index + 0.5) * bit;
      return edges.filter(([cycle]) => cycle <= time).at(-1)?.[1] ?? 0;
    };
    let byte = 0;
    for (let i = 0; i < 8; i++) byte |= at(i + 1) << i;
    // Anything that is not text (a blink, a PWM) is not taken for a serial line.
    if (!(at(0) === 0 && at(9) === 1 && (byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte < 127)))) {
      this.serialPending[rate] = '';
      this.serialRun[rate] = 0;
      return;
    }
    const text = String.fromCharCode(byte);
    if (this.serialLocked === rate) {
      this.print(text);
      // The locked rate is good again: the trial is over.
      if (this.serialTrial && ++this.serialRun[rate] >= SERIAL_LOCK) this.endTrial();
    } else {
      this.serialPending[rate] += text;
      if (++this.serialRun[rate] >= SERIAL_LOCK) {
        this.serialLocked = rate;
        this.print(this.serialPending[rate]);
        this.endTrial();
      }
    }
  }

  // Text typed in the serial monitor goes in as frames on every pin that is an input with nothing wired to it (the sketch listens on
  // the one it chose), at the baud rate the chip is sending at, or 9600 before it has sent anything.
  private rxLevel = 1;
  private rxActive = false;
  private rxQueue: number[] = [];
  private rxBusy = false;

  /** Sends the next queued byte as a frame: a low start bit, the data from the lowest bit and a high stop bit, one bit per event. */
  private rxNext(): void {
    if (this.rxBusy) return;
    if (!this.rxQueue.length) {
      // Everything typed has gone out: an input with nothing wired floats again.
      if (this.rxActive) {
        this.rxActive = false;
        this.onChange(this.time);
      }
      return;
    }
    this.rxBusy = true;
    const byte = this.rxQueue.shift()!;
    const bit = Math.round((CYCLES_PER_MS * 1000) / BAUDS[Math.max(0, this.serialLocked)]);
    const levels = [0, ...Array.from({ length: 8 }, (_, i) => (byte >> i) & 1), 1];
    levels.forEach((level, i) => {
      this.cpu.addClockEvent(() => {
        this.setRx(level);
        if (i === levels.length - 1) {
          // One more bit of idle line, then the next byte.
          this.cpu.addClockEvent(() => {
            this.rxBusy = false;
            this.rxNext();
          }, bit);
        }
      }, Math.max(1, i * bit));
    });
  }

  private setRx(level: number): void {
    this.rxLevel = level;
    this.onChange(this.time);
  }

  /** The level timer 1 puts on each of its pins while its PWM is on, and the cycle at which its count was last at zero. */
  private pwm = [0, 0];
  /** For a compare unit in normal mode (no PWM): the number of compare matches counted so far, to tell the ones that came meanwhile (null: not counting). */
  private applied: (number | null)[] = [null, null];
  private origin = 0;
  /** For each channel: whether it is in a dead time (both outputs low), and the event that ends it. */
  private late = [false, false];
  private lateEvent: (ReturnType<CPU['addClockEvent']> | null)[] = [null, null];
  private pllEvent: ReturnType<CPU['addClockEvent']> | null = null;
  private pllLocked = false;
  /** For each channel in PWM mode with a compare value written but not latched yet: the value still in use, and the cycle of the write (null: none waiting). */
  private pendingOcr: (number | null)[] = [null, null];
  private pendingSince = [0, 0];

  /**
   * The time on the clock of timer 1: CPU cycles, or ticks of the fast peripheral clock (PCK) once PCKE is set. PCK is 64 MHz, or 32 MHz in
   * low speed mode (LSM), against the 8 MHz of the CPU, so a CPU cycle is 8 (or 4) ticks (section 12.1 and PLLCSR, section 12.3.9).
   * The count, the compare values and the flags are worked out on this clock; the events are scheduled on CPU cycles.
   */
  private ratio(): number {
    const pll = this.cpu.data[T1.PLLCSR];
    return pll & PLL.PCKE ? (pll & PLL.LSM ? 4 : 8) : 1;
  }

  private fine(): number {
    return this.cpu.cycles * this.ratio();
  }

  /** The compare value a channel uses now: the latched one, which is not the one a program reads while a write waits for the top of the count. */
  private compare(channel: number): number {
    return this.pendingOcr[channel] ?? this.cpu.data[CHANNELS[channel].ocr];
  }

  /** Latches the compare values written since the count last went back to zero (the count reaching OCR1C, in PWM mode). */
  private latchOcr(): void {
    const { cpu } = this;
    const code = cpu.data[T1.TCCR1] & 15;
    this.pendingOcr.forEach((value, channel) => {
      if (value === null) return;
      const period = (this.top() + 1) * (code ? 1 << (code - 1) : 1);
      if (!code || Math.floor((this.fine() - this.origin) / period) > Math.floor((this.pendingSince[channel] - this.origin) / period)) this.pendingOcr[channel] = null;
    });
  }
  private pwmEvent: ReturnType<CPU['addClockEvent']> | null = null;

  private startTimer1(): void {
    const { cpu } = this;
    // After a reset the top of the count is 255.
    cpu.data[T1.OCR1C] = 0xff;
    const prescale = () => (cpu.data[T1.TCCR1] & 15 ? 1 << ((cpu.data[T1.TCCR1] & 15) - 1) : 0);
    // A register write keeps the count where it was, even if the prescaler or the top changes with it.
    const watch = (address: number, after?: (value: number) => void, pre?: (value: number) => void) => {
      cpu.writeHooks[address] = (value) => {
        // The compare matches that came before this write are settled with the registers they came with.
        this.settle();
        const running = prescale() !== 0;
        const before = this.count();
        const driven = this.driven();
        pre?.(value);
        cpu.data[address] = value;
        after?.(value);
        // A compare value written while the timer ran in PWM mode waits for the top of the count; a stopped timer or no PWM takes it at once.
        this.pendingOcr.forEach((_, channel) => {
          if (!(cpu.data[CHANNELS[channel].control] & 0x40) || !prescale()) this.pendingOcr[channel] = null;
        });
        this.applied.fill(null);
        // A stopped timer keeps the count it had when it stopped, and no event comes while it is stopped.
        if (prescale() && !running) for (const interrupt of flags) this.since.set(interrupt, this.fine());
        if (prescale()) this.align(before, prescale());
        else cpu.data[T1.TCNT1] = before;
        this.plan();
        // Turning a PWM off (or stopping the clock) hands the pin back to the port: the circuit has to see it.
        if (this.driven().some((level, channel) => level !== driven[channel])) this.onChange(this.time);
        return true;
      };
    };
    for (const address of [T1.TCCR1, T1.OCR1C]) watch(address);
    // PLLCSR: PLOCK is read only and rises 100 µs after PLLE is set; PCKE can be set only while PLLE is set, and clearing PLLE takes both
    // away. Changing PCKE or LSM changes the clock of the count, which keeps its value across the change (as for any register write).
    let oldRatio = 1;
    watch(T1.PLLCSR, (value) => {
      let next = value & (PLL.LSM | PLL.PCKE | PLL.PLLE);
      if (!(next & PLL.PLLE)) {
        next &= ~PLL.PCKE;
        if (this.pllEvent) cpu.clearClockEvent(this.pllEvent);
        this.pllEvent = null;
        this.pllLocked = false;
      } else if (this.pllLocked) next |= PLL.PLOCK;
      else if (!this.pllEvent) {
        this.pllEvent = cpu.addClockEvent(() => {
          this.pllEvent = null;
          this.pllLocked = true;
          cpu.data[T1.PLLCSR] |= PLL.PLOCK;
        }, PLL_LOCK_CYCLES);
      }
      cpu.data[T1.PLLCSR] = next;
      // The times of the flags and of the latches waiting are in ticks of the clock of timer 1: put them on the new clock.
      const scale = this.ratio() / oldRatio;
      for (const [interrupt, since] of this.since) this.since.set(interrupt, since * scale);
      this.pendingSince = this.pendingSince.map((since) => since * scale);
    }, () => {
      // What came on the old clock is settled before the clock changes.
      this.catchUp();
      oldRatio = this.ratio();
    });
    // In PWM mode a write to OCR1A or OCR1B goes to a temporary location and is latched when the count reaches OCR1C (section 12.2.2);
    // a read gives the temporary value. `pendingOcr` keeps the value still in use until then.
    CHANNELS.forEach(({ control, ocr }, channel) => {
      watch(ocr, undefined, () => {
        if (this.pendingOcr[channel] === null && cpu.data[control] & 0x40 && prescale()) {
          this.pendingOcr[channel] = cpu.data[ocr];
          this.pendingSince[channel] = this.fine();
        }
      });
    });
    // FOC1A (bit 2) and FOC1B (bit 3) of GTCCR are strobes (section 12.3.2): they read as zero and force the compare action of
    // their channel, as if a compare match had occurred but with no flag or interrupt, unless that channel is in PWM mode.
    watch(T1.GTCCR, (value) => {
      cpu.data[T1.GTCCR] &= ~0x0c;
      CHANNELS.forEach(({ control }, channel) => {
        if (!(value & (4 << channel)) || cpu.data[control] & 0x40) return;
        const mode = (cpu.data[control] >> 4) & 3;
        if (mode) this.setLevel(channel, mode === 1 ? 1 - this.pwm[channel] : mode === 2 ? 0 : 1);
      });
    });
    cpu.writeHooks[T1.TCNT1] = (value) => {
      this.settle();
      this.applied.fill(null);
      cpu.data[T1.TCNT1] = value;
      this.align(value, prescale() || 1);
      this.plan();
      return true;
    };
    cpu.readHooks[T1.TCNT1] = () => this.count();
    // DTPS1 has two bits (section 14.1.1); DT1A and DT1B are plain registers, read when an edge of the PWM signal starts a dead time.
    cpu.writeHooks[T1.DTPS1] = (value) => {
      cpu.data[T1.DTPS1] = value & 3;
      return true;
    };
    // TIFR and TIMSK are shared with timer 0, whose hooks stay: after them, the bits of timer 1 are taken care of here.
    const flags = Object.values(T1_INTERRUPTS);
    const timer0Flags = cpu.writeHooks[0x58];
    cpu.writeHooks[0x58] = (value, oldValue, address, mask) => {
      const before = cpu.data[0x58];
      timer0Flags?.(value, oldValue, address, mask);
      // The hook of timer 0 stores the value written: put back every flag that was not cleared, those of timer 0 too.
      cpu.data[0x58] = before & ~value;
      for (const interrupt of flags) {
        if (!(value & interrupt.flagMask)) continue;
        cpu.clearInterrupt(interrupt);
        this.since.set(interrupt, this.fine());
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
    this.latchOcr();
    const prescale = 1 << (code - 1);
    const top = this.top();
    const period = (top + 1) * prescale;
    const events: [AVRInterruptConfig, number | null][] = [
      [T1_INTERRUPTS.OVF, 0],
      [T1_INTERRUPTS.A, this.compare(0) <= top ? this.compare(0) * prescale : null],
      [T1_INTERRUPTS.B, this.compare(1) <= top ? this.compare(1) * prescale : null],
    ];
    for (const [interrupt, offset] of events) {
      if (offset === null || data[interrupt.flagRegister] & interrupt.flagMask) continue;
      const since = this.since.get(interrupt) ?? this.origin;
      const turns = (cycle: number) => Math.floor((cycle - this.origin - offset) / period);
      if (turns(this.fine()) > turns(since)) this.raise(interrupt);
    }
  }

  /** Raises a flag of timer 1 and, if its interrupt is enabled, asks the processor for it. */
  private raise(interrupt: AVRInterruptConfig): void {
    const { cpu } = this;
    this.since.set(interrupt, this.fine());
    cpu.data[interrupt.flagRegister] |= interrupt.flagMask;
    if (cpu.data[interrupt.enableRegister] & interrupt.enableMask) cpu.queueInterrupt(interrupt);
  }

  /** The top of the count: OCR1C when the count is cleared at the compare match (CTC1) or a PWM is on (PWM1A, PWM1B), else 255. */
  private top(): number {
    const { data } = this.cpu;
    return data[T1.TCCR1] & 0xc0 || data[T1.GTCCR] & 0x40 ? data[T1.OCR1C] : 0xff;
  }

  /**
   * Makes the count `value` now, with the steps going on at the beats of the prescaler, which runs free from the start: the
   * next step comes when the cycle count reaches a multiple of the prescaler, not a whole prescaler step after the write.
   */
  private align(value: number, prescale: number): void {
    this.origin = Math.floor(this.fine() / prescale) * prescale - value * prescale;
  }

  /** The value of TCNT1 now: the cycles since the count was at zero, in steps of the prescaler, up to the top. */
  private count(): number {
    const { data } = this.cpu;
    const code = data[T1.TCCR1] & 15;
    if (!code) return data[T1.TCNT1];
    return Math.floor((this.fine() - this.origin) / (1 << (code - 1))) % (this.top() + 1);
  }

  /** Whether a compare unit of timer 1 is connected to its output (COM1x1:0 is not 00) while the clock runs. */
  private connected(channel: number): boolean {
    const { data } = this.cpu;
    return (data[CHANNELS[channel].control] & 0x30) !== 0 && (data[T1.TCCR1] & 15) !== 0;
  }

  /** Whether a channel of timer 1 drives its pin: a compare mode chosen and the pin an output (in PWM or in normal mode). */
  private pwmOn(channel: number): boolean {
    return this.connected(channel) && (this.cpu.data[portB.DDR] & (1 << CHANNELS[channel].pin)) !== 0;
  }

  /** Whether a channel drives its complementary pin (PB0 or PB3): PWM on, COM1x1:0 = 01 and the pin an output. */
  private inverseOn(channel: number): boolean {
    const { data } = this.cpu;
    const { control, inverse } = CHANNELS[channel];
    return this.connected(channel) && (data[control] & 0x70) === 0x50 && (data[portB.DDR] & (1 << inverse)) !== 0;
  }

  /**
   * The levels a channel's PWM puts on its pin and on its complementary pin: the PWM signal and its inverse, except during a dead time,
   * when both are low (chapter 14: the rising edge of one output is delayed, the falling edge of the other is not).
   */
  private levels(channel: number): [number, number] {
    const on = this.late[channel] ? 0 : 1;
    return [this.pwm[channel] & on, (1 - this.pwm[channel]) & on];
  }

  /** What each channel drives on its pin and then on its complementary pin now: its level while it does, -1 while the port has the pin. */
  private driven(): number[] {
    return [...CHANNELS.map((_, channel) => (this.pwmOn(channel) ? this.levels(channel)[0] : -1)), ...CHANNELS.map((_, channel) => (this.inverseOn(channel) ? this.levels(channel)[1] : -1))];
  }

  /** What timer 1 puts on a pin of port B (0 to 4), or -1 if it leaves the pin to the port. */
  private outputLevel(pin: number): number {
    const channel = CHANNELS.findIndex((c) => c.pin === pin);
    if (channel >= 0 && this.pwmOn(channel)) return this.levels(channel)[0];
    const inverse = CHANNELS.findIndex((c) => c.inverse === pin);
    return inverse >= 0 && this.inverseOn(inverse) ? this.levels(inverse)[1] : -1;
  }

  /** The dead time of a channel, in CPU cycles, before the output that rises when the PWM signal goes to `level` (DT1xH for OC1x, DT1xL for /OC1x). */
  private deadCycles(channel: number, level: number): number {
    const { data } = this.cpu;
    const value = data[CHANNELS[channel].dt];
    // The dead time prescaler divides the clock of timer 1 before its own prescaler (section 14, DTPS1 and Table 14-1): CK or PCK.
    const ticks = (level ? value >> 4 : value & 15) << (data[T1.DTPS1] & 3);
    return Math.round(ticks / this.ratio());
  }

  /** Whether a channel has both of its outputs: PWM mode with COM1x1:0 = 01 (the dead time generator works on that pair). */
  private complementary(channel: number): boolean {
    const { control } = CHANNELS[channel];
    return this.connected(channel) && (this.cpu.data[control] & 0x70) === 0x50;
  }

  /** Tells the circuit, and the pin-change interrupt, which pins of a channel moved since `before` (its two levels). */
  private moved(channel: number, before: [number, number]): void {
    const after = this.levels(channel);
    const { pin, inverse } = CHANNELS[channel];
    const own = this.pwmOn(channel) && after[0] !== before[0];
    const other = this.inverseOn(channel) && after[1] !== before[1];
    if (own || other) this.onChange(this.time);
    if (own) this.pinEdge(pin, after[0] === 1);
    if (other) this.pinEdge(inverse, after[1] === 1);
  }

  /** Changes the level of a channel and tells the circuit, and the pin-change interrupt, if that moves a pin. */
  private setLevel(channel: number, level: number): void {
    if (this.pwm[channel] === level) return;
    const { cpu } = this;
    const before = this.levels(channel);
    if (this.lateEvent[channel]) cpu.clearClockEvent(this.lateEvent[channel]!);
    this.lateEvent[channel] = null;
    this.late[channel] = false;
    this.pwm[channel] = level;
    // An edge of the PWM signal starts a dead time: the output that rises waits for it and the other one falls at once.
    const delay = this.complementary(channel) ? this.deadCycles(channel, level) : 0;
    if (delay > 0) {
      this.late[channel] = true;
      this.lateEvent[channel] = cpu.addClockEvent(() => {
        this.lateEvent[channel] = null;
        const during = this.levels(channel);
        this.late[channel] = false;
        this.moved(channel, during);
      }, delay);
    }
    this.moved(channel, before);
  }

  /**
   * The compare units without PWM (normal mode, Table 12-4): each match of the count with OCR1x toggles, clears or sets the output
   * (COM1x1:0 = 01, 10, 11). The matches that came since the last look are applied now; a toggle does it once for each of them.
   */
  private settle(): void {
    const { cpu } = this;
    const { data } = cpu;
    this.latchOcr();
    const code = data[T1.TCCR1] & 15;
    const top = this.top();
    CHANNELS.forEach(({ control }, channel) => {
      const compare = this.compare(channel);
      if (!code || data[control] & 0x40 || !(data[control] & 0x30) || compare > top) {
        this.applied[channel] = null;
        return;
      }
      const prescale = 1 << (code - 1);
      const matches = Math.floor((this.fine() - this.origin - compare * prescale) / ((top + 1) * prescale));
      const done = this.applied[channel];
      this.applied[channel] = matches;
      if (done === null || matches <= done) return;
      const mode = (data[control] >> 4) & 3;
      this.setLevel(channel, mode === 1 ? (this.pwm[channel] + matches - done) % 2 : mode === 2 ? 0 : 1);
    });
  }

  /** Works out the level of each channel now and schedules the next time one changes or a flag is raised. */
  private plan(): void {
    const { cpu } = this;
    if (this.pwmEvent) cpu.clearClockEvent(this.pwmEvent);
    this.pwmEvent = null;
    // A dead time belongs to the complementary mode: leaving it ends the wait, the pin takes its level at once.
    CHANNELS.forEach((_, channel) => {
      if (!this.late[channel] || this.complementary(channel)) return;
      const during = this.levels(channel);
      if (this.lateEvent[channel]) cpu.clearClockEvent(this.lateEvent[channel]!);
      this.lateEvent[channel] = null;
      this.late[channel] = false;
      this.moved(channel, during);
    });
    this.settle();
    const { data } = cpu;
    const code = data[T1.TCCR1] & 15;
    if (!code) return;
    const prescale = 1 << (code - 1);
    const top = this.top();
    const period = (top + 1) * prescale;
    const ratio = this.ratio();
    const phase = (((this.fine() - this.origin) % period) + period) % period;
    const counter = Math.floor(phase / prescale);
    let wait = Infinity;
    // Only the flags whose interrupt is enabled are followed: a sketch that polls TIFR is not supported.
    const watched = (interrupt: AVRInterruptConfig) => (data[interrupt.enableRegister] & interrupt.enableMask) !== 0;
    const due: { interrupt: AVRInterruptConfig; cycle: number }[] = [];
    const ahead = (interrupt: AVRInterruptConfig, at: number) => {
      const delta = at > phase ? at - phase : at + period - phase;
      due.push({ interrupt, cycle: cpu.cycles + Math.ceil(delta / ratio) });
      wait = Math.min(wait, delta);
    };
    if (watched(T1_INTERRUPTS.OVF)) ahead(T1_INTERRUPTS.OVF, period);
    if (watched(T1_INTERRUPTS.A) && this.compare(0) <= top) ahead(T1_INTERRUPTS.A, this.compare(0) * prescale);
    if (watched(T1_INTERRUPTS.B) && this.compare(1) <= top) ahead(T1_INTERRUPTS.B, this.compare(1) * prescale);
    // A compare value waiting to be latched: wake up when the count goes back to zero.
    if (this.pendingOcr.some((value) => value !== null)) wait = Math.min(wait, period - phase);
    CHANNELS.forEach(({ control }, channel) => {
      if (!this.connected(channel)) return;
      const compare = this.compare(channel);
      if (!(data[control] & 0x40)) {
        // Normal mode: the next match flips the output, so wake up for it.
        if (this.pwmOn(channel) && compare <= top) wait = Math.min(wait, this.origin + compare * prescale + (this.applied[channel]! + 1) * period - this.fine());
        return;
      }
      if (!this.pwmOn(channel) && !this.inverseOn(channel)) return;
      // Non-inverting (COM1x1:0 = 10, or 01 with its complement): set at zero, cleared when the count reaches OCR1x, and held high when
      // OCR1x is the top (Table 12-2). Inverting (11) is the opposite.
      const inverted = (data[control] & 0x30) === 0x30;
      const high = counter < compare || compare === top;
      this.setLevel(channel, high !== inverted ? 1 : 0);
      // A compare value of 0 or at or above the top never changes the output within the period.
      if (compare === 0 || compare >= top) return;
      wait = Math.min(wait, (high ? compare * prescale : period) - phase);
    });
    if (wait === Infinity) return;
    this.pwmEvent = cpu.addClockEvent(() => {
      this.pwmEvent = null;
      // The flags whose time has come; an instruction may have run past it, so this is not an equality.
      for (const { interrupt, cycle } of due) if (cycle <= cpu.cycles) this.raise(interrupt);
      this.plan();
    }, Math.max(1, Math.ceil(wait / ratio)));
  }

  get time(): number {
    return this.start + this.cpu.cycles / CYCLES_PER_MS;
  }

  run(until: number): void {
    const cycles = (until - this.start) * CYCLES_PER_MS;
    this.fast.run(cycles);
  }

  send(text: string): void {
    this.rxActive = true;
    this.rxQueue.push(...new TextEncoder().encode(text));
    // A sketch that never reads must not make the queue grow forever (the Uno keeps 256 as well).
    this.rxQueue.splice(256);
    // The first byte goes out at once; the line is high while it waits.
    this.rxNext();
    this.onChange(this.time);
  }

  attachI2c(_bus: number, devices: I2cDevice[]): void {
    this.bus.set(devices);
  }

  attachSpi(_bus: number, devices: SpiDevice[]): void {
    this.spiBus.set(devices);
  }

  /** The bit the selected device is about to put on DI: the next one of its answer while a byte is going through. */
  spiMiso(): number {
    // Before the first edge the answer is not fixed yet, but a device that knows it already shows its first bit.
    const answer = this.answer ?? (this.spiBus.accepts(this.spiMode()) ? this.spiBus.reply() : 0xff);
    return answer === undefined ? 0 : (answer >> (7 - this.sampled)) & 1;
  }

  setAnalog(pin: number, level: number): void {
    // The middle of the step, so that analogRead returns exactly `level`.
    this.adc.channelValues[pin] = ((level + 0.5) / 1024) * 5;
  }

  analogOutput(): number | null {
    return null;
  }

  floating(pin: number): boolean {
    const state = this.port.pinState(pin);
    return state === PinState.Input || state === PinState.InputPullUp;
  }

  drive(pin: number, external: number | null): number {
    if (pin <= 2) this.listen(pin, external);
    // In the two-wire mode of the USI, SDA and SCL are the lines of the bus, which a device (or another chip) may hold low as well:
    // the program reads the line, and what goes out to the circuit is only what this side pulls down.
    if ((pin === 0 || pin === 2) && this.usiOn()) {
      this.port.setPin(pin, (pin === 0 ? this.sda : this.scl) === 1);
      const own = this.pulls();
      return (pin === 0 ? own.sda : own.scl) ? 0 : 1;
    }
    // In the three-wire mode DO (PB1) shows the top bit of the shift register while the pin is an output.
    if (pin === 1 && this.spiOn() && this.cpu.data[portB.DDR] & 2) return this.latch;
    // While the PWM of timer 1 is on, it drives PB1 or PB4 whatever the port says.
    const timer = this.outputLevel(pin);
    if (timer >= 0) return timer;
    const state = this.port.pinState(pin);
    // With nothing wired, the internal pull-up holds the pin high.
    const typed = this.rxActive && (state === PinState.Input || state === PinState.InputPullUp) ? this.rxLevel : undefined;
    const input = external ?? typed ?? (state === PinState.InputPullUp ? 1 : 0);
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
  // The USI as I²C: SDA on PB0 and SCL on PB2.
  i2c: [{ sda: { pin: 0, analog: false }, scl: { pin: 2, analog: false } }],
  // The USI as SPI master: DO (PB1) is MOSI, DI (PB0) is MISO and USCK (PB2) is the clock.
  spi: [{ mosi: { pin: 1, analog: false }, miso: { pin: 0, analog: false }, sck: { pin: 2, analog: false } }],
  rows: 5,
  // As in the package: PB3 and PB4 on the left, PB0 to PB2 on the right.
  place: (pin, analog) => (analog ? { right: false, row: 1 + pin } : pin >= 3 ? { right: false, row: pin - 3 } : { right: true, row: pin }),
  // Analog channel 1 is PB2, 2 is PB4 and 3 is PB3.
  pinName: (pin, analog) => (analog ? `A${pin}` : `PB${pin}`),
  // 8 KB of flash: a larger HEX file is refused when it is loaded.
  flashBytes: 8192,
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
