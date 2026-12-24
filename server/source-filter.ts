/**
 * A best-effort filter for sketches, run before gcc sees them. It is NOT a guarantee.
 *
 * gcc reads any file a sketch names (#include, #line, __has_include, #pragma GCC dependency, #embed) and the assembler
 * reads any file `.incbin` or `.include` names; on Windows a `//host/share` path makes the machine open a network
 * connection (and send NTLM credentials). The filter reads the sketch the way the preprocessor does (spliced lines,
 * comments, string and character literals, digraphs, a byte order mark) and then:
 *  - allows `#include` only followed directly by a literal "name" or <name> that is a plain name (no drive, no root,
 *    no `//`, no `..`, no `:`, no device name), and refuses any other directive that is not on a short list;
 *  - refuses `#include_next`, `#embed`, `#line` and `# N "file"` with a file name, `#pragma` that names a file,
 *    `__has_include`/`__has_embed` with anything but a plain literal name;
 *  - refuses `.incbin`, `.include` and assembler macros in any string after decoding escapes and joining adjacent
 *    literals (so a sketch whose string merely contains the word incbin is refused too);
 *  - refuses `asm` whose template is not made of string literals only, `##` token pasting (it can build the word asm),
 *    and an asm template that builds a directive name with an operand (`.%0`).
 * Macros and stringizing can still build text the filter does not follow, and gcc has no option that stops it reading
 * outside the sketch, core and library folders (checked: nothing short of -nostdinc, which the cores need). So a
 * sketch from someone you do not trust is still a risk: read it before compiling it.
 */

/** Why a sketch is refused: the English message, a code and the text that was refused, so that the page can say it in its own language. */
export interface Refusal {
  error: string;
  reason: 'include' | 'incbin' | 'other';
  name: string;
}

const BLANK = '[ \\t\\f\\v\\0]';
const OPEN = '\u0001'; // a string literal: OPEN index CLOSE
const CLOSE = '\u0002';
const HEAD = '\u0003'; // a header name after #include: HEAD index CLOSE
const SAFE_NAME = /^[\w.+\- ]+(?:\/[\w.+\- ]+)*$/;
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

/** A name a sketch may include: plain, relative, inside the folders gcc already searches. */
export function safeInclude(name: string): boolean {
  if (!SAFE_NAME.test(name)) return false;
  return name.split('/').every((part) => !/^\.+$/.test(part) && !DEVICE.test(part.trim()));
}

interface Scanned {
  /** The code with comments removed and literals replaced by placeholders. */
  code: string;
  /** Decoded string literals, as the compiler reads them (escapes done). */
  strings: string[];
  /** The same literals with `\x` taking exactly two digits (gcc takes all of them; check both). */
  strings2: string[];
  headers: { open: string; name: string; closed: boolean }[];
}

const HEADER_WORDS = new Set(['include', 'import', 'include_next', '__include_macros', 'embed']);
const HAS_WORDS = new Set(['__has_include', '__has_include_next', '__has_embed']);
const SIMPLE: Record<string, string> = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v', e: '\x1b', '?': '?', '\\': '\\', '"': '"', "'": "'" };

function decode(raw: string, twoDigits: boolean): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== '\\') {
      out += raw[i];
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    if (next === 'x') {
      const digits = /^[0-9a-fA-F]+/.exec(raw.slice(i + 1))?.[0] ?? '';
      const used = twoDigits ? digits.slice(0, 2) : digits;
      out += String.fromCodePoint(parseInt(used || '0', 16) & 0x10ffff);
      i += used.length;
    } else if (/[0-7]/.test(next)) {
      const digits = /^[0-7]{1,3}/.exec(raw.slice(i))![0];
      out += String.fromCharCode(parseInt(digits, 8));
      i += digits.length - 1;
    } else if (next === 'u' || next === 'U') {
      const digits = new RegExp(`^[0-9a-fA-F]{${next === 'u' ? 4 : 8}}`).exec(raw.slice(i + 1))?.[0];
      if (digits) {
        out += String.fromCodePoint(Math.min(parseInt(digits, 16), 0x10ffff));
        i += digits.length;
      } else out += next;
    } else out += SIMPLE[next] ?? next;
  }
  return out;
}

