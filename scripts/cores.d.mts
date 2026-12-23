export interface CoreEntry {
  title: string;
  core: string;
  url: string;
  note: string;
  size: string;
}
export const CORES: Record<string, CoreEntry>;
export function coreSteps(entry: CoreEntry): string[][];
export function findCli(): string;
export interface BoardEntry {
  title: string;
  fqbn: string;
  image: 'hex' | 'bin';
}
export const BOARDS: Record<string, BoardEntry>;
export function compilerStatus(): { cli: boolean; missing: string[] };
export function compilerNotice(): string;
