// Compiles sketches/*.ino into src/engine/sketches.json (and the Pico images into sketches-pico.json), so that the examples
// work without a compiler. Run it after changing a sketch: npm run sketches
// With names, only those sketches are compiled and the others stay as they are: npm run sketches -- shift pico-blink
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findCli } from './cores.mjs';

const cli = findCli();
const temporary = mkdtempSync(join(tmpdir(), 'micro-lab-'));
const only = process.argv.slice(2);
const read = (file) => (only.length && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});
const result = read('src/engine/sketches.json');
// The Pico images are kept apart: the page loads them only when a Pico example is used.
const images = read('src/engine/sketches-pico.json');

// Sketches named tiny-* are for the ATtiny85 and pico-* for the Pico; each needs its core (npm run core -- attiny85).
const BOARDS = { tiny: 'attiny:avr:ATtinyX5:cpu=attiny85,clock=internal8', pico: 'rp2040:rp2040:rpipico' };

const files = readdirSync('sketches').sort();
const unknown = only.filter((name) => !files.includes(`${name}.ino`));
if (unknown.length) {
  console.error(`No such sketch: ${unknown.join(', ')} (see sketches/)`);
  rmSync(temporary, { recursive: true, force: true });
  process.exit(1);
}

try {
  for (const file of files) {
    const name = file.replace(/\.ino$/, '');
    if (only.length && !only.includes(name)) continue;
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
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

writeFileSync('src/engine/sketches.json', `${JSON.stringify(result, null, 2)}\n`);
writeFileSync('src/engine/sketches-pico.json', `${JSON.stringify(images, null, 2)}\n`);
console.log(`Compiled ${only.length ? only.join(', ') : Object.keys(result).join(', ')}`);
