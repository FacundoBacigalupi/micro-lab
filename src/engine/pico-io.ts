import type { RP2040 } from 'rp2040js';

/** What the chip keeps for a peripheral that the program reaches by a word access. */
interface Page {
  readUint32(offset: number): number;
  writeUint32Atomic(offset: number, value: number, atomicType: number): void;
}

/** The parts of a pin that the library keeps private. */
interface PinInternals {
  lastValue: number;
  rawInputValue: boolean;
}

const SIO_BASE = 0xd0000000;
const IO_BANK0 = 0x40014000;
const PADS_BANK0 = 0x4001c000;
const UART0 = 0x40034000;
const UART1 = 0x40038000;
const TIMER = 0x40054000;
const GPIO_MASK = 0x3fffffff;
const SPINLOCK0 = 0x100;
const SPINLOCK31 = 0x17c;

/** The value of a pin as the library works it out (see `GPIOPin.value`), for the simple case: the SIO owns the pin and nothing is overridden. */
const LOW = 0;
const HIGH = 1;
const INPUT = 2;
const INPUT_PULL_UP = 3;
const INPUT_PULL_DOWN = 4;
const INPUT_BUS_KEEPER = 5;

/**
 * Lean versions of the accesses a sketch makes all the time: the SIO (the pins, the spin locks), the control and pad registers of the pins and
 * the UART data and flags. They change exactly what the library's own code changes (the same fields of the same objects, in the same order,
 * with the same calls to the pin listeners and the interrupts), only without the lookups, the atomic aliases, the temporary objects and the
 * checks of a pin that has not changed. Anything they do not know goes on to the library, so its state stays the one source of truth.
 * `tests/pico-io.test.ts` runs both on random accesses and compares everything one can see.
 */
export class PicoIo {
  private readonly sio: RP2040['sio'];
  private readonly gpio: RP2040['gpio'];
  private readonly uart: RP2040['uart'];
  private readonly clock: RP2040['clock'];
  /** The peripheral of each 16 KB page of the 0x4... addresses, found once (null where there is none). */
  private readonly pages: (Page | null | undefined)[] = new Array(0x10000).fill(undefined);

  constructor(
    private readonly chip: RP2040,
    /** Where a store that is not for the SIO or a peripheral goes (the chip's own method, past the checks for the program). */
    private readonly writeMemory: (address: number, value: number) => void,
    /** Whether the byte callbacks of the UARTs leave the clock and the pins alone, so that a byte written to the data register can go without bringing the clock up to date. */
    private readonly quietUart = false,
  ) {
    this.sio = chip.sio;
    this.gpio = chip.gpio;
    this.uart = chip.uart;
    this.clock = chip.clock;
  }

  /** The page of the library that owns `address`, as the chip finds it (it looks in a table of far apart numbers, the slowest part of an access). */
  private page(address: number): Page | null {
    const index = (address >>> 14) & 0xffff;
    let peripheral = this.pages[index];
    if (peripheral === undefined) peripheral = this.pages[index] = (this.chip as unknown as { findPeripheral(address: number): Page | undefined }).findPeripheral(address) ?? null;
    return peripheral;
  }

  /**
   * Whether setting a pin's registers to these values leaves the state its listeners were last told (`refresh` would not call
   * `checkForUpdates`): the SIO drives the pin or the pad pulls it, and nothing is overridden.
   */
  private still(pin: RP2040['gpio'][number], ctrl: number, pad: number, value: number, enable: number): boolean {
    if ((ctrl & 0x331f) !== 5) return false;
    const bit = 1 << pin.index;
    let state: number;
    if (enable & bit) state = value & bit ? HIGH : LOW;
    else state = pad & 4 ? (pad & 8 ? INPUT_BUS_KEEPER : INPUT_PULL_DOWN) : pad & 8 ? INPUT_PULL_UP : INPUT;
    return state === (pin as unknown as PinInternals).lastValue;
  }

