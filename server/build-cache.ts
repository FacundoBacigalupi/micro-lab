/**
 * arduino-cli keeps one build-cache folder per compiled sketch and never reuses it here (every compile uses a new temporary sketch folder, so
 * the name, the MD5 of its path, is new each time). It deletes the ones unused for 30 days; this keeps their number bounded as well.
 * `--build-path` would avoid them but made each compile about 3 times slower, so the folders are pruned afterwards instead.
 */
import { lstat, readdir, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

/** How many build folders are kept (the newest ones). Change here. */
export const KEEP_BUILDS = 200;
/** A folder touched more recently than this is never deleted: a compile (120 s at most, here or in another program) may be using it. */
export const BUILD_GRACE_MS = 15 * 60_000;
/** The pruning runs at most this often. */
export const PRUNE_EVERY_MS = 5 * 60_000;

/** The name arduino-cli gives a build folder: the MD5 of the sketch path as 32 upper-case hex digits. Nothing else is touched. */
export const BUILD_NAME = /^[0-9A-F]{32}$/;

/** Where arduino-cli 1.x keeps `sketches/<hash>` (Go's `os.UserCacheDir()` plus `arduino`), and the temporary folder older versions used. */
export function buildCacheFolders(): string[] {
  const { platform, env } = process;
  const user = platform === 'win32' ? env.LOCALAPPDATA : platform === 'darwin' ? join(homedir(), 'Library', 'Caches') : env.XDG_CACHE_HOME || join(homedir(), '.cache');
  return [...new Set([user && join(user, 'arduino', 'sketches'), join(tmpdir(), 'arduino', 'sketches')].filter((p): p is string => !!p))];
}

export interface PruneOptions {
  /** The `sketches` folder to prune. */
  folder: string;
  keep?: number;
  graceMs?: number;
  /** Only list what would be deleted. */
  dryRun?: boolean;
  now?: number;
}

/** Deletes all but the newest `keep` build folders of `folder` that are older than the grace time; returns the names it deleted (or would). */
export async function pruneBuildCache({ folder, keep = KEEP_BUILDS, graceMs = BUILD_GRACE_MS, dryRun = false, now = Date.now() }: PruneOptions): Promise<string[]> {
  let names: string[];
  try {
    names = (await readdir(folder)).filter((name) => BUILD_NAME.test(name));
  } catch {
    return [];
  }
  const found: { name: string; used: number }[] = [];
  for (const name of names) {
    const path = join(folder, name);
    try {
      const info = await lstat(path);
      // A real folder arduino-cli made: it holds `.last-used` (touched on every compile) or the options file of a build. A link or a bare folder is not ours.
      if (!info.isDirectory()) continue;
      let used = info.mtimeMs;
      let marked = false;
      for (const marker of ['.last-used', 'build.options.json']) {
        try {
          used = Math.max(used, (await lstat(join(path, marker))).mtimeMs);
          marked = true;
        } catch {
          // not there
        }
      }
      if (marked) found.push({ name, used });
    } catch {
      // gone meanwhile
    }
  }
  found.sort((a, b) => b.used - a.used || (a.name < b.name ? -1 : 1));
  const doomed = found.slice(Math.max(0, keep)).filter((entry) => now - entry.used >= graceMs).map((entry) => entry.name);
  if (!dryRun) {
    for (const name of doomed) await rm(join(folder, name), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => undefined);
  }
  return doomed;
}

let last = 0;
let pruning: Promise<void> | undefined;

/** Prunes the build caches after a compile, at most once every `PRUNE_EVERY_MS` and never two at once. Never throws and is not waited for. */
export function pruneSoon(now = Date.now(), folders = buildCacheFolders(), keep = KEEP_BUILDS): void {
  if (pruning || now - last < PRUNE_EVERY_MS) return;
  last = now;
  pruning = (async () => {
    for (const folder of folders) await pruneBuildCache({ folder, keep }).catch(() => undefined);
  })().finally(() => {
    pruning = undefined;
  });
}

/** For tests: forget when the last pruning was. */
export function resetPruneClock(): void {
  last = 0;
}
