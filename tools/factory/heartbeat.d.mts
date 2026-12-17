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
  checks: { status?: string; conclusion?: string | null; started_at?: string | null; completed_at?: string | null }[];
}
/** A comment as the API returns it, in the fields the heartbeat reads (GH-2406). */
export interface HeartbeatComment { user?: { login?: string } | null; body?: string | null; created_at?: string }
export const DEFAULT_GREEN_MIN: number;
export function markerOf(pr: number, sha: string): string;
export function withdrawnMarkerOf(pr: number, sha: string): string;
export function skipReason(pr: HeartbeatPr): string | null;
export function withdrawnSkipReason(pr: HeartbeatPr): string | null;
export function gatekeeperLastWord(comments: readonly HeartbeatComment[], appLogin?: string): HeartbeatComment | null;
export function isCiRunningRefusal(body: string | null | undefined): boolean;
export function noPushSince(comment: HeartbeatComment | null, checks: HeartbeatPr['checks']): boolean;
export function planHeartbeat(input: {
  prs: readonly HeartbeatPr[];
  markersByPr: Record<number, string[]>;
  commentsByPr?: Record<number, HeartbeatComment[]>;
  nowMs: number;
  greenMin?: number;
  appLogin?: string;
}): { number: number; marker: string; body: string }[];
