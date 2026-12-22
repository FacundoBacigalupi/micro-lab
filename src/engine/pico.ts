import { GPIOPinState, RP2040, USBCDC } from 'rp2040js';
import { bootromB1 } from './bootrom';
import { I2cBus, i2cBits, i2cWaveform, type I2cDevice, type I2cStep } from './i2c';
import type { Mcu, McuModel } from './mcu';
import { SpiBus, waveform, type SpiDevice } from './spi';

/** The clock the chip creates for itself: a counter of simulated nanoseconds with alarms. */
interface SimClock {
  readonly nanos: number;
  readonly nanosToNextAlarm: number;
  tick(deltaNanos: number): void;
  createAlarm(callback: () => void): { schedule(deltaNanos: number): void };
}

/** The system clock of the chip: every instruction takes some number of cycles at 125 MHz. */
const CYCLE_NANOS = 1e9 / 125_000_000;
const FLASH_START = 0x10000000;

/** The pins of the circuit: GP0 to GP22 and GP25 (the light on the board), then the analog GP26 to GP28. */
const DIGITAL = [...Array.from({ length: 23 }, (_, i) => i), 25];
const ANALOG = [26, 27, 28];

/**
 * An emulated Raspberry Pi Pico (RP2040, ARM Cortex-M0+ at 125 MHz). The program is the flash image
 * as little-endian 32-bit words, which start at 0x10000000 with the second stage boot loader.
 */
export class Pico implements Mcu {
  private readonly chip: RP2040;
  private readonly clock: SimClock;
  onChange: (time: number) => void = () => {};
  onLines?: (time: number) => void;
  /** What the program wrote to the USB serial port (`Serial`) and to UART0 (`Serial1`). */
  serial = '';
  private readonly usb: USBCDC;

  constructor(
    program: number[],
    private readonly start: number,
  ) {
    this.chip = new RP2040();
    // The emulator reports every register it does not model, which is most of them and not useful here.
    this.chip.logger = { debug() {}, info() {}, warn() {}, error() {} };
    this.chip.loadBootrom(bootromB1);
    this.clock = this.chip.clock as unknown as SimClock;
    const flash = this.chip.flash;
    program.forEach((word, i) => {
      if (i * 4 + 3 < flash.length) new DataView(flash.buffer, flash.byteOffset).setUint32(i * 4, word >>> 0, true);
    });
    // Starts at the second stage loader, as the boot ROM would leave it.
    this.chip.core.PC = FLASH_START;
    for (const pin of DIGITAL) this.chip.gpio[pin].addListener(() => this.onChange(this.time));
    const write = (text: string) => {
      this.serial = (this.serial + text).slice(-4000);
    };
    this.chip.uart[0].onByte = (byte) => write(String.fromCharCode(byte));
    // The page plays the computer on the other end of the USB cable.
    this.usb = new USBCDC(this.chip.usbCtrl);
    this.usb.onSerialData = (bytes) => write(new TextDecoder().decode(bytes));
    // Both SPI controllers shift each word out to the device that is selected; frames wider than 8 bits go as two bytes.
    this.chip.spi.forEach((controller, index) => {
      const bus = this.spiBuses[index];
      controller.onTransmit = (value) => {
        const bits = controller.dataBits;
        const bytes = bits > 8 ? 2 : 1;
        let back = 0;
        for (let i = bytes - 1; i >= 0; i--) back = (back << 8) | bus.transfer((value >> (8 * i)) & 0xff);
        // The word takes as long as the clock of the bus says; the lines move meanwhile, so the circuit can see them.
        const total = (bits / Math.max(1, controller.clockFrequency)) * 1e9;
        for (const edge of waveform(value, back, bits, controller.spiMode, false)) {
          this.clock
            .createAlarm(() => {
              this.lines[index] = { sck: edge.sck, mosi: edge.mosi, miso: edge.miso, busy: true };
              this.onChange(this.time);
            })
            .schedule(Math.max(1, edge.at * total));
        }
        this.clock
          .createAlarm(() => {
            this.lines[index].busy = false;
            controller.completeTransmit(back);
          })
          .schedule(Math.max(2, total));
      };
    });
    // Both I²C controllers hand what the program says to the devices on their bus.
    this.chip.i2c.forEach((controller, index) => {
      const bus = this.buses[index];
      // Each step takes as long as the clock of the bus says (100 kHz); the lines move meanwhile, so the circuit can see them.
      const step = (what: I2cStep, done: () => void) => {
        const total = i2cBits(what) * 10000;
        for (const edge of i2cWaveform(what)) {
          this.clock
            .createAlarm(() => {
              const lines = this.i2cLines[index];
              // A step repeats levels the lines already have: only a real change is worth waking the circuit.
              if (edge.sda === lines.sda && edge.scl === lines.scl) return;
              this.i2cLines[index] = { sda: edge.sda, scl: edge.scl };
              if (this.i2cWatched[index]) (this.onLines ?? this.onChange)(this.time);
            })
            .schedule(Math.max(1, edge.at * total));
        }
        this.clock.createAlarm(done).schedule(total);
      };
      controller.onStart = () => step({ kind: 'start' }, () => controller.completeStart());
      controller.onConnect = (address, mode) => {
        const ack = bus.connect(address, mode === 0);
        step({ kind: 'byte', value: (address << 1) | (mode === 0 ? 0 : 1), ack }, () => controller.completeConnect(ack));
      };
      controller.onWriteByte = (value) => {
        const ack = bus.write(value);
        step({ kind: 'byte', value, ack }, () => controller.completeWrite(ack));
      };
      controller.onReadByte = (ack) => {
        const value = bus.read();
        step({ kind: 'byte', value, ack }, () => controller.completeRead(value));
      };
      controller.onStop = () => {
        bus.stop();
        step({ kind: 'stop' }, () => controller.completeStop());
      };
    });
  }

