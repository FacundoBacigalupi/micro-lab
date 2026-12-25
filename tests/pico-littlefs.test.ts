import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { findCli } from '../server/compile';
import { loadPico, wordsOf } from '../src/engine/pico';
import { Pico } from '../src/engine/pico-chip';
import { hasCompiler } from './compiler';

// The page compiles for the board without a file system (the default of the Arduino IDE too), so this sketch is compiled
// here with one, to check that the flash routines are enough for LittleFS.
const FQBN = 'rp2040:rp2040:rpipico:flash=2097152_65536';
const SKETCH = `
  #include <LittleFS.h>
  void setup() {
    Serial1.begin(115200);
    if (!LittleFS.begin()) { Serial1.println("no file system"); return; }
    int boots = 0;
    File in = LittleFS.open("/boots", "r");
    if (in) { boots = in.parseInt(); in.close(); }
    File out = LittleFS.open("/boots", "w");
    out.print(boots + 1);
    out.close();
    Serial1.print("boot "); Serial1.println(boots + 1);
  }
  void loop() { delay(1000); }`;

const flashOf = (chip: Pico) => (chip as unknown as { chip: { flash: Uint8Array } }).chip.flash;
const scratch = mkdtempSync(join(tmpdir(), 'micro-lab-littlefs-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe.skipIf(!hasCompiler('pico'))('LittleFS on the Pico, compiled with a file system partition', () => {
  it('formats the partition, writes a file and reads it back after a reboot with the same flash', async () => {
    const sketch = join(scratch, 'boots');
    mkdirSync(sketch);
    writeFileSync(join(sketch, 'boots.ino'), SKETCH);
    await promisify(execFile)(findCli(), ['compile', '--fqbn', FQBN, '--output-dir', join(scratch, 'out'), sketch]);
    await loadPico();
    const code = wordsOf(new Uint8Array(readFileSync(join(scratch, 'out', 'boots.ino.bin'))));
    const first = new Pico(code, 0);
    first.run(1500);
    expect(first.serial).toBe('boot 1\r\n');
    const second = new Pico(code, 0);
    flashOf(second).set(flashOf(first));
    second.run(1500);
    expect(second.serial).toBe('boot 2\r\n');
  }, 300_000);
});
