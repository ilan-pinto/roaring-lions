// The full snapshot witness (net sim snapshot, stage 1, Task 7b): the proof of
// `packages/sim/src/snapshot-witness.ts`, run over real worlds.
//
//   pnpm snapshot:witness                       the matrix and the coverage census
//   pnpm snapshot:witness -- --self-check       ... and the mutations that must turn it red (CI)
//   pnpm snapshot:witness -- --only=<substr>    the worlds whose id contains it (no census)
//
// WHAT IT RUNS. Every world below is played once by A, uninterrupted, to its end. At each cut
// tick T the sim is encoded, a FRESH world from the same build is restored from those bytes,
// and both are driven with the same inputs for the horizon; one extra fork per world (the tail)
// runs to the end, cut at tick 600 on the long worlds and at tick 100 on the golden ones. Every fork is held to
//   - the restored world re-encoding to exactly the bytes it was restored from, at T,
//   - the match hash equal at T and every 20 ticks (the sim hash folded with the runtime's
//     digest, for a world that has a runtime),
//   - the two canonical encodings byte-equal at the end,
//   - every `config` row of A equal to B right after the restore,
//   - for a world with a stateful driver: a deep-equal of A's and B's driver data at the end,
//   - and all of it with everything the restore promises not to write poisoned.
// The worlds: versus MIRROR rooms (no runtime) on the four fair maps, the three ECONOMY cells,
// the TUNNELS arm, a CAPACITY stress, the golden worlds (battle, relief, orders, wounded,
// economy), and versus FIELD WORKS (a KDF-v-KDF room with the option on, and the sim's works-only world for
// side 1's appended line, which no room can raise: the forward camp is held out of a room's offer).
//
// THE RUNTIME RESTORE IS THE REAL ONE (snapshot S2 Task 5). A world with a `MissionRuntime` hands it to
// the sim witness (`WitnessWorld.runtime`), which encodes it with the sim, restores it natively
// (`restoreSim(..., runtime)`), poisons its `state` rows before the restore and its `scratch` and stale
// `derived` rows after, compares the two encodings and every `config` row, and folds `digest()` into the
// hash. Nothing copies a runtime across any more: the forward run of every runtime world is the forward
// run of the REAL restore (stage 1's reflection carry used to overwrite B's runtime after it). What is
// still carried by reflection is the state a TEST DRIVER keeps beside the world (the tunnel plan, the
// golden economy's run record): `snapshot-driver-carry.ts`, which stays until the drivers are stateless.
//
// WHAT THE MIRROR WORLDS DO AND DO NOT PROVE. A mirror room's fight ends early (annihilation inside a few
// minutes), so most of its cuts are of a decided world; the live-combat proof comes mainly from the golden
// battle, the economy cells and the stress world.
//
// THINGS THE MATRIX HAD TO LEARN ABOUT THE SIM, found by running it:
//   - in a world with a runtime, `step` queues the rally order of a unit it has just delivered
//     AFTER the tick, so a few frame boundaries (about 14 in 6,000 ticks of an economy room)
//     hold a queued command. The queues are snapshot `state`, so a cut there must round-trip:
//     every runtime world gets one extra cut at such a boundary (`withQueuedCut`) and the CLI
//     fails if no fork of the matrix was cut with a non-empty `commandQueue`.
//   - `UnitType.woundedTypeIdx` is a lazy cache written on the `unitTypes` CONFIG objects; see
//     `resolveLazyConfig`.
//
// THE COVERAGE CENSUS. A fork that restores a row nobody ever changed proves nothing about that
// row. At every cut (and at the end) the census asks `stateRowsMoved` which `state` rows of A
// differ from the same world's tick 0, and unions the answer over all cuts and all worlds. The
// runtime's top-level `state` rows are in it too, named `runtime.<row>`. A row that never moved must
// be listed in `SNAPSHOT_COVERAGE_EXEMPT` with a reason naming the world that would cover it; an
// exemption whose row DID move fails too ("delete this exemption").
//
// THE SELF-CHECKS (`--self-check`). A witness that cannot fail proves nothing. Five mutations
// of B right after the restore, each of which must turn its world red, each preceded by the
// same series run clean: see `selfChecks`.

import { fx, Sim, type MissionRuntime } from '@lions/sim';
import { WOUND_ADMITTED } from '../../../packages/sim/src/tuning';
import type { MapId } from '@lions/data';
import { VERSUS_FAIR_MAPS, matchDigest, validateConfig, type Faction } from '@lions/net';
import { buildMatchWorld, matchTick, type MatchWorld } from '../../../packages/app/src/net/match-world';
import { runtimeRowsOf } from '../../../packages/sim/src/runtime-snapshot-schema';
import { RISE_TICKS, riseAdvance, riseDrive, riseWorld as simRiseWorld } from '../../../packages/sim/src/rise-world.test-helper';
import { FWD_TICKS, forwardAdvance, forwardDrive, forwardWorld } from '../../../packages/sim/src/runtime-forward-world.test-helper';
import { VW_TICKS, versusWorksAdvance, versusWorksDrive, versusWorksWorld } from '../../../packages/sim/src/runtime-versus-works-world.test-helper';
import { WORKS_ORDER, padFor } from '../backtest/versus-works';
import { GATE_WORLD_TICKS, gateWorld as simGateWorld } from '../../../packages/sim/src/gate-world.test-helper';
import { CIV_FIRE_WORLD_TICKS, civFireWorld as simCivFireWorld } from '../../../packages/sim/src/civ-fire-world.test-helper';
import { AIR_ONLY_WORLD_TICKS, airOnlyWorld as simAirOnlyWorld } from '../../../packages/sim/src/air-only-world.test-helper';
import { DEVICE_WORLD_TICKS, deviceWorld as simDeviceWorld } from '../../../packages/sim/src/device-world.test-helper';
import { REPAIR_WORLD_TICKS, repairWorld as simRepairWorld } from '../../../packages/sim/src/repair-world.test-helper';
import { SORTIE_WORLD_TICKS, sortieWorld as simSortieWorld } from '../../../packages/sim/src/sortie-world.test-helper';
import { MAGAZINE_WORLD_TICKS, magazineWorld as simMagazineWorld } from '../../../packages/sim/src/magazine-world.test-helper';
import { BREACH_WORLD_TICKS, breachWorld as simBreachWorld } from '../../../packages/sim/src/breach-world.test-helper';
import { RESTOCK_WORLD_TICKS, restockWorld as simRestockWorld } from '../../../packages/sim/src/restock-world.test-helper';
import { RUNS_H, RUNS_W, RUNS_WORLD_TICKS, RUNS_X, runsWorld as simRunsWorld } from '../../../packages/sim/src/runs-world.test-helper';
import { WIRE_COST, WIRE_CUT_Y, WIRE_H, WIRE_W, WIRE_WORLD_TICKS, WIRE_X, wireWorld as simWireWorld } from '../../../packages/sim/src/wire-world.test-helper';
import { FIELD_BUDGET_WORLD_TICKS, fieldBudgetWorld as simFieldBudgetWorld } from '../../../packages/sim/src/field-budget-world.test-helper';
import { rowsOf } from '../../../packages/sim/src/snapshot-schema';
import { internals } from '../../../packages/sim/src/snapshot';
import { forkWitnessSeries, stateRowsMoved, type SeriesForkVerdict, type WitnessWorld } from '../../../packages/sim/src/snapshot-witness';
import {
  ECONOMY_SEED,
  ECONOMY_TICKS,
  FM_SEED,
  RELIEF_SEED,
  ORDERS_SEED,
  SETUP_SEED,
  RUN_SEED,
  WW_SEED,
  economyAdvance,
  economyDrive,
  economySetup,
  formationDrive,
  formationSetup,
  ordersDrive,
  ordersSetup,
  reliefDrive,
  reliefSetup,
  runDrive,
  runSetup,
  setupDrive,
  setupSetup,
  woundedSetup,
} from '../../../packages/sim/src/golden-worlds.test-helper';
import {
  DECIDE_EVERY_TICKS,
  ORDER_EVERY_TICKS,
  TunnelPlan,
  forceMixOf,
  layoutOf,
  livingOf,
  marchersOf,
  order,
  planRound,
  rescueRound,
  roomConfig,
  type Arrangement,
  type TunnelCell,
} from '../backtest/versus-probe';
import { carriedDiff, carryOnto, columnsReachableFrom, type Rebind } from './snapshot-driver-carry';
import { isMain } from '../../is-main.mjs';

// ---- worlds -----------------------------------------------------------------------------------

/** A world the witness can fork: the sim, what rides beside it, and how it is driven. */
export interface SnapWorld extends WitnessWorld {
  readonly sim: Sim;
  readonly runtime: MissionRuntime | null;
  /**
   * Objects beside the sim whose data follows the restore by REFLECTION: the test drivers' own state (the tunnel
   * plan, the golden economy's run record), in a stable order. Never the runtime: that is restored natively.
   */
  readonly carried: readonly object[];
  /** Objects that exist once per world (the sim, the runtime, the mission JSON, the context): rebound, never copied. */
  readonly anchors: readonly object[];
  /** Applies tick `t`'s inputs. */
  readonly driveAt: (t: number) => void;
  /** Steps one tick. */
  readonly advanceOnce: () => void;
  // Bookkeeping the witness sets; a world's builder leaves them alone.
  isA?: boolean;
  parent?: SnapWorld;
  endsAt?: number;
  /** Set on B at its fork's end: where the driver data of A and B differ, or null. */
  carriedDiffAtEnd?: string | null;
}

export interface Plan {
  /** Cut ticks, ascending, none equal to `tailFrom`. */
  readonly Ts: readonly number[];
  readonly horizon: number;
  /** One more fork, cut here, that runs to `end`. */
  readonly tailFrom: number;
  readonly end: number;
}

export interface WorldSpec {
  readonly id: string;
  readonly plan: Plan;
  readonly build: () => SnapWorld;
  /** What this world exists to exercise, asked of A when it reaches the end; a string is a problem. */
  readonly exercised?: (a: SnapWorld) => string | null;
  /** Why this runtime world can never end a frame with a queued command (the rally order a delivered unit gets is the only
   *  source, and a works-only runtime delivers none). With a reason the CLI does not ask for a queued cut, and instead FAILS
   *  if the world ever has such a boundary: then the reason is false and the field must go. */
  readonly noQueuedBoundary?: string;
}

/** What exists once per world in a world with a runtime. The runtime is an anchor, not a carried object: a driver that points at it points at B's own after the restore. */
const anchorsOf = (sim: Sim, rt: MissionRuntime): object[] => {
  const r = rt as unknown as { mission: object; ctx: object };
  return [sim, rt, r.mission, r.ctx];
};

/** The match hash: the sim's, folded with the runtime's digest when the world has one. */
export function hashOfWorld(w: SnapWorld): number {
  return w.runtime === null ? w.sim.hash() : matchDigest(w.sim.hash(), w.runtime.digest(), 0);
}

function simWorld(sim: Sim, driveAt: (t: number) => void): SnapWorld {
  return { sim, runtime: null, carried: [], anchors: [sim], driveAt, advanceOnce: () => void sim.tick() };
}

/** A versus mirror room: two KDF forces, no runtime, each side attack-moving on the other's centroid. */
export function mirrorWorld(map: MapId, seed: number): SnapWorld {
  const arr: Arrangement = ['kdf', 'kdf'];
  const m = buildMatchWorld(roomConfig(map, arr, seed));
  if (m.runtime !== null) throw new Error(`snapshot witness: the ${map} mirror room built a runtime`);
  const { sideOfEnd } = layoutOf(arr);
  return {
    sim: m.sim,
    runtime: null,
    carried: [],
    anchors: [m.sim],
    driveAt: (t) => {
      if (t % ORDER_EVERY_TICKS === 0) order(m.sim, (side) => livingOf(m.sim, side), sideOfEnd);
    },
    advanceOnce: () => void matchTick(m),
  };
}

/**
 * A room's economy world, played the way `playEconomy` plays it: each line rallies on its own
 * anchor, every round the production plan queues and then every living unit attack-moves. With
 * `tunnels`, the tunnel plan is laid over it exactly as that arm lays it.
 */