  /**
   * A load of a word that nothing outside the chip's registers can see: it does not look at the clock and cannot call a listener. Returns
   * NaN, having changed nothing, when it is not one of those (the caller brings the clock up to date first and uses `read`).
   */
  quietRead(address: number): number {
    // Nothing in the SIO looks at the clock (the divider, the spin locks, the pin registers and the rest are plain fields).
    if (address >>> 28 === 0xd) return this.readSio(address - SIO_BASE);
    if ((address & 0x3000) !== 0) return NaN;
    const offset = address & 0xfff;
    switch (address & 0xffffc000) {
      case IO_BANK0:
        if (offset <= 0xec && (offset & 3) === 0) {
          const pin = this.gpio[offset >>> 3];
          return offset & 4 ? pin.ctrl : pin.status;
        }
        break;
      case PADS_BANK0:
        if (offset >= 4 && offset <= 0x78 && (offset & 3) === 0) return this.gpio[(offset - 4) >>> 2].padValue;
        break;
      case UART0:
        if (offset === 0x18) return this.uart[0].flags;
        break;
      case UART1:
        if (offset === 0x18) return this.uart[1].flags;
        break;
    }
    return NaN;
  }

  /**
   * A store of a word that nothing outside the chip's registers can see: no listener is called, no interrupt is raised and the clock is not
   * looked at (a register that changes nothing a pin shows, a lock released). Returns false, having changed nothing, when it is not one of those
   * (the caller brings the clock up to date first and uses `write`).
   */
  quietWrite(address: number, value: number): boolean {
    const sio = this.sio;
    if (address >>> 28 === 0xd) {
      const offset = address - SIO_BASE;
      if (offset >= SPINLOCK0 && offset <= SPINLOCK31) {
        if ((offset & 3) !== 0) return false;
        sio.spinLock &= ~(1 << ((offset - SPINLOCK0) >> 2));
        return true;
      }
      if (offset < 0x10 || offset > 0x2c) {
        // The divider and the rest of the SIO never reach a pin (the QSPI pins, which are not in the list the program can see, have no listeners).
        this.writeOther(sio, offset, value);
        return true;
      }
      let out = sio.gpioValue;
      let enable = sio.gpioOutputEnable;
      switch (offset) {
        case 0x10:
          out = value & GPIO_MASK;
          break;
        case 0x14:
          out |= value & GPIO_MASK;
          break;
        case 0x18:
          out &= ~value;
          break;
        case 0x1c:
          out ^= value & GPIO_MASK;
          break;
        case 0x20:
          enable = value & GPIO_MASK;
          break;
        case 0x24:
          enable |= value & GPIO_MASK;
          break;
        case 0x28:
          enable &= ~value;
          break;
        case 0x2c:
          enable ^= value & GPIO_MASK;
          break;
        default:
          return false;
      }
      let changed = ((sio.gpioValue ^ out) | (sio.gpioOutputEnable ^ enable)) & GPIO_MASK;
      const gpio = this.gpio;
      while (changed !== 0) {
        const bit = changed & -changed;
        changed ^= bit;
        const pin = gpio[31 - Math.clz32(bit)];
        if (!this.still(pin, pin.ctrl, pin.padValue, out, enable)) return false;
      }
      sio.gpioValue = out;
      sio.gpioOutputEnable = enable;
      return true;
    }
    const offset = address & 0xfff;
    const type = (address & 0x3000) >> 12;
    switch (address & 0xffffc000) {
      case UART0:
      case UART1:
        // The byte goes to the callback; when the program that set it does not look at the clock or the pins (`quietUart`), nothing else happens.
        if (this.quietUart && offset === 0 && type === 0) {
          this.uart[(address & 0xffffc000) === UART0 ? 0 : 1].onByte?.(value & 0xff);
          return true;
        }
        break;
      case IO_BANK0:
        if (offset <= 0xec && (offset & 3) === 0 && offset & 4) {
          const pin = this.gpio[offset >>> 3];
          const ctrl = type === 0 ? value : atomic(pin.ctrl, type, value);
          if (!this.still(pin, ctrl, pin.padValue, sio.gpioValue, sio.gpioOutputEnable)) return false;
          pin.ctrl = ctrl;
          return true;
        }
        break;
      case PADS_BANK0:
        if (offset >= 4 && offset <= 0x78 && (offset & 3) === 0) {
          const pin = this.gpio[(offset - 4) >>> 2];
          const pad = type === 0 ? value : atomic(pin.padValue, type, value);
          if (((pin.padValue ^ pad) & 0x40) !== 0 || !this.still(pin, pin.ctrl, pad, sio.gpioValue, sio.gpioOutputEnable)) return false;
          pin.padValue = pad;
          return true;
        }
        break;
    }
    return false;
  }

