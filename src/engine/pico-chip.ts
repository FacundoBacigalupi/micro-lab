import { GPIOPinState, RP2040, USBCDC } from 'rp2040js';
import { bootromB1 } from './bootrom';
import type { Stoppable } from './debugger';
import { I2cBus, i2cBits, i2cWaveform, type I2cDevice, type I2cStep } from './i2c';
import { standardBaud, type Mcu } from './mcu';
import { DIGITAL, PICO } from './pico';
import { PicoFast, type SimClock } from './pico-fast';
import { SpiBus, waveform, type SpiDevice } from './spi';

const FLASH_START = 0x10000000;

/** Where the two stubs of the flash routines write (SIO offsets the chip does not use): erase takes two stores, program three. */
/** The edge bits of a pin's interrupt status (IRQ_EDGE_LOW and IRQ_EDGE_HIGH of the library). */
const EDGES = 0b1100;

/** The opcode of `blx lr`. */
const BLX_LR = 0x47f0;

/** The flash of the board, and the unit the chip erases (a sector) and programs (a page). */
const BOARD_FLASH = 0x200000;
const SECTOR = 4096;
const PAGE = 256;

const ERASE_PORT = 0x1f0;
const PROGRAM_PORT = 0x200;

/**
 * The boot ROM, with `flash_range_erase` and `flash_range_program` (the entries 'RE' and 'RP' of its function table, at 0x237c and 0x23c4) replaced by
 * stubs that store their arguments in the SIO. The real routines drive the flash chip through the SSI, which the emulator does not model (writes to
 * it do nothing), so `EEPROM.commit()`, LittleFS and the like seemed to work and kept nothing. The Pico constructor does the work when the last
 * store arrives. The other routines (connect, exit XIP, flush, enter XIP) are left as they are: they only talk to the SSI, which accepts it.
 */
