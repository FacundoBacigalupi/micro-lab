import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';

// A fake arduino-cli: counts the installs and lets a test hold them open. Nothing real is installed or compiled.
const calls: string[][] = [];
let release: (() => void) | undefined;
vi.mock('node:child_process', () => ({
  execFile: (_file: string, args: string[], _options: unknown, done: (error: Error | null, out: { stdout: string; stderr: string }) => void) => {
    calls.push(args);
    if (args[0] === 'core' && args[1] === 'install') release = () => done(null, { stdout: '', stderr: '' });
    else done(null, { stdout: '', stderr: '' });
  },
}));

const { compile, handleCompile, handleCore, installCore, unsafeSource } = await import('../server/compile');

function call(handler: typeof handleCompile, body: Buffer[] | object, { address = '127.0.0.1', host = 'localhost:5180', origin }: { address?: string; host?: string; origin?: string } = {}) {
  const chunks = Array.isArray(body) ? body : [Buffer.from(JSON.stringify(body))];
  const request = Object.assign(Readable.from(chunks), {
    method: 'POST',
    headers: { 'content-type': 'application/json', host, ...(origin ? { origin } : {}) },
    socket: { remoteAddress: address },
  }) as unknown as IncomingMessage;
  return new Promise<{ status: number; body: { error?: string; ok?: boolean } }>((resolve) => {
    const response = {
      writeHead(status: number) {
        this.status = status;
      },
      end(text: string) {
        resolve({ status: this.status, body: JSON.parse(text) });
      },
      status: 0,
    } as unknown as ServerResponse & { status: number };
    void handler(request, response);
  });
}

afterEach(() => {
  calls.length = 0;
  release = undefined;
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
    expect(result).toEqual({ error: expect.stringContaining('//host/share/x.h') });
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
