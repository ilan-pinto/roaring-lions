// Type declaration for queue.mjs (same arrangement as labels.d.mts).
export interface QueueIssue { number: number; title: string; state: string; labels: string[]; body?: string | null }
export interface Slice {
  number: number;
  title: string;
  lane: string;
  prio: string | null;
  risk: string;
  agent: string;
  reviewer: string | null;
  note: string | null;
  plan: string | null;
  skills: string[];
}
export interface QueueResult {
  byLane: Record<string, Slice[]>;
  skipped: { number: number; reason: string }[];
  needsTriage: number[];
}
export const SKILLS: readonly string[];
export const ROUTING: Record<string, { agent: string; reviewer: string | null; note: string | null }>;
export function riskOf(labels: readonly string[]): string | null;
export function planOf(body: string | null | undefined): string | null;
export function skillsOf(body: string | null | undefined): string[];
export function nextSlices(issues: readonly QueueIssue[], opts?: { lane?: string }): QueueResult;
export const QUEUE_FLOOR: number;
export interface QueueHealth {
  eligible: number;
  floor: number;
  low: boolean;
  refill: { ruled: number[]; triaged: number[]; awaitingRuling: number[] };
  staleBuilding: number[];
  building: number;
  contradictions: { issue: number; why: string }[];
  locks: Record<string, number[]>;
}
export const NOT_STARTED: readonly string[];
export function contradictionsOf(open: readonly { number: number; labels: string[] }[]): { issue: number; why: string }[];
export function locksHeld(open: readonly { number: number; labels: string[] }[], inWork: readonly string[]): Record<string, number[]>;
export function queueHealth(issues: readonly QueueIssue[], opts?: { floor?: number }): QueueHealth;
export interface AuditPr { number: number; state: string; mergedAt: string | null; base: string; draft: boolean; body?: string | null }
export interface PrAudit {
  mergedInWork: { issue: number; prs: number[]; labels: string[] }[];
  buildingWithOpenPr: { issue: number; prs: { number: number; draft: boolean }[] }[];
}
export function prAuditOf(issues: readonly { number: number; state: string; labels: string[] }[], prs: readonly AuditPr[]): PrAudit;
export function closedPrsSince<T extends { updatedAt: string }>(readPage: (page: number) => Promise<T[]>, since: string, opts?: { pageSize?: number; maxPages?: number }): Promise<{ prs: T[]; truncated: boolean }>;
export function main(argv: readonly string[]): Promise<void>;
