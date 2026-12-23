/** Compiles sketches with arduino-cli, for the dev server. */
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { modelOf } from '../src/engine/models.ts';
import { CORES, coreSteps, findCli } from '../scripts/cores.mjs';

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

export type CompileResult = { hex: string } | { bin: string } | { error: string; install?: CoreOffer };

/** The data folder of arduino-cli (`directories.data`), where a core is installed. */
async function dataFolder(): Promise<string | undefined> {
  try {
    return (await run(findCli(), ['config', 'get', 'directories.data'], { timeout: 10_000 })).stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

/** What installing the core of a board would do, or nothing for a board that needs no extra core. */
export async function offerOf(board: string): Promise<CoreOffer | undefined> {
  const entry = CORES[board];
  return entry && { board, title: entry.title, core: entry.core, url: entry.url, note: entry.note, where: await dataFolder() };
}

/** Installs the core of a board. Only called after the person said yes in the page. */
export async function installCore(board: string): Promise<{ ok: true } | { error: string }> {
  const entry = CORES[board];
  if (!entry) return { error: 'Unknown board' };
  try {
    for (const args of coreSteps(entry)) await run(findCli(), args, { timeout: 900_000 });
    return { ok: true };
  } catch (error) {
    const { stderr, message } = error as { stderr?: string; message: string };
    return { error: stderr || message };
  }
}

/** `type` is the part type of the chip (`arduino`, `attiny85`); only the boards the program knows are compiled for. */
export async function compile(source: string, type = 'arduino'): Promise<CompileResult> {
  const model = modelOf(type);
  if (!model) return { error: 'Unknown board' };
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
    const { code, stderr, message } = error as { code?: string; stderr?: string; message: string };
    if (code === 'ENOENT') return { error: 'arduino-cli was not found. Install it and run: arduino-cli core install arduino:avr' };
    if (/platform not installed|Platform .* not found|Unknown FQBN/i.test(stderr ?? '')) {
      return { error: `The core for the ${model.title} is not installed. Run: npm run core -- ${model.type}`, install: await offerOf(model.type) };
    }
    // Show "sketch.ino:3:5: error" instead of temporary paths.
    return { error: (stderr || message).replaceAll(join(folder, 'sketch') + '\\', '').replaceAll(join(folder, 'sketch') + '/', '') };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Only pages served by this machine may ask to compile. */
function isLocal(request: IncomingMessage): boolean {
  const host = request.headers.host ?? '';
  const { origin } = request.headers;
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) && (!origin || origin === `http://${host}`);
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
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1000) return reply(413, { error: 'Too long' });
  }
  let board: unknown;
  try {
    ({ board } = JSON.parse(body) as { board?: unknown });
  } catch {
    board = undefined;
  }
  if (typeof board !== 'string' || !CORES[board]) return reply(400, { error: 'Unknown board' });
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
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > MAX_SOURCE) return reply(413, { error: 'The sketch is too long' });
  }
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
