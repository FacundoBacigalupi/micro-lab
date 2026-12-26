/** Serves the files of the compiler that runs inside the page (`npm run browser-compiler` makes them), on the local server only. */
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

const TYPES: Record<string, string> = { mjs: 'text/javascript', wasm: 'application/wasm', json: 'application/json', pack: 'application/octet-stream', md: 'text/markdown; charset=utf-8', a: 'application/octet-stream' };

/** The file a request names, or undefined for anything that is not one of the compiler's. */
export function compilerFile(url = ''): string | undefined {
  const path = url.split('?')[0].replace(/^\//, '');
  return /^(info\.json|files\.pack|README\.md|tools\/(cc1plus|avr-as|avr-ld|avr-objcopy)\.(mjs|wasm)|pico\/(files\.pack|(cc1plus|arm-as|arm-ld|arm-objcopy)\.(mjs|wasm)))$/.test(path) ? path : undefined;
}

export async function handleCompilerFile(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const file = compilerFile(request.url);
  const data = file && (await readFile(join('.compiler', file)).catch(() => undefined));
  if (!file || !data) {
    response.writeHead(404, { 'Content-Type': 'text/plain' });
    response.end('Not found');
    return;
  }
  response.writeHead(200, { 'Content-Type': TYPES[file.slice(file.lastIndexOf('.') + 1)], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  response.end(data);
}
