import {
  adcConfig,
  AVRADC,
  AVREEPROM,
  AVRIOPort,
  AVRSPI,
  AVRTimer,
  AVRTWI,
  AVRUSART,
  CPU,
  EEPROMMemoryBackend,
  PinState,
  portBConfig,
  portCConfig,
  portDConfig,
  spiConfig,
  timer0Config,
  timer1Config,
  timer2Config,
  twiConfig,
  usart0Config,
} from 'avr8js';
import { AvrFast } from './avr-fast';
import { I2cBus, i2cBits, i2cWaveform, type I2cDevice, type I2cStep } from './i2c';
import { standardBaud, type Mcu, type McuModel } from './mcu';
import { SpiBus, waveform, type SpiDevice } from './spi';
import { PROGRAMS } from './programs';

const CYCLES_PER_MS = 16_000;

/**
 * Pins 2 to 13 are wired to the circuit (D0 and D1 are listed apart, below), and the program decides their
 * direction. So each one is both an input and an output of the part, listed in
 * two orders so that wires saved when directions were fixed stay in place.
 */
const ARDUINO_INPUTS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
const ARDUINO_OUTPUTS = [8, 9, 10, 11, 12, 13, 2, 3, 4, 5, 6, 7];
/** A0 to A5 are listed after the digital pins, as inputs and, in the same order, as outputs. */
const ARDUINO_ANALOG = [0, 1, 2, 3, 4, 5];
/** D0 (RX) and D1 (TX) are the serial port. They come last so that the wires saved before they existed keep their pins. */
const ARDUINO_LATE = [0, 1];

/** The Arduino Uno: pins 2 to 13 on the sides, A0 to A5 on the left, listed after the digital pins, and D0 and D1 last. */
export const UNO: McuModel = {
  type: 'arduino',
  title: 'Arduino Uno',
  inputs: ARDUINO_INPUTS,
  outputs: ARDUINO_OUTPUTS,
  analog: ARDUINO_ANALOG,
  late: ARDUINO_LATE,
  // Wire uses A4 (SDA) and A5 (SCL).
  i2c: [{ sda: { pin: 4, analog: true }, scl: { pin: 5, analog: true } }],
  // The hardware SPI: MOSI on D11, MISO on D12 and SCK on D13.
  spi: [{ mosi: { pin: 11, analog: false }, miso: { pin: 12, analog: false }, sck: { pin: 13, analog: false } }],
  rows: 12,
  // D0 and D1 take the free rows at the bottom of the right side.
  place: (pin, analog) => (analog ? { right: false, row: 6 + pin } : pin < 2 ? { right: true, row: 6 + pin } : { right: pin >= 8, row: (pin - 2) % 6 }),
  pinName: (pin, analog) => `${analog ? 'A' : 'D'}${pin}`,
  fqbn: 'arduino:avr:uno',
  image: 'hex',
  programs: PROGRAMS,
  defaultProgram: 'blink',
  defaultSketch: `// Pins 0 to 13 and A0 to A5 are wired to the board on screen.
void setup() {
  pinMode(13, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  digitalWrite(13, HIGH);
  Serial.println("on");
  delay(500);
  digitalWrite(13, LOW);
  Serial.println("off");
  delay(500);
}
`,
  create: (program, start) => new Arduino(program, start),
};

