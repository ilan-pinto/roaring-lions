// Type declaration for macos-retry.mjs, so tools/src/ci/macos-retry.test.ts (strict TypeScript) can import the plain Node
// module. Same arrangement as the other tools/ci modules: the workflow runs it with `node` alone.
export const CI_NAME: string;
export const CI_PATH: string;
export const TARGET_JOB: string;
export const MAX_RETRIES: number;
export const NOT_ACQUIRED: RegExp;
export const SUPERSEDED_NOTE: RegExp;
export const PUSH_BRANCH: string;
export const BACKOFF_MS: readonly number[];
export const REQUIRED_JOBS: readonly string[];
export const FAILED_CONCLUSIONS: readonly string[];
export function retryableStatus(status: number): boolean;
export interface RunLite {
  id: number;
  name: string;
  path: string;
  event: string;
  head_branch: string;
  run_attempt: number;
  created_at: string;
  repository: string;
  head_repository: string;
}
export interface JobLite { id: number; name: string; conclusion: string | null; runner_id: number | null; steps: readonly unknown[] }
export interface SiblingRun { id: number; created_at: string }
export function newerRunExists(run: RunLite, siblings: readonly SiblingRun[]): boolean;
export function decide(input: { run: RunLite; jobs: readonly JobLite[]; annotations: readonly string[]; superseded: boolean }):
  | { action: 'rerun'; jobId: number; reason: string }
  | { action: 'skip'; reason: string };
