/**
 * The campaign world as data, and how far a ledger has walked it (GH-1075 A0).
 * Pure: `@lions/sim` and nothing else. Moved out of `app/src/campaign.ts`, which
 * re-exports every name here, so no caller changes.
 */
import type { LedgerData, UnlockGate } from '@lions/sim';
import { gateRequirement } from './gate';

export interface WorldTown {
  id: string;
  name: string;
  /** Position in the campaign art's viewBox space, not in tiles. */
  at: readonly [number, number];
  missions: readonly string[];
  /** Town-level gate (GH-912 G1); absent = open whenever its region is. */
  unlock?: UnlockGate;
}

export interface WorldRegion {
  id: string;
  name: string;
  faction: string;
  doctrine: string;
  blurb?: string;
  unlock?: UnlockGate;
  towns: readonly WorldTown[];
}

export interface ParsedWorld {
  id: string;
  name: string;
  /** Path under assets/, e.g. "campaign/sahar_basin.svg". */
  art: string;
  regions: readonly WorldRegion[];
  /** The story constant (spec 2026-09-10 §4.4): how many people the enemy took on the
   *  first morning. Absent means the world declares no account of the taken at all --
   *  distinct from zero, which would mean nobody was. */
  taken?: number;
  /** GH-1418: true for the desktop demo's cut of the campaign (`packages/app/src/shell/demo-cut.ts`), which is never a
   *  finished war (`campaignComplete`). Never authored in world.json; absent everywhere else. */
  cut?: true;
}

interface TownJson {
  id: string;
  name: string;
  at: number[];
  missions: string[];
  unlock?: { after_mission?: string; roe_rating_min?: number };
}

interface RegionJson {
  id: string;
  name: string;
  faction: string;
  doctrine: string;
  blurb?: string;
  unlock?: { after_mission?: string; roe_rating_min?: number };
  towns: TownJson[];
}

interface WorldJson {
  id: string;
  name: string;
  art: string;
  taken?: number;
  cut?: boolean;
  regions: RegionJson[];
}

/** Read world.json into the runtime shape, mapping the authoring spelling of `unlock`
 *  (`after_mission`, `roe_rating_min`) onto the runtime's (`afterMission`, `roeMin`) --
 *  the same mapping main.ts already does for units. */
export function parseWorld(json: unknown): ParsedWorld {
  const gateOf = (u?: { after_mission?: string; roe_rating_min?: number }): UnlockGate | undefined => {
    const g: UnlockGate = {};
    if (u?.after_mission !== undefined) g.afterMission = u.after_mission;
    if (u?.roe_rating_min !== undefined) g.roeMin = u.roe_rating_min;
    return Object.keys(g).length > 0 ? g : undefined;
  };
  const w = json as WorldJson;
  if (!w || !Array.isArray(w.regions)) throw new Error('world: expected an object with a regions array');
  const world: ParsedWorld = {
    id: w.id,
    name: w.name,
    art: w.art,
    regions: w.regions.map((r) => {
      const unlock = gateOf(r.unlock);
      const region: WorldRegion = {
        id: r.id,
        name: r.name,
        faction: r.faction,
        doctrine: r.doctrine,
        towns: r.towns.map((t) => {
          const town: WorldTown = {
            id: t.id,
            name: t.name,
            at: [t.at[0] ?? 0, t.at[1] ?? 0] as const,
            missions: [...t.missions],
          };
          const g = gateOf(t.unlock);
          if (g) town.unlock = g;
          return town;
        }),
      };
      if (r.blurb !== undefined) region.blurb = r.blurb;
      if (unlock) region.unlock = unlock;
      return region;
    }),
  };
  if (typeof w.taken === 'number') world.taken = w.taken;
  if (w.cut === true) world.cut = true;
  return world;
}

const completed = (ledger: LedgerData | undefined): ReadonlySet<string> => {
  const done = ledger?.['campaign.completed_missions'];
  return new Set(Array.isArray(done) ? done : []);
};


export function townProgress(town: WorldTown, ledger: LedgerData | undefined): { done: number; total: number } {
  const done = completed(ledger);
  return { done: town.missions.filter((m) => done.has(m)).length, total: town.missions.length };
}

/** Every mission `world.json` names, in order. */
export function worldMissionIds(world: ParsedWorld): string[] {
  return world.regions.flatMap((r) => r.towns.flatMap((t) => [...t.missions]));
}

/** The mission a town would start now: the first in authored order that is not done.
 *  Null when the town is finished, has nothing authored yet, or its own gate (G1) is
 *  closed. This is the ONE place a town gate is read: `missionOpen`, `nextMissionAfter`,
 *  `continueTarget`, `nextOperation` and both boards' walks all go through it.
 *  Moved here from `app/src/campaign.ts` with `missionOpen` (GH-1680 C2); the app re-exports it. */
export function nextMissionOf(town: WorldTown, ledger: LedgerData | undefined): string | null {
  if (gateRequirement(town.unlock, ledger) !== null) return null;
  const done = completed(ledger);
  return town.missions.find((m) => !done.has(m)) ?? null;
}

/**
 * Is this mission OPEN in the campaign this ledger describes (GH-330, guard G-A)?
 * True when it is already done, or when it is its town's next mission in a region that
 * is not locked -- exactly the missions the campaign board offers. False for a later
 * mission of the same town, for anything in a locked region, and for an id outside
 * `world.json` (the tutorial). The mission route boots any `/mission/<id>` by address,
 * so a payout cannot assume the board was the way in; `campaign-pay.ts` measures a run
 * of a mission that is not open against the LIFETIME record, never the campaign's.
 *
 * GH-1680 C2: moved here from `app/src/campaign.ts`, unchanged in behaviour, so the Worker's `mission/start` can store the
 * same `scope` the app pays by. A region is locked exactly when its gate has a binding requirement (the app's
 * `regionProgress` reads `status: 'locked'` from the same `gateRequirement`, through `gateSentence`).
 */
export function missionOpen(world: ParsedWorld, missionId: string, ledger: LedgerData | undefined): boolean {
  for (const region of world.regions) {
    const town = region.towns.find((t) => t.missions.includes(missionId));
    if (!town) continue;
    if (completed(ledger).has(missionId)) return true;
    if (gateRequirement(region.unlock, ledger) !== null) return false;
    return nextMissionOf(town, ledger) === missionId;
  }
  return false;
}
