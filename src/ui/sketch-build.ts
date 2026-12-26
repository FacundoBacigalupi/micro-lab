/** What arduino-cli does around the compiler, for the one that runs in the page: making a `.ino` into C++, and measuring the result. */

/** The sketch with its comments, texts and preprocessor lines blanked, letter by letter, so that positions stay the same. */
function bare(source: string): string {
  const blank = (text: string) => text.replace(/[^\n]/g, ' ');
  return source
    .replace(/\/\/(?:\\\r?\n|[^\n])*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?/g, blank)
    .replace(/^[ \t]*#(?:\\\r?\n|[^\n])*/gm, blank);
}

const NOT_A_TYPE = /\b(?:else|return|struct|class|enum|union|namespace|new|delete|throw|case|goto|typedef|using|template|operator)\b/;

/** The functions a sketch defines, and where the first one starts. */
export function functionsOf(source: string): { prototypes: string[]; first: number } {
  const text = bare(source);
  // Only what is outside every brace is a function of the sketch: the rest is a method, or a call.
  const depth = new Uint16Array(text.length + 1);
  let level = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '}' && level) level--;
    depth[i] = level;
    if (text[i] === '{') level++;
  }
  const prototypes: string[] = [];
  let first = -1;
  for (const found of text.matchAll(/(?<=^|[;}\n])[ \t]*((?:[A-Za-z_][\w:]*(?:<[^;{}()]*>)?[\s*&]+)+)([A-Za-z_]\w*)\s*\(([^;{}()]*(?:\([^;{}()]*\)[^;{}()]*)*)\)\s*(?=\{)/g)) {
    const [whole, type, name, parameters] = found;
    const at = found.index + whole.length - whole.trimStart().length;
    if (depth[at] || NOT_A_TYPE.test(type)) continue;
    // A template takes the line before it with it, and cannot be declared this way.
    if (/\btemplate\s*<[^;{}]*>\s*$/.test(text.slice(0, at))) {
      if (first < 0) first = text.lastIndexOf('template', at);
      continue;
    }
    if (first < 0) first = at;
    // A default value may be given only once: it stays where the function is defined.
    if (/=/.test(parameters)) continue;
    prototypes.push(`${type.replace(/\s+/g, ' ').trim()} ${name}(${parameters.replace(/\s+/g, ' ').trim()});`);
  }
  return { prototypes, first: Math.max(0, first) };
}

/** The sketch as C++: a function may be used above where it is written, and the errors keep the lines of the sketch. */
export function sketchToCpp(source: string, withPrototypes = true): string {
  const { prototypes, first } = functionsOf(source);
  const before = source.slice(0, first);
  if (!withPrototypes || !prototypes.length) return `#include <Arduino.h>\n#line 1 "sketch.ino"\n${source}\n`;
  const line = before.split('\n').length;
  return `#include <Arduino.h>\n#line 1 "sketch.ino"\n${before}\n#line ${line} "sketch.ino"\n${prototypes.join(' ')}\n#line ${line} "sketch.ino"\n${source.slice(first)}\n`;
}

/** How many bytes of flash and RAM a program takes, from its ELF file. */
export function sizeOf(elf: Uint8Array): { flash: number; ram: number } {
  const view = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
  const table = view.getUint32(32, true);
  const size = view.getUint16(46, true);
  let flash = 0;
  let ram = 0;
  for (let i = 0; i < view.getUint16(48, true); i++) {
    const at = table + i * size;
    const [type, flags, address] = [4, 8, 12].map((offset) => view.getUint32(at + offset, true));
    const length = view.getUint32(at + 20, true);
    if (!(flags & 2)) continue; // not loaded: debug information
    // avr-gcc keeps the RAM at 0x800000 and the EEPROM at 0x810000. What starts with a value also takes flash.
    if (address >= 0x810000) continue;
    if (address >= 0x800000) ram += length;
    if (address < 0x800000 || type === 1) flash += length;
  }
  return { flash, ram };
}
