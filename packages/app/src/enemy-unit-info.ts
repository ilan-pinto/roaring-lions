/**
 * GH-1387 S3 (purse-binding design, section 7, item 2; R-F4-5): side 1's answer to `MissionContext.unitInfo` in a
 * campaign mission whose Sarim keep a camp that buys (`enemy.production`, allowed only on the missions in
 * `ENEMY_CAMP_MISSIONS`, tools/validate_production.mjs).
 *
 * A unit of the mission's own enemy faction, at its JSON cost, with no gate (the enemy has no campaign, no stars and
 * no ROE). Anything else is `null`, so side 1 can never buy a KDF unit, a civilian, or another enemy faction's unit.
 * The app (`main.ts`) and the playtest harness (`tools/src/backtest/playtest-run.ts`) both call this: one answer, so
 * the two cannot drift. A mission with no `enemy.production` never asks it.
 */
export interface EnemyUnitJson {
  readonly faction: string;
  readonly role?: string;
  readonly cost: { readonly logistics: number; readonly intel?: number; readonly build_time_s?: number; readonly population?: number };
}

export interface EnemyUnitInfo {
  logistics: number;
  intel?: number;
  buildTimeS: number;
  population: number;
  role?: string;
}

export function enemyUnitInfo(u: EnemyUnitJson | undefined, enemyFaction: string | undefined): EnemyUnitInfo | null {
  if (u === undefined || enemyFaction === undefined || u.faction !== enemyFaction || u.faction === 'kdf') return null;
  return {
    logistics: u.cost.logistics,
    // carried so `buildEnemyMenu` can refuse an intel price (side 1 has no intel purse) rather than charge it silently
    ...(u.cost.intel === undefined ? {} : { intel: u.cost.intel }),
    buildTimeS: u.cost.build_time_s ?? 20,
    population: u.cost.population ?? 1,
    ...(u.role === undefined ? {} : { role: u.role }),
  };
}
