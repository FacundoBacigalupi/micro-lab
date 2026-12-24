/** Compiles sketches with arduino-cli, for the dev server. */
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { BOARDS, CORES, coreSteps, findCli } from '../scripts/cores.mjs';

const run = promisify(execFile);
const MAX_SOURCE = 100_000;

export { findCli };

/** What a missing core needs, so the page can say it and ask before anything is installed. */
export interface CoreOffer {
  board: string;
  title: string;
  core: string;
  url: string;
  note: string;
  /** The folder arduino-cli keeps its cores in, when it could be read. */
  where?: string;
}

export type CompileResult = { hex: string } | { bin: string } | { error: string; install?: CoreOffer; reason?: Refusal['reason']; name?: string };

/** The data folder of arduino-cli (`directories.data`), where a core is installed. */
async function dataFolder(): Promise<string | undefined> {
  try {
    return (await run(findCli(), ['config', 'get', 'directories.data'], { timeout: 10_000 })).stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

/** The tables are plain objects: `constructor` or `toString` must not count as board names. */
const coreOf = (board: string) => (Object.hasOwn(CORES, board) ? CORES[board as keyof typeof CORES] : undefined);
const modelOf = (type: string) => (Object.hasOwn(BOARDS, type) ? BOARDS[type as keyof typeof BOARDS] : undefined);

/** Installs in progress, by board: a second request (another tab) waits for the same install instead of starting one. */
const installing = new Map<string, Promise<{ ok: true } | { error: string }>>();

/** What installing the core of a board would do, or nothing for a board that needs no extra core. */
export async function offerOf(board: string): Promise<CoreOffer | undefined> {
  const entry = coreOf(board);
  return entry && { board, title: entry.title, core: entry.core, url: entry.url, note: entry.note, where: await dataFolder() };
}

/** Installs the core of a board. Only called after the person said yes in the page. */
export function installCore(board: string): Promise<{ ok: true } | { error: string }> {
  const entry = coreOf(board);
  if (!entry) return Promise.resolve({ error: 'Unknown board' });
  let pending = installing.get(board);
  if (!pending) {
    pending = install(entry).finally(() => installing.delete(board));
    installing.set(board, pending);
  }
  return pending;
}

async function install(entry: NonNullable<ReturnType<typeof coreOf>>): Promise<{ ok: true } | { error: string }> {
  try {
    for (const args of coreSteps(entry)) await run(findCli(), args, { timeout: 900_000 });
    return { ok: true };
  } catch (error) {
    const { stderr, message } = error as { stderr?: string; message: string };
    return { error: stderr || message };
  }
}

/** A name a sketch may point gcc or the assembler at: no drive, no root, no `//` or `\\` network path, no `..`, no stream (`:`). */
const safeName = (name: string) => !/^[\\/]|:|(^|[\\/])\.\.([\\/]|$)/.test(name);

/**
 * Compiling runs other people's code through gcc, which reads any file the #include or .incbin of a sketch names
 * (a network path on Windows makes the machine open it). Only <library.h> and "name.h" are allowed.
 * Returns the message for the person, or undefined when the source is fine.
 */
export function unsafeSource(source: string): string | undefined {
  return refusal(source)?.error;
}

/** Why a sketch is refused: the English message, a code and the file name, so that the page can say it in its own language. */
export interface Refusal {
  error: string;
  reason: 'include' | 'incbin';
  name: string;
}

export function refusal(source: string): Refusal | undefined {
  const text = source.replace(/\\\r?\n/g, '');
  for (const [, name] of text.matchAll(/^[ \t]*#[ \t]*(?:include|include_next|import)[ \t]*["<]([^">\n]*)/gm)) {
    if (!safeName(name)) return { reason: 'include', name, error: `The sketch includes "${name}": absolute paths, network paths and '..' are not allowed; use <Library.h> or "name.h".` };
  }
  for (const [, raw] of text.matchAll(/\.incbin\s*\\?["']?([^"'\s;]*)/g)) {
    const name = raw.replace(/\\$/, ''); // the backslash of an escaped closing quote
    if (!/^[\w.-]+$/.test(name) || !safeName(name)) return { reason: 'incbin', name, error: `The sketch uses .incbin with "${name}": files outside the sketch are not allowed.` };
  }
  return undefined;
}

/** How many compiles run at once, and how many may wait for a place (each can take up to 120 s and a lot of memory). */
export const MAX_COMPILES = 3;
export const MAX_WAITING = 8;
let running = 0;
const waiting: (() => void)[] = [];

/** Takes a place to compile in; false when too many are waiting already. A place that is taken must be given back with `leave`. */
async function enter(): Promise<boolean> {
  if (running < MAX_COMPILES) {
    running++;
    return true;
  }
  if (waiting.length >= MAX_WAITING) return false;
  // The place is handed over by `leave`, which does not count it as free in between.
  await new Promise<void>((resolve) => waiting.push(resolve));
  return true;
}

function leave(): void {
  const next = waiting.shift();
  if (next) next();
  else running--;
}

/** `type` is the part type of the chip (`arduino`, `attiny85`); only the boards the program knows are compiled for. */
export async function compile(source: string, type = 'arduino'): Promise<CompileResult> {
  if (!modelOf(type)) return { error: 'Unknown board' };
  const refused = refusal(source);
  if (refused) return refused;
  if (!(await enter())) return { error: 'Too many sketches are compiling at once. Try again in a moment.' };
  try {
    return await compileNow(source, type);
  } finally {
    leave();
  }
}

async function compileNow(source: string, type = 'arduino'): Promise<CompileResult> {
  const model = modelOf(type)!;
  const folder = await mkdtemp(join(tmpdir(), 'micro-lab-'));
  try {
    // arduino-cli wants the sketch in a folder with the same name.
    const sketch = join(folder, 'sketch');
    const output = join(folder, 'out');
    await mkdir(sketch);
    await writeFile(join(sketch, 'sketch.ino'), source);
    await run(findCli(), ['compile', '--fqbn', model.fqbn, '--output-dir', output, sketch], { timeout: 120_000 });
    if (model.image === 'bin') return { bin: (await readFile(join(output, 'sketch.ino.bin'))).toString('base64') };
    return { hex: await readFile(join(output, 'sketch.ino.hex'), 'utf8') };
  } catch (error) {
    const { code, stderr, message, killed } = error as { code?: string; stderr?: string; message: string; killed?: boolean };
    if (code === 'ENOENT') return { error: 'arduino-cli was not found. Install it and run: arduino-cli core install arduino:avr' };
    if (killed) return { error: 'Compiling took more than 120 s and was stopped.' };
    if (/platform not installed|Platform .* not found|Unknown FQBN/i.test(stderr ?? '')) {
      const how = type === 'arduino' ? 'arduino-cli core install arduino:avr' : `npm run core -- ${type}`;
      return { error: `The core for the ${model.title} is not installed. Run: ${how}`, install: await offerOf(type) };
    }
    // Show "sketch.ino:3:5: error" instead of temporary paths.
    return { error: (stderr || message).replaceAll(join(folder, 'sketch') + '\\', '').replaceAll(join(folder, 'sketch') + '/', '') };
  } finally {
    // A file the compiler still holds (Windows, antivirus) must not replace the result of the compile.
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
  }
}

/** Only pages served by this machine may ask to compile. */
function isLocal(request: IncomingMessage): boolean {
  const host = request.headers.host ?? '';
  const { origin } = request.headers;
  // The headers can be forged by a program on another machine reaching this port: the address of the connection cannot.
  const address = request.socket?.remoteAddress;
  if (address !== '::1' && address !== '127.0.0.1' && address !== '::ffff:127.0.0.1') return false;
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) && (!origin || origin === `http://${host}`);
}

/** The body as text, or undefined when it is longer than `limit` bytes. Chunks are joined as bytes: a letter may be split between two. */
async function readBody(request: IncomingMessage, limit: number): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const piece = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    size += piece.length;
    if (size > limit) return undefined;
    chunks.push(piece);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** POST /api/core with `{ "board": "pico" }`: installs the core after the page asked the person. */
export async function handleCore(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const reply = (status: number, body: object) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  if (request.method !== 'POST' || !request.headers['content-type']?.startsWith('application/json') || !isLocal(request)) {
    return reply(403, { error: 'Forbidden' });
  }
  const body = await readBody(request, 1000);
  if (body === undefined) return reply(413, { error: 'Too long' });
  let board: unknown;
  try {
    ({ board } = JSON.parse(body) as { board?: unknown });
  } catch {
    board = undefined;
  }
  if (typeof board !== 'string' || !coreOf(board)) return reply(400, { error: 'Unknown board' });
  const result = await installCore(board);
  reply('error' in result ? 500 : 200, result);
}

/** POST /api/compile with `{ "source": "..." }`. */
export async function handleCompile(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const reply = (status: number, body: CompileResult) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  // Requiring JSON makes browsers ask permission before any cross-site request.
  if (request.method !== 'POST' || !request.headers['content-type']?.startsWith('application/json') || !isLocal(request)) {
    return reply(403, { error: 'Forbidden' });
  }
  // The sketch is in a JSON string: escapes make it a little longer than the source itself.
  const body = await readBody(request, MAX_SOURCE);
  if (body === undefined) return reply(413, { error: 'The sketch is too long' });
  let source: unknown;
  let board: unknown;
  try {
    ({ source, board } = JSON.parse(body) as { source?: unknown; board?: unknown });
  } catch {
    source = undefined;
  }
  if (typeof source !== 'string') return reply(400, { error: 'Missing source' });
  reply(200, await compile(source, typeof board === 'string' ? board : 'arduino'));
}
