/** A device on an I²C bus: it answers at an address and takes the bytes written to it. */
export interface I2cDevice {
  address: number;
  /** A transaction to this device begins. */
  start(): void;
  /** Takes a byte; returns whether it acknowledges it. */
  write(byte: number): boolean;
  /** The transaction ends. */
  stop(): void;
  /** A read from this device begins (optional: devices that only listen have no reads). */
  startRead?(): void;
  /** The next byte the device sends to the controller. */
  read?(): number;
}

/**
 * The devices on the bus of one chip. The chip's controller calls this as the program talks on the bus:
 * `connect` with the address and direction, `write` or `read` for each byte and `stop`. A device that has
 * no `read` finds nobody when it is read from.
 */
export class I2cBus {
  private devices: I2cDevice[] = [];
  private current?: I2cDevice;
  private reader?: I2cDevice;

  /** Replaces the devices that are on the bus. */
  set(devices: I2cDevice[]): void {
    this.devices = devices;
    this.current = undefined;
  }

  /** Whether a device answers at `address` for this direction; selects it for the bytes that follow. */
  connect(address: number, write: boolean): boolean {
    const device = this.devices.find((d) => d.address === address);
    this.current = write ? device : undefined;
    this.reader = write || !device?.read ? undefined : device;
    this.current?.start();
    this.reader?.startRead?.();
    return !!(this.current ?? this.reader);
  }

  write(byte: number): boolean {
    return this.current?.write(byte) ?? false;
  }

  /** The next byte of the device being read; a line nobody pulls down reads as 0xff. */
  read(): number {
    return this.reader?.read?.() ?? 0xff;
  }

  stop(): void {
    this.current?.stop();
    this.current = undefined;
    this.reader = undefined;
  }
}

/** A change on the lines of an I²C bus, `at` being the moment inside the step, from 0 to 1. */
export interface I2cEdge {
  at: number;
  sda: number;
  scl: number;
}

/** One thing the controller does on the bus: a start, a byte followed by the acknowledge bit, or a stop. */
export type I2cStep = { kind: 'start' } | { kind: 'stop' } | { kind: 'byte'; value: number; ack: boolean };

/** How many bit times a step takes: a byte is eight bits and the acknowledge. */
export const i2cBits = (step: I2cStep): number => (step.kind === 'byte' ? 9 : 1);

/**
 * The lines of one step, as a logic analyzer would see them. A start pulls SDA down while SCL is high; each data bit
 * is set while SCL is low and read while it is high; the device acknowledges by pulling SDA low on the ninth bit;
 * a stop lets SDA go up while SCL is high. SCL is left low after a start or a byte, high after a stop.
 */
export function i2cWaveform(step: I2cStep): I2cEdge[] {
  if (step.kind === 'start') {
    return [{ at: 0, sda: 1, scl: 1 }, { at: 0.5, sda: 0, scl: 1 }, { at: 0.75, sda: 0, scl: 0 }];
  }
  if (step.kind === 'stop') {
    return [{ at: 0, sda: 0, scl: 0 }, { at: 0.25, sda: 0, scl: 1 }, { at: 0.5, sda: 1, scl: 1 }];
  }
  const edges: I2cEdge[] = [];
  for (let i = 0; i < 9; i++) {
    const sda = i < 8 ? (step.value >> (7 - i)) & 1 : step.ack ? 0 : 1;
    edges.push({ at: i / 9, sda, scl: 0 }, { at: (i + 0.25) / 9, sda, scl: 1 }, { at: (i + 0.75) / 9, sda, scl: 0 });
  }
  return edges;
}
