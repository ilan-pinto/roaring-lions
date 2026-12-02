import { applyTerrain, BRANCHES_OPEN, branchedTracks, flagBlockOf, formations, parseMap, structures, roadMaskOf, setupLineOf, setupRegionOf, SETUP_KIT_PIECES, units, versusCapacityOf, versusMissionOf, versusModeMissionOf, versusModes, versusRules, versusTunnelsOf, versusZonesOf, type BranchPick, type MapJson, type ParsedMap, type SetupKitPiece, type UpgradableUnit } from '@lions/data';
import { maps } from '@lions/data/content';
import { FIELD_WORKS_LOGISTICS, economyRoom, endOfSeat, fieldWorksRoom, flagSetupRoom, seatRules, type Faction, type MatchConfig, type SeatConfig, type SpawnEnd, type WinMode } from '@lions/net';
import { sameTrackTiers } from '@lions/render';
import type { ResolvedDoctrine } from '@lions/data';
import { MissionRuntime, Sim, type MissionContext, type MissionEvent, type MissionJson, type SimEvent, type TunnelRouteJson } from '@lions/sim';
import { standMapStructures } from '../map-sim';
import type { SandboxAnchors } from '../sandbox-anchors';
import { versusAnchors } from './versus-seats';
import { upgradePrepass, type UpgradePrepass } from '../upgrade-prepass';
import { doctrinePrepass, NO_PICKS, type DoctrinePicks } from '../doctrine-prepass';
import { factionsBySide, versusSpawns } from './versus-force';
import { roomReserved } from './versus-reserved';
import { versusRoster, withoutTend } from './versus-roster';
import { seatSpecials, spawnSpecials, STORE_SPECIAL_IDS } from './versus-specials';
import { unitCost } from './outcome';
import { tunnelRouteOf } from './tunnel-route';

export { tunnelRouteOf };
import { localizedUnit } from '../unit-text';

/** One unit of the shipped roster, as the prepass takes and returns it. */
export type RosterUnit = (typeof units)[keyof typeof units];

/** The world a versus room plays at tick 0. */
export interface MatchWorld {
  sim: Sim;
  /** Side 0's id -> sim type index; the same object as `typeOfBySide[0]`. */
  typeOf: Map<string, number>;
  /** Each SIDE's id -> sim type index. Side 1's is side 0's with an entry
   *  replaced for every KDF type whose kit differs between the two sides. */
  typeOfBySide: readonly [Map<string, number>, Map<string, number>];
  /** Each SIDE's prepass over the whole roster, from that side's cleaned claim
   *  (`seatKitTiers`). Side 1's `registered` holds every type, but only the
   *  ones its kit changed were added to the sim; read the tables, not that. */
  kitBySide: readonly [UpgradePrepass<RosterUnit>, UpgradePrepass<RosterUnit>];
  /** Each SIDE's resolved doctrine (GH-1383 slice 2, `doctrine-prepass.ts`): the ONE source of a side's camp menu, population
   *  cap, purse and prices. Every reader of "what may this side build" reads this and never a faction's base file directly (T7). A side
   *  with no pick holds its faction's base, by reference (T2). Unreachable with a pick until slice 3 puts one in the config. */
  doctrineBySide: readonly [ResolvedDoctrine, ResolvedDoctrine];
  /** The roster as each SIDE fields it, its doctrine's prices applied (before the kit): what `versusUnitInfo` prices a build from. */
  catalogueBySide: readonly [readonly RosterUnit[], readonly RosterUnit[]];
  mapJson: MapJson;
  /** The parsed map `sim` was built from -- what the renderer is handed. */
  map: ParsedMap;
  anchors: SandboxAnchors;
  factions: [Faction, Faction];
  /** Each SIDE's spawn end (LD1, N3 Task 2): the end of the seat that plays
   *  it (`endOfSeat`), so a Sarim host -- side 1 -- stands on `friendly`.
   *  `['friendly', 'hostile']` in every mirror and KDF-host room. */
  endOfSide: readonly [SpawnEnd, SpawnEnd];
  /** Entity ids each side spawned with, by side: its placed force, then (GH-1102) its Store specials. */
  bySide: [number[], number[]];
  /** GH-1102: the Store specials each SIDE fields (`seatSpecials`), in `units` order, and so the
   *  ids the mesh plan must add (`versusUnitTypes`). `[[], []]` in a matched room, and in any
   *  brigade room where nobody brings one. A special with no legal tile anywhere is still listed
   *  here and dropped, with a warning, by `spawnSpecials`; `bySide` holds what spawned. Every
   *  spawned special is exempt from the population cap (`MissionContext.popExempt`). */
  specialsBySide: readonly [readonly string[], readonly string[]];
  /** The skirmish economy's runtime (N3 Task 3): camps, purses, doctrine
   *  menus and income zones, from `data/versus/<map>.json` and
   *  `data/doctrines/*.json`. Null in a mirror room (`economyRoom`), which
   *  plays today's placed-force match and nothing else. It never ends by
   *  itself (no objectives, `checkEnd`); `outcome.ts` decides the match. */
  runtime: MissionRuntime | null;
  /** GH-976: the win mode the room plays (`config.winMode`), or null for annihilation. In a mode room
   *  `runtime` is a GOALS-ONLY one (objectives with a side, no economy), mirror included, and
   *  `outcome.ts` reads it through `goalsOf`. */
  winMode: WinMode | null;
  /** Versus field works (the lead's ruling, 18 Nov 2026, `fieldWorksRoom(config)`): the room's runtime is WORKS-ONLY -- each
   *  side raises `versusFieldWorks()` from its own `FIELD_WORKS_LOGISTICS`, no income, no production, no goals. False in every
   *  other room. An annihilation room still: `outcome.ts` asks the runtime nothing (`productionOf`, `goalsOf`). */
  fieldWorks: boolean;
  /** GH-976: the camp mode's `wipe` rule (`modes.camp.wipe`), `'ends'` for every room that is not a camp room. Read by
   *  `goalsOf`; static setup data, out of `hash()`. */
  campWipe: 'ends' | 'after_camp';
  /** The structure types the economy runtime stands (its rules file's camps, through
   *  `versusMissionOf`), so the browser loads their meshes (N3 Task 6): a room has no
   *  mission whose `structures` the mesh plan could read. `[]` in a mirror room. */
  structureTypes: readonly string[];
  /** GH-976 v2: the set-up a flag room plays when `flagSetupRoom(config)` -- the band, the line the HUD draws, and the kit's three
   *  pieces in `SETUP_KIT_PIECES` order with the sim type each raises -- else null. Static setup data, out of `hash()`: the sim holds
   *  the region and the kit itself (`beginSetup`, `setSetupKit`). A v1 flag room and every other room is null. */
  setup: {
    bandTiles: number;
    line: { a: [number, number]; b: [number, number] };
    kit: readonly { piece: SetupKitPiece; structType: number; allowance: number }[];
  } | null;
}

