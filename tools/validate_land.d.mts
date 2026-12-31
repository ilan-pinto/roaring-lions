// Type declaration for validate_land.mjs, so tools/src/land_block.test.ts (TypeScript, strict) can import the plain-JS
// gate module. The gate itself stays plain Node with no build step.
export const LAND_GROUND_BY_THEME: Record<string, string>;
export const LAND_THEMES: string[];
export function landFailures(m: object, label: string): string[];
