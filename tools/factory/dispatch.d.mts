// Type declaration for dispatch.mjs.
export interface DispatchSlice { number: number; title: string; lane: string; risk: string; agent: string; reviewer: string | null; locks?: string[] }
export interface DispatchInput {
  queue: { byLane: Record<string, DispatchSlice[]> };
  building: readonly { number: number; locks?: string[]; labels?: string[] }[];
  cap: number;
  switchOn?: boolean;
  decision: 'ok' | 'no-new-opus' | 'stop-all';
}
export interface DispatchPlan {
  mode: 'off' | 'plan-only';
  start: { number: number; lane: string; agent: string; reviewer: string | null; branch: string; locks: string[] }[];
  held: { number: number; reason: string }[];
}
export function branchOf(number: number, title: string): string;
export function planDispatch(input: DispatchInput, opts?: { mac?: boolean }): DispatchPlan;
export const OPUS_RISKS: readonly string[];
export const PACE_DECISIONS: readonly string[];
