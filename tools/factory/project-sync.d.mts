// Type declaration for project-sync.mjs, so tools/src/factory/project-sync.test.ts (strict TypeScript) can import the plain
// Node module. Same arrangement as labels.d.mts: the workflow runs it with `node` alone.
export const CONFIG_PATH: URL;
export interface Rule { status: string; closed?: boolean; labels?: readonly string[] }
export interface ProjectConfig { owner: string; number: number; repo: string; field: string; rules: readonly Rule[] }
export function configProblems(cfg: unknown): string[];
export function statusFor(item: { state: string; labels: readonly string[] }, rules: readonly Rule[]): string | null;
export interface BoardItem { itemId: string; repo: string; number: number; state: string; labels: readonly string[]; status: string | null }
export interface SyncPlan {
  set: { itemId: string; number: number; from: string | null; to: string; optionId: string }[];
  unchanged: number;
  missing: string[];
}
export function planSync(items: readonly BoardItem[], options: readonly { id: string; name: string }[], cfg: { repo: string; rules: readonly Rule[] }): SyncPlan;
