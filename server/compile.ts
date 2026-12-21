/** Compiles sketches with arduino-cli, for the dev server. */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { modelOf } from '../src/engine/models.ts';

const run = promisify(execFile);
const MAX_SOURCE = 100_000;

/** ARDUINO_CLI, the default Windows install folder, or whatever is on the PATH. */
export function findCli(): string {
  const installed = join(process.env.ProgramFiles ?? '', 'Arduino CLI', 'arduino-cli.exe');
  return process.env.ARDUINO_CLI ?? (existsSync(installed) ? installed : 'arduino-cli');
}

export type CompileResult = { hex: string } | { bin: string } | { error: string };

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
      return { error: `The core for the ${model.title} is not installed. Run: npm run core -- ${model.type}` };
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
