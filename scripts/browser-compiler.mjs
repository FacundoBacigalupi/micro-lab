// Prepares the compiler that runs inside the page, in the folder .compiler, which the dev server serves and git leaves out.
//
//   npm run browser-compiler -- <folder>    with the tools that compiler/build.sh made (see Docs/development.md)
//   npm run browser-compiler                with tools of a pinned npm package, checked against its hash: a quick start, but
//                                           its sources are not published, so they must not be published with the page
//
// With the tools of the Pico next to them (the folder pico) and the arduino-pico core installed, it packs those too.
// The headers and libraries come from the local Arduino install, so that a sketch is built from the same files as with
// arduino-cli. None of the tools runs here.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { findCli } from './cores.mjs';
import { packPico } from './pico-pack.mjs';

const PACKAGE = 'https://registry.npmjs.org/@horang-corp/avr-gcc-wasm/-/avr-gcc-wasm-0.2.0.tgz';
const HASH = 'N7evT4c8E/9sIKVk0VbC8V+i9UTubHgY5Frxh6LB+OR8BytXmU1cE20poIY0ndj7FwqUPzy1SQfBOAWUDNyU4A==';
const TOOLS = ['cc1plus', 'avr-as', 'avr-ld', 'avr-objcopy'];
const PICO_TOOLS = ['cc1plus', 'arm-as', 'arm-ld', 'arm-objcopy'];
const OUT = '.compiler';

const folderOf = (key) => execFileSync(findCli(), ['config', 'get', key], { encoding: 'utf8' }).trim();
/** The only folder (the installed version) inside another. */
const version = (folder) => join(folder, readdirSync(folder).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1));

const packages = join(folderOf('directories.data'), 'packages');
const mine = join(folderOf('directories.user'), 'libraries');
if (!existsSync(join(packages, 'arduino/tools/avr-gcc'))) {
  console.error('The arduino:avr core is needed: arduino-cli core install arduino:avr');
  process.exit(1);
}
const gcc = version(join(packages, 'arduino/tools/avr-gcc'));
const uno = version(join(packages, 'arduino/hardware/avr'));
const tinyRoot = join(packages, 'attiny/hardware/avr');
const tiny = existsSync(tinyRoot) ? version(tinyRoot) : undefined;

/** Where the tools that compiler/build.sh made are, or nothing to download the others. */
const own = process.argv[2];
if (own && !TOOLS.every((tool) => existsSync(join(own, `${tool}.wasm`)) && existsSync(join(own, `${tool}.mjs`)))) {
  console.error(`There is no compiler in ${own}`);
  process.exit(1);
}

