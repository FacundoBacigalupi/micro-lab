import { compilerStatus } from '../scripts/cores.mjs';
import type { CompileResult } from '../server/compile';

const status = compilerStatus();

/**
 * Whether the checks that compile a sketch for `board` can run: arduino-cli is there and so is the core of the board. A check
 * is skipped only for that reason (the notice of the run says so); when it can run and the compile fails, `assertHex` throws.
 * If arduino-cli did not answer in time nothing is known, so the checks run and fail loudly if the compiler is not there.
 */
export const hasCompiler = (board: 'arduino' | 'attiny85' | 'pico' = 'arduino'): boolean => status.cli && !status.missing.includes(board);

/** Throws, with what the compiler said, unless the sketch compiled to a HEX image. */
export function assertHex(result: CompileResult): asserts result is { hex: string } {
  if ('hex' in result) return;
  throw new Error('error' in result ? `The sketch did not compile: ${result.error}` : 'The compiler gave an image that is not HEX');
}
