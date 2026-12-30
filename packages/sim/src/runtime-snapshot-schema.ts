import type { LengthRule, SnapshotClass, TypedCtor } from './snapshot-schema';

// The runtime snapshot schema (net sim snapshot, stage 2, Task 1): the ONE table that
// gives every own property of `MissionRuntime`, and of every object it owns, exactly one
// class and a shape. The runtime codec (Task 3) is walked off this table, and
// `runtime-snapshot-schema.test.ts` (with its tools twin for a versus economy room)
// reflects over live runtimes to prove it has no gap and no stale row.
//
// It is the stage-1 schema's sibling (`snapshot-schema.ts`, `SIM_SNAPSHOT_SCHEMA`): the
// same four classes, the same `typed`/`scalar` kinds, the same rule for a doubtful
// property. What a runtime adds is a graph: Maps and Sets of ids, arrays of records,
// records that point at each other, so the kind union grows `array`, `set`, `map`,
// `record`, `ref` and a few leaves. Nothing here encodes: this file only names.
//
// Order is the ENCODING order. It is APPEND-ONLY within a format version: it is the order
// the properties are created in `MissionRuntime` (constructor, then `start()`), as read off
// a live runtime of the golden economy replay (98 own properties, 2026-10-25).
//
// THE FOUR CLASSES (design 2026-10-25-net-sim-snapshot-design.md, 3.1), as they apply here:
//   state     changes during a match and is read later: encoded, written back.
//   config    what the constructor or `start()` derives from the mission, the context, the
//             map or the sim's own config, and NEVER writes after. `buildMatchWorld` (or
//             the replay's setup) rebuilds it, so the snapshot does not carry it.
//   derived   a pure function of state, too large to send: only the `FlowField` inside a
//             `corridorFields` entry. Rebuilt from its key and stamp.
//   scratch   overwritten, in full, before every read, in the same call. Each scratch row
//             carries its evidence in a comment, as `mission.ts` line numbers (the file at
//             this commit; `civilians.ts` for the one row that lives there).
//
// THE RULE FOR A DOUBTFUL PROPERTY IS `state`. A wrong `scratch` costs a desync; encoding
// a small array costs a few compressed bytes. So every CACHE the runtime keeps is `state`
// unless it is trivially overwritten before each read: the `seen*` mask copies,
// `terrainVersion`, `zoneRoutes`, the `rear*` words, `convoyRouteCache`, `corridorFields`,
// `corridorsDirty`, `zoneFrom*` and `ventXY` are all state, because a cache that is empty
// on one peer and warm on the other changes WHEN a route is recomputed (`recheck`), and
// `corridor` events fire on a cause that differs from the last one stored.
//
// A ROW'S CLASS applies to the field of an owned record wherever that record is reached
// through a `state` row. A record reached through a `config` row is not walked at all, so
// its row classes matter only where it is also reached through a `state` one (`LineItem`:
// `enemyMenu` is config, `queue` and `current` are state, so every `LineItem` row is state).
// A `config` row INSIDE a state record (`ProductionLine.anchor`, `ObjectiveState.def`) means
// the same thing as at the top: rebuilt by the world's own setup, compared by the witness,
// never written by the restore.
//
// ALIASING IS PART OF THE SHAPE. Several fields are not values but the same object another
// path holds (`ZoneIncomeState.route` IS an element of `zoneRoutes`; `cutSpan` IS the
// record's own `spanStore`; `HoldView.alive` IS a Sim column). Those are `ref` rows naming
// the target, and the test checks the identity on the live value. `RUNTIME_REF_RULES` (below
// the row sets) is the other half: for every object the runtime graph reaches by two or more
// paths it says which path OWNS the value (where the codec writes it) and how every other path
// addresses it (an index into the owner array, or the owner itself). An alias that crosses into
// `config`, into the mission or the context, or into a Sim column is legitimate only as
// `config`: it is rebuilt by the target's constructor, never encoded. The census in
// `runtime-snapshot-schema.test.ts` (and its tools twin) walks live runtimes, finds every such
// object, and fails on one with no rule and on a rule that no world ever exercised.

export type RuntimeClass = SnapshotClass;

/** How many elements a typed array or an array holds, as a function of the world it belongs to. */
export type RuntimeLength =
  | LengthRule
  /** `zoneCount * times` (the mission's income zones) */
  | { readonly zonesTimes: number }
  /** `riseCount * times` (the high-ground rises `start()` found) */
  | { readonly risesTimes: number }
  /** `ventsKnown * times` (the tunnel vents the runtime has copied) */
  | { readonly ventsTimes: number }
  /** `width * height` when the mission has income zones, else 0 (`zoneTiles`) */
  | 'zoneCells'
  /** `width * height` when the mission has income zones OR a live convoy, else 0 (`seen*`) */
  | 'heldCells';

/** What a `ref` row's value IS: the object it must be identical to, or the family it belongs to. */
export type RefTarget =
  /** the world's `Sim` */
  | 'sim'
  /** the `MissionJson` */
  | 'mission'
  /** the `MissionContext` */
  | 'ctx'
  /** `ctx.roadMask`, or null when the map has no roads */
  | 'ctx.roadMask'
  /** a column of the Sim (`sim.state.*` or a `sim.tn*` array): an alias that must stay the target's OWN */
  | 'sim.column'
  /** a getter or closure that reads through to the Sim or the runtime: rebuilt by the constructor */
  | 'view'
  /** an element of `mission.objectives` (`ObjectiveState.def`) */
  | 'mission.objective'
  /** an element of the runtime's `zoneRoutes` (`ZoneIncomeState.route`) */
  | 'zoneRoutes'
  /** the runtime's `convoyRouteCache` (`ConvoyRoute.route`) */
  | 'convoyRouteCache'
  /** the runtime's `convoySpanStore` (`ConvoyRoute.cutSpan`) */
  | 'convoySpanStore'
  /** the same record's own `spanStore` (`ZoneIncomeState.cutSpan`) */
  | 'spanStore'
  /** an element of the runtime's `worksOfferList` (`WorksEntry.offer`) */
  | 'worksOfferList';

/** The row sets of the objects a `MissionRuntime` owns. */
export type RowSetName =
  | 'ObjectiveState'
  | 'PatrolState'
  | 'CivilianFlight'
  | 'ZoneIncomeState'
  | 'ConvoyRoute'
  | 'ConvoyEntry'
  | 'CorridorField'
  | 'HoldView'
  | 'RouteSource'
  | 'TileScratch'
  | 'IncomeRead'
  | 'WorksEntry'
  | 'WorksOffer'
  | 'WorksCharge'
  | 'WorksStructure'
  | 'ProductionLine'
  | 'LineItem'
  | 'Rally';

