import { applyTerrain, flagBlockOf, formations, parseMap, structures, roadMaskOf, setupLineOf, setupRegionOf, SETUP_KIT_PIECES, units, versusCapacityOf, versusMissionOf, versusModeMissionOf, versusModes, versusRules, versusTunnelsOf, versusZonesOf, type MapJson, type ParsedMap, type SetupKitPiece } from '@lions/data';
import { maps } from '@lions/data/content';
import { FIELD_WORKS_LOGISTICS, economyRoom, endOfSeat, fieldWorksRoom, flagSetupRoom, missileStockRoom, seatRules, type Faction, type MatchConfig, type SeatConfig, type SpawnEnd, type WinMode } from '@lions/net';
import type { ResolvedDoctrine } from '@lions/data';
import { MissionRuntime, Sim, type MissionContext, type MissionEvent, type MissionJson, type SimEvent, type TunnelRouteJson } from '@lions/sim';
import { standMapStructures } from '../map-sim';
import type { SandboxAnchors } from '../sandbox-anchors';
import { versusAnchors } from './versus-seats';
import { upgradePrepass, type UpgradePrepass } from '../upgrade-prepass';
import { doctrinePrepass, NO_PICKS, type DoctrinePicks } from '../doctrine-prepass';
import { factionsBySide, versusSpawns, type ForceSwap } from './versus-force';
import { roomReserved } from './versus-reserved';
import { versusRoster, withoutMissileStock, withoutSupply, withoutTend } from './versus-roster';
import { offlineSpecialsBySide } from './offline-specials';
import { offlineSwapsBySide } from './offline-swaps';
import { offlineMedicBySide } from './offline-medic';
import { breachOpenIn } from './versus-breach';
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
  /** Each SIDE's id -> sim type index. GH-2045: both sides run the standard kit, so side 1's holds the same indices as side 0's
   *  (a copy of the map, not the same object). */
  typeOfBySide: readonly [Map<string, number>, Map<string, number>];
  /** Each SIDE's prepass over the whole roster, with no bought tier and no pick on either side (GH-2045: the standard kit
   *  only), so the two are equal. */
  kitBySide: readonly [UpgradePrepass<RosterUnit>, UpgradePrepass<RosterUnit>];
  /** GH-2362: the Store specials each SIDE may build (`offlineSpecialsBySide`): the human KDF seat's owned ones in an offline
   *  economy match against the computer, on that side's menu after its doctrine's own. `[[], []]` in every room. */
  specialsBySide: readonly [readonly string[], readonly string[]];
  /** GH-3349: the swaps each SIDE's placed force was built with (`offlineSwapsBySide`), special and the unit it replaced: an offline
   *  match against the computer that has no camp. `[[], []]` in every room and in every match with a camp. */
  swapsBySide: readonly [readonly ForceSwap[], readonly ForceSwap[]];
  /** GH-3508: whether each SIDE's placed force has a medic team on top (`offlineMedicBySide`): the KDF seats of an offline match
   *  against the computer. `[false, false]` in every room. */
  medicBySide: readonly [boolean, boolean];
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
  /** Entity ids each side spawned with, by side: its placed force. */
  bySide: [number[], number[]];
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
 * browser's prepass registers (the base ladder alone: GH-2045, every room is
 * a standard-kit room; GH-2362: an offline skirmish against the computer appends
 * the human's owned Store specials after it), the anchors, then the two forces, each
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
  // GH-3031 slice 2: a room's sim takes the player's breach only where the gate says so (closed: `VERSUS_BREACH_OPEN`). The third
  // belt under the sender's drop and the receiver's gate: a breach handed straight to this sim is refused whole.
  const sim = new Sim({ seed: config.seed, width: map.width, height: map.height, capacity, humanHeld: seatRules(config).humanHeld, breach: breachOpenIn(config.mode) });
  applyTerrain(map, sim);
  // GH-1896 (the lead's ruling of 30 Nov 2026): an annihilation room ends a side that has had only aircraft alive for the grace. A win-mode room
  // plays its goal and never switches this on; a mission is built elsewhere and never does either.
  if (config.winMode === undefined) sim.setAirOnlyRule(AIR_ONLY_GRACE_TICKS);
  // GH-3283: missiles are without limit unless the config opens the stock, so neither the units below nor these buildings carry one or refill one.
  const missileStock = missileStockRoom(config);
  const structTypes = standMapStructures(sim, map, economy, missileStock ? undefined : withoutSupply);

  // Positional: entry r IS the sim's route index, so assert it (see main.ts).
  const tunnelRoutes = map.tunnels.map(tunnelRouteOf);
  for (let i = 0; i < tunnelRoutes.length; i++) {
    const got = sim.addTunnel(tunnelRoutes[i]);
    if (got !== i) throw new Error(`tunnel "${tunnelRoutes[i].id}" registered as route ${got}, expected ${i}`);
  }

  // GH-2045: every seat of a ROOM fields the standard kit, so both sides register exactly the roster (`versusRoster()`: the shipped
  // units minus `VERSUS_HELD_UNITS`) and nothing else. There is no bought tier and no branch pick to read from the config.
  // GH-2362: an offline match against the computer adds the human KDF seat's owned Store specials (`offlineSpecialsBySide`, the
  // room guard: `[[], []]` for every room). A held one is APPENDED after the roster, so every type index a room has is unchanged.
  const specialsBySide = offlineSpecialsBySide(config);
  // GH-3349: where the match has no camp, a Store special stands in a standard unit's place instead (`offlineSwapsBySide`, which
  // throws on a config it refuses; `[[], []]` for every room). Its type is registered the same way: appended, so no index moves.
  const swapsBySide = offlineSwapsBySide(config);
  const swapped = swapsBySide[0].length + swapsBySide[1].length > 0;
  const fieldedBySide = swapped ? [[...specialsBySide[0], ...swapsBySide[0].map(([special]) => special)], [...specialsBySide[1], ...swapsBySide[1].map(([special]) => special)]] as const : specialsBySide;
  const baseRoster: readonly RosterUnit[] = withSpecials(versusRoster(missileStock), fieldedBySide, missileStock);
  // GH-1383 slice 2: the doctrine FIRST (a pick's prices), the kit second. With no pick `registered` and both catalogues ARE
  // `baseRoster`, by reference, so every type below is the unit it always was.
  const prepassed = doctrinePrepass(baseRoster, factions, picks);
  // GH-2362: the specials join their side's menu after the doctrine's own (a no-op, by reference, for a side with none).
  const doctrinal = { ...prepassed, doctrineBySide: [menuWith(prepassed.doctrineBySide[0], specialsBySide[0]), menuWith(prepassed.doctrineBySide[1], specialsBySide[1])] as const };
  const roster: readonly RosterUnit[] = doctrinal.registered;
  const seats = seatsBySide(config);
  const kit = upgradePrepass(roster, {}, {});
  const kitBySide = [kit, kit] as const;
  const typeOf = new Map<string, number>();
  for (let k = 0; k < roster.length; k++) typeOf.set(roster[k].id, sim.addUnitType(localizedUnit(kitBySide[0].registered[k])));
  const typeOf1 = new Map(typeOf);
  const typeOfBySide = [typeOf, typeOf1] as const;
  // GH-859 P1a: the combat formations, in `formations`' own order -- a group row's type is an INDEX into
  // this table, so the ORDER is match content (`content-digest.ts` hashes the array in this order).
  // Config, not state: it moves no hash until a formation is ordered.
  for (const f of formations) sim.addFormationType(f);

  const anchors = versusAnchors(mapJson);
  // GH-1389: a computer level's stated force handicap is the seat's own `withhold`, read here and nowhere else: the sim
  // only ever sees the units that were spawned. No seat carries one outside an offline match against a level.
  // GH-3508: the medic an offline match's config gives a KDF seat; no room's config can.
  const medicBySide = offlineMedicBySide(config);
  const { bySide } = versusSpawns(sim, typeOfBySide, anchors, factions, endOfSide, [seats[0]?.withhold, seats[1]?.withhold], roomReserved(map, factions), swapsBySide, medicBySide);
  // The runtime comes AFTER both forces, so every entity id a mirror room
  // spawned, and so every mirror byte, is what it was; a mirror builds none.
  // GH-976: a win-mode room (never an economy room, `economyRoom`) plays a goals-only runtime instead.
  // Versus field works: a works-only runtime, built where the others are (after both forces), standing nothing and spawning
  // nobody, so every entity id and structure is what the same room without it has.
  const works = fieldWorksRoom(config);
  const built = economy
    ? economyRuntime(sim, config.map, map, typeOf, doctrinal.doctrineBySide, doctrinal.catalogueBySide, endOfSide, tunnelRoutes)
    : config.winMode !== undefined ? modeRuntime(sim, config.map, config.winMode, map, typeOf, endOfSide, flagSetupRoom(config))
    : works ? worksRuntime(sim, config.map, map, typeOf) : null;
  const runtime = built?.runtime ?? null;
  const structureTypes = built?.structureTypes ?? [];
  // GH-976 v2: the set-up, after the forces and the runtime and before any tick. A restored world is built through this same path, so
  // the region and the kit's type indices (config, not state) are what the source had. A v1 flag room takes none of it.
  const setup = flagSetupRoom(config) ? beginMatchSetup(sim, config.map, map, anchors, endOfSide, structTypes) : null;
  return { sim, typeOf, typeOfBySide, kitBySide, specialsBySide, swapsBySide, medicBySide, doctrineBySide: doctrinal.doctrineBySide, catalogueBySide: doctrinal.catalogueBySide, mapJson, map, anchors, factions, endOfSide, bySide, runtime, winMode: config.winMode ?? null, fieldWorks: works, campWipe: config.winMode === 'camp' && versusModes[config.map]?.modes.camp?.wipe === 'after_camp' ? 'after_camp' : 'ends', structureTypes, setup };
}

