// Type declaration for ui-shots-index.mjs, so tools/src/ci/ui-shots-index.test.ts (strict TypeScript) can import the plain Node module.
// Same arrangement as promotion-pr.d.mts: the module has no build step, a workflow step runs it with `node` alone.
export interface Shot { locale: string; res: string; state: string; rel: string }
export const DEFAULT_THUMB_WIDTH: number;
export const EN: string;
export function collectShots(dir: string): Shot[];
export function thumbnail(buf: Buffer, width?: number): Buffer;
export function esc(s: string): string;
export function summaryMarkdown(shots: readonly Shot[]): string;
export function renderIndex(shots: readonly Shot[], thumbOf: (s: Shot) => string | null): string;
export function buildIndex(dir: string, out: string, width?: number): Shot[];
/** GH-2684: `tools/ci/ui-shot-screens.json`'s shape, as far as the count reads it. */
export interface ScreenList { resolution: string; screens: Readonly<Record<string, readonly string[]>> }
export interface ScreenRow { screen: string; found: number; want: number; missing: string[] }
export interface ScreenCoverage { resolution: string; rows: ScreenRow[]; unlisted: string[] }
export function screenCoverage(shots: readonly Shot[], list: ScreenList): ScreenCoverage;
export function coverageMarkdown(cov: ScreenCoverage): string;