interface Nullable {
  /** The value may be null (the row is still present as a property). */
  readonly nullable?: true;
}

export type RuntimeKind =
  /** An integer typed array of the given constructor and length rule. */
  | ({ readonly t: 'typed'; readonly ctor: TypedCtor; readonly len: RuntimeLength } & Nullable)
  /** An integer, or, with `bool`, a boolean: the two are NOT interchangeable (a restore refuses a 1 where a boolean belongs). */
  | { readonly t: 'scalar'; readonly bool?: true }
  /** Any finite number: a DISPLAY value (`incomeRead`), never on a `state` row. */
  | { readonly t: 'number' }
  /** A string; `values`, when given, is the closed set it can take. */
  | ({ readonly t: 'string'; readonly values?: readonly string[] } & Nullable)
  /** An array; `len` is the exact length when it is promised. */
  | ({ readonly t: 'array'; readonly of: RuntimeKind; readonly len?: RuntimeLength } & Nullable)
  /** A Set, in insertion order (which the codec must keep). */
  | ({ readonly t: 'set'; readonly of: RuntimeKind } & Nullable)
  /** A Map, in insertion order (which the codec must keep). */
  | ({ readonly t: 'map'; readonly key: RuntimeKind; readonly value: RuntimeKind } & Nullable)
  /** A plain record or a class instance, with its own row set. */
  | ({ readonly t: 'record'; readonly rows: RowSetName } & Nullable)
  /** An identity, not a value: the object `to` names. */
  | ({ readonly t: 'ref'; readonly to: RefTarget; readonly column?: string } & Nullable)
  /** A `FlowField`; its own rows are stage 1's `FLOWFIELD_SNAPSHOT_SCHEMA` (all derived). */
  | { readonly t: 'flowfield' }
  /** An opaque JSON record carried through and never inspected (a ledger roster entry). */
  | { readonly t: 'json' }
  /** An array of plain records, encoded in the JSON tail (S1's `aux`). */
  | { readonly t: 'aux' };

export interface RuntimeRow {
  readonly name: string;
  readonly cls: RuntimeClass;
  readonly kind: RuntimeKind;
  /** A top-level row that belongs to ONE kind of runtime only: `worksOnly` is a works-only runtime's (versus field works,
   *  `MissionContext.worksOnly`), `abduct` one whose mission has an `abduct` trigger (GH-1438 E8 pacing), `officer` one with
   *  an officer in its slot (`MissionContext.officer`, GH-298 S7), `surrender` one whose context turns surrender on
   *  (`MissionContext.surrender`, GH-18 B2). Elsewhere the row is   *  not written, not read and not folded into `runtimeSchemaDigest`, so a runtime of any other kind has the section and the
   *  digest it had before the row existed. */
  readonly when?: RuntimeWhen;
}

/** The kinds of runtime a `when` row can belong to (`RuntimeRow.when`). */
export type RuntimeWhen = 'worksOnly' | 'abduct' | 'officer' | 'surrender';

// --- kind builders ---------------------------------------------------------------------

function typed(ctor: TypedCtor, len: RuntimeLength, nullable?: true): RuntimeKind {
  return nullable ? { t: 'typed', ctor, len, nullable } : { t: 'typed', ctor, len };
}
const SCALAR: RuntimeKind = { t: 'scalar' };
const BOOL: RuntimeKind = { t: 'scalar', bool: true };
const NUMBER: RuntimeKind = { t: 'number' };
const JSON_: RuntimeKind = { t: 'json' };
const AUX: RuntimeKind = { t: 'aux' };
const FLOWFIELD: RuntimeKind = { t: 'flowfield' };
function str(values?: readonly string[], nullable?: true): RuntimeKind {
  const k: { t: 'string'; values?: readonly string[]; nullable?: true } = { t: 'string' };
  if (values !== undefined) k.values = values;
  if (nullable) k.nullable = true;
  return k as RuntimeKind;
}
function array(of: RuntimeKind, len?: RuntimeLength, nullable?: true): RuntimeKind {
  const k: { t: 'array'; of: RuntimeKind; len?: RuntimeLength; nullable?: true } = { t: 'array', of };
  if (len !== undefined) k.len = len;
  if (nullable) k.nullable = true;
  return k as RuntimeKind;
}
function set(of: RuntimeKind): RuntimeKind {
  return { t: 'set', of };
}
function map(key: RuntimeKind, value: RuntimeKind): RuntimeKind {
  return { t: 'map', key, value };
}
function record(rows: RowSetName, nullable?: true): RuntimeKind {
  return nullable ? { t: 'record', rows, nullable } : { t: 'record', rows };
}
function ref(to: RefTarget, nullable?: true): RuntimeKind {
  return nullable ? { t: 'ref', to, nullable } : { t: 'ref', to };
}
/** A Sim column (`sim.<column>`, e.g. `state.alive`, `tnAlive`, `blockedVehicle`): the identity is checked against that exact one. */
function simColumn(column: string): RuntimeKind {
  return { t: 'ref', to: 'sim.column', column };
}

const IDS: RuntimeKind = array(SCALAR);
const PAIR: RuntimeKind = array(SCALAR, { fixed: 2 });
const CUT_CAUSES = ['unreachable', 'interdicted', 'vent'] as const;
const OBJECTIVE_STATUSES = ['active', 'complete', 'failed'] as const;
const PAUSES = ['contested', 'unheld'] as const;
const RESULTS = ['ongoing', 'victory', 'defeat'] as const;

// --- the runtime ------------------------------------------------------------------------

