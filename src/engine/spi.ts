/** A device on an SPI bus. It knows its own chip-select level (it is wired to a pin), so the bus only carries bytes. */
export interface SpiDevice {
  /** Whether the chip-select pin is low (the device is listening). */
  selected(): boolean;
  /** A byte arrives on MOSI; returns the byte it puts on MISO meanwhile. */
  transfer(byte: number): number;
}

/**
 * The devices on the SPI pins of one chip. The controller of the chip calls `transfer` for each byte it
 * shifts out; the device whose chip-select is low answers, and with none selected the line floats high.
 */
export class SpiBus {
  private devices: SpiDevice[] = [];

  /** Replaces the devices that are on the bus. */
  set(devices: SpiDevice[]): void {
    this.devices = devices;
  }

  transfer(byte: number): number {
    const device = this.devices.find((d) => d.selected());
    return device ? device.transfer(byte) : 0xff;
  }
}