/** GH-1896: 60 s at 20 ticks a second, the aircraft-only end rule's grace (the lead's ruling of 30 Nov 2026). */
export const AIR_ONLY_GRACE_TICKS = 1200;

/**
 * The world a versus room plays, from its config alone -- the ONE place the
 * versus boot's sim-state writes live, so the browser (`bootBattlefield`) and
 * a headless client (the AI harness) build the same bytes. A copy in `tools/`
 * would drift silently.
 *
 * The statements are `bootBattlefield`'s own, in its order: the sim, the map's
 * terrain and buildings, the map's own tunnel routes, the unit types the
 * browser's prepass registers (side 0's kit, then a copy of each KDF type
 * whose kit side 1 claims differently -- `seatKitTiers`; a matched room
 * registers the base ladder alone), the anchors, then the two forces, each
 * side through its own type map. Throws on a sandbox
 * config, and on a map that is not shipped (the browser's quiet fall-back to
 * another map would put the two machines on different worlds).
 *
 * `picks` (GH-1383 slice 2) is each SIDE's doctrine pick, `NO_PICKS` for every room there has ever been: no config
 * carries one yet (slice 3), so nothing in the app passes it. Only a KDF-v-Sarim ECONOMY room has a menu, cap and purse
 * for a pick to change; a pick anywhere else throws rather than being silently ignored.
 */
