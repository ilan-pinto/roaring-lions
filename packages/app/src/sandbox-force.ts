/**
 * The sandbox task force, as offsets from the map's own anchors.
 *
 * These four tables used to sit in `main.ts` beside `sandboxSpawns`, which
 * reads them. They moved here when mesh loading became roster-driven: the
 * loader needs to know which unit types a sandbox will place BEFORE the
 * renderer exists, and the one thing that must not happen is a second list of
 * sandbox units maintained by hand next to the first. `sandboxUnitTypes`
 * derives its answer from the same four arrays `sandboxSpawns` iterates, so a
 * unit added to the sandbox and missing from the mesh plan is not expressible
 * rather than merely tested for.
 *
 * `sandboxSpawns` itself stayed in `main.ts`: it needs `Sim`, `fx` and the
 * open-tile spiral, none of which this file should grow a dependency on.
 */
import { maxPicks, type BranchPick, type UpgradableUnit } from '@lions/data';

/** One placement: unit type id, then dx/dy from the anchor. */
export type SandboxPlacement = readonly [string, number, number];

/** Which opt-in tables are in play. One shape for both readers — the spawner
 *  and the mesh roster — so a flag added to one cannot be missed by the
 *  other: the compiler rejects the object literal instead. */
export interface SandboxExtras {
  tunnel: boolean;
  sur: boolean;
  civ: boolean;
  /** `&works` (GH-277): the engineer squad that raises the field works. */
  works: boolean;
  /** `&officers` (GH-2845, development builds): the field commanders. */
  officers?: boolean;
  /** `&layout=` (GH-1360 S4): `table` keeps the spawn tables' own offsets (no start layout); absent or `assembly` is the default. */
  layout?: 'assembly' | 'table';
}

/** The task force, as offsets from the friendly anchor. */
export const SANDBOX_KDF: readonly SandboxPlacement[] = [
  ['mbt_lavi', 0, -3],
  ['mbt_lavi', 0, 3],
  ['ifv_namer', -1, -7],
  ['ifv_namer', -1, 7],
  ['apc_eitan', -2, 0],
  ['inf_squad', 2, -5],
  ['inf_squad', 2, 0],
  ['inf_squad', 2, 5],
  ['at_team', 1, -2],
  ['mortar_team', -2, 2],
  ['jeep_shoded', 1, 3],
  ['recon_drone', 4, 0],
  // The D9 and the Apache both sit behind the line of contact, for different
  // reasons: the D9 is slow and unarmed, so sending it forward would just feed
  // it to the militia before it has done any work. The Apache is fast enough
  // to reach the front on its own, so holding it back gives the player a beat
  // to notice their most powerful asset before committing it.
  ['dozer_d9', -1, -3],
  ['heli_peten', 2, 8],
];

/** The opposition, as offsets from the hostile anchor. */
export const SANDBOX_ENEMY: readonly SandboxPlacement[] = [
  ['militia_cell', -4, -10],
  ['militia_cell', 2, -7],
  ['militia_cell', -2, 3],
  ['militia_cell', -6, 15],
  ['rpg_team', -4, 2],
  ['rpg_team', -12, -3],
  ['atgm_cell', 7, 0],
  ['technical', 11, -8],
  ['technical', 11, 10],
  ['mortar_crew', 13, 2],
  // The raider set. The sandbox is the only place these appear — no mission
  // places them yet — so this is what makes their art reachable in play at
  // all, and what the art was verified against. They sit inside the band
  // rather than beyond it: a hostile draws no sprite until a friendly unit
  // sees its tile, so anything parked past the opposition is invisible for
  // the whole opening, and scouting it with the drone does not work either
  // since the gun truck kills the drone before the fog lifts.
  ['gun_truck', 1, -5],
  ['charge_squad', 0, -2],
  ['loiter_drone', -1, 0],
  ['moto_rpg', -5, 6],
  ['paramotor', 2, 7],
];

