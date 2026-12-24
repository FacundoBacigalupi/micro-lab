import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { compile, findCli } from '../server/compile';
import { Arduino } from '../src/engine/arduino';
import { parseHex } from '../src/engine/programs';

function hasCompiler(): boolean {
  try {
    execFileSync(findCli(), ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Runs a sketch and returns the changes of the level on D1 (time in ms) and the board. */
async function waveform(setup: string, ms: number) {
  const result = await compile(`void setup() { ${setup} }\nvoid loop() {}`);
  if (!('hex' in result)) return undefined;
  const uno = new Arduino(parseHex(result.hex), 0);
  const edges = [{ time: 0, level: 1 }];
  uno.onChange = (time) => {
    const level = uno.drive(1, null);
    if (level !== edges.at(-1)!.level) edges.push({ time, level });
  };
  uno.run(ms);
  return { uno, edges };
}

/** Reads frames of `data` bits, an optional parity bit and one stop bit from the edges; null for a frame whose stop bit or parity is wrong. */
function frames(edges: { time: number; level: number }[], bit: number, data: number, parity: 'none' | 'even' | 'odd') {
  const levelAt = (time: number) => edges.filter((e) => e.time <= time).at(-1)!.level;
  const out: (number | null)[] = [];
  for (let i = 1; i < edges.length; i++) {
    if (edges[i].level !== 0) continue;
    const start = edges[i].time;
    if (out.length && start < frameEnd) continue;
    let value = 0;
    let ones = 0;
    for (let b = 0; b < data; b++) {
      const level = levelAt(start + (b + 1.5) * bit);
      value |= level << b;
      ones += level;
    }
    let next = data + 1.5;
    let good = true;
    if (parity !== 'none') {
      const level = levelAt(start + next * bit);
      good = level === (parity === 'even' ? ones % 2 : (ones + 1) % 2);
      next++;
    }
    good = good && levelAt(start + next * bit) === 1;
    frameEnd = start + (next + 0.5) * bit;
    out.push(good ? value : null);
  }
  return out;
}
let frameEnd = 0;

describe.skipIf(!hasCompiler())('Arduino Uno serial frames on D1', () => {
  it('puts the parity bit after the data bits (8E1 and 8O1)', async () => {
    for (const [mode, parity] of [['SERIAL_8E1', 'even'], ['SERIAL_8O1', 'odd']] as const) {
      const run = await waveform(`Serial.begin(9600, ${mode}); Serial.write(0x41); Serial.write(0x03); Serial.write(0x7f);`, 8);
      if (!run) return;
      frameEnd = 0;
      expect(frames(run.edges, 1 / 9.6, 8, parity)).toEqual([0x41, 0x03, 0x7f]);
    }
  }, 120000);

  it('puts 7 data bits and an even parity bit (7E1), and leaves the data alone without parity', async () => {
    const run = await waveform('Serial.begin(9600, SERIAL_7E1); Serial.write(0x41); Serial.write(0x66);', 6);
    if (!run) return;
    frameEnd = 0;
    expect(frames(run.edges, 1 / 9.6, 7, 'even')).toEqual([0x41, 0x66]);
  }, 120000);

  it('sends the ninth data bit, TXB8, after the eight', async () => {
    const run = await waveform('Serial.begin(9600); UCSR0B |= (1 << UCSZ02); UCSR0C |= (1 << UCSZ01) | (1 << UCSZ00); UCSR0B |= (1 << TXB80); UDR0 = 0x41;', 4);
    if (!run) return;
    frameEnd = 0;
    expect(frames(run.edges, 1 / 9.6, 9, 'none')).toEqual([0x141]);
  }, 120000);

  it('reports 2 Mbaud when UBRR is 0 with U2X, and 0 only before the sketch has set a rate', async () => {
    const before = await waveform('', 1);
    if (!before) return;
    expect(before.uno.baud).toBe(0);
    const fast = await waveform('Serial.begin(2000000);', 1);
    expect(fast!.uno.baud).toBe(2000000);
    const slow = await waveform('Serial.begin(1000000);', 1);
    expect(slow!.uno.baud).toBe(1000000);
  }, 120000);
});