/** Splices lines like the preprocessor (a backslash, blanks and a newline vanish), then removes comments and replaces literals. */
function scan(text: string): Scanned {
  text = text.replace(/^\uFEFF/, '').replace(/\\[ \t\f\v]*(?:\r\n|\n|\r)/g, '').replace(/\r\n?/g, '\n');
  const strings: string[] = [];
  const strings2: string[] = [];
  const headers: Scanned['headers'] = [];
  let code = '';
  let i = 0;
  // 'hash': after a #; 'word': inside the word that follows it; 'header': a header name may come next; 'paren': after __has_include.
  let state = 'none' as 'none' | 'hash' | 'header' | 'paren';
  let word = '';
  const endWord = () => {
    if (!word) return;
    if (state === 'hash') state = HEADER_WORDS.has(word) ? 'header' : 'none';
    else state = HAS_WORDS.has(word) ? 'paren' : 'none';
    word = '';
  };
  const literal = (quote: string, start: number) => {
    // Strings and characters end at the end of the line, as an unterminated one does for the compiler.
    let j = start + 1;
    while (j < text.length && text[j] !== quote && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
    const raw = text.slice(start + 1, j);
    return { raw, end: text[j] === quote ? j + 1 : j };
  };
  while (i < text.length) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (two === '//') {
      endWord();
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (two === '/*') {
      endWord();
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
      code += ' ';
      continue;
    }
    if (/[ \t\f\v\0]/.test(c)) {
      endWord();
      code += ' ';
      i++;
      continue;
    }
    if (c === '\n') {
      endWord();
      state = 'none';
      code += c;
      i++;
      continue;
    }
    if (/[A-Za-z_$]/.test(c) || (word && /\d/.test(c))) {
      // A raw string: R"delim( ... )delim", with an optional prefix, is a literal whatever it contains.
      const raw = /^(?:u8|u|U|L)?R"([^ ()\\\t\v\f\n]{0,16})\(/.exec(text.slice(i, i + 24));
      if (raw && !word) {
        const close = `)${raw[1]}"`;
        const from = i + raw[0].length;
        const end = text.indexOf(close, from);
        const body = text.slice(from, end < 0 ? text.length : end);
        strings.push(body);
        strings2.push(body);
        code += `${OPEN}${strings.length - 1}${CLOSE}`;
        i = end < 0 ? text.length : end + close.length;
        state = 'none';
        continue;
      }
      word += c;
      code += c;
      i++;
      continue;
    }
    // A number's separator ('), or anything that is not a word character, ends a word.
    endWord();
    if ((state === 'header' || state === 'paren') && (c === '"' || c === '<')) {
      const closing = c === '"' ? '"' : '>';
      let j = i + 1;
      while (j < text.length && text[j] !== closing && text[j] !== '\n') j++;
      headers.push({ open: c, name: text.slice(i + 1, j), closed: text[j] === closing });
      code += `${HEAD}${headers.length - 1}${CLOSE}`;
      i = text[j] === closing ? j + 1 : j;
      state = 'none';
      continue;
    }
    if (c === '"' || (c === "'" && !/\d/.test(code.at(-1) ?? ''))) {
      const { raw, end } = literal(c, i);
      if (c === '"') {
        strings.push(decode(raw, false));
        strings2.push(decode(raw, true));
        code += `${OPEN}${strings.length - 1}${CLOSE}`;
      } else code += "'c'";
      i = end;
      state = 'none';
      continue;
    }
    if (c === '#' || two === '%:') {
      code += '#';
      i += c === '#' ? 1 : 2;
      state = 'hash';
      continue;
    }
    if (c === '(' && state === 'paren') {
      code += c;
      i++;
      state = 'header';
      continue;
    }
    state = 'none';
    code += c;
    i++;
  }
  endWord();
  return { code, strings, strings2, headers };
}

const refuse = (reason: Refusal['reason'], name: string, why: string): Refusal => ({ reason, name, error: why });
const NOT_ALLOWED = (name: string) => `The sketch includes "${name}": absolute paths, network paths and '..' are not allowed; use <Library.h> or "name.h".`;
const OTHER = (name: string, what: string) => `The sketch uses ${what} ("${name}"), which can read files outside the sketch. This is a best-effort filter: use only <Library.h> or "name.h" and plain assembly.`;

const DIRECTIVES = new Set(['define', 'undef', 'if', 'ifdef', 'ifndef', 'else', 'elif', 'elifdef', 'elifndef', 'endif', 'error', 'warning', 'pragma', 'ident', 'sccs', 'assert', 'unassert']);

/** Puts the literals back so that a message or a test can look at the text of a line. */
const restore = (s: Scanned, line: string) =>
  line.replace(new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'g'), (_m, n) => JSON.stringify(s.strings[+n])).replace(new RegExp(`${HEAD}(\\d+)${CLOSE}`, 'g'), (_m, n) => `${s.headers[+n].open}${s.headers[+n].name}`);