  /** A load of a word. */
  read(address: number): number {
    if (address >>> 28 === 0xd) return this.readSio(address - SIO_BASE);
    const base = address & 0xffffc000;
    // The registers of the pins and the UART flags and data; the alias addresses (bits 12 and 13) read as the library says, which is not much.
    if ((address & 0x3000) === 0) {
      const offset = address & 0xfff;
      switch (base) {
        case IO_BANK0:
          if (offset <= 0xec && (offset & 3) === 0) {
            const pin = this.gpio[offset >>> 3];
            return offset & 4 ? pin.ctrl : pin.status;
          }
          break;
        case PADS_BANK0:
          if (offset >= 4 && offset <= 0x78 && (offset & 3) === 0) return this.gpio[(offset - 4) >>> 2].padValue;
          break;
        case UART0:
          if (offset === 0x18) return this.uart[0].flags;
          break;
        case UART1:
          if (offset === 0x18) return this.uart[1].flags;
          break;
        case TIMER:
          switch (offset) {
            case 0x28: // TIMERAWL
              return (this.clock.nanos / 1000) >>> 0;
            case 0x24: // TIMERAWH
              return Math.floor(this.clock.nanos / 1000 / 2 ** 32);
          }
          break;
      }
    }
    const peripheral = this.page(address);
    if (peripheral !== null) return peripheral.readUint32(address & 0x3fff);
    return this.chip.readUint32(address);
  }

  /** A store of a word. */
  write(address: number, value: number): void {
    if (address >>> 28 === 0xd) {
      this.writeSio(address - SIO_BASE, value);
      return;
    }
    const base = address & 0xffffc000;
    const type = (address & 0x3000) >> 12;
    const offset = address & 0xfff;
    switch (base) {
      case IO_BANK0:
        if (offset <= 0xec && (offset & 3) === 0) {
          // Only the control register is written (the status of a pin is read-only); the alias changes bits of what is there.
          if (offset & 4) {
            const pin = this.gpio[offset >>> 3];
            pin.ctrl = type === 0 ? value : atomic(pin.ctrl, type, value);
            this.refresh(pin);
          }
          return;
        }
        break;
      case PADS_BANK0:
        if (offset >= 4 && offset <= 0x78 && (offset & 3) === 0) {
          const pin = this.gpio[(offset - 4) >>> 2];
          const wasEnabled = pin.padValue & 0x40;
          pin.padValue = type === 0 ? value : atomic(pin.padValue, type, value);
          this.refresh(pin);
          if (wasEnabled !== (pin.padValue & 0x40)) pin.refreshInput();
          return;
        }
        break;
      case UART0:
      case UART1:
        // The data register just hands the byte on (through an alias the library reads it first, which pulls a byte, so that goes its way).
        if (offset === 0 && type === 0) {
          this.uart[base === UART0 ? 0 : 1].onByte?.(value & 0xff);
          return;
        }
        break;
    }
    const peripheral = this.page(address);
    if (peripheral !== null) peripheral.writeUint32Atomic(offset, value, type);
    else this.writeMemory(address, value);
  }

  /**
   * Tells the listeners of a pin that its state may have changed, as `GPIOPin.checkForUpdates` does, but without working the state out
   * through the chain of getters when the answer is easy: the SIO drives the pin and nothing is overridden.
   */
  private refresh(pin: RP2040['gpio'][number]): void {
    const ctrl = pin.ctrl;
    if ((ctrl & 0x331f) !== 5) {
      pin.checkForUpdates();
      return;
    }
    const bit = 1 << pin.index;
    let state: number;
    if (this.sio.gpioOutputEnable & bit) state = this.sio.gpioValue & bit ? HIGH : LOW;
    else {
      const pad = pin.padValue;
      state = pad & 4 ? (pad & 8 ? INPUT_BUS_KEEPER : INPUT_PULL_DOWN) : pad & 8 ? INPUT_PULL_UP : INPUT;
    }
    if (state !== (pin as unknown as PinInternals).lastValue) pin.checkForUpdates();
  }

