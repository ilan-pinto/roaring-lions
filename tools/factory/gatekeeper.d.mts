// Type declaration for gatekeeper.mjs, for tools/src/factory/gatekeeper.test.ts (strict TypeScript). Same arrangement as labels.d.mts.
export interface Pr {
  number: number; title: string; body?: string | null; state: string; draft: boolean; baseRef: string; headRef: string;
  headRepo: string | null; repo: string; author: string; labels: string[]; changedFiles: number; nodeId?: string; headSha?: string;
}
export interface Decision { action: 'merge' | 'disable' | 'none'; reasons: string[]; unlabel: boolean }
export const APPROVED: string;
/** Check runs that must be present and succeed (GH-2405 holds each to a job ci.yml defines). */
export const REQUIRED_RUNS: readonly string[];
/** Check runs that must be present and may be skipped. */
export const SKIPPABLE_RUNS: readonly string[];
export const BLOCKING_LABELS: readonly string[];
export const TITLE_HOLDS: readonly { re: RegExp; says: string; why: string }[];
export const FILE_CAP: number;
export const MARK_ENABLED: string;
export const MARK_DISABLED: string;
export interface CheckRun { name: string; status: string; conclusion: string | null; app?: string | { slug?: string } | null; id?: number; run?: number | null; workflow?: string }
export function runIdOf(url: unknown): number | null;
export function checkRunOf(r: { name: string; status: string; conclusion: string | null; app?: { slug?: string } | null; id?: number; details_url?: string | null }): CheckRun;
export function latestRuns(runs: CheckRun[]): CheckRun[];
export function checkRunsFrom(getJson: (path: string) => Promise<unknown>, repo: string, sha: string): Promise<CheckRun[]>;
export interface Verdict { ok: boolean; reasons: string[] }
export const SIM_GUARD: string;
export const CI_WAIT_TAIL: string;
export const UNLABELED_REASON: string;
export const MARK_APPROVED_RE: RegExp;
export function markApproved(sha: string): string;
export interface Who { approvers: string[]; simGuardBy?: string | null; approvedSha?: string | null }
export interface GateEvent { action: string; label?: string; sender?: string; sha?: string }
export function checksVerdict(runs: CheckRun[], strictSim?: boolean): Verdict;
export function touchesSim(files: string[] | null): boolean;
export function parseApprovers(raw: string | undefined): string[];
export function labelAppliedBy(events: { event: string; label?: { name: string }; actor?: { login: string } | null }[], label: string): string | null;
export function mergeMutation(pr: Pick<Pr, 'nodeId'>, sha: string, headline: string, body: string): { query: string; variables: { id: string | undefined; h: string; b: string; sha: string } };
export function decide(event: GateEvent, pr: Pr, files: string[] | null, verdict: Verdict, who?: Who): Decision;
export function commitHeadline(pr: Pick<Pr, 'title' | 'number'>): string;
export function commitBody(pr: Pick<Pr, 'body'>): string;
export function appJwt(appId: string, pem: string, nowSec: number): string;
export const APP_LOGIN: string;
export function approvedShaFrom(comments: readonly { user?: { login?: string } | null; body?: string | null }[], appLogin?: string): string | null;
export interface CommentRow { user?: { login?: string } | null; body?: string | null }
export function fetchAllComments<T = CommentRow>(getJson: (path: string) => Promise<T[]>, repo: string, number: number, maxPages?: number): Promise<T[]>;
export function approvedShaOf(getJson: (path: string) => Promise<CommentRow[]>, repo: string, number: number, appLogin?: string): Promise<string | null>;
export function repeatsLastWord(comments: readonly CommentRow[], mark: string, text: string): boolean;
