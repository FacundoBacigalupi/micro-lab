/** Compiles sketches with arduino-cli, for the dev server. */
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { BOARDS, compileArgs, CORES, coreSteps, findCli } from '../scripts/cores.mjs';
import { debugInfo } from '../scripts/debug-info.mjs';
import type { DebugInfo } from '../src/engine/debugger.ts';
import { refusal, type Refusal } from './source-filter.ts';

const run = promisify(execFile);
/** The longest sketch, in bytes. The body of the request may be longer (JSON escapes make it up to 6 times longer), so this is checked after parsing. */
export const MAX_SOURCE = 100_000;
const MAX_BODY = MAX_SOURCE * 4;
/** How much of a body that is too long is read and thrown away so that the answer reaches the client. */
const DRAIN_LIMIT = 64 * 1024 * 1024;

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

export type CompileResult = { hex: string; debug?: DebugInfo } | { bin: string; debug?: DebugInfo } | { error: string; install?: CoreOffer; reason?: Refusal['reason'] | 'long'; name?: string };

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
/** Installs of different boards run one after the other: they all change the same arduino-cli configuration (`config add`, `update-index`). */
let installs: Promise<unknown> = Promise.resolve();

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
    pending = installs.then(() => install(entry)).finally(() => installing.delete(board));
    installs = pending;
    installing.set(board, pending);
  }
  return pending;
}

async function install(entry: NonNullable<ReturnType<typeof coreOf>>): Promise<{ ok: true } | { error: string }> {
  try {
    for (const args of coreSteps(entry)) await run(findCli(), args, { timeout: 900_000 });
    return { ok: true };
  } catch (error) {
    const { stderr } = error as { stderr?: string };
    return { error: hidePaths(stderr || 'The installation failed.') }; // never `message`: it carries the command line
  }
}

/**
 * Compiling runs other people's code through gcc, which reads files that a sketch names (see `server/source-filter.ts`:
 * a best-effort filter, not a guarantee). Returns the message for the person, or undefined when the source is fine.
 */
export function unsafeSource(source: string): string | undefined {
  return refusal(source)?.error;
}

export { refusal };
export type { Refusal };

/** How many compiles run at once, and how many may wait for a place (each can take up to 120 s and a lot of memory). */
export const MAX_COMPILES = 3;
export const MAX_WAITING = 8;
let running = 0;
const waiting: (() => void)[] = [];

/**
 * Takes a place to compile in: 'busy' when too many are waiting already, 'cancelled' when the client left before its turn
 * (it stops waiting at once and leaves the queue). A place that is taken ('ok') must be given back with `leave`.
 */
async function enter(signal?: AbortSignal): Promise<'ok' | 'busy' | 'cancelled'> {
  if (signal?.aborted) return 'cancelled';
  if (running < MAX_COMPILES) {
    running++;
    return 'ok';
  }
  if (waiting.length >= MAX_WAITING) return 'busy';
  // The place is handed over by `leave`, which does not count it as free in between.
  return new Promise((resolve) => {
    const turn = () => {
      signal?.removeEventListener('abort', gone);
      resolve('ok');
    };
    const gone = () => {
      waiting.splice(waiting.indexOf(turn), 1);
      resolve('cancelled');
    };
    waiting.push(turn);
    signal?.addEventListener('abort', gone, { once: true });
  });
}

function leave(): void {
  const next = waiting.shift();
  if (next) next();
  else running--;
}

const CANCELLED = 'The request was cancelled.';

/** `type` is the part type of the chip (`arduino`, `attiny85`); only the boards the program knows are compiled for. */
export async function compile(source: string, type = 'arduino', signal?: AbortSignal): Promise<CompileResult> {
  if (!modelOf(type)) return { error: 'Unknown board' };
  const refused = refusal(source);
  if (refused) return refused;
  const place = await enter(signal);
  if (place === 'busy') return { error: 'Too many sketches are compiling at once. Try again in a moment.' };
  if (place === 'cancelled') return { error: CANCELLED };
  try {
    return await compileNow(source, type, signal);
  } finally {
    leave();
  }
}