export function buildMatchWorld(config: MatchConfig, picks: DoctrinePicks = NO_PICKS): MatchWorld {
  if (config.mode !== 'versus') throw new Error(`buildMatchWorld: a versus config is required, got mode "${config.mode}"`);
  const mapJson = (maps as Record<string, MapJson | undefined>)[config.map];
  if (mapJson === undefined) throw new Error(`buildMatchWorld: map "${config.map}" is not shipped`);
  const parsed = parseMap(mapJson);
  const factions = factionsBySide(config);
  const endOfSide = endsBySide(config);
  const economy = economyRoom(config);
  if (!economy && (picks[0] !== null || picks[1] !== null)) throw new Error('buildMatchWorld: a doctrine pick needs a KDF-v-Sarim economy room');
  // GH-681: in an economy room the Sarim side owns its END's routes from the rules file, registered
  // AFTER the map's own (a map-file route keeps its index). They are appended to a COPY of the
  // parse's tunnel list -- never the shared parse -- so `map.tunnels[r]` IS the sim's route r for
  // every positional reader (`main.ts`'s ctx, the renderer). A mirror room appends none.
  const map: ParsedMap = economy ? { ...parsed, tunnels: [...parsed.tunnels, ...sarimRoutes(config.map, factions, endOfSide)] } : parsed;
  // 256 unless the map's rules file says more (GH-913 L3): `spawn` never reuses a dead unit's slot, so
  // capacity budgets everyone who ever enters the match. A snapshot restore builds from this config, so
  // it lands in a world of the same capacity.
  const capacity = roomCapacity(config.map);
  const sim = new Sim({ seed: config.seed, width: map.width, height: map.height, capacity, humanHeld: seatRules(config).humanHeld });
  applyTerrain(map, sim);
  // GH-1896 (the lead's ruling of 30 Nov 2026): an annihilation room ends a side that has had only aircraft alive for the grace. A win-mode room
  // plays its goal and never switches this on; a mission is built elsewhere and never does either.
  if (config.winMode === undefined) sim.setAirOnlyRule(AIR_ONLY_GRACE_TICKS);
  const structTypes = standMapStructures(sim, map, economy);

  // Positional: entry r IS the sim's route index, so assert it (see main.ts).
  const tunnelRoutes = map.tunnels.map(tunnelRouteOf);
  for (let i = 0; i < tunnelRoutes.length; i++) {
    const got = sim.addTunnel(tunnelRoutes[i]);
    if (got !== i) throw new Error(`tunnel "${tunnelRoutes[i].id}" registered as route ${got}, expected ${i}`);
  }

  // Each side's kit comes from the CONFIG alone (never this machine's
  // account), so both seats register the same types in the same order. Side
  // 0 registers the whole roster, as every room always has; side 1 appends a
  // copy only of a KDF type whose kit differs from side 0's, in roster order,
  // and only when side 1 is itself a KDF side.
  // A matched room, or a brigade room whose seats claim the same kit,
  // therefore registers exactly the roster and nothing else. The roster is
  // `versusRoster()`: the shipped units minus `VERSUS_HELD_UNITS`.
  //
  // GH-1102: a Store special a seat brings that the roster holds out (`VERSUS_HELD_UNITS`:
  // `mbt_lavi_camo`, `demo_tzav`, ...) is registered only in the room that fields it, and
  // AFTER every roster type and side 1's copies, so no earlier type index moves. Its kit
  // follows the same two-side rule, appended after side 0's version of each.
  const baseRoster: readonly RosterUnit[] = versusRoster();
  // GH-1383 slice 2: the doctrine FIRST (a pick's prices), the kit second. With no pick `registered` and both catalogues ARE
  // `baseRoster`, by reference, so every type below is the unit it always was.
  const doctrinal = doctrinePrepass(baseRoster, factions, picks);
  const roster: readonly RosterUnit[] = doctrinal.registered;
  const seats = seatsBySide(config);
  const specialsBySide = [seatSpecials(seats[0]), seatSpecials(seats[1])] as const;
  const appended = appendedSpecials(roster, specialsBySide);
  const walked: readonly RosterUnit[] = appended.length === 0 ? roster : [...roster, ...appended];
  const tiersBySide = [seatKitTiers(seats[0], walked), seatKitTiers(seats[1], walked)] as const;
  // GH-1384: each side's branch picks, from the config alone (`seatKitPicksOf`); the closed build's are slice 1's
  // stand-in, a function of the tiers, so they never split a type the tiers do not.
  const picksBySide = [seatKitPicksOf(seats[0], tiersBySide[0], walked), seatKitPicksOf(seats[1], tiersBySide[1], walked)] as const;
  const kitBySide = [
    upgradePrepass(walked, tiersBySide[0], picksBySide[0]),
    upgradePrepass(walked, tiersBySide[1], picksBySide[1]),
  ] as const;
  const typeOf = new Map<string, number>();
  for (let k = 0; k < roster.length; k++) typeOf.set(roster[k].id, sim.addUnitType(localizedUnit(kitBySide[0].registered[k])));
  const typeOf1 = new Map(typeOf);
  // Side 1's copy of the type at `walked[k]`, where its kit differs from side 0's.
  const copyForSide1 = (k: number): void => {
    const u = walked[k];
    // A Sarim side 1 fields no KDF type, so a copy for it would be registered and never spawned.
    if (factions[1] !== 'kdf' || u.faction !== 'kdf') return;
    // The ONE "same kit" predicate, shared with the renderer's `templateKey`
    // so it never draws one kit on an id whose two sim types differ, nor loads
    // a second template for an id whose two sim types are one.
    // GH-1384: and the same picks. Two seats on the same tiers but different branches run two sim types; the
    // renderer still draws them from ONE template there (`templateKey` keys on tiers), which is right, because
    // both branches draw the tier's one set of kit parts (the lead's Q6). The same predicate serves: a pick table
    // is a track -> positive number table, and an absent pick reads as none on both sides.
    if (sameTrackTiers(kitBySide[0].unitKitTiers[u.id], kitBySide[1].unitKitTiers[u.id]) && sameTrackTiers(picksBySide[0][u.id], picksBySide[1][u.id])) return;
    typeOf1.set(u.id, sim.addUnitType(localizedUnit(kitBySide[1].registered[k])));
  };
  for (let k = 0; k < roster.length; k++) copyForSide1(k);
  for (let k = roster.length; k < walked.length; k++) {
    const t = sim.addUnitType(localizedUnit(kitBySide[0].registered[k]));
    typeOf.set(walked[k].id, t);
    typeOf1.set(walked[k].id, t);
  }
  for (let k = roster.length; k < walked.length; k++) copyForSide1(k);
  const typeOfBySide = [typeOf, typeOf1] as const;
  // GH-859 P1a: the combat formations, in `formations`' own order -- a group row's type is an INDEX into
  // this table, so the ORDER is match content (`content-digest.ts` hashes the array in this order).
  // Config, not state: it moves no hash until a formation is ordered.
  for (const f of formations) sim.addFormationType(f);

  const anchors = versusAnchors(mapJson);
  // GH-1389: a computer level's stated force handicap is the seat's own `withhold`, read here and nowhere else: the sim
  // only ever sees the units that were spawned. No seat carries one outside an offline match against a level.
  const { bySide } = versusSpawns(sim, typeOfBySide, anchors, factions, endOfSide, [seats[0]?.withhold, seats[1]?.withhold], roomReserved(map, factions));
  // The runtime comes AFTER both forces, so every entity id a mirror room
  // spawned, and so every mirror byte, is what it was; a mirror builds none.
  // GH-976: a win-mode room (never an economy room, `economyRoom`) plays a goals-only runtime instead.
  // GH-1102: the lead's 7 Nov ruling -- a Store special takes no population. The specials spawn
  // after the runtime (below), so the runtime is handed the set now and the ids go in once they
  // exist, before any tick. Only a room that fields one hands a set at all, so every other room's
  // context, and every byte of it, is what it was.
  const fieldsSpecials = specialsBySide[0].length > 0 || specialsBySide[1].length > 0;
  const popExempt = new Set<number>();
  // Versus field works: a works-only runtime, built where the others are (after both forces), standing nothing and spawning
  // nobody, so every entity id and structure is what the same room without it has.
  const works = fieldWorksRoom(config);
  const built = economy
    ? economyRuntime(sim, config.map, map, typeOf, doctrinal.doctrineBySide, doctrinal.catalogueBySide, endOfSide, tunnelRoutes, fieldsSpecials ? popExempt : undefined)
    : config.winMode !== undefined ? modeRuntime(sim, config.map, config.winMode, map, typeOf, endOfSide, flagSetupRoom(config))
    : works ? worksRuntime(sim, config.map, map, typeOf) : null;
  const runtime = built?.runtime ?? null;
  const structureTypes = built?.structureTypes ?? [];
  // GH-1102: each side's Store specials, last of all, so every entity id a room without them
  // spawned, and every structure the runtime stood, is what it was; and a camp the runtime
  // stood is already blocked ground the placement steps round.
  const specials = spawnSpecials(sim, typeOfBySide, anchors, endOfSide, specialsBySide);
  for (const side of [0, 1] as const) {
    bySide[side].push(...specials[side]);
    for (const id of specials[side]) popExempt.add(id);
  }
  // GH-976 v2: the set-up, after the forces, the runtime and the specials and before any tick. A restored world is built through this same path, so
  // the region and the kit's type indices (config, not state) are what the source had. A v1 flag room takes none of it.
  const setup = flagSetupRoom(config) ? beginMatchSetup(sim, config.map, map, anchors, endOfSide, structTypes) : null;
  return { sim, typeOf, typeOfBySide, kitBySide, doctrineBySide: doctrinal.doctrineBySide, catalogueBySide: doctrinal.catalogueBySide, mapJson, map, anchors, factions, endOfSide, bySide, specialsBySide, runtime, winMode: config.winMode ?? null, fieldWorks: works, campWipe: config.winMode === 'camp' && versusModes[config.map]?.modes.camp?.wipe === 'after_camp' ? 'after_camp' : 'ends', structureTypes, setup };
}

