import { describe, expect, it } from 'vitest';
import { BOARDS } from '../scripts/cores.mjs';
import { MODELS } from '../src/engine/models';

// The compile server keeps its own table (vite.config.ts imports it and must not pull in `src/engine`).
describe('compile boards', () => {
  it('match the microcontroller models', () => {
    expect(Object.keys(BOARDS).sort()).toEqual(MODELS.map((m) => m.type).sort());
    for (const model of MODELS) {
      expect(BOARDS[model.type], model.type).toEqual({ title: model.title, fqbn: model.fqbn, image: model.image });
    }
  });
});
