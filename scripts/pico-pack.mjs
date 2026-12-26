// Packs what a sketch for the Raspberry Pi Pico needs to be compiled inside the page: the headers and the compiled core and
// libraries of the local arduino-pico install. arduino-cli compiles a sketch that includes all of them, and the pack is what
// that took: the headers it opened, its options, and the files it was linked with.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { BOARDS, findCli } from './cores.mjs';

/** The libraries: the header a sketch includes and, when it does not come with the core, the folder where it is installed. */
const LIBRARIES = {
  Wire: ['Wire.h'],
  SPI: ['SPI.h'],
  EEPROM: ['EEPROM.h'],
  LittleFS: ['LittleFS.h'],
  SoftwareSerial: ['SoftwareSerial.h'],
  Servo: ['Servo.h'],
  LiquidCrystal: ['LiquidCrystal.h', 'LiquidCrystal'],
  DHT: ['DHT.h', 'DHT_sensor_library'],
  Adafruit_GFX: ['Adafruit_GFX.h', 'Adafruit_GFX_Library'],
  Adafruit_SSD1327: ['Adafruit_SSD1327.h', 'Adafruit_SSD1327'],
};
/** The rest of what a sketch may include: the C++ library and the functions of the chip. */
const HEADERS = [
  ...['algorithm', 'array', 'atomic', 'bit', 'bitset', 'cctype', 'chrono', 'cinttypes', 'climits', 'cmath', 'complex', 'cstdarg', 'cstdint', 'cstdio', 'cstdlib', 'cstring', 'deque', 'functional', 'initializer_list', 'iterator', 'limits', 'list', 'map', 'memory', 'numeric', 'optional', 'queue', 'random', 'set', 'span', 'stack', 'string', 'string_view', 'tuple', 'type_traits', 'unordered_map', 'unordered_set', 'utility', 'variant', 'vector'],
  ...['adc', 'clocks', 'divider', 'dma', 'exception', 'flash', 'gpio', 'i2c', 'interp', 'irq', 'pio', 'pio_instructions', 'pll', 'pwm', 'resets', 'rtc', 'spi', 'sync', 'timer', 'uart', 'vreg', 'watchdog', 'xosc'].map((name) => `hardware/${name}.h`),
  ...['binary_info', 'bootrom', 'critical_section', 'float', 'double', 'multicore', 'mutex', 'platform', 'rand', 'sem', 'stdlib', 'sync', 'time', 'unique_id'].map((name) => `pico/${name}.h`),
  ...['assert', 'ctype', 'inttypes', 'limits', 'math', 'stdarg', 'stdio', 'stdlib', 'string', 'time'].map((name) => `${name}.h`),
];

const slashes = (path) => resolve(path).replaceAll('\\', '/');

