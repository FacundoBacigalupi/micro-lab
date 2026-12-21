// Compiles sketches/*.ino into src/engine/sketches.json, so that the examples
// work without a compiler. Run it after changing a sketch: npm run sketches
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const installed = join(process.env.ProgramFiles ?? '', 'Arduino CLI', 'arduino-cli.exe');
const cli = process.env.ARDUINO_CLI ?? (existsSync(installed) ? installed : 'arduino-cli');
const temporary = mkdtempSync(join(tmpdir(), 'micro-lab-'));
const result = {};

for (const file of readdirSync('sketches').sort()) {
  const name = file.replace(/\.ino$/, '');
  const source = readFileSync(join('sketches', file), 'utf8').replace(/\r\n/g, '\n');
  const folder = join(temporary, name);
  mkdirSync(folder);
  writeFileSync(join(folder, file), source);
  execFileSync(cli, ['compile', '--fqbn', 'arduino:avr:uno', '--output-dir', join(folder, 'out'), folder]);
  result[name] = { source, hex: readFileSync(join(folder, 'out', `${file}.hex`), 'utf8').replace(/\r\n/g, '\n') };
}

writeFileSync('src/engine/sketches.json', `${JSON.stringify(result, null, 2)}\n`);
rmSync(temporary, { recursive: true, force: true });
console.log(`Compiled ${Object.keys(result).join(', ')}`);
