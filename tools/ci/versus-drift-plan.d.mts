// Type declaration for versus-drift-plan.mjs, so tools/src/ci/versus-drift-plan.test.ts (strict TypeScript) can import the plain Node
// module. Same arrangement as the other tools/ci modules: the workflow runs it with `node` alone.
export const WORKFLOW: string;
export const READ_PREFIX: string;
export const READ_PATHS: readonly string[];
export function decide(o: { event: string; last: string | null; changed: readonly string[] | null; url?: string | null }): { run: boolean; reason: string };
export function lastRead(get: (path: string) => Promise<unknown>): Promise<{ sha: string; url: string } | null>;
export function changedSince(sha: string, cwd?: string): string[] | null;
