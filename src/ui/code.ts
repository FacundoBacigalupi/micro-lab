import type { DebugInfo } from '../engine/debugger';

/** What the server says a missing core needs (see `CoreOffer` in `server/compile.ts`). */
export interface CoreOffer {
  board: string;
  title: string;
  core: string;
  url: string;
  note: string;
  where?: string;
}

/** `seconds` is how long it took in the browser; without it, the local server compiled. */
export type Compiled = { seconds?: number; noLibrary?: boolean; hex?: string; debug?: DebugInfo; bin?: string; error?: string; install?: CoreOffer; reason?: 'include' | 'incbin' | 'other' | 'long'; name?: string };

/** Installs a core after the person agreed; resolves to an error text, or nothing when it worked. */
export async function installCore(board: string): Promise<string | undefined> {
  try {
    const response = await fetch('/api/core', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ board }) });
    return ((await response.json()) as { error?: string }).error;
  } catch {
    return 'No server';
  }
}

/**
 * Compiles a sketch: in the page when its compiler is there, and otherwise, or for a library it does not have, on the local
 * server. Returns the program or the compiler's complaint; nothing at all when there is no compiler.
 */
export async function compileSketch(source: string, board = 'arduino', downloading?: () => void): Promise<Compiled> {
  const { browserBoards, compileInBrowser, compilerReady } = await import('./browser-compiler');
  if (source.length > MAX_SOURCE || !(await browserBoards()).includes(board)) return compileOnServer(source, board);
  if (!compilerReady(board)) downloading?.();
  const began = performance.now();
  const { hex, bin, debug, error, broken } = await compileInBrowser(source, board);
  if (hex || bin) return { hex, bin, debug, seconds: (performance.now() - began) / 1000 };
  if (broken || missesLibrary(error)) {
    const other = await compileOnServer(source, board);
    if (other.hex || other.bin || other.error) return other;
    return { error, noLibrary: !broken };
  }
  return { error };
}

/** The longest sketch, as the server has it. */
const MAX_SOURCE = 100_000;

/** Whether the compiler stopped at an #include it does not have: arduino-cli may have that library. */
export const missesLibrary = (error = ''): boolean => /fatal error: [^\n]*: No such file or directory/.test(error);

async function compileOnServer(source: string, board: string): Promise<Compiled> {
  try {
    const response = await fetch('/api/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, board }),
    });
    const answer = (await response.json()) as Compiled;
    // The server answers 413 when the sketch is too long (the page tells it in its own language).
    return response.status === 413 ? { ...answer, reason: 'long' } : answer;
  } catch {
    return {};
  }
}

const WORDS: Record<string, string> = {};
const add = (kind: string, words: string) => words.split(' ').forEach((w) => (WORDS[w] = kind));
add('kw', 'if else for while do switch case default break continue return goto const static volatile struct class enum typedef sizeof new delete public private protected unsigned signed extern inline');
add('ty', 'void int long short char float double bool boolean byte word size_t String uint8_t uint16_t uint32_t int8_t int16_t int32_t');
add('co', 'HIGH LOW INPUT OUTPUT INPUT_PULLUP LED_BUILTIN true false null NULL A0 A1 A2 A3 A4 A5 PI');
add('fn', 'setup loop pinMode digitalWrite digitalRead analogRead analogWrite delay delayMicroseconds millis micros map constrain min max abs pow sqrt random randomSeed tone noTone shiftOut shiftIn pulseIn attachInterrupt Serial Servo');

const TOKEN = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(^[ \t]*#[^\n]*)|(\b(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\d+\.?\d*(?:[eE][+-]?\d+)?)[uUlLfF]*\b)|([A-Za-z_]\w*)/gm;

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** HTML of a sketch with its comments, strings, numbers and words wrapped in `<span class="tk-…">`. */
export function highlight(source: string): string {
  let html = '';
  let last = 0;
  for (const m of source.matchAll(TOKEN)) {
    const kind = m[1] ? 'cm' : m[2] ? 'st' : m[3] ? 'pp' : m[4] ? 'nu' : WORDS[m[5]];
    html += escape(source.slice(last, m.index));
    html += kind ? `<span class="tk-${kind}">${escape(m[0])}</span>` : escape(m[0]);
    last = m.index! + m[0].length;
  }
  return html + escape(source.slice(last));
}

/** A line of the sketch the compiler complained about. */
export interface CompileIssue {
  line: number;
  column: number;
  message: string;
}

/** The errors in the compiler's output that point into the sketch (`sketch.ino:3:5: error: ...`), at most one per line. */
export function issuesOf(output: string): CompileIssue[] {
  const issues: CompileIssue[] = [];
  for (const m of output.matchAll(/^sketch\.ino:(\d+):(?:(\d+):)?\s*(?:fatal )?error:\s*(.*)$/gm)) {
    const line = Number(m[1]);
    if (!issues.some((i) => i.line === line)) issues.push({ line, column: Number(m[2] ?? 1), message: m[3].trim() });
  }
  return issues;
}

/** Where `query` starts in `text`, ignoring case; an empty query matches nothing. */
export function findAll(text: string, query: string): number[] {
  const found: number[] = [];
  if (!query) return found;
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) found.push(at);
  return found;
}

/** The line and column (both from 0) of a position in the text. */
export function lineOf(text: string, at: number): { line: number; column: number } {
  const before = text.slice(0, at);
  const start = before.lastIndexOf('\n') + 1;
  return { line: before.split('\n').length - 1, column: at - start };
}

/**
 * Tab over several lines puts two spaces before each one; Shift+Tab takes up to two spaces (or a tab) away from
 * each. Returns the new text and the selection that keeps covering the same lines.
 */
export function shiftLines(text: string, from: number, to: number, outdent: boolean): { text: string; from: number; to: number } {
  const first = text.lastIndexOf('\n', from - 1) + 1;
  // A selection that ends at the start of a line does not include that line.
  const end = to > from && text[to - 1] === '\n' ? to - 1 : to;
  const lineEnd = text.indexOf('\n', end);
  const last = lineEnd < 0 ? text.length : lineEnd;
  let start = from;
  let stop = to;
  let offset = first;
  const lines = text.slice(first, last).split('\n').map((line) => {
    const cut = outdent ? (/^( {1,2}|\t)/.exec(line)?.[0].length ?? 0) : 0;
    const change = outdent ? -cut : 2;
    const body = outdent ? line.slice(cut) : '  ' + line;
    // The caret and the end of the selection move with the lines above them (never before the start of their own line).
    if (from > offset) start += Math.max(change, offset - from);
    if (to > offset) stop += Math.max(change, offset - to);
    offset += line.length + 1;
    return body;
  });
  return { text: text.slice(0, first) + lines.join('\n') + text.slice(last), from: Math.max(first, start), to: Math.max(first, stop) };
}

/** Whether a sketch seems to write to a serial port, its own or one made in software. The comments do not count. */
export function printsText(source: string): boolean {
  return /\bserial\d?\s*\.|SoftwareSerial|\bTX\b/i.test(source.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ''));
}