/**
 * The set-up of a flag room (GH-976 v2, `flagSetupRoom`): the region from the two seats' anchors (labels are SIDES, so cell 0 is
 * the region of the end side 0 stands at), the clock, and the kit with the two flag grounds as bans. The kit's sim types come
 * from the catalogue map `standMapStructures` returns, which registers EVERY structure type whether the map uses it or not (R0.24),
 * so a map with no hesco symbol still resolves one. Throws when the map has no `flag_setup` block.
 */
function beginMatchSetup(
  sim: Sim,
  mapId: string,
  map: ParsedMap,
  anchors: SandboxAnchors,
  endOfSide: readonly [SpawnEnd, SpawnEnd],
  structTypes: ReadonlyMap<string, number>,
): NonNullable<MatchWorld['setup']> {
  const file = versusModes[mapId];
  if (file === undefined) throw new Error(`buildMatchWorld: map "${mapId}" has no versus mode file`);
  const block = flagBlockOf(file, true);
  if (block.setup === null) throw new Error(`buildMatchWorld: map "${mapId}" has no flag_setup`);
  const a = anchors[endOfSide[0]];
  const b = anchors[endOfSide[1]];
  sim.beginSetup({ untilTick: block.setup.seconds * 20, region: setupRegionOf(map.width, map.height, a, b, block.setup.band_tiles) });
  const kit = SETUP_KIT_PIECES.map((piece) => {
    const structType = structTypes.get(piece);
    if (structType === undefined) throw new Error(`buildMatchWorld: structure type "${piece}" is not in the catalogue`);
    return { piece, structType, allowance: block.setup?.kit[piece] ?? 0 };
  });
  const bans = (['friendly', 'hostile'] as const).map((end): [number, number, number, number] => {
    const f = block.flags[end];
    return [f.at[0], f.at[1], f.size[0], f.size[1]];
  });
  sim.setSetupKit(kit.map((k) => ({ structType: k.structType, allowance: k.allowance })), bans);
  return { bandTiles: block.setup.band_tiles, line: setupLineOf(map.width, map.height, a, b), kit };
}

