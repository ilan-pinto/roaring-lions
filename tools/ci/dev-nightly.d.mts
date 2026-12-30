// Type declaration for dev-nightly.mjs, so tools/src/ci/dev-nightly.test.ts (strict TypeScript) can import the plain Node
// module. Same arrangement as the other tools/ci modules: the workflows run it with `node` alone.
export const VERDICT_ISSUE: number;
export const CI_WORKFLOW: string;
export const BRANCH: string;
export interface JobResult { name: string; conclusion: string | null }
export function minutesBetween(startIso: string, endIso: string): number;
export function failingJobs(jobs: readonly JobResult[]): string[];
export function verdictLine(run: { sha: string; createdAt: string; updatedAt: string; conclusion: string | null; url: string; attempt?: number; jobs: readonly JobResult[] }): string;
export function waitingLine(sha: string, today: string, url: string): string;
export interface RunLite { status: string; conclusion: string | null; created_at: string; event?: string; html_url?: string }
export function decide(runs: readonly RunLite[], today: string): { action: 'wait' | 'report' | 'unchanged' | 'dispatch'; run?: RunLite };
export function unchangedLine(sha: string, today: string, lastPassDay: string, lastPassUrl: string): string;