export function economyWorld(map: MapId, arr: Arrangement, seed: number, tunnels?: TunnelCell, rescue = false): SnapWorld {
  const m = buildMatchWorld(roomConfig(map, arr, seed));
  const rt = m.runtime;
  if (rt === null) throw new Error(`snapshot witness: ${map} built no economy runtime`);
  for (const side of [0, 1] as const) {
    const [ax, ay] = m.anchors[m.endOfSide[side]];
    if (!rt.setRally(0, fx.from(ax), fx.from(ay), side)) throw new Error(`snapshot witness: ${map} side ${side} refused a rally on its own anchor`);
  }
  const { sideOfEnd } = layoutOf(arr);
  const menus = [m.doctrineBySide[0].menu, m.doctrineBySide[1].menu] as const;
  const mixes = [forceMixOf(m.factions[0], m.anchors), forceMixOf(m.factions[1], m.anchors)] as const;
  const plan = tunnels === undefined ? null : new TunnelPlan(m, tunnels);
  // The squad that lost a man stays home (out of the attack-move): it must be alive to take him back.
  const home = rescue ? standARescue(m) : -1;
  return {
    sim: m.sim,
    runtime: rt,
    carried: plan === null ? [] : [plan],
    anchors: anchorsOf(m.sim, rt),
    driveAt: (t) => {
      if (t % ORDER_EVERY_TICKS === 0) {
        plan?.beforeProduction(rt);
        // The arm is named, not defaulted: these frozen worlds must not move when the probe's default arm does.
        for (const side of sideOfEnd) planRound(rt, m.sim, menus[side], mixes[side], side, 'opening');
        plan?.round(t);
        order(m.sim, (side) => marchersOf(m.sim, side, (id) => id === home || (plan !== null && plan.holds(id))), sideOfEnd);
      }
      if (rescue && t % DECIDE_EVERY_TICKS === 0) rescueRound(m.sim, 0);
      if (plan !== null && t % DECIDE_EVERY_TICKS === 0) plan.second(t);
      plan?.beforeTick();
    },
    advanceOnce: () => {
      const ev = matchTick(m);
      plan?.after(ev.sim);
    },
  };
}

/**
 * The rescue loop in a room (GH-707, 30 Oct 2026; the medic team is on the KDF versus menu from 3 Nov 2026), set up before tick 0 so that it completes inside the horizon: one
 * medic team standing at the KDF camp's exit, and, a few tiles off on open ground, a rifle squad hit until a man lies
 * DOWN. `rescueRound` (the probe's own, run every second by the drive) sends the medic; the engine treats him, lifts
 * him, carries him to the camp -- the room's drop-off, the one place `stProducesFor` and the `versus_aid` block meet --
 * and the camp admits and treats him and sends him back to his squad. The rows that move here and nowhere else in a
 * versus room: `medState`, `medTarget`, `medTimer`, `woundState`'s ADMITTED, `admittedAt`, `woundTimer`, `scars`.
 */
function standARescue(m: MatchWorld): number {
  const sim = m.sim;
  // The Sarim force is cut before tick 0 (its camp and purse stand): this world is the stretcher's walk to the camp, and
  // the Grad battery that shelled the home squad at tick 330 would end it before the rejoin.
  for (const id of m.bySide[1]) sim.debugKill(id);
  const [ax, ay] = m.anchors[m.endOfSide[0]];
  const open = (r: number): [number, number] => {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = ax + dx;
        const y = ay + dy;
        if (x >= 1 && y >= 1 && x < sim.width - 1 && y < sim.height - 1 && sim.blocked[y * sim.width + x] === 0) return [x, y];
      }
    }
    throw new Error('snapshot witness: no open tile near the KDF anchor');
  };
  const idx = (id: string): number => {
    const i = sim.unitTypes.findIndex((t) => t.id === id);
    if (i < 0) throw new Error(`snapshot witness: the room did not register ${id}`);
    return i;
  };
  const [mx, my] = open(3);
  sim.spawn(idx('inf_medic_squad'), 0, fx.from(mx) + fx.from(1) / 2, fx.from(my) + fx.from(1) / 2);
  const [sx, sy] = open(6);
  const squad = sim.spawn(idx('inf_squad'), 0, fx.from(sx) + fx.from(1) / 2, fx.from(sy) + fx.from(1) / 2);
  const before = sim.entityCount;
  const hit = (sim as unknown as { applyDamage(t: number, d: number, by: number): void }).applyDamage.bind(sim);
  // Small hits, so the squad keeps most of its hp: it has to live to take him back.
  for (let k = 0; k < 40 && sim.entityCount === before; k++) hit(squad, fx.fromInt(30), m.bySide[1][0]);
  if (sim.entityCount === before) throw new Error('snapshot witness: the rescue world dropped no man');
  // The hits that found a man to shed may have left the squad on its last legs: top it up to the two men still standing,
  // so it is alive to take the third back.
  sim.state.hp[squad] = Math.floor((sim.unitTypes[sim.state.typeIdx[squad]].hp * sim.state.figuresUp[squad]) / 3);
  return squad;
}

/**
 * A mirror world filled to its 256-entity capacity before tick 0: the placed forces, then the
 * same roster copied in turn onto open tiles near each anchor, both sides. The flow-field pool
 * grows past its 128 cap here (every field live), which no ordinary world reaches.
 */
export function stressWorld(map: MapId, seed: number): SnapWorld {
  const arr: Arrangement = ['kdf', 'kdf'];
  const m: MatchWorld = buildMatchWorld(roomConfig(map, arr, seed));
  const sim = m.sim;
  const proto = [...m.bySide[0], ...m.bySide[1]].map((id) => sim.state.typeIdx[id]);
  let k = 0;
  for (let r = 1; sim.entityCount < sim.capacity && r < 24; r++) {
    for (const side of [0, 1] as const) {
      const [ax, ay] = m.anchors[m.endOfSide[side]];
      for (let dx = -r; dx <= r && sim.entityCount < sim.capacity; dx++) {
        for (const dy of [-r, r]) {
          const x = ax + dx;
          const y = ay + dy;
          if (x < 1 || y < 1 || x >= sim.width - 1 || y >= sim.height - 1 || sim.blocked[y * sim.width + x] !== 0) continue;
          if (sim.entityCount >= sim.capacity) break;
          sim.spawn(proto[k++ % proto.length], side, fx.from(x) + fx.from(1) / 2, fx.from(y) + fx.from(1) / 2);
        }
      }
    }
  }
  if (sim.entityCount !== sim.capacity) throw new Error(`snapshot witness: the stress world filled to ${sim.entityCount} of ${sim.capacity}`);
  const { sideOfEnd } = layoutOf(arr);
  return {
    sim,
    runtime: null,
    carried: [],
    anchors: [sim],
    driveAt: (t) => {
      if (t % ORDER_EVERY_TICKS === 0) order(sim, (side) => livingOf(sim, side), sideOfEnd);
    },
    advanceOnce: () => void matchTick(m),
  };
}

// The golden worlds of determinism.test.ts, by relative import of their test helper (a controller
// ruling: tools is outside the sim lint). The pinned replays run 1000 / 900 / 900 / 600 / 2400
// ticks; the witness runs each to exactly that.

export function goldenBattle(): SnapWorld {
  const { sim, ids } = runSetup(RUN_SEED);
  return simWorld(sim, (t) => runDrive(sim, t, ids));
}
export function goldenRelief(): SnapWorld {
  const { sim, up } = reliefSetup(RELIEF_SEED, true);
  return simWorld(sim, (t) => reliefDrive(sim, t, up));
}
export function goldenOrders(): SnapWorld {
  const { sim, ids } = ordersSetup(ORDERS_SEED);
  return simWorld(sim, (t) => ordersDrive(sim, t, ids));
}
export function goldenWounded(): SnapWorld {
  return simWorld(woundedSetup(WW_SEED), () => undefined);
}
/**
 * The set-up world of SETUP_WORLD_PIN (GH-976, WP2): a 200-tick set-up on a 32x32 map, a squad ordered across the line at
 * tick 1 (the region clamp holds it), the early bell brought forward by Ready at 20 and 40 (140), then a fight. It is the only
 * world in which `setupUntil` and `readyMask` move, and the clamp, the bell and weapons tight are all in play at a cut.
 */
export function goldenSetup(): SnapWorld {
  const { sim, ids } = setupSetup(SETUP_SEED);
  return simWorld(sim, (t) => setupDrive(sim, t, ids));
}
/**
 * The formation world of FORMATION_WORLD_PIN (GH-859 P1a): a Column, an Attack and an Ambush ring ordered on the
 * shipped formation files, and a side-1 Column walking into the ring. A versus room carries no formation (the
 * lead's versus-off ruling, GH-859: `net/versus-formations.ts`), so this single-player world is the only one in
 * which the group table, the rest facings, the arrival flags and `fmLive` move.
 */
export function goldenFormations(): SnapWorld {
  const { sim, ids } = formationSetup(FM_SEED);
  // GH-859 P1b Task 5: what the `exercised` probe reads is a history (every call is over by the end of the run), so the drive
  // notes, at each tick, which of the three answerers is on duty OUT (2) or RETURN (3): the Attack's helicopter and drone
  // (ids.atk[5], [6]) and the Column's medic (ids.col[6]). Keyed by the sim: the probe reads A's.
  const watched: [string, number][] = [['helicopter', ids.atk[5]], ['drone', ids.atk[6]], ['medic', ids.col[6]]];
  const seen = { out: new Set<string>(), ret: new Set<string>() };
  FORMATION_DUTIES_SEEN.set(sim, seen);
  return simWorld(sim, (t) => {
    formationDrive(sim, t, ids);
    for (const [name, id] of watched) {
      const duty = sim.formationDutyOf(id);
      if (duty === 2) seen.out.add(name);
      if (duty === 3) seen.ret.add(name);
    }
  });
}
const FORMATION_DUTIES_SEEN = new WeakMap<Sim, { out: Set<string>; ret: Set<string> }>();
/**
 * The group-order world (GH-972): a squad ordered into a house with `spread`, two other squads ordered plainly into the
 * same house that fill it while the group is still walking, so the group's flagged units turn to the next house (a third
 * is out of their reach). The only world in which `spreadGoal` and `spreadLive` move: a versus room is driven by
 * attack-moves, and no golden script gives a spread order. Cuts land before the order, mid-walk, as the house fills
 * and after the redirect.
 */
export function spreadWorld(): SnapWorld {
  const sim = new Sim({ seed: 972, width: 48, height: 32, capacity: 32 });
  const house = sim.addStructureType({ id: 'spread_house', name: 'House', hp_per_tile: 260, garrison_slots: 2, rubble_cover: 2 });
  const rifles = sim.addUnitType({
    id: 'spread_rifles',
    role: 'infantry',
    hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
    mobility: { speed_tiles_s: 1.6 },
    sensors: { optics: 1, sight_tiles: 10, signature: 0.6 },
    abilities: ['garrison'],
    weapons: [],
  });
  const rect = (x: number, y: number): number => sim.addStructure(house, [y * 48 + x, y * 48 + x + 1, (y + 1) * 48 + x, (y + 1) * 48 + x + 1]);
  const a = rect(24, 10);
  rect(24, 14);
  rect(24, 18);
  const put = (x: number, y: number): number => sim.spawn(rifles, 0, fx.from(x), fx.from(y));
  const group = [0, 1, 2, 3].map((k) => put(4.5, 10 + k));
  const locals = [0, 1].map((k) => put(22.5, 11 + k));
  return simWorld(sim, (t) => {
    if (t === 5) sim.queueCommand({ kind: 'garrison', ids: group, structure: a, spread: true });
    if (t === 6) sim.queueCommand({ kind: 'garrison', ids: locals, structure: a });
  });
}
/**
 * The compound-gate world (GH-1438 E1): two families press a shut gate, a KDF squad walks up and it swings open, they
 * walk through, the squad walks off and it swings shut behind them; a third family presses it and the squad comes back.
 * The only world in which a gate is raised, and so the one in which `stGateState`, `stGateTimer`, `stGateHold` and
 * `gateLive` move (no shipped map or mission has a gate yet). The world is the sim package's own
 * (`gate-world.test-helper.ts`, which `GATE_WORLD_PIN` and `gate.test.ts` also run).
 */
export function gateWorld(): SnapWorld {
  const w = simGateWorld();
  return simWorld(w.sim, w.drive);
}
/**
 * The fires-on-civilians world (GH-1438 E6): cell A is flagged `fires_on_civilians` at tick 40 and shoots the crowd down,
 * nearest first; at tick 300 a KDF squad walks into both cells' reach. The only world in which a shooter is flagged, and
 * so the one in which `civFire` and `civFireLive` move (both are set mid-run, at tick 40, the way a wave's are). The world
 * is the sim package's own (`civ-fire-world.test-helper.ts`, which `CIV_FIRE_WORLD_PIN` and `civ-fire.test.ts` also run).
 */
export function civFireWorld(): SnapWorld {
  const w = simCivFireWorld();
  return simWorld(w.sim, w.drive);
}
/**
 * The aircraft-only world (GH-1896): side 0's ground units fall at tick 100 (its clock starts), it fields one at 700 (the clock stops), that one
 * falls at 900 (a fresh clock) and the grace runs out at 2,100. The only world in which `airOnlySince` moves (the rule is on in every versus room,
 * but no witness match ever leaves a side with aircraft alone). The world is the sim package's own (`air-only-world.test-helper.ts`, which
 * `AIR_ONLY_WORLD_PIN` and `air-only-rule.test.ts` also run).
 */
