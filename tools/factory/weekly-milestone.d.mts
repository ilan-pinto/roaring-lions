// Type declaration for weekly-milestone.mjs, so tools/src/factory/weekly-milestone.test.ts (strict TypeScript) can import
// the plain Node module. Same arrangement as promote-status.d.mts: the workflow runs the module with `node` alone.
export const TIME_ZONE: string;
export const WEEK_PREFIX: string;
export const WEEK_RE: RegExp;
export const IN_DEV: string;
export const ACTIVE: readonly string[];
export interface Week { title: string; start: string; end: string }
export function weekOf(now: number): Week;
export interface WeekPlan {
  current: Week;
  create: boolean;
  reopen: number | null;
  assign: { issue: number; from: string | null; why: string }[];
  close: { number: number; title: string }[];
}
export function planWeek(input: {
  now: number;
  milestones: readonly { number: number; title: string; state: string }[];
  issues: readonly { number: number; labels: string[]; milestone: string | null; isPr?: boolean }[];
}): WeekPlan;
export const WEEK_START_HOUR: number;
