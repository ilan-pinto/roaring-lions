// Types for badge_shapes.mjs, so tools/src/badges/badges.test.ts (strict TypeScript) can import the plain-Node check.
export function ringsOf(svg: string): [number, number][][];
export function isStar(ring: readonly (readonly [number, number])[]): boolean;
export function isChevronBand(ring: readonly (readonly [number, number])[]): boolean;
export function looksEarned(svg: string): string[];