/** GH-2362: `roster` with each Store special either side fields that it lacks (the held ones, `VERSUS_HELD_UNITS`) appended, in
 *  `units` order (`specialsBySide` already is), through `withoutTend` and, unless `missileStock`, `withoutMissileStock` (GH-3283), as every versus type is. `roster` ITSELF when none is
 *  appended, so a room registers exactly the array it always did. */
function withSpecials(roster: readonly RosterUnit[], specialsBySide: readonly [readonly string[], readonly string[]], missileStock: boolean): readonly RosterUnit[] {
  const fielded = new Set([...specialsBySide[0], ...specialsBySide[1]]);
  if (fielded.size === 0) return roster;
  const inRoster = new Set(roster.map((u) => u.id));
  const all = units as Readonly<Record<string, RosterUnit>>;
  const appended = Object.keys(units)
    .filter((id) => fielded.has(id) && !inRoster.has(id))
    .map((id) => withoutTend(all[id]))
    .map((u) => (missileStock ? u : withoutMissileStock(u)));
  return appended.length === 0 ? roster : [...roster, ...appended];
}

/** GH-2362: `doctrine` with `specials` appended to its menu, each once and in the order given; `doctrine` ITSELF, by reference, when
 *  that adds nothing, so a side with no special holds its faction's resolved doctrine as before. */
