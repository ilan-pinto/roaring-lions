import type { Faction, MatchConfig, SpawnEnd } from '@lions/net';
import type { Sim } from '@lions/sim';
import { SANDBOX_KDF, type SandboxPlacement } from '../sandbox-force';
import type { SandboxAnchors } from '../sandbox-anchors';
import { VERSUS_SEATS } from './versus-seats';
import { hostileFacing } from '../sandbox-facing';
import { placeOnOpen } from '../sandbox-place';
import { frontOf, layOutForce } from '../start-force-layout';

export interface VersusForce {
  bySide: [number[], number[]];
}

/** What a versus side fields beyond the sandbox force: a second Spike team.
 *  The single-player sandbox (`SANDBOX_KDF`) has one `at_team` against a Sarim
 *  force that is mostly infantry, and the golden gate's quiet, vehicle and kitted
 *  scenarios photograph it -- it must not move. A mirror match is different: the
 *  only armour on the map is the other seat's two Lavis, and four units per side
 *  could hurt one (two Lavis, one Spike team, one Peten), so a battle was decided
 *  by whichever Lavi pair won the tank duel. It sits at the mirror of the first
 *  `at_team` across the formation's axis (`1, -2` -> `1, 2`), a free tile beside
 *  the jeep, and is APPENDED so every earlier placement keeps its index. */
export const VERSUS_EXTRA: readonly SandboxPlacement[] = [['at_team', 1, 2]];

/** The force each versus seat fields: the sandbox force plus `VERSUS_EXTRA`. */
export const VERSUS_KDF: readonly SandboxPlacement[] = [...SANDBOX_KDF, ...VERSUS_EXTRA];

/** GH-3508: the medic team a KDF seat gets on top of `VERSUS_KDF` where its config says `medic` (an offline match against the
 *  computer; never a room). The offset reads as the table's do (dx toward the enemy, dy along the line): behind the line, the
 *  mirror of the mortar team's. It is placed once the force stands in its layout (`versusSpawns`). */
export const VERSUS_MEDIC: SandboxPlacement = ['inf_medic_squad', -2, -2];

/** The Sarim force for a quick KDF-vs-Sarim friend match (2026-10-14, the
 *  version before N3's per-seat economy): a placed force, no production,
 *  6,736 of value against the KDF force's 6,664. Sarim fights the way its
 *  doctrine says -- a wall of Kornet teams (`atgm_cell`) over a ZU-23 gun
 *  truck screen against air and infantry, two MANPADS, a Grad battery's two
 *  launchers and a rifle section on each flank.
 *
 *  Tuned on the headless versus probe (each side's whole force attack-moving
 *  on the other's centre; composition and count only, never a unit stat):
 *  an equal-value mix with infantry, RPGs, technicals and a mortar lost
 *  24 of 24 on both maps, because a Namer's 30 mm and a Lavi's gun clear
 *  anything that walks; the Kornet is the one Sarim weapon that kills armour
 *  through the Trophy. The PR carries the table. Offsets read as
 *  `VERSUS_KDF`'s do -- dx toward the enemy, dy along the line -- and side 1
 *  mirrors them the same way. */
export const VERSUS_SARIM: readonly SandboxPlacement[] = [
  ['sarim_rifles', 2, -5],
  ['sarim_rifles', 2, 5],
  ['atgm_cell', 1, -9],
  ['atgm_cell', 1, -7],
  ['atgm_cell', 1, -5],
  ['atgm_cell', 1, -4],
  ['atgm_cell', 1, -2],
  ['atgm_cell', 1, 0],
  ['atgm_cell', 1, 2],
  ['atgm_cell', 1, 4],
  ['atgm_cell', 1, 5],
  ['atgm_cell', 1, 7],
  ['atgm_cell', 1, 9],
  ['atgm_cell', 0, -7],
  ['atgm_cell', 0, 0],
  ['atgm_cell', 0, 7],
  ['gun_truck', -2, -9],
  ['manpad_team', -2, -6],
  ['gun_truck', -2, -4],
  ['manpad_team', -2, -1],
  ['gun_truck', -2, 1],
  ['gun_truck', -2, 4],
  ['gun_truck', -2, 6],
  ['gun_truck', -2, 9],
  ['rocket_battery', -4, -5],
  ['rocket_battery', -4, 5],
];