export const RUNTIME_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  // The three constructor arguments. Never reassigned (1028-1030).
  { name: 'sim', cls: 'config', kind: ref('sim') },
  { name: 'mission', cls: 'config', kind: ref('mission') },
  { name: 'ctx', cls: 'config', kind: ref('ctx') },

  // One record per authored objective, in authored order, built in the constructor (1040);
  // `status`, `holdTicks` and `paused` are written by `stepObjectives` and `completeObjective`.
  { name: 'objectives', cls: 'state', kind: array(record('ObjectiveState')) },
  // Placement `group` / `tag` -> entity ids. Grown by `spawnPlacement`, which a wave, a
  // spawn / reinforce trigger and a production deploy all call at runtime (3288, 3293).
  { name: 'groups', cls: 'state', kind: map(str(), IDS) },
  { name: 'tags', cls: 'state', kind: map(str(), IDS) },
  // Pushed by `spawnPlacement` (3346) and SPLICED by `stepTriggers` (3864): state.
  { name: 'patrols', cls: 'state', kind: array(record('PatrolState')) },
  { name: 'playerIds', cls: 'state', kind: IDS },
  // config: assigned once, at the end of `start()` (2488); read by `startingCount` / `startingHome`.
  { name: 'startingIds', cls: 'config', kind: IDS },
  { name: 'enemyIds', cls: 'state', kind: IDS },
  // config: `start()` pushes the garrison once (2382); `stepTriggers` only reads it (3817, 3825).
  { name: 'enemyAtStart', cls: 'config', kind: IDS },
  // config: the only `spawnPlacement` call with side 2 is the civilians loop of `start()`
  // (2379), and a trigger, a wave and a production line spawn side 0 or 1 only.
  { name: 'civIds', cls: 'config', kind: IDS },
  { name: 'civFlight', cls: 'state', kind: record('CivilianFlight') },
  { name: 'zoneDeductedAt', cls: 'state', kind: map(str(), SCALAR) },
  // config, the four below: written only inside `start()` (razeTargets 2446, razeExempt 2447,
  // onLoan 2376, collapseTargets 2481) from the mission, the ctx and the map, and read-only after.
  { name: 'razeTargets', cls: 'config', kind: map(str(), IDS) },
  { name: 'razeExempt', cls: 'config', kind: set(SCALAR) },
  { name: 'onLoan', cls: 'config', kind: set(SCALAR) },
  { name: 'collapseTargets', cls: 'config', kind: map(str(), IDS) },
  { name: 'roeScoreValue', cls: 'state', kind: SCALAR },
  { name: 'roeFailed', cls: 'state', kind: BOOL },
  { name: 'roeGainTotal', cls: 'state', kind: SCALAR },
  { name: 'roeGainJudged', cls: 'state', kind: set(SCALAR) },
  { name: 'aimedAtWounded', cls: 'state', kind: set(SCALAR) },
  // GH-18 B2: prisoners a player round was aimed at (the -5's memory). Only a runtime with surrender on can fill it, so only
  // that one carries it: every versus room, free-play works runtime and earlier save keeps the digest it had before.
  { name: 'aimedAtPrisoner', cls: 'state', kind: set(SCALAR), when: 'surrender' },
  { name: 'promotedValue', cls: 'state', kind: SCALAR },
  { name: 'purse', cls: 'state', kind: typed('Int32Array', { fixed: 2 }) },
  { name: 'earnedUnits', cls: 'state', kind: typed('Int32Array', { fixed: 2 }) },
  { name: 'zoneEarnedUnits', cls: 'state', kind: typed('Int32Array', { fixed: 2 }) },

  // --- held ground (F2) ---
  // One record per income zone, in authored order, built in the constructor (1077).
  { name: 'incomeZoneList', cls: 'state', kind: array(record('ZoneIncomeState')) },
  // The record's own contents are state (route, cut, cutSpan); whether it exists is decided by
  // the mission (1099), which is why the row is nullable.
  { name: 'convoy', cls: 'state', kind: record('ConvoyRoute', true) },
  // The storage `ConvoyRoute.cutSpan` aliases (`spanOf(convoySpanStore)`, 2754).
  { name: 'convoySpanStore', cls: 'state', kind: PAIR },
  // config: assigned once in the constructor (1098) from `supply_entry`'s marker; never written after.
  { name: 'convoyEntry', cls: 'config', kind: record('ConvoyEntry', true) },
  { name: 'corridorsDirty', cls: 'state', kind: BOOL },
  // Keyed by goal tile; the field is `derived` and the stamp is the terrain version it was computed
  // over (`fieldFor`, 1142-1154). A field whose stamp is stale is recomputed whole before it is read.
  // THE MAP MUST BE RESTORED IN PLACE (`identity: 'in-place'`, RUNTIME_REF_RULES): the constructor's
  // `routeSource.fieldFor` closes over THIS Map object (`const fields = this.corridorFields`, 1132), so
  // a restore that assigns a fresh Map leaves the closure writing to a detached one and the runtime
  // reading an empty cache. Clear it and `set` the restored entries, in the snapshot's order.
  //
  // DECISION (Task 4): `state`, rebuilt on restore; NOT `derived` with an invalidate. The evidence:
  //  - Clearing the Map in a restored runtime is behaviourally NEUTRAL. Every `corridorRoute` call is inside `recheckCorridors`,
  //    whose first statement is `syncTerrain()` (2716), and `fieldFor` recomputes any entry whose stamp is not `terrainVersion`
  //    over the sim's masks, which at that moment ARE the runtime's copies. A current entry was computed over the copies of an
  //    earlier recheck and the version has not bumped since, so it equals a fresh compute at every read; that includes a site
  //    staked and cancelled inside one 20-tick window (the masks are back to the copies, the version never bumped).
  //  - The witness agrees (`snapshot-witness-runtime.test.ts`, "corridorFields: clearing it is behaviourally neutral"): with B's
  //    map cleared, the match hash (sim + runtime digest) stays equal for 200-250 ticks at cuts of the golden economy, the relief
  //    economy, the sink world and the sink world with its site cancelled inside the window (T = 5, 9). Only the ENCODINGS
  //    notice, because the keys, stamps and insertion order are `state`: that is what clearing costs a `state` row.
  //  - So `derived` + invalidate would be CORRECT today, and `state` costs a few bytes and one compute per entry at restore.
  //    It stays `state` because the rule for a doubtful property is `state`; because Task 3 found the neighbouring shape,
  //    a current entry LEFT UNCOMPUTED, diverges the fork (a zero field is read as it stands); and because a restore that
  //    computes over the SIM's masks at the snapshot tick is wrong inside a staking window while the bytes cannot tell
  //    (`runtime-snapshot.test.ts`, the mask-copy spec). Switch only with the neutrality spec still green and the snapshot's
  //    corridor keys and stamps dropped from the section in the same change.
  { name: 'corridorFields', cls: 'state', kind: map(SCALAR, record('CorridorField')) },
  { name: 'terrainVersion', cls: 'state', kind: SCALAR },
  // Copies of the three masks the routes were computed over, compared byte for byte at every
  // recheck (`syncTerrain`, 2801): a cache, so state.
  { name: 'seenVehicle', cls: 'state', kind: typed('Uint8Array', 'heldCells') },
  { name: 'seenBlocked', cls: 'state', kind: typed('Uint8Array', 'heldCells') },
  { name: 'seenElevation', cls: 'state', kind: typed('Uint8Array', 'heldCells') },
  { name: 'rearX', cls: 'state', kind: typed('Int32Array', { fixed: 2 }) },
  { name: 'rearY', cls: 'state', kind: typed('Int32Array', { fixed: 2 }) },
  { name: 'rearOk', cls: 'state', kind: typed('Uint8Array', { fixed: 2 }) },
  { name: 'rearAnchor', cls: 'state', kind: typed('Int32Array', { fixed: 2 }) },
  { name: 'rearVersion', cls: 'state', kind: typed('Int32Array', { fixed: 2 }) },
  { name: 'zoneFrom', cls: 'state', kind: typed('Int32Array', { zonesTimes: 1 }) },
  { name: 'zoneFromVersion', cls: 'state', kind: typed('Int32Array', { zonesTimes: 1 }) },
  // Two per zone (index 2 * zone + holder side); each slot null or the cached route. A zone's
  // `route` ref points into this array.
  { name: 'zoneRoutes', cls: 'state', kind: array(typed('Int32Array', 'any', true), { zonesTimes: 2 }) },
  { name: 'zoneRouteKey', cls: 'state', kind: typed('Int32Array', { zonesTimes: 8 }) },
  // The convoy's cached route; `ConvoyRoute.route` is this very array.
  { name: 'convoyRouteCache', cls: 'state', kind: typed('Int32Array', 'any', true) },
  { name: 'convoyRouteKey', cls: 'state', kind: typed('Int32Array', { fixed: 3 }) },
  // Vents copied once per route: 2 words each, grown by `syncVents` (2819) to exactly 2 * ventsKnown.
  { name: 'ventXY', cls: 'state', kind: typed('Int32Array', { ventsTimes: 2 }) },
  { name: 'ventsKnown', cls: 'state', kind: SCALAR },
  // scratch: the reused return pair of `holdView.ventAt`. Both words are written (1127-1128) and
  // the array is returned (1129) in the same call, before any caller reads it.
  { name: 'ventOut', cls: 'scratch', kind: PAIR },
  // config: built in the constructor from the zone rects and the map's size (1084), never written after.
  { name: 'zoneTiles', cls: 'config', kind: typed('Uint32Array', 'zoneCells') },
  // config: the same `rect` arrays the zone records hold (1083), in authored order.
  { name: 'zoneRects', cls: 'config', kind: array(array(SCALAR, { fixed: 4 })) },
  // scratch: `zoneStates` assigns out[k] for EVERY k in 0..rects.length-1 (income.ts 139-144) and
  // `stepIncome` calls it (2667) before reading out[k] (2671), in the same call; the array has
  // exactly zoneCount slots (1085).
  { name: 'zoneStateOut', cls: 'scratch', kind: typed('Int32Array', { zonesTimes: 1 }) },
  // config: the constructor's read-only slice of the sim (1106): columns aliased from `sim.state`,
  // getters and closures. Every member is rebuilt by the constructor over the target's own sim.
  { name: 'holdView', cls: 'config', kind: record('HoldView') },
  // config: the constructor's `RouteSource` (1135); its `fieldFor` closes over `corridorFields`.
  { name: 'routeSource', cls: 'config', kind: record('RouteSource') },
  // scratch: `corridorCut` writes span[0] and span[1] unconditionally at its top (corridor.ts 288-290)
  // and `spanOf` reads them (2908-2910) immediately after, at both call sites (2726 then 2727,
  // 2753 then 2754).
  { name: 'cutSpan', cls: 'scratch', kind: typed('Int32Array', { fixed: 2 }) },
  // scratch, both: `zoneStart` writes fromTile before returning true (2938-2939), and its caller reads
  // it only on that branch (2771); `zoneRoute` writes both before `corridorRoute` reads them
  // (2783-2787), and the convoy branch writes rearTile before its call (2745-2747).
  { name: 'fromTile', cls: 'scratch', kind: record('TileScratch') },
  { name: 'rearTile', cls: 'scratch', kind: record('TileScratch') },
  // scratch: the `incomePerMin` getter assigns base, zones and halvedBy (1201-1207) and returns the
  // object in the same call. The numbers are display values and may end in .5.
  { name: 'incomeRead', cls: 'scratch', kind: record('IncomeRead') },
  { name: 'intelValue', cls: 'state', kind: SCALAR },

  // --- field works (#277) ---
  // Resolved lazily by `works()` (1764) the first time anything reads it: null until then. The
  // entries are config-shaped (see WorksEntry) and the one mutable bit lives in `worksOfferList`.
  { name: 'worksList', cls: 'state', kind: array(record('WorksEntry'), undefined, true) },
  { name: 'worksOfferList', cls: 'state', kind: array(record('WorksOffer')) },
  { name: 'worksPending', cls: 'state', kind: array(record('WorksCharge')) },
  { name: 'worksSites', cls: 'state', kind: map(SCALAR, record('WorksCharge')) },
  { name: 'worksStructures', cls: 'state', kind: map(SCALAR, record('WorksStructure')) },
  // Versus field works (`ctx.worksOnly`): side 1's offers (built with `worksList`, in its order), its pending charges and its
  // sites. Side 0's are the rows above, unchanged; these exist on every runtime and are carried only by a works-only one.
  { name: 'worksOfferList1', cls: 'state', kind: array(record('WorksOffer')), when: 'worksOnly' },
  { name: 'worksPending1', cls: 'state', kind: array(record('WorksCharge')), when: 'worksOnly' },
  { name: 'worksSites1', cls: 'state', kind: map(SCALAR, record('WorksCharge')), when: 'worksOnly' },

  // --- production ---
  // GH-277 follow-on: the structure index of each line a completed production work (a forward camp) opened on
  // side 0, in the order opened. Created beside `lines`, and read by the restore BEFORE it, because those lines
  // are the TAIL of `lines[0]` and the target's setup built none of them.
  { name: 'appendedAnchors', cls: 'state', kind: IDS },
  // Versus field works (`ctx.worksOnly`): the same for side 1, the tail of `lines[1]`. Read by the restore before `lines` too.
  { name: 'appendedAnchors1', cls: 'state', kind: IDS, when: 'worksOnly' },
  // config: `buildLines` sets it once at the end of `start()` (side 0's authored lines: where the tail begins).
  { name: 'authoredLines0', cls: 'config', kind: SCALAR },
  // [side 0's lines, side 1's lines]. The lines built by `buildLines` in `start()` and their `side` / `anchor`
  // are fixed by the target's setup; queue, current, ticksLeft and rally are state. Side 0 may also carry
  // `appendedAnchors.length` more lines at its tail (`appendLine`), whose `anchor` the restore takes from that row.
  { name: 'lines', cls: 'state', kind: array(array(record('ProductionLine')), { fixed: 2 }) },
  // config: side 1's menu, priced once by `buildEnemyMenu` in `start()` (3065) and read-only after.
  { name: 'enemyMenu', cls: 'config', kind: array(record('LineItem')) },
  // state: pushed per side-1 line by `buildEnemyMenu` (3077) and MOVED by `stepEnemyBuy` (3105).
  { name: 'enemyLast', cls: 'state', kind: IDS },
  // config: the cheapest menu item, set once by `buildEnemyMenu` (3075) and read by `stepEnemyBuy` (3096).
  { name: 'enemyMinCost', cls: 'config', kind: SCALAR },
  // scratch: `firstRefusal` assigns false as its first statement (1427) and sets true at 1453; the only
  // reader (`popCapped`, 1489) calls `firstRefusal` first, in the same expression.
  { name: 'refusedByPopulation', cls: 'scratch', kind: BOOL },
  { name: 'identified', cls: 'state', kind: set(SCALAR) },
  // config: copied from the incoming ledger in the constructor (1047); read at 3306 and 4205, never written.
  { name: 'marked', cls: 'config', kind: set(str()) },
  { name: 'markedThisMission', cls: 'state', kind: set(str()) },
  { name: 'kills', cls: 'state', kind: map(SCALAR, SCALAR) },
  { name: 'woundedIn', cls: 'state', kind: map(SCALAR, SCALAR) },
  { name: 'rescuedBack', cls: 'state', kind: map(SCALAR, SCALAR) },
  { name: 'woundParentOf', cls: 'state', kind: map(SCALAR, SCALAR) },
  { name: 'contributed', cls: 'state', kind: set(SCALAR) },
  { name: 'paidIdentified', cls: 'state', kind: set(SCALAR) },
  // `intelEarned` events owed to the HUD between steps (`completeObjective`, 2044), drained by `step`.
  { name: 'pendingIntelEvents', cls: 'state', kind: AUX },

  // --- high ground (F1) ---
  // config, the two: assigned once, at the end of `start()`'s structure raising (2361-2362), and
  // read-only after ("a rise never appears or disappears mid-mission").
  { name: 'riseOf', cls: 'config', kind: typed('Int16Array', 'cells') },
  { name: 'riseCount', cls: 'config', kind: SCALAR },
  { name: 'riseHold', cls: 'state', kind: typed('Int32Array', { risesTimes: 1 }) },
  { name: 'risePaid', cls: 'state', kind: typed('Uint8Array', { risesTimes: 1 }) },
  // scratch: `stepHighGround` fills it with 0 (3684) before the first read in the same call (3696 on),
  // and returns before touching it when there are no rises (3680).
  { name: 'riseHolder', cls: 'scratch', kind: typed('Int32Array', { risesTimes: 1 }) },
  { name: 'spawnRise', cls: 'state', kind: typed('Int16Array', 'capacity') },
  { name: 'identifiedBy', cls: 'state', kind: map(SCALAR, SCALAR) },
  { name: 'routeFoundBy', cls: 'state', kind: map(SCALAR, SCALAR) },
  // The ledger's roster entries are opaque to the sim (the app adds `slot` and `enlisted`), so they
  // are `json`. The pool is SPLICED by a `from_ledger` placement (3239), at start or at runtime.
  { name: 'rosterPool', cls: 'state', kind: array(JSON_) },
  { name: 'entityRoster', cls: 'state', kind: map(SCALAR, JSON_) },
  { name: 'firedTriggers', cls: 'state', kind: array(BOOL) },
  { name: 'spawnedWaves', cls: 'state', kind: array(BOOL) },
  { name: 'firstContact', cls: 'state', kind: BOOL },
  { name: 'ended', cls: 'state', kind: BOOL },
  { name: 'externallyCompleted', cls: 'state', kind: array(str()) },
  { name: 'resultValue', cls: 'state', kind: str(RESULTS) },
  { name: 'withdrawnValue', cls: 'state', kind: BOOL },
  // GH-1438 E8 pacing: one word per trigger (the length `start()` builds, as `firedTriggers`), an abduct's escort state:
  // walking, off, or a halt or a walk-on with its tick. Written by `stepAbductPace` and `abductOrdered`, read next tick.
  // Every runtime HAS it; only one whose mission has an `abduct` trigger writes it, so only that one carries it: no shipped
  // mission authors an abduct, and every shipped mission's runtime digest stayed the one an earlier build wrote (65675699; 2496806230 since GH-3374's `tunnelsSeen`).
  { name: 'abductPace', cls: 'state', kind: array(SCALAR), when: 'abduct' },
  // GH-298 (officers S7): config, for `start()` alone writes it, from `ctx.officer`, which the target of a restore is built
  // with. Every runtime HAS it (empty); only one with an officer fielded folds it, so every shipped mission's runtime
  // digest stays the one an earlier build wrote, and an officer's save is refused by a world built without him.
  { name: 'officerIds', cls: 'config', kind: IDS, when: 'officer' },
  // GH-298 (officers S6): the fires officer's priority call: how many were made (the first is free), and when the next may be.
  { name: 'priorityCalls', cls: 'state', kind: SCALAR, when: 'officer' },
  { name: 'priorityReadyTick', cls: 'state', kind: SCALAR, when: 'officer' },
  // GH-3374: the counted collapse routes side 0 has identified at least once. In every runtime, so it moves the schema
  // digest: it is one of the rows that share save epoch 12.
  { name: 'tunnelsSeen', cls: 'state', kind: set(SCALAR) },
];