function checkDirective(s: Scanned, name: string, rest: string, atStart: boolean): Refusal | undefined {
  const shown = restore(s, rest).trim();
  if (name === 'include' || name === 'import') {
    const m = new RegExp(`^${BLANK}*${HEAD}(\\d+)${CLOSE}`).exec(rest);
    if (!m) return refuse('include', shown, `The sketch includes "${shown}" through a macro or an unusual form: only #include "name.h" and #include <Library.h> with the name written out are allowed.`);
    const header = s.headers[+m[1]];
    if (!header.closed || !safeInclude(header.name)) return refuse('include', header.name, NOT_ALLOWED(header.name));
    return undefined;
  }
  if (!atStart) return HEADER_WORDS.has(name) || name === 'line' ? refuse('other', `#${name}`, OTHER(`#${name}`, `the directive #${name}`)) : undefined; // else a stringizing # inside a macro
  if (/^\d+$/.test(name)) {
    // `# 1 "file"` (a line marker): gcc then prints lines of that file in its messages.
    return /^[\s\d]*$/.test(rest) ? undefined : refuse('other', `# ${name} ${shown}`, OTHER(`# ${name} ${shown}`, 'a line marker with a file name'));
  }
  if (name === 'line') return /^\s*\d+\s*$/.test(rest) ? undefined : refuse('other', `#line ${shown}`, OTHER(`#line ${shown}`, '#line with a file name or a macro'));
  if (name === 'pragma') {
    return /dependency|pch_preprocess|include|embed/i.test(shown) ? refuse('other', `#pragma ${shown}`, OTHER(`#pragma ${shown}`, 'a #pragma that names a file')) : undefined;
  }
  if (!name || DIRECTIVES.has(name)) return undefined; // the null directive, or one that reads nothing
  return refuse('other', `#${name}`, OTHER(`#${name}`, `the directive #${name}`));
}

/** Directives: every one that starts a line (whitelist) and any include-like word after a # elsewhere. */
function checkDirectives(s: Scanned): Refusal | undefined {
  const code = s.code;
  for (const m of code.matchAll(new RegExp(`#${BLANK}*(\\w*)`, 'g'))) {
    const lineStart = code.lastIndexOf('\n', m.index! - 1) + 1;
    const atStart = /^[ ]*$/.test(code.slice(lineStart, m.index));
    const end = m.index! + m[0].length;
    const lineEnd = code.indexOf('\n', end);
    const found = checkDirective(s, m[1], code.slice(end, lineEnd < 0 ? code.length : lineEnd), atStart);
    if (found) return found;
  }
  return undefined;
}

const QUALIFIERS = /^(?:volatile|__volatile__|__volatile|inline|__inline__|__inline|goto)\b/;

function checkAsm(s: Scanned): Refusal | undefined {
  const { code } = s;
  for (const m of code.matchAll(/(?<![\w$])(?:asm|__asm__|__asm)(?![\w$])/g)) {
    let rest = code.slice(m.index! + m[0].length).replace(/^\s+/, '');
    for (let q = QUALIFIERS.exec(rest); q; q = QUALIFIERS.exec(rest)) rest = rest.slice(q[0].length).replace(/^\s+/, '');
    const open = new RegExp(`^\\(\\s*((?:${OPEN}\\d+${CLOSE}\\s*)+)(?=[:)])`).exec(rest);
    if (!open) return refuse('other', 'asm', 'The sketch uses asm with an argument that is not written out as string literals: that could build an .incbin or .include, so it is not allowed (best-effort filter).');
    for (const n of open[1].match(/\d+/g)!) {
      for (const text of [s.strings[+n], s.strings2[+n]]) {
        if (/\.[a-z_]*%(?!%)/i.test(text)) return refuse('other', 'asm', 'The sketch builds an assembler directive from an operand (".%0"), which could be .incbin; it is not allowed (best-effort filter).');
      }
    }
  }
  return undefined;
}

