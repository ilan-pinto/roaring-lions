// Type declaration for fleet.mjs, so tools/src/factory/fleet.test.ts (strict TypeScript) can import the plain Node module.
export interface FleetWorker {
  name: string;
  status_bucket: 'working' | 'blocked' | 'review_ready' | 'completed' | 'failed';
  updated_at: string;
  connection_status?: string;
  needs_action?: string;
  holds_issue?: string;
}
export interface FleetCheck { status?: string; conclusion?: string | null; completed_at?: string | null }
export interface FleetPr {
  number: number;
  title: string;
  draft?: boolean;
  user?: string;
  labels?: string[];
  base?: string;
  head_sha?: string;
  created_at?: string;
  checks: FleetCheck[];
  /** GH-2408: the PR head's ci.yml runs; absent or empty reads as no re-run. */
  ciRuns?: FleetCiRun[];
}
export interface FleetCiRun { head_sha?: string; event?: string; created_at?: string; run_attempt?: number }
export interface FleetOpts { blockedMin?: number; idleMin?: number; greenMin?: number }
export interface FleetReport {
  idleWorkers: { name: string; reason: string }[];
  greenUnmergedPrs: { number: number; title: string; greenSince: string; greenMinutes: number; holds: string[]; rerunAttempt: number | null }[];
  markdown: string;
}
export const DEFAULTS: { blockedMin: number; idleMin: number; greenMin: number };
export function holdReasons(pr: Pick<FleetPr, 'title' | 'labels' | 'user' | 'base'>): string[];
export function greenSince(checks: FleetCheck[]): number | null;
export function latestCiRun(runs: FleetCiRun[], headSha: string | undefined): FleetCiRun | null;
export function rerunAttempt(runs: FleetCiRun[], headSha: string | undefined): number | null;
export function ciRunsOf(get: (path: string) => Promise<unknown>, repo: string, sha: string): Promise<FleetCiRun[]>;
export function workerFlag(worker: FleetWorker, nowMs: number, opts?: FleetOpts): string | null;
export function fleetReport(input: { workers: FleetWorker[]; prs: FleetPr[]; nowMs: number; opts?: FleetOpts }): FleetReport;