// --- the objects a runtime owns -------------------------------------------------------------

/** `ObjectiveState`: one per authored objective. */
export const OBJECTIVE_STATE_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  // config: the authored definition, an element of `mission.objectives` (1040).
  { name: 'def', cls: 'config', kind: ref('mission.objective') },
  { name: 'status', cls: 'state', kind: str(OBJECTIVE_STATUSES) },
  { name: 'holdTicks', cls: 'state', kind: SCALAR },
  { name: 'paused', cls: 'state', kind: str(PAUSES, true) },
  // GH-976 P2: the tick the objective completed on (-1 before), written beside `status` in `stepObjectives` and
  // `completeObjective`. A win-mode room's first-to-finish rule reads it.
  { name: 'completeTick', cls: 'state', kind: SCALAR },
];

/** `PatrolState`: a patrolling placement's beat. Created by `spawnPlacement`, spliced by a trigger. */
export const PATROL_STATE_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'id', cls: 'state', kind: SCALAR },
  { name: 'waypoints', cls: 'state', kind: array(array(SCALAR, { fixed: 2 })) },
  { name: 'idx', cls: 'state', kind: SCALAR },
];

/** `CivilianFlight` (civilians.ts): the two latches, the shepherd option, and the sort scratch. */
export const CIVILIAN_FLIGHT_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'fledSet', cls: 'state', kind: set(SCALAR) },
  { name: 'evacuatedSet', cls: 'state', kind: set(SCALAR) },
  // config: the constructor option, `missionShepherds(mission.objectives)` (mission.ts 1033), readonly.
  { name: 'shepherds', cls: 'config', kind: BOOL },
  // scratch: `foldSet` grows it (civilians.ts 102-105) and writes a[0..n) in its insertion loop
  // (108-115) before it hashes a[0..n) (117-118); it never reads a slot it has not written in the call.
  { name: 'scratch', cls: 'scratch', kind: typed('Int32Array', 'any') },
];