  private readSio(offset: number): number {
    const sio = this.sio;
    switch (offset) {
      case 0x004: {
        // GPIO_IN: the pins the program may see (the input enable of the pad and the override of the input apply).
        let result = 0;
        const gpio = this.gpio;
        for (let i = 0; i < gpio.length; i++) {
          const pin = gpio[i];
          const over = (pin.ctrl >> 16) & 3;
          if (over === 0 ? (pin as unknown as PinInternals).rawInputValue && pin.padValue & 0x40 : over === 1 ? !((pin as unknown as PinInternals).rawInputValue && pin.padValue & 0x40) : over === 3) result |= 1 << i;
        }
        return result;
      }
      case 0x010:
        return sio.gpioValue;
      case 0x020:
        return sio.gpioOutputEnable;
      case 0x014:
      case 0x018:
      case 0x01c:
      case 0x024:
      case 0x028:
      case 0x02c:
        return 0;
      case 0x000:
        return 0;
    }
    if (offset >= SPINLOCK0 && offset <= SPINLOCK31 && (offset & 3) === 0) {
      const mask = 1 << ((offset - SPINLOCK0) >> 2);
      if (sio.spinLock & mask) return 0;
      sio.spinLock |= mask;
      return mask;
    }
    // The hardware divider (what a sketch uses to print a number): the registers are plain fields.
    switch (offset) {
      case 0x60:
      case 0x68:
        return sio.divDividend;
      case 0x64:
      case 0x6c:
        return sio.divDivisor;
      case 0x70:
        sio.divCSR &= ~0b10;
        return sio.divQuotient;
      case 0x74:
        return sio.divRemainder;
      case 0x78:
        return sio.divCSR;
    }
    return sio.readUint32(offset);
  }

  /** A store to the SIO that is not a pin output (nothing the pins can see): the divider here, anything else to the library. */
  private writeOther(sio: RP2040['sio'], offset: number, value: number): void {
    switch (offset) {
      case 0x60:
      case 0x68:
        sio.divDividend = value;
        sio.updateHardwareDivider(offset === 0x68);
        return;
      case 0x64:
      case 0x6c:
        sio.divDivisor = value;
        sio.updateHardwareDivider(offset === 0x6c);
        return;
      case 0x50:
        // FIFO_ST: the boot code of the arduino-pico core writes it to clear the sticky flags of the inter-core FIFO, which the library does not have (it would print a warning).
        return;
    }
    sio.writeUint32(offset, value);
  }

  private writeSio(offset: number, value: number): void {
    const sio = this.sio;
    if (offset >= SPINLOCK0 && offset <= SPINLOCK31) {
      if ((offset & 3) === 0) sio.spinLock &= ~(1 << ((offset - SPINLOCK0) >> 2));
      else sio.writeUint32(offset, value);
      return;
    }
    if (offset < 0x10 || offset > 0x2c) {
      this.writeOther(sio, offset, value);
      return;
    }
    const out = sio.gpioValue;
    const enable = sio.gpioOutputEnable;
    switch (offset) {
      case 0x10:
        sio.gpioValue = value & GPIO_MASK;
        break;
      case 0x14:
        sio.gpioValue |= value & GPIO_MASK;
        break;
      case 0x18:
        sio.gpioValue &= ~value;
        break;
      case 0x1c:
        sio.gpioValue ^= value & GPIO_MASK;
        break;
      case 0x20:
        sio.gpioOutputEnable = value & GPIO_MASK;
        break;
      case 0x24:
        sio.gpioOutputEnable |= value & GPIO_MASK;
        break;
      case 0x28:
        sio.gpioOutputEnable &= ~value;
        break;
      case 0x2c:
        sio.gpioOutputEnable ^= value & GPIO_MASK;
        break;
      default:
        // 0x30 to 0x4c are the QSPI pins and the rest between is not known: the library has its own way.
        sio.writeUint32(offset, value);
        return;
    }
    let changed = ((sio.gpioValue ^ out) | (sio.gpioOutputEnable ^ enable)) & GPIO_MASK;
    const gpio = this.gpio;
    while (changed !== 0) {
      const bit = changed & -changed;
      changed ^= bit;
      this.refresh(gpio[31 - Math.clz32(bit)]);
    }
  }
}

/** What the library does to a register written through an alias: bit 12 toggles, bit 13 sets and both clear. */
function atomic(current: number, type: number, value: number): number {
  return type === 1 ? current ^ value : type === 2 ? current | value : current & ~value;
}
