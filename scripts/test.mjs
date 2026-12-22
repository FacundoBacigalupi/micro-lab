// Starts Vitest from a path whose drive letter is in upper case: from `c:\...` it finds no tests.
import { spawnSync } from 'node:child_process';

const cwd = process.cwd().replace(/^[a-z]:/, (drive) => drive.toUpperCase());
const result = spawnSync('npx vitest run ' + process.argv.slice(2).map((a) => JSON.stringify(a)).join(' '), { cwd, stdio: 'inherit', shell: true });
process.exit(result.status ?? 1);