/** `ZoneIncomeState` (mission.ts 461): one income zone, updated in place. */
export const ZONE_INCOME_STATE_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  // config, the three: the constructor's parameter properties (1077), readonly. They come FIRST in the
  // object: TypeScript assigns a parameter property before the field initialisers run.
  { name: 'zone', cls: 'config', kind: str() },
  { name: 'rect', cls: 'config', kind: array(SCALAR, { fixed: 4 }) },
  { name: 'ratePerMin', cls: 'config', kind: SCALAR },
  { name: 'state', cls: 'state', kind: SCALAR },
  { name: 'holder', cls: 'state', kind: SCALAR },
  { name: 'cut', cls: 'state', kind: str(CUT_CAUSES, true) },
  // An element of the runtime's `zoneRoutes`, or null: the same array, not a copy.
  { name: 'route', cls: 'state', kind: ref('zoneRoutes', true) },
  // This record's own `spanStore`, or null.
  { name: 'cutSpan', cls: 'state', kind: ref('spanStore', true) },
  { name: 'spanStore', cls: 'state', kind: PAIR },
];

/** `ConvoyRoute`: the supply convoy's line, `route` and `cutSpan` reused storage. */
export const CONVOY_ROUTE_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'route', cls: 'state', kind: ref('convoyRouteCache', true) },
  { name: 'cut', cls: 'state', kind: str(CUT_CAUSES, true) },
  { name: 'cutSpan', cls: 'state', kind: ref('convoySpanStore', true) },
];

