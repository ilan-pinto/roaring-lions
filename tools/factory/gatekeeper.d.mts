// Type declaration for gatekeeper.mjs, for tools/src/factory/gatekeeper.test.ts (strict TypeScript). Same arrangement as labels.d.mts.
export interface Pr {
  number: number; title: string; body?: string | null; state: string; draft: boolean; baseRef: string; headRef: string;
  headRepo: string | null; repo: string; author: string; labels: string[]; changedFiles: number; nodeId?: string; headSha?: string;
}
export interface Decision { action: 'merge' | 'disable' | 'none'; reasons: string[]; unlabel: boolean }
export const APPROVED: string;
export const BLOCKING_LABELS: readonly string[];
export const FILE_CAP: number;
export const MARK_ENABLED: string;
export const MARK_DISABLED: string;
export interface CheckRun { name: string; status: string; conclusion: string | null }
export interface Verdict { ok: boolean; reasons: string[] }
export const SIM_GUARD: string;
export function checksVerdict(runs: CheckRun[]): Verdict;
export function decide(event: { action: string; label?: string }, pr: Pr, files: string[] | null, verdict: Verdict): Decision;
export function commitHeadline(pr: Pick<Pr, 'title' | 'number'>): string;
export function commitBody(pr: Pick<Pr, 'body'>): string;
export function appJwt(appId: string, pem: string, nowSec: number): string;
