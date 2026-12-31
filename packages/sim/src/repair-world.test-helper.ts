import { fx } from './fixed';
import { HASH_SEED, hashWord } from './hash';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';

// GH-10 S2 (the ordered repair, D13): the repair world. No other pin world sends a `repair` order, so the deferred `repairLive` block
// (the repairer's target, the hull's worker, step and clock) is outside every one of them; this is the replay that sees it. One world,
// one reader: `determinism.test.ts` (`REPAIR_WORLD_PIN`). The file name is not matched by vitest's `*.test.ts` glob on purpose, as
// `idle-wall-world.test-helper.ts`.
//
// The shape: a 40 x 20 field and a stuck, gun-out hull at 30% hp (seeded at tick 0 as a component roll would leave it), two engineers
// ordered onto it from two sides at tick 0, and a timeline that walks every rule of the design's §2.5 through real orders and real fire:
// - tick 0: both engineers ordered on; ENG_A walks 5 tiles from the north, ENG_B 5 from the south-west, and the lower id works;
// - tick 200: an enemy rifle team attack-moves into range of ENG_A and shoots at it (a hit on a repairer in place zeroes the step clock
//   and pauses the job's hp rate); at tick 700 it is killed (`debugKill`, the probe method CLAUDE.md names), so the fire stops;
// - the crew's clock, at 3 a tick once the fire stops, frees the hull to slowed at tick 1281;
// - tick 1400: the slowed hull is ordered three tiles east (a move zeroes the clock; the engineers follow to its new flank);
// - tick 1900: ENG_A is halted mid-step (any order drops the job), and ENG_B, the stand-by, works on with the hull's clock: no reset;
// - the gear, the gun and the end of the job follow, and the run ends at tick 3400.

export const REPAIR_WORLD_SEED = 0x0010;
export const REPAIR_WORLD_TICKS = 3400; // 170 s
export const REPAIR_FIRE_FROM = 200;
export const REPAIR_FIRE_UNTIL = 700;
export const REPAIR_HULL_MOVE_AT = 1400;
export const REPAIR_HALT_A_AT = 1900;

const SENSORS = { optics: 1, sight_tiles: 8, signature: 1 };
const HULL: UnitTypeJson = {
  id: 'rw_hull', role: 'mbt', hull: { hp: 3000, armor: { front: 300, side: 200, rear: 100 } },
  mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: 1.03, half_width_tiles: 0.57, centre_along_tiles: -0.22 } },
  sensors: SENSORS, weapons: [],
};
/** A foot engineer with the shipped job numbers; hp enough to live through the fire window. */
const ENGINEER: UnitTypeJson = {
  id: 'rw_engineer', role: 'engineer', hull: { hp: 3000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 }, sensors: SENSORS, weapons: [],
  abilities: ['repair'], repair: { component_s: 30, hp_per_s: 0.01, hp_cap: 0.85 },
};
const RIFLES: UnitTypeJson = {
  id: 'rw_rifles', role: 'infantry', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.2 }, sensors: SENSORS,
  weapons: [{ id: 'rw_rifle', type: 'small_arms', range_tiles: 5, accuracy: 0.9, damage: 12, suppression: 4, rof_per_min: 120, penetration: 5 }],
};

export interface RepairWorld {
  readonly sim: Sim;
  readonly hull: number;
  readonly engA: number;
  readonly engB: number;
  readonly enemy: number;
  /** Queues this tick's scripted order, if any. Call before `sim.tick()`. */
  drive(t: number): void;
}

