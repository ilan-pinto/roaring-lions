import { MAX_DEVICES } from './devices';
import { FORMATION_ROWS, MAX_EVAC_POINTS, MAX_PATROL_WAYPOINTS, MAX_SEAL_ANCHORS, MAX_SITES } from './tuning';

// The snapshot schema (net sim snapshot, stage 1, Task 2): the ONE table that
// gives every own property of `Sim` exactly one class and a shape. The encoder
// (Task 3) is walked off this table, and `snapshot-schema.test.ts` reflects
// over live worlds to prove it has no gap and no stale row.
//
// Order is the ENCODING order. It is APPEND-ONLY within a format version: a
// reorder or an insertion changes every snapshot already written. It is the
// order the properties are created in `Sim`, as measured at f946bb16 (239).
//
// The four classes (design 2026-10-25-net-sim-snapshot-design.md, 3.1):
//   state     changes during a match and is read later: encoded, written back.
//   config    fixed by the match config at boot: rebuilt by `buildMatchWorld`.
//   derived   a pure function of state, too large to send: the flow-field
//             pool's contents only, rebuilt by Task 4.
//   scratch   overwritten before any read, every use: left at the fresh value.
// The command and runtime queues are `state` (aux rows): `MissionRuntime.step`
// queues a rally order AFTER the tick, so some frame boundaries of a runtime
// world hold queued commands, and a snapshot cut there has to carry them.
//
// THE RULE FOR A DOUBTFUL PROPERTY IS `state`. A wrong `scratch` or `derived`
// costs a desync; encoding a small array costs a few compressed bytes. Two hash
// comments are known to mislead: `trail` ("derived from tnProgress") is read by
// `trailStrengthFor` and diverged within 20 ticks when poisoned, and
// `stProducesFor` is unhashed yet feeds the runtime's income routes.
//
// `blockedVehicleMask` is the SAME ARRAY as `blocked` while a map has no
// boulders (see its declaration in sim.ts). The encoder must not assume the two
// are distinct arrays.

export type SnapshotClass = 'state' | 'config' | 'derived' | 'scratch';

export type TypedCtor =
  | 'Int8Array'
  | 'Uint8Array'
  | 'Int16Array'
  | 'Uint16Array'
  | 'Int32Array'
  | 'Uint32Array';

/** How long a typed array is, as a function of the world it belongs to. */
export type LengthRule =
  /** `capacity` */
  | 'capacity'
  /** `capacityTimes: k` means `capacity * k` */
  | { readonly capacityTimes: number }
  /** `width * height` */
  | 'cells'
  /** a literal, independent of the world (a sim-internal MAX_* constant) */
  | { readonly fixed: number }
  /** resized at runtime (`fieldLive`, scratch): no length is promised */
  | 'any';

/** What an `object` row holds, so the test can tell a queue from a view. */
export type ObjectShape = 'array' | 'record' | 'flowfield';

export type SnapshotKind =
  /** An integer typed array of the given constructor and length rule. */
  | { readonly t: 'typed'; readonly ctor: TypedCtor; readonly len: LengthRule }
  /** A number (always an integer here) or a boolean. */
  | { readonly t: 'scalar' }
  /** The `Rng` object: its own rows are `RNG_SNAPSHOT_SCHEMA`. */
  | { readonly t: 'rng' }
  /** An array of plain records, encoded in the JSON tail by a per-kind encoder. */
  | { readonly t: 'aux' }
  /** The flow-field pool (Task 4): a parallel array/Map indexed by pool slot. */
  | { readonly t: 'pool' }
  /** Config, derived or scratch objects the snapshot never walks. */
  | { readonly t: 'object'; readonly shape: ObjectShape };

export interface SnapshotRow {
  readonly name: string;
  readonly cls: SnapshotClass;
  readonly kind: SnapshotKind;
}

function typed(ctor: TypedCtor, len: LengthRule): SnapshotKind {
  return { t: 'typed', ctor, len };
}
function obj(shape: ObjectShape): SnapshotKind {
  return { t: 'object', shape };
}
const SCALAR: SnapshotKind = { t: 'scalar' };
const RNG: SnapshotKind = { t: 'rng' };
const AUX: SnapshotKind = { t: 'aux' };
const POOL: SnapshotKind = { t: 'pool' };

