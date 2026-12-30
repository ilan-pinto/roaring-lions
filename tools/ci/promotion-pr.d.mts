// Type declaration for promotion-pr.mjs, so tools/src/ci/promotion-pr.test.ts (strict TypeScript) can import the plain
// Node module without an implicit-any error. Same arrangement as tools/next_version.d.mts: the module has no build step
// so a workflow step runs it with `node` alone, and this file exists only for the test.
export interface Commit { sha: string; parents: string[]; subject: string; body: string }
export interface Entry { pr: number | null; sha: string; group: string; line: string }
export interface Run { id?: number; status?: string | null; conclusion?: string | null; html_url?: string; head_sha?: string }
export interface CiRuns { tip?: Run | null; latest?: Run | null; main?: Run | null }
export type Action = 'empty' | 'create' | 'none' | 'update' | 'foreign';
export const MARKER: string;
export const END: string;
export const BODY_LIMIT: number;
export const OTHER_GROUP: string;
export const NOTES_PATH: string;
export const NOTES_GUIDE: string;
export function notesLine(raw: string | null, shipped?: readonly { version: string; raw: string }[], conflict?: boolean | null, fragments?: readonly { name: string; raw: string }[]): string;
export const NOTES_FRAGMENT_DIR: string;
export const DEPLOY_STEPS_PATH: string;
export const DEPLOY_STEPS_HEADING: string;
export const DEFERRED_STEPS_HEADING: string;
export function deployStepsSection(raw: string | null): string | null;
export function mergeConflicts(stdout: string, status: number | null): string[] | null;
export function neutralise(text: string): string;
export function groupOf(subject: string): string;
export function entryOf(commit: Commit): Entry | null;
export function entriesOf(commits: readonly Commit[]): Entry[];
export const MAIN_GREEN_GUIDE: string;
export function mainLine(ci: CiRuns | null): string;
export function ciLine(headSha: string, ci: CiRuns | null): string;
export function titleOf(entries: readonly Entry[]): string;
export function renderBody(input: {
  entries: readonly Entry[];
  headSha: string;
  baseSha: string;
  ci: CiRuns | null;
  compareUrl?: string | null;
  notes?: string | null;
  deploy?: string | null;
  limit?: number;
}): string;
export function decide(input: {
  entries: readonly Entry[];
  title: string;
  body: string;
  open: readonly { number: number; title?: string; body?: string | null }[];
}): { action: Action; number: number | null };
export function parseLog(raw: string): Commit[];
export function splitBody(body: string): { ours: string; tail: string };
export function withTail(body: string, previous: string): string;
