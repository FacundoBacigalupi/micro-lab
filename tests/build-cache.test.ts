import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { pruneBuildCache, pruneSoon, resetPruneClock } from '../server/build-cache';

const root = mkdtempSync(join(tmpdir(), 'micro-lab-cache-test-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 24, 12);
const name = (n: number) => n.toString(16).toUpperCase().padStart(32, '0');
/** A build folder as arduino-cli leaves it, last used `minutes` ago. */
function build(folder: string, n: number, minutes: number, marker = '.last-used') {
  const path = join(folder, name(n));
  mkdirSync(join(path, 'sketch'), { recursive: true });
  writeFileSync(join(path, marker), '');
  const time = new Date(NOW - minutes * 60_000);
  utimesSync(join(path, marker), time, time);
  utimesSync(path, time, time);
  return path;
}
const fresh = () => mkdtempSync(join(root, 'sketches-'));

describe('pruneBuildCache', () => {
  it('keeps the newest N and deletes the older ones', async () => {
    const folder = fresh();
    for (let i = 1; i <= 10; i++) build(folder, i, 100 + i); // 1 is the newest
    const gone = await pruneBuildCache({ folder, keep: 4, now: NOW });
    expect(gone.sort()).toEqual([5, 6, 7, 8, 9, 10].map(name).sort());
    expect(readdirSync(folder).sort()).toEqual([1, 2, 3, 4].map(name));
  });
  it('lists without deleting on a dry run', async () => {
    const folder = fresh();
    for (let i = 1; i <= 5; i++) build(folder, i, 100 + i);
    expect(await pruneBuildCache({ folder, keep: 2, dryRun: true, now: NOW })).toHaveLength(3);
    expect(readdirSync(folder)).toHaveLength(5);
  });
  it('never touches a folder used within the grace time, even when it is past the limit', async () => {
    const folder = fresh();
    for (let i = 1; i <= 6; i++) build(folder, i, i <= 3 ? 1 : 100 + i); // 1-3 are being used
    const gone = await pruneBuildCache({ folder, keep: 1, now: NOW });
    expect(gone.sort()).toEqual([4, 5, 6].map(name));
    expect(readdirSync(folder).sort()).toEqual([1, 2, 3].map(name));
  });
  it('counts a folder by its newest marker, so one that is compiled again is not old', async () => {
    const folder = fresh();
    const old = build(folder, 1, 500);
    build(folder, 2, 400);
    writeFileSync(join(old, 'build.options.json'), '{}');
    utimesSync(join(old, 'build.options.json'), new Date(NOW - 60_000), new Date(NOW - 60_000));
    const gone = await pruneBuildCache({ folder, keep: 1, now: NOW });
    expect(gone).toEqual([name(2)]);
  });
  it('leaves alone everything arduino-cli did not name: other names, files, links, folders with no marker', async () => {
    const folder = fresh();
    for (let i = 1; i <= 3; i++) build(folder, i, 1000 + i);
    const other = ['cores', name(0xabc).toLowerCase(), name(5) + '0', name(6).slice(1), 'micro-lab-abc'];
    for (const n of other) {
      mkdirSync(join(folder, n));
      writeFileSync(join(folder, n, '.last-used'), '');
      utimesSync(join(folder, n), new Date(NOW - 1e9), new Date(NOW - 1e9));
    }
    writeFileSync(join(folder, name(7)), 'a file with the right name');
    mkdirSync(join(folder, name(8))); // right name, nothing of arduino-cli inside
    const outside = fresh();
    writeFileSync(join(outside, 'keep.txt'), 'x');
    try {
      symlinkSync(outside, join(folder, name(9)), 'junction');
    } catch {
      // no permission to link here
    }
    const gone = await pruneBuildCache({ folder, keep: 0, now: NOW });
    expect(gone.sort()).toEqual([1, 2, 3].map(name));
    const left = readdirSync(folder).sort();
    for (const n of [...other, name(7), name(8)]) expect(left).toContain(n);
    expect(left).toHaveLength(other.length + 2 + (left.includes(name(9)) ? 1 : 0));
    expect(readdirSync(outside)).toEqual(['keep.txt']);
  });
  it('does nothing for a folder that is not there', async () => {
    expect(await pruneBuildCache({ folder: join(root, 'missing'), keep: 0 })).toEqual([]);
  });
});

describe('pruneSoon', () => {
  it('runs at most once in a while, after which it runs again', async () => {
    resetPruneClock();
    const folder = fresh();
    for (let i = 1; i <= 3; i++) build(folder, i, 100000 + i);
    const now = Date.now();
    pruneSoon(now, [folder], 2);
    await new Promise((r) => setTimeout(r, 300));
    expect(readdirSync(folder)).toHaveLength(2);
    for (let i = 4; i <= 6; i++) build(folder, i, 100000 + i);
    pruneSoon(now + 60_000, [folder], 2); // too soon: ignored
    await new Promise((r) => setTimeout(r, 300));
    expect(readdirSync(folder)).toHaveLength(5);
    pruneSoon(now + 6 * 60_000, [folder], 2);
    await new Promise((r) => setTimeout(r, 300));
    expect(readdirSync(folder)).toHaveLength(2);
    resetPruneClock();
  });
});
