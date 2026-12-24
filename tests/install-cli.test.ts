import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain script without types
import { download, installCli, INSTALL_URL, MANUAL_HELP } from '../scripts/install-cli.mjs';

// Folders of these tests (the install folder), removed at the end: nothing is left in the repository or in the real temp folder.
const scratch = mkdtempSync(join(tmpdir(), 'micro-lab-test-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Spawned = { status: number | null; stdout?: string; stderr?: string; error?: Error };
/** A spawn that answers with `results` in order and records the calls. */
function stub(...results: Spawned[]) {
  const calls: { command: string; args: string[]; env?: Record<string, string> }[] = [];
  const spawn = (command: string, args: string[], options?: { env?: Record<string, string> }) => {
    calls.push({ command, args, env: options?.env });
    return results.shift() ?? { status: 0 };
  };
  return { spawn, calls };
}

describe('downloading the installer of arduino-cli', () => {
  it('says the curl exit code and the HTTP status when the server answers an error', () => {
    const { spawn } = stub({ status: 22, stdout: '404', stderr: 'curl: (22) The requested URL returned error: 404' });
    const result = download('http://x/install.sh', '/tmp/f', { spawn });
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('code 22') });
    expect(result.reason).toContain('HTTP status 404');
  });
  it('says why when there is no network, without a status', () => {
    const { spawn } = stub({ status: 6, stdout: '000', stderr: 'curl: (6) Could not resolve host: x' });
    const result = download('http://x', '/tmp/f', { spawn });
    expect(result.reason).toContain('code 6');
    expect(result.reason).toContain('no network');
    expect(result.reason).not.toContain('HTTP status');
  });
  it('says so when curl cannot be started, and for wget', () => {
    expect(download('u', 'f', { spawn: stub({ status: null, error: new Error('spawn curl ENOENT') }).spawn }).reason).toContain('could not be run');
    expect(download('u', 'f', { tool: 'wget', spawn: stub({ status: 8 }).spawn }).reason).toContain('code 8');
    expect(download('u', 'f', { tool: 'wget', spawn: stub({ status: 0 }).spawn })).toEqual({ ok: true });
  });
});

describe('installCli', () => {
  it('on a failed download: says what, why and what to do, runs nothing else, and returns false', () => {
    const lines: string[] = [];
    const { spawn, calls } = stub({ status: 22, stdout: '503', stderr: '' });
    expect(installCli('/home/x/.local/bin', { spawn, say: (t: string) => lines.push(t) })).toBe(false);
    const text = lines.join('\n');
    expect(text).toContain('download of the arduino-cli installer failed');
    expect(text).toContain('code 22');
    expect(text).toContain('HTTP status 503');
    expect(text).toContain(INSTALL_URL);
    expect(text).toContain('by hand');
    expect(text).toContain('https://arduino.github.io/arduino-cli/');
    expect(text).toContain('runs without compiling');
    expect(calls).toHaveLength(1); // only curl: the installer was never run
    expect(calls[0].command).toBe('curl');
  });
  it('removes its temporary folder, also on failure', () => {
    const { spawn, calls } = stub({ status: 7 });
    installCli('/x/bin', { spawn, say: () => undefined });
    expect(existsSync(calls[0].args[calls[0].args.indexOf('-o') + 1])).toBe(false);
  });
  it('on success runs the installer with BINDIR and returns true', () => {
    const { spawn, calls } = stub({ status: 0 }, { status: 0 });
    const bindir = join(scratch, 'bin');
    expect(installCli(bindir, { spawn, say: () => undefined })).toBe(true);
    expect(calls[1].command).toBe('sh');
    expect(calls[1].env?.BINDIR).toBe(bindir);
  });
  it('when the installer itself fails: says so and returns false', () => {
    const lines: string[] = [];
    const bindir = join(scratch, 'bin');
    expect(installCli(bindir, { spawn: stub({ status: 0 }, { status: 3 }).spawn, say: (t: string) => lines.push(t) })).toBe(false);
    expect(lines.join('\n')).toContain('exit code 3');
  });
  it('when the folder for arduino-cli cannot be created: says so, prints the manual help and returns false', () => {
    const blocker = join(scratch, 'a-file');
    writeFileSync(blocker, '');
    const lines: string[] = [];
    const { spawn, calls } = stub({ status: 0 });
    expect(installCli(join(blocker, 'bin'), { spawn, say: (t: string) => lines.push(t) })).toBe(false);
    expect(lines.join('\n')).toContain('Could not create the folder');
    expect(lines.join('\n')).toContain('install arduino-cli by hand'.replace('install', 'Install'));
    expect(calls.map((c) => c.command)).toEqual(['curl']); // the installer was not run
  });
  it('when there is no temporary folder: says so, prints the manual help and returns false', () => {
    const saved = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP };
    for (const name of Object.keys(saved)) process.env[name] = join(scratch, 'missing');
    const lines: string[] = [];
    try {
      const { spawn, calls } = stub();
      expect(installCli(join(scratch, 'bin2'), { spawn, say: (t: string) => lines.push(t) })).toBe(false);
      expect(calls).toEqual([]);
    } finally {
      for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    expect(lines.join('\n')).toContain('Could not create a temporary folder');
    expect(lines.join('\n')).toContain(MANUAL_HELP);
  });
});
