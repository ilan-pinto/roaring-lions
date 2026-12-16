// Type declaration for gates-aggregate.mjs (same arrangement as cut-tag.d.mts): the workflow runs the module with `node` alone.
export const SLICES: readonly string[];
export function countFileName(k: number, n: number): string;
export function countFilesFromJson(text: string): number;
export function decide(opts: {
  needs: Record<string, { result?: string }> | null | undefined;
  counts: Record<string, string>;
  slices?: readonly string[];
}): { ok: boolean; problems: string[]; summary: string[] };
/** The first problem of every draft verdict. */
export const DRAFT_REASON: string;
export function decideDraft(opts: {
  needs: Record<string, { result?: string }> | null | undefined;
  slices: readonly string[];
}): { ok: boolean; problems: string[]; summary: string[] };
export function draftFlag(argv: readonly string[]): boolean | null;
export function isEntry(moduleUrl: string, argv1: string | undefined): boolean;
