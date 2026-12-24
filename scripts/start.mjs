// Installs what is missing, builds when the source changed and opens the page: npm start
// Flags: --no-open (do not open the browser), --ask-compiler (ask again about the compiler).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { findCli } from './cores.mjs';
import { INSTALL_URL, installCli } from './install-cli.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const flags = new Set(process.argv.slice(2));
const say = (text) => console.log(`\n▸ ${text}`);

/** Same lookup as server/compile.ts: ARDUINO_CLI, a usual install folder, or the PATH. */
let cli = findCli();
const works = (args) => spawnSync(cli, args, { encoding: 'utf8' });

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(`${question} [y/N] `)).trim().toLowerCase();
  rl.close();
  return answer === 'y' || answer === 'yes' || answer === 's' || answer === 'si' || answer === 'sí';
}

const quote = (text) => (/\s/.test(text) ? `"${text}"` : text);
/** Runs a command line in the shell (npm is a script on Windows), showing its output. */
const run = (command, args = []) => spawnSync([args.length || !/[|&]/.test(command) ? quote(command) : command, ...args.map(quote)].join(' '), { stdio: 'inherit', shell: true }).status === 0;

// 1. Dependencies of the project.
// Also after a pull that changed package-lock.json: npm leaves its own copy of the lock in node_modules.
const installedLock = join('node_modules', '.package-lock.json');
const stale = existsSync('package-lock.json') && existsSync(installedLock) && statSync('package-lock.json').mtimeMs > statSync(installedLock).mtimeMs;
if (!existsSync('node_modules') || stale) {
  say('Installing the project dependencies (npm install)…');
  if (!run('npm', ['install'])) process.exit(1);
}

// 2. The compiler. The page and the examples work without it; only compiling your own code needs it.
const MARKER = '.micro-lab-no-compiler';
const missing = () => {
  if (works(['version']).error) return 'arduino-cli';
  if (!/arduino:avr/.test(works(['core', 'list']).stdout ?? '')) return 'the arduino:avr core';
  return '';
};
const lack = missing();
if (lack && !process.stdin.isTTY) {
  console.log(`\nNote: compiling code in the page needs ${lack}. Run npm start in a terminal to be offered it.`);
} else if (lack && (flags.has('--ask-compiler') || !existsSync(MARKER))) {
  const local = join(homedir(), '.local', 'bin');
  const has = (command) => spawnSync(command, ['--version'], { stdio: 'ignore' }).status === 0;
  // What would be run, and a sentence on where it puts things, so the question says both.
  let how = null;
  if (lack !== 'arduino-cli') how = { command: cli, args: ['core', 'install', 'arduino:avr'], where: 'the data folder of arduino-cli' };
  else if (process.platform === 'win32') {
    how = { command: 'winget', args: ['install', '--id', 'ArduinoSA.CLI', '-e', '--accept-source-agreements', '--accept-package-agreements'], where: 'C:\\Program Files\\Arduino CLI' };
  } else if (process.platform === 'darwin' && has('brew')) {
    how = { command: 'brew', args: ['install', 'arduino-cli'], where: 'the Homebrew folder' };
  } else if (has('curl') || has('wget')) {
    // The official installer of arduino-cli: it only copies one file into BINDIR.
    const tool = has('curl') ? 'curl' : 'wget';
    how = { command: `${tool} ${INSTALL_URL} and run it with sh`, args: [], where: local, exec: () => installCli(local, { tool }) };
  }
  console.log(`\nWriting and compiling code in the page needs ${lack}, which is not installed.`);
  console.log('Everything else, the examples included, works without it.');
  if (!how) {
    console.log('Install it from https://arduino.github.io/arduino-cli/ and run this again.');
  } else if (await ask(`Install it now with “${[how.command, ...how.args].join(' ')}” (it goes into ${how.where})?`)) {
    const done = how.exec ? how.exec() : run(how.command, how.args);
    if (!done && !how.exec) {
      console.log(`\nThat did not work. Install ${lack} by hand (https://arduino.github.io/arduino-cli/) and run this again; until then the page runs without compiling.`);
    }
    if (done && lack === 'arduino-cli') {
      // The program that was just installed may not be on the PATH of this terminal yet: look in the usual places.
      cli = findCli();
      say('Installing the AVR core and the libraries the examples use…');
      run(cli, ['core', 'install', 'arduino:avr']);
      run(cli, ['lib', 'install', 'Servo', 'LiquidCrystal']);
    } else if (done && lack !== 'arduino-cli') {
      // The tool was there and only the core was missing: the libraries may be missing too.
      run(cli, ['lib', 'install', 'Servo', 'LiquidCrystal']);
    }
  } else {
    writeFileSync(MARKER, 'Delete this file, or run: npm start -- --ask-compiler, to be asked again.\n');
    console.log('Skipped. You will not be asked again.');
  }
}

// 3. Build when the source is newer than the last build.
const newest = (path) => (statSync(path).isDirectory() ? Math.max(0, ...readdirSync(path).map((f) => newest(join(path, f)))) : statSync(path).mtimeMs);
const sources = ['src', 'public', 'index.html', 'package.json', 'vite.config.ts'].filter(existsSync);
const built = existsSync('dist/index.html') ? statSync('dist/index.html').mtimeMs : 0;
if (built < Math.max(...sources.map(newest))) {
  say('Building the page…');
  if (!run('npm', ['run', 'build'])) process.exit(1);
}

// 4. Serve it on this machine only, and open it.
say('Starting Micro Lab (Ctrl+C to stop)…');
const vite = join('node_modules', 'vite', 'bin', 'vite.js');
const server = spawn(process.execPath, [vite, 'preview', '--port', '5180', ...(flags.has('--no-open') ? [] : ['--open'])], { stdio: 'inherit' });
server.on('exit', (code) => process.exit(code ?? 0));
