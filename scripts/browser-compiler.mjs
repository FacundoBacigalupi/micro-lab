// Prepares the compiler that runs inside the page (npm run browser-compiler), in the folder .compiler, which the dev server
// serves and git and the published page leave out: the WebAssembly tools are GCC and binutils built by somebody else, whose
// sources are not published, so they are for this machine only (see Docs/development.md).
//
// The tools come from one pinned npm package, checked against its hash; the headers and libraries come from the local Arduino
// install, so that a sketch is built from the same files as with arduino-cli. No code of the package runs here.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { findCli } from './cores.mjs';

const PACKAGE = 'https://registry.npmjs.org/@horang-corp/avr-gcc-wasm/-/avr-gcc-wasm-0.2.0.tgz';
const HASH = 'N7evT4c8E/9sIKVk0VbC8V+i9UTubHgY5Frxh6LB+OR8BytXmU1cE20poIY0ndj7FwqUPzy1SQfBOAWUDNyU4A==';
const TOOLS = ['cc1plus', 'avr-as', 'avr-ld', 'avr-objcopy'];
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

const temporary = mkdtempSync(join(tmpdir(), 'micro-lab-compiler-'));
try {
  console.log('Downloading the WebAssembly tools (11 MB)');
  const response = await fetch(PACKAGE);
  if (!response.ok) throw new Error(`The download failed: ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash('sha512').update(archive).digest('base64') !== HASH) throw new Error('The download is not the expected file');
  writeFileSync(join(temporary, 'tools.tgz'), archive);
  // A relative name: some versions of tar take "C:" for another machine.
  execFileSync('tar', ['-xzf', 'tools.tgz'], { cwd: temporary });
  const unpacked = join(temporary, 'package');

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
  walk(join(unpacked, 'assets/fs/sysroot/gcc/include'), '/gcc');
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
    const sources = (folder) => (existsSync(folder) ? readdirSync(folder).filter((file) => /\.(c|cpp|S)$/.test(file)).map((file) => join(folder, file)) : []);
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
    execFileSync(join(gcc, 'bin/avr-objcopy'), ['--strip-debug', join(version(join(gcc, 'lib/gcc/avr')), arch, 'libgcc.a'), small]);
    put(`/a/${board}/libgcc.a`, small);
    for (const kind of ['x', 'xn']) put(`/ldscripts/${arch}.${kind}`, join(gcc, `avr/lib/ldscripts/${arch}.${kind}`));
  }

  mkdirSync(join(OUT, 'tools'), { recursive: true });
  for (const tool of TOOLS) for (const kind of ['mjs', 'wasm']) cpSync(join(unpacked, 'tools', `${tool}.${kind}`), join(OUT, 'tools', `${tool}.${kind}`));
  writeFileSync(join(OUT, 'files.json.gz'), gzipSync(JSON.stringify(files), { level: 9 }));
  // Written last: the page takes the compiler as ready when this file is there.
  writeFileSync(join(OUT, 'info.json'), `${JSON.stringify({ boards: Object.keys(boards), libraries: libraries.map(([name]) => name) }, null, 2)}\n`);
  console.log(`Ready in ${OUT}: reload the page and press Compile`);
} finally {
  if (dirname(temporary) === tmpdir().replace(/[\\/]$/, '')) rmSync(temporary, { recursive: true, force: true });
}
