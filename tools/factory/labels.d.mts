// Type declaration for labels.mjs, so tools/src/factory/labels.test.ts (strict TypeScript) can import the plain Node
// module without an implicit-any error. Same arrangement as tools/ci/promotion-pr.d.mts: the module has no build step,
// so the workflow runs it with `node` alone, and this file exists only for the test.
export interface Label { name: string; color: string; description: string }
export interface ExistingLabel { name: string; color: string; description?: string | null }
export interface LabelPlan { create: Label[]; update: (Label & { from: string })[] }
export const LABELS_PATH: URL;
export const FACTORY_STATES: readonly string[];
export const STATUS_LABELS: readonly string[];
export const RISK_CLASSES: readonly string[];
export function problemsOf(doc: unknown): string[];
export function planLabelSync(existing: readonly ExistingLabel[], wanted: readonly Label[]): LabelPlan;
