// What the page and the scripts know about installing compiler support: where arduino-cli is, and the extra
// cores a chip needs. Shared by start.mjs, install-core.mjs and server/compile.ts.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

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