/**
 * Sarim's force on `tel_marum`, re-authored for the assembly layout (GH-1900, the exemption's follow-up; PR 1893 had to keep that map's KDF v Sarim room on the
 * table). The membership and the ORDER are `VERSUS_SARIM`'s, entity for entity, so ids, per-entity RNG streams and the mesh roster do not move; only the offsets
 * do, and they read as the generic table's do (dx toward the enemy, dy along the line).
 *
 * Why it is not the generic table: the assembly seats a group by CLASS rows (vehicles first) around the centroid of each cluster of bodies within 6 tiles of
 * one another (`startLayout`'s assemblies). The generic table is one 19-tile Kornet wall over a gun-truck screen: ONE cluster, so the assembly stood the trucks
 * in front and the Kornet teams 8 tiles behind them, a doctrine the wrong way round, and KDF won 44/4 and 4/44 at 48 seeds. Here the Kornet teams are front
 * clusters and the trucks, MANPADS and rocket batteries one compact rear cluster 8 tiles behind the front, so each class stands where its doctrine wants it.
 *
 * GH-2023 (the lead's ruling of 3 Dec on GH-1963, "ship, re-tune later"): the fourteen Kornet teams stand in TWO lines of seven (dx 3, dy -10..-4 and 4..10, the
 * lines 8 tiles apart so they stay two assemblies; GH-2678 moved the second line to dy 6..12) where GH-1900 had three clusters of 5, 4 and 5 at dx 1; the two rifle sections stay on the outer ends (dx 2,
 * dy +-12), and the rear cluster and the rocket batteries are GH-1963's, unmoved. The previous table, after GH-1963's slower tracked pivot, read KDF 67.7% on the
 * placed kdf/sarim cell over seedOf(73000..73287), outside 60/40. About 90 tables of positions (no unit tuned) were read on tuning blocks (seedOf(2000..), seedOf(3000..)
 * and seedOf(4000..), 96 to 192 games a cell): moves of the old structure (front, rear, rocket and rifle positions, a sideways shift, the trucks forward, back or on the
 * flanks) and 48 random variants of it, 96 seeds a cell, none read below 60% on its worse placed cell (the best was a rocket move at 60.4%); a four-cluster front read
 * 72-98% KDF and a single-cluster front 31-89%; the two-line structure was the first to move it. Its distance matters: the same two lines at dx 4 read KDF 33.3% on the
 * placed sarim/kdf cell and 29.2% on the economy one, at dx 2 56.3% on the worse placed cell of one block and 64.6% on another's, and with the rocket batteries at
 * dx -5 78.1% on the placed kdf/sarim cell. The table here (dx 3), read once on the held-out block seedOf(73000..73287), 288 games a cell, KDF's share of the decided
 * games: placed kdf/sarim 55.6%, placed sarim/kdf 46.2%, economy kdf/sarim 43.8%, economy sarim/kdf 47.6%; on a second fresh block, seedOf(74000..74287): 56.3%, 49.7%,
 * 46.2% and 44.8%. Every offered cell is inside 60/40 on both, so the bound is the D12 band again (`start_layout_s4.test.ts`; the held-out reads are
 * `tel_marum_heldout.test.ts`). It is still a tuned point on a sharp landscape, as `VERSUS_SEATS`' own notes say of the seats: a change to the map, to either force or to
 * the sim's movement re-opens it.
 *
 * GH-2678 (the lead's ruling of 17 Dec on PR 1915: hold, and keep the D12 band at 0.60): with `VEHICLE_TO_INFANTRY_GAP` at 2 (GH-1360 S5b) every mixed group
 * dresses one row deeper, and this table read KDF 62.5% (kdf/sarim) / 55.7% (sarim/kdf) on seedOf(0..191). The second Kornet line now stands two tiles further
 * out, dy 6..12 (the first stays at -10..-4, both at dx 3); nothing else moves. About 115 tables were read with the gap at 2 on tuning blocks seedOf(0..), (2000..),
 * (3000..) and (4000..), 192 games a cell, and 82 of them were refused for standing two bodies inside each other at tick 0 (both lines one tile further apart, the
 * best-reading family, is one of them: a foot team 0.35 tiles inside a vehicle on the sarim/kdf cell). The placed sarim/kdf cell answers only to the lines and the rear
 * cluster, in coarse steps, so this move leaves it where it was (55.7%, 64.1%, 55.7% and 51.0% over the four blocks, the previous table's own reads) and brings the
 * kdf/sarim cell back: 50.0%, 55.2%, 51.6% and 52.1%; economy 43.2% to 49.5%. Read once on a fresh block, seedOf(76000..76287), 288 games a cell: placed 50.0% /
 * 53.8%, economy 42.7% / 43.4%; and on seedOf(75000..) 53.5%, 50.7%, 49.7%, 47.6% and on GH-2023's seedOf(73000..) 53.1%, 46.2%, 43.1%, 47.2%. Every offered
 * cell is inside 60/40 on all three. It is still a tuned point on a sharp landscape: the first line moved one tile out as well reads 85.9% on sarim/kdf.
 *
 * GH-2786 (the lead's ruling of 20 Dec on PR 2756: ship the D9 rule, and re-tune this cell after it): once GH-2750 stopped anti-armour weapons down-ranking an
 * unarmed hard hull, the Kornets spent on the D9 the missiles that used to kill a Namer, and this table read KDF 63.5% / 62.5% on seedOf(0..191) and 64.1% /
 * 58.3% on seedOf(97000..97383). The cell moves only through a D9 that walks: with it never ordered, the two rules read alike (37.2% / 21.9% against 34.6% /
 * 20.3%, 384 games a cell), but far outside the band in both, so the probe's attack-move is still the contract. Seating the D9 out of the front rank does not
 * help (set three tiles back 69.3% / 52.6%, in the support row 72.9% / 49.0%): an unarmed hull never halts, and walks through the halted armour whatever its
 * slot. So the table moves instead: the first Kornet line one tile toward the enemy (dx 4), the rear cluster's trucks and MANPADS teams one tile back (dx -9;
 * the rocket batteries stay at dx -7), and the whole table one tile along the line (dy +1). The positions quoted in the GH-1900, GH-2023 and GH-2678 notes above
 * are history. Rifle and rocket moves inside their own cluster read exactly as before (the layout re-seats them); the kdf/sarim cell answers to the first line's
 * dx, the sarim/kdf cell only to the rear cluster's. 41 tables were read on the tuning blocks seedOf(0..), (2000..) and (3000..), 192 games a cell, two refused
 * for overlapping bodies. This one reads 54.2% / 50.5%, 46.9% / 51.0% and 55.2% / 43.8% there; the one table read on seedOf(97000..97383) (a block no table was
 * tuned on; the D9 diagnostics above were read there too): 53.4% / 47.4% (the S4 build gate against the pre-GH-2750 build passes both cells), and on the
 * previous held-out block seedOf(76000..76287): 50.7% / 52.8%. `tel_marum_heldout.test.ts` now judges seedOf(97000..97287), where it reads placed 52.4% / 47.2%.
 * An economy room spawns this table too (`buildMatchWorld`), so its cells move: KDF 43.0% / 40.9% on seedOf(97000..97383), 384 games a cell, against 58.6% /
 * 53.4% on the previous table under GH-2750 and 45.6% / 44.0% before GH-2750; the S4 build gate against that build passes both (p 0.45 and 0.38), but sarim/kdf
 * sits near the floor (38.0% on seedOf(97192..97383) alone). Still a sharp landscape: the first line at dx 5 reads 66.1% to 74.0%, the whole table at dy +2
 * 62.0% to 65.6%. And with the D9 never ordered this table reads 29.2% / 24.5% against the previous one's 36.5% / 21.9% (seedOf(97000..97191)): outside the band
 * on both.
 *
 * GH-3293: once foot squads keep their own circles apart (neighbours used to stand in each other and share ground), the walk in changes and this table read KDF
 * 60.07% on the placed sarim/kdf cell, over the band, on seedOf(97000..97287) and seedOf(98000..98287) alike. The second Kornet line now stands two tiles further
 * back, dx 1 (dy 7..13 as before); nothing else moves. It was chosen on the tuning blocks seedOf(0..), (2000..), (3000..) and (4000..), 768 games a cell: placed
 * 53.3% / 52.2% and economy 48.3% / 47.8%, against 54.3% / 59.9% and 49.2% / 57.3% on the table before it. Read once on two fresh blocks, 288 games a cell (kdf/sarim, sarim/kdf):
 * seedOf(99000..99287) placed 47.2% / 51.4%, economy 43.4% / 46.2%; seedOf(100000..100287) placed 58.3% / 52.8%, economy 49.7% / 47.9%. The placed kdf/sarim cell differs by
 * eleven points between the two, so read the pair and not one of them. `tel_marum_heldout.test.ts` now judges seedOf(99000..99287).
 */
