/** Compiles sketches inside the page: GCC and binutils as WebAssembly, one after the other, each with its own small file system. */
import { debugInfo } from '../../scripts/debug-info.mjs';
import type { DebugInfo } from '../engine/debugger';
import { sizeOf, sketchToCpp } from './sketch-build';

export interface WorkerRequest {
  id: number;
  base: string;
  board: string;
  source: string;
}
export interface WorkerAnswer {
  id: number;
  hex?: string;
  /** For the Pico, the image of its flash in base64. */
  bin?: string;
  debug?: DebugInfo;
  error?: string;
  /** The compiler itself failed, and not the sketch. */
  broken?: boolean;
}

/** The path of a program: the ones for the Pico are apart, so that nobody downloads what they do not use. */
type Tool = `tools/${'cc1plus' | 'avr-as' | 'avr-ld' | 'avr-objcopy'}` | `pico/${'cc1plus' | 'arm-as' | 'arm-ld' | 'arm-objcopy'}`;
interface Module {
  FS: { mkdirTree(path: string): void; writeFile(path: string, data: Uint8Array | string): void; readFile(path: string): Uint8Array };
  callMain(args: string[]): number | undefined;
}
type Factory = (options: object) => Promise<Module>;

const BOARDS: Record<string, { mcu: string; arch: string; defines: string[]; data: string; flash: number; ram: number }> = {
  // The bootloader takes the last 512 bytes of the flash.
  arduino: { mcu: 'atmega328p', arch: 'avr5', defines: ['__AVR_ATmega328P__', 'F_CPU=16000000L', 'ARDUINO_AVR_UNO'], data: '0x800100', flash: 32256, ram: 2048 },
  attiny85: { mcu: 'attiny85', arch: 'avr25', defines: ['__AVR_ATtiny85__', 'F_CPU=8000000L', 'ARDUINO_attiny'], data: '0x800060', flash: 8192, ram: 512 },
};

let base = '';
const tools = new Map<Tool, Promise<{ make: Factory; wasm: WebAssembly.Module }>>();
const packs = new Map<string, Promise<[string, Uint8Array][]>>();

async function get(path: string): Promise<Response> {
  const response = await fetch(base + path);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response;
}

function toolOf(name: Tool) {
  if (!tools.has(name)) {
    tools.set(name, (async () => {
      const [module, wasm] = await Promise.all([import(/* @vite-ignore */ `${base}${name}.mjs`) as Promise<{ default: Factory }>, get(`${name}.wasm`).then((r) => WebAssembly.compileStreaming(r))]);
      return { make: module.default, wasm };
    })());
  }
  return tools.get(name)!;
}

/** The headers and libraries, by their path. */
function loadFiles(pack: string) {
  if (!packs.has(pack)) packs.set(pack, (async () => {
    const unpacked = (await get(pack)).body!.pipeThrough(new DecompressionStream('gzip'));
    const found = (await new Response(unpacked).json()) as Record<string, string>;
    return Object.entries(found).map(([path, text]) => [path, Uint8Array.from(text, (c) => c.charCodeAt(0))] as [string, Uint8Array]);
  })());
  return packs.get(pack)!;
}

/** Runs a tool once, in a new copy of it: `out` is the file it wrote, or nothing when it failed. */
async function run(name: Tool, args: string[], inputs: [string, Uint8Array | string][], output: string): Promise<{ out?: Uint8Array; said: string }> {
  const { make, wasm } = await toolOf(name);
  const said: string[] = [];
  const module = await make({
    noInitialRun: true,
    print() {},
    printErr: (line: string) => said.push(line),
    instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) {
      void WebAssembly.instantiate(wasm, imports).then((instance) => done(instance, wasm));
      return {};
    },
  });
  for (const [path, data] of inputs) {
    module.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')));
    module.FS.writeFile(path, data);
  }
  let status: number;
  try {
    status = module.callMain(args) ?? 0;
  } catch (error) {
    // Leaving with a status is how these programs end; anything else is a fault of the tool.
    const { status: code } = error as { status?: number };
    if (typeof code !== 'number') throw error;
    status = code;
  }
  if (status !== 0) return { said: said.join('\n') };
  return { out: module.FS.readFile(output), said: said.join('\n') };
}

/** Runs the compiler on a sketch, with the declarations of its functions added: its assembly, or what the compiler said. */
async function toAssembly(source: string, translate: (text: string) => ReturnType<typeof run>) {
  const step = await translate(sketchToCpp(source));
  // The declarations added for the sketch may be what is wrong (a type that is defined further down): its own errors are the ones to show.
  return step.out ? step : translate(sketchToCpp(source, false));
}

