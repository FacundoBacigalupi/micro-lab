import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain CommonJS script
import check from '../scripts/check-node.cjs';
import pkg from '../package.json';

describe('the Node.js check of the launchers', () => {
  it('accepts 22.12+, 24 and 26+, and refuses the rest', () => {
    for (const v of ['22.12.0', 'v22.13.1', '22.22.0', '24.0.0', '24.9.9', '26.0.0', '26.15.1', '30.1.0']) expect(check.supported(v), v).toBe(true);
    for (const v of ['20.19.0', '22.11.9', '22.0.0', '23.0.0', '23.11.0', '25.0.0', '25.9.0', '18.0.0']) expect(check.supported(v), v).toBe(false);
  });
  it('agrees with the engines of package.json', () => {
    expect(pkg.engines.node).toBe('^22.12.0 || ^24.0.0 || >=26.0.0');
  });
  it('exits 0 on this Node (the one the tests run on)', () => {
    expect(spawnSync(process.execPath, ['scripts/check-node.cjs'], { encoding: 'utf8' }).status).toBe(0);
  });
  it('the launchers run it first and say what version is needed', async () => {
    const { readFileSync } = await import('node:fs');
    for (const file of ['start.sh', 'start.bat']) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).toContain('check-node.cjs');
      expect(text, file).toContain('22.12');
      expect(text.indexOf('check-node.cjs'), file).toBeLessThan(text.indexOf('start.mjs'));
    }
  });
});