export const VERSUS_SARIM_TEL_MARUM: readonly SandboxPlacement[] = [
  ['sarim_rifles', 2, -11],
  ['sarim_rifles', 2, 13],
  ['atgm_cell', 4, -9],
  ['atgm_cell', 4, -8],
  ['atgm_cell', 4, -7],
  ['atgm_cell', 4, -6],
  ['atgm_cell', 4, -5],
  ['atgm_cell', 4, -4],
  ['atgm_cell', 4, -3],
  ['atgm_cell', 1, 7],
  ['atgm_cell', 1, 8],
  ['atgm_cell', 1, 9],
  ['atgm_cell', 1, 10],
  ['atgm_cell', 1, 11],
  ['atgm_cell', 1, 12],
  ['atgm_cell', 1, 13],
  ['gun_truck', -9, -3],
  ['manpad_team', -9, -2],
  ['gun_truck', -9, -1],
  ['manpad_team', -9, 0],
  ['gun_truck', -9, 2],
  ['gun_truck', -9, 3],
  ['gun_truck', -9, 4],
  ['gun_truck', -9, 5],
  ['rocket_battery', -7, -1],
  ['rocket_battery', -7, 3],
];

/**
 * Sarim's force on `wadi_tarfan` and on `wadi_tarfan_l` (GH-2990), one unit apart from `VERSUS_SARIM` each. Once a vehicle goes round a parked vehicle, drives
 * through it if it must and does not stop inside (GH-2962, GH-2990), the KDF's armour arrives differently on these two maps and the generic table reads off
 * level in opposite directions: Sarim ahead on the small map, the KDF ahead on the large one. So the small map's Sarim fields one rocket battery fewer (the
 * table's last entry, so no other id or per-entity stream moves) and the large map's one Kornet team more (appended, for the same reason; it stands in the
 * second line, between two of its own). Neither changed an offset of the other 25 (the large map's all moved later, see GH-3293 below).
 *
 * KDF share, KDF / Sarim at the friendly end, three seed blocks summed (the probe's seed indices 240..431, 12000..12191 and 13000..13383; 768 games a cell). The
 * first block is the one the twelve candidates were screened on and the second the one the finalists were compared on, so the sum flatters the choice a little;
 * the third, half the games, was read after it:
 *   wadi_tarfan, economy:   before the movement change 48.2% / 47.4%; with it and the generic table 42.8% / 40.2%; with this table 45.4% / 45.2%.
 *   wadi_tarfan, camp mode: 53.0% / 51.4%; 50.1% / 47.1%; 54.0% / 53.9%.
 *   wadi_tarfan_l, economy:   48.2% / 45.8%; 54.2% / 54.2%; 45.8% / 47.7%.
 *   wadi_tarfan_l, camp mode: 56.0% / 59.9%; 56.2% / 59.5%; 52.9% / 52.7%.
 * Every cell is inside 60/40 with the generic table too (the narrowest 40.2%); the tables bring all eight to between 45% and 55%. Still tuned points: twelve
 * one-unit tables were read on the first block (one more or one fewer of each type, and the whole force a tile forward or back), and on the large map one more
 * rocket battery reads as well as one more Kornet team (50.7% / 52.6% and 54.6% / 55.7%).
 *
 * GH-3293: foot squads keep their own circles apart, and the large map's placed rooms lean further to the KDF. Its whole force now stands one tile further forward
 * and one along the line (dx + 1, dy + 1); who is in it does not change. Ten tables were read, all by place, on the tuning blocks seedOf(0..), (2000..), (3000..) and
 * (4000..), 768 games a cell: this one read 47.7% to 56.8% in the eight cells (placed and economy, with and without the Attack). Judged once on seedOf(120000..120383),
 * 384 games a cell, KDF share: placed 62.2% / 57.8%, in the Attack 64.1% / 60.4%; economy 52.3% / 47.1%, in the Attack 50.5% / 53.9%. The table before it reads placed 65.6% /
 * 63.5% and 70.6% / 61.2% there, and the build before squads had bodies 67.4% / 55.7% and 63.0% / 57.3%. So this brings the placed rooms back to where they were, a little
 * over 60/40 with the KDF at the friendly end, and does not cure that. A move of places alone looks too weak for it. Both blocks are used now (110000..110383 too).
 */
