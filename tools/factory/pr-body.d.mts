// Type declaration for pr-body.mjs, so tools/src/factory/pr-body.test.ts (strict TypeScript) can import the plain Node
// module. Same arrangement as promote-status.d.mts: the workflow runs the module with `node` alone.
export function plainBody(body: string | null | undefined): string;
export const CLOSES_NONE: RegExp;
export function closingProblem(body: string | null | undefined): string | null;
export function skillsSection(body: string | null | undefined): string | null;
export function skillsProblem(body: string | null | undefined, advised: readonly string[]): string | null;
