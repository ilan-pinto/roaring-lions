// Type declaration for validate_cosmetics.mjs, so tools/src/validate_cosmetics.test.ts (a TypeScript file under the strict tsconfig) can
// import the plain-node rules without an implicit-any error. Same arrangement as validate_formations.d.mts.
export function parseLock(text: string): { ids: string[]; failures: string[] };
export function cosmeticFailures(input: {
  cosmetics: readonly { file: string; doc: unknown }[];
  shelf: { file: string; doc: unknown } | null;
  lock: string | null;
  en: Readonly<Record<string, string>>;
}): string[];