/** An emulated Arduino Uno (ATmega328P at 16 MHz). */
export class Arduino implements Mcu {
  private cpu: CPU;
  private readonly fast: AvrFast;
  get core(): AvrFast {
    return this.fast;
  }
  private portB: AVRIOPort;
  private portD: AVRIOPort;
  private usart: AVRUSART;
  private portC: AVRIOPort;
  private adc: AVRADC;
  readonly eeprom: Uint8Array;
  /** Characters typed into the serial monitor that the board has not received yet. */
  private incoming: number[] = [];
  /** Called when an output pin changes, with the time it happened. */
  onChange: (time: number) => void = () => {};
  onLines?: (time: number) => void;
  /** What the program has written to the serial port, the latest part of it. */
  get serial(): string {
    return this.output.length > 4000 ? this.output.slice(-4000) : this.output;
  }
  /** The text is cut back only now and then: cutting it at every character costs more than the rest of a chatty sketch. */
  private output = '';
  /** The baud rate the sketch set with `Serial.begin`, or 0 before it did. */
  get baud(): number {
    // A divisor of 0 is a real rate (1 or 2 Mbaud): the sketch has set one once the transmitter or the receiver is on.
    return this.ubrr || this.cpu.data[usart0Config.UCSRB] & 0x18 ? standardBaud(this.usart.baudRate) : 0;
  }

  constructor(
    program: number[],
    /** Simulated time at which the board was powered. */
    private readonly start: number,
  ) {
    const flash = new Uint16Array(0x4000);
    flash.set(program);
    this.cpu = new CPU(flash);
    this.fast = new AvrFast(this.cpu);
    this.portB = new AVRIOPort(this.cpu, portBConfig);
    this.portD = new AVRIOPort(this.cpu, portDConfig);
    this.portC = new AVRIOPort(this.cpu, portCConfig);
    this.adc = new AVRADC(this.cpu, adcConfig);
    // 1 kB of EEPROM: without the peripheral EEPE never clears and EEPROM.write() waits forever.
    const eeprom = new EEPROMMemoryBackend(1024);
    this.eeprom = eeprom.memory;
    new AVREEPROM(this.cpu, eeprom);
    // Arduino's delay() and serial functions need these to make progress.
    for (const config of [timer0Config, timer1Config, timer2Config]) new AVRTimer(this.cpu, config);
    const twi = new AVRTWI(this.cpu, twiConfig, CYCLES_PER_MS * 1000);
    // Each step takes as long as the clock of the bus says (TWBR and the prescaler; 100 kHz for Wire) plus the time a device
    // holds SCL low; the lines move meanwhile, so the circuit can see them.
    const step = (what: I2cStep, done: () => void) => {
      const bit = Math.max(1, Math.round((CYCLES_PER_MS * 1000) / twi.sclFrequency));
      const stretch = this.i2c.takeStretch() * (CYCLES_PER_MS / 1000) / bit;
      const total = i2cBits(what, stretch) * bit;
      for (const edge of i2cWaveform(what, stretch)) {
        this.cpu.addClockEvent(() => {
          // A step repeats levels the lines already have: only a real change is worth waking the circuit.
          if (edge.sda === this.i2cLines.sda && edge.scl === this.i2cLines.scl) return;
          this.i2cLines = { sda: edge.sda, scl: edge.scl };
          if (this.i2cWatched) (this.onLines ?? this.onChange)(this.time);
        }, Math.max(1, Math.round(edge.at * total)));
      }
      this.cpu.addClockEvent(done, total);
    };
    twi.eventHandler = {
      start: () => step({ kind: 'start' }, () => twi.completeStart()),
      stop: () => {
        this.i2c.stop();
        step({ kind: 'stop' }, () => twi.completeStop());
      },
      connectToSlave: (address, write) => {
        const ack = this.i2c.connect(address, write);
        step({ kind: 'byte', value: (address << 1) | (write ? 0 : 1), ack }, () => twi.completeConnect(ack));
      },
      writeByte: (value) => {
        const ack = this.i2c.write(value);
        step({ kind: 'byte', value, ack }, () => twi.completeWrite(ack));
      },
      readByte: (ack) => {
        const value = this.i2c.read();
        step({ kind: 'byte', value, ack }, () => twi.completeRead(value));
      },
    };
    const spi = new AVRSPI(this.cpu, spiConfig, CYCLES_PER_MS * 1000);
    // The byte takes as long as the clock of the bus says; the lines of the bus move meanwhile, so the circuit can see them.
    spi.onByte = (value) => {
      // The usual SPI mode number is the clock polarity (bit 3 of SPCR) and then the phase (bit 2); the library has these two the other way round.
      const mode = (this.cpu.data[spiConfig.SPCR] >> 2) & 3;
      // A device that does not understand the SPI mode of the sketch hears nothing and leaves the line high.
      const back = this.spi.accepts(mode) ? this.spi.transfer(value) : 0xff;
      const total = spi.transferCycles;
      for (const edge of waveform(value, back, 8, mode, spi.dataOrder === 'lsbFirst')) {
        this.cpu.addClockEvent(() => {
          this.lines = { sck: edge.sck, mosi: edge.mosi, miso: edge.miso, busy: true };
          if (this.spiWatched) (this.onLines ?? this.onChange)(this.time);
        }, Math.max(1, Math.round(edge.at * total)));
      }
      this.cpu.addClockEvent(() => {
        this.lines.busy = false;
        spi.completeTransfer(back);
      }, total);
    };
    this.usart = new AVRUSART(this.cpu, usart0Config, CYCLES_PER_MS * 1000);
    this.usart.onByteTransmit = (byte) => {
      this.output += String.fromCharCode(byte);
      if (this.output.length > 8000) this.output = this.output.slice(-4000);
      this.shiftOut(byte);
    };
    for (const port of [this.portB, this.portD, this.portC]) port.addListener(() => this.onChange(this.time));
  }

