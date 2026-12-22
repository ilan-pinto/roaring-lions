// Type declaration for weekly-report.mjs, so tools/src/factory/weekly-report.test.ts (strict TypeScript) can import the plain Node module.
export interface ReportPr { merged_at: string; checks: { completed_at?: string | null }[] }
export interface ReportRun { id?: number; status: string; conclusion?: string | null; head_branch?: string; created_at?: string; run_started_at?: string | null; updated_at: string }
export interface LeadItem { number: number; title: string; is_pr: boolean }
export interface LeadInput { number: number; title: string; labels?: string[]; is_pr?: boolean }
export interface StuckSummary { count: number; timedOut: number; runnerCancelled: number; ids: number[] }
export interface ReportMetrics {
  days: number;
  greenToMerge: { p90Min: number; n: number } | null;
  ciHours: { hours: number; perPr: number; merged: number } | null;
  leadItems: LeadItem[];
  mainRedLine: string | null;
  stuck: StuckSummary | null;
  /** A UTC day whose ci.yml runs were over GitHub's filtered-list cap: metrics 2 and 5 then print no figure. */
  ciRunsOverCap?: { day: string; total: number } | null;
}
export function p90(values: number[]): number | null;
export function greenToMerge(prs: ReportPr[]): { p90Min: number; n: number } | null;
export function ciHoursPerMergedPr(runs: ReportRun[], mergedCount: number): { hours: number; perPr: number; merged: number } | null;
export function openLeadItems(items: LeadInput[]): LeadItem[];
export function stuckRuns(entries: { run: ReportRun; jobs: { conclusion?: string | null }[]; supersededByNewerRun?: boolean }[], nowMs: number): StuckSummary | null;
export function renderReport(metrics: ReportMetrics): string;
export function collectPages<T>(getJson: (path: string) => Promise<unknown>, path: string, pick: (doc: unknown) => T[], opts?: { maxPages?: number; stop?: (batch: T[]) => boolean }): Promise<T[]>;
export const RETRY_STATUSES: number[];
export const FETCH_TIMEOUT_MS: number;
export function github(path: string, token: string, opts?: { tries?: number; backoffMs?: number; timeoutMs?: number; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> }): Promise<unknown>;
export const FILTERED_QUERY_CAP: number;
export function utcDays(sinceMs: number, untilMs: number): string[];
export function fetchCiRuns(getJson: (path: string) => Promise<unknown>, repo: string, sinceMs: number, untilMs: number): Promise<{ runs: ReportRun[]; overCap: { day: string; total: number } | null }>;
