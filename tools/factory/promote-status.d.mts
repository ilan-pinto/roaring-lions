// Type declaration for promote-status.mjs, so tools/src/factory/promote-status.test.ts (strict TypeScript) can import the
// plain Node module. Same arrangement as labels.d.mts: the workflow runs the module with `node` alone.
export const IN_PROGRESS: string;
export const DONE: string;
export const IN_DEV: string;
export const WORK_LABELS: readonly string[];
export function workLabelsOf(labels: readonly string[]): string[];
export const GITHUB_TRIES: number;
export const GITHUB_MAX_WAIT_MS: number;
export function retryDelayMs(status: number, headers: { get(name: string): string | null }, attempt: number, nowMs: number): number | null;
export function github(method: string, path: string, token: string, body?: unknown): Promise<unknown>;
export function removeLabel(repo: string, issue: number, label: string, token: string): Promise<void>;
export function prNumbersOf(subjects: readonly string[]): number[];
export function stripCode(body: string | null | undefined): string;
export function notOnMainProblem(after: string, runGit: (args: string[]) => number): string | null;
export function markerOf(after: string): string;
export function closingRefsOf(body: string | null | undefined): number[];
export function titleRefsOf(title: string | null | undefined): number[];
export interface IssueNow { number: number; state: string; labels: string[]; isPr?: boolean }
export interface FlipPlan {
  flip: { issue: number; prs: number[]; close: boolean; removeInProgress: boolean; removeInDev: boolean; removeWork: string[] }[];
  unlinked: { pr: number; titleRefs: number[] }[];
  skipped: { issue: number; why: string }[];
}
export function planFlip(prs: readonly { number: number; title?: string | null; body?: string | null }[], issues: ReadonlyMap<number, IssueNow>): FlipPlan;
export function parseRange(value: string | null | undefined): { before: string; after: string } | { problem: string };
