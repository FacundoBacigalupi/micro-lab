// Installing arduino-cli with the official install.sh (Linux and elsewhere without a package manager). Used by start.mjs.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const INSTALL_URL = 'https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh';
export const MANUAL_HELP = 'https://arduino.github.io/arduino-cli/latest/installation/';

/** What the exit code of curl means, in a few words (the ones a download is likely to meet). */
const CURL_REASONS = {
  6: 'the address could not be resolved (no network or DNS?)',
  7: 'the connection was refused or could not be made',
  22: 'the server answered with an error',
  28: 'the connection timed out',
  35: 'the secure connection (TLS) failed',
  60: 'the certificate of the server was not accepted',
};

/** Saves `url` into `file` with curl, or wget when there is no curl. Returns `{ ok: true }` or `{ ok: false, reason }`. */
export function download(url, file, { tool = 'curl', spawn = spawnSync } = {}) {
  if (tool === 'curl') {
    // -f: an HTTP error is a failure (exit 22), and -w prints the status so that the message can say it.
    const result = spawn('curl', ['-fsSL', '--connect-timeout', '20', '-w', '%{http_code}', '-o', file, url], { encoding: 'utf8' });
    if (result.error) return { ok: false, reason: `curl could not be run (${result.error.message})` };
    if (result.status === 0) return { ok: true };
    const status = /^\d{3}$/.test((result.stdout ?? '').trim()) && result.stdout.trim() !== '000' ? `, HTTP status ${result.stdout.trim()}` : '';
    const detail = (result.stderr ?? '').trim().split('\n').pop();
    return { ok: false, reason: `curl exited with code ${result.status}: ${CURL_REASONS[result.status] ?? 'see below'}${status}${detail ? ` (${detail})` : ''}` };
  }
  const result = spawn('wget', ['-q', '-O', file, url], { encoding: 'utf8' });
  if (result.error) return { ok: false, reason: `wget could not be run (${result.error.message})` };
  if (result.status === 0) return { ok: true };
  // wget: 4 network failure, 5 TLS, 8 the server answered with an error (4xx or 5xx).
  const why = { 4: 'a network failure', 5: 'the secure connection (TLS) failed', 8: 'the server answered with an error' }[result.status] ?? 'see below';
  return { ok: false, reason: `wget exited with code ${result.status}: ${why}` };
}

/**
 * Downloads the official installer into a temporary file (a failed download in a pipe would leave `sh` running an
 * empty script and report success), then runs it with BINDIR set to `bindir`.
 * Returns true when arduino-cli was installed. Otherwise it says what failed, why and what to do, and returns false.
 */
export function installCli(bindir, { tool = 'curl', say = console.log, spawn = spawnSync, url = INSTALL_URL } = {}) {
  /** The same help for every way this can fail before arduino-cli is installed. */
  const manual = (what) => {
    say(`\n${what}`);
    say(`  Install arduino-cli by hand (see ${MANUAL_HELP} and Docs/development.md) and run npm start again.`);
    say('  Until then the page runs without compiling: the examples work as they are.');
    return false;
  };
  let folder;
  try {
    folder = mkdtempSync(join(tmpdir(), 'micro-lab-cli-'));
  } catch (error) {
    return manual(`Could not create a temporary folder for the arduino-cli installer (${error.message}).`);
  }
  const file = join(folder, 'install.sh');
  try {
    const got = download(url, file, { tool, spawn });
    if (!got.ok) {
      say(`\nThe download of the arduino-cli installer failed: ${got.reason}.`);
      say(`  Address: ${url}`);
      say('  Nothing was installed, and the AVR core and libraries were not installed either.');
      say(`  To compile code in the page, install arduino-cli by hand (see ${MANUAL_HELP} and Docs/development.md),`);
      say('  then run npm start again (or: arduino-cli core install arduino:avr).');
      say('  Until then the page runs without compiling: the examples work as they are.');
      return false;
    }
    try {
      mkdirSync(bindir, { recursive: true });
    } catch (error) {
      return manual(`Could not create the folder ${bindir} for arduino-cli (${error.message}).`);
    }
    const ran = spawn('sh', [file], { stdio: 'inherit', env: { ...process.env, BINDIR: bindir } });
    if (ran.status !== 0) {
      say(`\nThe arduino-cli installer ran but failed (exit code ${ran.status ?? 'none'}).`);
      say(`  Install arduino-cli by hand (see ${MANUAL_HELP}) and run npm start again.`);
      say('  Until then the page runs without compiling.');
      return false;
    }
    return true;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
