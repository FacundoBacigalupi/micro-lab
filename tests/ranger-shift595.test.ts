import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { compile, findCli } from '../server/compile';
import { Simulator } from '../src/engine/simulator';
import { parseHex } from '../src/engine/programs';
import type { Circuit, Part } from '../src/engine/types';

function hasCompiler(): boolean {
  try {
    execFileSync(findCli(), ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const part = (id: string, type: Part['type']): Part => ({ id, type, x: 0, y: 0 });
const wire = (id: string, from: [string, number], to: [string, number]) => ({ id, from: { part: from[0], pin: from[1] }, to: { part: to[0], pin: to[1] } });

/** The Uno drives TRIG of an HC-SR04 straight (D8) or through a 74HC595 (SER D8, SRCLK D10, RCLK D11, Q0 to TRIG); ECHO goes to D9. */
function circuit(through595: boolean, code?: number[]): Circuit {
  const u = { ...part('u', 'arduino'), ...(code ? { program: 'custom' as const, code } : {}) };
  const parts = [u, part('r', 'ranger'), part('P1', 'pot')];
  const wires = [wire('echo', ['r', 0], ['u', 7]), wire('dist', ['P1', 0], ['r', 1])];
  if (through595) {
    parts.push(part('h', 'shift595'));
    wires.push(wire('ser', ['u', 0], ['h', 0]), wire('clk', ['u', 2], ['h', 1]), wire('latch', ['u', 3], ['h', 2]), wire('trig', ['h', 0], ['r', 0]));
  } else {
    wires.push(wire('trig', ['u', 0], ['r', 0]));
  }
  return { parts, wires };
}

const triggered = (sim: Simulator) => [...(sim as unknown as { devices: Map<string, { device: { triggered?: boolean } }> }).devices.values()].map((e) => e.device.triggered);

describe('an HC-SR04 whose TRIG comes through another part', () => {
  it('knows that a board can pulse TRIG for less than a slice, also through a 74HC595', () => {
    expect(triggered(new Simulator(circuit(false), () => undefined))).toContain(true);
    expect(triggered(new Simulator(circuit(true), () => undefined))).toContain(true);
  });

  it('keeps the board in 1 ms slices only when nothing drives TRIG', () => {
    const slices = (c: Circuit, ms = 200) => {
      const sim = new Simulator(c, () => undefined);
      const board = (sim as unknown as { boards: { arduino: { run(t: number): void } }[] }).boards[0].arduino;
      const run = board.run.bind(board);
      let n = 0;
      board.run = (t: number) => {
        n++;
        run(t);
      };
      sim.advance(ms);
      return n;
    };
    expect(slices({ parts: [part('u', 'arduino')], wires: [] })).toBeLessThanOrEqual(201);
    expect(slices({ parts: [part('u', 'arduino'), part('h', 'shift595'), part('r', 'ranger')], wires: [wire('1', ['h', 0], ['r', 0])] })).toBeLessThanOrEqual(201);
    expect(slices(circuit(true), 50)).toBeGreaterThan(60);
  });
});

const SKETCH = `
const int SER = 8, SRCLK = 10, RCLK = 11, ECHO = 9;
void q0(int v) {
  digitalWrite(SER, v);
  digitalWrite(SRCLK, HIGH); digitalWrite(SRCLK, LOW);
  digitalWrite(RCLK, HIGH); digitalWrite(RCLK, LOW);
}
void setup() {
  Serial.begin(9600);
  pinMode(SER, OUTPUT); pinMode(SRCLK, OUTPUT); pinMode(RCLK, OUTPUT); pinMode(ECHO, INPUT);
  q0(0);
}
void loop() {
  q0(1);
  delayMicroseconds(12);
  q0(0);
  Serial.println(pulseIn(ECHO, HIGH, 30000));
  delay(50);
}
`;
const DIRECT = `
void setup() { Serial.begin(9600); pinMode(8, OUTPUT); pinMode(9, INPUT); }
void loop() {
  digitalWrite(8, HIGH);
  delayMicroseconds(12);
  digitalWrite(8, LOW);
  Serial.println(pulseIn(9, HIGH, 30000));
  delay(50);
}
`;

describe.skipIf(!hasCompiler())('HC-SR04 measured by pulseIn, from compiled sketches', () => {
  const measure = async (source: string, through595: boolean) => {
    const result = await compile(source);
    if (!('hex' in result)) throw new Error('error' in result ? result.error : 'unexpected image');
    const sim = new Simulator(circuit(through595, parseHex(result.hex)), () => undefined);
    sim.setLevel('P1', 100);
    sim.advance(400);
    const lines = sim.serial('u').trim().split('\n').map((l) => Number(l.trim()));
    return lines.at(-2)!;
  };

  it('gives the same echo time straight from the pin and through a 74HC595', { timeout: 180_000 }, async () => {
    const direct = await measure(DIRECT, false);
    const through = await measure(SKETCH, true);
    expect(direct).toBeGreaterThan(1000);
    expect(through).toBeGreaterThan(1000);
    expect(Math.abs(through - direct)).toBeLessThan(150);
  });
});
