import { compilerNotice } from '../scripts/cores.mjs';

/** Runs once before the tests: says what the compiling tests will skip, so a green run is not read as all checked. */
export default function setup(): void {
  const notice = compilerNotice();
  if (notice) console.warn('\n\x1b[33mWARNING: ' + notice + '\x1b[0m\n');
}