export function airOnlyWorld(): SnapWorld {
  const w = simAirOnlyWorld();
  return simWorld(w.sim, w.drive);
}
/**
 * The device world (GH-7 S1): side 1 owns three devices placed at load; side 0's tank sets off device 1 at tick 80 and its squad device 0
 * at tick 97, and side 0's searcher finds device 2 at 44 (GH-7 S2) and, ordered onto it at 120, defuses it at 209 (GH-7 S3). The only
 * world with a device, and so the one in which `dvAlive` and `dvRng` (the device streams: the tank's penetration roll and component draw),
 * the contact columns and the defuse columns move. The world is the sim package's own (`device-world.test-helper.ts`, which
 * `DEVICE_WORLD_PIN` and `devices.test.ts` also run).
 */
export function deviceWorld(): SnapWorld {
  const w = simDeviceWorld();
  return simWorld(w.sim, w.drive);
}
/**
 * The repair world (GH-10 S2): two engineers ordered onto a stuck, gun-out hull, a rifle team shooting at the worker, the slowed hull
 * moved, the worker halted mid-step, and the job's three steps. The only world in which a `repair` order is accepted, and so the one in
 * which `repairTarget`, `repairBy`, `repairStep`, `repairTicks` and `repairLive` move (no versus room accepts the order: it travels since S3,
 * and every versus room drops it until a versus probe). The world is the sim package's own (`repair-world.test-helper.ts`, which `REPAIR_WORLD_PIN` also runs).
 */
export function repairWorld(): SnapWorld {
  const w = simRepairWorld();
  return simWorld(w.sim, w.drive);
}
/**
 * The sortie world (GH-3261): a jet and a helicopter bomb a hulk, fly home, land and are armed again. The only world with a type that has a `sortie`,
 * and so the one in which the home columns and `airWant` move. It is the sim package's own (`sortie-world.test-helper.ts`, which `SORTIE_WORLD_PIN`
 * and `sortie.test.ts` also run).
 */
export function sortieWorld(): SnapWorld {
  const w = simSortieWorld();
  return simWorld(w.sim, w.drive);
}
/**
 * The magazine world (GH-3016): a truck's cannon and a crew's launcher run dry. The only world with a weapon `magazine`, and so the one in
 * which `storesLeft` moves; its launcher also gives `prStructure` a shell in flight at a house. The world is the sim package's own (`magazine-world.test-helper.ts`, which `MAGAZINE_WORLD_PIN` and
 * `magazine.test.ts` also run).
 */
export function magazineWorld(): SnapWorld {
  const w = simMagazineWorld();
  return simWorld(w.sim, w.drive);
}
/**
 * The restock world (GH-3282, missile resupply S2): a carrier, a camp nobody owns and an owned workshop hand rounds back to four missile
 * teams, one of them riding. The only world that registers a `restock_s` effect, and so the one in which `auraRestock` and `restockClock`
 * move (and in which `storesLeft` goes back UP). The world is the sim package's own (`restock-world.test-helper.ts`, which
 * `RESTOCK_WORLD_PIN` also runs).
 */
export function restockWorld(): SnapWorld {
  const w = simRestockWorld();
  return simWorld(w.sim, w.drive);
}
/**
 * The breach world (GH-3031 S1): the only world built with the `breach` option. Side 0's breach team is ordered onto a held house at
 * tick 20, stops inside the reach at 85 and fires its charge at 125 (the cell inside is put out and routed; the team walks in at 137),
 * and its sappers bring a wall's tile down at 153 and are then held off automatic demolition. The only world in which `breachLive`
 * latches and `demoMode` moves (1 on the order, 0 at the charge, 2 on the sappers). The world is the sim package's own
 * (`breach-world.test-helper.ts`, which `BREACH_WORLD_PIN` and `player-breach.test.ts` also run).
 */
export function breachWorld(): SnapWorld {
  const w = simBreachWorld();
  return simWorld(w.sim, w.drive);
}
/**
 * The runs world (GH-73 B1): an engineer lays a test Jersey run south down the one open column of a boulder field, a tile at
 * a time, closing the last ground wheels could use; after it is done an anchor is added mid-match and cannot be snapped on
 * the vehicle mask. Until B3 makes a shipped type buildable as a run, the only world in which `siteDir`, `siteCursor` and
 * `runLive` move (and, its run being wheels-only, `barrierWheel` and `barrierLive`: in play one stands from the start only in First Light, GH-3271, or where the player builds one, and neither is a census world), and the only one in which `sealAnchorSkipped` does (a mask must have no open tile anywhere on the map).
 * The world is the sim package's own (`runs-world.test-helper.ts`).
 */
export function runsWorld(): SnapWorld {
  const w = simRunsWorld();
  return simWorld(w.sim, w.drive);
}
/**
 * The wire world (GH-73 B5): an engineer stakes a run of costed wire across the whole map, a squad wades it, a sapper blows one
 * tile of it and the squad walks back through the gap. The only census world in which a costed barrier stands, and so the one in which
 * `footCost` and `footCostLive` move (in play one stands from the start only in First Light, GH-3271, or where the player builds one; no versus menu offers a run). The world is the sim
 * package's own (`wire-world.test-helper.ts`).
 */
export function wireWorld(): SnapWorld {
  const w = simWireWorld();
  return simWorld(w.sim, w.drive);
}
/**
 * The field-budget world (GH-2779): on a 64 x 64 map, side 0 sends 160 (150 men, 10 trucks) east and side 1 sends 40 west in the same
 * tick, so each side's group order asks for more slot fields than its half of `FIELD_BUILD_BUDGET_CELLS`: each builds 32 (side 0 also its
 * trucks' anchor) and queues the rest (127 and 8). At tick 11 a newer order re-queues 30 of side 0's and a halt leaves 10 stale entries for
 * the drain to drop, and the second round of orders at 300 fills both lists again. The only census world in which the deferred slot-field
 * lists (`fpNext`, `fpFirst`, `fpLast`, `fpCount`, `fpTile`, `fpDomain`, `fpAnchor`) move: no census world plays one of the big versus maps,
 * the only shipped worlds that reach a side's half. The world is the sim package's own (`field-budget-world.test-helper.ts`, which
 * `FIELD_BUDGET_WORLD_PIN` and `field-budget.test.ts` also run).
 */
export function fieldBudgetWorld(): SnapWorld {
  const w = simFieldBudgetWorld();
  return simWorld(w.sim, w.drive);
}
/**
 * The forward-camp world (GH-277 follow-on): an engineer raises a production work beside the authored camp, it completes at
 * tick 136 and opens a second production line at the tail of side 0's lines, and both lines take builds (one refused: a tank
 * is off the forward line's menu), a rally and a cancel. The only world in which a field work is staked, completed and
 * standing, and so the one in which `runtime.appendedAnchors`, the works rows and the structure columns of a raised work move
 * (a versus room never uses field works). The inputs are the sim package's own (`runtime-forward-world.test-helper.ts`).
 */
/**
 * A versus FIELD-WORKS room (the lead's ruling, 18 Nov 2026): KDF v KDF annihilation with `fieldWorks` on, so the room's runtime is
 * works-only and both seats raise from their own 1,000. Driven like the probe's works arm, statelessly: every round each side
 * with no site of its own raises the first work in `WORKS_ORDER` its purse covers, on `padFor`'s pad, through a `raiseWorks`
 * command (the room's path, priced by `matchTick`); its builders stay home while it can still afford one, and everyone else
 * attack-moves. Side 1's offers and sites move here (`worksOfferList1`, `worksSites1`), and both sides' works stand.
 */
export function fieldWorksWorld(map: MapId, seed: number): SnapWorld {
  const arr: Arrangement = ['kdf', 'kdf'];
  const config = validateConfig({ ...roomConfig(map, arr, seed), fieldWorks: true });
  if (config === null) throw new Error(`snapshot witness: no field-works config for ${map}`);
  const m = buildMatchWorld(config);
  const rt = m.runtime;
  if (rt === null || !m.fieldWorks) throw new Error(`snapshot witness: the ${map} field-works room built no works runtime`);
  const { sideOfEnd } = layoutOf(arr);
  const sim = m.sim;
  const hasSite = (side: 0 | 1): boolean => {
    const w = sim.works;
    for (let k = 0; k < w.alive.length; k++) if (w.alive[k] === 1 && w.side[k] === side) return true;
    return false;
  };
  const affords = (side: 0 | 1): boolean => rt.worksOffers(side).some((o) => o.left > 0 && o.logistics <= rt.logisticsOf(side));
  return {
    sim,
    runtime: rt,
    carried: [],
    anchors: anchorsOf(sim, rt),
    driveAt: (t) => {
      if (t % ORDER_EVERY_TICKS !== 0) return;
      for (const side of sideOfEnd) {
        if (hasSite(side)) continue;
        for (const typeId of WORKS_ORDER) {
          const offer = rt.worksOffers(side).find((o) => o.typeId === typeId);
          if (offer === undefined || offer.left < 1 || offer.logistics > rt.logisticsOf(side)) continue;
          const pad = padFor(m, typeId, side);
          if (pad === null) continue;
          sim.queueCommand({ kind: 'raiseWorks', side, works: typeId, x: pad[0], y: pad[1], ids: [] });
          break;
        }
      }
      const home = (side: 0 | 1, id: number): boolean => affords(side) && sim.unitTypes[sim.state.typeIdx[id]].canConstruct;
      order(sim, (side) => livingOf(sim, side).filter((id) => !home(side, id)), sideOfEnd);
    },
    advanceOnce: () => void matchTick(m),
  };
}

/** The sim's versus works world (`runtime-versus-works-world.test-helper.ts`): a works-only runtime on a synthetic map, where side 1
 *  completes a production work and its line is appended at the tail of `lines[1]` (`appendedAnchors1`), which no room can do (the
 *  forward camp is held out of a room's offer). */
export function versusWorksSimWorld(): SnapWorld {
  const { sim, rt } = versusWorksWorld();
  return {
    sim,
    runtime: rt,
    carried: [],
    anchors: anchorsOf(sim, rt),
    driveAt: (t) => versusWorksDrive(sim, rt, t),
    advanceOnce: () => versusWorksAdvance({ sim, rt }),
  };
}

export function forwardCampWorld(): SnapWorld {
  const { sim, rt } = forwardWorld();
  return {
    sim,
    runtime: rt,
    carried: [],
    anchors: anchorsOf(sim, rt),
    driveAt: (t) => forwardDrive(rt, t),
    advanceOnce: () => forwardAdvance({ sim, rt }),
  };
}
/**
 * The high-ground world (GH-3293): two squads walk up a rise each; one holds it until it pays (tick 252), the other leaves unpaid at 238.
 * The only world made to move `runtime.riseHold` and `runtime.risePaid`: before it, the two rows moved, or not, with how some fight of a
 * versus room fell out. The world is the sim package's own (`rise-world.test-helper.ts`).
 */
export function riseWorld(): SnapWorld {
  const { sim, rt } = simRiseWorld();
  return {
    sim,
    runtime: rt,
    carried: [],
    anchors: anchorsOf(sim, rt),
    driveAt: (t) => riseDrive(sim, t),
    advanceOnce: () => riseAdvance({ sim, rt }),
  };
}
export function goldenEconomy(): SnapWorld {
  const ew = economySetup(ECONOMY_SEED);
  return {
    sim: ew.sim,
    runtime: ew.rt,
    // The replay's own record and driver fields (the runtime is restored natively, not carried).
    carried: [ew.run, ew],
    anchors: anchorsOf(ew.sim, ew.rt),
    driveAt: (t) => economyDrive(ew, t),
    advanceOnce: () => economyAdvance(ew, ew.sim.tickCount),
  };
}

// ---- plans ------------------------------------------------------------------------------------

/** A long world: a cut every 1,200 ticks and at four prime offsets, each running `horizon`; a tail from 600. */
export function longPlan(end: number, horizon = 1200): Plan {
  const set = new Set<number>();
  for (let T = 1200; T + horizon <= end; T += 1200) set.add(T);
  for (const p of [97, 1013, 4999, 11003]) if (p + horizon <= end) set.add(p);
  return { Ts: Array.from(set).sort((a, b) => a - b), horizon, tailFrom: 600, end };
}

/**
 * A golden world: a cut every 25 ticks (every 50 in the long economy replay) and at 97, each
 * running 300; a tail from 100. These are the only worlds whose scripts dig, garrison, demolish
 * and wound, and several of those states last well under 100 ticks, so the cuts are close.
 */
export function goldenPlan(end: number): Plan {
  const step = end <= 1000 ? 25 : 50;
  const tailFrom = 100;
  const set = new Set<number>([0, 97]);
  for (let T = step; T + 300 <= end; T += step) if (T !== tailFrom) set.add(T);
  return { Ts: Array.from(set).sort((a, b) => a - b), horizon: 300, tailFrom, end };
}