export const VERSUS_SARIM_WADI_TARFAN: readonly SandboxPlacement[] = VERSUS_SARIM.slice(0, -1);
export const VERSUS_SARIM_WADI_TARFAN_L: readonly SandboxPlacement[] = [...VERSUS_SARIM, ['atgm_cell', 0, -3] as const].map(([id, dx, dy]) => [id, dx + 1, dy + 1] as const);

/** Per-map force tables, keyed by the map's SEAT ENTRY itself (`VERSUS_SEATS`' own object, which `versusAnchors` hands back): the spawner knows its anchors, not
 *  the map's name, and keying here means no caller has to pass the table (the probes that forgot the reserved ground once described a world no room builds). */
const SARIM_BY_SEATS: ReadonlyMap<SandboxAnchors, readonly SandboxPlacement[]> = new Map([
  [VERSUS_SEATS.tel_marum, VERSUS_SARIM_TEL_MARUM],
  [VERSUS_SEATS.wadi_tarfan, VERSUS_SARIM_WADI_TARFAN],
  [VERSUS_SEATS.wadi_tarfan_l, VERSUS_SARIM_WADI_TARFAN_L],
]);

/** A seat's force handicap (GH-1389, `SeatConfig.withhold`): unit type id -> how many of its placements stay home. */
export type Withhold = Readonly<Record<string, number>>;

