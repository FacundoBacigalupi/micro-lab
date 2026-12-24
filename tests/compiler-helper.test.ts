import { describe, expect, it } from 'vitest';
import { assertHex } from './compiler';

describe('assertHex, which the checks that compile use instead of giving up quietly', () => {
  it('throws with what the compiler said when the sketch did not compile, and for an image that is not HEX', () => {
    expect(() => assertHex({ error: 'sketch.ino:1: error: expected ;' })).toThrow(/did not compile.*expected ;/);
    expect(() => assertHex({ bin: 'AAAA' })).toThrow(/not HEX/);
    expect(() => assertHex({ hex: ':00000001FF' })).not.toThrow();
  });
});
