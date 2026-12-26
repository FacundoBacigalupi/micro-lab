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
  debug?: DebugInfo;
  error?: string;
  /** The compiler itself failed, and not the sketch. */
  broken?: boolean;
}

type Tool = 'cc1plus' | 'avr-as' | 'avr-ld' | 'avr-objcopy';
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
let files: Promise<[string, Uint8Array][]> | undefined;

async function get(path: string): Promise<Response> {
  const response = await fetch(base + path);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response;
}

function toolOf(name: Tool) {
  if (!tools.has(name)) {
    tools.set(name, (async () => {
      const [module, wasm] = await Promise.all([import(/* @vite-ignore */ `${base}tools/${name}.mjs`) as Promise<{ default: Factory }>, get(`tools/${name}.wasm`).then((r) => WebAssembly.compileStreaming(r))]);
      return { make: module.default, wasm };
    })());
  }
  return tools.get(name)!;
}

/** The headers and libraries, by their path. */
function loadFiles() {
  files ??= (async () => {
    const unpacked = (await get('files.json.gz')).body!.pipeThrough(new DecompressionStream('gzip'));
    const found = (await new Response(unpacked).json()) as Record<string, string>;
    return Object.entries(found).map(([path, text]) => [path, Uint8Array.from(text, (c) => c.charCodeAt(0))] as [string, Uint8Array]);
  })();
  return files;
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

async function compile(source: string, board: string): Promise<Omit<WorkerAnswer, 'id'>> {
  const { mcu, arch, defines, data, flash, ram } = BOARDS[board];
  const all = await loadFiles();
  const under = (...folders: string[]) => all.filter(([path]) => folders.some((folder) => path.startsWith(folder)));
  const headers = under('/avr/', '/gcc/', '/core/', '/lib/', `/variant/${board}/`);
  const libraries = [...new Set(under('/lib/').map(([path]) => path.split('/').slice(0, 3).join('/')))];
  const toAssembly = (text: string) =>
    run('cc1plus', [
      '-quiet', '-imultilib', arch, ...defines.map((define) => `-D${define}`), `-D__AVR_DEVICE_NAME__=${mcu}`, '-DARDUINO=10607', '-DARDUINO_ARCH_AVR',
      '-isystem', '/gcc', '-isystem', '/avr', ...['/core', `/variant/${board}`, ...libraries].flatMap((folder) => ['-I', folder]),
      '/b/sketch.cpp', '-mn-flash=1', '-mno-skip-bug', '-dumpbase', 'sketch.cpp', `-mmcu=${arch}`, '-auxbase-strip', '/b/sketch.s',
      // DWARF: with a plain -g this build writes another format, which the debugger does not read.
      '-gdwarf-2', '-Os', '-w', '-std=gnu++11', '-fpermissive', '-fno-exceptions', '-fno-threadsafe-statics', '-ffunction-sections', '-fdata-sections',
      '-o', '/b/sketch.s',
    ], [...headers, ['/b/sketch.cpp', text]], '/b/sketch.s');
  let step = await toAssembly(sketchToCpp(source));
  if (!step.out) {
    // The declarations added for the sketch may be what is wrong (a type that is defined further down): its own errors are the ones to show.
    step = await toAssembly(sketchToCpp(source, false));
    if (!step.out) return { error: step.said };
  }
  step = await run('avr-as', [`-mmcu=${mcu}`, '-o', '/b/sketch.o', '/b/sketch.s'], [['/b/sketch.s', step.out]], '/b/sketch.o');
  if (!step.out) return { error: step.said };
  const archives = ['libraries.a', 'core.a', 'libm.a', 'libc.a', 'device.a', 'libgcc.a'].map((file) => `/a/${board}/${file}`);
  step = await run('avr-ld', ['-m', arch, `-Tdata=${data}`, '--gc-sections', '--relax', '-o', '/b/sketch.elf', `/a/${board}/crt.o`, '/b/sketch.o', '--start-group', ...archives, '--end-group'], [...under(`/a/${board}/`, '/ldscripts/'), ['/b/sketch.o', step.out]], '/b/sketch.elf');
  if (!step.out) return { error: step.said };
  const elf = step.out;
  const size = sizeOf(elf);
  if (size.flash > flash) return { error: `The sketch is too big: it takes ${size.flash} bytes of flash and the board has ${flash}.` };
  if (size.ram > ram) return { error: `The variables do not fit: they take ${size.ram} bytes of RAM and the board has ${ram}.` };
  step = await run('avr-objcopy', ['-O', 'ihex', '-R', '.eeprom', '/b/sketch.elf', '/b/sketch.hex'], [['/b/sketch.elf', elf]], '/b/sketch.hex');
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
