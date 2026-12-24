import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkProgram } from '../src/engine/models';
import { ProgramError, parseHex } from '../src/engine/programs';

type Text = typeof import('../src/ui/i18n');
let text: Text;

beforeAll(async () => {
  // The page keeps its language in localStorage, which the tests do not have.
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  vi.stubGlobal('navigator', { language: 'es-AR' });
  text = await import('../src/ui/i18n');
});
afterAll(() => vi.unstubAllGlobals());

const caught = (run: () => void): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('did not throw');
};

describe('the errors of loading a program are said in the language of the page', () => {
  it('says a program that is too large for the ATtiny85 or the Uno in Spanish and in English', () => {
    const tiny = caught(() => checkProgram('attiny85', new Array(4097).fill(0)));
    const uno = caught(() => parseHex(':01800000AAD5'));
    expect(tiny).toBeInstanceOf(ProgramError);
    text.setLanguage('es');
    expect(text.programErrorText(tiny)).toBe('El programa no entra en un ATtiny85: tiene 8194 bytes y el chip tiene 8192');
    text.setLanguage('en');
    expect(text.programErrorText(tiny)).toBe('The program does not fit in an ATtiny85: it has 8194 bytes and the chip has 8192');
    expect(uno).toBeInstanceOf(ProgramError);
    text.setLanguage('es');
    expect(text.programErrorText(uno)).toBe('El programa no entra en un Arduino Uno');
  });

  it('says the other HEX problems in both languages and leaves other errors as they are', () => {
    for (const [source, es, en] of [
      ['hello', 'No es un archivo Intel HEX', 'Not an Intel HEX file'],
      [':00000001FF', 'El archivo HEX no tiene programa', 'The HEX file has no program'],
      [':0200000000FF00', 'El archivo HEX está dañado', 'Damaged HEX file'],
    ] as const) {
      const error = caught(() => parseHex(source));
      text.setLanguage('es');
      expect(text.programErrorText(error)).toBe(es);
      text.setLanguage('en');
      expect(text.programErrorText(error)).toBe(en);
    }
    expect(text.programErrorText(new Error('boom'))).toBe('boom');
  });
});