function checkStrings(s: Scanned): Refusal | undefined {
  // Adjacent literals are one: ".inc" "bin" is ".incbin". Look at each form of decoding.
  const runs = (list: string[]) => [...s.code.matchAll(new RegExp(`(?:${OPEN}\\d+${CLOSE}[ \\n]*)+`, 'g'))].map((m) => m[0].match(/\d+/g)!.map((n) => list[+n]).join(''));
  for (const text of [...runs(s.strings), ...runs(s.strings2), ...s.strings, ...s.strings2]) {
    const low = text.toLowerCase();
    if (/incbin|\.include/.test(low)) return refuse('incbin', /(?:incbin|\.include)\s*\\?"?([^"\s;]*)/i.exec(text)?.[1] ?? '', 'A string of the sketch contains "incbin" or ".include": those assembler directives read files outside the sketch, so any string with that text is refused (best-effort filter; rename the text if it is only a message).');
    if (/\.(?:macro|irp|irpc|altmacro)\b/.test(low)) return refuse('other', 'macro', 'A string of the sketch contains an assembler macro directive, which can build .incbin; it is not allowed (best-effort filter).');
  }
  if (/_Pragma|__pragma/.test(s.code) && s.strings.concat(s.strings2).some((t) => /dependency|pch_preprocess|include|embed/i.test(t))) {
    return refuse('other', '_Pragma', OTHER('_Pragma', '_Pragma that names a file'));
  }
  return undefined;
}

function checkHas(s: Scanned): Refusal | undefined {
  const { code } = s;
  for (const m of code.matchAll(/(?<![\w$])(__has_include(?:_next)?|__has_embed)(?![\w$])/g)) {
    const after = code.slice(m.index! + m[0].length);
    const call = new RegExp(`^\\s*\\(\\s*${HEAD}(\\d+)${CLOSE}`).exec(after);
    if (call && m[1] === '__has_include') {
      const header = s.headers[+call[1]];
      if (header.closed && safeInclude(header.name)) continue;
      return refuse('include', header.name, NOT_ALLOWED(header.name));
    }
    // `#ifdef __has_include`, `defined(__has_include)`: asking whether it exists calls nothing.
    if (m[1] === '__has_include' && !/^\s*\(/.test(after) && /(?:defined\s*\(?|ifn?def)\s*$/.test(code.slice(Math.max(0, m.index! - 40), m.index!).replace(/#\s*/g, ''))) continue;
    return refuse('other', m[1], OTHER(m[1], `${m[1]} with anything but a plain name`));
  }
  return undefined;
}

function checkPasting(s: Scanned): Refusal | undefined {
  if (/##(?!\s*__VA_ARGS__)/.test(s.code)) return refuse('other', '##', 'The sketch uses ## (token pasting), which can build the word asm and hide an .incbin; it is not allowed (best-effort filter).');
  if (/\.\s*(?:incbin|include)\b/i.test(s.code)) return refuse('incbin', 'incbin', 'The sketch writes .incbin or .include in its code: those read files outside the sketch (best-effort filter).');
  return undefined;
}

/** Trigraphs: gcc ignores them in gnu modes, but a different mode would splice lines with `??/`: check both readings. */
const trigraphs = (text: string) => text.replace(/\?\?=/g, '#').replace(/\?\?\//g, '\\').replace(/\?\?'/g, '^').replace(/\?\?\(/g, '[').replace(/\?\?\)/g, ']').replace(/\?\?!/g, '|').replace(/\?\?</g, '{').replace(/\?\?>/g, '}').replace(/\?\?-/g, '~');

export function refusal(source: string): Refusal | undefined {
  for (const text of [source, trigraphs(source)]) {
    const s = scan(text);
    const found = checkDirectives(s) ?? checkHas(s) ?? checkAsm(s) ?? checkStrings(s) ?? checkPasting(s);
    if (found) return found;
  }
  return undefined;
}
