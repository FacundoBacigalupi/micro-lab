import { dirname, join } from 'node:path';
import { defineConfig } from 'vitest/config';

// Started from `c:\...` (lower-case drive), the command line and its workers load Vitest from `c:\...`, while the
// test files resolve `import 'vitest'` to `C:\...`: two copies, and the one the tests use never gets a runner
// ("no tests found"). Pointing the import at the copy that is running keeps a single one. The config is only a
// workaround for a path written in another case, so it does nothing when the paths already agree.
const running = process.argv[1] ? join(dirname(process.argv[1]), 'dist', 'index.js') : '';
const resolved = new URL(import.meta.resolve('vitest')).pathname.slice(1);
const differs = running.toLowerCase().replaceAll('\\', '/') === resolved.toLowerCase() && running.replaceAll('\\', '/') !== resolved;

export default defineConfig({
  resolve: differs ? { alias: { vitest: running } } : {},
  test: { globalSetup: ['tests/notice.ts'] },
});