/** `plan` with more cuts after its own and a longer run: the late cuts are in `Ts` (ascending, none equal to the tail), `end` moves out so each can run its horizon. */
function lateCuts(plan: Plan, late: readonly number[], end: number): Plan {
  return { ...plan, Ts: [...plan.Ts, ...late], end };
}

const MIRROR_SEEDS = [1000, 8919] as const;
const MIRROR_END = 24000;
/** The stress world is the slow one: 256 entities, run to 6,000 ticks only. */
const STRESS_END = 6000;
const ECONOMY_CELLS = [
  { map: 'tel_marum', arr: ['kdf', 'sarim'], seed: 1000 },
  { map: 'wadi_tarfan', arr: ['kdf', 'sarim'], seed: 8919 },
  { map: 'wadi_tarfan', arr: ['sarim', 'kdf'], seed: 16838 },
] as const satisfies readonly { map: MapId; arr: readonly [Faction, Faction]; seed: number }[];

/** Every world of the matrix, in the order they run. */
export function worldSpecs(): WorldSpec[] {
  const out: WorldSpec[] = [];
  for (const map of VERSUS_FAIR_MAPS as readonly MapId[]) {
    for (const seed of MIRROR_SEEDS) out.push({ id: `mirror ${map} ${seed}`, plan: longPlan(MIRROR_END), build: () => mirrorWorld(map, seed) });
  }
  for (const c of ECONOMY_CELLS) {
    out.push({ id: `economy ${c.map} ${c.arr.join('/')} ${c.seed}`, plan: longPlan(MIRROR_END), build: () => economyWorld(c.map, c.arr, c.seed) });
  }
  out.push({
    id: 'tunnels tel_marum kdf/sarim 1000 (answer)',
    plan: longPlan(MIRROR_END),
    build: () => economyWorld('tel_marum', ['kdf', 'sarim'], 1000, 'answer'),
  });
  out.push({
    id: 'rescue tel_marum kdf/sarim 1000',
    // Cuts every 50 ticks: the stretcher walk, the lift, the admission and the rejoin each last a few hundred ticks.
    plan: goldenPlan(1500),
    build: () => economyWorld('tel_marum', ['kdf', 'sarim'], 1000, undefined, true),
    // The world exists for a man carried to the camp, admitted, treated and sent back: a squad with a scar.
    exercised: (a) => {
      let scarred = 0;
      for (let i = 0; i < a.sim.entityCount; i++) if (a.sim.state.scars[i] > 0) scarred++;
      return scarred > 0 ? null : 'the rescue world stopped rescuing: no squad took a man back by its end';
    },
  });
  out.push({
    id: 'stress tel_marum 256 entities 1000',
    plan: longPlan(STRESS_END),
    build: () => stressWorld('tel_marum', 1000),
    // The world exists for a flow-field pool past its 128 cap (every field live) and a full entity table.
    exercised: (a) =>
      a.sim.flowFieldCount > 128 && a.sim.entityCount === a.sim.capacity
        ? null
        : `the stress world stopped stressing: ${a.sim.flowFieldCount} flow fields (need more than 128), ${a.sim.entityCount} of ${a.sim.capacity} entities`,
  });
  out.push({ id: 'golden battle (1000)', plan: goldenPlan(1000), build: goldenBattle });
  out.push({ id: 'golden relief (900)', plan: goldenPlan(900), build: goldenRelief });
  out.push({ id: 'golden orders (900)', plan: goldenPlan(900), build: goldenOrders });
  out.push({ id: 'golden wounded (600)', plan: goldenPlan(600), build: goldenWounded });
  out.push({
    id: 'golden setup (600)',
    // Cuts around every edge of the set-up: before any Ready (0, 19), between side 1's Ready (20) and side 0's (40) at 21 and 39,
    // right after the early bell is armed (41), mid-set-up (97), the tick before the bell (139), the bell tick itself (140), the
    // first tick after it (141), and well into the fight (250). The horizon is 150, so the last cut ends inside the 600 ticks.
    plan: { Ts: [0, 19, 21, 39, 41, 97, 139, 140, 141, 250], horizon: 150, tailFrom: 100, end: 600 },
    build: goldenSetup,
    exercised: (a) => {
      const it = internals(a.sim) as unknown as { setupLive: boolean; setupUntil: number; readyMask: number };
      if (!it.setupLive) return 'the set-up world stopped beginning a set-up: setupLive is false at its end';
      if (it.readyMask !== 3) return `the set-up world stopped pressing Ready: readyMask ${it.readyMask} at its end (need 3)`;
      if (it.setupUntil !== 140) return `the set-up world's early bell moved: setupUntil ${it.setupUntil} at its end (need 140)`;
      return null;
    },
  });
  out.push({
    id: 'golden formations (1100)',
    // Cuts early in the march (40: the pace cap live, nobody has reached a checkpoint), mid-march and mid-dress (110: a Column member waiting, the dress clock running, the pace capped), before the ring
    // arrives (150), while the ring arms (200, 300, 350), mid-rescue (250: the Column's medic OUT) and coming home from it
    // (380), with the group found by fire and marked (445: `fgPending` set, the one column whose life crosses a tick
    // boundary), after it has sprung (450: the side-1 Column is in contact, state 3, its quiet clock restarting at every
    // exchange), mid-sortie (700: the Attack's helicopter and drone OUT) and mid-return (930: both RETURN). The horizon is
    // 150 so the last cut ends inside the 1100 ticks (GH-859 P1b Task 3 moved the spring from 404 to 445; Task 5 lengthened
    // the world from 600 to 1000 ticks for the return at 910, and the run to 1100 for the last cut).
    plan: { Ts: [0, 40, 110, 150, 200, 250, 300, 350, 380, 445, 450, 700, 930], horizon: 150, tailFrom: 100, end: 1100 },
    build: goldenFormations,
    exercised: (a) => {
      const it = internals(a.sim) as unknown as { fmLive: boolean; fgState: Uint8Array; fmHomeX: Int32Array };
      if (!it.fmLive) return 'the formation world stopped ordering formations: fmLive is still false at its end';
      if (!it.fgState.some((st) => st === 3)) return 'the formation world stopped making contact: no group ends in state 3 (contact)';
      // The calls are over by the end of the run (everyone is home), so the drive's history says who went out and who came back:
      // each of the three answerers must have been OUT (a sortie of each kind, a rescue) and RETURN (a way home).
      const seen = FORMATION_DUTIES_SEEN.get(a.sim);
      if (seen === undefined) return 'the formation world kept no duty history';
      for (const name of ['helicopter', 'drone', 'medic']) {
        if (!seen.out.has(name)) return `the formation world stopped calling: the ${name} was never out on a call`;
        if (!seen.ret.has(name)) return `the formation world stopped bringing its answerers home: the ${name} was never on its way back`;
      }
      if (!it.fmHomeX.some((x) => x !== 0)) return 'the formation world stopped calling: every fmHome is empty';
      return null;
    },
  });
  out.push({
    id: 'group spread (600)',
    plan: goldenPlan(600),
    build: spreadWorld,
    exercised: (a) => {
      const it = internals(a.sim) as unknown as { spreadLive: boolean; spreadGoal: Uint8Array };
      if (!it.spreadLive) return 'the group-spread world stopped giving a spread order: spreadLive is still false at its end';
      if (!it.spreadGoal.some((f) => f === 1)) return 'the group-spread world stopped flagging units: no spreadGoal is set at its end';
      const held = Array.from(a.sim.state.garrisonedIn).filter((g, i) => i < a.sim.entityCount && g >= 0).length;
      return held === 6 ? null : `the group-spread world stopped spreading: ${held} of 6 squads are inside a house at its end`;
    },
  });
  out.push({
    id: `compound gate (${GATE_WORLD_TICKS})`,
    // Cuts through every phase of both swings: shut with the families pressing (120), mid-opening (180), open with the
    // families in the gate (300), mid-closing (380), shut again (450, 900), the second opening (1040) and the open gate
    // behind the third family (1100). The horizon is 150 so the last cut ends inside the run.
    plan: { Ts: [0, 120, 180, 300, 380, 450, 900, 1040, 1100], horizon: 150, tailFrom: 100, end: GATE_WORLD_TICKS },
    build: gateWorld,
    exercised: (a) => {
      const it = internals(a.sim) as unknown as { gateLive: boolean };
      if (!it.gateLive) return 'the gate world stopped raising a gate: gateLive is false at its end';
      return null;
    },
  });
  out.push({
    id: `fires on civilians (${CIV_FIRE_WORLD_TICKS})`,
    // Before the flag (20), the flag set with the crowd standing (42), mid-crowd (56), the crowd down (100), the KDF squad
    // walking in (320) and the firefight (450). The horizon is 120 so the last cut ends inside the run.
    plan: { Ts: [0, 20, 42, 56, 100, 320, 450], horizon: 120, tailFrom: 200, end: CIV_FIRE_WORLD_TICKS },
    build: civFireWorld,
    exercised: (a) => {
      const it = internals(a.sim) as unknown as { civFireLive: boolean };
      if (!it.civFireLive) return 'the fires-on-civilians world stopped flagging a shooter: civFireLive is false at its end';
      return null;
    },
  });
  out.push({
    id: `aircraft-only end rule (${AIR_ONLY_WORLD_TICKS})`,
    // Before the fall (0, 99), the clock just started (101), mid-grace (400), the ground unit refielded (702), the second clock (902), and
    // mid-grace again (1500, 2150, past the loss). The horizon is 150 so the last cut ends inside the run.
    plan: { Ts: [0, 99, 101, 400, 702, 902, 1500, 2150], horizon: 150, tailFrom: 200, end: AIR_ONLY_WORLD_TICKS },
    build: airOnlyWorld,
    exercised: (a) => (a.sim.airOnlyLost(0) ? null : 'the aircraft-only world stopped losing: side 0 is not lost by the rule at its end'),
  });
  out.push({
    id: `devices (${DEVICE_WORLD_TICKS})`,
    // Before the order (0, 9), the searcher a tick short of its find of device 2 and just after it (44, 46; GH-7 S2), the tank a tick
    // short of device 1 (79), device 1 spent (81), the squad a tick short of device 0 (96), both spent (98), the searcher walking onto
    // device 2 under its defuse order (140), stopped beside it (170), mid-clock (190), a tick short of clearing it (208) and cleared
    // (210; GH-7 S3), and late (250). The horizon is 120 so the last cut ends inside the run.
    plan: { Ts: [0, 9, 44, 46, 79, 81, 96, 98, 140, 170, 190, 208, 210, 250], horizon: 120, tailFrom: 100, end: DEVICE_WORLD_TICKS },
    build: deviceWorld,
    exercised: (a) => {
      const it = internals(a.sim) as unknown as { dvAlive: Uint8Array };
      if (it.dvAlive[0] !== 0 || it.dvAlive[1] !== 0 || it.dvAlive[2] !== 0) return 'the device world stopped setting off devices 0 and 1 and defusing device 2';
      if (a.sim.deviceContactLevel(0, 2) !== 2) return 'the device world stopped finding device 2 (GH-7 S2)';
      return null;
    },
  });
  out.push({
    id: `runs (${RUNS_WORLD_TICKS})`,
    // The run queued (2), its first tile staked (19), each later tile mid-build (91, 152, 213, 274, 335), the last tile about
    // to complete (394), the run just ended (396) and the anchor just skipped (421). The horizon is 90 so the last cut ends
    // inside the run.
    plan: { Ts: [0, 2, 3, 19, 91, 152, 213, 274, 335, 394, 396, 421], horizon: 90, tailFrom: 100, end: RUNS_WORLD_TICKS },
    build: runsWorld,
    exercised: (a) => {
      const it = internals(a.sim) as unknown as { runLive: boolean; sealAnchorSkipped: number; blockedVehicleMask: Uint8Array };
      if (!it.runLive) return 'the runs world stopped laying a run: runLive is false at its end';
      for (let y = 0; y < RUNS_H; y++) {
        if (it.blockedVehicleMask[y * RUNS_W + RUNS_X] === 0) return `the runs world stopped finishing its run: (${RUNS_X}, ${y}) is open to wheels at its end`;
      }
      if (it.sealAnchorSkipped !== 1) return `the runs world stopped skipping its anchor: sealAnchorSkipped is ${it.sealAnchorSkipped} at its end`;
      return null;
    },
  });
  out.push({
    id: `ordered repair (${REPAIR_WORLD_TICKS})`,
    // Both engineers walking (40), the worker in place on the stuck hull (150), under fire (400), the crew clock running after the
    // fire (1000), the hull moving (1420), the hand-over to the stand-by (1910), mid-GEAR after it (2000), mid-GUN (2400) and the job's
    // end (2700, the gun at 2719 and the done at 2720 inside the horizon). The horizon is 150 so the last cut ends inside the run.
    plan: { Ts: [0, 40, 150, 400, 1000, 1420, 1910, 2000, 2400, 2700], horizon: 150, tailFrom: 200, end: REPAIR_WORLD_TICKS },
    build: repairWorld,
    exercised: (a) => {
      const it = internals(a.sim) as unknown as { repairLive: boolean };
      if (!it.repairLive) return 'the repair world stopped ordering a repair: repairLive is false at its end';
      return a.sim.state.firepowerKilled.some((f, i) => i < a.sim.entityCount && f !== 0)
        ? 'the repair world stopped finishing its job: a gun is still out at its end'
        : null;
    },
  });
  out.push({
    id: `sorties (${SORTIE_WORLD_TICKS})`,
    // On its pad (0), out, on the way home, gliding in, being armed, with an order waiting, out again, and waiting where its camp was.
    plan: { Ts: [0, 60, 150, 220, 330, 430, 600, 760, 900, 1200], horizon: 150, tailFrom: 200, end: SORTIE_WORLD_TICKS },
    build: sortieWorld,
    exercised: (a) => (a.sim.state.airState[0] === 2 && a.sim.state.airWant[0] === 6 ? null : 'the sortie world stopped bringing its jet home to wait for a camp'),
  });
  out.push({
    id: `magazines (${MAGAZINE_WORLD_TICKS})`,
    // Full (0), part-spent, both dry, and late. The horizon is 150 so the last cut ends inside the run.
    plan: { Ts: [0, 20, 40, 60, 80, 90, 120, 200, 300], horizon: 150, tailFrom: 100, end: MAGAZINE_WORLD_TICKS },
    build: magazineWorld,
    exercised: (a) => {
      const left = a.sim.state.storesLeft;
      return left[0] === 0 && left[2] === 0 ? null : 'the magazine world stopped running its cannon and its launcher dry';
    },
  });
  out.push({
    id: `restock (${RESTOCK_WORLD_TICKS})`,
    // Covered and counting from the first aura tick (0, 5), the clock stopped by a shot (30, 150), a tick short of the first round and
    // the tick after it (198, 200: the cell's, at 199), a team under fire (400), the hull in reach and the kept rounds spent (570, 600),
    // a clock mid-count (850), the round and its shot (881), the camp's first (901), the team aboard and the carrier on the road (1020,
    // 1100), a rider being handed rounds (1300) and a tick short of the last (1458). The horizon is 120 so the last cut ends inside the run.
    plan: { Ts: [0, 5, 30, 150, 198, 200, 400, 570, 600, 850, 881, 901, 1020, 1100, 1300, 1458], horizon: 120, tailFrom: 100, end: RESTOCK_WORLD_TICKS },
    build: restockWorld,
    exercised: (a) => {
      const it = internals(a.sim) as unknown as { restockLive: boolean; auraRestock: Int32Array };
      if (!it.restockLive) return 'the restock world stopped registering a supply point: restockLive is false at its end';
      // Ids in spawn order: the saver 0 (riding at the end), the camper 3, the walker 4, the cell 9.
      const left = a.sim.state.storesLeft;
      if (left[0] !== 2 || left[6] !== 4 || left[8] !== 2 || left[18] !== 4) return 'the restock world stopped handing its rounds back';
      return it.auraRestock[0] === 100 && a.sim.state.carriedBy[0] === 1 ? null : 'the restock world stopped restocking its rider';
    },
  });
  out.push({
    id: `breach (${BREACH_WORLD_TICKS})`,
    // Before the order (0, 19), on it and walking (21, 60), a tick short of the stop and on the clock's first tick (84, 86), mid-clock
    // (105), a tick short of the charge (124), the men out and the team walking in (126), a tick short of the door and inside (136,
    // 138), the wall a tick short of falling and down (152, 154), and late (200, 250). The horizon is 120 so the last cut ends inside
    // the run.
    plan: { Ts: [0, 19, 21, 60, 84, 86, 105, 124, 126, 136, 138, 152, 154, 200, 250], horizon: 120, tailFrom: 100, end: BREACH_WORLD_TICKS },
    build: breachWorld,
    exercised: (a) => {
      const it = internals(a.sim) as unknown as { demoMode: Uint8Array; breachLive: boolean; garrisonedIn: Int32Array; stAlive: Uint8Array };
      if (!it.breachLive) return 'the breach world stopped taking its breach order';
      if (it.garrisonedIn[1] !== 0 || it.stAlive[0] !== 1) return 'the breach world stopped breaching its house and walking the team in';
      if (it.stAlive[1] !== 0 || it.demoMode[2] !== 2) return 'the breach world stopped bringing its wall down and holding the sappers off';
      return null;
    },
  });
  out.push({
    id: `wire (${WIRE_WORLD_TICKS})`,
    // Before any wire (0, 2), the first tile's cost just on (20), half the run (200), the tick after the last tile rises under the
    // squad's field (425), the squad inside the wire (500, 540), the sapper at work (700), the tick after its tile falls (800) and
    // the squad in the gap (910). The horizon is 100 so the last cut ends inside the run.
    plan: { Ts: [0, 2, 20, 200, 425, 500, 540, 700, 800, 910], horizon: 100, tailFrom: 100, end: WIRE_WORLD_TICKS },
    build: wireWorld,
    exercised: (a) => {
      const it = internals(a.sim) as unknown as { footCostLive: boolean; footCost: Uint8Array };
      if (!it.footCostLive) return 'the wire world stopped staking wire: footCostLive is false at its end';
      for (let y = 0; y < WIRE_H; y++) {
        const want = y === WIRE_CUT_Y ? 0 : WIRE_COST;
        const got = it.footCost[y * WIRE_W + WIRE_X];
        if (got !== want) return `the wire world's column is wrong at its end: (${WIRE_X}, ${y}) costs ${got}, not ${want}`;
      }
      return null;
    },
  });
  out.push({
    id: `field-build budget (${FIELD_BUDGET_WORLD_TICKS})`,
    // Before the order (0, 10), mid-queue after it (11) and after the newer order (12), nearly drained (13), empty (100), and the second big order's
    // queue (301). The horizon is 150 so the last cut ends inside the run.
    plan: { Ts: [0, 10, 11, 12, 13, 100, 301], horizon: 150, tailFrom: 200, end: FIELD_BUDGET_WORLD_TICKS },
    // No `exercised` check: the queue is empty again at the end by design, and the census's own moved-rows read is what proves the
    // seven queue rows move in this world and nowhere else.
    build: fieldBudgetWorld,
  });
  out.push({ id: `golden economy (${ECONOMY_TICKS})`, plan: goldenPlan(ECONOMY_TICKS), build: goldenEconomy });
  out.push({
    id: `forward camp (${FWD_TICKS})`,
    // Cuts every 25 ticks from 0 to 200 (a site staked at 2, the work under way, the line opening at 136, the first item queued at
    // 250 is a cut away) and then every 25 to the end: each phase of the work's life is a snapshot.
    plan: { Ts: [0, 1, 2, 3, 97, 135, 136, 137, 250, 251, 260, 300, 350], horizon: 150, tailFrom: 100, end: FWD_TICKS },
    build: forwardCampWorld,
    // The world exists for an appended line: the work stands, the line is the tail of side 0's lines, and both lines built.
    exercised: (a) => {
      const rt = a.runtime;
      if (rt === null) return 'the forward-camp world lost its runtime';
      const lines = rt.productionLines(0);
      if (lines.length !== 2 || !lines[1].appended) return `the forward-camp world stopped opening its line: ${lines.length} lines, the second appended = ${String(lines[1]?.appended)}`;
      if (rt.worksOffers()[0]?.left !== 0) return 'the forward-camp world stopped spending its work count';
      return null;
    },
  });
  out.push({
    id: `high ground (${RISE_TICKS})`,
    // Before the climb (0), both counts just begun (60) and mid-count (97, 150), one rise given up (240), the other a tick short of
    // paying and the tick it pays (251, 252), the paid rise still held (300) and left (450). The horizon is 200 so the last cut ends
    // inside the run.
    plan: { Ts: [0, 60, 97, 150, 240, 251, 252, 300, 450], horizon: 200, tailFrom: 100, end: RISE_TICKS },
    build: riseWorld,
    // No camp, so nothing is delivered and nothing queues a rally: the CLI checks that this stays true.
    noQueuedBoundary: 'the high-ground world has no camp, so it delivers no unit and queues no rally order after a tick',
    // The world exists for one rise paid and one not: the 30 intel is the first squad's alone.
    exercised: (a) => (a.runtime?.intel === 30 ? null : `the high-ground world stopped paying one rise of two: ${String(a.runtime?.intel)} intel at its end (need 30)`),
  });
  out.push({
    id: 'field works tel_marum kdf/kdf 1000',
    // Cuts every 50 ticks through the first works (staked at 1, built in 20-40 s) and on into the fight, then four late cuts (GH-1360 S4): the room's two ends now start in the assembly layout,
    // and the first unit to target a structure (`curStructure`, the other side's works) does so only at ticks 2959-2978 and 3529-3600 (92 frames in two bursts), where it did from tick 1322
    // for 1,348 frames when the ends stood on the tables' offsets. The census is read at each cut and at the world's end: with cuts only to 1500 (and the world ending there) no cut of any
    // witness world held the column moved, and it read "curStructure never moved in any witness world". These cuts land inside the bursts (2960, 2970, 3550, 3580), and each runs its
    // 300 ticks, so the world now ends at 3880. (A cut set that falls between the bursts, 2900, 3000, 3500, 3650, also reads it moved, because a slot keeps its last target after the
    // unit stops: these are sufficient, not minimal.)
    plan: lateCuts(goldenPlan(1500), [2960, 2970, 3550, 3580], 3880),
    build: () => fieldWorksWorld('tel_marum', 1000),
    // A works-only runtime runs no production, so it delivers no unit and queues no rally order after a tick: no frame of it ends
    // with a queued command (the CLI checks that this stays true).
    noQueuedBoundary: 'a works-only runtime (versus field works) delivers no unit, so it queues no rally order after a tick',
    // The world exists for SIDE 1 raising: a work of its own stands (or stood) and it spent from its own purse.
    exercised: (a) => {
      const rt = a.runtime;
      if (rt === null) return 'the field-works world lost its runtime';
      if (rt.logisticsOf(1) >= 1000) return 'the field-works world stopped spending side 1\'s purse';
      if (rt.worksOffers(1).every((o) => o.left === o.max)) return 'the field-works world stopped raising side 1\'s works';
      return null;
    },
  });
  out.push({
    id: `versus works (sim world, ${VW_TICKS})`,
    // Both sides staking (3), side 1's camp mid-build (100) and complete with its line appended (150), side 1's post charged and
    // walking (200) and cancelled part-built (330).
    plan: { Ts: [0, 3, 97, 100, 150, 200, 330], horizon: 60, tailFrom: 50, end: VW_TICKS },
    build: versusWorksSimWorld,
    // A works-only runtime runs no production, so it delivers no unit and queues no rally order after a tick: no frame of it ends
    // with a queued command (the CLI checks that this stays true).
    noQueuedBoundary: 'a works-only runtime (versus field works) delivers no unit, so it queues no rally order after a tick',
    exercised: (a) => {
      const rt = a.runtime;
      if (rt === null) return 'the versus works world lost its runtime';
      const lines = rt.productionLines(1);
      return lines.length === 1 && lines[0].appended ? null : `the versus works world stopped appending side 1's line: ${lines.length} lines`;
    },
  });
  return out;
}
// ---- one world --------------------------------------------------------------------------------