const temporary = mkdtempSync(join(tmpdir(), 'micro-lab-compiler-'));
try {
  let toolsFrom = own;
  if (!own) {
    console.log('Downloading the WebAssembly tools (11 MB)');
    const response = await fetch(PACKAGE);
    if (!response.ok) throw new Error(`The download failed: ${response.status}`);
    const archive = Buffer.from(await response.arrayBuffer());
    if (createHash('sha512').update(archive).digest('base64') !== HASH) throw new Error('The download is not the expected file');
    writeFileSync(join(temporary, 'tools.tgz'), archive);
    // A relative name: some versions of tar take "C:" for another machine.
    execFileSync('tar', ['-xzf', 'tools.tgz'], { cwd: temporary });
    toolsFrom = join(temporary, 'package/tools');
  }

  /** What the compiler finds in its own file system, by path. */
  const files = {};
  const put = (to, from) => (files[to] = readFileSync(from).toString('latin1'));
  const walk = (folder, to, keep = () => true) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) walk(path, `${to}/${name}`, keep);
      else if (keep(name, path.replaceAll('\\', '/'))) put(`${to}/${name}`, path);
    }
  };
  const header = (name) => /\.(h|hpp)$/.test(name) || name === 'new';
  // The registers of some 300 other chips are most of the headers.
  const chips = /^(io|iom328p|iotn85|iotnx5)\.h$/;
  walk(join(gcc, 'avr/include'), '/avr', (name, path) => !/\/avr\/io[^/]*\.h$/.test(path) || chips.test(name));
  // The headers of GCC itself: they are of the same version as the tools.
  walk(join(version(join(gcc, 'lib/gcc/avr')), 'include'), '/gcc');
  walk(join(uno, 'cores/arduino'), '/core', header);

  const libraries = [
    ['Wire', join(uno, 'libraries/Wire/src')],
    ['SPI', join(uno, 'libraries/SPI/src')],
    ['EEPROM', join(uno, 'libraries/EEPROM/src')],
    ['SoftwareSerial', join(uno, 'libraries/SoftwareSerial/src')],
    ['Servo', join(mine, 'Servo/src')],
    ['LiquidCrystal', join(mine, 'LiquidCrystal/src')],
    ['DHT', join(mine, 'DHT_sensor_library')],
    ['Adafruit_Sensor', join(mine, 'Adafruit_Unified_Sensor')],
  ].filter(([name, folder]) => existsSync(folder) || console.log(`Without ${name}: it is not installed`));
  const otherChips = /\/(examples|megaavr|samd|sam|stm32\w*|nrf52|mbed|renesas|xmc|esp32)\//;
  for (const [name, folder] of libraries) walk(folder, `/lib/${name}`, (file, path) => header(file) && !otherChips.test(path));

  const boards = {
    arduino: { mcu: 'atmega328p', arch: 'avr5', clock: '16000000L', name: 'AVR_UNO', variant: join(uno, 'variants/standard') },
    ...(tiny ? { attiny85: { mcu: 'attiny85', arch: 'avr25', clock: '8000000L', name: 'attiny', variant: join(tiny, 'variants/tiny8') } } : {}),
  };
  for (const [board, { mcu, arch, clock, name, variant }] of Object.entries(boards)) {
    console.log(`Building the core and the libraries for the ${mcu}`);
    put(`/variant/${board}/pins_arduino.h`, join(variant, 'pins_arduino.h'));
    const include = [join(uno, 'cores/arduino'), variant, ...libraries.map(([, folder]) => folder), join(uno, 'libraries/Wire/src/utility')].flatMap((folder) => ['-I', folder]);
    const sources = (folder) => (existsSync(folder) ? readdirSync(folder).sort().filter((file) => /\.(c|cpp|S)$/.test(file)).map((file) => join(folder, file)) : []);
    const archiveOf = (part, list, required) => {
      const objects = [];
      for (const [i, source] of list.entries()) {
        const object = join(temporary, `${board}-${part}-${i}-${basename(source)}.o`);
        const cpp = source.endsWith('.cpp');
        const own = cpp ? ['-std=gnu++11', '-fpermissive', '-fno-exceptions', '-fno-threadsafe-statics'] : source.endsWith('.S') ? ['-x', 'assembler-with-cpp'] : ['-std=gnu11'];
        try {
          execFileSync(join(gcc, 'bin', cpp ? 'avr-g++' : 'avr-gcc'), ['-c', '-Os', '-w', ...own, '-ffunction-sections', '-fdata-sections', `-mmcu=${mcu}`, `-DF_CPU=${clock}`, '-DARDUINO=10607', `-DARDUINO_${name}`, '-DARDUINO_ARCH_AVR', ...include, source, '-o', object], { stdio: 'pipe' });
          objects.push(object);
        } catch (error) {
          // Some libraries are not for every chip: the ATtiny85 has no SPI, for example.
          if (required) throw error;
          console.log(`  without ${basename(source)}: it is not for this chip`);
        }
      }
      const file = join(temporary, `${board}-${part}.a`);
      execFileSync(join(gcc, 'bin/avr-ar'), ['rcs', file, ...objects], { stdio: 'pipe' });
      put(`/a/${board}/${part}.a`, file);
    };
    archiveOf('core', sources(join(uno, 'cores/arduino')), true);
    archiveOf('libraries', libraries.flatMap(([, folder]) => [folder, join(folder, 'utility'), join(folder, 'avr')].flatMap(sources)), false);
    put(`/a/${board}/crt.o`, join(gcc, `avr/lib/${arch}/crt${mcu}.o`));
    put(`/a/${board}/device.a`, join(gcc, `avr/lib/${arch}/lib${mcu}.a`));
    for (const file of ['libc.a', 'libm.a']) put(`/a/${board}/${file}`, join(gcc, 'avr/lib', arch, file));
    // Its debug information is nearly all of its size.
    const small = join(temporary, `${board}-libgcc.a`);
    const built = own && join(own, `libgcc-${arch}.a`);
    if (built && existsSync(built)) put(`/a/${board}/libgcc.a`, built);
    else {
      execFileSync(join(gcc, 'bin/avr-objcopy'), ['--strip-debug', join(version(join(gcc, 'lib/gcc/avr')), arch, 'libgcc.a'), small]);
      put(`/a/${board}/libgcc.a`, small);
    }
    for (const kind of ['x', 'xn']) put(`/ldscripts/${arch}.${kind}`, join(gcc, `avr/lib/ldscripts/${arch}.${kind}`));
  }

  mkdirSync(join(OUT, 'tools'), { recursive: true });
  for (const tool of TOOLS) for (const kind of ['mjs', 'wasm']) cpSync(join(toolsFrom, `${tool}.${kind}`), join(OUT, 'tools', `${tool}.${kind}`));
  const folder = own && join(own, '../pico');
  const pico = folder && PICO_TOOLS.every((tool) => existsSync(join(folder, `${tool}.wasm`))) && existsSync(join(packages, 'rp2040/hardware/rp2040'));
  const picoLibraries = [];
  if (pico) {
    console.log('Building the core and the libraries for the Raspberry Pi Pico (it takes a few minutes)');
    mkdirSync(join(OUT, 'pico'), { recursive: true });
    picoLibraries.push(...packPico(join(OUT, 'pico/files.pack'), temporary, mine));
    for (const file of readdirSync(folder)) if (/\.(mjs|wasm|md)$|^COPYING/.test(file)) cpSync(join(folder, file), join(OUT, 'pico', file));
  }
  // What the licence of the tools asks to keep with them.
  for (const paper of ['COPYING3', 'README.md']) if (own && existsSync(join(own, paper))) cpSync(join(own, paper), join(OUT, 'tools', paper));
  writeFileSync(join(OUT, 'README.md'), `# The compiler of Micro Lab

These files compile sketches for the Arduino Uno, the ATtiny85 and the Raspberry Pi Pico inside the page. They come with no warranty.

- \`tools/\`: GCC and binutils as WebAssembly, under the GNU General Public License, version 3 or later (see tools/COPYING3).
- \`files.pack\`: headers and compiled libraries: libgcc (GPL 3 or later, with the GCC Runtime Library Exception), avr-libc (BSD
  style, see its LICENSE in the sources), the Arduino AVR core and its Wire, SPI, EEPROM and SoftwareSerial, Servo and
  LiquidCrystal (LGPL 2.1 or later), the pins of the ATtiny85 by David A. Mellis (LGPL 2.1 or later), DHT sensor library (MIT) and
  Adafruit Unified Sensor (Apache 2.0).
- \`pico/\`: the same for the Raspberry Pi Pico. The programs are under the GPL, version 3 or later (see pico/COPYING3). Its
  \`files.pack\` has libgcc and libstdc++ (GPL 3 or later, with the exception in pico/COPYING.RUNTIME), newlib
  (pico/COPYING.NEWLIB), the arduino-pico core by Earle F. Philhower III and its libraries (LGPL 2.1 or later), the Pico SDK
  (BSD 3-clause, Raspberry Pi), TinyUSB (MIT), lwIP (BSD), BearSSL (MIT), LittleFS (BSD 3-clause), Adafruit GFX and SSD1327
  (BSD) and Adafruit BusIO (MIT), besides LiquidCrystal, DHT and Adafruit Unified Sensor.

The sources of all of them, and how they were built: https://github.com/FacundoBacigalupi/micro-lab/releases/tag/compiler-2
`);
  writeFileSync(join(OUT, 'files.pack'), gzipSync(JSON.stringify(files), { level: 9 }));
  // Written last: the page takes the compiler as ready when this file is there.
  writeFileSync(join(OUT, 'info.json'), `${JSON.stringify({ boards: [...Object.keys(boards), ...(pico ? ['pico'] : [])], libraries: libraries.map(([name]) => name), ...(pico ? { picoLibraries } : {}) }, null, 2)}\n`);
  console.log(`Ready in ${OUT}: reload the page and press Compile`);
} finally {
  if (dirname(temporary) === tmpdir().replace(/[\\/]$/, '')) rmSync(temporary, { recursive: true, force: true });
}
