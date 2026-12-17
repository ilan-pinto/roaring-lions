// Type declaration for dev-status.mjs, so tools/src/factory/dev-status.test.ts (strict TypeScript) can import the plain
// Node module. Same arrangement as promote-status.d.mts: the workflow runs the module with `node` alone.
import type { IssueNow } from './promote-status.mjs';
export interface DevFlipPlan {
  flip: { issue: number; addInDev: boolean; removeWork: string[] }[];
  skipped: { issue: number; why: string }[];
}
export function planDevFlip(pr: { number: number; body?: string | null }, issues: ReadonlyMap<number, IssueNow>): DevFlipPlan;