export interface WorldRun {
  readonly id: string;
  readonly forks: number;
  /** Everything wrong, over all forks; empty when the world is clean. */
  readonly problems: string[];
  /** Per fork, what was wrong with it (the Bs themselves are dropped). */
  readonly forkProblems: { readonly T: number; readonly horizon: number; readonly problems: string[] }[];
  /** Every `state` row that differed from tick 0 at any cut or at the end. */
  readonly moved: Set<string>;
  readonly garbledUnkeyedSlots: number;
  /** Whether the world has a runtime (so its frames can end with a queued command). */
  readonly hasRuntime: boolean;
  /** How many cuts found A's `commandQueue` / `runtimeQueue` non-empty. */
  readonly queuedCuts: { readonly command: number; readonly runtime: number };
  readonly wallMs: number;
}

export interface RunOptions {
  /** Applied to B right after the restore, poison and carry (a self-check's mutation). */
  readonly mutate?: (b: SnapWorld, a: SnapWorld) => void;
  /** Overrides the spec's plan (a self-check runs a short one). */
  readonly plan?: Plan;
  /** A runtime world gets one extra cut at a boundary with a queued command. Default true; false is the falsification. */
  readonly queuedCut?: boolean;
}

const isColumn = (v: unknown): v is ArrayBufferView => ArrayBuffer.isView(v) && !(v instanceof DataView);

