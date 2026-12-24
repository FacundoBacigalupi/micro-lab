import { mkdirSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';

// A fake arduino-cli: counts the installs and lets a test hold them open. Nothing real is installed or compiled.
const calls: string[][] = [];
let release: (() => void) | undefined;
type Done = (error: Error | null, out: { stdout: string; stderr: string }) => void;
/** What a `compile` call of the fake does (default: writes an empty hex and succeeds); a test replaces it. */
/** The time limit the last compile was given. */
let compileTimeout: number | undefined;
let onCompile: ((args: string[], done: Done) => void) | undefined;
vi.mock('node:child_process', () => ({
  execFile: (_file: string, args: string[], options: { timeout?: number }, done: Done) => {
    calls.push(args);
    if (args[0] === 'compile') compileTimeout = options.timeout;
    if (args[0] === 'core' && args[1] === 'install') release = () => done(null, { stdout: '', stderr: '' });
    else if (args[0] === 'compile') (onCompile ?? writeOutput)(args, done);
    else done(null, { stdout: '', stderr: '' });
  },
}));
/** The fake compiler's result: a hex file where the real one would leave it. */
function writeOutput(args: string[], done: Done) {
  const output = args[args.indexOf('--output-dir') + 1];
  mkdirSync(output, { recursive: true });
  writeFileSync(`${output}/sketch.ino.hex`, ':00000001FF\n');
  done(null, { stdout: '', stderr: '' });
}
// The temporary folder is removed through `rm`: a test makes it fail the way a file held by an antivirus does on Windows.
let rmFails = 0;
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  return {
    ...real,
    rm: async (...args: Parameters<typeof real.rm>) => {
      if (rmFails > 0) {
        rmFails--;
        throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
      }
      return real.rm(...args);
    },
  };
});

const { MAX_COMPILES, MAX_WAITING, compile, handleCompile, handleCore, installCore, unsafeSource } = await import('../server/compile');

function call(handler: typeof handleCompile, body: Buffer[] | object, { address = '127.0.0.1', host = 'localhost:5180', origin }: { address?: string; host?: string; origin?: string } = {}) {
  const chunks = Array.isArray(body) ? body : [Buffer.from(JSON.stringify(body))];
  const request = Object.assign(Readable.from(chunks), {
    method: 'POST',
    headers: { 'content-type': 'application/json', host, ...(origin ? { origin } : {}) },
    socket: { remoteAddress: address },
  }) as unknown as IncomingMessage;
  return new Promise<{ status: number; body: { error?: string; ok?: boolean } }>((resolve) => {
    const response = {
      status: 0,
      writeHead(status: number) {
        this.status = status;
      },
      end(text: string) {
        resolve({ status: this.status, body: JSON.parse(text) });
      },
    };
    void handler(request, response as unknown as ServerResponse);
  });
}

afterEach(() => {
  calls.length = 0;
  release = undefined;
  onCompile = undefined;
  rmFails = 0;
});

describe('sketches that name files outside the sketch', () => {
  const bad = [
    '#include "//host/share/x.h"',
    '#include "\\\\host\\share\\x.h"',
    '#include "C:/Windows/x.h"',
    '#include "/etc/x.h"',
    '#include "../x.h"',
    '#include "a/../../x.h"',
    '#include "..\\x.h"',
    '  #  include <//host/x.h>',
    '#include "a\\\n/x.h" \n#include "//h/x.h"',
    'asm(".incbin \\"//host/share/x.bin\\"");',
    'asm(".incbin \\"C:/x.bin\\"");',
    'asm(".incbin \\"\\\\\\\\host\\\\x.bin\\"");',
    'asm(".incbin \\"../x.bin\\"");',
    'asm(".incbin \\"a/../../x.bin\\"");',
  ];
  it.each(bad)('are refused: %s', (source) => {
    expect(unsafeSource(source)).toMatch(/not allowed/);
  });

  it('lets libraries and plain names through', () => {
    for (const source of ['#include <Servo.h>', '#include "name.h"', '#include <avr/pgmspace.h>', '// "C:/x" is a comment\nvoid setup() {}', 'const char* s = "//host/x.h";']) {
      expect(unsafeSource(source), source).toBeUndefined();
    }
  });

  it('compile() answers with the message and runs nothing', async () => {
    const result = await compile('#include "//host/share/x.h"\nvoid setup() {}\nvoid loop() {}');
    expect(result).toEqual({ error: expect.stringContaining('//host/share/x.h'), reason: 'include', name: '//host/share/x.h' });
    expect(await compile('asm(".incbin \\"../x.bin\\"");\nvoid setup() {}\nvoid loop() {}')).toEqual({ error: expect.stringContaining('.incbin'), reason: 'incbin', name: '../x.bin' });
    expect(calls).toEqual([]);
  });
});

describe('request body', () => {
  it('keeps a letter that arrives in two chunks', async () => {
    const bytes = Buffer.from(JSON.stringify({ source: '#include "é/../x.h"' }));
    const cut = bytes.indexOf(0xc3) + 1; // between the two bytes of the é
    const { body } = await call(handleCompile, [bytes.subarray(0, cut), bytes.subarray(cut)]);
    expect(body.error).toContain('"é/../x.h"');
  });

  it('counts the limit in bytes, not letters', async () => {
    const { status } = await call(handleCompile, { source: 'é'.repeat(60_000) });
    expect(status).toBe(413);
    expect((await call(handleCore, { board: 'x'.repeat(600).replaceAll('x', 'é') })).status).toBe(413);
  });
});

