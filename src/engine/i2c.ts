/** A device on an I²C bus: it answers at an address and takes the bytes written to it. */
export interface I2cDevice {
  address: number;
  /** A transaction to this device begins. */
  start(): void;
  /** Takes a byte; returns whether it acknowledges it. */
  write(byte: number): boolean;
  /** The transaction ends. */
  stop(): void;
}

/**
 * The devices on the bus of one chip. The chip's controller calls this as the program talks on the bus:
 * `connect` with the address and direction, `write` for each byte and `stop`. Reading is not supported:
 * the devices here only listen, so a read finds nobody.
 */
export class I2cBus {
  private devices: I2cDevice[] = [];
  private current?: I2cDevice;

  /** Replaces the devices that are on the bus. */
  set(devices: I2cDevice[]): void {
    this.devices = devices;
    this.current = undefined;
  }

  /** Whether a device answers at `address` for this direction; selects it for the bytes that follow. */
  connect(address: number, write: boolean): boolean {
    const device = this.devices.find((d) => d.address === address);
    this.current = write ? device : undefined;
    this.current?.start();
    return !!this.current;
  }

  write(byte: number): boolean {
    return this.current?.write(byte) ?? false;
  }

  stop(): void {
    this.current?.stop();
    this.current = undefined;
  }
}
