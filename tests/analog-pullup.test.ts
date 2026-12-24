import { describe, expect, it } from 'vitest';
import { compile } from '../server/compile';
import { parseHex } from '../src/engine/programs';
import { assertHex, hasCompiler } from './compiler';
import { Simulator } from '../src/engine/simulator';
import type { Circuit } from '../src/engine/types';

const board = (code: number[], wired = false): Circuit => ({
  parts: [{ id: 'u', type: 'arduino', x: 0, y: 0, program: 'custom', code }, ...(wired ? [{ id: 's', type: 'switch' as const, x: 0, y: 0 }] : [])],
  // The analog pins come after the 12 digital ones: A0 is pin 12.
  wires: wired ? [{ id: 'w', from: { part: 's', pin: 0 }, to: { part: 'u', pin: 12 } }] : [],
});

describe('analog pins used as digital inputs', () => {
  it('read high with the pull-up on and nothing wired', () => {
    // sbi PORTC, 0 (A0 pull-up on); rjmp .-1
    const sim = new Simulator(board([0x9a40, 0xcfff]), () => undefined);
    sim.advance(5);
    expect(sim.pin('u', 'o', 12)).toBe(1);
  });
  it('read low without the pull-up', () => {
    const sim = new Simulator(board([0xcfff]), () => undefined);
    sim.advance(5);
    expect(sim.pin('u', 'o', 12)).toBe(0);
  });
  it('still follow a wire with the pull-up on', () => {
    const sim = new Simulator(board([0x9a40, 0xcfff], true), () => undefined);
    sim.advance(5);
    expect(sim.pin('u', 'o', 12)).toBe(0);
    sim.setSource('s', true);
    sim.advance(5);
    expect(sim.pin('u', 'o', 12)).toBe(1);
  });
});

describe.skipIf(!hasCompiler())('analogRead of an analog pin with the pull-up on', () => {
  it('gives 1023 with nothing wired, and 0 without the pull-up', async () => {
    const result = await compile(`void setup() { Serial.begin(9600); pinMode(A0, INPUT_PULLUP); pinMode(A1, INPUT); Serial.println(analogRead(A0)); Serial.println(analogRead(A1)); } void loop() {}`);
    assertHex(result);
    const sim = new Simulator({ parts: [{ id: 'u', type: 'arduino', x: 0, y: 0, program: 'custom', code: parseHex(result.hex) }], wires: [] }, () => undefined);
    sim.advance(100);
    expect(sim.serial('u').trim().split(/\r?\n/)).toEqual(['1023', '0']);
  }, 120_000);
});
