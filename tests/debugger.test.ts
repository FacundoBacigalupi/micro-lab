import { describe, expect, it, vi } from 'vitest';
import { cleanDebug, Debugger, type DebugInfo } from '../src/engine/debugger';
import { EXAMPLES } from '../src/engine/examples';
import { loadPico, loadPicoSketch, wordsOf } from '../src/engine/pico';
import { Simulator } from '../src/engine/simulator';
import type { Part } from '../src/engine/types';
import { parseHex } from '../src/engine/programs';
import { debugInfo } from '../scripts/debug-info.mjs';
import { compile } from '../server/compile';
import { hasCompiler } from './compiler';

const example = (id: string) => EXAMPLES.find((e) => e.id === id)!.circuit;
const lineOf = (part: Part, text: string) => part.source!.split('\n').findIndex((l) => l.includes(text)) + 1;
const board = (id: string) => example(id).parts.find((p) => p.debug)!;

describe('the debugger', () => {
  it('stops before a line, waits there while time stands still, and goes on', () => {
    const part = board('ex-serial');
    const sim = new Simulator(example('ex-serial'), () => undefined);
    const debug = sim.debugger(part.id)!;
    const setup = lineOf(part, 'Serial.begin');
    debug.setBreakpoints([setup]);
    sim.advance(500);
    expect(sim.stopped).toBe(part.id);
    expect(debug.line).toBe(setup);
    expect(sim.time).toBeLessThan(500);
    expect(sim.baud(part.id)).toBe(0);
    const { time } = sim;
    sim.advance(500);
    expect(sim.time).toBe(time);
    debug.go();
    expect(sim.stopped).toBeUndefined();
    sim.advance(100);
    expect(sim.time).toBeCloseTo(time + 100);
    expect(sim.baud(part.id)).toBe(9600);
  });

  it('stops once in each turn of the loop, and goes from line to line', () => {
    const part = board('ex-fade');
    const sim = new Simulator(example('ex-fade'), () => undefined);
    const debug = sim.debugger(part.id)!;
    const write = lineOf(part, 'analogWrite(9, level);');
    debug.setBreakpoints([write]);
    const times: number[] = [];
    for (let i = 0; i < 4; i++) {
      sim.advance(1000);
      expect(debug.line).toBe(write);
      times.push(sim.time);
      debug.go();
    }
    // The delay(20) of each turn.
    for (let i = 1; i < 4; i++) expect(times[i] - times[i - 1]).toBeCloseTo(20, 0);
    sim.advance(1000);
    const lines: number[] = [];
    for (let i = 0; i < 6; i++) {
      debug.next();
      sim.advance(1000);
      lines.push(debug.line!);
    }
    expect(lines).toContain(write + 1);
    expect(lines).toContain(write);
    lines.forEach((line, i) => i && expect(line).not.toBe(lines[i - 1]));
  });

  it('changes nothing of what the program does', () => {
    const run = (stops: boolean) => {
      const part = board('ex-lcd');
      const sim = new Simulator(example('ex-lcd'), () => undefined);
      const debug = sim.debugger(part.id)!;
      if (stops) debug.setBreakpoints(part.debug!.lines.filter((_, i) => i % 2 === 0));
      let count = 0;
      while (sim.time < 1500) {
        sim.advance(1500 - sim.time);
        if (sim.stopped !== undefined) {
          count++;
          debug.go();
        }
      }
      const { cpu } = (sim as unknown as { boards: { arduino: { cpu: { data: Uint8Array; cycles: number; pc: number } } }[] }).boards[0].arduino;
      return { count, state: { lines: sim.lines('l'), data: [...cpu.data].join(), cycles: cpu.cycles, pc: cpu.pc } };
    };
    const [free, stopped] = [run(false), run(true)];
    expect(stopped.count).toBeGreaterThan(10);
    expect(stopped.state).toEqual(free.state);
  }, 60000);

  it('works on the ATtiny85, with two chips and the static variables of a function', () => {
    const circuit = example('ex-tiny-spi-link');
    const sim = new Simulator(circuit, () => undefined);
    const master = circuit.parts.find((p) => p.id === 'm')!;
    const debug = sim.debugger('m')!;
    debug.setBreakpoints([lineOf(master, 'on = !on')]);
    const seen: string[] = [];
    // The compiler prepares a part of that line before the loop: the first stop is there.
    sim.advance(2000);
    debug.go();
    for (let i = 0; i < 3; i++) {
      sim.advance(2000);
      expect(sim.stopped).toBe('m');
      expect(debug.values()[0]).toMatchObject({ name: 'on', inside: 'loop' });
      seen.push(debug.values()[0].text);
      debug.go();
    }
    expect(seen).toEqual(['false', 'true', 'false']);
  }, 60000);

  it('keeps going with the same chip when the circuit changes, and is not there without the information', () => {
    const circuit = example('ex-serial');
    const part = board('ex-serial');
    const sim = new Simulator(circuit, () => undefined);
    const debug = sim.debugger(part.id);
    expect(new Simulator(circuit, () => undefined, sim).debugger(part.id)).toBe(debug);
    const bare = { ...circuit, parts: circuit.parts.map((p) => ({ ...p, debug: undefined })) };
    expect(new Simulator(bare, () => undefined).debugger(part.id)).toBeUndefined();
  });

  it('finds the next line with instructions for a line that has none', () => {
    const part = board('ex-serial');
    const debug = new Simulator(example('ex-serial'), () => undefined).debugger(part.id)!;
    expect(debug.lineWithCode(1)).toBe(Math.min(...part.debug!.lines.filter((_, i) => i % 2 === 0)));
    expect(debug.lineWithCode(100000)).toBeUndefined();
  });

  it('comes with every compiled example', () => {
    for (const { id, circuit } of EXAMPLES) {
      for (const part of circuit.parts) if (part.source && (part.code?.length || part.codeRef)) {
        expect(part.debug?.lines.length, id).toBeGreaterThan(4);
        const count = part.source.split('\n').length;
        expect(part.debug!.lines.every((n, i) => i % 2 || (n >= 1 && n <= count)), id).toBe(true);
        expect(cleanDebug(JSON.parse(JSON.stringify(part.debug))), id).toEqual(part.debug);
      }
    }
  });
});

