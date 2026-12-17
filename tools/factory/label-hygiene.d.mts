// Type declaration for label-hygiene.mjs, so tools/src/factory/label-hygiene.test.ts (strict TypeScript) can import the
// plain Node module. Same arrangement as promote-status.d.mts: the workflow runs the module with `node` alone.
export function hygieneOf(issue: { state: string; labels: readonly string[] }): string[];
export const SWEEP_QUERIES: readonly { state: 'open' | 'closed'; label: string }[];
export function planSweep(issues: readonly { number: number; state: string; labels: readonly string[]; isPr?: boolean }[]): { issue: number; remove: string[] }[];