/** Maps every typed-array own property of `a` to the same-named one of `b` (both plain records or class instances). */
function rebindColumns(rebind: Map<object, object>, a: object, b: object): void {
  for (const k of Reflect.ownKeys(a)) {
    const va = (a as Record<string | symbol, unknown>)[k];
    const vb = (b as Record<string | symbol, unknown>)[k];
    if (isColumn(va) && isColumn(vb)) rebind.set(va, vb);
  }
}

/**
 * What exists once per world and must never cross: the anchors (the sim, the runtime, the mission, the
 * context), the carried roots, and EVERY sim column. A driver that holds a sim column, or the sim or the
 * runtime themselves, resolves to B's own after the restore and nothing is written: the carry would
 * otherwise repair, after the restore, the very rows the restore (and the pre-restore poison) are judged on.
 * (A driver's alias of a RUNTIME column is not in the table; `carryWorld` refuses to write into one.)
 */
export function rebindOf(b: SnapWorld, a: SnapWorld): Map<object, object> {
  const rebind = new Map<object, object>();
  if (a.anchors.length !== b.anchors.length || a.carried.length !== b.carried.length) throw new Error('snapshot witness: A and B carry different things');
  const ia = internals(a.sim);
  const ib = internals(b.sim);
  rebindColumns(rebind, ia, ib);
  for (const view of ['state', 'structures', 'works']) rebindColumns(rebind, ia[view] as object, ib[view] as object);
  rebindColumns(rebind, ia.rng as object, ib.rng as object);
  a.anchors.forEach((x, i) => rebind.set(x, b.anchors[i]));
  a.carried.forEach((x, i) => rebind.set(x, b.carried[i]));
  return rebind;
}

/**
 * `UnitType.woundedTypeIdx` is a lazy cache the sim writes ON the `unitTypes` config objects the
 * first time a man with wounds falls (`woundedTypeOf`): -1 until then, a pure function of the
 * registered types after. A is at tick T with the cache filled where a man has fallen; a fresh
 * B has it at -1, which `configDiff` reads as a config row that differs. Nothing is lost by it
 * (B resolves it, to the same index, at its first fall: the continued hash says so), so B asks
 * the sim's own resolver for exactly the types A has resolved, before the config check runs.
 */
function resolveLazyConfig(b: SnapWorld, a: SnapWorld): void {
  const ta = internals(a.sim).unitTypes as { woundedTypeIdx: number }[];
  const tb = internals(b.sim).unitTypes as { woundedTypeIdx: number }[];
  const resolve = (internals(b.sim) as unknown as { woundedTypeOf: (t: unknown) => number }).woundedTypeOf.bind(b.sim);
  ta.forEach((t, i) => {
    if (t.woundedTypeIdx >= 0 && tb[i].woundedTypeIdx < 0) resolve(tb[i]);
  });
}

/**
 * Settles the lazy config cache, then moves A's DRIVER data onto B's own driver objects, at A's tick T. Nothing of the
 * runtime crosses: it was restored natively by the sim witness. The carry throws before writing into any typed array B's
 * runtime or sim reaches (a driver must never repair a column the restore is judged on).
 */
export function carryWorld(b: SnapWorld, a: SnapWorld): void {
  resolveLazyConfig(b, a);
  if (a.carried.length === 0) return;
  const rebind: Rebind = rebindOf(b, a);
  const columns = columnsReachableFrom(b.runtime ?? b.sim);
  a.carried.forEach((x, i) => carryOnto(b.carried[i], x, rebind, columns));
}

function carriedDiffOf(b: SnapWorld, a: SnapWorld): string | null {
  const rebind: Rebind = rebindOf(b, a);
  for (let i = 0; i < a.carried.length; i++) {
    const d = carriedDiff(a.carried[i], b.carried[i], `carried[${i}]`, rebind);
    if (d !== null) return d;
  }
  return null;
}

export function problemsOf(v: SeriesForkVerdict<SnapWorld>): string[] {
  const label = `T=${v.T}+${v.horizon}`;
  const out: string[] = [];
  if (v.configDifference !== null) out.push(`${label}: a config row differs after the restore (${v.configDifference})`);
  if (!v.roundTripEqualAtT) out.push(`${label}: the restored world does not re-encode to its own bytes`);
  if (v.hashDivergedAt !== null) out.push(`${label}: the hash diverged at tick ${v.hashDivergedAt}`);
  if (!v.encodingEqualAtEnd) out.push(`${label}: the encodings differ at the end (${v.firstDifference ?? '?'})`);
  if (v.b.carried.length > 0) {
    if (v.b.carriedDiffAtEnd === undefined) out.push(`${label}: the driver comparison never ran`);
    else if (v.b.carriedDiffAtEnd !== null) out.push(`${label}: the driver data differs at the end (${v.b.carriedDiffAtEnd})`);
  }
  return out;
}

/**
 * The frame boundaries at which the command queue is NOT empty. In a world with a runtime `step`
 * queues the rally order of a unit it has just delivered AFTER the tick, so on a handful of
 * boundaries (14 in 6,000 ticks of an economy room) a snapshot is cut with a queued command, and
 * the queues are snapshot state. Returned in ascending order, boundary `t` meaning "A at tick
 * `t`, before its inputs": exactly where a cut is taken.
 */
export function queuedBoundaries(spec: WorldSpec, end: number): { command: number[]; runtime: number[] } {
  const w = spec.build();
  const out = { command: [] as number[], runtime: [] as number[] };
  for (let t = 0; t < end; t++) {
    w.driveAt(t);
    w.advanceOnce();
    const self = internals(w.sim);
    if ((self.commandQueue as unknown[]).length > 0) out.command.push(t + 1);
    if ((self.runtimeQueue as unknown[]).length > 0) out.runtime.push(t + 1);
  }
  return out;
}

/**
 * `plan` plus one cut at a boundary whose command queue is non-empty (the first that fits), so a
 * runtime world's matrix always snapshots a queued command at least once. Nothing is moved: the
 * other cuts stay exactly where the plan put them.
 */
export function withQueuedCut(plan: Plan, queued: readonly number[]): Plan {
  const T = queued.find((t) => t > 0 && t + plan.horizon <= plan.end && t !== plan.tailFrom && !plan.Ts.includes(t));
  if (T === undefined) return plan;
  return { ...plan, Ts: [...plan.Ts, T].sort((x, y) => x - y) };
}

/** Plays one world's series: A once, a fork at every cut, the census read at every cut. */
export function runWorld(spec: WorldSpec, opts: RunOptions = {}): WorldRun {
  const started = performance.now();
  const base = spec.build(); // the world at tick 0, for the census
  const wanted = opts.plan ?? spec.plan;
  const plan = base.runtime === null || opts.queuedCut === false ? wanted : withQueuedCut(wanted, queuedBoundaries(spec, wanted.end).command);
  if (plan.Ts.includes(plan.tailFrom)) throw new Error(`snapshot witness: ${spec.id}: tailFrom ${plan.tailFrom} is also a cut`);
  const moved = new Set<string>();
  const readCensus = (a: SnapWorld): void => {
    for (const name of stateRowsMoved(base.sim, a.sim, base.runtime !== null && a.runtime !== null ? { base: base.runtime, now: a.runtime } : undefined)) moved.add(name);
  };
  let builds = 0;
  const queuedCuts = { command: 0, runtime: 0 };
  const exercisedProblems: string[] = [];
  const verdicts = forkWitnessSeries<SnapWorld>({
    build: () => {
      const w = spec.build();
      if (builds++ === 0) w.isA = true;
      return w;
    },
    drive: (w, t) => w.driveAt(t),
    advance: (w) => {
      w.advanceOnce();
      if (w.isA === true) {
        if (w.sim.tickCount === plan.end) {
          readCensus(w);
          const missing = spec.exercised?.(w) ?? null;
          if (missing !== null) exercisedProblems.push(missing);
        }
      } else if (w.parent !== undefined && w.endsAt === w.sim.tickCount && w.carried.length > 0) {
        w.carriedDiffAtEnd = carriedDiffOf(w, w.parent);
      }
    },
    hash: hashOfWorld,
    hashEvery: 20,
    afterRestore: (b, a) => {
      carryWorld(b, a);
      b.parent = a;
      b.endsAt = a.sim.tickCount === plan.tailFrom ? plan.end : a.sim.tickCount + plan.horizon;
      readCensus(a);
      const self = internals(a.sim);
      if ((self.commandQueue as unknown[]).length > 0) queuedCuts.command++;
      if ((self.runtimeQueue as unknown[]).length > 0) queuedCuts.runtime++;
    },
    poison: true,
    ...(opts.mutate === undefined ? {} : { mutate: opts.mutate }),
    Ts: plan.Ts,
    horizon: plan.horizon,
    tailFrom: plan.tailFrom,
    endTick: plan.end,
  });
  const problems: string[] = [...exercisedProblems];
  const forkProblems: WorldRun['forkProblems'] = [];
  let garbled = 0;
  for (const v of verdicts) {
    const p = problemsOf(v);
    problems.push(...p);
    forkProblems.push({ T: v.T, horizon: v.horizon, problems: p });
    garbled += v.garbledUnkeyedSlots;
  }
  return { id: spec.id, forks: verdicts.length, problems, forkProblems, moved, garbledUnkeyedSlots: garbled, hasRuntime: base.runtime !== null, queuedCuts, wallMs: performance.now() - started };
}

// ---- the coverage census ----------------------------------------------------------------------

const rows = (names: string, reason: string): { readonly name: string; readonly reason: string }[] =>
  names.split(' ').map((name) => ({ name, reason }));

/**
 * `state` rows that no witness world ever moved, and why each is let off. Every entry names the
 * world that would cover it; a row that moves in the current matrix must NOT be listed (the
 * census fails on it: delete the entry). Found by running the matrix, 25 Oct 2026.
 */
