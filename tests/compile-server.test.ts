import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

// The compiler writes its temporary folders under tmpdir(): use a folder of this test, so that a folder that cannot be
// removed (a test makes `rm` fail) is not left behind in the real one.
const realTemp = mkdtempSync(join(tmpdir(), 'micro-lab-test-'));
for (const name of ['TMPDIR', 'TMP', 'TEMP']) process.env[name] = realTemp;
afterAll(() => rmSync(realTemp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

/** A home folder for the tests of hidePaths, instead of the real one. */
let fakeHome: string | undefined;
vi.mock('node:os', async (original) => {
  const real = await original<typeof import('node:os')>();
  return { ...real, homedir: () => fakeHome ?? real.homedir() };
});

// A fake arduino-cli: counts the installs and lets a test hold them open. Nothing real is installed or compiled.
const calls: string[][] = [];
let release: (() => void) | undefined;
type Done = (error: Error | null, out: { stdout: string; stderr: string }) => void;
/** What a `compile` call of the fake does (default: writes an empty hex and succeeds); a test replaces it. */
/** The time limit the last compile was given. */
let compileTimeout: number | undefined;
let onCompile: ((args: string[], done: Done) => void) | undefined;
/** What the `config` step of an install does (default: succeeds); a test makes it fail. */
let onConfig: ((args: string[], done: Done) => void) | undefined;
vi.mock('node:child_process', () => ({
  execFile: (_file: string, args: string[], options: { timeout?: number; signal?: AbortSignal }, done: Done) => {
    calls.push(args);
    // Like the real one: an aborted signal stops the process and the call fails with an AbortError.
    options.signal?.addEventListener('abort', () => done(Object.assign(new Error('The operation was aborted'), { name: 'AbortError', code: 'ABORT_ERR' }), { stdout: '', stderr: '' }), { once: true });
    if (args[0] === 'compile') compileTimeout = options.timeout;
    if (args[0] === 'core' && args[1] === 'install') release = () => done(null, { stdout: '', stderr: '' });
    else if (args[0] === 'compile') (onCompile ?? writeOutput)(args, done);
    else if (args[0] === 'config' && onConfig) onConfig(args, done);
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

const { BODY_TIMEOUT, MAX_COMPILES, MAX_SOURCE, MAX_WAITING, compile, handleCompile, handleCore, hidePaths, installCore, unsafeSource } = await import('../server/compile');

type Answer = { status: number; body: { error?: string; ok?: boolean }; headers: Record<string, string> };
/** A request that sends `body` (an object, or the chunks) and a response that records the answer; `response.emit('close')` is the client leaving. */
function fake(body: Buffer[] | object | Readable, { address = '127.0.0.1', host = 'localhost:5180', origin, headers = {} }: { address?: string; host?: string; origin?: string; headers?: Record<string, string> } = {}) {
  const chunks = Array.isArray(body) ? body : [Buffer.from(JSON.stringify(body))];
  const request = Object.assign(body instanceof Readable ? body : Readable.from(chunks), {
    method: 'POST',
    headers: { 'content-type': 'application/json', host, ...(origin ? { origin } : {}), ...headers },
    socket: { remoteAddress: address },
  }) as unknown as IncomingMessage;
  return { request, ...fakeResponse() };
}
function fakeResponse() {
  let finish: (answer: Answer) => void;
  const answered = new Promise<Answer>((resolve) => (finish = resolve));
  const response = Object.assign(new EventEmitter(), {
    status: 0,
    headers: {} as Record<string, string>,
    writableEnded: false,
    writableFinished: false,
    destroyed: false,
    writeHead(status: number, headers: Record<string, string> = {}) {
      this.status = status;
      this.headers = headers;
    },
    end(text: string) {
      this.writableEnded = this.writableFinished = true;
      finish({ status: this.status, body: JSON.parse(text), headers: this.headers });
    },
  });
  return { response, answered };
}
function call(handler: typeof handleCompile, body: Buffer[] | object, options: Parameters<typeof fake>[1] = {}) {
  const { request, response, answered } = fake(body, options);
  void handler(request, response as unknown as ServerResponse);
  return answered;
}

afterEach(() => {
  calls.length = 0;
  release = undefined;
  onCompile = undefined;
  onConfig = undefined;
  fakeHome = undefined;
  rmFails = 0;
});

describe('sketches that name files outside the sketch', () => {
  // The forms that are refused, and the sketches that must pass, are in tests/source-filter.test.ts.
  it('are refused with the message', () => {
    expect(unsafeSource('#include "//host/share/x.h"')).toMatch(/not allowed/);
    expect(unsafeSource('#include "../x.h"')).toMatch(/not allowed/);
    expect(unsafeSource('#include <Servo.h>\n// "C:/x" is a comment\nvoid setup() {}')).toBeUndefined();
  });

  it('compile() answers with the message and runs nothing', async () => {
    const result = await compile('#include "//host/share/x.h"\nvoid setup() {}\nvoid loop() {}');
    expect(result).toEqual({ error: expect.stringContaining('//host/share/x.h'), reason: 'include', name: '//host/share/x.h' });
    expect(await compile('asm(".incbin \\"../x.bin\\"");\nvoid setup() {}\nvoid loop() {}')).toEqual({ error: expect.stringContaining('incbin'), reason: 'incbin', name: '../x.bin' });
    expect(await compile('#define H "C:/x/canary.h"\n#include H\nvoid setup() {}\nvoid loop() {}')).toMatchObject({ reason: 'include', name: 'H' });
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

  it('measures the sketch, not the JSON: escapes may make the body up to four times longer', async () => {
    const long = '\n'.repeat(MAX_SOURCE); // each newline is two bytes in the JSON
    expect((await call(handleCompile, { source: long })).status).toBe(200);
    const over = await call(handleCompile, { source: '\n'.repeat(MAX_SOURCE + 1) });
    expect(over).toMatchObject({ status: 413, body: { error: 'The sketch is too long', reason: 'long' } });
    // Over four times the limit it is refused before it is parsed, and says the same.
    expect(await call(handleCompile, { source: '\n'.repeat(MAX_SOURCE * 2 + 10) })).toMatchObject({ status: 413, body: { reason: 'long' } });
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
      expect(core).toMatchObject({ status: 400, body: { error: 'Unknown board' } });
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

describe('installing cores of different boards', () => {
  it('one after the other: they share the arduino-cli configuration', async () => {
    const pico = installCore('pico');
    const tiny = installCore('attiny85');
    await vi.waitFor(() => expect(release).toBeDefined());
    // The first board is at its `core install`, held open; the second has not started its `config add`.
    expect(calls.filter((a) => a[0] === 'config')).toHaveLength(1);
    expect(calls.filter((a) => a[1] === 'update-index')).toHaveLength(1);
    release!();
    release = undefined;
    expect(await pico).toEqual({ ok: true });
    await vi.waitFor(() => expect(release).toBeDefined());
    expect(calls.filter((a) => a[0] === 'config')).toHaveLength(2);
    release!();
    expect(await tiny).toEqual({ ok: true });
    expect(calls.filter((a) => a[0] === 'core' && a[1] === 'install').map((a) => a[2])).toEqual(['rp2040:rp2040', 'attiny:avr']);
  });

  it('a failed install does not stop the next one', async () => {
    onConfig = (_args, done) => done(Object.assign(new Error('failed'), { stderr: 'no network' }), { stdout: '', stderr: '' });
    expect(await installCore('pico')).toEqual({ error: 'no network' });
    onConfig = undefined;
    const tiny = installCore('attiny85');
    await vi.waitFor(() => expect(release).toBeDefined());
    release!();
    expect(await tiny).toEqual({ ok: true });
  });

  it('the error hides the paths of the machine, and never shows the command line', async () => {
    onConfig = (_args, done) => done(Object.assign(new Error(`Command failed: arduino-cli config add ${homedir()}`), { stderr: `cannot write ${homedir()}/Arduino15/arduino-cli.yaml` }), { stdout: '', stderr: '' });
    expect(await installCore('pico')).toEqual({ error: 'cannot write ~/Arduino15/arduino-cli.yaml' });
    onConfig = (_args, done) => done(Object.assign(new Error(`Command failed: arduino-cli config add ${homedir()}`), {}), { stdout: '', stderr: '' });
    expect(await installCore('pico')).toEqual({ error: 'The installation failed.' });
  });
});

describe('what compile() answers', () => {
  const sketch = 'void setup() {}\nvoid loop() {}';
  const failWith = (error: object) => (_args: string[], done: Done) => done(Object.assign(new Error('failed'), error), { stdout: '', stderr: '' });

  it('is the result even when the temporary folder cannot be removed', async () => {
    rmFails = 100; // every retry of rm fails
    expect(await compile(sketch)).toEqual({ hex: ':00000001FF\n' });
    expect(rmFails).toBeLessThan(100); // it did try to remove the folder
    expect(readdirSync(realTemp).some((name) => name.startsWith('micro-lab-'))).toBe(true); // and left it, in the folder of this test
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

describe('clients that leave', () => {
  const sketch = 'void setup() {}\nvoid loop() {}';

  it('a waiting compile leaves the queue when its client aborts, and a running one is stopped: the places are free again', async () => {
    onCompile = () => undefined; // never ends by itself
    const clients = [...Array(MAX_COMPILES + MAX_WAITING)].map(() => {
      const gone = new AbortController();
      return { gone, result: compile(sketch, 'arduino', gone.signal) };
    });
    await vi.waitFor(() => expect(calls.filter((a) => a[0] === 'compile')).toHaveLength(MAX_COMPILES));
    // The queue is full: one more is refused.
    expect(await compile(sketch)).toEqual({ error: expect.stringContaining('Too many') });
    // The waiting ones leave without having started anything.
    for (const { gone } of clients.slice(MAX_COMPILES)) gone.abort();
    expect(await Promise.all(clients.slice(MAX_COMPILES).map((c) => c.result))).toEqual(Array(MAX_WAITING).fill({ error: expect.stringContaining('cancelled') }));
    expect(calls.filter((a) => a[0] === 'compile')).toHaveLength(MAX_COMPILES);
    // The running ones are stopped.
    for (const { gone } of clients.slice(0, MAX_COMPILES)) gone.abort();
    expect(await Promise.all(clients.slice(0, MAX_COMPILES).map((c) => c.result))).toEqual(Array(MAX_COMPILES).fill({ error: expect.stringContaining('cancelled') }));
    // Everything is free: MAX_COMPILES + MAX_WAITING new ones are accepted again.
    onCompile = undefined;
    const again = await Promise.all([...Array(MAX_COMPILES + MAX_WAITING)].map(() => compile(sketch)));
    expect(again.every((r) => 'hex' in r)).toBe(true);
  });

  it('a compile whose client left before its turn never starts', async () => {
    const gone = new AbortController();
    gone.abort();
    expect(await compile(sketch, 'arduino', gone.signal)).toEqual({ error: expect.stringContaining('cancelled') });
    expect(calls).toEqual([]);
  });

  it('handleCompile stops the compile when the response closes before it was finished', async () => {
    onCompile = () => undefined;
    const { request, response, answered } = fake({ source: sketch });
    void handleCompile(request, response as unknown as ServerResponse);
    await vi.waitFor(() => expect(calls.filter((a) => a[0] === 'compile')).toHaveLength(1));
    response.emit('close');
    expect(await answered).toMatchObject({ status: 200, body: { error: expect.stringContaining('cancelled') } });
  });

  it('a client that aborts in the middle of its body gets nothing and takes no place', async () => {
    const body = new Readable({ read() {} });
    const request = Object.assign(body, { method: 'POST', headers: { 'content-type': 'application/json', host: 'localhost:5180' }, socket: { remoteAddress: '::1' } }) as unknown as IncomingMessage;
    const { response } = fakeResponse();
    const handled = handleCompile(request, response as unknown as ServerResponse);
    body.push('{"sou');
    body.destroy(Object.assign(new Error('aborted'), { code: 'ECONNRESET' }));
    await expect(handled).resolves.toBeUndefined();
    expect(response.status).toBe(0);
    expect(calls).toEqual([]);
  });
});

describe('bodies that do not arrive', () => {
  it('a body that never ends is answered with 408 after BODY_TIMEOUT and the connection is closed', async () => {
    vi.useFakeTimers();
    try {
      const body = new Readable({ read() {} });
      body.push('{"source": "void');
      const request = Object.assign(body, { method: 'POST', headers: { 'content-type': 'application/json', host: 'localhost:5180' }, socket: { remoteAddress: '::1' } }) as unknown as IncomingMessage;
      const { response, answered } = fakeResponse();
      void handleCompile(request, response as unknown as ServerResponse);
      await vi.advanceTimersByTimeAsync(BODY_TIMEOUT - 1);
      expect(response.status).toBe(0);
      await vi.advanceTimersByTimeAsync(2);
      expect(await answered).toMatchObject({ status: 408, headers: { Connection: 'close' } });
      expect(calls).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a body that is too long is refused after it was read and thrown away, so that the 413 reaches the client, and the request is not destroyed', async () => {
    const early = fake(Readable.from([Buffer.alloc(100_000), Buffer.alloc(100_000)], { autoDestroy: false }), { headers: { 'content-length': '5000000' } });
    void handleCompile(early.request, early.response as unknown as ServerResponse);
    expect(await early.answered).toMatchObject({ status: 413, headers: { Connection: 'close' } });
    expect(early.request.readableEnded).toBe(true); // answered only when the client had finished sending
    expect(early.request.destroyed).toBe(false);
    const late = fake(Readable.from([Buffer.alloc(150_000), Buffer.alloc(150_000), Buffer.alloc(150_000)], { autoDestroy: false }));
    void handleCompile(late.request, late.response as unknown as ServerResponse);
    expect(await late.answered).toMatchObject({ status: 413, headers: { Connection: 'close' } });
    expect(late.request.readableEnded).toBe(true);
    expect(late.request.destroyed).toBe(false); // a destroyed request resets the connection before the client reads the 413
  });

  it('a body that is too long and never ends is answered with 413 after the time limit, not 408', async () => {
    vi.useFakeTimers();
    try {
      const body = new Readable({ read() {} });
      body.push(Buffer.alloc(MAX_SOURCE * 5));
      const request = Object.assign(body, { method: 'POST', headers: { 'content-type': 'application/json', host: 'localhost:5180' }, socket: { remoteAddress: '::1' } }) as unknown as IncomingMessage;
      const { response, answered } = fakeResponse();
      void handleCompile(request, response as unknown as ServerResponse);
      await vi.advanceTimersByTimeAsync(BODY_TIMEOUT + 1);
      expect(await answered).toMatchObject({ status: 413, body: { reason: 'long' } });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('what is sent back', () => {
  it('is JSON that is not cached or sniffed', async () => {
    expect((await call(handleCompile, { source: 1 })).headers).toEqual({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    expect((await call(handleCore, { board: 'nope' })).headers['X-Content-Type-Options']).toBe('nosniff');
  });
  it.each(['null', '[]', '{', '"x"', '42'])('the body %s is a 400, not a crash', async (text) => {
    expect((await call(handleCompile, [Buffer.from(text)])).status).toBe(400);
    expect((await call(handleCore, [Buffer.from(text)])).status).toBe(400);
  });
  it('a board that is not a string compiles for the Uno, and the answer carries no temporary or home path', async () => {
    onCompile = (_args, done) => done(Object.assign(new Error(`Command failed: ${tmpdir()}`), { stderr: `${tmpdir()}\\ccX.ltrans0.o: in function main\n${homedir()}/Arduino15/packages/x.cpp:4: error` }), { stdout: '', stderr: '' });
    const { body } = await call(handleCompile, { source: 'void setup() {}', board: { x: 1 } });
    expect(body.error).toContain('error');
    expect(body.error).not.toContain(tmpdir());
    expect(body.error).not.toContain(homedir());
  });
  it('hidePaths: the sketch folder disappears, other paths of the machine are replaced, either slash', () => {
    const folder = `${tmpdir()}/micro-lab-abc123`;
    const text = hidePaths(`${folder}/sketch/sketch.ino:3:5: error\n${folder.replaceAll('/', '\\')}\\out\\x\n${homedir().replaceAll('/', '\\')}\\Arduino15\\y.cpp`, folder);
    expect(text).toBe('sketch.ino:3:5: error\n<tmp>\\out\\x\n~\\Arduino15\\y.cpp');
  });
  it('hidePaths: a path ends where its folder name ends, and a root is never a home', () => {
    const home = homedir();
    expect(hidePaths(`${home}2/x and ${home}.old/y`)).toBe(`${home}2/x and ${home}.old/y`);
    expect(hidePaths(`${home}/x`)).toBe('~/x');
    expect(hidePaths(`in ${home}.`)).toBe('in ~.');
    expect(hidePaths(`(${home})`)).toBe('(~)');
    fakeHome = '/nowhere/home';
    expect(hidePaths(`${tmpdir()}files/a and /var${tmpdir()}/b`)).toBe(`${tmpdir()}files/a and /var${tmpdir()}/b`);
    fakeHome = '/';
    expect(hidePaths('/usr/lib/x and /a/b')).toBe('/usr/lib/x and /a/b');
    fakeHome = 'C:\\';
    expect(hidePaths('C:\\Windows\\x')).toBe('C:\\Windows\\x');
  });
  it('hidePaths: the forms of a Windows path (drive with either slash, /c/ and //host/C$/)', () => {
    fakeHome = 'C:\\Users\\bacig';
    const win = process.platform === 'win32';
    expect(hidePaths('C:/Users/bacig/x.cpp:1 and C:\\Users\\bacig\\y')).toBe(win ? '~/x.cpp:1 and ~\\y' : 'C:/Users/bacig/x.cpp:1 and C:\\Users\\bacig\\y');
    // These forms only exist on Windows (Git Bash and UNC paths to the own drive).
    if (win) {
      expect(hidePaths('/c/Users/bacig/x and //localhost/C$/Users/bacig/y and \\\\pc\\c$\\users\\bacig\\z')).toBe('~/x and ~/y and ~\\z');
      expect(hidePaths('C:\\Users\\bacig2\\x /c/Users/bacig2/x')).toBe('C:\\Users\\bacig2\\x /c/Users/bacig2/x');
    }
  });
  it('an error that is not the compiler\'s does not carry the command line', async () => {
    onCompile = (_args, done) => done(Object.assign(new Error(`Command failed: arduino-cli compile ${tmpdir()}/micro-lab-q/sketch`), {}), { stdout: '', stderr: '' });
    const { body } = await call(handleCompile, { source: 'void setup() {}' });
    expect(body.error).toBe('The compiler failed.');
  });
});
