import { describe, expect, it } from 'vitest';
import { I2cBus, type I2cDevice } from '../src/engine/i2c';

const device = (): I2cDevice => ({ address: 0x10, start: () => undefined, write: () => true, read: () => 0x42, stop: () => undefined, stretch: () => 7 });

describe('I2cBus.set', () => {
  it('forgets the transaction that was going on when the devices change', () => {
    const bus = new I2cBus();
    bus.set([device()]);
    expect(bus.connect(0x10, false)).toBe(true);
    expect(bus.read()).toBe(0x42);
    bus.set([]);
    // Nobody is left to pull the line down, and no stretch from the old device is waiting to be taken.
    expect(bus.read()).toBe(0xff);
    expect(bus.takeStretch()).toBe(0);
    expect(bus.write(1)).toBe(false);
  });
});