/** GH-3349: one swap as the spawner takes it: the Store special that is fielded, and the unit whose place it takes
 *  (`data/computer/swaps.json`, through `offline-swaps.ts`). */
export type ForceSwap = readonly [special: string, base: string];

/**
 * The force a faction fields in a versus room. With a `withhold` (a computer level's stated force handicap, GH-1389) the
 * LAST `n` placements of each named type are left out and every other placement keeps its order; a count above what the
 * force fields leaves none of that type, and a type the force does not field leaves nothing out. Absent, or empty, it is
 * the very array, so a room with no level spawns what it always did.
 *
 * With `swaps` (GH-3349, an offline match against the computer that has no camp) each special then stands where the FIRST
 * placement of its base still in the force stood, on that placement's own offsets and in its place in the order, so the
 * force has as many bodies as before and every other placement keeps its index. The level's units stay home first: a base
 * with no placement left throws, because a config that asks for it was refused before a world (`swapsRefusal`). Absent, or
 * empty, nothing is copied: the result is what it was without the parameter.
 */
export function versusForceOf(faction: Faction, withhold?: Withhold, anchors?: SandboxAnchors, swaps?: readonly ForceSwap[]): readonly SandboxPlacement[] {
  const force = faction === 'sarim' ? (anchors === undefined ? undefined : SARIM_BY_SEATS.get(anchors)) ?? VERSUS_SARIM : VERSUS_KDF;
  const kept = withhold === undefined || Object.keys(withhold).length === 0 ? force : withheld(force, withhold);
  if (swaps === undefined || swaps.length === 0) return kept;
  const out = [...kept];
  for (const [special, base] of swaps) {
    const i = out.findIndex((p) => p[0] === base);
    if (i < 0) throw new Error(`versusForceOf: no ${base} is left in the ${faction} force for ${special} to take the place of`);
    out[i] = [special, out[i][1], out[i][2]];
  }
  return out;
}

