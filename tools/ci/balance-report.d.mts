// Type declaration for balance-report.mjs, so tools/src/ci/balance-report.test.ts (strict TypeScript) can import the plain Node
// module. Same arrangement as the other tools/ci modules: the workflows run it with `node` alone.
export const MARKER: string;
export const BOT_LOGIN: string;
export const ARTIFACT: string;
export const REPORT_FILE: string;
export const REPORT_VERSION: number;
export const COMMANDS: readonly { label: string; kind: 'backtest' | 'curve'; argv: readonly string[] }[];
export const OUTPUT_CAP: number;
export const TOP_DEVIATIONS: number;
export const BODY_CAP: number;
export const REPORT_MAX_BYTES: number;
export const TOLERANCE: number;
export interface Run { exit: number | null; output: string }
export interface Report { version: number; pr: number; head_sha: string; runs: readonly Run[] }
export function fenceSafe(text: string, cap?: number): string;
export function cellSafe(text: string, cap?: number): string;
export function parseBacktest(text: string): { label: string; rows: { pass: boolean; name: string; measured: string; target: string }[] }[];
export function parseCurve(text: string): {
  rows: { unit: string; power: number; cost: number; expected: number; dev: number }[];
  verdict: 'off the curve' | 'within tolerance' | 'refused' | 'no verdict printed';
};
export function reportProblem(report: unknown): string | null;
export function postRefusal(report: unknown, runSha: string, livePrHeadSha: string | null | undefined): string | null;
export function renderComment(report: Report, opts?: { runUrl?: string; cap?: number }): string;
export function capBody(body: string, cap?: number): string;
export function readReport(dir: string, fs?: { statSync(path: string): { size: number }; readFileSync(path: string, encoding: 'utf8'): string }): unknown;
export interface CommentApi {
  list(page: number): Promise<readonly { id: number; body?: string; user?: { login?: string } | null }[]>;
  create(body: string): Promise<{ id: number } | null>;
  update(id: number, body: string): Promise<unknown>;
}
export function upsertComment(api: CommentApi, body: string): Promise<{ action: 'created' | 'updated'; id: number | null }>;
