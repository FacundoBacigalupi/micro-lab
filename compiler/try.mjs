// Tries the programs that build.sh made: compiles, assembles, links and converts a small program that needs no library.
// node compiler/try.mjs <folder of the tools>
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const folder = resolve(process.argv[2]);

async function run(tool, args, inputs, output) {
  const { default: make } = await import(pathToFileURL(join(folder, `${tool}.mjs`)));
  const said = [];
  const module = await make({ noInitialRun: true, print: (line) => said.push(line), printErr: (line) => said.push(line), wasmBinary: readFileSync(join(folder, `${tool}.wasm`)) });
  module.FS.mkdirTree('/b');
  for (const [name, data] of Object.entries(inputs)) module.FS.writeFile(name, data);
  let status;
  try {
    status = module.callMain(args) ?? 0;
  } catch (error) {
    if (typeof error?.status !== 'number') throw error;
    status = error.status;
  }
  if (status !== 0) throw new Error(`${tool} ended with ${status}:\n${said.join('\n')}`);
  return module.FS.readFile(output);
}

const source = `
typedef unsigned char byte;
#define PORTB (*(volatile byte *)0x25)
template <typename T> struct Box { T value; T twice() const { return value * 2; } };
static volatile int count = 41;
int main() { Box<int> box = {count}; for (;;) { PORTB = box.twice() + ++count; } }
`;
const text = (bytes) => new TextDecoder().decode(bytes);
for (const [arch, mcu] of [['avr5', 'atmega328p'], ['avr25', 'attiny85']]) {
  const assembly = await run('cc1plus', ['-quiet', '/b/a.cpp', `-mmcu=${arch}`, '-mn-flash=1', '-mno-skip-bug', '-gdwarf-2', '-Os', '-std=gnu++11', '-o', '/b/a.s'], { '/b/a.cpp': source }, '/b/a.s');
  if (!/\bmain:/.test(text(assembly)) || !/out 0x5/.test(text(assembly))) throw new Error(`The assembly is not what was expected:\n${text(assembly)}`);
  const object = await run('avr-as', [`-mmcu=${mcu}`, '-o', '/b/a.o', '/b/a.s'], { '/b/a.s': assembly }, '/b/a.o');
  // The start-up symbols that the libraries would bring, and where things go: the RAM is at 0x800000 for these tools.
  const script = 'SECTIONS { .text 0 : { *(.text*) } .data 0x800100 : AT (SIZEOF(.text)) { *(.data*) *(.rodata*) } .bss : { *(.bss*) } }';
  const elf = await run('avr-ld', ['-m', arch, '-T', '/b/a.x', '--relax', '--gc-sections', '--defsym=__do_copy_data=0', '--defsym=__do_clear_bss=0', '-e', 'main', '-o', '/b/a.elf', '/b/a.o'], { '/b/a.o': object, '/b/a.x': script }, '/b/a.elf');
  const hex = text(await run('avr-objcopy', ['-O', 'ihex', '/b/a.elf', '/b/a.hex'], { '/b/a.elf': elf }, '/b/a.hex'));
  if (!/^:[0-9A-F]+\r?\n[^]*:00000001FF/.test(hex)) throw new Error(`Not a HEX file:\n${hex}`);
  console.log(`${mcu}: ${elf.length} bytes of ELF, ${hex.split('\n').length - 2} lines of HEX`);
}
