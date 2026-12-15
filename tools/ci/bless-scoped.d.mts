// Type declaration for bless-scoped.mjs, so tools/src/ci/bless-scoped.test.ts (strict TypeScript) can import the plain Node module. The workflow runs it with `node` alone.
export function changedPaths(porcelain: string, root?: string): string[];
export function blessedSet(o: { changed: string[]; scenario?: string; stashFiles: string[] }): { pngs: string[]; envs: string[]; missing: string[] };
export type ScopedResult = {
  written: string[];
  manifests: string[];
  wroteWhole: string[];
  behind: string[];
  warnings: string[];
  notices: string[];
  blessed: string[];
};
export function applyScopedBless(o: { stash: string; target: string; changed: string[]; scenario?: string }): ScopedResult;
export function main(argv: string[], io?: { log: (l: string) => void; err: (l: string) => void }): number;
