// Installs the compiler support for a chip other than the Uno, after asking: npm run core -- attiny85
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';

const CORES = {
  pico: {
    title: 'Raspberry Pi Pico',
    core: 'rp2040:rp2040',
    // A large download: it carries the ARM compiler.
    url: 'https://github.com/earlephilhower/arduino-pico/releases/download/global/package_rp2040_index.json',
    note: 'the arduino-pico board package by Earle F. Philhower III, hosted on GitHub; it is a large download (a few hundred MB, with the ARM compiler)',
  },
  attiny85: {
    title: 'ATtiny85',
    core: 'attiny:avr',
    // Not part of Arduino's own list: it comes from a third party, so it is said out loud before it is added.
    url: 'https://raw.githubusercontent.com/damellis/attiny/ide-1.6.x-boards-manager/package_damellis_attiny_index.json',
    note: 'a board package by David A. Mellis, hosted on GitHub',
  },
};

const name = process.argv[2];
const entry = CORES[name];
if (!entry) {
  console.log(`Usage: npm run core -- <${Object.keys(CORES).join(' | ')}>`);
  process.exit(1);
}

const installed = join(process.env.ProgramFiles ?? '', 'Arduino CLI', 'arduino-cli.exe');
const cli = process.env.ARDUINO_CLI ?? (existsSync(installed) ? installed : 'arduino-cli');
const quote = (text) => (/\s/.test(text) ? `"${text}"` : text);
const run = (args) => spawnSync([quote(cli), ...args].join(' '), { stdio: 'inherit', shell: true }).status === 0;

if (spawnSync([quote(cli), 'version'].join(' '), { shell: true }).status !== 0) {
  console.log('arduino-cli is not installed. Run npm start first: it offers to install it.');
  process.exit(1);
}
if (!process.stdin.isTTY) {
  console.log('Run this in a terminal: it asks before installing.');
  process.exit(1);
}

console.log(`Compiling code for the ${entry.title} needs the "${entry.core}" core, which is ${entry.note}.`);
console.log(`It will add this address to the board manager of arduino-cli:\n  ${entry.url}\nand then download and install the core from it.`);
const rl = createInterface({ input: process.stdin, output: process.stdout });
const answer = (await rl.question('Go ahead? [y/N] ')).trim().toLowerCase();
rl.close();
if (!['y', 'yes', 's', 'si', 'sí'].includes(answer)) {
  console.log('Nothing was installed.');
  process.exit(0);
}
if (!run(['config', 'add', 'board_manager.additional_urls', entry.url]) || !run(['core', 'update-index']) || !run(['core', 'install', entry.core])) {
  console.log('The installation failed.');
  process.exit(1);
}
console.log(`Done. You can compile code for the ${entry.title} now.`);