  get time(): number {
    return this.start + this.cpu.cycles / CYCLES_PER_MS;
  }

  /** Queues text for the serial port, as if typed in the serial monitor. */
  send(text: string): void {
    this.incoming.push(...new TextEncoder().encode(text));
    // A sketch that never reads must not make the queue grow forever.
    this.incoming.splice(256);
  }

  run(until: number): void {
    if (this.fast.stoppedAt !== null) return;
    // One character per slice; the port refuses it while the previous one is arriving.
    if (this.incoming.length && this.usart.writeByte(this.incoming[0])) this.incoming.shift();
    const cycles = (until - this.start) * CYCLES_PER_MS;
    this.fast.run(cycles);
  }

  /** The divisor of the baud rate generator. */
  private get ubrr(): number {
    return (this.cpu.data[usart0Config.UBRRH] << 8) | this.cpu.data[usart0Config.UBRRL];
  }

  /** The level the serial transmitter puts on D1: high while idle, then the frame of each byte (see `shiftOut`). */
  private txLevel = 1;

  /**
   * Puts a byte on D1 bit by bit, at the baud rate the program set, so that the circuit and the analyzer see the frame: a start bit,
   * 5 to 9 data bits (low one first; the ninth is TXB8 of UCSR0B), the parity bit if UPM01 is set (even makes the number of ones even,
   * odd makes it odd; ATmega328P datasheet, section 19.4) and one or two stop bits.
   */
  private shiftOut(byte: number): void {
    const { data } = this.cpu;
    // A bit lasts 16 (or 8 with U2X) cycles of the baud generator per step of its divisor.
    const bit = (this.ubrr + 1) * (data[usart0Config.UCSRA] & 0x02 ? 8 : 16);
    const size = this.usart.bitsPerChar;
    const word = (byte | (size === 9 ? (data[usart0Config.UCSRB] & 1) << 8 : 0)) & ((1 << size) - 1);
    const levels = [0, ...Array.from({ length: size }, (_, i) => (word >> i) & 1)];
    if (this.usart.parityEnabled) {
      const ones = word.toString(2).replace(/0/g, '').length;
      levels.push(this.usart.parityOdd ? (ones + 1) % 2 : ones % 2);
    }
    levels.push(...Array(this.usart.stopBits).fill(1));
    levels.forEach((level, i) => {
      this.cpu.addClockEvent(() => {
        if (this.txLevel === level) return;
        this.txLevel = level;
        this.onChange(this.time);
      }, Math.max(1, Math.round(i * bit)));
    });
  }

