// Type declaration for pace.mjs, so tools/src/factory/pace.test.ts (strict TypeScript) can import the plain Node module.
export type PaceDecision = 'ok' | 'no-new-opus' | 'stop-all';
export interface PaceInput { usedPct: number; nowMs: number; resetMs: number; opusAheadLimit?: number; hardStopPct?: number }
export const WEEK_MS: number;
export function nextResetMs(nowMs: number): number;
export function paceDecision(input: PaceInput): { decision: PaceDecision; builders: number };
export const BUILDER_CAP: number;
export const AHEAD_CAP: number;
