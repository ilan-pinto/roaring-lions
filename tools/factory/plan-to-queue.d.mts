// Type declaration for plan-to-queue.mjs (same arrangement as labels.d.mts).
export interface PlanItem {
  key: string;
  title: string;
  lane: string;
  prio: string;
  risk: string;
  plan?: string;
  acceptance: string[];
  skills?: string[];
  locks?: string[];
  issue?: number;
}
export interface ExistingIssue { number: number; title: string; state?: string; labels: string[]; body?: string | null }
export interface Create { key: string; title: string; body: string; labels: string[] }
export interface Update { key: string; number: number; title?: string; body?: string; labels?: string[] }
export interface SyncPlan {
  create: Create[];
  update: Update[];
  unchanged: { key: string; number: number }[];
  dropped: { key: string; number: number }[];
}
export const SKILLS: readonly string[];
export const LANES: readonly string[];
export const PRIOS: readonly string[];
export const RISKS: Record<string, string>;
export const PLAN_DIR: string;
export const PRE_QUEUE: readonly string[];
export function markerOf(key: string): string;
export function keyOf(body: string | null | undefined): string | null;
export function privacyProblem(s: string): string | null;
export const SKILLED_RISKS: readonly string[];
export function skillWarnings(doc: { items?: readonly { key?: string; risk?: string; skills?: readonly string[] }[] }): string[];
export function validatePlan(doc: unknown, ctx?: { exists?: (path: string) => boolean; locks?: readonly string[] }): string[];
export function bodyOf(item: PlanItem): string;
export function refreshBody(existing: string, item: PlanItem): string;
export function planSync(items: readonly PlanItem[], existingIssues: readonly ExistingIssue[]): SyncPlan;
export function statusOf(issues: readonly ExistingIssue[]): Record<string, { issue: number; state: string; closed: boolean; title: string }>;
