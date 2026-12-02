// Type declaration for promote-status.mjs, so tools/src/factory/promote-status.test.ts (strict TypeScript) can import the
// plain Node module. Same arrangement as labels.d.mts: the workflow runs the module with `node` alone.
export const IN_PROGRESS: string;
export const DONE: string;
export const IN_DEV: string;
export function prNumbersOf(subjects: readonly string[]): number[];
export function stripCode(body: string | null | undefined): string;
export function notOnMainProblem(after: string, runGit: (args: string[]) => number): string | null;
export function markerOf(after: string): string;
export function closingRefsOf(body: string | null | undefined): number[];
export function titleRefsOf(title: string | null | undefined): number[];
export interface IssueNow { number: number; state: string; labels: string[]; isPr?: boolean }
export interface FlipPlan {
  flip: { issue: number; prs: number[]; close: boolean; removeInProgress: boolean; removeInDev: boolean }[];
  unlinked: { pr: number; titleRefs: number[] }[];
  skipped: { issue: number; why: string }[];
}
export function planFlip(prs: readonly { number: number; title?: string | null; body?: string | null }[], issues: ReadonlyMap<number, IssueNow>): FlipPlan;
export function parseRange(value: string | null | undefined): { before: string; after: string } | { problem: string };
