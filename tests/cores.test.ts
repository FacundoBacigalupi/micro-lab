import { describe, expect, it } from 'vitest';
import { compilerNotice, compilerStatus } from '../scripts/cores.mjs';

type Run = (args: string[]) => { out?: string; timedOut?: boolean; failed?: boolean };
const LIST = 'ID  Installed  Latest  Name\narduino:avr 1.8.6 1.8.6 Arduino AVR Boards\n';

describe('what the compiling checks know about arduino-cli', () => {
  it('a missing arduino-cli is not found', () => {
    const status = compilerStatus((() => ({ failed: true })) as Run);
    expect(status.cli).toBe(false);
    expect(compilerNotice(status)).toContain('was not found');
  });
  it('an empty core list means the cores are missing', () => {
    const run: Run = (args) => (args[0] === 'version' ? { out: 'arduino-cli 1' } : { out: '' });
    const status = compilerStatus(run);
    expect(status).toEqual({ cli: true, missing: ['arduino', 'attiny85', 'pico'] });
    expect(compilerNotice(status)).toContain('is not installed');
  });
  it('a core list with the Uno core leaves the others missing', () => {
    const status = compilerStatus(((args) => (args[0] === 'version' ? { out: 'x' } : { out: LIST })) as Run);
    expect(status.missing).toEqual(['attiny85', 'pico']);
  });
  it('a core list that times out is not "not installed": it says it does not know', () => {
    const status = compilerStatus(((args) => (args[0] === 'version' ? { out: 'x' } : { timedOut: true })) as Run);
    expect(status).toEqual({ cli: true, missing: [], timedOut: true });
    expect(compilerNotice(status)).toContain('did not answer');
    expect(compilerNotice(status)).not.toContain('SKIPPED');
  });
  it('a version that times out is not "not found" either', () => {
    expect(compilerStatus((() => ({ timedOut: true })) as Run)).toMatchObject({ cli: true, timedOut: true });
  });
  it('everything installed gives no notice', () => {
    const all = 'arduino:avr 1\nattiny:avr 1\nrp2040:rp2040 1\n';
    expect(compilerNotice(compilerStatus(((args) => (args[0] === 'version' ? { out: 'x' } : { out: all })) as Run))).toBe('');
  });
});