/** The Sarim roster (`&sur`), as offsets from the hostile anchor. `atgm_cell`
 *  and `loiter_drone` are already in the base set, so only the four the
 *  sandbox could not otherwise reach are here. The Sur missions field them too
 *  (GH-2746: this comment and the option's label once said none did). */
export const SANDBOX_SUR: readonly SandboxPlacement[] = [
  ['sarim_rifles', -3, -4],
  ['sarim_rifles', -3, 4],
  ['recoilless_team', 3, -3],
  ['manpad_team', 5, 4],
  ['rocket_battery', 9, 1],
];

/**
 * The crowd (`&civ`), as offsets from the MIDPOINT of the anchor axis — the
 * only one of the three anchors that is ground the player has to cross.
 *
 * Eight, in two clusters of four, and eight is not a round number picked for
 * the look of it. `civilians` is one unit type drawing four figures, and
 * `pickMeshVariant` assigns them by `entityId % 4` over what is a contiguous
 * id block here — so eight is the smallest count that shows every figure
 * twice and cannot show one three times. Four would show each exactly once and
 * prove nothing about repeats; eleven (what `beit_sahwan_breach` fields) comes
 * out 3/3/3/2 and reads as a bug in the rotation to anyone counting.
 *
 * Two clusters rather than one line because that is how a mission authors
 * them — `civilians.groups`, each a `count` at an `at` — and because a single
 * row of eight is the one arrangement in which "all four figures, twice" is
 * hard to see at a glance.
 */
export const SANDBOX_CIV: readonly SandboxPlacement[] = [
  ['civilians', -2, -3],
  ['civilians', -1, -2],
  ['civilians', 0, -3],
  ['civilians', -1, -4],
  ['civilians', 1, 3],
  ['civilians', 2, 4],
  ['civilians', 3, 3],
  ['civilians', 2, 2],
];

/** What `&tunnel` adds to the player's side: something that can find a route,
 *  and something that can bring it down. The base force already carries a
 *  `recon_drone`, which marks tunnels — the yahalom is what makes the charge
 *  cursor reachable at all. */
export const SANDBOX_TUNNEL_KDF: readonly SandboxPlacement[] = [
  ['yahalom_squad', 3, -1],
  ['yahalom_squad', 3, 1],
];

/** What `&works` adds to the player's side: the squad whose `construct` ability raises a field
 *  work. The D9 in the base force can too, but a bulldozer is not the unit the feature is for. */
export const SANDBOX_WORKS_KDF: readonly SandboxPlacement[] = [['demo_squad', 3, 2]];

/** What `&officers` adds to the player's side. Three of the four stand in the force; Sagi comes through the sandbox's own
 *  field-works runtime (`SANDBOX_RUNTIME_OFFICER`), because the priority call is a runtime's to answer and it answers only
 *  for the officer it fielded itself. */
export const SANDBOX_OFFICERS: readonly SandboxPlacement[] = [
  ['officer_infantry', 1, -4],
  ['officer_armour', -2, -2],
  ['officer_engineer', 2, 3],
];
export const SANDBOX_RUNTIME_OFFICER = 'officer_fires';

/**
 * Every unit type a sandbox will place, for the same flags `sandboxSpawns`
 * gets. The mesh loader's roster for `?sandbox=<map>`, and the reason these
 * tables live in their own module: it reads the arrays that place the units
 * rather than a copy of what they contain.
 */
export function sandboxUnitTypes(extras: SandboxExtras): Set<string> {
  const out = new Set<string>();
  for (const [id] of SANDBOX_KDF) out.add(id);
  for (const [id] of SANDBOX_ENEMY) out.add(id);
  if (extras.tunnel) for (const [id] of SANDBOX_TUNNEL_KDF) out.add(id);
  if (extras.sur) for (const [id] of SANDBOX_SUR) out.add(id);
  if (extras.works) for (const [id] of SANDBOX_WORKS_KDF) out.add(id);
  if (extras.civ) for (const [id] of SANDBOX_CIV) out.add(id);
  if (extras.officers === true) {
    for (const [id] of SANDBOX_OFFICERS) out.add(id);
    if (extras.works) out.add(SANDBOX_RUNTIME_OFFICER);
  }
  return out;
}

