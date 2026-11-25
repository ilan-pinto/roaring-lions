// Type declaration for ci-watch.mjs, so tools/src/factory/ci-watch.test.ts (strict TypeScript) can import the plain Node module.
export type RunKind = 'ignored' | 'healthy' | 'stuck' | 'queued-too-long' | 'runner-cancelled';
export interface WatchOpts { noProgressMin?: number; queuedMin?: number; supersededByNewerRun?: boolean; boardIssue?: number | null }
export interface WatchStep { name?: string; status?: string; completed_at?: string | null }
export interface WatchJob { name?: string; status?: string; conclusion?: string | null; started_at?: string | null; steps?: WatchStep[] }
export interface WatchRun {
  id: number;
  head_branch: string;
  status: string;
  conclusion?: string | null;
  created_at: string;
  run_started_at?: string | null;
  html_url?: string;
  pull_requests?: { number: number }[];
}
export interface WatchEntry { run: WatchRun; jobs: WatchJob[]; supersededByNewerRun?: boolean }
export interface WatchTarget { kind: 'pr' | 'issue' | 'summary'; number?: number }
export interface PlannedComment { target: WatchTarget; marker: string; body: string }
export const DEFAULTS: { noProgressMin: number; queuedMin: number };
export function classifyRun(run: WatchRun, jobs: WatchJob[], nowMs: number, opts?: WatchOpts): { kind: RunKind; detail: string };
export function targetKey(target: WatchTarget): string;
export function markerOf(runId: number, kind: string): string;
export function planComments(entries: WatchEntry[], existingMarkersByTarget: Record<string, string[]>, nowMs: number, opts?: WatchOpts): PlannedComment[];
export function isSuperseded(run: WatchRun, runs: WatchRun[]): boolean;
export function fetchAllCommentBodies(getJson: (path: string) => Promise<{ body?: string | null }[]>, repo: string, number: number, maxPages?: number): Promise<string[]>;
export const AGGREGATE_JOBS: readonly string[];