  private readonly buses = [new I2cBus(), new I2cBus()];
  /** The lines of each I²C bus as the last step left them. */
  private readonly i2cLines = [0, 1].map(() => ({ sda: 1, scl: 1 }));
  private readonly i2cWatched = [true, true];

  watchI2c(bus: number, watched: boolean): void {
    this.i2cWatched[bus] = watched;
  }
  private readonly spiBuses = [new SpiBus(), new SpiBus()];
  /** The lines of each SPI bus as the last transfer left them. */
  private readonly lines = [0, 1].map(() => ({ sck: 0, mosi: 0, miso: 0, busy: false }));

  spiMiso(bus: number): number {
    return this.lines[bus]?.miso ?? 0;
  }

  attachSpi(bus: number, devices: SpiDevice[]): void {
    this.spiBuses[bus]?.set(devices);
  }

  attachI2c(bus: number, devices: I2cDevice[]): void {
    this.buses[bus]?.set(devices);
  }

  get time(): number {
    return this.start + this.clock.nanos / 1e6;
  }

  run(until: number): void {
    const end = (until - this.start) * 1e6;
    const { core } = this.chip;
    while (this.clock.nanos < end) {
      if (core.waiting) {
        // Asleep until the next timer or interrupt: jump straight to it, but not past the end of the slice.
        this.clock.tick(Math.max(1, Math.min(this.clock.nanosToNextAlarm, end - this.clock.nanos)));
      } else {
        this.clock.tick(core.executeInstruction() * CYCLE_NANOS);
      }
    }
  }

  send(text: string): void {
    for (const byte of new TextEncoder().encode(text)) {
      this.chip.uart[0].feedByte(byte);
      this.usb.sendSerialByte(byte);
    }
  }

  setAnalog(pin: number, level: number): void {
    // The converter has 12 bits, and the inputs reach 3.3 V.
    this.chip.adc.channelValues[pin - 26] = Math.round((level / 1023) * 4095);
  }

  analogOutput(pin: number): number | null {
    const state = this.chip.gpio[pin].value;
    return state === GPIOPinState.High ? 1 : state === GPIOPinState.Low ? 0 : null;
  }

