// Compiles sketches/*.ino into src/engine/sketches.json (and the Pico images into sketches-pico.json), so that the examples
// work without a compiler. Run it after changing a sketch: npm run sketches
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const installed = join(process.env.ProgramFiles ?? '', 'Arduino CLI', 'arduino-cli.exe');
const cli = process.env.ARDUINO_CLI ?? (existsSync(installed) ? installed : 'arduino-cli');
const temporary = mkdtempSync(join(tmpdir(), 'micro-lab-'));
const result = {};
// The Pico images are kept apart: the page loads them only when a Pico example is used.
const images = {};

// Sketches named tiny-* are for the ATtiny85 and pico-* for the Pico; each needs its core (npm run core -- attiny85).
const BOARDS = { tiny: 'attiny:avr:ATtinyX5:cpu=attiny85,clock=internal8', pico: 'rp2040:rp2040:rpipico' };

for (const file of readdirSync('sketches').sort()) {
  const name = file.replace(/\.ino$/, '');
  const source = readFileSync(join('sketches', file), 'utf8').replace(/\r\n/g, '\n');
  const folder = join(temporary, name);
  mkdirSync(folder);
  writeFileSync(join(folder, file), source);
  const fqbn = BOARDS[name.split('-')[0]] ?? 'arduino:avr:uno';
  execFileSync(cli, ['compile', '--fqbn', fqbn, '--output-dir', join(folder, 'out'), folder]);
  // The Pico gives a flash image; the AVR chips give an Intel hex.
  if (name.startsWith('pico-')) {
    result[name] = { source };
    images[name] = readFileSync(join(folder, 'out', `${file}.bin`)).toString('base64');
  } else {
    result[name] = { source, hex: readFileSync(join(folder, 'out', `${file}.hex`), 'utf8').replace(/\r\n/g, '\n') };
  }
}

writeFileSync('src/engine/sketches.json', `${JSON.stringify(result, null, 2)}\n`);
writeFileSync('src/engine/sketches-pico.json', `${JSON.stringify(images, null, 2)}\n`);
rmSync(temporary, { recursive: true, force: true });
console.log(`Compiled ${Object.keys(result).join(', ')}`);
