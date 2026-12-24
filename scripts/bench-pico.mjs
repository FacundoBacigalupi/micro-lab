// Speed of the emulated Pico against real time: how many milliseconds of simulated time one millisecond of CPU time buys, for loops that
// never sleep (compute, digitalWrite, UART polling and the hand-written Thumb blink).
//
//   node scripts/bench-pico.mjs                         # this checkout, 5 rounds
//   node scripts/bench-pico.mjs --only digitalWrite      # one program (compute, digitalWrite, uart, thumb blink)
//   node scripts/bench-pico.mjs --rounds 9 --cpu 1500  # more rounds, longer runs (CPU milliseconds measured; --warm is the warm-up)
//   node scripts/bench-pico.mjs --baseline ../old-copy  # interleaved against another checkout (with its own node_modules)
//
// The sketches are compiled with arduino-cli (the Pico core must be installed) and cached in the temp folder. Every run is measured as
// CPU time (process.cpuUsage), the rounds alternate between the checkouts, and the median of each is printed; on a slow, noisy machine
// single runs vary by half, so trust the ratios and not the absolute numbers. The warm-up is long on purpose: the code is optimised by the
// JavaScript engine while it runs, and a page that runs for minutes is in that steady state, which can be twice as fast as the first second.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, createServer } from 'vite';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const rounds = Number(option('rounds', 5));
const warmCpu = Number(option('warm', 1500));
const only = option('only');
const measureCpu = Number(option('cpu', 800));
// No websocket, no file watcher, no dependency scan: this only loads modules.
const SERVER = { middlewareMode: true, hmr: false, ws: false, watch: null };
const here = resolve(import.meta.dirname, '..');
const roots = [{ name: 'new', root: here }];
if (option('baseline')) roots.unshift({ name: 'old', root: resolve(option('baseline')) });

const SKETCHES = {
  compute: `volatile unsigned int buf[64]; volatile unsigned int sum;
    void setup() {}
    void loop() { for (int i = 0; i < 64; i++) { buf[i] = buf[i] * 3 + i; sum += (buf[i] ^ (sum >> 3)) + i; } }`,
  digitalWrite: `void setup() { pinMode(25, OUTPUT); }
    void loop() { digitalWrite(25, HIGH); digitalWrite(25, LOW); }`,
  uart: `int n;
    void setup() { Serial1.begin(115200); }
    void loop() { Serial1.println(n++); }`,
};

async function compileSketches() {
  const folder = join(tmpdir(), 'micro-lab-bench');
  mkdirSync(folder, { recursive: true });
  let compiler;
  const out = {};
  for (const [name, source] of Object.entries(SKETCHES)) {
    const file = join(folder, `${name}-${createHash('sha1').update(source).digest('hex').slice(0, 10)}.bin`);
    if (!existsSync(file)) {
      compiler ??= await createServer({ root: here, logLevel: 'error', server: SERVER, appType: 'custom' });
      const result = await (await compiler.ssrLoadModule('/server/compile.ts')).compile(source, 'pico');
      if (!('bin' in result)) throw new Error(`${name}: ${result.error}`);
      writeFileSync(file, Buffer.from(result.bin, 'base64'));
    }
    out[name] = new Uint8Array(readFileSync(file));
  }
  await compiler?.close();
  return out;
}

const images = await compileSketches();

// Each checkout is bundled the way the page is (constants inlined, one module), because the module loader of the dev server turns every
// imported constant into a property read and so slows the hot loop of the emulator by a visible amount.
const loaded = [];
for (const { name, root } of roots) {
  const outDir = join(tmpdir(), 'micro-lab-bench', `build-${name}`);
  await build({
    root,
    logLevel: 'error',
    configFile: false,
    ssr: { noExternal: true },
    build: {
      ssr: true,
      outDir,
      emptyOutDir: true,
      minify: false,
      target: 'esnext',
      rolldownOptions: { input: { pico: join(root, 'src/engine/pico.ts'), 'pico-chip': join(root, 'src/engine/pico-chip.ts') }, output: { entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' } },
    },
  });
  loaded.push({ name, pico: await import(pathToFileURL(join(outDir, 'pico.mjs')).href), chip: await import(pathToFileURL(join(outDir, 'pico-chip.mjs')).href) });
}

const programs = {
  ...Object.fromEntries(Object.entries(images).map(([name, bytes]) => [name, (pico) => pico.wordsOf(bytes)])),
  'thumb blink': (pico) => pico.PICO_TEST_BLINK,
};

/** Runs 1 ms slices until `cpu` milliseconds of CPU time have passed (the timer is coarse on Windows, so short runs say nothing); returns the simulated ms. */
function spin(mcu, from, cpu, maxMs) {
  const before = process.cpuUsage();
  let t = from;
  while (t - from < maxMs) {
    mcu.run(++t);
    const used = process.cpuUsage(before);
    if ((used.user + used.system) / 1000 >= cpu) break;
  }
  const used = process.cpuUsage(before);
  return { simulated: t - from, cpu: (used.user + used.system) / 1000, end: t };
}

/** The speed of one run: simulated milliseconds per CPU millisecond. */
function measure({ chip }, words) {
  const mcu = chip.createPico(words, 0);
  // The sketch sets the clock and its pins first, and the code gets compiled and optimised while it warms up; none of that is measured.
  const warm = spin(mcu, 0, warmCpu, 2000);
  const run = spin(mcu, warm.end, measureCpu, 5000);
  return run.simulated / run.cpu;
}

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const results = {};
for (let round = 0; round < rounds; round++) {
  for (const [program, make] of Object.entries(programs)) {
    if (only && program !== only) continue;
    for (const entry of loaded) {
      const speed = measure(entry, make(entry.pico));
      if (process.env.BENCH_VERBOSE) console.log(round, program, entry.name, speed.toFixed(3));
      ((results[program] ??= {})[entry.name] ??= []).push(speed);
    }
  }
}
console.log(`median (and best) of ${rounds} rounds, ${measureCpu} CPU ms each after ${warmCpu} of warm-up (x1 is real time):`);
for (const [program, byName] of Object.entries(results)) {
  const line = Object.entries(byName).map(([name, list]) => `${name} x${median(list).toFixed(2)} (best x${Math.max(...list).toFixed(2)})`);
  if (byName.old) line.push(`ratio ${(median(byName.new) / median(byName.old)).toFixed(2)} (best ${(Math.max(...byName.new) / Math.max(...byName.old)).toFixed(2)})`);
  console.log(`${program.padEnd(14)} ${line.join('   ')}`);
}
