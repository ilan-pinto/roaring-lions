// Type declaration for heartbeat.mjs.
export interface HeartbeatPr {
  number: number;
  title: string;
  draft?: boolean;
  user?: string;
  labels: string[];
  base: string;
  head: string;
  head_sha: string;
  checks: { status?: string; conclusion?: string | null; completed_at?: string | null }[];
}
export const DEFAULT_GREEN_MIN: number;
export function markerOf(pr: number, sha: string): string;
export function skipReason(pr: HeartbeatPr): string | null;
export function planHeartbeat(input: { prs: readonly HeartbeatPr[]; markersByPr: Record<number, string[]>; nowMs: number; greenMin?: number }): { number: number; marker: string; body: string }[];