describe('board names are not properties of the tables', () => {
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    it(`${name} is an unknown board`, async () => {
      const compiled = await call(handleCompile, { source: 'void setup() {}', board: name });
      expect(compiled.body).toEqual({ error: 'Unknown board' });
      const core = await call(handleCore, { board: name });
      expect(core).toEqual({ status: 400, body: { error: 'Unknown board' } });
      expect(await installCore(name)).toEqual({ error: 'Unknown board' });
      expect(calls).toEqual([]);
    });
  }
});

describe('only this machine', () => {
  const payload = { source: '#include "../x.h"' };
  it('needs a local connection, whatever the headers say', async () => {
    expect((await call(handleCompile, payload, { address: '192.168.1.20' })).status).toBe(403);
    expect((await call(handleCompile, payload, { address: '10.0.0.5', host: 'localhost:5180' })).status).toBe(403);
    expect((await call(handleCore, { board: 'pico' }, { address: '192.168.1.20' })).status).toBe(403);
    for (const address of ['::1', '127.0.0.1', '::ffff:127.0.0.1']) expect((await call(handleCompile, payload, { address })).status, address).toBe(200);
  });
  it('still checks Host and Origin', async () => {
    expect((await call(handleCompile, payload, { host: 'evil.example' })).status).toBe(403);
    expect((await call(handleCompile, payload, { origin: 'http://evil.example' })).status).toBe(403);
  });
});

describe('installing a core', () => {
  it('shares one install between two requests for the same board', async () => {
    const first = installCore('pico');
    const second = installCore('pico');
    await vi.waitFor(() => expect(release).toBeDefined());
    // update-index and the config step ran once, and the install itself is waiting.
    release!();
    expect(await first).toEqual({ ok: true });
    expect(await second).toEqual({ ok: true });
    expect(calls.filter((a) => a[0] === 'core' && a[1] === 'install')).toHaveLength(1);
    // Afterwards a new request installs again.
    const third = installCore('pico');
    await vi.waitFor(() => expect(calls.filter((a) => a[1] === 'install')).toHaveLength(2));
    release!();
    await third;
  });
});

describe('what compile() answers', () => {
  const sketch = 'void setup() {}\nvoid loop() {}';
  const failWith = (error: object) => (_args: string[], done: Done) => done(Object.assign(new Error('failed'), error), { stdout: '', stderr: '' });

  it('is the result even when the temporary folder cannot be removed', async () => {
    rmFails = 100; // every retry of rm fails
    expect(await compile(sketch)).toEqual({ hex: ':00000001FF\n' });
    expect(rmFails).toBeLessThan(100); // it did try to remove the folder
  });

  it('is the error of the compiler, not the one of the removal, when both fail', async () => {
    rmFails = 100;
    onCompile = (_args, done) => done(Object.assign(new Error('failed'), { stderr: 'sketch.ino:3:5: error: nope' }), { stdout: '', stderr: '' });
    expect(await compile(sketch)).toEqual({ error: expect.stringContaining('error: nope') });
  });

  it('says that compiling took more than 120 s when the process was killed, and gives that long', async () => {
    onCompile = failWith({ killed: true });
    expect(await compile(sketch)).toEqual({ error: 'Compiling took more than 120 s and was stopped.' });
    expect(compileTimeout).toBe(120_000);
  });

  it('tells the Uno to install arduino:avr and the other boards to run npm run core', async () => {
    onCompile = failWith({ stderr: 'Error: platform not installed' });
    const uno = await compile(sketch, 'arduino');
    expect(uno).toMatchObject({ error: expect.stringContaining('Run: arduino-cli core install arduino:avr') });
    const pico = await compile(sketch, 'pico');
    expect(pico).toMatchObject({ error: expect.stringContaining('Run: npm run core -- pico'), install: { board: 'pico' } });
    expect((uno as { install?: unknown }).install).toBeUndefined(); // the Uno has no extra core to offer
  });

  it('says that arduino-cli is missing when it cannot be started', async () => {
    onCompile = failWith({ code: 'ENOENT' });
    expect(await compile(sketch)).toEqual({ error: expect.stringContaining('arduino-cli was not found') });
  });
});

describe('compiles at once', () => {
  it('runs at most MAX_COMPILES, queues some more and answers busy past that', async () => {
    const started: (() => void)[] = [];
    onCompile = (args, done) => started.push(() => writeOutput(args, done));
    const compiles = [...Array(MAX_COMPILES + MAX_WAITING + 2)].map(() => compile('void setup() {}\nvoid loop() {}'));
    // The two past the queue are refused at once; the others are running or waiting.
    await vi.waitFor(() => expect(started).toHaveLength(MAX_COMPILES));
    const busy = await Promise.race([compiles[MAX_COMPILES + MAX_WAITING], compiles[MAX_COMPILES + MAX_WAITING + 1]]);
    expect(busy).toEqual({ error: expect.stringContaining('Too many') });
    expect(started).toHaveLength(MAX_COMPILES);
    // Each one that ends lets a waiting one start.
    for (let n = 0; n < MAX_COMPILES + MAX_WAITING; n++) {
      await vi.waitFor(() => expect(started.length).toBeGreaterThan(n));
      expect(started.length - n).toBeLessThanOrEqual(MAX_COMPILES);
      started[n]();
    }
    const results = await Promise.all(compiles);
    expect(results.filter((r) => 'hex' in r)).toHaveLength(MAX_COMPILES + MAX_WAITING);
    expect(results.filter((r) => 'error' in r)).toHaveLength(2);
  });

  it('gives the place back when a compile fails', async () => {
    onCompile = (_args, done) => done(Object.assign(new Error('failed'), { stderr: 'sketch.ino:1:1: error: x' }), { stdout: '', stderr: '' });
    for (let n = 0; n < MAX_COMPILES * 3; n++) expect(await compile('void setup() {}\nvoid loop() {}')).toEqual({ error: expect.stringContaining('error: x') });
  });
});