/** The entity capacity of the room on `mapId`: its rules file's `capacity`, else 256. Mirror rooms
 *  on a map with rules read it too -- the budget is the map's, not the matchup's. */
export function roomCapacity(mapId: string): number {
  return versusCapacityOf(versusRules[mapId]);
}

/** The rules file's routes for the Sarim side's END, as parsed routes (GH-681). `[]` when no side
 *  is Sarim (an economy room always has one) or the map has no rules file. */
function sarimRoutes(mapId: string, factions: readonly [Faction, Faction], endOfSide: readonly [SpawnEnd, SpawnEnd]): ParsedMap['tunnels'] {
  const rules = versusRules[mapId];
  const side = factions[0] === 'sarim' ? 0 : factions[1] === 'sarim' ? 1 : -1;
  if (rules === undefined || side === -1) return [];
  return versusTunnelsOf(rules, endOfSide[side], side).map((r) => ({
    id: r.id,
    points: r.points,
    digTilesPerS: r.dig_tiles_per_s,
    preDug: r.pre_dug,
    side: r.side,
    capacity: r.capacity,
  }));
}

/**
 * One room tick, the ONE body both the browser (`main.ts`'s room path) and
 * the AI harness (`tools/src/net/agent-client.ts`) run, so the two cannot
 * drift: the runtime prices and spends what the frame set aside, the sim
 * ticks, the runtime steps over the tick's events. A mirror room (no runtime)
 * is `sim.tick()` alone, exactly as before.
 */
export function matchTick(w: Pick<MatchWorld, 'sim' | 'runtime'>): { sim: SimEvent[]; mission: MissionEvent[] } {
  w.runtime?.applyQueued();
  const ev = w.sim.tick();
  return { sim: ev, mission: w.runtime?.step(ev) ?? [] };
}

/**
 * The runtime's production catalogue in a versus room: a unit on the asking
 * side's doctrine menu (`menus[side]`, by side, so by that side's faction)
 * costs what its own JSON says; anything else is not available in the field.
 * No `unlock` -- the doctrine menu IS the gate (P-7) -- and no `intel`.
 */
export function versusUnitInfo(
  menus: readonly [readonly string[], readonly string[]],
  /** GH-1383 slice 2: the FIELDED catalogue, each side's roster with its doctrine's prices (`MatchWorld.catalogueBySide`). Omitted,
   *  both sides read the shipped roster's own JSON, which is what a room with no pick fields. */
  catalogueBySide?: readonly [readonly RosterUnit[], readonly RosterUnit[]]
): NonNullable<MissionContext['unitInfo']> {
  // A room registers `versusRoster()` (shipped units minus VERSUS_HELD_UNITS), so a menu id
  // outside it would pass here and throw in `typeIdOf` at the build: answer null instead.
  const bookOf = (list: readonly RosterUnit[]): Record<string, RosterUnit | undefined> => Object.fromEntries(list.map((u) => [u.id, u]));
  const shared = catalogueBySide === undefined ? bookOf(versusRoster()) : null;
  const books = [shared ?? bookOf(catalogueBySide?.[0] ?? []), shared ?? bookOf(catalogueBySide?.[1] ?? [])] as const;
  return (id, side) => {
    if (!menus[side].includes(id)) return null;
    const u = books[side][id];
    if (u === undefined) return null;
    return {
      logistics: u.cost.logistics,
      buildTimeS: 'build_time_s' in u.cost ? u.cost.build_time_s : 20,
      population: 'population' in u.cost ? u.cost.population : 1,
      // GH-277: read only by a production work whose `production.roles` limits its line (none is open in a room today).
      role: u.role,
    };
  };
}

/** The room's catalogue as `economyRuntime` hands it to the runtime: each side's menu and fielded roster, from the world itself
 *  (GH-1383 slice 2), so a dock, a view and a refusal reason cannot price a build differently from the runtime that charges it. */
export function matchUnitInfo(w: Pick<MatchWorld, 'doctrineBySide' | 'catalogueBySide'>): NonNullable<MissionContext['unitInfo']> {
  return versusUnitInfo([w.doctrineBySide[0].menu, w.doctrineBySide[1].menu], w.catalogueBySide);
}

/**
 * The runtime an economy room plays (N3 Task 3). Everything in it is data:
 * the camps and income zones from the map's versus rules file, the menu, start
 * purse and population cap from each side's faction's doctrine. Side `s`
 * stands at `endOfSide[s]`, so its camp is that end's (LD1: a Sarim host is
 * side 1 at the friendly end, and the friendly camp is side 1's).
 */