export const SNAPSHOT_COVERAGE_EXEMPT: readonly { readonly name: string; readonly reason: string }[] = [
  ...rows(
    'elevation stRouteMask ' +
      'stProducesFor stExitX stExitY tnLength tnOwner tnCapacity tnTravelTicks tnDigRate tnDigger tnVentX tnVentY tunnelCount_ ' +
      'evacX evacY evacSide evacCount woundLive veterancy',
    'never moves after build in any witness world (written only by applyTerrain, addStructure, addTunnel, addEvacPoint, addUnitType and spawn at veterancy 0). ' +
      'Their RESTORE is proved in every fork regardless, because B\'s state rows are poisoned before `restoreSim` and a restore that skipped one fails; ' +
      'what is missing is a world in which the row holds a value other than its build value at a cut. Covered dynamically by a world that adds tunnels ' +
      'mid-match, or one that promotes veterancy and lays a new evacuation point. (The structure rows left this list on 4 Nov 2026: the forward-camp world raises a ' +
      'work mid-match, so structureCount_, stTypeIdx, stMaxHp, the centroid and bounds, stTiles and structureOfTile move. `aidPosts` left it on 18 Nov 2026: ' +
      'the field-works room raises aid posts mid-match.)'
  ),
  // `fwLive` and `unitAuraLive` are NOT here since 3 Nov 2026 (GH-707): the economy worlds' plan buys the Nemala medic team, an
  // aura carrier, a few seconds in, and spawning one turns both flags on mid-match. The census saw them move and said to delete
  // the exemption; every fork of those worlds restores them. The site, aura-rate and ownership columns below still never move.
  ...rows(
    'auraCompAt auraRepairTicks auraAccMult',
    'field works: the aura-repair columns. The forward-camp world (4 Nov 2026) stakes, builds and completes a work, so the site, progress, owner and builder rows moved and ' +
      'left this list, and the field-works room (18 Nov 2026) has side 1 raise works the other side sees, so `siteSide` and `stKnown` left it too; no work\'s aura covers a ' +
      'damaged vehicle with a component to repair, or an accuracy bonus, at a cut. Covered by a field-works world with a damaged vehicle in a repair area'
  ),
  ...rows('placedLive stChargeTicks stChargeBy', 'placed charges (setPlacedCharge): no witness driver sets one. Covered by a world whose driver places a charge on a structure'),
  ...rows(
    'auraSuppDecay auraRoutTicks auraDistribute auraWorkRate auraBuildRate auraSigMult ordCharges ordCooldown sigBoostUntil assaultUntil recoverUntil digSettle dugIn bornOfOfficer officerLive',
    'officers (GH-298, build plan GH-2796 S3, which declares every sim row of the officer work at once): no witness world fields an officer, so `officerLive` never ' +
      'latches and nothing writes a column. S5 to S7 write the order, dig-in and fallen-man rows. Covered by a world that spawns an officer (the officer world ' +
      'of `officer-world.test-helper.ts`, or S7\'s runtime world with an officer slot) once one joins the witness matrix'
  ),
  ...rows('beamTgt beamDwell beamHeat beamAt beamLock beamLive', 'beam weapons (stepBeam): no unit of any witness world carries one. Covered by a world that fields a beam unit'),
  ...rows('focusTarget focusLost', 'the attack order (right-click focus): no witness driver issues one, only attack-moves. Covered by a mirror world whose driver sends an `attack` order'),
  ...rows('boardGoal', 'embarking onto a transport: no witness driver issues board or air-carrier orders. Covered by a world that loads infantry into a carrier'),
  ...rows('patrolX patrolY patrolCount patrolIdx patrolLive patrolLegIds', 'patrol stances: no witness driver or placement sets one (the ambush stance, `stance` and `ambushRadiusSq`, moves in the golden formation world). Covered by a world whose units patrol'),
  ...rows('smoke smokeCooldown pendingStrikes', 'abilities reachable only from the player UI (smoke, fire-support strikes): no witness driver calls them. Covered by a world whose driver lays smoke and calls a strike'),
  // (airWant left this list at GH-3261: the sortie world's aircraft want EGRESS and REARM.)
  ...rows(
    'runtimeQueue',
    'runtime commands (build, setRally, cancelBuild) queued through `queueCommand`: every witness driver calls the runtime directly (`requestBuild`), and the golden economy\'s `command` variant ' +
      'drains its queue inside the same drive, so no boundary of any world holds one (scanned at every tick of every runtime world). Covered by a world whose frame queues a `build` command that the cut precedes (a room\'s frame applier)'
  ),
  // (prStructure left this list at GH-3016: the magazine world's launcher has a shell in flight at a house at a cut.)
  ...rows(
    'sepLive',
    'vehicle separation (GH-421): set once, by addUnitType, when a registered type declares a footprint, so it holds its build value at every cut. ' +
      'Its RESTORE is proved by the poisoned fork like every state row. Covered by a world that registers its first footprinted type mid-match'
  ),
  ...rows(
    'setupLive',
    'the set-up latch (GH-976): set once, by `beginSetup` before tick 0, so it holds its build value at every cut and in every world that has a set-up. ' +
      'Its RESTORE is proved by the poisoned fork like every state row. (setupUntil and readyMask DO move, in the golden set-up world: Ready arms the early bell.) ' +
      'Covered by a world that begins its set-up mid-build, which `beginSetup` forbids'
  ),
  ...rows(
    'gateLive',
    'the compound gate (GH-1438 E1): set once, by addStructure, when a structure of a gate type is raised, so it holds its build value at every cut ' +
      '(the gate world raises its gate before tick 0; stGateState, stGateTimer and stGateHold DO move there). Its RESTORE is proved by the poisoned fork like ' +
      'every state row. Covered by a world that raises its first gate mid-match'
  ),
  ...rows(
    'dvX dvY dvType dvOwner dvCount devLive',
    'mission-declared explosive devices (GH-7 S1): written only by addDevice, which refuses once the first tick has run, so they hold their build values at every cut ' +
      '(the device world places its three before tick 0; dvAlive and dvRng DO move there, at the two detonations, and so do GH-7 S2\'s dvContact and dvContactState, at the find, and GH-7 S3\'s defuseOrder and defuseTicks, at the defuse). Their RESTORE is proved by the poisoned fork like ' +
      'every state row, and by the sim package\'s `devices.test.ts` (forks cut before, between and after the detonations; a malformed table is refused). ' +
      'Covered by no world while devices are load-time only, which is the design (invariant 4: nothing outside the sim plants one mid-match)'
  ),
  ...rows(
    'sortieLive',
    'sorties (GH-3261): set once, by addUnitType, when a registered type has a `sortie`, so it holds its build value at every cut (the home ' +
      'columns DO move: the sortie world is delivered a second jet). Its RESTORE is proved by the poisoned fork like every state row. Covered by a world that registers its first such type mid-match'
  ),
  ...rows(
    'storesLive',
    'weapon magazines (GH-3016): set once, by addUnitType, when a registered type has a weapon `magazine`, so it holds its build value at every cut ' +
      '(`storesLeft` DOES move, in the magazine world). Its RESTORE is proved by the poisoned fork like every state row. Covered by a world that registers its first such type mid-match'
  ),
  ...rows(
    'restockLive',
    'missile resupply (GH-3282): set once, by addUnitType or addStructureType, when a registered type has a `restock_s` effect, so it holds its build value at every cut ' +
      '(`auraRestock` and `restockClock` DO move, in the restock world). Its RESTORE is proved by the poisoned fork like every state row. Covered by a world that registers its first such type mid-match'
  ),
  ...rows(
    'apsStockLive',
    'APS stock (GH-884): set once, by addUnitType, when a registered type declares `aps.reserve`, so it holds its build value at every cut. ' +
      'Its RESTORE is proved by the poisoned fork like every state row. Covered by a world that registers its first reserve-carrying type mid-match'
  ),
  ...rows(
    'prisoner rearSent prisonerBy prisonerGuard lastHostileTick surrenderExempt surrenderLive',
    'surrender and prisoners (GH-18): nothing writes these rows until `enableSurrender()`, and no witness world calls it (a versus room never does), so they hold their build values at every cut. ' +
      'Their RESTORE is proved in the sim package by "T12: a save taken mid-surrender carries every surrender row" (`surrender.test.ts`): cut with all seven off their build values, restored, ' +
      'hashed at once and on through the send-to-rear, and red when any one of them is dropped from the restore. Covered here by a campaign mission replay in which a broken enemy gives up'
  ),
  // GH-859 P1b: the fourteen formation march/call rows. Each task that makes the formation world move them
  // deletes its own line (the census fails an exemption whose row moved: "delete this exemption").
  // (fgQuiet fgCallX fgCallY left this list in Task 4: a group in contact counts the quiet clock and records its call point.)
  // (fmDuty left this list in Task 3: a member waiting at a checkpoint is duty WAIT, so the march moves it.)
  // (fmHomeX fmHomeY fgAway fgCalled left it in Task 5: the Column's medic answers a man down, the Attack's aircraft sortie.)
  // ---- the runtime's top-level `state` rows (snapshot S2 Task 5), named `runtime.<row>` ----
  // The matrix's runtime worlds are versus ECONOMY rooms (no authored objectives, triggers, waves, groups, ROE zones,
  // civilians, field works or ledger) and the golden economy replay (a bare mission with an income zone and a convoy).
  // Their RESTORE is proved in every fork regardless, because B's runtime `state` rows are poisoned before the restore
  // (an unbuilt `worksList` / `worksOfferList` excepted: null until something reads it, so there is nothing to garble) and a restore that
  // skipped one fails; what is missing is a world in which the row holds a value other than its build value at a cut.
  ...rows(
    'runtime.groups runtime.tags runtime.patrols',
    'placement groups, tags and patrol stances: no witness world places a unit with a `group`, a `tag` or a patrol (a versus room places from its faction menu, the golden economy two bare squads). ' +
      'Covered by a campaign mission replay whose placements carry groups, tags and a patrol'
  ),
  ...rows(
    'runtime.civFlight',
    'civilian flight (the fled and evacuated latches): no witness world has a civilian. Covered by a mission world with civilians, as the sim package\'s sink world has (it witnesses the row there, not here)'
  ),
  ...rows(
    'runtime.zoneDeductedAt runtime.roeScoreValue runtime.roeFailed runtime.roeGainTotal runtime.aimedAtWounded runtime.promotedValue',
    'the ROE score, its zone cooldown, the shot-at-a-wounded-man set and the promotion tally: no witness world has an ROE zone, a protected target, a wound or a veterancy promotion. ' +
      'Covered by a campaign mission replay with a civic-hall zone (the ROE rows) and a promotion (promotedValue)'
  ),
  ...rows(
    'runtime.worksList runtime.worksPending',
    'field works (the lazily built works list and the pending charges): the forward-camp world (4 Nov 2026) stakes a work, so the offers, the sites and the raised structures moved and left this list; ' +
      'the list is built once (an unbuilt list is written as the built default) and a pending charge lives for the span of one tick, so no cut of any world holds one. Covered by a world whose frame queues a works request that the cut precedes'
  ),
  ...rows(
    'runtime.worksPending1',
    'versus field works (18 Nov 2026): side 1\'s pending charges, the twin of `worksPending` above and empty at every frame boundary for the same reason: ' +
      'a charge is made by `applyQueued` at the head of `matchTick` and answered by the sim\'s tick inside the same call, so no cut of any world holds one. ' +
      'The field-works room and the sim works world move side 1\'s offers, sites and appended line (`worksOfferList1`, `worksSites1`, `appendedAnchors1`); ' +
      'the sim package\'s own witness sees this row filled between the queue and the tick (`walkVersusWorks`, `versusWorks@3-`). Covered by a world whose frame queues a works request that the cut precedes'
  ),
  ...rows(
    'runtime.enemyLast runtime.markedThisMission runtime.pendingIntelEvents',
    'side 1\'s mission-purchase cursor (D7: no shipped mission gives side 1 a camp), the intel marks and the intel events a completed objective owes (the high-ground rows `riseHold` and `risePaid` have a world of their own since GH-3293). ' +
      'Covered by a campaign mission replay with a marking objective'
  ),
  ...rows(
    'runtime.rosterPool runtime.entityRoster',
    'the ledger roster pool and its entity map: no witness world has a ledger (`produces: []`; no `from_ledger` placement). Covered by a campaign mission replay carrying a roster (the sim package\'s sink world witnesses the encoding)'
  ),
  ...rows(
    'runtime.firedTriggers runtime.spawnedWaves runtime.ended runtime.externallyCompleted runtime.resultValue runtime.withdrawnValue',
    'the mission script and its end: no witness world has a trigger, a wave or a mission that ends inside its horizon (a versus room is played to a tick count, not to a result). Covered by a campaign mission replay played to victory'
  ),
  ...rows(
    'runtime.aimedAtPrisoner',
    'the shot-at-a-prisoner set (GH-18 B2), a `when: \'surrender\'` row: only a runtime whose context has `surrender` carries it, and no witness world here does. ' +
      'Its RESTORE is proved in the sim package by the self-check "aimed-at prisoners emptied" (`snapshot-witness-runtime.test.ts`): `SURRENDER_WORLD` cut with a prisoner already shot at, red when the row is dropped from the restore. Covered by a campaign mission replay in which a prisoner is shot at'
  ),
  ...rows(
    'runtime.abductPace',
    'an abduct\'s escort pacing (GH-1438 E8), a `when: \'abduct\'` row: only a runtime whose mission has an abduct carries it, no witness world here has a trigger, ' +
      'let alone an abduct, and no shipped mission authors one. Its restore is forked in the sim package (`ABDUCT_WORLD` in `snapshot-witness-runtime.test.ts`: poisoned, cut ' +
      'mid-halt and at OFF, and a self-check) and cut mid-halt in `abduct-pace.test.ts`. Covered by a mission replay whose script abducts'
  ),
  ...rows(
    'runtime.priorityCalls runtime.priorityReadyTick',
    'the fires officer\'s priority call (GH-298, officers S6), `when: \'officer\'` rows: only a runtime with an officer in its slot carries them, no witness world here ' +
      'fields one, and no shipped mission has a slot. Their restore is forked in the sim package (`PRIORITY_WORLD` in `snapshot-witness-runtime.test.ts`: poisoned, cut ' +
      'before, between and after two calls, and a self-check). Covered by a mission replay whose fires officer calls'
  ),
  ...rows(
    'runtime.tunnelsSeen',
    'the tunnel routes a collapse objective has seen identified (GH-3374), read by the objective line alone: no witness world has a collapse objective. Its save and restore ' +
      'are proved in the sim package (`mission.test.ts`, "the tunnel count"). Covered by a mission replay that identifies a route'
  ),
];

export interface CensusVerdict {
  /** The sim's `state` rows plus the runtime's top-level ones. */
  readonly stateRows: number;
  /** How many of them are the runtime's (named `runtime.<row>`). */
  readonly runtimeStateRows: number;
  /** Never moved and not exempt: the witness proves nothing about these rows. */
  readonly uncovered: string[];
  /** Exempt but moved: delete the exemption. */
  readonly staleExemptions: string[];
  /** Exempt but not a `state` row of the schema (or listed twice). */
  readonly badExemptions: string[];
}

/** Every census row: the sim's `state` rows, then the runtime's top-level `state` rows as `runtime.<row>`. */
export function censusRowNames(): { readonly sim: string[]; readonly runtime: string[] } {
  return { sim: rowsOf('state').map((r) => r.name), runtime: runtimeRowsOf('state').map((r) => `runtime.${r.name}`) };
}

