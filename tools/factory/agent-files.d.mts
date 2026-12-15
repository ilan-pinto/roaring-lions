// Type declaration for agent-files.mjs, so tools/src/factory/agent-files.test.ts (strict TypeScript) can import the
// plain Node module. Same arrangement as tools/ci/promotion-pr.d.mts.
export const MODELS: readonly string[];
export function problemsOfAgent(
  fileName: string,
  text: string,
  ctx: { scripts: ReadonlySet<string>; pathExists: (p: string) => boolean; skills: ReadonlySet<string> },
): string[];