function economyRuntime(
  sim: Sim,
  mapId: string,
  map: ParsedMap,
  typeOf: ReadonlyMap<string, number>,
  doctrine: readonly [ResolvedDoctrine, ResolvedDoctrine],
  catalogueBySide: readonly [readonly RosterUnit[], readonly RosterUnit[]],
  endOfSide: readonly [SpawnEnd, SpawnEnd],
  tunnels: readonly TunnelRouteJson[],
  popExempt?: ReadonlySet<number>,
): { runtime: MissionRuntime; structureTypes: string[] } {
  const rules = versusRules[mapId];
  if (rules === undefined) throw new Error(`buildMatchWorld: map "${mapId}" has no versus rules file`);
  const sideAt = (end: SpawnEnd): 0 | 1 => (endOfSide[0] === end ? 0 : 1);
  const mission = versusMissionOf(rules, { friendly: sideAt('friendly'), hostile: sideAt('hostile') });
  // `doctrine` is by SIDE (GH-1383 slice 2: `MatchWorld.doctrineBySide`), so by that side's faction and pick -- never the files' or the seats' order.
  const ctx: MissionContext = {
    // The context has one lookup: side 0's (Q7). Under LD1 side 0 is the KDF
    // side, and a Sarim type is never kitted, so this is exact for both.
    typeIdOf: (id) => {
      const t = typeOf.get(id);
      if (t === undefined) throw new Error(`versus runtime references unknown unit ${id}`);
      return t;
    },
    markers: map.markers,
    // Positional with the sim's route order (the same array `buildMatchWorld` registered).
    tunnels,
    zones: versusZonesOf(rules, map.zones),
    roadMask: roadMaskOf(map),
    unitInfo: versusUnitInfo([doctrine[0].menu, doctrine[1].menu], catalogueBySide),
    popCaps: [doctrine[0].popCap, doctrine[1].popCap],
    // GH-1102: the Store specials, by entity id; absent in a room that fields none.
    ...(popExempt === undefined ? {} : { popExempt }),
    economy: {
      logisticsStart: [doctrine[0].logisticsStart, doctrine[1].logisticsStart],
      logisticsRatePerMin: [0, 0],
    },
  };
  const runtime = new MissionRuntime(sim, mission as MissionJson, ctx);
  // GH-1102: `popExempt` is still EMPTY here (the specials spawn after this runtime stands its camps), so neither
  // `start()` nor the camp-exit setup below may read `population()`; today neither does.
  runtime.start();
  // GH-976: an authored camp exit per END (the NW scan is not point-symmetric). Static setup data, out of hash().
  for (const end of ['friendly', 'hostile'] as const) {
    const camp = rules.ends[end].camp;
    if (camp.exit === undefined) continue;
    const st = sim.structureAt(camp.at[0], camp.at[1]);
    if (st < 0) throw new Error(`versus rules "${mapId}": no structure stands at the ${end} camp`);
    sim.setStructureExit(st, camp.exit[0], camp.exit[1]);
  }
  return { runtime, structureTypes: [...new Set(mission.structures.map((st) => st.type))] };
}

/** The field works a field-works room offers (the lead's ruling, 18 Nov 2026), in catalogue order: every buildable shipped
 *  structure that opens no production line, each with the count its price lets one purse buy (`FIELD_WORKS_LOGISTICS` over the
 *  cost, floored), so the purse is always what binds and never the count. The forward camp is held out: its line would build
 *  nothing, for a works room runs no production (HOLD FOR LEAD). */
export function versusFieldWorks(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, t] of Object.entries(structures as Record<string, { buildable?: { cost: { logistics: number } }; production?: unknown }>)) {
    if (t.buildable === undefined || t.production !== undefined) continue;
    const cost = t.buildable.cost.logistics;
    const n = cost > 0 ? (FIELD_WORKS_LOGISTICS - (FIELD_WORKS_LOGISTICS % cost)) / cost : 0;
    if (n > 0) out[id] = n;
  }
  return out;
}

/**
 * The runtime a field-works room plays (the lead's ruling, 18 Nov 2026): WORKS ONLY (`ctx.worksOnly`). Each side's purse
 * starts at `FIELD_WORKS_LOGISTICS` with no income; the offer is `versusFieldWorks()`; nothing else of the economy room
 * (no camp, menu, line, zone, cap or goal). Its works' types are what the mesh plan must load.
 */
function worksRuntime(sim: Sim, mapId: string, map: ParsedMap, typeOf: ReadonlyMap<string, number>): { runtime: MissionRuntime; structureTypes: string[] } {
  const fieldWorks = versusFieldWorks();
  const mission = {
    id: `versus_field_works_${mapId}`,
    map: { file: mapId },
    ledger: { requires: [], produces: [] },
    objectives: [],
    field_works: fieldWorks,
  };
  const ctx: MissionContext = {
    typeIdOf: (id) => {
      const t = typeOf.get(id);
      if (t === undefined) throw new Error(`versus works runtime references unknown unit ${id}`);
      return t;
    },
    markers: map.markers,
    zones: map.zones,
    // C-R4: every runtime is handed the map's roads (a works-only one never routes a convoy, so it reads none).
    roadMask: roadMaskOf(map),
    economy: { logisticsStart: [FIELD_WORKS_LOGISTICS, FIELD_WORKS_LOGISTICS], logisticsRatePerMin: [0, 0] },
    worksOnly: true,
  };
  const runtime = new MissionRuntime(sim, mission as unknown as MissionJson, ctx);
  runtime.start();
  return { runtime, structureTypes: Object.keys(fieldWorks) };
}

