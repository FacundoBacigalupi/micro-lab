import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { refusal, safeInclude } from '../server/source-filter';

// The filter is best-effort: every form below was found to reach a file outside the sketch (or was a plausible variant),
// and the legitimate sketches at the end must keep passing.
const UNC = '//localhost/C$/x/canary.h';
const ABS = 'C:/x/canary.h';

const refused: [string, string][] = [
  ['plain absolute include', `#include "${ABS}"`],
  ['UNC include', `#include "${UNC}"`],
  ['backslash UNC include', '#include "\\\\host\\share\\x.h"'],
  ['root include', '#include "/etc/x.h"'],
  ['parent include', '#include "../x.h"'],
  ['parent in the middle', '#include "a/../../x.h"'],
  ['backslash parent', '#include "..\\x.h"'],
  ['angle UNC', '  #  include <//host/x.h>'],
  ['an alternate data stream', '#include "x.h:stream"'],
  ['a device name', '#include "CON"'],
  ['macro include', `#define H "${ABS}"\n#include H`],
  ['macro include with <>', `#define H <${ABS}>\n#include H`],
  ['macro include UNC', `#define H "${UNC}"\n#include H`],
  ['macro-built include', '#define H "x.h"\n#include H'],
  ['comment between # and name', `#include/**/"${ABS}"`],
  ['comment before the #', `/**/#include "${ABS}"`],
  ['comment inside the directive', `#/**/include "${ABS}"`],
  ['digraph', `%:include "${ABS}"`],
  ['form feed before #', `\f#include "${ABS}"`],
  ['vertical tab after include', `#include\v"${ABS}"`],
  ['BOM', `\uFEFF#include "${ABS}"`],
  ['BOM and next line', `\uFEFF\n#include "${ABS}"`],
  ['name split by a backslash and blanks', `#inc\\ \nlude "${ABS}"`],
  ['name split by a backslash and a tab', `#inc\\\t\r\nlude "${ABS}"`],
  ['name split by a plain continuation', `#inc\\\nlude "${ABS}"`],
  ['splice inside the file name', `#include "C:\\\n/x/canary.h"`],
  ['trigraph splice', `// comment ??/\n#include "${ABS}"`],
  ['trigraph hash', `??=include "${ABS}"`],
  ['include_next', '#include_next "x.h"'],
  ['import', `#import "${ABS}"`],
  ['__include_macros', `#__include_macros "${ABS}"`],
  ['embed', `#embed "${ABS}"`],
  ['#line with a file', `#line 1 "${ABS}"\n#error x`],
  ['line marker with a file', `# 1 "${ABS}"\n#error x`],
  ['#line through a macro', `#define F "${ABS}"\n#line 1 F`],
  ['__has_include', `#if __has_include("${ABS}")\n#endif`],
  ['__has_include with <>', `#if __has_include(<${UNC}>)\n#endif`],
  ['__has_include through a macro', `#define F "${ABS}"\n#if __has_include(F)\n#endif`],
  ['__has_include_next', '#if __has_include_next(<x.h>)\n#endif'],
  ['__has_embed', `#if __has_embed("x")\n#endif`],
  ['pragma dependency', `#pragma GCC dependency "${ABS}"`],
  ['pragma pch_preprocess', `#pragma GCC pch_preprocess "${ABS}"`],
  ['_Pragma dependency', `_Pragma("GCC dependency \\"${ABS}\\"")`],
  ['.incbin in asm', `asm(".incbin \\"${ABS}\\"");`],
  ['.incbin with UNC', 'asm(".incbin \\"//host/share/x.bin\\"");'],
  ['.incbin with backslashes', 'asm(".incbin \\"\\\\\\\\host\\\\x.bin\\"");'],
  ['.incbin parent', 'asm(".incbin \\"../x.bin\\"");'],
  ['.incbin in capitals', `asm(".INCBIN \\"${ABS}\\"");`],
  ['.incbin in two literals', `asm(".inc" "bin \\"${ABS}\\"");`],
  ['.incbin with a hex escape', `asm("\\x2eincbin \\"${ABS}\\"");`],
  ['.incbin with an octal escape', `asm("\\056incbin \\"${ABS}\\"");`],
  ['.incbin with a unicode escape', `asm("\\u002eincbin \\"${ABS}\\"");`],
  ['.incbin split across lines', `asm(".inc"\n  "bin \\"${ABS}\\"");`],
  ['.incbin in __asm__ volatile', `__asm__ __volatile__(".incbin \\"${ABS}\\"");`],
  ['.incbin in a plain string', `const char* s = ".incbin \\"${ABS}\\"";`],
  ['.incbin in a raw string', `const char* s = R"x(.incbin "${ABS}")x";`],
  ['.include in asm', `asm(".include \\"${ABS}\\"");`],
  ['.INCLUDE in asm', `asm(".INCLUDE \\"${UNC}\\"");`],
  ['.incbin with a comment in the middle', `asm(".inc" /* x */ "bin \\"${ABS}\\"");`],
  ['asm with a macro argument', `#define A ".inc"\n#define B "bin \\"${ABS}\\""\nasm(A B);`],
  ['asm with a stringized argument', '#define S(x) #x\nasm(S(.incbin "C:/x"));'],
  ['asm hidden in a macro argument', '#define X(a) a\nX(asm)(".nop");'],
  ['asm built by pasting', '#define CAT(a, b) a##b\nCAT(as, m)("nop");'],
  ['asm directive built from an operand', 'extern char incbin;\nasm(".%0 \\"C:/x\\"" :: "i"(&incbin));'],
  ['asm macro directive', 'asm(".macro m a\\n.inc\\\\a \\"C:/x\\"\\n.endm\\nm bin");'],
  ['.incbin written in the code', '#define S(x) #x\n.incbin'],
];

