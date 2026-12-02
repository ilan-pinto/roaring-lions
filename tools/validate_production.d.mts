/** F4 (GH-183) Task 7: `structures[].side` and `enemy.production`, cross-checked against map, catalogue and unit files. */
export const MAX_PRODUCTION_LINES: number;
/** GH-1387 S3: the missions the lead's ruling of 2 Dec 2026 lifts D7 for (a side-1 camp that buys). */
export const ENEMY_CAMP_MISSIONS: ReadonlySet<string>;
export function productionFailures(
  mission: unknown,
  map: unknown,
  catalogue: unknown,
  enemyUnits: ReadonlyMap<string, unknown>,
  file: string,
): string[];
/** The five per-rule checks without the D7 refusal of `enemy.production` off the S3 allow-list. */
export function productionRuleFailures(
  mission: unknown,
  map: unknown,
  catalogue: unknown,
  enemyUnits: ReadonlyMap<string, unknown>,
  file: string,
): string[];