function withheld(force: readonly SandboxPlacement[], withhold: Withhold): readonly SandboxPlacement[] {
  const left = new Map(Object.entries(withhold));
  const out: SandboxPlacement[] = [];
  for (let i = force.length - 1; i >= 0; i--) {
    const p = force[i];
    const n = left.get(p[0]) ?? 0;
    if (n > 0) left.set(p[0], n - 1);
    else out.push(p);
  }
  return out.reverse();
}

/** Each SIDE's faction in a versus room (index 0 is side 0), from the config
 *  both seats share. KDF on both sides -- the mirror -- for no config. */
export function factionsBySide(config: Pick<MatchConfig, 'seats'> | null): [Faction, Faction] {
  const out: [Faction, Faction] = ['kdf', 'kdf'];
  for (const s of config?.seats ?? []) out[s.side] = s.faction;
  return out;
}

/** Every unit type a versus room can field, for the mesh roster: both factions' forces, and (GH-3349) the specials either
 *  side's `swaps` put in a standard unit's place, so a swapped unit has its mesh at boot like any other placed one. */
export function versusUnitTypes(factions: readonly [Faction, Faction], swaps?: readonly [readonly ForceSwap[], readonly ForceSwap[]], medics?: readonly [boolean, boolean]): Set<string> {
  const out = new Set(factions.flatMap((f) => versusForceOf(f).map(([id]) => id)));
  for (const side of swaps ?? []) for (const [special] of side) out.add(special);
  if (medics?.some(Boolean) === true) out.add(VERSUS_MEDIC[0]);
  return out;
}

/** A versus match (network design §9, N1): each side's faction force --
 *  `VERSUS_KDF` (the sandbox's KDF force plus `VERSUS_EXTRA`) or
 *  `VERSUS_SARIM` -- on its own END's anchor (`ends`, by side). The force at
 *  the `hostile` end has its offsets mirrored through that anchor so the two
 *  forces face each other -- by END, never by side (LD1, N3 Task 2): a Sarim
 *  host is side 1 at the friendly end and stands exactly where a Sarim side 0
 *  stood before LD1. The FRIENDLY end's force is placed first, whichever side
 *  stands there, so entity ids, and with them every per-entity RNG stream, do
 *  not depend on which side a seat plays. With the default `ends` (side 0
 *  friendly) a KDF-vs-KDF room spawns exactly what it always did. No
 *  civilians: in a room the only opposition is the other seat.
 *
 *  `typeOf` is one id -> type map for both sides (the headless probes, and
 *  every room before per-seat kit), or one per SIDE (`buildMatchWorld`), so
 *  each side spawns the types its own kit registered. `withhold`, by SIDE, is each side's stated force handicap
 *  (GH-1389): absent on both, as in every room but an offline match against a computer level. `reserved` (GH-1360 S4) is the ground the layout
 *  keeps clear (`versus-reserved.ts`: a room's camps and win-mode grounds); absent, as in the probes' bare worlds, nothing is. `null` (`roomReserved` for a
 *  `TABLE_LAYOUT_EXEMPT` room) is "no layout at all": the bodies stay on the table's own offsets. `swaps`, by SIDE (GH-3349), is the
 *  specials each side fields in place of a standard unit (`versusForceOf`): absent on both, as in every room and every match before it.
 *  `medics`, by SIDE (GH-3508), gives a KDF side `VERSUS_MEDIC` on top. It is placed after BOTH forces, so every other body keeps the
 *  entity id, and so the per-entity RNG stream, and the place it has without it. */
