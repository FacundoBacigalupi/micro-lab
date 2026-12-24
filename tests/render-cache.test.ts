import { describe, expect, it } from 'vitest';
import { junctions, netJunctions } from '../src/ui/router';

/** The editor draws every frame: what it can keep between frames has to give the same answer as working it out again. */
describe('junctions of a net', () => {
  // A trunk from (0,0) to (60,0) with a branch that leaves it at (30,0).
  const trunk = [{ x: 0, y: 0 }, { x: 60, y: 0 }];
  const branch = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 40 }];

  it('are the same as working them out, and are kept for the same routes', () => {
    const paths = new Map([['a', trunk], ['b', branch]]);
    const first = netJunctions(paths, 'n1', ['a', 'b']);
    expect(first).toEqual(junctions([trunk, branch]));
    expect(first.length).toBeGreaterThan(0);
    expect(netJunctions(paths, 'n1', ['a', 'b'])).toBe(first);
  });

  it('are worked out again when the routes change, even for the same net and wires', () => {
    const before = new Map([['a', trunk], ['b', branch]]);
    expect(netJunctions(before, 'n1', ['a', 'b'])).toHaveLength(1);
    const moved = new Map([['a', trunk], ['b', [{ x: 0, y: 0 }, { x: 30, y: 0 }]]]);
    expect(netJunctions(moved, 'n1', ['a', 'b'])).toEqual(junctions([trunk, [{ x: 0, y: 0 }, { x: 30, y: 0 }]]));
    expect(netJunctions(moved, 'n1', ['a', 'b'])).toHaveLength(0);
  });

  it('keeps one answer per net', () => {
    const paths = new Map([['a', trunk], ['b', branch], ['c', trunk]]);
    expect(netJunctions(paths, 'n1', ['a', 'b'])).toHaveLength(1);
    expect(netJunctions(paths, 'n2', ['c'])).toHaveLength(0);
    expect(netJunctions(paths, 'n1', ['a', 'b'])).toHaveLength(1);
  });
});
