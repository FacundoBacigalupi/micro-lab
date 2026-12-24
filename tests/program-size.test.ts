import { describe, expect, it } from 'vitest';
import { checkProgram } from '../src/engine/models';

describe('a program larger than the flash of the chip', () => {
  it('is refused for the ATtiny85 (8 KB) with a message that says so, and fits at the limit', () => {
    expect(() => checkProgram('attiny85', new Array(4096).fill(0))).not.toThrow();
    expect(() => checkProgram('attiny85', new Array(4097).fill(0))).toThrow(/does not fit in an ATtiny85.*8194 bytes.*8192/);
  });

  it('is left to the loader for the other chips', () => {
    expect(() => checkProgram('arduino', new Array(16384).fill(0))).not.toThrow();
    expect(() => checkProgram('no-such-chip', new Array(100000).fill(0))).not.toThrow();
  });
});