function withFlashRoutines(rom: Uint32Array): Uint32Array {
  const patched = Uint32Array.from(rom);
  const sio = 0xd0000000;
  // flash_range_erase(addr, count, ...): ldr r3, [pc, #4]; str r0, [r3]; str r1, [r3, #4]; bx lr; then the address of the port.
  patched.set([0x60184b01, 0x47706059, (sio + ERASE_PORT) >>> 0], 0x237c >> 2);
  // flash_range_program(addr, data, count): ldr r3, [pc, #8]; str r0, [r3]; str r1, [r3, #4]; str r2, [r3, #8]; bx lr; nop; then the address of the port.
  patched.set([0x60184b02, 0x609a6059, 0x46c04770, (sio + PROGRAM_PORT) >>> 0], 0x23c4 >> 2);
  return patched;
}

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
  get serial(): string {
    return this.output.length > 4000 ? this.output.slice(-4000) : this.output;
  }
  /** The text is cut back only now and then: cutting it at every character costs more than the rest of a chatty sketch. */
  private output = '';
  /** The baud rate of UART0 (`Serial1`) once the sketch set it; the USB port (`Serial`) has none, so this is 0 until then. */
  get baud(): number {
    return this.uartBaud;
  }
  private uartBaud = 0;
  private readonly usb: USBCDC;
  /** Turn off to run every instruction through the full decoder (the tests compare the two ways). */
  fast = true;
  /** The length of one cycle of the system clock: 8 ns at 125 MHz at first, and whatever the program sets (the usual sketch asks for 200 MHz). */
  private cycleNanos: number;
  /**
   * The last 4 kB of the 2 MB of flash, where arduino-pico keeps `EEPROM.commit()` (the board's `FS` size is 0): the board keeps it when it is given
   * another program, as the flash of the chip does (the simulator copies it over, as it does for the EEPROM of the Uno).
   */
  get eeprom(): Uint8Array {
    return this.chip.flash.subarray(0x200000 - 4096, 0x200000);
  }

  /**
   * What `flash_range_erase` does: the chip erases whole 4 kB sectors, and the routine walks from `offset` in steps of a sector until `count` bytes are
   * covered. The chip ignores the low bits of the address, so a start inside a sector erases that sector (not the next one), and a count that is not a
   * multiple of a sector still takes the sector it ends in. The board has 2 MB: what is beyond it is not there and is left alone.
   */
  private eraseFlash(offset: number, count: number): void {
    const flash = this.chip.flash;
    const first = offset - (offset % SECTOR);
    const sectors = Math.ceil(count / SECTOR);
    const end = Math.min(BOARD_FLASH, first + sectors * SECTOR);
    if (first >= BOARD_FLASH || sectors <= 0) return;
    flash.fill(0xff, first, end);
    this.fastPath.invalidate(FLASH_START + first, end - first);
  }

  /**
   * What `flash_range_program` does: bytes from the RAM at `from` go to the flash at `offset`, a page of 256 at a time; a program can only clear bits, as
   * on the chip, and a page that starts inside a page wraps round within it. What is beyond the 2 MB of the board is not there.
   */
  private programFlash(offset: number, from: number, count: number): void {
    const flash = this.chip.flash;
    let touched = false;
    for (let i = 0; i < count; i++) {
      const at = offset + i;
      // The chip keeps the page of the address and wraps inside it: the bytes after the end of the page land at its start.
      const target = i % PAGE >= PAGE - (offset % PAGE) ? at - PAGE : at;
      if (target >= BOARD_FLASH) continue;
      flash[target] &= this.chip.readUint8((from + i) >>> 0);
      touched = true;
    }
    if (touched) this.fastPath.invalidate(FLASH_START + offset, count);
  }

  /** What a debugger stops the chip with. */
  get core(): Stoppable {
    return this.fastPath;
  }

  /** The fast path for the simple instructions of a busy loop. */
  private readonly fastPath: PicoFast;

  constructor(
    program: number[],
    private readonly start: number,
  ) {
    this.chip = new RP2040();
    // The emulator reports every register it does not model, which is most of them and not useful here.
    this.chip.logger = { debug() {}, info() {}, warn() {}, error() {} };
    this.chip.loadBootrom(withFlashRoutines(bootromB1));
    this.clock = this.chip.clock as unknown as SimClock;
    this.cycleNanos = 1e9 / this.chip.clkSys;
    this.chip.addClockListener((hz) => (this.cycleNanos = this.fastPath.cycleNanos = 1e9 / hz));
    // The last argument (`quietUart`): the byte callback of the UART below only appends to a string, so a data write that goes to it directly gives
    // what the library does. It is a speed gain only: with it off the results are the same (tests/pico-io.test.ts compares both).
    this.fastPath = new PicoFast(this.chip, this.clock, program.length * 4, this.cycleNanos, true);
    const flash = this.chip.flash;
    const image = new DataView(flash.buffer, flash.byteOffset, flash.byteLength);
    program.forEach((word, i) => {
      if (i * 4 + 3 < flash.length) image.setUint32(i * 4, word >>> 0, true);
    });
    // The vector that an exception loads has the Thumb bit set, and the library leaves it in the program counter until the handler jumps. The hardware
    // reads the program counter with its low bit clear (`mov r0, pc`, `add r0, pc`, `add pc, r1` inside a handler), so it is cleared when the exception
    // is taken: the full decoder and the fast path then agree, and agree with the chip.
    const core = this.chip.core as unknown as { exceptionEntry(number: number): void; exceptionReturn(code: number): void; registers: Uint32Array };
    const enter = core.exceptionEntry.bind(core);
    core.exceptionEntry = (number) => {
      enter(number);
      core.registers[15] &= ~1;
    };
    // The same on the way back: the return address on the stack may have its low bit set (a handler that wrote it), and the program counter has none.
    // The library would keep it, and the fast path (which only runs code at an even address) would leave for the full decoder for good.
    const leave = core.exceptionReturn.bind(core);
    core.exceptionReturn = (code) => {
      leave(code);
      core.registers[15] &= ~1;
    };
    // `blx lr` jumps to the old LR on the hardware, which reads the register before writing the return address. The library writes LR first, so the jump
    // falls through to the next instruction. This one instruction is mended here, so that the full decoder and the fast path (which does what the
    // chip does) agree. The old LR is kept as each instruction starts (and again when an exception is taken, which sets it to the exception return value).
    const decoder = core as unknown as { executeInstruction(): number; LR: number; PC: number; blTaken: (core: unknown, blx: boolean) => void; readUint16(address: number): number };
    let linkBefore = 0;
    const execute = decoder.executeInstruction.bind(decoder);
    decoder.executeInstruction = () => {
      linkBefore = decoder.LR;
      return execute();
    };
    const taken = core.exceptionEntry;
    core.exceptionEntry = (number) => {
      taken(number);
      linkBefore = decoder.LR;
    };
    decoder.blTaken = (_, blx) => {
      // The return address is the address of the instruction plus 2 (with the Thumb bit): the instruction before it is the BLX.
      if (blx && decoder.readUint16((decoder.LR & ~1) - 2) === BLX_LR) decoder.PC = linkBefore & ~1;
    };
    // The inter-core FIFO is not modelled, and the library reports every write to it as one to an invalid address. The runtime clears the sticky error
    // bits of FIFO_ST (offset 0x50, write any value) when it starts, which does nothing here and which the chip accepts: ignore it quietly.
    const sio = this.chip.sio as unknown as { writeUint32(offset: number, value: number): void };
    const writeSio = sio.writeUint32.bind(sio);
    const stored: number[] = [];
    sio.writeUint32 = (offset, value) => {
      if (offset === ERASE_PORT || offset === ERASE_PORT + 4 || (offset >= PROGRAM_PORT && offset <= PROGRAM_PORT + 8)) {
        // The arguments of a flash routine (see `withFlashRoutines`): the last store does the work.
        stored[offset] = value >>> 0;
        if (offset === ERASE_PORT + 4) this.eraseFlash(stored[ERASE_PORT], stored[ERASE_PORT + 4]);
        else if (offset === PROGRAM_PORT + 8) this.programFlash(stored[PROGRAM_PORT], stored[PROGRAM_PORT + 4], stored[PROGRAM_PORT + 8]);
      } else if (offset !== 0x50) writeSio(offset, value);
    };
    // Starts at the second stage loader, as the boot ROM would leave it.
    this.chip.core.PC = FLASH_START;
    // The I²C lines have pull-ups outside the chip, so a line nobody pulls down reads high from the start (the bit-banged probe reads SCL).
    for (const bus of PICO.i2c!) for (const { pin } of [bus.sda, bus.scl]) this.chip.gpio[pin].setInputValue(true);
    for (const pin of DIGITAL) {
      const wire = PICO.i2c!.findIndex((b) => b.sda.pin === pin || b.scl.pin === pin);
      this.chip.gpio[pin].addListener((state) => {
        // GPIO_IN reflects the pad: a pin the chip drives reads back the level it drives (and latches its own edges), whatever the circuit says.
        if (state === GPIOPinState.High || state === GPIOPinState.Low) this.setLevel(this.chip.gpio[pin], state === GPIOPinState.High);
        if (wire >= 0) this.bitBang(wire);
        this.onChange(this.time);
      });
    }
    const write = (text: string) => {
      this.output += text;
      if (this.output.length > 16000) this.output = this.output.slice(-4000);
    };
    this.chip.uart[0].onBaudRateChange = (rate) => (this.uartBaud = standardBaud(rate));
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
  /**
   * What the bit-banged master on the SIO pins of each bus has said so far. arduino-pico probes an address (`Wire.endTransmission()
   * with no bytes, used by scanners and by `begin()` of the Adafruit libraries) by driving SDA and SCL by hand, as open drain:
   * low is an output, high is an input with the pull-up. This follows the lines, collects the address and pulls SDA low for the acknowledge.
   */
  private readonly banged = [0, 1].map(() => ({ sda: 1, scl: 1, bits: -1, address: 0, ack: false }));

  private bitBang(index: number): void {
    const wire = PICO.i2c![index];
    const sda = this.chip.gpio[wire.sda.pin];
    const scl = this.chip.gpio[wire.scl.pin];
    const state = this.banged[index];
    if (sda.functionSelect !== 5 || scl.functionSelect !== 5) {
      state.sda = state.scl = 1;
      state.bits = -1;
      state.ack = false;
      return;
    }
    const level = (pin: typeof sda) => (pin.value === GPIOPinState.Low ? 0 : 1);
    const nextSda = level(sda);
    const nextScl = level(scl);
    const changedSda = nextSda !== state.sda;
    const changedScl = nextScl !== state.scl;
    state.sda = nextSda;
    state.scl = nextScl;
    if (changedSda && nextScl === 1 && !changedScl) {
      // SDA moving while SCL is high: a start (down) or a stop (up).
      state.bits = nextSda === 0 ? 0 : -1;
      state.address = 0;
    } else if (changedScl && nextScl === 1 && state.bits >= 0 && state.bits < 8) {
      state.address = (state.address << 1) | nextSda;
      state.bits++;
    } else if (changedScl && nextScl === 0 && state.bits === 8) {
      // The eighth bit is over: a device at that address pulls SDA low for the ninth.
      state.bits = 9;
      const found = this.buses[index].connect(state.address >> 1, (state.address & 1) === 0);
      this.buses[index].takeStretch();
      this.buses[index].stop();
      if (found) {
        state.ack = true;
        this.setLevel(sda, false);
      }
    } else if (changedScl && nextScl === 0 && state.bits === 9) {
      state.bits = -1;
      state.ack = false;
    }
    // Lines nobody drives are held high by the pull-ups of the bus, unless a device is acknowledging.
    if (!state.ack && sda.value !== GPIOPinState.Low) this.setLevel(sda, true);
    if (scl.value !== GPIOPinState.Low) this.setLevel(scl, true);
  }
  /** The pins that have been given a level at least once. */
  private readonly leveled = new Set<number>();

  /**
   * Gives an input pin its level. The library latches the edge bits on every call, even when the level did not change, and the simulator drives
   * every input on every circuit change, so a level that stays the same must not reach it. The first call does (it sets the level bits, which a
   * pin whose pad the program never touched has not got), but a level that did not change is no edge, so the edge bits stay as they were.
   */
  private setLevel(gpio: RP2040['gpio'][number], high: boolean): void {
    const pin = gpio as unknown as { rawInputValue: boolean; irqStatus: number };
    const first = !this.leveled.has(gpio.index);
    if (!first && pin.rawInputValue === high) return;
    this.leveled.add(gpio.index);
    const edges = pin.irqStatus & EDGES;
    const same = pin.rawInputValue === high;
    gpio.setInputValue(high);
    if (same) {
      // Back to the edges it had; the interrupt line is worked out again in case the call had raised it.
      pin.irqStatus = (pin.irqStatus & ~EDGES) | edges;
      (this.chip as unknown as { updateIOInterrupt(): void }).updateIOInterrupt();
    }
  }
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
    while (clock.nanos < end && this.fastPath.stoppedAt === null) {
      if (core.waiting) {
        // Asleep until the next timer or interrupt: jump straight to it, but not past the end of the slice.
        const toEnd = end - clock.nanos;
        // The next alarm or the end of the slice, in whole nanoseconds as when it ticked one at a time (so a fractional alarm time cannot leave the
        // clock with a rounding the two ways of running would not share).
        clock.tick(Math.max(1, Math.ceil(clock.nextAlarm ? Math.min(clock.nanosToNextAlarm, toEnd) : toEnd)));
      } else if (!(this.fast && this.fastPath.run(end)) && this.fastPath.stoppedAt === null) {
        clock.tick(this.fastPath.step() * this.cycleNanos);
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

  floating(pin: number): boolean {
    const state = this.chip.gpio[pin].value;
    return state === GPIOPinState.Input || state === GPIOPinState.InputPullUp || state === GPIOPinState.InputPullDown;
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
    // A device acknowledging a bit-banged address holds SDA low.
    const banged = PICO.i2c!.findIndex((b) => b.sda.pin === pin);
    if (banged >= 0 && this.banged[banged].ack) external = 0;
    // With nothing wired, a pull-up holds the pin high.
    // (The lines of an I²C bus have pull-ups outside the chip.)
    // A pin the chip drives reads back its own level (the pad reflects what is on it; where the circuit fights the chip, the chip wins).
    if (state === GPIOPinState.High || state === GPIOPinState.Low) {
      this.setLevel(gpio, state === GPIOPinState.High);
      return state === GPIOPinState.High ? 1 : 0;
    }
    const input = external ?? (state === GPIOPinState.InputPullUp || wire >= 0 ? 1 : 0);
    this.setLevel(gpio, input === 1);
    return input;
  }
}

/** Starts an emulated chip; `pico.ts` calls this once the emulator has been loaded. */
export const createPico = (program: number[], start: number): Mcu => new Pico(program, start);
