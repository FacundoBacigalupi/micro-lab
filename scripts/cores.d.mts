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
