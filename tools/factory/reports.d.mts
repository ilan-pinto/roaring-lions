// Type declaration for reports.mjs.
export interface Report { workflow: string; artifact: string; file: string; title: string }
export interface Run { databaseId: number; createdAt: string }
export const REPORTS: readonly Report[];
export function listArgs(report: Report, repo?: string): string[];
export function downloadArgs(report: Report, runId: number, dir: string, repo?: string): string[];
export function latestRun(stdout: string): Run | null;
export function section(report: Report, run: Run | null, body: string | null): string;