function menuWith(doctrine: ResolvedDoctrine, specials: readonly string[]): ResolvedDoctrine {
  const added = specials.filter((id) => !doctrine.menu.includes(id));
  return added.length === 0 ? doctrine : { ...doctrine, menu: [...doctrine.menu, ...added] };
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
    economy: {
      logisticsStart: [doctrine[0].logisticsStart, doctrine[1].logisticsStart],
      logisticsRatePerMin: [0, 0],
    },
  };
  const runtime = new MissionRuntime(sim, mission as MissionJson, ctx);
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
 *  structure that opens no production line and is not per-tile (no barriers, 20 Dec), each with the count its price lets one purse buy (`FIELD_WORKS_LOGISTICS` over the
 *  cost, floored), so the purse is always what binds and never the count. The forward camp is held out: its line would build
 *  nothing, for a works room runs no production (HOLD FOR LEAD). */
export function versusFieldWorks(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, t] of Object.entries(structures as Record<string, { buildable?: { cost: { logistics: number } }; production?: unknown; per_tile?: boolean }>)) {
    if (t.buildable === undefined || t.production !== undefined) continue;
    // GH-73 (B3): no barrier in a field-works room (the lead's ruling, 20 Dec): a per-tile type (sandbags, HESCO, a T-wall,
    // the post) stays out, or each seat would be offered `floor(1000 / cost)` tiles of it and side 1's offer is hashed.
    if (t.per_tile === true) continue;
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

/** Each SIDE's seat (index 0 is side 0), read by `side` and never by seat
 *  index, with `factionsBySide`'s own rule (a later seat on a side wins). */
function seatsBySide(config: MatchConfig): [SeatConfig | undefined, SeatConfig | undefined] {
  const out: [SeatConfig | undefined, SeatConfig | undefined] = [undefined, undefined];
  for (const s of config.seats) out[s.side] = s;
  return out;
}
