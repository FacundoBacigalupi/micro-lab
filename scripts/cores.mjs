// What the page and the scripts know about installing compiler support: where arduino-cli is, and the extra
// cores a chip needs. Shared by start.mjs, install-core.mjs and server/compile.ts.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * What the compile server needs to know about each board. It lives here and not in `src/engine`: vite.config.ts
 * imports the server, and whatever it imports makes Vite restart when that file changes (a restart under a
 * background task died with exit code 127). `tests/boards.test.ts` checks it matches the models.
 */
export const BOARDS = {
  arduino: { title: 'Arduino Uno', fqbn: 'arduino:avr:uno', image: 'hex' },
  attiny85: { title: 'ATtiny85', fqbn: 'attiny:avr:ATtinyX5:cpu=attiny85,clock=internal8', image: 'hex' },
  pico: { title: 'Raspberry Pi Pico', fqbn: 'rp2040:rp2040:rpipico', image: 'bin' },
};

/** What `arduino-cli compile` is told besides the board. The ARM compiler writes DWARF 5, and `debug-info.mjs` reads up to 4. */
export const compileArgs = (fqbn) => (fqbn.startsWith('rp2040:') ? ['--build-property', 'compiler.cpp.extra_flags=-gdwarf-4'] : []);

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

/** How long a call to arduino-cli may take when the checks ask what is installed. */
const CLI_TIMEOUT = 15_000;

/**
 * Runs `arduino-cli` with these arguments: `{ out }` when it worked, `{ timedOut: true }` when it did not answer in time
 * (a slow machine or a first run that is refreshing its index: not the same as "not installed"), `{ failed: true }` when it is
 * missing or exits with an error.
 */
function cli(args) {
  try {
    return { out: execFileSync(findCli(), args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: CLI_TIMEOUT }) };
  } catch (error) {
    return error?.code === 'ETIMEDOUT' ? { timedOut: true } : { failed: true };
  }
}

/**
 * What is missing for the checks that compile sketches: `{ cli: false }` without arduino-cli, or the list of
 * boards whose core is not installed. `timedOut` is true when arduino-cli did not answer in time: then nothing is known
 * (`missing` is empty, so the checks that compile run, and fail loudly if the compiler really is not there).
 * Used by the tests and `check:editor` to say out loud what they skip.
 * @param {(args: string[]) => { out?: string, timedOut?: boolean, failed?: boolean }} [run] replaces the call to arduino-cli (for the tests)
 */
export function compilerStatus(run = cli) {
  const version = run(['version']);
  if (version.timedOut) return { cli: true, missing: [], timedOut: true };
  if (version.failed) return { cli: false, missing: Object.keys(BOARDS) };
  const list = run(['core', 'list']);
  if (list.timedOut) return { cli: true, missing: [], timedOut: true };
  const installed = list.out ?? '';
  const missing = Object.entries(BOARDS)
    .filter(([, board]) => !installed.split('\n').some((line) => line.startsWith(board.fqbn.split(':').slice(0, 2).join(':') + ' ')))
    .map(([type]) => type);
  return { cli: true, missing };
}

/**
 * One line saying what the compiling checks will skip, or an empty string when nothing is skipped.
 * @param {{ cli: boolean, missing: string[], timedOut?: boolean }} [status]
 */
export function compilerNotice(status = compilerStatus()) {
  const { cli: found, missing, timedOut } = status;
  if (!found) return 'arduino-cli was not found (set ARDUINO_CLI or run `npm start`): every check that compiles a sketch is SKIPPED, so a green run does not cover compiling.';
  if (timedOut) return `arduino-cli did not answer within ${CLI_TIMEOUT / 1000} s, so it is not known which cores are installed: the checks that compile will run and may fail for that reason.`;
  if (missing.length) return `The arduino-cli core for ${missing.join(', ')} is not installed (\`npm run core -- <board>\`): the checks that compile for it are SKIPPED.`;
  return '';
}
