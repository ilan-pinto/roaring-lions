import { units } from '@lions/data';

/** One unit of the shipped roster, as the versus room registers it. */
export type VersusRosterUnit = (typeof units)[keyof typeof units];

/**
 * Shipped unit ids a versus room does NOT register.
 *
 * `heli_yanshuf` (GH-698): registering an AIR CARRIER type in a `Sim` turns on
 * the air block's hash fold (`airLive`), which moves every versus/net hash pin
 * even though no versus side can field the unit. The Yanshuf is off the versus
 * menu (`data/doctrines/*.json`) until the air-assault probe gives it a bar
 * (spec Q9). Deleting the id here registers it again and moves the versus pins,
 * in that same commit -- which is the right time for them to move.
 *
 * Wounds are ON in versus (the lead, 23 Oct 2026, after the versus-wounds probe):
 * every infantry type a room registers keeps `hull.wounds` and `hull.figures`, and
 * `wounded_kdf` / `wounded_sarim` are registered, so a man who falls wounded goes
 * down instead of dying. Both wounded types take population 0 (`cost.population`),
 * so a side's own wounded never block its builds.
 *
 * Rescue is ON for the Nemala medic team only (the lead, 3 Nov 2026): `inf_medic_squad` is on the KDF camp menu
 * (`data/doctrines/kdf.json`) and a room registers it. It was opened on 30 Oct and held out again the same day
 * (PR 907: the probe's buy rule never bought one, and the one reading that did left 60/40 on Tel Marum
 * Sarim friendly, with no rescue completing); GH-707's follow-up gave the probe a buy that happens and a
 * rescue that completes, and re-gated it (production-numbers.md section 6). `veh_ambulance` and
 * `air_medevac_heli` (GH-709) stay held: on no doctrine menu, `can_carry` turns the sim's wound hash fold
 * on, and the medevac is an AIR carrier, which turns the air fold on besides.
 *
 * `mbt_lavi_camo` and `spg_long_range` (GH-709 Phase 2), and `spg_cluster` (Phase 7):
 * credit-only store units, on no
 * doctrine menu. Registering a type a versus side can never field would move the
 * roster-count and hash pins for nothing, so they are held the same way until a versus
 * design gives a special unit a seat. `ugv_recon_dog` (Phase 8) joins them for the same
 * reason. So does `at_nlos_team` (Phase 7), and `demo_tzav` (GH-274, bought-only).
 *
 * GH-1102 offered those Store specials in a brigade room; GH-2045 removed that room, so a room registers exactly this roster
 * and no seat brings a special. GH-2362 (the lead's ruling of 15 Dec 2026, option B) is the one exception, and it is not a room:
 * in an OFFLINE skirmish against the computer the human KDF seat's owned Store specials are appended after this roster and join
 * that seat's camp menu (`offline-specials.ts`, `buildMatchWorld`). A held one registered there may turn a hash fold on (`airLive`
 * for the medevac, the wound fold for a `can_carry` type); the offline world is self-consistent, and no room ever registers one.
 *
 * `drone_swarm` (E6, GH-274 chunk A1): a Sarim campaign enemy (E6 Q10) that no doctrine menu
 * builds and no seat fields, and one entity standing for twelve drones, which a lockstep
 * versus world has no rule for yet. Held the same way until a versus design gives it a seat;
 * `drone_swarm` is registered last in `units`, so no earlier type index moves either.
 *
 * `aa_remetz` (E6, GH-274 chunk A2): the KDF laser carrier. Its beam has no versus rule yet (the lockstep world does
 * not step `directed_energy`), and it exists to answer the swarm, which is itself held; both stay held until a
 * versus design gives them seats. It follows `drone_swarm` in `units`, so no earlier type index moves.
 */
export const VERSUS_HELD_UNITS: ReadonlySet<string> = new Set([
  'at_nlos_team',
  'demo_tzav',
  'heli_yanshuf',
  'veh_ambulance',
  'air_medevac_heli',
  'mbt_lavi_camo',
  'spg_cluster',
  'spg_long_range',
  'ugv_recon_dog',
  'drone_swarm',
  'aa_remetz',
]);

/**
 * The unit types a versus room registers, in roster order: the shipped
 * `units` minus `VERSUS_HELD_UNITS`. The ONE list every versus/net world walks
 * (`buildMatchWorld`, the net test world, the versus probe), so
 * the type-index layout cannot differ between them. Each type is the shipped
 * one, wounds included (see `VERSUS_HELD_UNITS`), except where a job closed in
 * versus is stripped: `withoutTend` (GH-1946), `withoutRepair` (GH-10 S3, which
 * today copies `demo_squad` and `dozer_d9` without their `repair` block) and
 * `withoutMissileStock` (GH-3283), unless the room's config opens it: `missileStock`
 * is `missileStockRoom(config)`, false for every room there is.
 */
