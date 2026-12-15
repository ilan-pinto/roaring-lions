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
}
export interface FleetOpts { blockedMin?: number; idleMin?: number; greenMin?: number }
export interface FleetReport {
  idleWorkers: { name: string; reason: string }[];
  greenUnmergedPrs: { number: number; title: string; greenSince: string; greenMinutes: number; holds: string[] }[];
  markdown: string;
}
export const DEFAULTS: { blockedMin: number; idleMin: number; greenMin: number };
export function holdReasons(pr: Pick<FleetPr, 'title' | 'labels' | 'user' | 'base'>): string[];
export function greenSince(checks: FleetCheck[]): number | null;
export function workerFlag(worker: FleetWorker, nowMs: number, opts?: FleetOpts): string | null;
export function fleetReport(input: { workers: FleetWorker[]; prs: FleetPr[]; nowMs: number; opts?: FleetOpts }): FleetReport;
