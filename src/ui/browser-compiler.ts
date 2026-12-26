/** The compiler that runs inside the page, when its files are served next to it (`npm run browser-compiler` prepares them). */
import type { WorkerAnswer, WorkerRequest } from './compile-worker';

/** The longest a compile may take before the compiler is stopped, in ms; the first one also downloads it (about 6 MB, and 15 for the Pico). */
const LIMIT = 60_000;
const FIRST_LIMIT = 300_000;

const base = new URL('compiler/', document.baseURI).href;
let worker: Worker | undefined;
let asked = 0;
/** The compilers that have been used already: until then they have to be downloaded. The Pico has its own. */
const ready = new Set<boolean>();
const isPico = (board: string): boolean => board === 'pico';
export const compilerReady = (board: string): boolean => ready.has(isPico(board));

/** The boards it can compile for; none when it is not there. */
export function browserBoards(): Promise<string[]> {
  // Asked each time (it is a small file): it may have been prepared while the page was open.
  return fetch(`${base}info.json`)
    .then(async (response) => (response.ok ? ((await response.json()) as { boards: string[] }).boards : []))
    // A page without it may answer something else than JSON.
    .catch(() => []);
}

function stop(): void {
  worker?.terminate();
  worker = undefined;
}

export function compileInBrowser(source: string, board: string): Promise<Omit<WorkerAnswer, 'id'>> {
  worker ??= new Worker(new URL('./compile-worker.ts', import.meta.url), { type: 'module' });
  const mine = worker;
  const id = ++asked;
  const limit = compilerReady(board) ? LIMIT : FIRST_LIMIT;
  return new Promise((resolve) => {
    const finish = (answer: Omit<WorkerAnswer, 'id'>) => {
      clearTimeout(timer);
      mine.removeEventListener('message', heard);
      mine.removeEventListener('error', failed);
      // After a fault the next compile starts with a new one.
      if (answer.broken && worker === mine) stop();
      if (!answer.broken) ready.add(isPico(board));
      resolve(answer);
    };
    const heard = ({ data }: MessageEvent<WorkerAnswer>) => data.id === id && finish(data);
    const failed = (event: ErrorEvent) => finish({ error: event.message, broken: true });
    const timer = setTimeout(() => finish({ error: `Compiling took more than ${limit / 1000} s and was stopped.`, broken: true }), limit);
    mine.addEventListener('message', heard);
    mine.addEventListener('error', failed);
    mine.postMessage({ id, base, board, source } satisfies WorkerRequest);
  });
}
