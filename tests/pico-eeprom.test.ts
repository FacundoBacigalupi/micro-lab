import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { compile, findCli } from '../server/compile';
import { PICO_TEST_BLINK, loadPico, wordsOf } from '../src/engine/pico';
import { Pico } from '../src/engine/pico-chip';
import { Simulator } from '../src/engine/simulator';
import type { Circuit } from '../src/engine/types';

function hasCompiler(): boolean {
  try {
    execFileSync(findCli(), ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const SKETCH = `
  #include <EEPROM.h>
  void setup() {
    Serial1.begin(115200);
    EEPROM.begin(256);
    if (EEPROM.read(0) != 0x5A) {
      Serial1.println("first boot");
      EEPROM.write(0, 0x5A);
      uint32_t v = 0x12345678;
      EEPROM.put(4, v);
      Serial1.print("commit="); Serial1.println(EEPROM.commit() ? "yes" : "no");
    } else {
      uint32_t v = 0; EEPROM.get(4, v);
      Serial1.print("second boot "); Serial1.println(v, HEX);
    }
  }
  void loop() { delay(1000); }`;

const flashOf = (chip: Pico) => (chip as unknown as { chip: { flash: Uint8Array } }).chip.flash;

describe.skipIf(!hasCompiler())('EEPROM.commit() on the Pico (arduino-pico keeps it in the last 4 kB of the flash)', () => {
  it('writes the flash through the ROM routines, so a reboot with the same flash reads it back', async () => {
    const result = await compile(SKETCH, 'pico');
    // Without the Pico core installed there is nothing to compile with: not a failure of the emulator.
    if (!('bin' in result)) return;
    await loadPico();
    const code = wordsOf(Uint8Array.from(atob(result.bin), (c) => c.charCodeAt(0)));
    const first = new Pico(code, 0);
    first.run(300);
    expect(first.serial).toBe('first boot\r\ncommit=yes\r\n');
    // The data is in the flash, in the sector the board exposes as its EEPROM.
    expect([...first.eeprom.slice(0, 8)]).toEqual([0x5a, 0xff, 0xff, 0xff, 0x78, 0x56, 0x34, 0x12]);
    // A reboot: a new chip with the flash the old one had.
    const second = new Pico(code, 0);
    flashOf(second).set(flashOf(first));
    second.run(300);
    expect(second.serial).toBe('second boot 12345678\r\n');

    // Another program on the same board keeps it, as the chip keeps its flash (the simulator copies it over).
    const board = (program: number[]): Circuit => ({ parts: [{ id: 'u', type: 'pico', x: 0, y: 0, program: 'custom', code: program }], wires: [] });
    const sim = new Simulator(board(code), () => undefined);
    sim.advance(300);
    expect(sim.serial('u')).toBe('first boot\r\ncommit=yes\r\n');
    const other = new Simulator(board(PICO_TEST_BLINK), () => undefined, sim);
    const kept = (other as unknown as { boards: { arduino: { eeprom: Uint8Array } }[] }).boards[0].arduino.eeprom;
    expect([kept[0], kept[4]]).toEqual([0x5a, 0x78]);
  }, 300_000);
});