/** The convoy's entry tile (config; assigned once in the constructor). */
export const CONVOY_ENTRY_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'x', cls: 'config', kind: SCALAR },
  { name: 'y', cls: 'config', kind: SCALAR },
];

/** An entry of `corridorFields`: the field (derived) and the terrain version it was computed over. */
export const CORRIDOR_FIELD_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'field', cls: 'derived', kind: FLOWFIELD },
  { name: 'stamp', cls: 'state', kind: SCALAR },
];

/**
 * The read-only slice of the sim that `zoneStates` and `corridorCut` read (mission.ts 1106-1133).
 * Every member is config: either a Sim column ALIASED from `sim.state` / `sim.tn*` (it must stay the
 * target's own, the S1 lesson) or a getter / closure over the Sim or the runtime.
 */
export const HOLD_VIEW_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'entityCount', cls: 'config', kind: ref('view') },
  { name: 'alive', cls: 'config', kind: simColumn('state.alive') },
  { name: 'side', cls: 'config', kind: simColumn('state.side') },
  { name: 'posX', cls: 'config', kind: simColumn('state.posX') },
  { name: 'posY', cls: 'config', kind: simColumn('state.posY') },
  { name: 'tunnelIn', cls: 'config', kind: simColumn('state.tunnelIn') },
  { name: 'isAir', cls: 'config', kind: ref('view') },
  { name: 'isDown', cls: 'config', kind: ref('view') },
  { name: 'width', cls: 'config', kind: SCALAR },
  { name: 'tunnelCount', cls: 'config', kind: ref('view') },
  { name: 'tnAlive', cls: 'config', kind: simColumn('tnAlive') },
  { name: 'tnVentOpen', cls: 'config', kind: simColumn('tnVentOpen') },
  { name: 'tnDigger', cls: 'config', kind: simColumn('tnDigger') },
  { name: 'ventAt', cls: 'config', kind: ref('view') },
];

/** The `RouteSource` the runtime hands `corridorRoute` (mission.ts 1135-1153). All config. */
export const ROUTE_SOURCE_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'width', cls: 'config', kind: SCALAR },
  { name: 'height', cls: 'config', kind: SCALAR },
  // A getter over `sim.blockedVehicle`, the Sim's own vehicle mask (the same array as `blocked` until a boulder lands).
  { name: 'vehicleMask', cls: 'config', kind: simColumn('blockedVehicle') },
  { name: 'roadMask', cls: 'config', kind: ref('ctx.roadMask', true) },
  // A closure over `corridorFields` (1132): see that row. The census probes it (`probeClosures`).
  { name: 'fieldFor', cls: 'config', kind: ref('view') },
];

/** `fromTile` and `rearTile`: reused tile objects, written before every read (see the two rows). */
export const TILE_SCRATCH_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'x', cls: 'scratch', kind: SCALAR },
  { name: 'y', cls: 'scratch', kind: SCALAR },
];

/** `incomeRead`: refilled by the `incomePerMin` getter. */
export const INCOME_READ_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'base', cls: 'scratch', kind: NUMBER },
  { name: 'zones', cls: 'scratch', kind: NUMBER },
  { name: 'halvedBy', cls: 'scratch', kind: str(CUT_CAUSES, true) },
];

/**
 * `WorksEntry`: what the runtime holds for a listed field work. Built by `works()` the first time
 * anything reads it. `offer` is an element of `worksOfferList`; `structType` is resolved from the
 * mission and the sim's structure types, so the restore rebuilds both by calling `works()` and then
 * writes the offers' `left`.
 */
export const WORKS_ENTRY_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'offer', cls: 'config', kind: ref('worksOfferList') },
  { name: 'structType', cls: 'config', kind: SCALAR },
];