/** `&kit` (sandbox only, WP-S3g plan 2b): a fixed kit level per type the
 *  sandbox force fields, so one selection shows all three levels on the unit
 *  icons at once. `&kit` never reaches a mission. Since 18 Nov 2026 a KDF Free
 *  play has the field-works dock (`freePlayDefaults`), so its unit tiles read
 *  these levels too, through the same `kitLevelOf` the chips do. */
export const SANDBOX_KIT_LEVELS: Readonly<Record<string, 1 | 2 | 3>> = {
  inf_squad: 1,
  apc_eitan: 1,
  jeep_shoded: 1,
  at_team: 2,
  ifv_namer: 2,
  recon_drone: 2,
  heli_peten: 2,
  mortar_team: 3,
  mbt_lavi: 3,
  dozer_d9: 3,
};

/** Every track of a laddered type at its level, clamped to the track's length.
 *  Uniform tiers read back as exactly that level for three-tier tracks, which
 *  every shipped KDF track is -- `sandbox-force.test.ts` holds it to that. */
export function sandboxKitTiers(roster: readonly UpgradableUnit[]): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const u of roster) {
    if (!Object.prototype.hasOwnProperty.call(SANDBOX_KIT_LEVELS, u.id)) continue;
    const level = SANDBOX_KIT_LEVELS[u.id];
    const tiers: Record<string, number> = {};
    for (const [name, track] of Object.entries(u.upgrades ?? {})) tiers[name] = Math.min(level, track.tiers.length);
    out[u.id] = tiers;
  }
  return out;
}

/** GH-1384: `&kit`'s picks -- branch 1 for every branched track the ladder puts at its branched
 *  tier (today `mbt_lavi`, `mortar_team` and `dozer_d9`, at level 3), so `&kit` stays one
 *  reproducible picture. Both branches draw today's tier-3 parts (the lead, Q6). */
export function sandboxKitPicks(roster: readonly UpgradableUnit[]): Record<string, Record<string, BranchPick>> {
  const tiers = sandboxKitTiers(roster);
  const out: Record<string, Record<string, BranchPick>> = {};
  for (const u of roster) {
    const owned = tiers[u.id];
    if (owned === undefined) continue;
    const row: Record<string, BranchPick> = {};
    for (const [track, pick] of Object.entries(maxPicks(u, 1))) {
      if ((owned[track] ?? 0) >= (u.upgrades?.[track]?.tiers.length ?? Infinity)) row[track] = pick;
    }
    if (Object.keys(row).length > 0) out[u.id] = row;
  }
  return out;
}

/** The picks a battlefield boots with, beside `bootTiers` and swapped by the same rule. */
export function bootPicks(
  account: Readonly<Record<string, Readonly<Record<string, BranchPick>>>>,
  boot: { readonly mission: boolean; readonly kitFlag: boolean },
  roster: readonly UpgradableUnit[]
): Readonly<Record<string, Readonly<Record<string, BranchPick>>>> {
  return !boot.mission && boot.kitFlag ? sandboxKitPicks(roster) : account;
}

/** The tiers a battlefield boots with -- handed to the ONE `upgradePrepass`
 *  call, so the sim, the HUD card and the unit icons always read the same object.
 *  The account's, except a sandbox under `&kit`, which REPLACES it with the
 *  ladder (the gate boots a fresh account anyway, and a mixed state would be a
 *  picture nobody can reproduce). A mission never takes the ladder: a dev flag
 *  must not change how a real mission plays. */
export function bootTiers(
  account: Readonly<Record<string, Readonly<Record<string, number>>>>,
  boot: { readonly mission: boolean; readonly kitFlag: boolean },
  roster: readonly UpgradableUnit[]
): Readonly<Record<string, Readonly<Record<string, number>>>> {
  return !boot.mission && boot.kitFlag ? sandboxKitTiers(roster) : account;
}