export function repairWorld(): RepairWorld {
  const sim = new Sim({ seed: REPAIR_WORLD_SEED, width: 40, height: 20, capacity: 16 });
  const hullT = sim.addUnitType(HULL);
  const engT = sim.addUnitType(ENGINEER);
  const rifT = sim.addUnitType(RIFLES);
  const hull = sim.spawn(hullT, 0, fx.from(20.5), fx.from(10.5), 0);
  const engA = sim.spawn(engT, 0, fx.from(20.5), fx.from(16.5));
  const engB = sim.spawn(engT, 0, fx.from(16.5), fx.from(7.5));
  const enemy = sim.spawn(rifT, 1, fx.from(30.5), fx.from(15.5));
  // As a combat_ineffective roll leaves a hull, at 30%: stuck and gun-out.
  sim.state.mobilityKilled[hull] = 1;
  sim.debugDisableFirepower(hull);
  sim.state.hp[hull] = fx.fromInt(900);
  const drive = (t: number): void => {
    if (t === 0) sim.queueCommand({ kind: 'repair', ids: [engA, engB], target: hull });
    if (t === REPAIR_FIRE_FROM) sim.queueCommand({ kind: 'attackMove', ids: [enemy], x: fx.from(22.5), y: fx.from(14.5) });
    if (t === REPAIR_FIRE_UNTIL) sim.debugKill(enemy);
    if (t === REPAIR_HULL_MOVE_AT) sim.queueCommand({ kind: 'move', ids: [hull], x: fx.from(23.5), y: fx.from(10.5) });
    if (t === REPAIR_HALT_A_AT) sim.queueCommand({ kind: 'halt', ids: [engA] });
  };
  return { sim, hull, engA, engB, enemy, drive };
}

export interface RepairWorldRun {
  /** `sim.hash()` folded every 10 ticks, so the pin sees the path and not only the end: a finished job leaves its columns at their
   *  defaults, and a worker or a clock that differed mid-run would otherwise leave no trace. */
  hash: number;
  /** Ticks of the crew's `fieldFixed` and the job's three `repaired` steps on the hull, -1 for one that never came. */
  fixedAt: number;
  gearAt: number;
  gunAt: number;
  doneAt: number;
  /** Ticks an engineer was hit while the job was in place on it. */
  repairerHits: number;
  /** Ticks on which the hull's step clock went back to 0 mid-step (a hit or a move). */
  resets: number;
  /** Who worked the hull at the tick after ENG_A was halted. */
  workerAfterHalt: number;
  /** The tick the hull stopped at its new place, and whether a repairer was back in place on it within 300 ticks. */
  hullStoppedAt: number;
  backInPlace: boolean;
}

export function repairWorldRun(): RepairWorldRun {
  const w = repairWorld();
  const { sim, hull, engA, engB } = w;
  const at = { fixedAt: -1, gearAt: -1, gunAt: -1, doneAt: -1 };
  let repairerHits = 0;
  let resets = 0;
  let workerAfterHalt = -2;
  let hullStoppedAt = -1;
  let backInPlace = false;
  let prevTicks = 0;
  let prevStep = 0;
  let h = HASH_SEED;
  for (let t = 0; t < REPAIR_WORLD_TICKS; t++) {
    w.drive(t);
    const events: SimEvent[] = sim.tick();
    if (sim.tickCount % 10 === 0) h = hashWord(h, sim.hash());
    for (const e of events) {
      if (e.kind === 'fieldFixed' && e.entity === hull) at.fixedAt = e.tick;
      if (e.kind === 'repaired' && e.entity === hull) {
        if (e.step === 'gear') at.gearAt = e.tick;
        if (e.step === 'gun') at.gunAt = e.tick;
        if (e.step === 'done') at.doneAt = e.tick;
      }
    }
    const job = sim.repairJobOf(hull);
    for (const eng of [engA, engB]) if (job !== null && sim.ticksSinceDamaged(eng) === 1 && sim.repairTargetOf(eng) === hull) repairerHits++; // hit in the tick just run
    const step = job === null ? 0 : job.step;
    const ticks = job === null ? 0 : job.ticks;
    if (step === prevStep && prevTicks > 0 && ticks === 0) resets++;
    prevStep = step;
    prevTicks = ticks;
    if (t === REPAIR_HALT_A_AT + 1) workerAfterHalt = job === null ? -1 : job.by;
    if (t > REPAIR_HULL_MOVE_AT && hullStoppedAt < 0 && sim.state.moving[hull] === 0) hullStoppedAt = sim.tickCount;
    if (hullStoppedAt >= 0 && sim.tickCount <= hullStoppedAt + 300 && job !== null) backInPlace = true;
  }
  return { hash: hashWord(h, sim.hash()) >>> 0, ...at, repairerHits, resets, workerAfterHalt, hullStoppedAt, backInPlace };
}