/** `WorksOffer`: the dock row. Only `left` changes (`requestConstruct`, `returnWorks`). */
export const WORKS_OFFER_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'typeId', cls: 'config', kind: str() },
  { name: 'name', cls: 'config', kind: str() },
  { name: 'max', cls: 'config', kind: SCALAR },
  { name: 'left', cls: 'state', kind: SCALAR },
  { name: 'logistics', cls: 'config', kind: SCALAR },
  { name: 'intel', cls: 'config', kind: SCALAR },
];

/** `WorksCharge`: a request charged and awaiting the sim's answer, or a site's payment. Created at runtime. */
export const WORKS_CHARGE_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'typeId', cls: 'state', kind: str() },
  { name: 'structType', cls: 'state', kind: SCALAR },
  { name: 'x', cls: 'state', kind: SCALAR },
  { name: 'y', cls: 'state', kind: SCALAR },
  { name: 'logistics', cls: 'state', kind: SCALAR },
  { name: 'intel', cls: 'state', kind: SCALAR },
];

/** A `worksStructures` value: a staked work, from the sim's `constructStaked`. */
export const WORKS_STRUCTURE_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'typeId', cls: 'state', kind: str() },
  { name: 'site', cls: 'state', kind: SCALAR },
  { name: 'done', cls: 'state', kind: BOOL },
];

/** `ProductionLine` (production.ts): one camp's serial line. */
export const PRODUCTION_LINE_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  // config, the two: `buildLines` creates every line in `start()` (3119, 3129) with these, readonly. An appended
  // line (`appendLine`) gets its `anchor` from `appendedAnchors`, which the restore plants first.
  { name: 'side', cls: 'config', kind: SCALAR },
  { name: 'anchor', cls: 'config', kind: SCALAR },
  { name: 'queue', cls: 'state', kind: array(record('LineItem')) },
  { name: 'current', cls: 'state', kind: record('LineItem', true) },
  { name: 'ticksLeft', cls: 'state', kind: SCALAR },
  { name: 'rally', cls: 'state', kind: record('Rally', true) },
];

/** `LineItem`: a priced item on a line. Reached through `queue` and `current` (state), so all state. */
export const LINE_ITEM_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'unit', cls: 'state', kind: str() },
  { name: 'logistics', cls: 'state', kind: SCALAR },
  { name: 'intel', cls: 'state', kind: SCALAR },
  { name: 'population', cls: 'state', kind: SCALAR },
  { name: 'buildTicks', cls: 'state', kind: SCALAR },
];

/** A line's rally point, Q16.16. */
export const RALLY_SNAPSHOT_SCHEMA: readonly RuntimeRow[] = [
  { name: 'x', cls: 'state', kind: SCALAR },
  { name: 'y', cls: 'state', kind: SCALAR },
];

// --- the reference rules ----------------------------------------------------------------------------

/**
 * One aliasing fact: the object reached at `path` is ALSO reached at `owner`, and the codec writes it
 * once, at the owner.
 *
 *   path      where the alias is held: a normalised schema path, `RowSet.row` with `[]` for an array
 *             element, `{}` for a Set member and `.get()` for a Map value (`MissionRuntime.rosterPool[]`).
 *   owner     where the value lives and is encoded: a schema path, or `'config'` when the other side is
 *             an object the runtime does not own (the Sim, the mission, the context) or one a
 *             constructor rebuilds. A `config` alias is never encoded.
 *   key       how `path` addresses the owner. `self`: it IS the owner (the whole array, an alias of the
 *             row). `index`: it is the element of the owner array at that position, so the codec writes
 *             an index (or null). `config`: BOTH sides are config (the row's class is `config`): the
 *             owner is rebuilt by the constructor and the alias is not written at all. `ctxIndex`: a
 *             STATE row whose values are objects the context owns (the ledger): the codec writes each
 *             value as its INDEX in the owner array (`owner`, spelt as the census spells a foreign path,
 *             `ctx.ledger.roster.surviving_units` for the ledger key of that name), and the restore
 *             re-links it to the rebuilt context's object at that index, so identity survives. It needs
 *             `into: 'ctx'`. `closure`: not an object path but a function capturing the owner (see
 *             `identity`).
 *   into      which side the other path is on: `sim`, `mission`, `ctx` (the three constructor
 *             arguments, matched by the root of the foreign path) or `runtime` (two config rows of the
 *             runtime itself). Required on `config` and `ctxIndex` rules; `sim` and `mission` only ever
 *             sit on config-class rows.
 *   identity  `'in-place'`: the owner container must keep its identity across a restore, because
 *             something captured it (Task 3 clears and refills it, never reassigns the property).
 *
 *   WHAT THE CENSUS CANNOT SEE. It matches rules on normalised paths. A `self` rule whose owner lives inside
 *   a record (`ZoneIncomeState.spanStore`) is also required to share the alias's concrete parent, so zone 1's
 *   `cutSpan` cannot be zone 0's `spanStore`. An `index` rule is NOT instance-checked: that `incomeZoneList[k]`
 *   holds the slot of ITS OWN zone is not proved by the census, and the Task 1 kind check (`refHolds`:
 *   "an element of `zoneRoutes`") only proves it is some element. The codec writing the real index is what
 *   preserves it, and Task 3's round trip is what proves that.
 */
export interface RefRule {
  readonly path: string;
  readonly owner: string;
  readonly key: 'self' | 'index' | 'config' | 'ctxIndex' | 'closure';
  readonly into?: 'sim' | 'mission' | 'ctx' | 'runtime';
  readonly identity?: 'in-place';
  readonly note: string;
}

const HOLD_VIEW_COLUMN = "a Sim column the constructor aliases (`const st = sim.state`, 1106-1133): it must stay the target's OWN";

/**
 * Every aliasing the runtime graph has, found by the census (a walk of live runtimes: the two economy
 * replays, the sink world and a versus economy room) and nothing else. A rule the census never uses is a
 * failure, so a stale rule cannot stay; an alias with no rule is a failure, so a new one cannot slip in.
 */
