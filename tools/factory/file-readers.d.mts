// Type declaration for file-readers.mjs, so tools/src/factory/file-readers.test.ts (strict TypeScript) can import the
// plain Node module. Same arrangement as verify.d.mts.
export interface TestSource { path: string; src: string }
export interface Census { readers: { test: string; paths: string[] }[]; unresolved: string[] }
export function isCode(path: string): boolean;
export function pathCandidates(src: string): string[];
export function readersIndex(tests: readonly TestSource[], tracked: readonly string[]): Map<string, string[]>;
export function changedIndex(tests: readonly TestSource[], tracked: readonly string[], changed: readonly string[]): Map<string, string[]>;
export function readersOf(path: string, index: ReadonlyMap<string, readonly string[]>): string[];
export function census(index: ReadonlyMap<string, readonly string[]>, tests: readonly TestSource[]): Census;
export function loadRepo(cwd?: string): { tracked: string[]; tests: TestSource[] };
export function main(argv: string[]): number;