export const SIM_SNAPSHOT_SCHEMA: readonly SnapshotRow[] = [
  { name: 'width', cls: 'config', kind: SCALAR },
  { name: 'height', cls: 'config', kind: SCALAR },
  { name: 'capacity', cls: 'config', kind: SCALAR },
  { name: 'tickCount', cls: 'state', kind: SCALAR },
  { name: 'unitTypes', cls: 'config', kind: obj('array') },
  { name: 'rng', cls: 'state', kind: RNG },
  { name: 'blocked', cls: 'state', kind: typed('Uint8Array', 'cells') },
  { name: 'boulder', cls: 'config', kind: typed('Uint8Array', 'cells') },
  { name: 'blockedVehicleMask', cls: 'state', kind: typed('Uint8Array', 'cells') },
  { name: 'hasBoulders', cls: 'config', kind: SCALAR },
  { name: 'cover', cls: 'state', kind: typed('Uint8Array', 'cells') },
  { name: 'elevation', cls: 'state', kind: typed('Uint8Array', 'cells') },
  { name: 'smoke', cls: 'state', kind: typed('Uint8Array', 'cells') },
  { name: 'count', cls: 'state', kind: SCALAR },
  { name: 'alive', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'removed', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'side', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'typeIdx', cls: 'state', kind: typed('Uint16Array', 'capacity') },
  { name: 'posX', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'posY', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'facing', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'hp', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'suppression', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'suppFromX', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'suppFromY', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'suppFromSet', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'moving', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'attackMove', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'sweepOrder', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'goalX', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'goalY', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'fieldRef', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'cooldown', cls: 'state', kind: typed('Int32Array', { capacityTimes: 2 }) },
  { name: 'beamTgt', cls: 'state', kind: typed('Int32Array', { capacityTimes: 2 }) },
  { name: 'beamDwell', cls: 'state', kind: typed('Int32Array', { capacityTimes: 2 }) },
  { name: 'beamHeat', cls: 'state', kind: typed('Int32Array', { capacityTimes: 2 }) },
  { name: 'beamAt', cls: 'state', kind: typed('Int32Array', { capacityTimes: 2 }) },
  { name: 'beamLock', cls: 'state', kind: typed('Int32Array', { capacityTimes: 2 }) },
  { name: 'beamLive', cls: 'state', kind: SCALAR },
  { name: 'lastFired', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'engaging', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'curTarget', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'focusTarget', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'focusLost', cls: 'state', kind: typed('Uint16Array', 'capacity') },
  { name: 'airState', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'airTimer', cls: 'state', kind: typed('Uint16Array', 'capacity') },
  { name: 'airWant', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'airLive', cls: 'state', kind: SCALAR },
  { name: 'figuresUp', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'scars', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'woundParent', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'woundBy', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'woundState', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'bleedTicks', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'woundTimer', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'medState', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'medTarget', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'medTimer', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'speedMul', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'admittedAt', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'woundedAlive', cls: 'state', kind: typed('Int32Array', { fixed: 3 }) },
  { name: 'evacX', cls: 'state', kind: typed('Int32Array', { fixed: MAX_EVAC_POINTS }) },
  { name: 'evacY', cls: 'state', kind: typed('Int32Array', { fixed: MAX_EVAC_POINTS }) },
  { name: 'evacSide', cls: 'state', kind: typed('Int32Array', { fixed: MAX_EVAC_POINTS }) },
  { name: 'evacCount', cls: 'state', kind: SCALAR },
  { name: 'aidPosts', cls: 'state', kind: SCALAR },
  { name: 'deliverId', cls: 'state', kind: SCALAR },
  { name: 'deliverX', cls: 'state', kind: SCALAR },
  { name: 'deliverY', cls: 'state', kind: SCALAR },
  { name: 'woundLive', cls: 'state', kind: SCALAR },
  { name: 'curStructure', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'mobilityKilled', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'mobilityDamaged', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'fieldFixTicks', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'mobLive', cls: 'state', kind: SCALAR },
  { name: 'firepowerKilled', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'pinned', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'stance', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'ambushRadiusSq', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'garrisonedIn', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'garrisonGoal', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'spreadGoal', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'spreadLive', cls: 'state', kind: SCALAR },
  { name: 'ledReserved', cls: 'scratch', kind: typed('Int32Array', 'any') },
  { name: 'ledHeld', cls: 'scratch', kind: typed('Int8Array', 'any') },
  { name: 'displaced', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'aimTurned', cls: 'scratch', kind: typed('Uint8Array', 'capacity') },
  { name: 'aimDesired', cls: 'scratch', kind: typed('Int32Array', 'capacity') },
  { name: 'aimFrom', cls: 'scratch', kind: typed('Int32Array', 'capacity') },
  { name: 'brace', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'braceTicks', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'braceWant', cls: 'scratch', kind: typed('Uint8Array', 'capacity') },
  { name: 'braceClock', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'demoTicks', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'demoTarget', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'demolishOrder', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'chargeOrder', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'chargeTicks', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'smokeCooldown', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'wpX', cls: 'state', kind: typed('Int32Array', { capacityTimes: 8 }) },
  { name: 'wpY', cls: 'state', kind: typed('Int32Array', { capacityTimes: 8 }) },
  { name: 'wpAttack', cls: 'state', kind: typed('Uint8Array', { capacityTimes: 8 }) },
  { name: 'wpSweep', cls: 'state', kind: typed('Uint8Array', { capacityTimes: 8 }) },
  { name: 'wpCount', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'carriedBy', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'boardGoal', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'passengers', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'tunnelIn', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'surfaceTicks', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'volleyLeft', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'homeTunnel', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'tunnelGoal', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'tunnelEta', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'tnOrderLive', cls: 'state', kind: SCALAR },
  { name: 'patrolX', cls: 'state', kind: typed('Int32Array', { capacityTimes: MAX_PATROL_WAYPOINTS }) },
  { name: 'patrolY', cls: 'state', kind: typed('Int32Array', { capacityTimes: MAX_PATROL_WAYPOINTS }) },
  { name: 'patrolCount', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'patrolIdx', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'patrolLive', cls: 'state', kind: SCALAR },
  { name: 'patrolLegIds', cls: 'state', kind: AUX },
  { name: 'pendingStrikes', cls: 'state', kind: AUX },
  { name: 'structureCount_', cls: 'state', kind: SCALAR },
  { name: 'structureTypes', cls: 'config', kind: obj('array') },
  { name: 'stAlive', cls: 'state', kind: typed('Uint8Array', { fixed: 256 }) },
  { name: 'stHp', cls: 'state', kind: typed('Int32Array', { fixed: 256 }) },
  { name: 'stMaxHp', cls: 'state', kind: typed('Int32Array', { fixed: 256 }) },
  { name: 'stTypeIdx', cls: 'state', kind: typed('Uint16Array', { fixed: 256 }) },
  { name: 'stProducesFor', cls: 'state', kind: typed('Int8Array', { fixed: 256 }) },
  // GH-976: the authored exit override (-1 = none). Unhashed static setup data like stProducesFor, but state: a restore into a world built without it would answer the NW scan.
  { name: 'stExitX', cls: 'state', kind: typed('Int16Array', { fixed: 256 }) },
  { name: 'stExitY', cls: 'state', kind: typed('Int16Array', { fixed: 256 }) },
  { name: 'stOccupants', cls: 'state', kind: typed('Uint8Array', { fixed: 256 }) },
  { name: 'stChargeTicks', cls: 'state', kind: typed('Int32Array', { fixed: 256 }) },
  { name: 'stChargeBy', cls: 'state', kind: typed('Int32Array', { fixed: 256 }) },
  { name: 'placedLive', cls: 'state', kind: SCALAR },
  { name: 'stOwner', cls: 'state', kind: typed('Int8Array', { fixed: 256 }) },
  { name: 'stKnown', cls: 'state', kind: typed('Uint8Array', { fixed: 512 }) },
  { name: 'stProgress', cls: 'state', kind: typed('Int32Array', { fixed: 256 }) },
  { name: 'siteAlive', cls: 'state', kind: typed('Uint8Array', { fixed: MAX_SITES }) },
  { name: 'siteType', cls: 'state', kind: typed('Int16Array', { fixed: MAX_SITES }) },
  { name: 'siteX', cls: 'state', kind: typed('Int32Array', { fixed: MAX_SITES }) },
  { name: 'siteY', cls: 'state', kind: typed('Int32Array', { fixed: MAX_SITES }) },
  { name: 'siteSide', cls: 'state', kind: typed('Int8Array', { fixed: MAX_SITES }) },
  { name: 'siteStructure', cls: 'state', kind: typed('Int32Array', { fixed: MAX_SITES }) },
  { name: 'buildSite', cls: 'state', kind: typed('Int8Array', 'capacity') },
  { name: 'auraHealRate', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'auraHealCap', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'auraCompAt', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'auraRepairTicks', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'auraAccMult', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'fwLive', cls: 'state', kind: SCALAR },
  { name: 'unitAuraLive', cls: 'state', kind: SCALAR },
  { name: 'stRouteMask', cls: 'state', kind: typed('Uint16Array', { fixed: 256 }) },
  { name: 'constructedAt', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'sealQueue', cls: 'scratch', kind: typed('Int32Array', 'cells') },
  // GH-2978: the ground labels are a pure function of the masks, rebuilt on demand.
  { name: 'reachFoot', cls: 'scratch', kind: typed('Int32Array', 'cells') },
  { name: 'reachVehicle', cls: 'scratch', kind: typed('Int32Array', 'cells') },
  { name: 'reachFootOk', cls: 'scratch', kind: SCALAR },
  { name: 'reachVehicleOk', cls: 'scratch', kind: SCALAR },
  { name: 'sealStamp', cls: 'scratch', kind: typed('Int32Array', 'cells') },
  { name: 'sealGen', cls: 'state', kind: SCALAR },
  { name: 'stCx', cls: 'state', kind: typed('Int32Array', { fixed: 256 }) },
  { name: 'stCy', cls: 'state', kind: typed('Int32Array', { fixed: 256 }) },
  { name: 'stMinX', cls: 'state', kind: typed('Int32Array', { fixed: 256 }) },
  { name: 'stMinY', cls: 'state', kind: typed('Int32Array', { fixed: 256 }) },
  { name: 'stMaxX', cls: 'state', kind: typed('Int32Array', { fixed: 256 }) },
  { name: 'stMaxY', cls: 'state', kind: typed('Int32Array', { fixed: 256 }) },
  { name: 'stTiles', cls: 'state', kind: AUX },
  { name: 'structureOfTile', cls: 'state', kind: typed('Int32Array', 'cells') },
  { name: 'pinnedTicks', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'routed', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  // GH-18 (surrender and prisoners): six columns and the `surrenderLive` latch, encoded even when surrender is off.
  { name: 'prisoner', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'rearSent', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'prisonerBy', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'prisonerGuard', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'lastHostileTick', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'surrenderExempt', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'surrenderLive', cls: 'state', kind: SCALAR },
  { name: 'lastDamagedTick', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'veterancy', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'apsAmmo', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'apsReloadLeft', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'apsRecent', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'apsLastTick', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'contact', cls: 'state', kind: typed('Int32Array', { capacityTimes: 2 }) },
  { name: 'contactState', cls: 'state', kind: typed('Uint8Array', { capacityTimes: 2 }) },
  { name: 'seenThisTick', cls: 'scratch', kind: typed('Uint8Array', { capacityTimes: 2 }) },
  { name: 'bestObserver', cls: 'scratch', kind: typed('Int32Array', { capacityTimes: 2 }) },
  { name: 'bestObserverP', cls: 'scratch', kind: typed('Int32Array', { capacityTimes: 2 }) },
  { name: 'bestObserverStructure', cls: 'scratch', kind: typed('Int16Array', { capacityTimes: 2 }) },
  { name: 'detP', cls: 'scratch', kind: SCALAR },
  { name: 'detStrength', cls: 'scratch', kind: SCALAR },
  { name: 'detSig', cls: 'scratch', kind: SCALAR },
  { name: 'detOccl', cls: 'scratch', kind: SCALAR },
  { name: 'detDistSq', cls: 'scratch', kind: SCALAR },
  { name: 'lastSeenX', cls: 'state', kind: typed('Int32Array', { capacityTimes: 2 }) },
  { name: 'lastSeenY', cls: 'state', kind: typed('Int32Array', { capacityTimes: 2 }) },
  { name: 'lastSeenValid', cls: 'state', kind: typed('Uint8Array', { capacityTimes: 2 }) },
  { name: 'tnAlive', cls: 'state', kind: typed('Uint8Array', { fixed: 16 }) },
  { name: 'tnProgress', cls: 'state', kind: typed('Int32Array', { fixed: 16 }) },
  { name: 'tnLength', cls: 'state', kind: typed('Int32Array', { fixed: 16 }) },
  { name: 'tnVentOpen', cls: 'state', kind: typed('Uint8Array', { fixed: 16 }) },
  { name: 'tnOccupants', cls: 'state', kind: typed('Int32Array', { fixed: 16 }) },
  { name: 'tnOwner', cls: 'state', kind: typed('Int8Array', { fixed: 16 }) },
  { name: 'tnCapacity', cls: 'state', kind: typed('Int32Array', { fixed: 16 }) },
  { name: 'tnTravelTicks', cls: 'state', kind: typed('Int32Array', { fixed: 16 }) },
  { name: 'tnDigRate', cls: 'state', kind: typed('Int32Array', { fixed: 16 }) },
  { name: 'tnDigger', cls: 'state', kind: typed('Int32Array', { fixed: 16 }) },
  { name: 'tnPoints', cls: 'config', kind: obj('array') },
  { name: 'tnVentX', cls: 'state', kind: typed('Int32Array', { fixed: 16 }) },
  { name: 'tnVentY', cls: 'state', kind: typed('Int32Array', { fixed: 16 }) },
  { name: 'tnTiles', cls: 'config', kind: obj('array') },
  { name: 'tnContact', cls: 'state', kind: typed('Int32Array', { fixed: 32 }) },
  { name: 'tnContactState', cls: 'state', kind: typed('Uint8Array', { fixed: 32 }) },
  { name: 'tunnelCount_', cls: 'state', kind: SCALAR },
  { name: 'trail', cls: 'state', kind: typed('Uint8Array', 'cells') },
  { name: 'prActive', cls: 'state', kind: typed('Uint8Array', { fixed: 1024 }) },
  { name: 'prShooter', cls: 'state', kind: typed('Int32Array', { fixed: 1024 }) },
  { name: 'prTarget', cls: 'state', kind: typed('Int32Array', { fixed: 1024 }) },
  { name: 'prStructure', cls: 'state', kind: typed('Int32Array', { fixed: 1024 }) },
  { name: 'prCls', cls: 'state', kind: typed('Uint8Array', { fixed: 1024 }) },
  { name: 'prWillHit', cls: 'state', kind: typed('Uint8Array', { fixed: 1024 }) },
  { name: 'prTicksLeft', cls: 'state', kind: typed('Int32Array', { fixed: 1024 }) },
  { name: 'prOriginX', cls: 'state', kind: typed('Int32Array', { fixed: 1024 }) },
  { name: 'prOriginY', cls: 'state', kind: typed('Int32Array', { fixed: 1024 }) },
  { name: 'prAimX', cls: 'state', kind: typed('Int32Array', { fixed: 1024 }) },
  { name: 'prAimY', cls: 'state', kind: typed('Int32Array', { fixed: 1024 }) },
  { name: 'prPen', cls: 'state', kind: typed('Int32Array', { fixed: 1024 }) },
  { name: 'prDamage', cls: 'state', kind: typed('Int32Array', { fixed: 1024 }) },
  { name: 'prSupp', cls: 'state', kind: typed('Int32Array', { fixed: 1024 }) },
  { name: 'prSplash', cls: 'state', kind: typed('Int32Array', { fixed: 1024 }) },
  { name: 'prWeaponIdx', cls: 'state', kind: typed('Uint16Array', { fixed: 1024 }) },
  { name: 'state', cls: 'config', kind: obj('record') },
  { name: 'structures', cls: 'config', kind: obj('record') },
  { name: 'works', cls: 'config', kind: obj('record') },
  { name: 'seed', cls: 'config', kind: SCALAR },
  { name: 'commandQueue', cls: 'state', kind: AUX },
  { name: 'runtimeQueue', cls: 'state', kind: AUX },
  { name: 'pendingEvents', cls: 'state', kind: AUX },
  { name: 'fields', cls: 'derived', kind: POOL },
  { name: 'fieldByGoal', cls: 'state', kind: POOL },
  { name: 'openGrid', cls: 'config', kind: typed('Uint8Array', 'cells') },
  { name: 'fieldLastIssued', cls: 'state', kind: POOL },
  { name: 'fieldGoalKey', cls: 'state', kind: POOL },
  { name: 'fieldDomain', cls: 'state', kind: POOL },
  { name: 'fieldLive', cls: 'scratch', kind: typed('Uint8Array', 'any') },
  { name: 'humanHeldBySide', cls: 'config', kind: typed('Uint8Array', { fixed: 3 }) },
  { name: 'approachField', cls: 'scratch', kind: obj('flowfield') },
  { name: 'snapX', cls: 'scratch', kind: SCALAR },
  { name: 'snapY', cls: 'scratch', kind: SCALAR },
  { name: 'presentedArc', cls: 'scratch', kind: SCALAR },
  { name: 'engageDSq', cls: 'scratch', kind: SCALAR },
  { name: 'engageOX', cls: 'scratch', kind: SCALAR },
  { name: 'engageOY', cls: 'scratch', kind: SCALAR },
  { name: 'eyeX', cls: 'scratch', kind: SCALAR },
  { name: 'eyeY', cls: 'scratch', kind: SCALAR },
  { name: 'spreadTiles', cls: 'scratch', kind: typed('Int32Array', { fixed: 9 }) },
  // GH-421 vehicle separation, APPENDED (the table is append-only within a format version).
  // sepWait/sepLast carry a hull's blocked count across ticks and are hashed: state.
  { name: 'sepWait', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'sepLast', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  // GH-2990: what a hull owes before it may stop (a refused stop's count, or an accepted one). Hashed: state.
  { name: 'sepThru', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  // Its hash latch (a scalar, state): set by the first refused stop, so an untouched world hashes as before.
  { name: 'sepThruLive', cls: 'state', kind: SCALAR },
  // Where the stop now refused was first refused: the origin of the rule's distance limit.
  { name: 'sepThruX', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'sepThruY', cls: 'state', kind: typed('Int32Array', 'capacity') },
  // The bucket grid is rebuilt at the top of every stepMovement before any read.
  { name: 'sepHead', cls: 'scratch', kind: typed('Int32Array', 'any') },
  { name: 'sepNext', cls: 'scratch', kind: typed('Int32Array', 'capacity') },
  // Grid columns, a function of the map width fixed at construction.
  { name: 'sepCols', cls: 'config', kind: SCALAR },
  // Capsule scratch and the overlap out-buffer, written before every read.
  { name: 'sepCap', cls: 'scratch', kind: typed('Int32Array', { fixed: 15 }) },
  { name: 'sepGoalCap', cls: 'scratch', kind: typed('Int32Array', { fixed: 10 }) },
  { name: 'sepOut', cls: 'scratch', kind: typed('Int32Array', { fixed: 4 }) },
  // True once a registered type declares a footprint. addUnitType sets it, which a match boot
  // repeats, but the rule for a doubtful property is state, and a scalar costs nothing.
  { name: 'sepLive', cls: 'state', kind: SCALAR },
  // Written by the blocker test and consumed in the same call chain, every use.
  { name: 'sepHitStationary', cls: 'scratch', kind: SCALAR },
  // GH-859 P1a combat formations, APPENDED. Group membership, the rest facing and the arrival stance
  // are per-unit state; the group table is per-row state; `fmLive` is the hash latch (a scalar, state).
  { name: 'fmGroup', cls: 'state', kind: typed('Int16Array', 'capacity') },
  { name: 'restFacing', cls: 'state', kind: typed('Uint16Array', 'capacity') },
  { name: 'fmArrive', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'fgLive', cls: 'state', kind: typed('Uint8Array', { fixed: FORMATION_ROWS }) },
  { name: 'fgSide', cls: 'state', kind: typed('Uint8Array', { fixed: FORMATION_ROWS }) },
  { name: 'fgType', cls: 'state', kind: typed('Uint8Array', { fixed: FORMATION_ROWS }) },
  { name: 'fgState', cls: 'state', kind: typed('Uint8Array', { fixed: FORMATION_ROWS }) },
  { name: 'fgPending', cls: 'state', kind: typed('Uint8Array', { fixed: FORMATION_ROWS }) },
  { name: 'fgMembers', cls: 'state', kind: typed('Uint16Array', { fixed: FORMATION_ROWS }) },
  // GH-859 P1b (march, drills, calls), APPENDED: ten per-row columns, then four per-unit ones. Encoded even
  // when empty, like P1a's, so the format pin moves by exactly these rows.
  { name: 'fgLegs', cls: 'state', kind: typed('Uint8Array', { fixed: FORMATION_ROWS }) },
  { name: 'fgRelease', cls: 'state', kind: typed('Uint8Array', { fixed: FORMATION_ROWS }) },
  { name: 'fgDress', cls: 'state', kind: typed('Uint16Array', { fixed: FORMATION_ROWS }) },
  { name: 'fgQuiet', cls: 'state', kind: typed('Uint16Array', { fixed: FORMATION_ROWS }) },
  { name: 'fgAtCp', cls: 'state', kind: typed('Uint16Array', { fixed: FORMATION_ROWS }) },
  { name: 'fgAway', cls: 'state', kind: typed('Uint16Array', { fixed: FORMATION_ROWS }) },
  { name: 'fgCalled', cls: 'state', kind: typed('Uint8Array', { fixed: FORMATION_ROWS }) },
  { name: 'fgPace', cls: 'state', kind: typed('Int32Array', { fixed: FORMATION_ROWS }) },
  { name: 'fgCallX', cls: 'state', kind: typed('Int32Array', { fixed: FORMATION_ROWS }) },
  { name: 'fgCallY', cls: 'state', kind: typed('Int32Array', { fixed: FORMATION_ROWS }) },
  { name: 'fmLeg', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'fmDuty', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'fmHomeX', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'fmHomeY', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'fmLive', cls: 'state', kind: SCALAR },
  // GH-884 APS stock, APPENDED: the reserve and the quiet clock (per-unit state) and the `apsStockLive` hash latch.
  // Encoded even when empty, so the format pin moves by exactly these three rows.
  { name: 'apsReserveLeft', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'apsRearmClock', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'apsStockLive', cls: 'state', kind: SCALAR },
  // GH-884 APS stock, APPENDED: the reserve and the quiet clock (per-unit state) and the `apsStockLive` hash latch.
  // Encoded even when empty, so the format pin moves by exactly these three rows.
  // Compiled formation files, registered by the match config (like `unitTypes`).
  { name: 'formationTypes', cls: 'config', kind: obj('array') },
  // GH-976 capture-the-flag v2 set-up, APPENDED: the latch, the bell tick and the Ready bits (state), and the region mask
  // (config: a room's `buildMatchWorld` rebuilds it through `beginSetup`; it is hashed all the same, behind `setupLive`).
  // The three state rows are encoded even when empty, so the format pin moves by exactly them.
  { name: 'setupLive', cls: 'state', kind: SCALAR },
  { name: 'setupUntil', cls: 'state', kind: SCALAR },
  { name: 'readyMask', cls: 'state', kind: SCALAR },
  { name: 'setupRegion', cls: 'config', kind: typed('Int8Array', 'cells') },
  // GH-976 WP3, APPENDED: the set-up kit. kitLeft (side x 3 + slot), kitPlaced (per side) and stKit (per structure) are state; the
  // slot's structure type and the ban rects are config (a room's setup rebuilds them through setSetupKit; hashed behind setupLive).
  { name: 'kitLeft', cls: 'state', kind: typed('Int16Array', { fixed: 6 }) },
  { name: 'kitPlaced', cls: 'state', kind: typed('Int16Array', { fixed: 2 }) },
  { name: 'stKit', cls: 'state', kind: typed('Int8Array', { fixed: 256 }) },
  { name: 'kitStructType', cls: 'config', kind: typed('Int16Array', { fixed: 3 }) },
  { name: 'kitBans', cls: 'config', kind: obj('array') },
  // GH-1360 S5a-1 (foot separation groundwork), APPENDED. The foot grid and its count are rebuilt with the hull grid
  // at the top of every stepMovement before any read; its column count is a function of the map width fixed at
  // construction. The rider marks are zeroed at the top of every tick before anything sets or reads them.
  { name: 'sepFootHead', cls: 'scratch', kind: typed('Int32Array', 'any') },
  { name: 'sepFootCols', cls: 'config', kind: SCALAR },
  { name: 'sepFootN', cls: 'scratch', kind: SCALAR },
  { name: 'sepOff', cls: 'scratch', kind: typed('Uint8Array', 'capacity') },
  // GH-1438 E1 (the compound gate), APPENDED. Each gate's swing state, timer and hold, and the flag that folds them into
  // hash(): all state, read on the next tick by stepGates. The tiles a gate blocks are in `blocked`, already state.
  { name: 'stGateState', cls: 'state', kind: typed('Uint8Array', { fixed: 256 }) },
  { name: 'stGateTimer', cls: 'state', kind: typed('Int32Array', { fixed: 256 }) },
  { name: 'stGateHold', cls: 'state', kind: typed('Int32Array', { fixed: 256 }) },
  { name: 'gateLive', cls: 'state', kind: SCALAR },
  // GH-1438 E6 (fires on civilians), APPENDED. The per-entity flag `setCivFire` writes and the flag that folds it into
  // hash(): both state, read by selectTarget's second scan on every tick after.
  { name: 'civFire', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'civFireLive', cls: 'state', kind: SCALAR },
  // GH-66 (S1, barriers), APPENDED. The vehicle-only barrier column (set while a live wheeled barrier stands, cleared on its
  // collapse) and the flag that folds it into hash(): both state. `blockedVehicleMask` is derived from it and already a row.
  { name: 'barrierWheel', cls: 'state', kind: typed('Uint8Array', 'cells') },
  { name: 'barrierLive', cls: 'state', kind: SCALAR },
  // GH-1896 (the aircraft-only end rule), APPENDED. The grace is a room's config (set before the first tick, rebuilt by
  // `buildMatchWorld`); the two clocks are state, written by `stepAirOnly` every tick the rule is on and folded into hash() only then.
  { name: 'airOnlyGrace', cls: 'config', kind: SCALAR },
  { name: 'airOnlySince', cls: 'state', kind: typed('Int32Array', { fixed: 2 }) },
  // GH-7 S1 (mission-declared explosive devices), APPENDED. The registered device types are config (rebuilt by the setup that
  // registers them, like `unitTypes`); the table, its count, the per-device random stream and the `devLive` hash latch are
  // state. The stream is a plain typed column (not an `Rng`), so it is an ordinary typed row. Encoded even when empty, so the
  // format pin moves by exactly these rows.
  { name: 'deviceTypes', cls: 'config', kind: obj('array') },
  { name: 'dvAlive', cls: 'state', kind: typed('Uint8Array', { fixed: MAX_DEVICES }) },
  { name: 'dvX', cls: 'state', kind: typed('Int32Array', { fixed: MAX_DEVICES }) },
  { name: 'dvY', cls: 'state', kind: typed('Int32Array', { fixed: MAX_DEVICES }) },
  { name: 'dvType', cls: 'state', kind: typed('Int16Array', { fixed: MAX_DEVICES }) },
  { name: 'dvOwner', cls: 'state', kind: typed('Uint8Array', { fixed: MAX_DEVICES }) },
  { name: 'dvCount', cls: 'state', kind: SCALAR },
  { name: 'dvRng', cls: 'state', kind: typed('Uint32Array', { fixed: MAX_DEVICES }) },
  { name: 'devLive', cls: 'state', kind: SCALAR },
  // GH-7 S2 (the device contact ladder), APPENDED: each side's confidence and contact state on each device.
  { name: 'dvContact', cls: 'state', kind: typed('Int32Array', { fixed: 2 * MAX_DEVICES }) },
  { name: 'dvContactState', cls: 'state', kind: typed('Uint8Array', { fixed: 2 * MAX_DEVICES }) },
  // GH-7 S3 (the defuse order), APPENDED: the device each unit is ordered to defuse (-1 none) and its clock.
  { name: 'defuseOrder', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'defuseTicks', cls: 'state', kind: typed('Int32Array', 'capacity') },
  // GH-298 (officers, build plan GH-2796 S3), APPENDED: every sim property of the officer work, S3 to S7, at once, so the
  // schema digest and the save epoch move once (the lead's D1). Fourteen per-unit `state` columns (the six officer aura
  // columns, two order slots a unit of charges and cooldowns, the S5 timers and dig-in, and a fallen man's officer), the
  // `officerLive` latch (state), and S4's `firstEngager` (scratch: refilled at the head of stepCombat before any read).
  // The state rows are encoded even when no officer exists, so the format pin moves by exactly these rows.
  { name: 'auraSuppDecay', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'auraRoutTicks', cls: 'state', kind: typed('Int16Array', 'capacity') },
  { name: 'auraDistribute', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'auraWorkRate', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'auraBuildRate', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'auraSigMult', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'ordCharges', cls: 'state', kind: typed('Uint8Array', { capacityTimes: 2 }) },
  { name: 'ordCooldown', cls: 'state', kind: typed('Int32Array', { capacityTimes: 2 }) },
  { name: 'sigBoostUntil', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'assaultUntil', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'recoverUntil', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'digSettle', cls: 'state', kind: typed('Int16Array', 'capacity') },
  { name: 'dugIn', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'bornOfOfficer', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'firstEngager', cls: 'scratch', kind: typed('Int32Array', 'capacity') },
  { name: 'officerLive', cls: 'state', kind: SCALAR },
  // GH-10 S2 (ordered repair), APPENDED. The repairer's target, the patient's worker, step and clock (per-unit state: `repairBy` is
  // rewritten every stepUpkeep, but `repairJobOf` reads it between ticks, so it is state, not scratch) and the `repairLive` hash latch.
  // Encoded even when no world orders a repair, so the format pin moves by exactly these five rows.
  { name: 'repairTarget', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'repairBy', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'repairStep', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'repairTicks', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'repairLive', cls: 'state', kind: SCALAR },
  // GH-3016 (weapon magazines), APPENDED: the rounds left in each weapon slot and the `storesLive` hash latch. Encoded even when no type has a
  // magazine, so the format pin moves by exactly these two rows.
  { name: 'storesLeft', cls: 'state', kind: typed('Int32Array', { capacityTimes: 2 }) },
  { name: 'storesLive', cls: 'state', kind: SCALAR },
  // GH-3031 (the player's breach, S1), APPENDED: each unit's demolition mode (0 none, 1 on a breach order, 2 a demolisher held
  // off automatic demolition since its last breach or, GH-3290, since a repair order), the `breachLive` latch hash() reads the
  // column behind (set by the first accepted breach order or the first repair order a demolisher takes, never cleared), and
  // `breachOpen`: whether this world takes the breach order at all (config: fixed by the constructor option, and a snapshot
  // with a unit ON a breach is refused by a world built without it).
  { name: 'demoMode', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'breachOpen', cls: 'config', kind: SCALAR },
  { name: 'breachLive', cls: 'state', kind: SCALAR },
  // GH-73 (B1, sited fortification), APPENDED. The run columns of the site table and the flag that folds them, and the seal
  // anchors with their counts: all state, read by the next construct or stake (and the anchors are registered once at load,
  // but a forward camp appends one mid-mission). The anchor seal's per-tile bar and per-anchor labels are scratch: written
  // and cleared inside one check.
  { name: 'siteDir', cls: 'state', kind: typed('Int8Array', { fixed: MAX_SITES }) },
  { name: 'siteLen', cls: 'state', kind: typed('Uint8Array', { fixed: MAX_SITES }) },
  { name: 'siteCursor', cls: 'state', kind: typed('Uint8Array', { fixed: MAX_SITES }) },
  { name: 'runLive', cls: 'state', kind: SCALAR },
  { name: 'sealAnchorTile', cls: 'state', kind: typed('Int32Array', { fixed: 2 * MAX_SEAL_ANCHORS }) },
  { name: 'sealAnchorCount', cls: 'state', kind: SCALAR },
  { name: 'sealAnchorSkipped', cls: 'state', kind: SCALAR },
  { name: 'sealBar', cls: 'scratch', kind: typed('Uint8Array', 'cells') },
  { name: 'anchorBefore', cls: 'scratch', kind: typed('Int32Array', { fixed: MAX_SEAL_ANCHORS }) },
  { name: 'anchorAfter', cls: 'scratch', kind: typed('Int32Array', { fixed: MAX_SEAL_ANCHORS }) },
  // GH-73 (B5, the foot cost; GH-66 S4), APPENDED. The per-tile foot cost (set while a live costed barrier stands, cleared on
  // its collapse or removal) and the flag that folds it into hash() and turns it on in the foot fields and `stepMovement`:
  // both state. The fields themselves are rebuilt from it on restore, so it must be written before they are.
  { name: 'footCost', cls: 'state', kind: typed('Uint8Array', 'cells') },
  { name: 'footCostLive', cls: 'state', kind: SCALAR },
  // GH-3282 (missile resupply S2), APPENDED: the restock time covering each unit (an aura column, rewritten every aura
  // cadence and read every tick between), each unit's clock toward its next round, and the `restockLive` latch that, with
  // `storesLive`, folds both into hash(). Encoded even when no type restocks, so the format pin moves by exactly these rows.
  { name: 'auraRestock', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'restockClock', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'restockLive', cls: 'state', kind: SCALAR },
  // GH-3261 (sorties), APPENDED: the structure an aircraft with a `sortie` calls home (-1: none), the ground it was delivered on, and the
  // `sortieLive` hash latch. Encoded even when no type has a `sortie`, so the format pin moves by exactly these four rows.
  { name: 'sortieHome', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'sortieHomeX', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'sortieHomeY', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'sortieLive', cls: 'state', kind: SCALAR },
  // GH-3293 (teams on foot on crossing courses), APPENDED. Each foot-grid circle's course and the place it is bound for,
  // as they stood when `buildSepGrid` ran: written there for every circle in the foot grid, at the top of every
  // stepMovement, before `sepCrossing` reads them. The pass itself is `sepThru`, already state above.
  { name: 'sepCrsX', cls: 'scratch', kind: typed('Int32Array', 'capacity') },
  { name: 'sepCrsY', cls: 'scratch', kind: typed('Int32Array', 'capacity') },
  { name: 'sepDstX', cls: 'scratch', kind: typed('Int32Array', 'capacity') },
  { name: 'sepDstY', cls: 'scratch', kind: typed('Int32Array', 'capacity') },
  // GH-2779 (the field-build budget), APPENDED. The tick's spent cells, all callers' and per side, are zeroed at the top of every tick
  // before anything reads them: scratch. The deferred slot-field lists (per side key: first, last, count; per unit: next, tile, domain,
  // anchor) carry a group order's unbuilt slot fields across ticks: state, encoded even when empty, so the format pin moves by exactly
  // these rows. A snapshot cut mid-queue resumes the drain where it stopped (the field-budget witness world).
  { name: 'fbCells', cls: 'scratch', kind: SCALAR },
  { name: 'fbSide', cls: 'scratch', kind: typed('Int32Array', { fixed: 3 }) },
  { name: 'fpNext', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'fpFirst', cls: 'state', kind: typed('Int32Array', { fixed: 3 }) },
  { name: 'fpLast', cls: 'state', kind: typed('Int32Array', { fixed: 3 }) },
  { name: 'fpCount', cls: 'state', kind: typed('Int32Array', { fixed: 3 }) },
  { name: 'fpTile', cls: 'state', kind: typed('Int32Array', 'capacity') },
  { name: 'fpDomain', cls: 'state', kind: typed('Uint8Array', 'capacity') },
  { name: 'fpAnchor', cls: 'state', kind: typed('Int32Array', 'capacity') },
];

/** `Rng`'s only own property: one mulberry32 word per entity slot. */
export const RNG_SNAPSHOT_SCHEMA: readonly SnapshotRow[] = [
  { name: 'state', cls: 'state', kind: typed('Uint32Array', 'capacity') },
];

/**
 * A `FlowField` inside the pool, derived as a whole: rebuilt from the pool's
 * keys by `compute`, never encoded. `cost` is private; it is read by name.
 */
export const FLOWFIELD_SNAPSHOT_SCHEMA: readonly SnapshotRow[] = [
  { name: 'width', cls: 'derived', kind: SCALAR },
  { name: 'height', cls: 'derived', kind: SCALAR },
  { name: 'dirs', cls: 'derived', kind: typed('Uint8Array', 'cells') },
  { name: 'goalX', cls: 'derived', kind: SCALAR },
  { name: 'goalY', cls: 'derived', kind: SCALAR },
  { name: 'cost', cls: 'derived', kind: typed('Int32Array', 'cells') },
];

/** The rows of one class, in schema (encoding) order. */
export function rowsOf(cls: SnapshotClass, schema: readonly SnapshotRow[] = SIM_SNAPSHOT_SCHEMA): SnapshotRow[] {
  return schema.filter((r) => r.cls === cls);
}