  private readonly i2c = new I2cBus();
  /** The lines of the I²C bus as the last step left them: both high when the bus is idle. */
  private i2cLines = { sda: 1, scl: 1 };
  private i2cWatched = true;

  watchI2c(_bus: number, watched: boolean): void {
    this.i2cWatched = watched;
  }
  private spiWatched = true;

  watchSpi(_bus: number, watched: boolean): void {
    this.spiWatched = watched;
  }
  private readonly spi = new SpiBus();
  /** The lines of the SPI bus as the last transfer left them; the clock goes back to its idle level when none is on. */
  private lines = { sck: 0, mosi: 0, miso: 0, busy: false };

  spiMiso(): number {
    return this.lines.miso;
  }

  /** What the SPI controller puts on D11 (MOSI) and D13 (SCK) while it is on, instead of the port. */
  private spiLevel(pin: number): number | undefined {
    const control = this.cpu.data[spiConfig.SPCR];
    if (!(control & 0x40) || !(control & 0x10)) return undefined;
    if (pin === 11) return this.lines.mosi;
    if (pin === 13) return this.lines.busy ? this.lines.sck : (control >> 3) & 1;
    return undefined;
  }

  attachSpi(_bus: number, devices: SpiDevice[]): void {
    this.spi.set(devices);
  }

  attachI2c(_bus: number, devices: I2cDevice[]): void {
    this.i2c.set(devices);
  }

  /** Puts a level from 0 to 1023 (0 to 5 V) on an analog pin. */
  setAnalog(pin: number, level: number): void {
    // The middle of the step, so that analogRead returns exactly `level`.
    this.adc.channelValues[pin] = ((level + 0.5) / 1024) * 5;
    this.portC.setPin(pin, level >= 512);
  }

  /** Whether the program turned on the pull-up of A0 to A5 (an input with its port bit set). */
  pulledUp(pin: number): boolean {
    return this.portC.pinState(pin) === PinState.InputPullUp;
  }

  /** The level a program drives on A0 to A5 once it makes them outputs; `null` while they are inputs. */
  analogOutput(pin: number): number | null {
    // While the I²C controller is on, A4 (SDA) and A5 (SCL) follow the bus.
    if ((pin === 4 || pin === 5) && this.cpu.data[twiConfig.TWCR] & 0x04) return pin === 4 ? this.i2cLines.sda : this.i2cLines.scl;
    const state = this.portC.pinState(pin);
    return state === PinState.High ? 1 : state === PinState.Low ? 0 : null;
  }

  /** A digital pin is floating while the program has it as an input (the pull-up only holds it weakly), and not while the transmitter owns D1. */
  floating(pin: number): boolean {
    if (pin === 1 && this.cpu.data[usart0Config.UCSRB] & 0x08) return false;
    const [port, bit] = this.port(pin);
    const state = port.pinState(bit);
    return state === PinState.Input || state === PinState.InputPullUp;
  }

  private port(pin: number): [AVRIOPort, number] {
    return pin < 8 ? [this.portD, pin] : [this.portB, pin - 8];
  }

  /**
   * Connects what the circuit puts on a pin (`null` if nothing is wired to it)
   * and returns the level the pin ends up at.
   */
  drive(pin: number, external: number | null): number {
    const [port, bit] = this.port(pin);
    const state = port.pinState(bit);
    // While the transmitter is on, it drives D1 whatever the port says.
    if (pin === 1 && this.cpu.data[usart0Config.UCSRB] & 0x08) {
      port.setPin(bit, false);
      return this.txLevel;
    }
    const spi = this.spiLevel(pin);
    if (spi !== undefined && state !== PinState.Input && state !== PinState.InputPullUp) return spi;
    // With nothing wired, the internal pull-up holds the pin high.
    const input = external ?? (state === PinState.InputPullUp ? 1 : 0);
    port.setPin(bit, input === 1);
    if (state === PinState.High) return 1;
    return state === PinState.Low ? 0 : input;
  }
}
