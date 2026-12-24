import { describe, expect, it } from 'vitest';
import { compile } from '../server/compile';
import { assertHex, hasCompiler } from './compiler';
import { Arduino } from '../src/engine/arduino';
import { parseHex } from '../src/engine/programs';

describe.skipIf(!hasCompiler())('Arduino Uno pin interrupts', () => {
  it('runs attachInterrupt (INT0 on D2) and pin-change interrupts (PCINT on D8)', async () => {
    const result = await compile(`
      volatile int edges = 0, changes = 0;
      void onEdge() { edges++; }
      ISR(PCINT0_vect) { changes++; }
      void setup() {
        Serial.begin(115200);
        pinMode(2, INPUT); pinMode(8, INPUT);
        attachInterrupt(digitalPinToInterrupt(2), onEdge, RISING);
        PCICR |= 1; PCMSK0 |= 1;   // PCINT0 is D8
      }
      void loop() {
        static int last = -1;
        if (edges + changes * 100 != last) { last = edges + changes * 100; Serial.print(edges); Serial.print(" "); Serial.println(changes); }
      }`);
    assertHex(result);
    const uno = new Arduino(parseHex(result.hex), 0);
    // The sketch gets to attach its interrupts, with both pins low, before the first edge.
    uno.drive(2, 0);
    uno.drive(8, 0);
    uno.run(5);
    for (let i = 0; i < 3; i++) {
      uno.drive(2, 1);
      uno.drive(8, 1);
      uno.run(uno.time + 5);
      uno.drive(2, 0);
      uno.drive(8, 0);
      uno.run(uno.time + 5);
    }
    // Three rising edges on D2, and six changes on D8.
    expect(uno.serial.trim().split(/\r?\n/).at(-1)).toBe('3 6');
  }, 120000);
});