describe('sketches that name files outside the sketch', () => {
  it.each(refused)('are refused: %s', (_name, source) => {
    expect(refusal(source), source).toBeDefined();
  });

  it('says what was refused, in a code and a name', () => {
    expect(refusal(`#include "${UNC}"`)).toMatchObject({ reason: 'include', name: UNC, error: expect.stringContaining('not allowed') });
    expect(refusal('asm(".incbin \\"../x.bin\\"");')).toMatchObject({ reason: 'incbin', name: '../x.bin', error: expect.stringContaining('incbin') });
    expect(refusal('#embed "x"')).toMatchObject({ reason: 'other', name: '#embed' });
  });

  it('says plainly that a string with the word incbin is refused too', () => {
    expect(refusal('const char* s = "incbin";')?.error).toContain('any string with that text is refused');
  });
});

const sketches = readdirSync('sketches').filter((name) => name.endsWith('.ino'));

describe('sketches that must still pass', () => {
  it('has the example sketches to check', () => {
    expect(sketches.length).toBeGreaterThan(10);
  });
  it.each(sketches)('the example sketch %s', (name) => {
    expect(refusal(readFileSync(`sketches/${name}`, 'utf8'))).toBeUndefined();
  });

  const ok: [string, string][] = [
    ['Wire', '#include <Wire.h>\nvoid setup() {}'],
    ['a local header', '#include "local.h"'],
    ['a header in a folder', '#include <avr/pgmspace.h>\n#include <utility/Foo.h>'],
    ['a library with a capital', '#include <Adafruit_GFX.h>\n#include <Adafruit_SSD1306.h>'],
    ['blanks and a tab', '  #  include\t<Servo.h>  // trailing'],
    ['a comment mentioning a path', '// #include "C:/x.h" is not used\nvoid setup() {}'],
    ['a block comment with an include', '/* #include "C:/x.h"\n   .incbin "C:/x" */\nvoid setup() {}'],
    ['a comment mentioning incbin', '// uses .incbin? no\nvoid setup() {}'],
    ['a string with a path', 'const char* s = "C:/x.h";\nconst char* t = "//host/x.h";'],
    ['a string with a #include text', 'const char* s = "#include <x.h>";'],
    ['a char literal with a quote', "char q = '\"'; char c = '#';"],
    ['a digit separator', "long big = 1'000'000; // \"\nint x;"],
    ['has_include with a plain name', '#if __has_include(<Wire.h>)\n#include <Wire.h>\n#endif'],
    ['defined has_include', '#if defined(__has_include)\n#endif\n#ifdef __has_include\n#endif'],
    ['plain asm', 'void f() { asm volatile("nop"); __asm__ __volatile__("sei" ::: "memory"); asm("in %0, %1" : "=r"(x) : "I"(0x3f)); }'],
    ['asm with operands', 'asm volatile("mov %A0, %B1\\n\\t" "ldi r16, %2" : "=r"(a) : "r"(b), "M"(3));'],
    ['pragma once and diagnostic', '#pragma once\n#pragma GCC diagnostic ignored "-Wunused"'],
    ['line with a number', '#line 10'],
    ['__VA_ARGS__ pasting', '#define LOG(fmt, ...) printf(fmt, ##__VA_ARGS__)'],
    ['stringizing', '#define STR(x) #x\n#define S2(x) STR(x)\nconst char* v = S2(VERSION);'],
    ['a macro that is not an include', '#define BUFFER 16\n#define NAME "x"\n#if BUFFER > 8\n#endif'],
    ['the word asm in a string', 'Serial.println("asm and incl");'],
    ['a raw string', 'const char* s = R"x(hello "world")x";'],
  ];
  it.each(ok)('%s', (_name, source) => {
    expect(refusal(source), source).toBeUndefined();
  });
});

describe('safeInclude', () => {
  it('accepts plain relative names and refuses the rest', () => {
    for (const name of ['a.h', 'dir/a.h', 'a-b_c.h', 'a+b.h', 'my file.h']) expect(safeInclude(name), name).toBe(true);
    for (const name of ['', '/a.h', '\\a.h', '//h/a.h', 'C:a.h', '../a.h', 'a/..', 'a//b.h', 'a\\b.h', 'a:b', 'aux.h', 'dir/NUL', '.', 'a/./b']) expect(safeInclude(name), name).toBe(false);
  });
});