async function compileNow(source: string, type = 'arduino', signal?: AbortSignal): Promise<CompileResult> {
  const model = modelOf(type)!;
  let folder: string | undefined;
  try {
    folder = await mkdtemp(join(tmpdir(), 'micro-lab-'));
    // arduino-cli wants the sketch in a folder with the same name.
    const sketch = join(folder, 'sketch');
    const output = join(folder, 'out');
    await mkdir(sketch);
    await writeFile(join(sketch, 'sketch.ino'), source);
    await run(findCli(), ['compile', '--fqbn', model.fqbn, ...compileArgs(model.fqbn), '--output-dir', output, sketch], { timeout: 120_000, signal });
    // Without the ELF file the sketch runs all the same, only without the debugger.
    const elf = await readFile(join(output, 'sketch.ino.elf')).catch(() => undefined);
    const debug = elf && debugInfo(elf);
    if (model.image === 'bin') return { bin: (await readFile(join(output, 'sketch.ino.bin'))).toString('base64'), debug };
    return { hex: await readFile(join(output, 'sketch.ino.hex'), 'utf8'), debug };
  } catch (error) {
    const { code, stderr, killed } = error as { code?: string; stderr?: string; killed?: boolean };
    if (signal?.aborted) return { error: CANCELLED };
    if (code === 'ENOENT') return { error: 'arduino-cli was not found. Install it and run: arduino-cli core install arduino:avr' };
    if (killed) return { error: 'Compiling took more than 120 s and was stopped.' };
    if (/platform not installed|Platform .* not found|Unknown FQBN/i.test(stderr ?? '')) {
      const how = type === 'arduino' ? 'arduino-cli core install arduino:avr' : `npm run core -- ${type}`;
      return { error: `The core for the ${model.title} is not installed. Run: ${how}`, install: await offerOf(type) };
    }
    // Never `message` of a failure that is not the compiler's: it carries the whole command line and the paths of the temporary folder.
    return { error: hidePaths(stderr || (folder ? 'The compiler failed.' : 'Could not create a temporary folder.'), folder) };
  } finally {
    // A file the compiler still holds (Windows, antivirus) must not replace the result of the compile.
    if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
  }
}

/**
 * Shows "sketch.ino:3:5: error" instead of the temporary folder, and keeps the person's home folder (where arduino-cli keeps
 * its cores and libraries, and where the temporary files of gcc are) out of the text, which goes to a page and may be pasted somewhere.
 */
