// What the page and the scripts know about installing compiler support: where arduino-cli is, and the extra
// cores a chip needs. Shared by start.mjs, install-core.mjs and server/compile.ts.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * What the compile server needs to know about each board. It lives here and not in `src/engine`: vite.config.ts
 * imports the server, and whatever it imports makes Vite restart when that file changes (a restart under a
 * background task died with exit code 127). `tests/engine.test.ts` checks it matches the models.
 */
export const BOARDS = {
  arduino: { title: 'Arduino Uno', fqbn: 'arduino:avr:uno', image: 'hex' },
  attiny85: { title: 'ATtiny85', fqbn: 'attiny:avr:ATtinyX5:cpu=attiny85,clock=internal8', image: 'hex' },
  pico: { title: 'Raspberry Pi Pico', fqbn: 'rp2040:rp2040:rpipico', image: 'bin' },
};

/** The extra `arduino-cli` cores, by part type. Every one is said out loud before it is installed. */
export const CORES = {
  pico: {
    title: 'Raspberry Pi Pico',
    core: 'rp2040:rp2040',
    // A large download: it carries the ARM compiler.
    url: 'https://github.com/earlephilhower/arduino-pico/releases/download/global/package_rp2040_index.json',
    note: 'the arduino-pico board package by Earle F. Philhower III, hosted on GitHub; it is a large download (a few hundred MB, with the ARM compiler)',
    size: 'a few hundred MB',
  },
  attiny85: {
    title: 'ATtiny85',
    core: 'attiny:avr',
    // Not part of Arduino's own list: it comes from a third party, so it is said out loud before it is added.
    url: 'https://raw.githubusercontent.com/damellis/attiny/ide-1.6.x-boards-manager/package_damellis_attiny_index.json',
    note: 'a board package by David A. Mellis, hosted on GitHub',
    size: 'a few MB',
  },
};

/** The `arduino-cli` arguments that install a core: add its address, refresh the index, install. */
export const coreSteps = (entry) => [
  ['config', 'add', 'board_manager.additional_urls', entry.url],
  ['core', 'update-index'],
  ['core', 'install', entry.core],
];

/** Where each kind of system puts `arduino-cli` when it is not on the PATH of a program started from a desktop. */
const usual = () =>
  process.platform === 'win32'
    ? [join(process.env.ProgramFiles ?? '', 'Arduino CLI', 'arduino-cli.exe')]
    : [join(homedir(), '.local', 'bin', 'arduino-cli'), '/opt/homebrew/bin/arduino-cli', '/usr/local/bin/arduino-cli'];

/** ARDUINO_CLI, a usual install folder, or whatever is on the PATH. */
export function findCli() {
  return process.env.ARDUINO_CLI ?? usual().find(existsSync) ?? 'arduino-cli';
}

/** Runs `arduino-cli` with these arguments and gives its output, or undefined when it is missing or fails. */
function cli(args) {
  try {
    return execFileSync(findCli(), args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15_000 });
  } catch {
    return undefined;
  }
}

/**
 * What is missing for the checks that compile sketches: `{ cli: false }` without arduino-cli, or the list of
 * boards whose core is not installed. Used by the tests and `check:editor` to say out loud what they skip.
 */
export function compilerStatus() {
  if (cli(['version']) === undefined) return { cli: false, missing: Object.keys(BOARDS) };
  const installed = cli(['core', 'list']) ?? '';
  const missing = Object.entries(BOARDS)
    .filter(([, board]) => !installed.split('\n').some((line) => line.startsWith(board.fqbn.split(':').slice(0, 2).join(':') + ' ')))
    .map(([type]) => type);
  return { cli: true, missing };
}

/** One line saying what the compiling checks will skip, or an empty string when nothing is skipped. */
export function compilerNotice() {
  const { cli: found, missing } = compilerStatus();
  if (!found) return 'arduino-cli was not found (set ARDUINO_CLI or run `npm start`): every check that compiles a sketch is SKIPPED, so a green run does not cover compiling.';
  if (missing.length) return `The arduino-cli core for ${missing.join(', ')} is not installed (\`npm run core -- <board>\`): the checks that compile for it are SKIPPED.`;
  return '';
}
