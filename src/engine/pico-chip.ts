import { GPIOPinState, RP2040, USBCDC } from 'rp2040js';
import { bootromB1 } from './bootrom';
import { I2cBus, i2cBits, i2cWaveform, type I2cDevice, type I2cStep } from './i2c';
import { standardBaud, type Mcu } from './mcu';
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
const RAM_START = 0x20000000;
/** The flags of the core that the arithmetic sets. */
interface Flags {
  N: boolean;
  Z: boolean;
  C: boolean;
  V: boolean;
}

/** a + b with the four flags, the same result as the library's `addUpdateFlags` (without a carry in) but with plain integer arithmetic. */
function addFlags(core: Flags, a: number, b: number): number {
  const sum = a + b;
  const result = sum >>> 0;
  core.N = result > 0x7fffffff;
  core.Z = result === 0;
  core.C = sum > 0xffffffff;
  core.V = ((a ^ result) & (b ^ result) & 0x80000000) !== 0;
  return result;
}

/** a - b with the four flags, as the library's `substractUpdateFlags` (without a borrow in). */
function subFlags(core: Flags, a: number, b: number): number {
  const result = (a - b) >>> 0;
  core.N = result > 0x7fffffff;
  core.Z = result === 0;
  core.C = a >= b;
  core.V = ((a ^ b) & (a ^ result) & 0x80000000) !== 0;
  return result;
}