export const RUNTIME_REF_RULES: readonly RefRule[] = [
  // --- inside the runtime, state to state: the codec writes the owner and an address for the rest ---
  { path: 'ZoneIncomeState.route', owner: 'MissionRuntime.zoneRoutes', key: 'index', note: 'an element of `zoneRoutes` (slot 2 * zone + holder), or null: written as that index' },
  { path: 'ZoneIncomeState.cutSpan', owner: 'ZoneIncomeState.spanStore', key: 'self', note: 'this record\'s own `spanStore`, or null (`spanOf`, 2726)' },
  { path: 'ConvoyRoute.route', owner: 'MissionRuntime.convoyRouteCache', key: 'self', note: 'the very `convoyRouteCache` array, or null' },
  { path: 'ConvoyRoute.cutSpan', owner: 'MissionRuntime.convoySpanStore', key: 'self', note: 'the very `convoySpanStore` pair, or null (`spanOf`, 2754)' },
  { path: 'WorksEntry.offer', owner: 'MissionRuntime.worksOfferList', key: 'index', note: 'an element of `worksOfferList`, built together by `works()` (1764): rebuilt, then `left` written' },
  // --- a closure over a container: the container's identity is part of the shape ---
  {
    path: 'RouteSource.fieldFor',
    owner: 'MissionRuntime.corridorFields',
    key: 'closure',
    identity: 'in-place',
    note: '`const fields = this.corridorFields` (1132): fieldFor writes the entries it computes into THAT Map. Restore it in place.',
  },
  // --- config: rebuilt by the constructor over the target's own sim, mission and context ---
  { path: 'MissionRuntime.sim', owner: 'config', key: 'config', into: 'sim', note: 'the constructor argument' },
  { path: 'MissionRuntime.mission', owner: 'config', key: 'config', into: 'mission', note: 'the constructor argument' },
  { path: 'MissionRuntime.ctx', owner: 'config', key: 'config', into: 'ctx', note: 'the constructor argument' },
  { path: 'ObjectiveState.def', owner: 'config', key: 'config', into: 'mission', note: 'an element of `mission.objectives` (1040)' },
  { path: 'HoldView.alive', owner: 'config', key: 'config', into: 'sim', note: HOLD_VIEW_COLUMN },
  { path: 'HoldView.side', owner: 'config', key: 'config', into: 'sim', note: HOLD_VIEW_COLUMN },
  { path: 'HoldView.posX', owner: 'config', key: 'config', into: 'sim', note: HOLD_VIEW_COLUMN },
  { path: 'HoldView.posY', owner: 'config', key: 'config', into: 'sim', note: HOLD_VIEW_COLUMN },
  { path: 'HoldView.tunnelIn', owner: 'config', key: 'config', into: 'sim', note: HOLD_VIEW_COLUMN },
  { path: 'HoldView.tnAlive', owner: 'config', key: 'config', into: 'sim', note: HOLD_VIEW_COLUMN },
  { path: 'HoldView.tnVentOpen', owner: 'config', key: 'config', into: 'sim', note: HOLD_VIEW_COLUMN },
  { path: 'HoldView.tnDigger', owner: 'config', key: 'config', into: 'sim', note: HOLD_VIEW_COLUMN },
  { path: 'RouteSource.vehicleMask', owner: 'config', key: 'config', into: 'sim', note: 'a getter over `sim.blockedVehicle`: the same array as `sim.blocked` until a boulder lands' },
  { path: 'RouteSource.roadMask', owner: 'config', key: 'config', into: 'ctx', note: '`ctx.roadMask`, or null (1141)' },
  { path: 'MissionRuntime.zoneRects[]', owner: 'config', key: 'config', into: 'runtime', note: 'each is the `rect` of the zone record at the same index (1083)' },
  { path: 'ZoneIncomeState.rect', owner: 'config', key: 'config', into: 'runtime', note: 'also held by `zoneRects[k]`' },
  // --- STATE that points into the ledger: encoded as an index into the ledger array, re-linked on restore ---
  // Both rows are state (the pool is spliced at 3239, the map grows at 3281), so they are written; what they
  // hold is an object of `ctx` (config), which the runtime only reads (4110) and copies (4131, 4111-4123): no
  // assignment to an entry anywhere in mission.ts, and `rosterEntryOf` hands it out as Readonly. A pool is a
  // shallow copy of the ledger list (1044) that is only ever spliced, so every value is an element of that list.
  {
    path: 'MissionRuntime.rosterPool[]',
    owner: 'ctx.ledger.roster.surviving_units',
    key: 'ctxIndex',
    into: 'ctx',
    note: 'each pool entry IS an element of `ctx.ledger[\'roster.surviving_units\']`: write its index in that array (identity is by object, so the index is of that very element), re-link to the rebuilt ctx\'s element on restore',
  },
  {
    path: 'MissionRuntime.entityRoster.get()',
    owner: 'ctx.ledger.roster.surviving_units',
    key: 'ctxIndex',
    into: 'ctx',
    note: 'an entry a `from_ledger` placement drew out of the pool (3239, 3281): the same ledger element; write its index, re-link on restore',
  },
];

/** Every owned record's row set, by name. */
export const RUNTIME_ROW_SETS: Readonly<Record<RowSetName, readonly RuntimeRow[]>> = {
  ObjectiveState: OBJECTIVE_STATE_SNAPSHOT_SCHEMA,
  PatrolState: PATROL_STATE_SNAPSHOT_SCHEMA,
  CivilianFlight: CIVILIAN_FLIGHT_SNAPSHOT_SCHEMA,
  ZoneIncomeState: ZONE_INCOME_STATE_SNAPSHOT_SCHEMA,
  ConvoyRoute: CONVOY_ROUTE_SNAPSHOT_SCHEMA,
  ConvoyEntry: CONVOY_ENTRY_SNAPSHOT_SCHEMA,
  CorridorField: CORRIDOR_FIELD_SNAPSHOT_SCHEMA,
  HoldView: HOLD_VIEW_SNAPSHOT_SCHEMA,
  RouteSource: ROUTE_SOURCE_SNAPSHOT_SCHEMA,
  TileScratch: TILE_SCRATCH_SNAPSHOT_SCHEMA,
  IncomeRead: INCOME_READ_SNAPSHOT_SCHEMA,
  WorksEntry: WORKS_ENTRY_SNAPSHOT_SCHEMA,
  WorksOffer: WORKS_OFFER_SNAPSHOT_SCHEMA,
  WorksCharge: WORKS_CHARGE_SNAPSHOT_SCHEMA,
  WorksStructure: WORKS_STRUCTURE_SNAPSHOT_SCHEMA,
  ProductionLine: PRODUCTION_LINE_SNAPSHOT_SCHEMA,
  LineItem: LINE_ITEM_SNAPSHOT_SCHEMA,
  Rally: RALLY_SNAPSHOT_SCHEMA,
};

/** The rows of one class, in schema (encoding) order. */
export function runtimeRowsOf(cls: RuntimeClass, schema: readonly RuntimeRow[] = RUNTIME_SNAPSHOT_SCHEMA): RuntimeRow[] {
  return schema.filter((r) => r.cls === cls);
}