  drive(pin: number, external: number | null): number {
    const gpio = this.chip.gpio[pin];
    const state = gpio.value;
    // A pin the SPI controller owns (function 1) follows the lines of the bus.
    const bus = PICO.spi!.findIndex((s) => s.sck.pin === pin || s.mosi.pin === pin);
    if (bus >= 0 && gpio.functionSelect === 1 && this.chip.spi[bus].enabled) {
      const line = this.lines[bus];
      if (PICO.spi![bus].mosi.pin === pin) return line.mosi;
      return line.busy ? line.sck : (this.chip.spi[bus].spiMode >> 1) & 1;
    }
    // A pin the I²C controller owns (function 3) follows the lines of the bus.
    const wire = PICO.i2c!.findIndex((b) => b.sda.pin === pin || b.scl.pin === pin);
    if (wire >= 0 && gpio.functionSelect === 3 && (this.chip.i2c[wire].enable & 1) === 1) {
      return PICO.i2c![wire].sda.pin === pin ? this.i2cLines[wire].sda : this.i2cLines[wire].scl;
    }
    // With nothing wired, a pull-up holds the pin high.
    const input = external ?? (state === GPIOPinState.InputPullUp ? 1 : 0);
    gpio.setInputValue(input === 1);
    if (state === GPIOPinState.High) return 1;
    return state === GPIOPinState.Low ? 0 : input;
  }
}

/** Reads a binary image (`.bin`) as the words the part keeps. */
export function wordsOf(bytes: Uint8Array): number[] {
  const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
  padded.set(bytes);
  const view = new DataView(padded.buffer);
  return Array.from({ length: padded.length / 4 }, (_, i) => view.getUint32(i * 4, true));
}

/** What a part runs before it has any code: it sleeps and leaves every pin as an input. */
export const PICO_PROGRAMS: Record<string, number[]> = {
  picoIdle: [
    0xe7febf30, // wfi ; b .
  ],
};

/** A program written by hand in Thumb, for the tests: GP25 on and off about 40 000 times a second. */
export const PICO_TEST_BLINK = {
  picoBlink: [
    0x21054805, // ldr r0, =IO_BANK0 GPIO25_CTRL ; movs r1, #5
    0x4a056001, // str r1, [r0] (function SIO) ; ldr r2, =SIO_BASE
    0x06492101, // movs r1, #1 ; lsls r1, r1, #25
    0x61d16251, // str r1, [r2, #0x24] (OE set) ; loop: str r1, [r2, #0x1c] (OUT xor)
    0x3b014b03, // ldr r3, =count ; wait: subs r3, #1
    0xe7fad1fd, // bne wait ; b loop
    0x400140cc, // IO_BANK0 + 8 * 25 + 4
    0xd0000000, // SIO_BASE
    0x000003e8, // count
  ],
}.picoBlink;

export const PICO: McuModel = {
  type: 'pico',
  title: 'Raspberry Pi Pico',
  inputs: DIGITAL,
  outputs: DIGITAL,
  analog: ANALOG,
  // Wire is the first controller on GP4 and GP5 and Wire1 the second on GP6 and GP7.
  i2c: [
    { sda: { pin: 4, analog: false }, scl: { pin: 5, analog: false } },
    { sda: { pin: 6, analog: false }, scl: { pin: 7, analog: false } },
  ],
  // SPI is the first controller on GP19 (MOSI), GP16 (MISO) and GP18 (SCK); SPI1 is on GP15, GP12 and GP14.
  spi: [
    { mosi: { pin: 19, analog: false }, miso: { pin: 16, analog: false }, sck: { pin: 18, analog: false } },
    { mosi: { pin: 15, analog: false }, miso: { pin: 12, analog: false }, sck: { pin: 14, analog: false } },
  ],
  rows: 16,
  // GP0 to GP15 down the left side, the rest on the right, with the analog ones last.
  place: (pin, analog) => (pin < 16 ? { right: false, row: pin } : { right: true, row: analog ? 9 + pin - 26 : pin === 25 ? 7 : pin - 16 }),
  pinName: (pin) => (pin === 25 ? 'GP25 (LED)' : `GP${pin}`),
  fqbn: 'rp2040:rp2040:rpipico',
  image: 'bin',
  programs: PICO_PROGRAMS,
  defaultProgram: 'picoIdle',
  defaultSketch: `// GP0 to GP22 and GP25 (the light on the board) are wired to the screen.
void setup() {
  pinMode(25, OUTPUT);
}

void loop() {
  digitalWrite(25, HIGH);
  delay(500);
  digitalWrite(25, LOW);
  delay(500);
}
`,
  create: (program, start) => new Pico(program, start),
};
