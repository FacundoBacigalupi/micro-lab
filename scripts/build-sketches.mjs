// Compiles sketches/*.ino into src/engine/sketches.json (and the Pico images into sketches-pico.json), so that the examples
// work without a compiler. Run it after changing a sketch: npm run sketches
// With names, only those sketches are compiled and the others stay as they are: npm run sketches -- shift pico-blink
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { compileArgs, findCli } from './cores.mjs';
import { debugInfo } from './debug-info.mjs';

const run = promisify(execFile);
/** How many sketches compile at once. */
const AT_ONCE = 3;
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
  const build = async (file) => {
    const name = file.replace(/\.ino$/, '');
    const source = readFileSync(join('sketches', file), 'utf8').replace(/\r\n/g, '\n');
    const folder = join(temporary, name);
    mkdirSync(folder);
    writeFileSync(join(folder, file), source);
    const fqbn = BOARDS[name.split('-')[0]] ?? 'arduino:avr:uno';
    await run(cli, ['compile', '--fqbn', fqbn, ...compileArgs(fqbn), '--output-dir', join(folder, 'out'), folder]);
    const debug = debugInfo(readFileSync(join(folder, 'out', `${file}.elf`)));
    // The Pico gives a flash image; the AVR chips give an Intel hex.
    if (name.startsWith('pico-')) {
      result[name] = { source, debug };
      images[name] = readFileSync(join(folder, 'out', `${file}.bin`)).toString('base64');
    } else {
      result[name] = { source, hex: readFileSync(join(folder, 'out', `${file}.hex`), 'utf8').replace(/\r\n/g, '\n'), debug };
    }
  };
  // Their place is kept first, so that the order of the file does not depend on which one ends sooner.
  const pending = files.filter((file) => !only.length || only.includes(file.replace(/\.ino$/, '')));
  for (const file of pending) result[file.replace(/\.ino$/, '')] ??= {};
  for (const file of pending) if (file.startsWith('pico-')) images[file.replace(/\.ino$/, '')] ??= '';
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (pending.length) await build(pending.shift());
  }));
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

// The tables of the debugger go in one line each: they are long and nobody reads them.
const shown = JSON.stringify(result, (key, value) => (key === 'debug' ? JSON.stringify(value) : value), 2).replace(/"debug": ("(?:[^"\\]|\\.)*")/g, (_, packed) => `"debug": ${JSON.parse(packed)}`);
writeFileSync('src/engine/sketches.json', `${shown}\n`);
writeFileSync('src/engine/sketches-pico.json', `${JSON.stringify(images, null, 2)}\n`);
console.log(`Compiled ${only.length ? only.join(', ') : Object.keys(result).join(', ')}`);
