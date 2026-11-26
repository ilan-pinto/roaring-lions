// Type declaration for train.mjs, so tools/src/factory/train.test.ts (strict TypeScript) can import the plain Node module.
export interface TrainPr { number: number; title: string; baseRef: string; headRef: string; labels: readonly string[]; draft: boolean; state: string }
export interface TrainStep { merge: number; into: string }
export interface TrainPlan { ok: boolean; reasons: string[]; order: number[]; steps: TrainStep[]; landing: number | null }
export const DEV_BRANCH: string;
export const MAX_TRAIN: number;
export const EXCLUDING_LABELS: readonly string[];
export const EXCLUDING_TITLE: RegExp;
export const ON_TRAIN_LABEL: string;
export function planTrain(name: string, prs: readonly TrainPr[], opts?: { protectedBranches?: readonly string[] }): TrainPlan;
export function assertInStack(step: TrainStep, extraProtected?: readonly string[]): void;
export function describePlan(name: string, plan: TrainPlan): string;
export const PROTECTED_BRANCHES: readonly string[];
export function guardListOf(repoInfo: { default_branch?: unknown } | null | undefined): string[];
