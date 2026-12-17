// Type declaration for visual-aggregate.mjs.
export interface ShardRecord { shard?: number; total?: number; exit: number; scenarios: Record<string, string> }
export const SHARDS_PATH: URL;
export const SLICES: readonly string[];
export const EXIT_OK: number;
export const EXIT_NO_BASELINE: number;
export function recordFileName(k: number, n: number): string;
export function readGroups(path?: URL | string): string[][];
export function parseSummary(log: string): Record<string, string>;
export function decideNoFrame(input: {
  needs: Record<string, { result?: string }> | null;
  slices?: readonly string[];
}): { ok: boolean; problems: string[]; summary: string[] };
export function frameFlag(argv: readonly string[]): boolean | null;
export function decide(input: {
  needs: Record<string, { result?: string }> | null;
  records: Record<string, ShardRecord> | null;
  groups: readonly (readonly string[])[];
  slices?: readonly string[];
}): { ok: boolean; problems: string[]; summary: string[]; noBaseline: boolean };
