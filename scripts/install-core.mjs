// Installs the compiler support for a chip other than the Uno, after asking: npm run core -- attiny85
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { CORES, coreSteps, findCli } from './cores.mjs';

const name = process.argv[2];
const entry = CORES[name];
if (!entry) {
  console.log(`Usage: npm run core -- <${Object.keys(CORES).join(' | ')}>`);
  process.exit(1);
}

const cli = findCli();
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
if (!coreSteps(entry).every(run)) {
  console.log('The installation failed.');
  process.exit(1);
}
console.log(`Done. You can compile code for the ${entry.title} now.`);