/**
 * The runtime a win-mode room plays (GH-976): the map's mode file (`data/versus/modes/<map>.json`) turned into
 * one primary objective per side, GOALS ONLY (`ctx.goalsOnly`): no camp menu, no purse, no income, no
 * production, and `checkEnd` never ends it -- `outcome.ts` reads `sideWon` and decides. Side `s` stands at
 * `endOfSide[s]`, so its camp (the `camp` mode) is that end's. Throws on a map with no such mode, which
 * `validate:data` and the lobby (a later phase) keep out of a room.
 */
function modeRuntime(
  sim: Sim,
  mapId: string,
  mode: WinMode,
  map: ParsedMap,
  typeOf: ReadonlyMap<string, number>,
  endOfSide: readonly [SpawnEnd, SpawnEnd],
  setup = false,
): { runtime: MissionRuntime; structureTypes: string[] } {
  const file = versusModes[mapId];
  if (file === undefined || file.modes[mode] === undefined) throw new Error(`buildMatchWorld: map "${mapId}" has no "${mode}" win mode`);
  const sideAt = (end: SpawnEnd): 0 | 1 => (endOfSide[0] === end ? 0 : 1);
  const { mission, zones } = versusModeMissionOf(file, mode, { friendly: sideAt('friendly'), hostile: sideAt('hostile') }, { setup });
  for (const name of Object.keys(zones)) {
    if (Object.hasOwn(map.zones, name)) throw new Error(`versus mode "${mapId}": zone "${name}" is already a zone of the map`);
  }
  const ctx: MissionContext = {
    typeIdOf: (id) => {
      const t = typeOf.get(id);
      if (t === undefined) throw new Error(`versus mode runtime references unknown unit ${id}`);
      return t;
    },
    markers: map.markers,
    zones: { ...map.zones, ...zones },
    goalsOnly: true,
    unitValueOf: unitCost,
  };
  const runtime = new MissionRuntime(sim, mission as unknown as MissionJson, ctx);
  runtime.start();
  // GH-976: an authored camp exit (the NW scan is not point-symmetric). Static setup data, out of hash().
  if (mode === 'camp') {
    for (const end of ['friendly', 'hostile'] as const) {
      const camp = file.camps?.[end];
      if (camp?.exit === undefined) continue;
      const st = sim.structureAt(camp.at[0], camp.at[1]);
      if (st < 0) throw new Error(`versus mode "${mapId}": no structure stands at the ${end} camp`);
      sim.setStructureExit(st, camp.exit[0], camp.exit[1]);
    }
  }
  return { runtime, structureTypes: [...new Set(mission.structures.map((st) => st.type))] };
}

/** Each SIDE's spawn end, from the seat that plays it: the end follows the
 *  SEAT (`endOfSeat`), the side follows the faction (LD1). A config whose two
 *  seats share a side (never a versus room's) keeps today's default. */
export function endsBySide(config: Pick<MatchConfig, 'seats'>): readonly [SpawnEnd, SpawnEnd] {
  const [a, b] = config.seats;
  if (a.side === b.side) return ['friendly', 'hostile'];
  const out: [SpawnEnd, SpawnEnd] = ['friendly', 'hostile'];
  out[a.side] = endOfSeat(a.seat);
  out[b.side] = endOfSeat(b.seat);
  return out;
}

/** GH-1102: the Store specials either side fields that `roster` lacks (the held ones), in
 *  `units` order: the types a room registers after the roster, and only when a seat brings one. */
function appendedSpecials(roster: readonly RosterUnit[], specialsBySide: readonly [readonly string[], readonly string[]]): RosterUnit[] {
  const inRoster = new Set(roster.map((u) => u.id));
  const fielded = new Set([...specialsBySide[0], ...specialsBySide[1]]);
  const all = units as Readonly<Record<string, RosterUnit>>;
  // GH-1946 (D11): a Store special registers without the tend job too, so a held medic special could never run it in a room.
  return STORE_SPECIAL_IDS.filter((id) => fielded.has(id) && !inRoster.has(id)).map((id) => withoutTend(all[id]));
}

/** Each SIDE's seat (index 0 is side 0), read by `side` and never by seat
 *  index, with `factionsBySide`'s own rule (a later seat on a side wins). */
function seatsBySide(config: MatchConfig): [SeatConfig | undefined, SeatConfig | undefined] {
  const out: [SeatConfig | undefined, SeatConfig | undefined] = [undefined, undefined];
  for (const s of config.seats) out[s.side] = s;
  return out;
}

/**
 * A seat's kit claim as the world reads it: `{}` unless the seat is a KDF
 * seat on `kit: 'brigade'`, otherwise the claim walked through the SHIPPED
 * roster rather than through its own keys -- every KDF id, every track that id
 * declares -- reading only own data properties, each leaf truncated and
 * clamped to that track's real tier count. A validated config admits a leaf
 * up to 16 and any key name; nothing of the claim reaches `upgradePrepass` but
 * what this returns, and both levels are null-prototype objects, so no own
 * `__proto__` key and no inherited name can be read as a tier. Zero tiers are
 * dropped, so two claims that field the same kit clean to the same object.
 */