/** The kind of access of the loads and stores with a register offset, by bits 11-9 of the instruction. */
const MEMORY_KINDS = [1, 2, 3, 7, 4, 5, 6, 8];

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
  /** The registers and the memory the fast path reads and writes, as typed arrays over the chip's own buffers (little-endian host; the accesses it makes are aligned). */
  private readonly burstState: { registers: Uint32Array; flash16: Uint16Array; flash32: Uint32Array; ram8: Uint8Array; ram16: Uint16Array; ram32: Uint32Array; ram: DataView; flash: DataView };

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
    const { sram, flash: flashBytes } = this.chip;
    this.burstState = {
      registers: this.chip.core.registers,
      flash16: this.chip.flash16,
      flash32: new Uint32Array(flashBytes.buffer, flashBytes.byteOffset, flashBytes.byteLength >> 2),
      ram8: sram,
      ram16: new Uint16Array(sram.buffer, sram.byteOffset, sram.byteLength >> 1),
      ram32: new Uint32Array(sram.buffer, sram.byteOffset, sram.byteLength >> 2),
      ram: this.chip.sramView,
      flash: this.chip.flashView,
    };
    const flash = this.chip.flash;
    program.forEach((word, i) => {
      if (i * 4 + 3 < flash.length) new DataView(flash.buffer, flash.byteOffset).setUint32(i * 4, word >>> 0, true);
    });
    // Starts at the second stage loader, as the boot ROM would leave it.
    this.chip.core.PC = FLASH_START;
    // The I²C lines have pull-ups outside the chip, so a line nobody pulls down reads high from the start (the bit-banged probe reads SCL).
    for (const bus of PICO.i2c!) for (const { pin } of [bus.sda, bus.scl]) this.chip.gpio[pin].setInputValue(true);
    for (const pin of DIGITAL) {
      const wire = PICO.i2c!.findIndex((b) => b.sda.pin === pin || b.scl.pin === pin);
      this.chip.gpio[pin].addListener(() => {
        if (wire >= 0) this.bitBang(wire);
        this.onChange(this.time);
      });
    }
    const write = (text: string) => {
      this.serial = (this.serial + text).slice(-4000);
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
        sda.setInputValue(false);
      }
    } else if (changedScl && nextScl === 0 && state.bits === 9) {
      state.bits = -1;
      state.ack = false;
    }
    // Lines nobody drives are held high by the pull-ups of the bus, unless a device is acknowledging.
    if (!state.ack && sda.value !== GPIOPinState.Low) sda.setInputValue(true);
    if (scl.value !== GPIOPinState.Low) scl.setInputValue(true);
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
    while (clock.nanos < end) {
      if (core.waiting) {
        // Asleep until the next timer or interrupt: jump straight to it, but not past the end of the slice.
        clock.tick(Math.max(1, Math.min(clock.nanosToNextAlarm, end - clock.nanos)));
      } else if (!(this.fast && this.burst(end))) {
        clock.tick(core.executeInstruction() * this.cycleNanos);
      }
    }
  }

  /** The words, halfwords and bytes of the flash and of the RAM that the fast path may read; -1 sends the access the long way (anything else, or misaligned). */
  private read32(a: number): number {
    a >>>= 0;
    if (a & 3) return -1;
    const { ram, flash } = this.burstState;
    if (a >= RAM_START) return a - RAM_START + 3 < ram.byteLength ? ram.getUint32(a - RAM_START, true) : -1;
    return a >= FLASH_START && a - FLASH_START + 3 < flash.byteLength ? flash.getUint32(a - FLASH_START, true) : -1;
  }

  /** Stores only go to the RAM here: the flash, the peripherals and the SIO have effects of their own. Returns whether it was done. */
  private write(a: number, size: 1 | 2 | 4, value: number): boolean {
    a >>>= 0;
    const { ram } = this.burstState;
    if (a < RAM_START || a - RAM_START + size > ram.byteLength || (a & (size - 1)) !== 0) return false;
    if (size === 4) ram.setUint32(a - RAM_START, value, true);
    else if (size === 2) ram.setUint16(a - RAM_START, value, true);
    else ram.setUint8(a - RAM_START, value);
    return true;
  }

  /**
   * Runs the simple instructions of a busy loop (moves, arithmetic, logic, shifts, compares, branches, and loads and stores of the
   * RAM and the flash, with the stack) without going through the full decoder or the clock. It stops before an instruction it does
   * not know or that touches anything but the flash and the RAM (the peripherals and the SIO have effects), an interrupt, or the time
   * of the next alarm or the end of the slice, so the result is the same as running every instruction by itself, flags and cycles
   * included. Returns whether it ran any.
   */
  private burst(end: number): boolean {
    const { core } = this.chip;
    // Private in the library's types, but the same code the full decoder uses, so the flags come out the same.
    const alu = core as unknown as {
      addUpdateFlags(a: number, b: number, carry?: number): number;
      substractUpdateFlags(a: number, b: number, borrow?: number): number;
    };
    const { registers: r, flash16, flash32, ram8, ram16, ram32 } = this.burstState;
    const clock = this.clock;
    const ramBytes = ram8.length;
    const limit = Math.min(end, clock.nextAlarm ? clock.nextAlarm.nanos : Infinity);
    // The instructions run while the time is before the limit: counted in cycles, so the loop does no multiplication.
    let budget = (limit - clock.nanos) / this.cycleNanos;
    let cycles = 0;
    while (!core.interruptsUpdated && cycles < budget) {
      const pc = r[15];
      // Only the flash is fetched here; anywhere else (RAM, the boot ROM) goes the long way.
      if (pc < FLASH_START || (pc & 1) !== 0 || pc - FLASH_START >= flash16.length * 2) break;
      const op = flash16[(pc - FLASH_START) >> 1];
      let extra = 0;
      // The loads and stores are done once after the switch: the code of the switch stays smaller.
      let memKind = 0; // 1..3: store word, halfword, byte; 4..8: load word, halfword, byte, signed byte, signed halfword
      let memAddress = 0;
      let memReg = 0;
      switch (op >> 11) {
        case 0b00000: {
          // LSLS Rd, Rm, #imm5
          const imm5 = (op >> 6) & 0x1f;
          const input = r[(op >> 3) & 7];
          const result = input << imm5;
          r[op & 7] = result;
          core.N = !!(result & 0x80000000);
          core.Z = result === 0;
          core.C = imm5 ? !!(input & (1 << (32 - imm5))) : core.C;
          break;
        }
        case 0b00001: {
          // LSRS Rd, Rm, #imm5
          const imm5 = (op >> 6) & 0x1f;
          const input = r[(op >> 3) & 7];
          const result = imm5 ? input >>> imm5 : 0;
          r[op & 7] = result;
          core.N = !!(result & 0x80000000);
          core.Z = result === 0;
          core.C = !!((input >>> (imm5 ? imm5 - 1 : 31)) & 0x1);
          break;
        }
        case 0b00010: {
          // ASRS Rd, Rm, #imm5
          const imm5 = (op >> 6) & 0x1f;
          const input = r[(op >> 3) & 7];
          const shift = imm5 ? imm5 : 32;
          const result = shift < 32 ? input >> shift : (input & 0x80000000) >> 31;
          r[op & 7] = result;
          core.N = !!(result & 0x80000000);
          core.Z = (result & 0xffffffff) === 0;
          core.C = input & (1 << (shift - 1)) ? true : false;
          break;
        }
        case 0b00011:
          switch (op >> 9) {
            case 0b0001100:
              r[op & 7] = addFlags(core, r[(op >> 3) & 7], r[(op >> 6) & 7]);
              break;
            case 0b0001101:
              r[op & 7] = subFlags(core, r[(op >> 3) & 7], r[(op >> 6) & 7]);
              break;
            case 0b0001110:
              r[op & 7] = addFlags(core, r[(op >> 3) & 7], (op >> 6) & 7);
              break;
            default:
              r[op & 7] = subFlags(core, r[(op >> 3) & 7], (op >> 6) & 7);
          }
          break;
        case 0b00100:
          // MOVS Rd, #imm8
          r[(op >> 8) & 7] = op & 0xff;
          core.N = false;
          core.Z = (op & 0xff) === 0;
          break;
        case 0b00101:
          subFlags(core, r[(op >> 8) & 7], op & 0xff);
          break;
        case 0b00110:
          r[(op >> 8) & 7] = addFlags(core, r[(op >> 8) & 7], op & 0xff);
          break;
        case 0b00111:
          r[(op >> 8) & 7] = subFlags(core, r[(op >> 8) & 7], op & 0xff);
          break;
        case 0b01000: {
          if (!(op & 0x400)) {
            // The register-to-register group: `and`, `eor`, shifts, `adc`, `sbc`, `ror`, `tst`, `rsb`, `cmp`, `cmn`, `orr`, `mul`, `bic`, `mvn`.
            const rm = (op >> 3) & 7;
            const rd = op & 7;
            let result: number;
            switch ((op >> 6) & 0xf) {
              case 0: // ANDS
                result = r[rd] & r[rm];
                r[rd] = result;
                core.N = !!(result & 0x80000000);
                core.Z = (result & 0xffffffff) === 0;
                break;
              case 1: // EORS
                result = r[rm] ^ r[rd];
                r[rd] = result;
                core.N = !!(result & 0x80000000);
                core.Z = result === 0;
                break;
              case 2: {
                // LSLS Rdn, Rm
                const input = r[rd];
                const count = r[rm] & 0xff;
                result = count >= 32 ? 0 : input << count;
                r[rd] = result;
                core.N = !!(result & 0x80000000);
                core.Z = result === 0;
                core.C = count ? count <= 32 && !!(input & (1 << (32 - count))) : core.C;
                break;
              }
              case 3: {
                // LSRS Rdn, Rm
                const count = r[rm] & 0xff;
                const input = r[rd];
                result = count < 32 ? input >>> count : 0;
                r[rd] = result;
                core.N = !!(result & 0x80000000);
                core.Z = result === 0;
                core.C = count ? count <= 32 && !!((input >>> (count - 1)) & 0x1) : core.C;
                break;
              }
              case 4: {
                // ASRS Rdn, Rm
                const input = r[rd];
                const count = (r[rm] & 0xff) < 32 ? r[rm] & 0xff : 32;
                result = count < 32 ? input >> count : (input & 0x80000000) >> 31;
                r[rd] = result;
                core.N = !!(result & 0x80000000);
                core.Z = (result & 0xffffffff) === 0;
                core.C = count ? !!(input & (1 << (count - 1))) : core.C;
                break;
              }
              case 5: // ADCS
                r[rd] = alu.addUpdateFlags(r[rd], r[rm], core.C ? 1 : 0);
                break;
              case 6: // SBCS
                r[rd] = alu.substractUpdateFlags(r[rd], r[rm], core.C ? 0 : 1);
                break;
              case 7: {
                // RORS
                const input = r[rd];
                const count = r[rm] & 0xff;
                const shift = count % 32;
                result = (input >>> shift) | (input << (32 - shift));
                r[rd] = result;
                core.N = !!(result & 0x80000000);
                core.Z = result === 0;
                core.C = count ? !!(result & 0x80000000) : core.C;
                break;
              }
              case 8: // TST
                result = r[rd] & r[rm];
                core.N = !!(result & 0x80000000);
                core.Z = result === 0;
                break;
              case 9: // RSBS Rd, Rm, #0
                r[rd] = subFlags(core, 0, r[rm]);
                break;
              case 10: // CMP
                subFlags(core, r[rd], r[rm]);
                break;
              case 11: // CMN
                addFlags(core, r[rd], r[rm]);
                break;
              case 12: // ORRS
                result = r[rd] | r[rm];
                r[rd] = result;
                core.N = !!(result & 0x80000000);
                core.Z = (result & 0xffffffff) === 0;
                break;
              case 13: // MULS
                result = Math.imul(r[rm], r[rd]);
                r[rd] = result;
                core.N = !!(result & 0x80000000);
                core.Z = (result & 0xffffffff) === 0;
                break;
              case 14: // BICS
                result = r[rd] &= ~r[rm];
                core.N = !!(result & 0x80000000);
                core.Z = result === 0;
                break;
              default: // MVNS
                result = ~r[rm];
                r[rd] = result;
                core.N = !!(result & 0x80000000);
                core.Z = result === 0;
            }
            break;
          }
          // The high registers: ADD, CMP and MOV (not BX or BLX, and not the program counter as a source or a target).
          const rm = (op >> 3) & 0xf;
          const rdn = ((op & 0x80) >> 4) | (op & 7);
          const kind = (op >> 8) & 3;
          if (kind === 3) {
            // BX Rm and BLX Rm (bit 7 set: with the link). Not the program counter, and not an exception return (0xfffffff9 and the like).
            const target = r[(op >> 3) & 0xf];
            if (((op >> 3) & 0xf) === 15 || target >>> 28 === 0xf || (op & 7) !== 0) return this.finishBurst(cycles);
            if (op & 0x80) r[14] = (pc + 2) | 1;
            r[15] = target & ~1;
            cycles += 2;
            continue;
          }
          if (rm === 15 || rdn === 15) return this.finishBurst(cycles);
          if (kind === 0) {
            const result = r[rdn] + r[rm];
            r[rdn] = rdn === 13 ? result & ~0x3 : result;
          } else if (kind === 1) subFlags(core, r[rdn], r[rm]);
          else r[rdn] = rdn === 13 ? r[rm] & ~3 : r[rm];
          break;
        }
        case 0b01001:
          // LDR Rt, [pc, #imm8]
          memKind = 4;
          memAddress = ((pc + 4) & 0xfffffffc) + ((op & 0xff) << 2);
          memReg = (op >> 8) & 7;
          break;
        case 0b01010:
        case 0b01011:
          // Loads and stores with a register offset: store word, halfword, byte, load signed byte, word, halfword, byte, signed halfword.
          memKind = MEMORY_KINDS[(op >> 9) & 7];
          memAddress = r[(op >> 3) & 7] + r[(op >> 6) & 7];
          memReg = op & 7;
          break;
        case 0b01100: // STR Rt, [Rn, #imm5 * 4]
          memKind = 1;
          memAddress = r[(op >> 3) & 7] + (((op >> 6) & 0x1f) << 2);
          memReg = op & 7;
          break;
        case 0b01101: // LDR Rt, [Rn, #imm5 * 4]
          memKind = 4;
          memAddress = r[(op >> 3) & 7] + (((op >> 6) & 0x1f) << 2);
          memReg = op & 7;
          break;
        case 0b01110: // STRB Rt, [Rn, #imm5]
          memKind = 3;
          memAddress = r[(op >> 3) & 7] + ((op >> 6) & 0x1f);
          memReg = op & 7;
          break;
        case 0b01111: // LDRB Rt, [Rn, #imm5]
          memKind = 6;
          memAddress = r[(op >> 3) & 7] + ((op >> 6) & 0x1f);
          memReg = op & 7;
          break;
        case 0b10000: // STRH Rt, [Rn, #imm5 * 2]
          memKind = 2;
          memAddress = r[(op >> 3) & 7] + (((op >> 6) & 0x1f) << 1);
          memReg = op & 7;
          break;
        case 0b10001: // LDRH Rt, [Rn, #imm5 * 2]
          memKind = 5;
          memAddress = r[(op >> 3) & 7] + (((op >> 6) & 0x1f) << 1);
          memReg = op & 7;
          break;
        case 0b10010: // STR Rt, [sp, #imm8 * 4]
          memKind = 1;
          memAddress = r[13] + ((op & 0xff) << 2);
          memReg = (op >> 8) & 7;
          break;
        case 0b10011: // LDR Rt, [sp, #imm8 * 4]
          memKind = 4;
          memAddress = r[13] + ((op & 0xff) << 2);
          memReg = (op >> 8) & 7;
          break;
        case 0b10100: // ADR Rd, label
          r[(op >> 8) & 7] = (pc & 0xfffffffc) + 4 + ((op & 0xff) << 2);
          break;
        case 0b10101: // ADD Rd, sp, #imm8 * 4
          r[(op >> 8) & 7] = r[13] + ((op & 0xff) << 2);
          break;
        case 0b10110:
        case 0b10111: {
          if (op >> 7 === 0b101100000) r[13] = (r[13] + ((op & 0x7f) << 2)) & ~0x3;
          else if (op >> 7 === 0b101100001) r[13] = (r[13] - ((op & 0x7f) << 2)) & ~0x3;
          else if (op >> 6 === 0b1011001000) r[op & 7] = (r[(op >> 3) & 7] << 16) >> 16;
          else if (op >> 6 === 0b1011001001) r[op & 7] = (r[(op >> 3) & 7] << 24) >> 24;
          else if (op >> 6 === 0b1011001010) r[op & 7] = r[(op >> 3) & 7] & 0xffff;
          else if (op >> 6 === 0b1011001011) r[op & 7] = r[(op >> 3) & 7] & 0xff;
          else if (op >> 9 === 0b1011010) {
            // PUSH {registers, LR?}: one more cycle for each of the low registers.
            const low = op & 0xff;
            let count = 0;
            for (let i = 0; i < 8; i++) if (low & (1 << i)) count++;
            const words = count + ((op >> 8) & 1);
            let address = r[13] - 4 * words;
            const start = address;
            for (let i = 0; i < 8; i++) {
              if (!(low & (1 << i))) continue;
              if (!this.write(address, 4, r[i])) return this.finishBurst(cycles);
              address += 4;
            }
            if (op & 0x100 && !this.write(address, 4, r[14])) return this.finishBurst(cycles);
            r[13] = start & ~0x3;
            extra = count;
          } else if (op >> 9 === 0b1011110 && !(op & 0x100)) {
            // POP {registers}.
            const low = op & 0xff;
            let address = r[13];
            let count = 0;
            for (let i = 0; i < 8; i++) {
              if (!(low & (1 << i))) continue;
              const value = this.read32(address);
              if (value < 0) return this.finishBurst(cycles);
              r[i] = value;
              address += 4;
              count++;
            }
            r[13] = address & ~0x3;
            extra = count;
          } else if (op >> 9 === 0b1011110) {
            // POP {registers, PC}: a return. Not an exception return (the value is 0xfffffff9 and the like).
            const low = op & 0xff;
            let address = r[13];
            let count = 0;
            for (let i = 0; i < 8; i++) {
              if (!(low & (1 << i))) continue;
              const value = this.read32(address);
              if (value < 0) return this.finishBurst(cycles);
              r[i] = value;
              address += 4;
              count++;
            }
            const target = this.read32(address);
            if (target < 0 || target >>> 28 === 0xf) return this.finishBurst(cycles);
            r[13] = (address + 4) & ~0x3;
            r[15] = target & ~1;
            cycles += 3 + count;
            continue;
          } else if (op === 0xbf00) {
            // NOP
          } else return this.finishBurst(cycles);
          break;
        }
        case 0b11010:
        case 0b11011: {
          // B<cond>: a taken branch takes a second cycle (the conditions 14 and 15 are not branches).
          if (((op >> 8) & 0xf) >= 0xe) return this.finishBurst(cycles);
          if (core.checkCondition((op >> 8) & 0xf)) {
            r[15] = pc + 4 + (((op & 0xff) << 24) >> 23);
            cycles++;
          } else r[15] = pc + 2;
          cycles++;
          continue;
        }
        case 0b11100:
          r[15] = pc + 4 + (((op & 0x7ff) << 21) >> 20);
          cycles += 2;
          continue;
        case 0b11110: {
          // BL: a 32-bit instruction; the second halfword is next to this one.
          const index = ((pc - FLASH_START) >> 1) + 1;
          const op2 = index < flash16.length ? flash16[index] : 0;
          if (op2 >> 14 !== 0b11 || !(op2 & 0x1000)) return this.finishBurst(cycles);
          const s = (op >> 10) & 1;
          const i1 = 1 - (s ^ ((op2 >> 13) & 1));
          const i2 = 1 - (s ^ ((op2 >> 11) & 1));
          const offset = ((s ? 0xff : 0) << 24) | (i1 << 23) | (i2 << 22) | ((op & 0x3ff) << 12) | ((op2 & 0x7ff) << 1);
          r[14] = (pc + 4) | 1;
          r[15] = pc + 4 + offset;
          cycles += 3;
          continue;
        }
        default:
          return this.finishBurst(cycles);
      }
      if (memKind !== 0) {
        const a = memAddress >>> 0;
        const region = a >>> 28;
        // The commonest accesses first: a word of the RAM, aligned and inside it (two cycles).
        if (region === 2 && (memKind === 4 || memKind === 1)) {
          const i = a - RAM_START;
          if (!(i & 3) && i + 4 <= ramBytes) {
            if (memKind === 4) r[memReg] = ram32[i >>> 2];
            else ram32[i >>> 2] = r[memReg];
            r[15] = pc + 2;
            cycles += 2;
            continue;
          }
        }
        const store = memKind <= 3;
        const word = memKind === 1 || memKind === 4;
        const half = memKind === 2 || memKind === 5 || memKind === 8;
        let value = 0;
        let ok = false;
        if (region === 2) {
          // The RAM.
          const i = a - RAM_START;
          if (word ? !(i & 3) && i + 4 <= ram8.length : half ? !(i & 1) && i + 2 <= ram8.length : i < ram8.length) {
            ok = true;
            if (store) {
              if (word) ram32[i >>> 2] = r[memReg];
              else if (half) ram16[i >>> 1] = r[memReg];
              else ram8[i] = r[memReg];
            } else value = word ? ram32[i >>> 2] : half ? ram16[i >>> 1] : ram8[i];
          }
          extra = 1;
        } else if (region === 1 && !store) {
          // The flash (read only here).
          const i = a - FLASH_START;
          if (word ? !(i & 3) && i + 4 <= flash16.length * 2 : half ? !(i & 1) && i + 2 <= flash16.length * 2 : i < flash16.length * 2) {
            ok = true;
            value = word ? flash32[i >>> 2] : half ? flash16[i >>> 1] : (flash16[i >>> 1] >> ((i & 1) * 8)) & 0xff;
          }
          extra = 1;
        } else if ((region === 0xd || region === 0x4) && (word ? !(a & 3) : half ? !(a & 1) : true)) {
          // The SIO and the peripherals: the chip's own code does the access, at the time the instruction starts, so the clock is brought up to it first
          // (then the budget starts again, as the access may set an alarm or an interrupt). The SIO takes no extra cycle, the peripherals three or four.
          this.clock.tick(cycles * this.cycleNanos);
          cycles = 0;
          const { chip } = this;
          ok = true;
          if (store) {
            if (word) chip.writeUint32(a, r[memReg]);
            else if (half) chip.writeUint16(a, r[memReg]);
            else chip.writeUint8(a, r[memReg]);
          } else value = word ? chip.readUint32(a) : half ? chip.readUint16(a) : chip.readUint8(a);
          extra = region === 0xd ? 0 : store ? 4 : 3;
          budget = (Math.min(end, clock.nextAlarm ? clock.nextAlarm.nanos : Infinity) - clock.nanos) / this.cycleNanos;
        }
        if (!ok) return this.finishBurst(cycles);
        if (!store) r[memReg] = memKind === 7 ? (value << 24) >> 24 : memKind === 8 ? (value << 16) >> 16 : value;
      }
      r[15] = pc + 2;
      cycles += 1 + extra;
    }
    return this.finishBurst(cycles);
  }

  /** Lets the time of the instructions that the fast path ran go by; false if it ran none. */
  private finishBurst(cycles: number): boolean {
    if (cycles === 0) return false;
    this.clock.tick(cycles * this.cycleNanos);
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
    const input = external ?? (state === GPIOPinState.InputPullUp || wire >= 0 ? 1 : 0);
    gpio.setInputValue(input === 1);
    if (state === GPIOPinState.High) return 1;
    return state === GPIOPinState.Low ? 0 : input;
  }
}

/** Starts an emulated chip; `pico.ts` calls this once the emulator has been loaded. */
export const createPico = (program: number[], start: number): Mcu => new Pico(program, start);