export function versusSpawns(
  sim: Sim,
  typeOf: Map<string, number> | readonly [Map<string, number>, Map<string, number>],
  anchors: SandboxAnchors,
  factions: readonly [Faction, Faction] = ['kdf', 'kdf'],
  ends: readonly [SpawnEnd, SpawnEnd] = ['friendly', 'hostile'],
  withhold: readonly [Withhold | undefined, Withhold | undefined] = [undefined, undefined],
  reserved?: ReadonlySet<number> | null,
  swaps: readonly [readonly ForceSwap[] | undefined, readonly ForceSwap[] | undefined] = [undefined, undefined],
  medics: readonly [boolean, boolean] = [false, false],
): VersusForce {
  if (ends[0] === ends[1]) throw new Error(`versusSpawns: the two sides need two ends, got ${ends[0]} twice`);
  const typeOfBySide = typeOf instanceof Map ? [typeOf, typeOf] as const : typeOf;
  const atFriendly: 0 | 1 = ends[0] === 'friendly' ? 0 : 1;
  const atHostile: 0 | 1 = atFriendly === 0 ? 1 : 0;
  const placeF = placeOnOpen(sim, typeOfBySide[atFriendly]);
  const placeH = placeOnOpen(sim, typeOfBySide[atHostile]);
  const [ax, ay] = anchors.friendly;
  const [bx, by] = anchors.hostile;
  const faceA = hostileFacing(bx, by, ax, ay); // the friendly end looks at the hostile one
  const faceB = hostileFacing(ax, ay, bx, by); // the hostile end looks back
  const bySide: [number[], number[]] = [[], []];
  for (const [id, dx, dy] of versusForceOf(factions[atFriendly], withhold[atFriendly], anchors, swaps[atFriendly])) bySide[atFriendly].push(placeF(id, atFriendly, ax + dx, ay + dy, faceA));
  for (const [id, dx, dy] of versusForceOf(factions[atHostile], withhold[atHostile], anchors, swaps[atHostile])) bySide[atHostile].push(placeH(id, atHostile, bx - dx, by - dy, faceB));
  // GH-1360 S4: each end's force stands in the assembly layout facing the other end's anchor, as a mission's starting force does. The tables keep
  // their membership and order, so entity ids and every per-entity RNG stream are what they were; only positions and facings move, before tick 0.
  if (reserved !== null) {
    layOutForce(sim, bySide[atFriendly], anchors.fronts?.friendly ?? frontOf(anchors.friendly, anchors.hostile), reserved);
    layOutForce(sim, bySide[atHostile], anchors.fronts?.hostile ?? frontOf(anchors.hostile, anchors.friendly), reserved);
  }
  // GH-3508: the medics come AFTER the layout, so every body of today's two forces keeps its id and its place. The layout
  // re-seats a whole force for one body more (on both Wadi Tarfan maps all fifteen moved), which would be a different match
  // and not the same one with a medic in it. Each takes an unoccupied tile behind its own anchor, then the layout's own
  // lone-body rule moves it off any hull and off reserved ground.
  const [medic, mdx, mdy] = VERSUS_MEDIC;
  for (const side of [atFriendly, atHostile]) {
    if (!medics[side]) continue;
    if (factions[side] !== 'kdf') throw new Error(`versusSpawns: side ${side} is ${factions[side]}, which has no medic team`);
    const friendly = side === atFriendly;
    const id = friendly ? placeF(medic, side, ax + mdx, ay + mdy, faceA) : placeH(medic, side, bx - mdx, by - mdy, faceB);
    bySide[side].push(id);
    const front = friendly ? anchors.fronts?.friendly ?? frontOf(anchors.friendly, anchors.hostile) : anchors.fronts?.hostile ?? frontOf(anchors.hostile, anchors.friendly);
    if (reserved !== null) layOutForce(sim, [id], front, reserved);
  }
  return { bySide };
}

/** The tile a seat's camera starts on: its own END's anchor (`endOfSeat`). */
export function campOf(anchors: SandboxAnchors, end: SpawnEnd): readonly [number, number] {
  return end === 'friendly' ? anchors.friendly : anchors.hostile;
}
