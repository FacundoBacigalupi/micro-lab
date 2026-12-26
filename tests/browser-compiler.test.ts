import { describe, expect, it } from 'vitest';
import sketches from '../src/engine/sketches.json';
import { compilerFile } from '../server/browser-compiler';
import { missesLibrary } from '../src/ui/code';
import { functionsOf, sizeOf, sketchToCpp } from '../src/ui/sketch-build';

describe('from a sketch to C++', () => {
  it('declares the functions of the sketch, and only those', () => {
    const { prototypes } = functionsOf(`
// void comment() {}
const char *text = "void inside() {";
#define MACRO() void macro() {
struct Ball {
  int x;
  void move(int by) { x += by; }
};
class Pad { public: Pad(int pin) {} int read(); };
int Pad::read() { return 0; }
ISR(TIMER1_OVF_vect) { }
void setup() { if (true) { loop(); } else { loop(); } }
static inline unsigned long far(int a, const char *b)
{
  return 1;
}
byte *where(byte (*table)[4]) { return 0; }
int preset(int a = 3) { return a; }
template <typename T> T twice(T a) { return a + a; }
void later();
void loop() { for (;;) { } }
`);
    expect(prototypes).toEqual(['void setup();', 'static inline unsigned long far(int a, const char *b);', 'byte * where(byte (*table)[4]);', 'void loop();']);
  });

  it('puts them before the first function and after the types, and keeps the numbers of the lines', () => {
    const source = 'struct S { int a; };\nint count;\nvoid setup() { show(1); }\nvoid show(int n) { }\nvoid loop() {}\n';
    const cpp = sketchToCpp(source);
    expect(cpp.indexOf('struct S')).toBeLessThan(cpp.indexOf('void show(int n);'));
    expect(cpp.indexOf('void show(int n);')).toBeLessThan(cpp.indexOf('void setup() {'));
    // The line each piece says it is, followed by that line of the sketch.
    expect(cpp).toContain('#line 3 "sketch.ino"\nvoid setup() { show(1); }\nvoid show(int n) { }');
    expect(sketchToCpp(source, false)).toBe(`#include <Arduino.h>\n#line 1 "sketch.ino"\n${source}\n`);
  });

  it('finds setup and loop in every example', () => {
    for (const [name, { source }] of Object.entries(sketches)) {
      const { prototypes } = functionsOf(source);
      expect(prototypes, name).toContain('void setup();');
      expect(prototypes, name).toContain('void loop();');
    }
  });
});

describe('around the compiler of the page', () => {
  it('measures the flash and the RAM of a program, without its debug information', () => {
    const elf = new Uint8Array(52 + 5 * 40);
    const view = new DataView(elf.buffer);
    view.setUint32(32, 52, true);
    view.setUint16(46, 40, true);
    view.setUint16(48, 5, true);
    const section = (i: number, type: number, flags: number, address: number, size: number) => [[4, type], [8, flags], [12, address], [20, size]].forEach(([at, value]) => view.setUint32(52 + i * 40 + at, value, true));
    section(0, 1, 6, 0, 1000); // code
    section(1, 1, 3, 0x800100, 20); // variables with a value
    section(2, 8, 3, 0x800114, 300); // variables without one
    section(3, 1, 3, 0x810000, 64); // EEPROM
    section(4, 1, 0, 0, 9999); // debug information
    expect(sizeOf(elf)).toEqual({ flash: 1020, ram: 320 });
  });

  it('knows a missing library from any other error', () => {
    expect(missesLibrary('sketch.ino:1:10: fatal error: U8g2lib.h: No such file or directory\ncompilation terminated.')).toBe(true);
    expect(missesLibrary("sketch.ino:3:1: error: 'x' was not declared in this scope")).toBe(false);
    expect(missesLibrary()).toBe(false);
  });

  it('serves the files of the compiler and nothing else', () => {
    expect(compilerFile('/info.json')).toBe('info.json');
    expect(compilerFile('/files.pack')).toBe('files.pack');
    expect(compilerFile('/tools/cc1plus.wasm?import')).toBe('tools/cc1plus.wasm');
    expect(compilerFile('/pico/files.pack')).toBe('pico/files.pack');
    expect(compilerFile('/pico/arm-ld.wasm')).toBe('pico/arm-ld.wasm');
    for (const url of ['/pico/../info.json', '/pico/avr-ld.wasm', '/../package.json', '/tools/../../package.json', '/tools/other.mjs', '/', '/%2e%2e/package.json', undefined]) expect(compilerFile(url)).toBeUndefined();
  });
});