/** Compiles for the Pico, with the options that arduino-cli used when the pack was made (`scripts/pico-pack.mjs`). */
async function compileForPico(source: string): Promise<Omit<WorkerAnswer, 'id'>> {
  const all = await loadFiles('pico/files.pack');
  const { include, defines, link } = JSON.parse(new TextDecoder().decode(all.find(([path]) => path === '/options.json')![1])) as Record<'include' | 'defines' | 'link', string[]>;
  const archives = all.filter(([path]) => path.startsWith('/a/'));
  const headers = all.filter(([path]) => /^\/(platform|toolchain|lib)\//.test(path));
  let step = await toAssembly(source, (text) =>
    run('pico/cc1plus', [
      '-quiet', '-nostdinc', '-nostdinc++', ...include, ...defines, '/b/sketch.cpp', '-dumpbase', 'sketch.cpp',
      '-mcpu=cortex-m0plus', '-mthumb', '-mlibarch=armv6-m', '-march=armv6-m',
      '-gdwarf-4', '-Os', '-w', '-std=gnu++23', '-ffunction-sections', '-fdata-sections', '-fno-exceptions', '-fno-rtti', '-o', '/b/sketch.s',
    ], [...headers, ['/b/sketch.cpp', text]], '/b/sketch.s'));
  if (!step.out) return { error: step.said };
  step = await run('pico/arm-as', ['-march=armv6-m', '-meabi=5', '-o', '/b/sketch.o', '/b/sketch.s'], [['/b/sketch.s', step.out]], '/b/sketch.o');
  if (!step.out) return { error: step.said };
  // The linker tells by itself when the program does not fit.
  step = await run('pico/arm-ld', ['-X', '--gc-sections', '--no-warn-rwx-segments', '--script=/a/memmap.ld', '-o', '/b/sketch.elf', ...link], [...archives, ['/b/sketch.o', step.out]], '/b/sketch.elf');
  if (!step.out) return { error: step.said };
  const elf = step.out;
  step = await run('pico/arm-objcopy', ['-O', 'binary', '/b/sketch.elf', '/b/sketch.bin'], [['/b/sketch.elf', elf]], '/b/sketch.bin');
  if (!step.out) return { error: step.said };
  let bytes = '';
  for (let i = 0; i < step.out.length; i += 0x8000) bytes += String.fromCharCode(...step.out.subarray(i, i + 0x8000));
  return { bin: btoa(bytes), debug: debugInfo(elf) };
}

async function compile(source: string, board: string): Promise<Omit<WorkerAnswer, 'id'>> {
  if (board === 'pico') return compileForPico(source);
  const { mcu, arch, defines, data, flash, ram } = BOARDS[board];
  const all = await loadFiles('files.pack');
  const under = (...folders: string[]) => all.filter(([path]) => folders.some((folder) => path.startsWith(folder)));
  const headers = under('/avr/', '/gcc/', '/core/', '/lib/', `/variant/${board}/`);
  const libraries = [...new Set(under('/lib/').map(([path]) => path.split('/').slice(0, 3).join('/')))];
  let step = await toAssembly(source, (text) =>
    run('tools/cc1plus', [
      '-quiet', '-imultilib', arch, ...defines.map((define) => `-D${define}`), `-D__AVR_DEVICE_NAME__=${mcu}`, '-DARDUINO=10607', '-DARDUINO_ARCH_AVR',
      '-isystem', '/gcc', '-isystem', '/avr', ...['/core', `/variant/${board}`, ...libraries].flatMap((folder) => ['-I', folder]),
      '/b/sketch.cpp', '-mn-flash=1', '-mno-skip-bug', '-dumpbase', 'sketch.cpp', `-mmcu=${arch}`, '-auxbase-strip', '/b/sketch.s',
      // DWARF: with a plain -g this build writes another format, which the debugger does not read.
      '-gdwarf-2', '-Os', '-w', '-std=gnu++11', '-fpermissive', '-fno-exceptions', '-fno-threadsafe-statics', '-ffunction-sections', '-fdata-sections',
      '-o', '/b/sketch.s',
    ], [...headers, ['/b/sketch.cpp', text]], '/b/sketch.s'));
  if (!step.out) return { error: step.said };
  step = await run('tools/avr-as', [`-mmcu=${mcu}`, '-o', '/b/sketch.o', '/b/sketch.s'], [['/b/sketch.s', step.out]], '/b/sketch.o');
  if (!step.out) return { error: step.said };
  const archives = ['libraries.a', 'core.a', 'libm.a', 'libc.a', 'device.a', 'libgcc.a'].map((file) => `/a/${board}/${file}`);
  step = await run('tools/avr-ld', ['-m', arch, `-Tdata=${data}`, '--gc-sections', '--relax', '-o', '/b/sketch.elf', `/a/${board}/crt.o`, '/b/sketch.o', '--start-group', ...archives, '--end-group'], [...under(`/a/${board}/`, '/ldscripts/'), ['/b/sketch.o', step.out]], '/b/sketch.elf');
  if (!step.out) return { error: step.said };
  const elf = step.out;
  const size = sizeOf(elf);
  if (size.flash > flash) return { error: `The sketch is too big: it takes ${size.flash} bytes of flash and the board has ${flash}.` };
  if (size.ram > ram) return { error: `The variables do not fit: they take ${size.ram} bytes of RAM and the board has ${ram}.` };
  step = await run('tools/avr-objcopy', ['-O', 'ihex', '-R', '.eeprom', '/b/sketch.elf', '/b/sketch.hex'], [['/b/sketch.elf', elf]], '/b/sketch.hex');
  if (!step.out) return { error: step.said };
  return { hex: new TextDecoder().decode(step.out), debug: debugInfo(elf) };
}

self.addEventListener('message', async ({ data }: MessageEvent<WorkerRequest>) => {
  base = data.base;
  let answer: Omit<WorkerAnswer, 'id'>;
  try {
    answer = await compile(data.source, data.board);
  } catch (error) {
    answer = { error: String(error), broken: true };
  }
  self.postMessage({ id: data.id, ...answer } satisfies WorkerAnswer);
});
