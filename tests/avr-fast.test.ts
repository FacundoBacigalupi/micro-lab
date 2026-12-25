import { avrInstruction, AVRTimer, CPU, timer0Config } from 'avr8js';
import { describe, expect, it } from 'vitest';
import { AvrFast } from '../src/engine/avr-fast';

/** Repeatable random numbers. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Two equal chips with the same registers and RAM: one for the library and one for the fast way. */
function pair(flash: Uint16Array, next: () => number, timer: boolean): [CPU, CPU] {
  const data = Uint8Array.from({ length: 0x900 }, () => Math.floor(next() * 256));
  // The I/O registers start at 0, so that the timer starts stopped; the stack is in the RAM.
  data.fill(0, 32, 0x100);
  data[93] = 0x80;
  data[94] = 4;
  return [0, 1].map(() => {
    const cpu = new CPU(flash.slice(), 0x800);
    if (timer) new AVRTimer(cpu, timer0Config);
    cpu.data.set(data);
    return cpu;
  }) as [CPU, CPU];
}

function same(library: CPU, fast: CPU, what: string): void {
  if (library.pc !== fast.pc || library.cycles !== fast.cycles) expect([fast.pc, fast.cycles], what).toEqual([library.pc, library.cycles]);
  if (Buffer.compare(library.data, fast.data)) expect(Array.from(fast.data), what).toEqual(Array.from(library.data));
}

describe('fast way of running the AVR chips', () => {
  it('does the same as the library with every word there is', () => {
    const next = random(1);
    const flash = new Uint16Array(64);
    const [library, fast] = pair(flash, next, false);
    for (let word = 0; word < 0x10000; word++) {
      // Now and then the word that follows takes two words, which matters to the ones that skip it.
      const after = next() < 0.3 ? 0x940e : Math.floor(next() * 0x900);
      const start = [0, 30, 62][word % 3];
      for (const cpu of [library, fast]) cpu.progMem.set([word, after], start);
      const runner = new AvrFast(fast);
      for (let round = 0; round < 3; round++) {
        const edge = [0, 1, 127, 128, 255];
        for (let i = 0; i < 32; i++) library.data[i] = fast.data[i] = next() < 0.4 ? edge[Math.floor(next() * 5)] : Math.floor(next() * 256);
        library.data[95] = fast.data[95] = Math.floor(next() * 128);
        library.data[93] = fast.data[93] = 0x80;
        library.data[94] = fast.data[94] = 4;
        library.pc = fast.pc = start;
        avrInstruction(library);
        runner.run(fast.cycles + 1);
        same(library, fast, `word ${word.toString(16)} followed by ${after.toString(16)}`);
      }
    }
  }, 60000);

  it('takes events and interrupts at the same instant as the library, in random programs', () => {
    let interrupts = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const next = random(seed);
      // Common instructions, with the ones that start the timer, let its interrupts in and read its counter.
      const flash = Uint16Array.from({ length: 512 }, () => {
        const word = Math.floor(next() * 0x10000);
        const kind = next();
        if (kind < 0.04) return 0x9478; // sei
        if (kind < 0.05) return 0x94f8; // cli
        if (kind < 0.09) return 0xb400 | (word & 0x1f0) | 0x206; // in r, TCNT0
        if (kind < 0.12) return 0xbc05 | (word & 0x1f0); // out TCCR0B, r
        if (kind < 0.14) return 0x9518; // reti
        return kind < 0.7 ? word % 0x9000 : word;
      });
      const [library, fast] = pair(flash, next, true);
      const runner = new AvrFast(fast);
      for (const cpu of [library, fast]) {
        cpu.writeData(0x6e, 7); // the three interrupts of the timer
        cpu.writeData(0x45, 1); // running at the speed of the chip
      }
      let until = 0;
      for (let slice = 0; slice < 60; slice++) {
        until += 1 + Math.floor(next() * 200);
        while (library.cycles < until) {
          avrInstruction(library);
          const { pc } = library;
          library.tick();
          if (library.pc !== pc) interrupts++;
        }
        runner.run(until);
        same(library, fast, `seed ${seed}, slice ${slice}`);
      }
    }
    expect(interrupts).toBeGreaterThan(500);
  }, 60000);
});
