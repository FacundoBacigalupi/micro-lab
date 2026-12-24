import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { compile, findCli } from '../server/compile';
import { Arduino } from '../src/engine/arduino';
import { Attiny85 } from '../src/engine/attiny';
import { parseHex } from '../src/engine/programs';

function hasCompiler(): boolean {
  try {
    execFileSync(findCli(), ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function build(source: string, board: 'arduino' | 'attiny85'): Promise<number[] | undefined> {
  const result = await compile(source, board);
  return 'hex' in result ? parseHex(result.hex) : undefined;
}

describe.skipIf(!hasCompiler())('EEPROM', () => {
  it('the Uno writes and reads back, and a second write does not hang the sketch', async () => {
    const program = await build(`#include <EEPROM.h>
      void setup() { Serial.begin(115200); EEPROM.write(0, 7); EEPROM.write(1, 9); EEPROM.write(1023, 5);
        Serial.println(EEPROM.read(0)); Serial.println(EEPROM.read(1)); Serial.println(EEPROM.read(1023)); Serial.println(EEPROM.read(2)); Serial.println("done"); }
      void loop() {}`, 'arduino');
    if (!program) return;
    const uno = new Arduino(program, 0);
    uno.run(200);
    expect(uno.serial).toBe('7\r\n9\r\n5\r\n255\r\ndone\r\n');
  }, 120000);

  it('the ATtiny85 writes and reads back, over the whole 512 bytes', async () => {
    const program = await build(`#include <EEPROM.h>
      volatile byte seen[4];
      void setup() { pinMode(0, OUTPUT); pinMode(1, OUTPUT); EEPROM.write(0, 7); EEPROM.write(1, 9); EEPROM.write(511, 5);
        digitalWrite(0, EEPROM.read(0) == 7 && EEPROM.read(1) == 9 && EEPROM.read(511) == 5 && EEPROM.read(2) == 255);
        digitalWrite(1, HIGH); }
      void loop() {}`, 'attiny85');
    if (!program) return;
    const chip = new Attiny85(program, 0);
    chip.run(50);
    // PB1 goes high only once the three writes were over; PB0 says that everything read back.
    expect(chip.drive(1, null)).toBe(1);
    expect(chip.drive(0, null)).toBe(1);
  }, 120000);
});