describe('the debugger on the Pico', () => {
  const start = async (id: string) => {
    await loadPico();
    await loadPicoSketch();
    const part = board(id);
    const sim = new Simulator(example(id), () => undefined);
    return { part, sim, debug: sim.debugger(part.id)! };
  };

  it('stops before a line, and once in each turn of the loop', async () => {
    const { part, sim, debug } = await start('ex-pico-blink');
    debug.setBreakpoints([lineOf(part, 'pinMode')]);
    sim.advance(2000);
    expect(debug.line).toBe(lineOf(part, 'pinMode'));
    const { time } = sim;
    sim.advance(100);
    expect(sim.time).toBe(time);
    const waits = part.source!.split('\n').flatMap((l, i) => (/^ *delay\(/.test(l) ? [i + 1] : []));
    debug.setBreakpoints([waits[0]]);
    const times: number[] = [];
    for (let i = 0; i < 4; i++) {
      debug.go();
      sim.advance(3000);
      expect(debug.line).toBe(waits[0]);
      times.push(sim.time);
    }
    const turn = waits.reduce((sum, line) => sum + Number(/delay\((\d+)/.exec(part.source!.split('\n')[line - 1])![1]), 0);
    for (let i = 1; i < 4; i++) expect(times[i] - times[i - 1]).toBeCloseTo(turn, 0);
    // Line by line.
    const lines = Array.from({ length: 6 }, () => {
      debug.next();
      sim.advance(3000);
      return debug.line!;
    });
    lines.forEach((line, i) => expect(line).not.toBe(i ? lines[i - 1] : waits[0]));
    expect(lines).toContain(waits[0]);
  }, 60_000);

  it('changes nothing of what the program does', async () => {
    const run = async (stops: boolean) => {
      const { part, sim, debug } = await start('ex-pico-thermo');
      if (stops) debug.setBreakpoints(part.debug!.lines.filter((_, i) => i % 2 === 0));
      let count = 0;
      while (sim.time < 1800) {
        sim.advance(1800 - sim.time);
        if (sim.stopped !== undefined) {
          count++;
          debug.go();
        }
      }
      const { chip } = (sim as unknown as { boards: { arduino: { chip: { core: { registers: Uint32Array }; sram: Uint8Array; clock: { nanos: number } } } }[] }).boards[0].arduino;
      return { count, state: { serial: sim.serial(part.id), registers: [...chip.core.registers], nanos: chip.clock.nanos, ram: Buffer.from(chip.sram).toString('base64') } };
    };
    const [free, stopped] = [await run(false), await run(true)];
    expect(free.state.serial).toContain('Temperature');
    expect(stopped.count).toBeGreaterThan(20);
    expect(stopped.state).toEqual(free.state);
  }, 60_000);

  it('remembers the breakpoints that are set before the emulator has arrived', async () => {
    vi.resetModules();
    const [{ Simulator: Fresh }, { EXAMPLES: examples }] = [await import('../src/engine/simulator'), await import('../src/engine/examples')];
    const { circuit } = examples.find((e) => e.id === 'ex-pico-blink')!;
    const part = circuit.parts.find((p) => p.debug)!;
    const sim = new Fresh(circuit, () => undefined);
    const debug = sim.debugger(part.id)!;
    expect(debug.values().every((v) => v.text === '?')).toBe(true);
    debug.setBreakpoints([lineOf(part, 'pinMode')]);
    for (let i = 0; i < 200 && sim.stopped === undefined; i++) {
      sim.advance(20);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(debug.line).toBe(lineOf(part, 'pinMode'));
  }, 60_000);
});

describe('the values of the variables', () => {
  const show = (shape: DebugInfo['vars'][number]['shape'], bytes: number[]) => {
    const ram = Uint8Array.from(bytes);
    const chip = { stoppedAt: null, stopAt: () => undefined, go: () => undefined, peek: (at: number, size: number) => ram.slice(at, at + size) };
    return new Debugger(chip, { lines: [1, 2], vars: [{ name: 'v', at: 0, shape }] }).values()[0].text;
  };
  it('are written the way a person reads them', () => {
    expect(show(['i', 2], [0xfe, 0xff])).toBe('-2');
    expect(show(['u', 4], [0xff, 0xff, 0xff, 0xff])).toBe('4294967295');
    expect(show(['f', 4], [0, 0, 0xc0, 0x3f])).toBe('1.5');
    expect(show(['b', 1], [1])).toBe('true');
    expect(show(['c', 1], [65])).toBe("'A' (65)");
    expect(show(['c', 1], [0])).toBe('0');
    expect(show(['p', 2], [0x1a, 0x01])).toBe('0x011A');
    expect(show(['a', 2, ['a', 2, ['u', 1]]], [1, 2, 3, 4])).toBe('[[1, 2], [3, 4]]');
    expect(show(['a', 6, ['c', 1]], [104, 105, 0, 120, 120, 120])).toBe('"hi"');
    expect(show(['s', 3, [['x', 0, ['i', 2]], ['on', 2, ['b', 1]]]], [5, 0, 0])).toBe('{ x: 5, on: false }');
    expect(show(['t', 6], [6, 0, 8, 0, 2, 0, 111, 107])).toBe('"ok"');
    // The Pico: pointers and the numbers of a String take 4 bytes, and there are numbers of 8.
    expect(show(['t', 12], [12, 0, 0, 0, 9, 0, 0, 0, 2, 0, 0, 0, 111, 107])).toBe('"ok"');
    expect(show(['p', 4], [0, 1, 0, 0x20])).toBe('0x20000100');
    expect(show(['u', 8], Array(8).fill(255))).toBe('18446744073709551615');
    expect(show(['i', 8], Array(8).fill(255))).toBe('-1');
    expect(show(['f', 8], [0, 0, 0, 0, 0, 0, 0xf8, 0x3f])).toBe('1.5');
    expect(show(['a', 40, ['u', 1]], Array(40).fill(7))).toMatch(/^\[7(, 7){31}, …\]$/);
  });
  it('refuses what a damaged file brings', () => {
    const vars: unknown[] = [];
    for (const raw of [null, 5, {}, { lines: [1], vars }, { lines: ['a', 2], vars }, { lines: [1, -2], vars }, { lines: [1, 2] }]) expect(cleanDebug(raw)).toBeUndefined();
    let deep: unknown = ['u', 1];
    for (let i = 0; i < 50; i++) deep = ['a', 1, deep];
    expect(cleanDebug({ lines: [1, 2], vars: [{ name: 'a', at: 1, shape: ['z', 1] }, { name: 'b', at: 1, shape: ['u', 99] }, { name: 'c', at: 1, shape: deep }, null, { name: 'd', at: 1, shape: ['u', 1] }] })?.vars.map((v) => v.name)).toEqual(['d']);
    expect(debugInfo(Buffer.from('not an ELF file'))).toBeUndefined();
    expect(debugInfo(Buffer.alloc(200))).toBeUndefined();
  });
});

describe('the information of a sketch compiled now', () => {
  for (const [type, more] of [['arduino', {}], ['pico', { big: '8589934592', fine: '0.2' }]] as const) it.skipIf(!hasCompiler(type))(`has the place and the kind of every variable of the sketch, and none of the libraries (${type})`, async () => {
    const source = `struct Point { int x; byte y; };
int counter = 5;
${type === 'pico' ? 'uint64_t big = 1; double fine = 0.1;' : ''}
float ratio = 1.5;
char text[6] = "hola";
byte grid[2][3] = {{1, 2, 3}, {4, 5, 6}};
Point p = {-7, 9};
String s = "abc";
void setup() { Serial.begin(9600); }
void loop() {
  static long calls = 0;
  calls++;
  counter -= 10;
  ratio *= 2; ${type === 'pico' ? 'big <<= 33; fine += 0.1; Serial.println(fine + big);' : ''}
  text[0]++;
  grid[1][2]++;
  p.x--;
  s += 'd';
  Serial.println(ratio + counter + text[1] + grid[0][1] + p.y + s.length() + calls);
  delay(100);
}
`;
    const result = await compile(source, type);
    if ('error' in result) throw new Error(result.error);
    const code = 'hex' in result ? parseHex(result.hex) : wordsOf(Buffer.from(result.bin, 'base64'));
    if (type === 'pico') await loadPico();
    const sim = new Simulator({ parts: [{ id: 'u', type, x: 0, y: 0, program: 'custom', source, code, debug: result.debug }], wires: [] }, () => undefined);
    const debug = sim.debugger('u')!;
    debug.setBreakpoints([20]);
    sim.advance(1500);
    expect(debug.line).toBe(20);
    expect(Object.fromEntries(debug.values().map((v) => [(v.inside ? `${v.inside}.` : '') + v.name, v.text]))).toEqual({
      counter: '-5', ratio: '3', text: '"iola"', grid: '[[1, 2, 3], [4, 5, 7]]', p: '{ x: -8, y: 9 }', s: '"abcd"', 'loop.calls': '1', ...more,
    });
  }, 180_000);
});
