import { GPIOPinState, RP2040, USBCDC } from 'rp2040js';
import { bootromB1 } from './bootrom';
import { I2cBus, i2cBits, i2cWaveform, type I2cDevice, type I2cStep } from './i2c';
import type { Mcu } from './mcu';
import { DIGITAL, PICO } from './pico';
import { SpiBus, waveform, type SpiDevice } from './spi';

/** The clock the chip creates for itself: a counter of simulated nanoseconds with alarms. */
interface SimClock {
  readonly nanos: number;
  readonly nanosToNextAlarm: number;
  /** The first alarm in the list (private in the library); `null` when there are none. */
  readonly nextAlarm: { readonly nanos: number } | null;
  tick(deltaNanos: number): void;
  createAlarm(callback: () => void): { schedule(deltaNanos: number): void };
}

const FLASH_START = 0x10000000;

/**
 * An emulated Raspberry Pi Pico (RP2040, ARM Cortex-M0+, 125 MHz at first and then the system clock the program sets). The program is the flash image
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
  /** Turn off to run every instruction through the full decoder (the tests compare the two ways). */
  fast = true;
  /** The length of one cycle of the system clock: 8 ns at 125 MHz at first, and whatever the program sets (the usual sketch asks for 200 MHz). */
  private cycleNanos: number;
  private readonly burstState: { registers: Uint32Array; flash16: Uint16Array };

  constructor(
    program: number[],
    private readonly start: number,
  ) {
    this.chip = new RP2040();
    // The emulator reports every register it does not model, which is most of them and not useful here.
    this.chip.logger = { debug() {}, info() {}, warn() {}, error() {} };
    this.chip.loadBootrom(bootromB1);
    this.clock = this.chip.clock as unknown as SimClock;
    this.cycleNanos = 1e9 / this.chip.clkSys;
    this.chip.addClockListener((hz) => (this.cycleNanos = 1e9 / hz));
    this.burstState = { registers: this.chip.core.registers, flash16: this.chip.flash16 };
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
        // A device that does not understand the SPI mode of the sketch hears nothing and leaves the line high.
        const heard = bus.accepts(controller.spiMode);
        for (let i = bytes - 1; i >= 0; i--) back = (back << 8) | (heard ? bus.transfer((value >> (8 * i)) & 0xff) : 0xff);
        // The word takes as long as the clock of the bus says; the lines move meanwhile, so the circuit can see them.
        const total = (bits / Math.max(1, controller.clockFrequency)) * 1e9;
        for (const edge of waveform(value, back, bits, controller.spiMode, false)) {
          this.clock
            .createAlarm(() => {
              this.lines[index] = { sck: edge.sck, mosi: edge.mosi, miso: edge.miso, busy: true };
              if (this.spiWatched[index]) (this.onLines ?? this.onChange)(this.time);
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
      // Each step takes as long as the clock of the bus says (the high and low counts the program set; 100 kHz for Wire)
      // plus the time a device holds SCL low; the lines move meanwhile, so the circuit can see them.
      const step = (what: I2cStep, done: () => void) => {
        // At least 37 cycles of the system clock per bit: 3.4 MHz is the fastest the controller goes.
        const bit = Math.max(37, controller.sclHighPeriod + controller.sclLowPeriod) * this.cycleNanos;
        const stretch = (bus.takeStretch() * 1000) / bit;
        const total = i2cBits(what, stretch) * bit;
        for (const edge of i2cWaveform(what, stretch)) {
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
  private readonly spiWatched = [true, true];

  watchSpi(bus: number, watched: boolean): void {
    this.spiWatched[bus] = watched;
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
    const clock = this.clock;
    while (clock.nanos < end) {
      if (core.waiting) {
        // Asleep until the next timer or interrupt: jump straight to it, but not past the end of the slice.
        clock.tick(Math.max(1, Math.min(clock.nanosToNextAlarm, end - clock.nanos)));
      } else if (!(this.fast && this.burst(end))) {
        clock.tick(core.executeInstruction() * this.cycleNanos);
      }
    }
  }

  /**
   * Runs the simple instructions that only touch registers (moves, add and subtract, compare, branches)
   * without going through the full decoder or the clock: a busy loop is made of them. It stops before an
   * instruction it does not know, an interrupt, or the time of the next alarm or the end of the slice, so
   * the result is the same as running every instruction by itself. Returns whether it ran any.
   */
  private burst(end: number): boolean {
    const { core } = this.chip;
    // Private in the library's types, but the same code the full decoder uses, so the flags come out the same.
    const alu = core as unknown as { addUpdateFlags(a: number, b: number): number; substractUpdateFlags(a: number, b: number): number };
    const { registers: r, flash16 } = this.burstState;
    const clock = this.clock;
    const origin = clock.nanos;
    const limit = Math.min(end, clock.nextAlarm ? clock.nextAlarm.nanos : Infinity);
    let cycles = 0;
    while (!core.interruptsUpdated && origin + cycles * this.cycleNanos < limit) {
      const pc = r[15];
      // Only the flash is read here; anywhere else (RAM, the boot ROM) goes the long way.
      if (pc < FLASH_START || (pc & 1) !== 0 || pc - FLASH_START >= flash16.length * 2) break;
      const op = flash16[(pc - FLASH_START) >> 1];
      const top = op >> 11;
      if (top === 0b00100) {
        // MOVS Rd, #imm8
        r[(op >> 8) & 7] = op & 0xff;
        core.N = false;
        core.Z = (op & 0xff) === 0;
      } else if (top === 0b00101) {
        alu.substractUpdateFlags(r[(op >> 8) & 7], op & 0xff);
      } else if (top === 0b00110) {
        r[(op >> 8) & 7] = alu.addUpdateFlags(r[(op >> 8) & 7], op & 0xff);
      } else if (top === 0b00111) {
        r[(op >> 8) & 7] = alu.substractUpdateFlags(r[(op >> 8) & 7], op & 0xff);
      } else if (op >> 9 === 0b0001110) {
        r[op & 7] = alu.addUpdateFlags(r[(op >> 3) & 7], (op >> 6) & 7);
      } else if (op >> 9 === 0b0001111) {
        r[op & 7] = alu.substractUpdateFlags(r[(op >> 3) & 7], (op >> 6) & 7);
      } else if (op >> 9 === 0b0001100) {
        r[op & 7] = alu.addUpdateFlags(r[(op >> 3) & 7], r[(op >> 6) & 7]);
      } else if (op >> 9 === 0b0001101) {
        r[op & 7] = alu.substractUpdateFlags(r[(op >> 3) & 7], r[(op >> 6) & 7]);
      } else if (op >> 12 === 0b1101 && ((op >> 8) & 0xf) < 0xe) {
        // B<cond>: a taken branch takes a second cycle.
        if (core.checkCondition((op >> 8) & 0xf)) {
          r[15] = pc + 4 + (((op & 0xff) << 24) >> 23);
          cycles++;
        } else r[15] = pc + 2;
        cycles++;
        continue;
      } else if (top === 0b11100) {
        r[15] = pc + 4 + (((op & 0x7ff) << 21) >> 20);
        cycles += 2;
        continue;
      } else if (op === 0xbf00) {
        // NOP
      } else break;
      r[15] = pc + 2;
      cycles++;
    }
    if (cycles === 0) return false;
    clock.tick(cycles * this.cycleNanos);
    return true;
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

/** Starts an emulated chip; `pico.ts` calls this once the emulator has been loaded. */
export const createPico = (program: number[], start: number): Mcu => new Pico(program, start);