export function censusVerdict(moved: ReadonlySet<string>, exempt: readonly { readonly name: string; readonly reason: string }[] = SNAPSHOT_COVERAGE_EXEMPT): CensusVerdict {
  const all = censusRowNames();
  const names = [...all.sim, ...all.runtime];
  const known = new Set(names);
  const listed = new Set<string>();
  const bad: string[] = [];
  for (const e of exempt) {
    if (!known.has(e.name)) bad.push(`${e.name} (not a state row of the sim or the runtime)`);
    else if (listed.has(e.name)) bad.push(`${e.name} (listed twice)`);
    else if (e.reason.trim() === '') bad.push(`${e.name} (no reason)`);
    listed.add(e.name);
  }
  return {
    stateRows: names.length,
    runtimeStateRows: all.runtime.length,
    uncovered: names.filter((n) => !moved.has(n) && !listed.has(n)),
    staleExemptions: exempt.filter((e) => moved.has(e.name)).map((e) => e.name),
    badExemptions: bad,
  };
}

export function censusFailures(c: CensusVerdict): string[] {
  return [
    ...c.uncovered.map((n) => `census: ${n} never moved in any witness world; cover it or exempt it with a reason`),
    ...c.staleExemptions.map((n) => `census: ${n} is exempt but DID move; delete this exemption`),
    ...c.badExemptions.map((n) => `census: bad exemption ${n}`),
  ];
}

// ---- the self-checks --------------------------------------------------------------------------

export interface SelfCheck {
  readonly name: string;
  readonly spec: WorldSpec;
  readonly plan: Plan;
  /** Builds the mutation. `effective(T)` is true for a cut where the mutation changed something. */
  readonly mutation: (effective: Set<number>) => (b: SnapWorld, a: SnapWorld) => void;
}

/**
 * The mutations of the spec's section 6.2 (and the runtime's, since stage 2), each applied to B right after the restore. A
 * mutation that changes nothing at a cut is not evidence, so each records the cuts where it did
 * (and throws if it could not have: the `trail` one asserts A's trail is non-zero first).
 */
export function selfChecks(): SelfCheck[] {
  const eco = ECONOMY_CELLS[0];
  return [
    {
      // The reflection probe saw this leave every hash equal while the runtime's income routes
      // diverged. A restore leaves B's own value in place, which in a world built from one config
      // equals A's, so "reset to B's tick-0 value" would be a no-op; the mutation writes the value
      // a restore that skipped the row would leave a producing structure with: none.
      name: 'stProducesFor reset (economy cell)',
      spec: { id: `economy ${eco.map} ${eco.arr.join('/')} ${eco.seed}`, plan: longPlan(MIRROR_END), build: () => economyWorld(eco.map, eco.arr, eco.seed) },
      plan: { Ts: [97, 1200], horizon: 600, tailFrom: 600, end: 1800 },
      mutation: (effective) => (b) => {
        const col = internals(b.sim).stProducesFor as Int8Array;
        let changed = 0;
        for (let i = 0; i < col.length; i++) {
          if (col[i] >= 0) {
            col[i] = -1;
            changed++;
          }
        }
        if (changed > 0) effective.add(b.sim.tickCount);
      },
    },
    {
      name: 'fieldByGoal emptied (mirror cell)',
      spec: { id: 'mirror tel_marum 1000', plan: longPlan(MIRROR_END), build: () => mirrorWorld('tel_marum', 1000) },
      plan: { Ts: [97, 1200], horizon: 600, tailFrom: 600, end: 1800 },
      mutation: (effective) => (b) => {
        let held = 0;
        for (const m of internals(b.sim).fieldByGoal as Map<number, number>[]) {
          held += m.size;
          m.clear();
        }
        if (held > 0) effective.add(b.sim.tickCount);
      },
    },
    {
      // The brief put this in the tunnels arm. There `trail` is zero at every tick of 24,000 on all
      // three rules-file cells (the versus routes are pre-dug, nothing digs, nothing stamps the
      // trail), so a zeroing there changes nothing: the spec's own "no route was dug" trap.
      // The golden battle digs from tick 0, so its trail is non-zero at the cuts below.
      name: 'trail zeroed (golden battle, which digs)',
      spec: { id: 'golden battle (1000)', plan: goldenPlan(1000), build: goldenBattle },
      plan: { Ts: [200, 300], horizon: 300, tailFrom: 100, end: 800 },
      mutation: (effective) => (b, a) => {
        const aTrail = internals(a.sim).trail as Uint8Array;
        if (!aTrail.some((v) => v !== 0)) return; // nothing to zero here: not evidence, not counted
        (internals(b.sim).trail as Uint8Array).fill(0);
        effective.add(b.sim.tickCount);
      },
    },
    {
      // The runtime's own restore (snapshot S2): side 0's first production line holds queued builds at both cuts (two at 97, one at 1200)
      // (and side 1's holds nine), so emptying its `queue` on B right after the restore is a restore that dropped it.
      // The mutation records a cut only where it removed something.
      name: 'one production line\'s queue emptied (economy cell)',
      spec: { id: `economy ${eco.map} ${eco.arr.join('/')} ${eco.seed}`, plan: longPlan(MIRROR_END), build: () => economyWorld(eco.map, eco.arr, eco.seed) },
      plan: { Ts: [97, 1200], horizon: 600, tailFrom: 600, end: 1800 },
      mutation: (effective) => (b) => {
        const lines = (b.runtime as unknown as { lines: { queue: unknown[] }[][] }).lines;
        const queue = lines[0][0].queue;
        const held = queue.length;
        queue.length = 0;
        if (held > 0) effective.add(b.sim.tickCount);
      },
    },
    {
      // The camp as a drop-off (the lead, 30 Oct 2026): the rescue world admits its man at tick 317 and sends him back at 517.
      // A cut at 400 lands mid-treatment, so a restore that dropped the patient's clock would send him back early. The mutation
      // writes the value such a restore would leave an admitted man with: one tick to go. It records a cut only where a man was
      // admitted at that moment.
      name: 'admitted patient\'s clock cut short (rescue world)',
      spec: { id: 'rescue tel_marum kdf/sarim 1000', plan: goldenPlan(1500), build: () => economyWorld('tel_marum', ['kdf', 'sarim'], 1000, undefined, true) },
      plan: { Ts: [400], horizon: 300, tailFrom: 100, end: 1000 },
      mutation: (effective) => (b) => {
        const st = b.sim.state;
        let held = 0;
        for (let i = 0; i < b.sim.entityCount; i++) {
          if (st.woundState[i] === WOUND_ADMITTED && st.woundTimer[i] > 1) {
            st.woundTimer[i] = 1;
            held++;
          }
        }
        if (held > 0) effective.add(b.sim.tickCount);
      },
    },
  ];
}

export interface SelfCheckResult {
  readonly name: string;
  readonly cleanProblems: string[];
  /** Cuts where the mutation changed something. */
  readonly effectiveCuts: number[];
  /** Cuts where it did and the witness stayed green. */
  readonly missed: number[];
  readonly ok: boolean;
}

export function runSelfCheck(check: SelfCheck): SelfCheckResult {
  const clean = runWorld(check.spec, { plan: check.plan });
  const effective = new Set<number>();
  const mutated = runWorld(check.spec, { plan: check.plan, mutate: check.mutation(effective) });
  const red = new Set(mutated.forkProblems.filter((f) => f.problems.length > 0).map((f) => f.T));
  const cuts = Array.from(effective).sort((x, y) => x - y);
  const missed = cuts.filter((T) => !red.has(T));
  return { name: check.name, cleanProblems: clean.problems, effectiveCuts: cuts, missed, ok: clean.problems.length === 0 && cuts.length > 0 && missed.length === 0 };
}

// ---- the CLI ----------------------------------------------------------------------------------

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

function main(argv: readonly string[]): number {
  const only = argv.find((a) => a.startsWith('--only='))?.slice('--only='.length);
  const wantSelfCheck = argv.includes('--self-check');
  const started = performance.now();
  const failures: string[] = [];
  const moved = new Set<string>();
  let queuedCommandCuts = 0;
  let ranAll = true;
  for (const spec of worldSpecs()) {
    if (only !== undefined && !spec.id.includes(only)) {
      ranAll = false;
      continue;
    }
    const run = runWorld(spec);
    for (const n of run.moved) moved.add(n);
    queuedCommandCuts += run.queuedCuts.command;
    const verdict = run.problems.length === 0 ? 'clean' : `RED (${run.problems.length})`;
    console.log(
      `${spec.id.padEnd(46)} ${String(run.forks).padStart(3)} forks of ${String(spec.plan.horizon).padStart(4)} ticks to ${String(spec.plan.end).padStart(5)}  ` +
        `${String(run.moved.size).padStart(3)} rows moved  ${String(run.garbledUnkeyedSlots).padStart(4)} unkeyed slots poisoned  ${String(run.queuedCuts.command).padStart(2)}/${run.queuedCuts.runtime} queued cuts  ${verdict.padEnd(9)} ${seconds(run.wallMs)}`
    );
    for (const p of run.problems.slice(0, 5)) console.log(`    ${p}`);
    for (const p of run.problems) failures.push(`${spec.id}: ${p}`);
    // A runtime world's frames end with a queued rally order now and then; the queues are state, so each such world must have been cut at one.
    // A world that says it can have no such boundary is held to that instead (`noQueuedBoundary`).
    if (spec.noQueuedBoundary !== undefined) {
      const found = queuedBoundaries(spec, spec.plan.end).command;
      if (found.length > 0) {
        failures.push(`${spec.id}: says it has no queued boundary, but its frames end with a queued command at ${found.slice(0, 3).join(', ')}; drop noQueuedBoundary`);
        console.log(`    ${spec.id}: noQueuedBoundary is false (queued at ${found.slice(0, 3).join(', ')})`);
      }
    } else if (run.hasRuntime && run.queuedCuts.command === 0) {
      failures.push(`${spec.id}: no fork was cut with a non-empty commandQueue`);
      console.log(`    ${spec.id}: no fork was cut with a non-empty commandQueue`);
    }
  }
  const matrixMs = performance.now() - started;
  console.log(`matrix: ${seconds(matrixMs)}`);

  if (ranAll) {
    // The queues are snapshot state: a matrix that never cuts with a command queued proves nothing about them.
    const queued = `${queuedCommandCuts} fork(s) of the matrix were cut with a non-empty commandQueue`;
    console.log(`queued cuts: ${queued}`);
    if (queuedCommandCuts === 0) failures.push(`queued cuts: ${queued}; a runtime world must snapshot a queued command at least once`);
    const census = censusVerdict(moved);
    const exemptRuntime = SNAPSHOT_COVERAGE_EXEMPT.filter((e) => e.name.startsWith('runtime.')).length;
    console.log(
      `census: ${census.stateRows} state rows (${census.stateRows - census.runtimeStateRows} sim, ${census.runtimeStateRows} runtime), ${moved.size} moved, ` +
        `${SNAPSHOT_COVERAGE_EXEMPT.length} exempt (${SNAPSHOT_COVERAGE_EXEMPT.length - exemptRuntime} sim, ${exemptRuntime} runtime)`
    );
    const byReason = new Map<string, string[]>();
    for (const e of SNAPSHOT_COVERAGE_EXEMPT) byReason.set(e.reason, [...(byReason.get(e.reason) ?? []), e.name]);
    for (const [reason, names] of byReason) console.log(`    exempt ${names.length}: ${names.join(' ')}\n      because ${reason}`);
    for (const f of censusFailures(census)) {
      console.log(`    ${f}`);
      failures.push(f);
    }
  } else {
    const partial = censusVerdict(moved, []);
    console.log(`census: not judged (--only runs part of the matrix); ${partial.uncovered.length} of ${partial.stateRows} state rows did not move here:`);
    console.log(`    ${partial.uncovered.join(' ')}`);
  }

  if (wantSelfCheck) {
    const t0 = performance.now();
    for (const check of selfChecks()) {
      const r = runSelfCheck(check);
      const how = r.ok
        ? `RED as required at ${r.effectiveCuts.join(', ')} (clean control green)`
        : `NOT RED: effective at [${r.effectiveCuts.join(', ')}], missed [${r.missed.join(', ')}], clean problems ${r.cleanProblems.length}`;
      console.log(`self-check ${check.name}: ${how}`);
      if (!r.ok) failures.push(`self-check ${check.name}: ${how}`);
    }
    console.log(`self-checks: ${seconds(performance.now() - t0)}`);
  }

  console.log(`total: ${seconds(performance.now() - started)}`);
  if (failures.length > 0) {
    console.log(`FAILED (${failures.length})`);
    return 1;
  }
  console.log('OK');
  return 0;
}

if (isMain(import.meta.url, process.argv[1])) process.exitCode = main(process.argv.slice(2));