/** Writes the pack in `file`, using the folder `temporary`, and returns the names of the libraries in it. */
export function packPico(file, temporary, installed) {
  const sketch = join(temporary, 'seed');
  const build = join(temporary, 'pico');
  mkdirSync(sketch);
  const libraries = Object.keys(LIBRARIES).filter((name) => !LIBRARIES[name][1] || existsSync(join(installed, LIBRARIES[name][1])) || console.log(`  without ${name}: it is not installed`));
  writeFileSync(join(sketch, 'seed.ino'), `${[...libraries.map((name) => LIBRARIES[name][0]), ...HEADERS].map((name) => `#include <${name}>\n`).join('')}void setup() {}\nvoid loop() {}\n`);
  execFileSync(findCli(), ['compile', '--fqbn', BOARDS.pico.fqbn, '--build-path', build, sketch], { stdio: 'pipe', maxBuffer: 1 << 28 });

  const { arguments: [gxx, ...all], file: source } = JSON.parse(readFileSync(join(build, 'compile_commands.json'), 'utf8')).find((command) => command.file.endsWith('seed.ino.cpp'));
  const options = all.filter((option) => !['-c', '-o', '-MMD', '-pipe'].includes(option) && !/seed\.ino\.cpp(\.o)?$/.test(option));
  const toolchain = slashes(join(gxx, '../..'));
  const platform = slashes(options.find((option) => option.startsWith('-iprefix')).slice('-iprefix'.length));
  /** Where the page keeps a file: none of the folders of this machine is written down. */
  const placeOf = (path) => {
    for (const [root, to] of [[platform, '/platform'], [toolchain, '/toolchain']]) if (path.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return to + path.slice(root.length);
    const library = /\/libraries\/(.*)$/.exec(path);
    if (library) return `/lib/${library[1]}`;
    throw new Error(`An unexpected header: ${path}`);
  };

  const files = {};
  const put = (to, from) => (files[to] = readFileSync(from).toString('latin1'));
  // -v says in which folders the compiler looks, in order, and -H each header it opened.
  const said = spawnSync(gxx, [...options, '-E', '-v', '-H', source, '-o', join(temporary, 'seed.ii')], { encoding: 'utf8', maxBuffer: 1 << 28 }).stderr.split(/\r?\n/);
  const opened = [...new Set(said.map((line) => /^[.!x]* ?\.+ (.*)$/.exec(line)?.[1]).filter((path) => path && existsSync(path)).map(slashes))];
  for (const path of opened) put(placeOf(path), path);
  const folders = said.slice(said.findIndex((line) => line.startsWith('#include <...>')) + 1, said.findIndex((line) => line.startsWith('End of search'))).map((line) => slashes(line.trim()));

  // -### writes the command of the compiler itself, with the files of options opened.
  const command = spawnSync(gxx, [...options, '-###', '-c', source, '-o', 'seed.o'], { encoding: 'utf8' }).stderr.split(/\r?\n/).find((line) => line.includes('cc1plus'));
  const words = [...command.matchAll(/"((?:\\.|[^"\\])*)"|(\S+)/g)].map((match) => match[1]?.replace(/\\(.)/g, '$1') ?? match[2]);
  const defines = words.flatMap((word, i) => (word === '-D' ? [`-D${words[i + 1]}`] : /^-D./.test(word) ? [word] : []));

  const tool = (name) => gxx.replace(/g\+\+(\.exe)?$/, `${name}$1`);
  /** Most of the size of a compiled library is its debugging information. */
  const strip = (from, name) => {
    const small = join(temporary, name);
    execFileSync(tool('objcopy'), ['--strip-debug', from, small]);
    put(`/a/${name}`, small);
  };
  const ofCompiler = (name) => execFileSync(gxx, ['-mcpu=cortex-m0plus', '-mthumb', `-print-file-name=${name}`], { encoding: 'utf8' }).trim();
  const start = ['crti.o', 'crtbegin.o', 'crt0.o'];
  const end = ['crtend.o', 'crtn.o'];
  const system = ['libm.a', 'libc.a', 'libstdc++.a', 'libgcc.a'];
  for (const name of [...start, ...end, ...system]) strip(ofCompiler(name), name);
  const chip = ['ota.o', 'libpico.a', 'liblwip.a', 'libbearssl.a'];
  for (const name of chip) strip(join(platform, 'lib/rp2040', name), name);
  strip(join(build, 'core/core.a'), 'core.a');
  strip(join(build, 'boot2.o'), 'boot2.o');
  const objects = [];
  const walk = (folder) => {
    for (const name of readdirSync(folder).sort()) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith('.o')) objects.push(path);
    }
  };
  walk(join(build, 'libraries'));
  const archive = join(temporary, 'all.a');
  execFileSync(tool('ar'), ['rcs', archive, ...objects]);
  strip(archive, 'libraries.a');
  put('/a/memmap.ld', join(build, 'memmap_default.ld'));

  /** The options of the linker that the core keeps in files, as the linker itself takes them. */
  const forLinker = ['lib/rp2040/platform_wrap.txt', 'lib/core_wrap.txt', 'libraries/LittleFS/src/wrap_lfs_wraps.inc', 'lib/platform_undefined.txt']
    .flatMap((name) => readFileSync(join(platform, name), 'utf8').split(/\s+/).filter(Boolean))
    .flatMap((option) => (option.startsWith('-Wl,') ? option.slice(4).split(',') : [option]));
  files['/options.json'] = JSON.stringify({
    include: folders.filter((folder) => opened.some((path) => path.startsWith(`${folder}/`))).flatMap((folder) => [folder.startsWith(`${toolchain}/`) ? '-isystem' : '-I', placeOf(folder)]),
    defines,
    link: ['-u', '_printf_float', '-u', '_scanf_float', ...forLinker, ...start.map((name) => `/a/${name}`), '--start-group', '/b/sketch.o', ...['libraries.a', 'core.a', 'boot2.o', ...chip, ...system].map((name) => `/a/${name}`), '--end-group', ...end.map((name) => `/a/${name}`)],
  });
  writeFileSync(file, gzipSync(JSON.stringify(files), { level: 9 }));
  return libraries;
}
