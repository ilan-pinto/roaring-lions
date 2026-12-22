// The battlefield's one read of the doctrines (GH-1383 slice 2; design
// docs/superpowers/specs/2026-11-17-doctrines-design.md §2.3-2.4, T1, T2, T7), beside `upgrade-prepass.ts`.
//
// A doctrine is `data/doctrines/<faction>.json` (the base: menu, purse, cap) with, optionally, one of its picks
// (`data/doctrines/picks/<id>.json`: a closed list of four ops) applied by `@lions/data`'s pure `resolveDoctrine`.
// Before this file six places read `doctrines[faction]` for themselves: the economy runtime, the dock, the outcome rule,
// the computer's view, and two tools. A pick in a room would have had to reach all six by hand, and one that missed would
// have shown a menu, a price or a cap the runtime was not running. They now read `MatchWorld.doctrineBySide`, which is
// built HERE, once, per side; `tools/src/doctrine_one_reader.test.ts` (T7) refuses a seventh.
//
// The ORDER a unit is built in is doctrine first, kit second:
//   fielded(u) = applyUpgrades(applyDoctrine(u, doctrine of the side that fields u), tiers[side][u.id])
// so a tier's cumulative delta is over the doctrine's unit. In v1 the two touch disjoint fields (a doctrine's
// `cost.logistics` against UPGRADE_PATHS) and commute exactly. `doctrinePrepass` is the first half; `upgradePrepass` is
// handed what it returns.
//
// The sim never learns a doctrine exists (T1): it is handed unit JSON whose `cost.logistics` differs, and a runtime whose
// catalogue, menu and cap differ. Nothing in `sim.hash()` reads `cost.logistics`, so a doctrine moves no byte of a world
// until a unit is bought. A unit no op names is returned by REFERENCE, and `pick === null` hands back the base's own
// arrays, so a room with no pick is byte-identical to a room built before this file existed (T2).
//
// Reachable only through a config that carries `SeatConfig.doctrine` (GH-3050, slice 3), which `validateConfig` refuses while
// `DOCTRINES_OPEN` is false: `picksOfConfig` is the one reader, and no config today gives it a pick, so `buildMatchWorld` passes
// `NO_PICKS`. The `picks` argument is still the seam the tests use.
import type { MatchConfig } from '@lions/net';
import { applyDoctrine, doctrinePicks, doctrines, resolveDoctrine, type DoctrinableUnit, type DoctrineFaction, type ResolvedDoctrine } from '@lions/data';

/** The two seats' picks, by SIDE (never by seat index): a pick id, or null for the base, unpicked. */
export type DoctrinePicks = readonly [string | null, string | null];

/** No pick on either side: every room there has ever been. */
export const NO_PICKS: DoctrinePicks = Object.freeze([null, null] as const);

/** What a room's two sides field, with their units priced. */
export interface DoctrinePrepass<T> {
  /** Each SIDE's resolved doctrine: the one source of its menu, cap, purse and prices. */
  readonly doctrineBySide: readonly [ResolvedDoctrine, ResolvedDoctrine];
  /** The roster as each SIDE fields it: `applyDoctrine` over every unit with that side's doctrine. The units a
   *  side does not field (the other faction's) come back by reference. This is the runtime's catalogue (`versusUnitInfo`). */
  readonly catalogueBySide: readonly [readonly T[], readonly T[]];
  /** The roster the sim registers (before the kit): every unit through the doctrine of the side that fields it. A
   *  unit is on at most one side's menu, so the two passes never meet on a unit. The roster ITSELF when there is no pick. */
  readonly registered: readonly T[];
}

/** The two seats' picks of a match config, by SIDE (a seat's `side`, never its index): no seat with a pick is `NO_PICKS` itself, by
 *  reference. GH-3050: the config's `doctrine` is the only place a pick reaches a world from; `validateConfig` has already judged
 *  it (an economy room, the seat's own faction, the gate open), and `resolvedDoctrineOf` throws on one it did not. */
export function picksOfConfig(config: Pick<MatchConfig, 'seats'>): DoctrinePicks {
  const picks: [string | null, string | null] = [null, null];
  let any = false;
  for (const seat of config.seats) {
    if (seat.doctrine === undefined) continue;
    picks[seat.side] = seat.doctrine;
    any = true;
  }
  return any ? picks : NO_PICKS;
}

/** One side's doctrine: the faction's base, with `pick` applied. Throws on an id this build does not ship, and on a
 *  pick of the other faction (`resolveDoctrine`'s own refusal). `Object.hasOwn`, so `__proto__` is no pick. */
export function resolvedDoctrineOf(faction: DoctrineFaction, pick: string | null): ResolvedDoctrine {
  if (pick === null) return resolveDoctrine(doctrines[faction], null);
  if (!Object.hasOwn(doctrinePicks, pick)) throw new Error(`doctrine pick "${pick}" is not shipped`);
  return resolveDoctrine(doctrines[faction], doctrinePicks[pick]);
}

/** The logistics `resolved` charges for unit `id`: its `set_price`, else `base` (the unit's own JSON). */
export function priceUnder(resolved: ResolvedDoctrine, id: string, base: number): number {
  return Object.hasOwn(resolved.prices, id) ? resolved.prices[id] : base;
}

/**
 * Resolve both sides' doctrines and price the roster by them. `factions` is by SIDE (`factionsBySide`). Throws if the
 * two resolved menus share a unit (a price could then be applied by the wrong side).
 */
export function doctrinePrepass<T extends DoctrinableUnit>(
  roster: readonly T[],
  factions: readonly [DoctrineFaction, DoctrineFaction],
  picks: DoctrinePicks = NO_PICKS
): DoctrinePrepass<T> {
  const doctrineBySide = [resolvedDoctrineOf(factions[0], picks[0]), resolvedDoctrineOf(factions[1], picks[1])] as const;
  if (picks[0] === null && picks[1] === null) return { doctrineBySide, catalogueBySide: [roster, roster], registered: roster };
  for (const id of doctrineBySide[0].menu) {
    if (doctrineBySide[1].menu.includes(id)) throw new Error(`doctrine menus overlap on "${id}": a price could not be told to a side`);
  }
  const catalogueBySide = [roster.map((u) => applyDoctrine(u, doctrineBySide[0])), roster.map((u) => applyDoctrine(u, doctrineBySide[1]))] as const;
  const registered = roster.map((u) => applyDoctrine(applyDoctrine(u, doctrineBySide[0]), doctrineBySide[1]));
  return { doctrineBySide, catalogueBySide, registered };
}