export function seatKitTiers(seat: SeatConfig | undefined, roster: readonly RosterUnit[] = versusRoster()): Record<string, Record<string, number>> {
  const out = Object.create(null) as Record<string, Record<string, number>>;
  if (seat === undefined || seat.kit !== 'brigade' || seat.faction !== 'kdf') return out;
  const claim: unknown = seat.tiers;
  for (const u of roster) {
    const upgrades = (u as { upgrades?: Record<string, { tiers: readonly unknown[] }> }).upgrades;
    if (u.faction !== 'kdf' || upgrades === undefined) continue;
    const perType = ownValue(claim, u.id);
    if (perType === undefined) continue;
    const tracks = Object.create(null) as Record<string, number>;
    let any = false;
    for (const [track, declared] of Object.entries(upgrades)) {
      const raw = ownValue(perType, track);
      if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
      const tier = Math.min(Math.max(Math.trunc(raw), 0), declared.tiers.length);
      if (tier === 0) continue;
      tracks[track] = tier;
      any = true;
    }
    if (any) out[u.id] = tracks;
  }
  return out;
}

/**
 * GH-1384 slice 1's stand-in, which the CLOSED build keeps: branch 1 on each branched track the seat's CLEANED
 * tiers hold at the branched tier (the migration's legacy default, the lead's Q8), derived from the config alone,
 * so both machines compute the same table and a matched seat (`{}` tiers) fields none. While branching is closed
 * `applyUpgrades` reads a branched tier as its envelope whatever the pick, so this table changes no stat; it is
 * kept so the closed prepass is dev's to the argument. Since slice 2 the Garage's fork can buy branch 2, so an
 * OPEN build must not use this table (it would field a branch-2 owner's tier 3 as branch 1): it reads the seat's
 * own `picks` instead (`seatKitPicksOf`).
 */
export function seatKitPicks(tiers: Readonly<Record<string, Readonly<Record<string, number>>>>, roster: readonly RosterUnit[]): Record<string, Record<string, BranchPick>> {
  const out: Record<string, Record<string, BranchPick>> = {};
  for (const u of roster) {
    const owned = tiers[u.id];
    if (owned === undefined) continue;
    const unit = u as unknown as UpgradableUnit;
    for (const track of branchedTracks(unit)) {
      const len = unit.upgrades?.[track]?.tiers.length ?? 0;
      if (len > 0 && (owned[track] ?? 0) >= len) (out[u.id] ??= {})[track] = 1;
    }
  }
  return out;
}

/**
 * GH-1384: a seat's branch picks as the world reads them. CLOSED (`open` false, which is `BRANCHES_OPEN` unless a
 * test says otherwise): slice 1's stand-in (`seatKitPicks`), and the config's `picks` are never read. OPEN: the
 * seat's own `picks`, under the SAME rule as its tiers (`seatKitTiers`): `{}` unless the seat is a KDF seat on
 * `kit: 'brigade'` (the lead's Q10: a matched room carries neither), otherwise walked through the roster's
 * branched tracks rather than through the claim's keys, own data properties only, each leaf exactly 1 or 2, and
 * kept only where the seat's cleaned `tiers` hold that track at its LAST (branched) tier. A branched tier with no
 * pick is not applied (`applyUpgrades`), so it fields the tier below, as a config from before the picks does.
 */
export function seatKitPicksOf(
  seat: SeatConfig | undefined,
  tiers: Readonly<Record<string, Readonly<Record<string, number>>>>,
  roster: readonly RosterUnit[],
  open: boolean = BRANCHES_OPEN
): Record<string, Record<string, BranchPick>> {
  if (!open) return seatKitPicks(tiers, roster);
  const out = Object.create(null) as Record<string, Record<string, BranchPick>>;
  if (seat === undefined || seat.kit !== 'brigade' || seat.faction !== 'kdf') return out;
  const claim: unknown = seat.picks;
  for (const u of roster) {
    const owned = tiers[u.id];
    if (u.faction !== 'kdf' || owned === undefined) continue;
    const perType = ownValue(claim, u.id);
    if (perType === undefined) continue;
    const unit = u as unknown as UpgradableUnit;
    for (const track of branchedTracks(unit)) {
      const len = unit.upgrades?.[track]?.tiers.length ?? 0;
      const p = ownValue(perType, track);
      if ((p !== 1 && p !== 2) || len === 0 || owned[track] !== len) continue;
      (out[u.id] ??= Object.create(null) as Record<string, BranchPick>)[track] = p;
    }
  }
  return out;
}



/** `o[key]` when `o` is a plain object holding `key` as an OWN DATA property;
 *  never an inherited name, never a getter. */
function ownValue(o: unknown, key: string): unknown {
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return undefined;
  const d = Object.getOwnPropertyDescriptor(o, key);
  return d !== undefined && 'value' in d ? d.value : undefined;
}
