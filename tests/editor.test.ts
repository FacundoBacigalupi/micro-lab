import { describe, expect, it } from 'vitest';
import { findAll, issuesOf, lineOf, shiftLines } from '../src/ui/code';

describe('code editor helpers', () => {
  it('finds the errors that point into the sketch, one per line', () => {
    const out = 'sketch.ino: In function \'void setup()\':\nsketch.ino:3:5: error: \'foo\' was not declared in this scope\nsketch.ino:3:9: error: second on the same line\nsketch.ino:7:1: fatal error: Nope.h: No such file\nsketch.ino:9:2: warning: unused\n/usr/lib/x.h:4:1: error: elsewhere';
    expect(issuesOf(out)).toEqual([
      { line: 3, column: 5, message: "'foo' was not declared in this scope" },
      { line: 7, column: 1, message: 'Nope.h: No such file' },
    ]);
    expect(issuesOf('Loaded')).toEqual([]);
  });

  it('finds text ignoring case, without overlaps', () => {
    expect(findAll('aAaa', 'aa')).toEqual([0, 2]);
    expect(findAll('LED led Led', 'led')).toEqual([0, 4, 8]);
    expect(findAll('abc', '')).toEqual([]);
  });

  it('turns a position into a line and a column', () => {
    expect(lineOf('ab\ncde\nf', 5)).toEqual({ line: 1, column: 2 });
    expect(lineOf('ab', 0)).toEqual({ line: 0, column: 0 });
  });

  it('indents and unindents every selected line', () => {
    const text = 'a\n  b\n    c\nd';
    const indented = shiftLines(text, 0, 11, false);
    expect(indented.text).toBe('  a\n    b\n      c\nd');
    const back = shiftLines(indented.text, indented.from, indented.to, true);
    expect(back.text).toBe(text);
    expect([back.from, back.to]).toEqual([0, 11]);
  });

  it('unindents only what is there and keeps the caret on its line', () => {
    expect(shiftLines('a\n b', 0, 4, true).text).toBe('a\nb');
    expect(shiftLines('\tx', 2, 2, true)).toEqual({ text: 'x', from: 1, to: 1 });
    expect(shiftLines('  x', 1, 1, true)).toEqual({ text: 'x', from: 0, to: 0 });
    // A selection ending at the start of a line leaves that line alone.
    expect(shiftLines('  a\n  b', 0, 4, true).text).toBe('a\n  b');
  });
});