export function versusRoster(missileStock = false): readonly VersusRosterUnit[] {
  const roster = (Object.values(units) as VersusRosterUnit[]).filter((u) => !VERSUS_HELD_UNITS.has(u.id)).map(withoutTend).map(withoutRepair);
  return missileStock ? roster : roster.map(withoutMissileStock);
}

/**
 * GH-1946 (the medic heal design, D11): the medic's TEND job is CLOSED in every versus room until the 54-cell fairness read, so a room registers
 * the medic without `rescue.tend_radius_tiles` (`validateCommand` refuses the `tend` order there too). A unit with no such field is returned
 * ITSELF, by reference, so every room before the switch-on is byte-identical. The open set is data (this function), not a map id.
 */
export function withoutTend(u: VersusRosterUnit): VersusRosterUnit {
  const r = (u as { rescue?: { tend_radius_tiles?: number } }).rescue;
  if (r === undefined || r.tend_radius_tiles === undefined) return u;
  const rest: Record<string, number> = { ...r } as Record<string, number>;
  delete rest.tend_radius_tiles;
  return { ...u, rescue: rest } as VersusRosterUnit;
}

/**
 * GH-10 S3 (the repair design, D9): the ORDERED repair is CLOSED in every versus room until a versus probe, by the GH-1946 precedent,
 * so a room registers the engineer and the D9 without their `repair` block (`validateCommand` refuses the `repair` order there too).
 * Only the block goes: the `repair` ABILITY stays, and with it the passive field-fix assist the room has always had. A unit with no
 * block is returned ITSELF, by reference, so every room before the change is byte-identical. The open set is data, not a map id.
 */
export function withoutRepair(u: VersusRosterUnit): VersusRosterUnit {
  if ((u as { repair?: unknown }).repair === undefined) return u;
  const rest: Record<string, unknown> = { ...u };
  delete rest.repair;
  return rest as VersusRosterUnit;
}

/**
 * GH-3283 (the missile resupply design, section 6): missiles stay WITHOUT LIMIT in every room until a fairness read, so a room registers a missile
 * team without its stock (`magazine`, `hold_last`) and a carrier without its supply (`withoutSupply`). A unit with neither is returned ITSELF, by
 * reference, so every room before the switch-on is byte-identical. A unit with a `sortie` block keeps its stores: an aircraft rearms them at its
 * base, by a rule of its own, and is no missile team.
 */
export function withoutMissileStock(u: VersusRosterUnit): VersusRosterUnit {
  const plain = withoutSupply(u);
  const { sortie, weapons } = plain as { sortie?: unknown; weapons?: readonly { magazine?: number; hold_last?: number }[] };
  if (sortie !== undefined || weapons === undefined || !weapons.some((w) => w.magazine !== undefined)) return plain;
  const dry = weapons.map((w) => {
    const rest = { ...w };
    delete rest.magazine;
    delete rest.hold_last;
    return rest;
  });
  return { ...plain, weapons: dry } as unknown as VersusRosterUnit;
}

/** The fields of an area effect that say where it reaches. One that has nothing else left does nothing, and would still draw its ring. */
const EFFECT_REACH: ReadonlySet<string> = new Set(['radius', 'affects', 'stationary']);

/** GH-3283: a unit or structure type without the supply it hands out (`restock_s`). An effect that did only that goes whole, and the `aura` with
 *  its last part; one that also heals, repairs or steadies keeps the rest. A type with no supply is returned ITSELF, by reference. */
export function withoutSupply<T extends object>(type: T): T {
  const { aura, ...rest } = type as { aura?: { area?: readonly Record<string, unknown>[] } };
  if (aura?.area === undefined || !aura.area.some((e) => e.restock_s !== undefined)) return type;
  const area = aura.area.flatMap((e) => {
    if (e.restock_s === undefined) return [e];
    const left = { ...e };
    delete left.restock_s;
    return Object.keys(left).every((k) => EFFECT_REACH.has(k)) ? [] : [left];
  });
  const kept: Record<string, unknown> = { ...aura, area };
  if (area.length === 0) delete kept.area;
  return (Object.keys(kept).length === 0 ? rest : { ...type, aura: kept }) as T;
}