export function hidePaths(text: string, folder?: string): string {
  const escape = (part: string) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const slash = '[\\\\/]+';
  /** The path as patterns: either kind of slash between its parts; a drive path also as `/c/...` and `//host/C$/...`. */
  const forms = (path: string): string[] => {
    const drive = /^([A-Za-z]):(?:[\\/]|$)/.exec(path);
    const parts = path.split(/[\\/]+/).filter(Boolean);
    if (drive && parts.length < 2) return []; // a drive root alone, like `/`
    if (drive) {
      const rest = parts.slice(1).map(escape).join(slash);
      const tail = rest ? slash + rest : '';
      return [`[\\\\/]{2}[^\\\\/\\s]+${slash}${drive[1]}\\$${tail}`, `${slash}${drive[1]}${tail}`, `${drive[1]}:${tail}`];
    }
    // A root (`/`) alone would turn every slash into the replacement.
    return parts.length ? [slash + parts.map(escape).join(slash)] : [];
  };
  // Not inside a longer name: `/tmp` is not `/tmpfiles` or `/var/tmp`, and `bacig` is not `bacig2`.
  const swap = (path: string, by: string, end = '(?![\\w$~-]|\\.\\w)') => {
    const patterns = forms(path);
    if (!patterns.length) return;
    text = text.replace(new RegExp(`(?<![\\w$~.-])(?:${patterns.join('|')})${end}`, process.platform === 'win32' ? 'gi' : 'g'), by);
  };
  if (folder) {
    swap(join(folder, 'sketch'), '', '[\\\\/]');
    swap(folder, '<tmp>');
  }
  swap(tmpdir(), '<tmp>');
  swap(homedir(), '~');
  return text;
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

/** How long the whole body of a request may take to arrive: it is at most 100 kB from this machine. */
export const BODY_TIMEOUT = 15_000;

/**
 * The body as text; undefined when it is longer than `limit` bytes (what is left is read and thrown away, so the answer
 * can still reach the client: destroying the request resets the connection); 'late' when it takes longer than BODY_TIMEOUT
 * (a client that never ends its body must not keep a connection open for the 5 minutes of the server); 'gone' when the
 * client left. Chunks are joined as bytes: a letter may be split between two.
 */
async function readBody(request: IncomingMessage, limit: number, timeout = BODY_TIMEOUT): Promise<string | undefined | 'late' | 'gone'> {
  // A body that is too long is read and thrown away (up to DRAIN_LIMIT and `timeout`) before the answer: a server that
  // answers and closes while the client is still sending resets the connection, and the client never sees the 413.
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = Number(request.headers['content-length']) > limit;
    const finish = (result: string | undefined | 'late' | 'gone') => {
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => finish(over ? undefined : 'late'), timeout);
    request.on('data', (chunk: Buffer | string) => {
      size += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;
      if (over) {
        if (size > DRAIN_LIMIT) finish(undefined);
        return;
      }
      if (size > limit) {
        over = true;
        chunks.length = 0;
      } else chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    request.on('end', () => finish(over ? undefined : Buffer.concat(chunks).toString('utf8')));
    // 'error' (the connection was reset) and 'close' before 'end' (aborted) both mean nobody is there to answer.
    request.on('error', () => finish('gone'));
    request.on('close', () => finish(request.complete === false ? 'gone' : over ? undefined : Buffer.concat(chunks).toString('utf8')));
  });
}

/** What both handlers answer: JSON, never cached or sniffed; the connection is closed when part of the body was not read. */
function replier(response: ServerResponse) {
  return (status: number, body: object, close = false) => {
    if (response.writableEnded || response.destroyed) return;
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(close ? { Connection: 'close' } : {}) });
    response.end(JSON.stringify(body));
  };
}

/** The answer to a body that was refused before it was parsed (too long, too slow), or undefined when it was read. */
function unread(body: string | undefined | 'late' | 'gone', reply: ReturnType<typeof replier>, tooLong: string, reason?: 'long'): body is undefined | 'late' | 'gone' {
  if (body === 'gone') return true;
  if (body === 'late') reply(408, { error: 'The request took too long to arrive' }, true);
  else if (body === undefined) reply(413, { error: tooLong, ...(reason ? { reason } : {}) }, true);
  return body === undefined || body === 'late';
}

/** POST /api/core with `{ "board": "pico" }`: installs the core after the page asked the person. */
export async function handleCore(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const reply = replier(response);
  if (request.method !== 'POST' || !request.headers['content-type']?.startsWith('application/json') || !isLocal(request)) {
    return reply(403, { error: 'Forbidden' });
  }
  const body = await readBody(request, 1000);
  if (unread(body, reply, 'Too long')) return;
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
  const reply = replier(response);
  // Requiring JSON makes browsers ask permission before any cross-site request.
  if (request.method !== 'POST' || !request.headers['content-type']?.startsWith('application/json') || !isLocal(request)) {
    return reply(403, { error: 'Forbidden' });
  }
  // The sketch is in a JSON string: escapes make the body longer than the source, so the sketch itself is measured after parsing.
  const body = await readBody(request, MAX_BODY);
  if (unread(body, reply, 'The sketch is too long', 'long')) return;
  let source: unknown;
  let board: unknown;
  try {
    ({ source, board } = JSON.parse(body) as { source?: unknown; board?: unknown });
  } catch {
    source = undefined;
  }
  if (typeof source !== 'string') return reply(400, { error: 'Missing source' });
  if (Buffer.byteLength(source) > MAX_SOURCE) return reply(413, { error: 'The sketch is too long', reason: 'long' });
  // A client that leaves (closes the page, aborts the request) gives its place back: it stops waiting, or the compiler is stopped.
  const gone = new AbortController();
  response.on?.('close', () => {
    if (!response.writableFinished) gone.abort();
  });
  reply(200, await compile(source, typeof board === 'string' ? board : 'arduino', gone.signal));
}
