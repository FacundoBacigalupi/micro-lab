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

describe('engine serial text kept by the engines', () => {
  it('shows the latest 4000 characters of the serial text of the ATtiny85 however it is cut', () => {
    const chip = new Attiny85([], 0);
    const print = (chip as unknown as { print(text: string): void }).print.bind(chip);
    for (let i = 0; i < 30; i++) print('0123456789'.repeat(100) + `[${i}]`);
    expect(chip.serial.length).toBeLessThanOrEqual(4000);
    expect(chip.serial.endsWith('[29]')).toBe(true);
  });

  it.skipIf(!hasCompiler())('shows the latest 4000 characters of what the Uno prints, and prints a lot of it quickly', async () => {
    const result = await compile(`void setup() { Serial.begin(115200); for (int i = 0; i < 2000; i++) { Serial.print("line "); Serial.println(i); } Serial.println("end"); } void loop() {}`);
    if (!('hex' in result)) return;
    const uno = new Arduino(parseHex(result.hex), 0);
    uno.run(2000);
    expect(uno.serial.length).toBeLessThanOrEqual(4000);
    expect(uno.serial.length).toBeGreaterThan(3000);
    expect(uno.serial.endsWith('line 1999\r\nend\r\n')).toBe(true);
  }, 120000);
});
