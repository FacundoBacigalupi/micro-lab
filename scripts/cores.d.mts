export interface CoreEntry {
  title: string;
  core: string;
  url: string;
  note: string;
  size: string;
}
export const CORES: Record<string, CoreEntry>;
export function coreSteps(entry: CoreEntry): string[][];
export function compileArgs(fqbn: string): string[];
export function findCli(): string;
export interface BoardEntry {
  title: string;
  fqbn: string;
  image: 'hex' | 'bin';
}
export const BOARDS: Record<string, BoardEntry>;
export interface CliAnswer {
  out?: string;
  timedOut?: boolean;
  failed?: boolean;
}
export interface CompilerStatus {
  cli: boolean;
  missing: string[];
  /** arduino-cli did not answer in time: nothing is known about the cores. */
  timedOut?: boolean;
}
export function compilerStatus(run?: (args: string[]) => CliAnswer): CompilerStatus;
export function compilerNotice(status?: CompilerStatus): string;
