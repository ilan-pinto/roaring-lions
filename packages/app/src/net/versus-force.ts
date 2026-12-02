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
 * in front and the Kornet teams 8 tiles behind them, a doctrine the wrong way round, and KDF won 44/4 and 4/44 at 48 seeds. Here the 14 Kornet teams are three
 * front clusters (5, 4 and 5 teams, at dy -13..-9, -2..2 and 9..13, each more than 6 tiles from the next so they stay three assemblies), the two rifle sections on
 * the outer clusters, and the trucks, MANPADS and rocket batteries one compact rear cluster 9 tiles behind the front (dx -8 and -10 against 1 and 2).
 *
 * Read on the versus probe, `tel_marum` KDF v Sarim, both spawn orders, under the assembly: seeds 0-47 KDF 56.3% / 56.3% (inside 60/40), and over 96 seeds 58.3% /
 * 51.0%. The neighbours are not all inside (a tighter rear cluster, a wider one and a forward front line each read 64-69% one way), so this is a tuned point on
 * a sharp landscape, as `VERSUS_SEATS`' own notes say of the seats: a change to the map, to either force or to the sim's movement re-opens it.
 *
 * GH-1963 re-opened it: tracked vehicles now pivot at 38-40 deg/s (they were 45-85), which moved this cell to KDF-friendly 64.6-66.7% at 96 seeds (dev's own table
 * pools to 63.0% / 51.0% at 192). About 100 tables of positions only (no unit tuned) were read at 96-192 seeds: the front clusters, the rear cluster, the rifles,
 * the 4/6/4 and 6/2/6 Kornet splits and the trucks forward were all worse, a middle cluster at +-3 merged two assemblies (the layout test found overlaps), and
 * the best valid move is the rocket batteries 3 tiles forward (dx -10 to -7, dy unchanged). Pooled over 384 games it reads KDF 60.7% / 53.9% (arrangement
 * kdf/sarim, then sarim/kdf: seeds 0-191 57.3% / 50.5%, seeds 192-383 64.1% / 57.3%), so it is NOT inside 60/40 with margin on the KDF-friendly end: the lead's
 * ruling of 2 Dec on GH-1963 ("ship it") accepts it and widens `start_layout_s4`'s bound for this cell. Rocket batteries at -8, -6 or -5, at dy +-3 or +-4, and
 * the trucks one tile either way were equal or worse.
 */
export const VERSUS_SARIM_TEL_MARUM: readonly SandboxPlacement[] = [
  ['sarim_rifles', 2, -12],
  ['sarim_rifles', 2, 12],
  ['atgm_cell', 1, -13],
  ['atgm_cell', 1, -12],
  ['atgm_cell', 1, -11],
  ['atgm_cell', 1, -10],
  ['atgm_cell', 1, -9],
  ['atgm_cell', 1, -2],
  ['atgm_cell', 1, -1],
  ['atgm_cell', 1, 1],
  ['atgm_cell', 1, 2],
  ['atgm_cell', 1, 9],
  ['atgm_cell', 1, 10],
  ['atgm_cell', 1, 11],
  ['atgm_cell', 1, 12],
  ['atgm_cell', 1, 13],
  ['gun_truck', -8, -4],
  ['manpad_team', -8, -3],
  ['gun_truck', -8, -2],
  ['manpad_team', -8, -1],
  ['gun_truck', -8, 1],
  ['gun_truck', -8, 2],
  ['gun_truck', -8, 3],
  ['gun_truck', -8, 4],
  ['rocket_battery', -7, -2],
  ['rocket_battery', -7, 2],
];

/** Per-map force tables, keyed by the map's SEAT ENTRY itself (`VERSUS_SEATS`' own object, which `versusAnchors` hands back): the spawner knows its anchors, not
 *  the map's name, and keying here means no caller has to pass the table (the probes that forgot the reserved ground once described a world no room builds). */
const SARIM_BY_SEATS: ReadonlyMap<SandboxAnchors, readonly SandboxPlacement[]> = new Map([[VERSUS_SEATS.tel_marum, VERSUS_SARIM_TEL_MARUM]]);

/** A seat's force handicap (GH-1389, `SeatConfig.withhold`): unit type id -> how many of its placements stay home. */
export type Withhold = Readonly<Record<string, number>>;

/**
 * The force a faction fields in a versus room. With a `withhold` (a computer level's stated force handicap, GH-1389) the
 * LAST `n` placements of each named type are left out and every other placement keeps its order; a count above what the
 * force fields leaves none of that type, and a type the force does not field leaves nothing out. Absent, or empty, it is
 * the very array, so a room with no level spawns what it always did.
 */
export function versusForceOf(faction: Faction, withhold?: Withhold, anchors?: SandboxAnchors): readonly SandboxPlacement[] {
  const force = faction === 'sarim' ? (anchors === undefined ? undefined : SARIM_BY_SEATS.get(anchors)) ?? VERSUS_SARIM : VERSUS_KDF;
  if (withhold === undefined || Object.keys(withhold).length === 0) return force;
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

/** Every unit type a versus room can field, for the mesh roster: both factions' forces, plus
 *  (GH-1102) the Store specials either side brings (`MatchWorld.specialsBySide`), so a special
 *  draws as its mesh and never as a proxy box beside a `console.error`. */
export function versusUnitTypes(factions: readonly [Faction, Faction], specials: readonly (readonly string[])[] = []): Set<string> {
  return new Set([...factions.flatMap((f) => versusForceOf(f).map(([id]) => id)), ...specials.flat()]);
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
 *  `TABLE_LAYOUT_EXEMPT` room) is "no layout at all": the bodies stay on the table's own offsets. */
export function versusSpawns(
  sim: Sim,
  typeOf: Map<string, number> | readonly [Map<string, number>, Map<string, number>],
  anchors: SandboxAnchors,
  factions: readonly [Faction, Faction] = ['kdf', 'kdf'],
  ends: readonly [SpawnEnd, SpawnEnd] = ['friendly', 'hostile'],
  withhold: readonly [Withhold | undefined, Withhold | undefined] = [undefined, undefined],
  reserved?: ReadonlySet<number> | null,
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
  for (const [id, dx, dy] of versusForceOf(factions[atFriendly], withhold[atFriendly], anchors)) bySide[atFriendly].push(placeF(id, atFriendly, ax + dx, ay + dy, faceA));
  for (const [id, dx, dy] of versusForceOf(factions[atHostile], withhold[atHostile], anchors)) bySide[atHostile].push(placeH(id, atHostile, bx - dx, by - dy, faceB));
  // GH-1360 S4: each end's force stands in the assembly layout facing the other end's anchor, as a mission's starting force does. The tables keep
  // their membership and order, so entity ids and every per-entity RNG stream are what they were; only positions and facings move, before tick 0.
  if (reserved !== null) {
    layOutForce(sim, bySide[atFriendly], frontOf(anchors.friendly, anchors.hostile), reserved);
    layOutForce(sim, bySide[atHostile], frontOf(anchors.hostile, anchors.friendly), reserved);
  }
  return { bySide };
}

/** The tile a seat's camera starts on: its own END's anchor (`endOfSeat`). */
export function campOf(anchors: SandboxAnchors, end: SpawnEnd): readonly [number, number] {
  return end === 'friendly' ? anchors.friendly : anchors.hostile;
}
