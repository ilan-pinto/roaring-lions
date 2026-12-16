import { fx, type Fx } from "./fixed";
import { Sim, type SimEvent, type UnitTypeJson } from "./sim";

// GH-1889 T2: the turret world. No other pin world puts a turreted gun on a target well off its hull's bearing while the hull is
// turning for another reason, so the turret traverse slice (T3, "B+C held") would move no pin built for it: it would move every pin a
// little, at tick 0, by its latch, and none of them would say what the traverse did. This world is the one built to be moved by it. One
// world, one reader: `determinism.test.ts` (`TURRET_WORLD_PIN`). The file name is not matched by vitest's `*.test.ts` glob on purpose, as
// `idle-wall-world.test-helper.ts`.
//
// T2 read it on dev, where the gun fired on the tick its cooldown allowed, whatever the hull pointed at. T3 (GH-1889, "B+C held") gives
// LAVI below `turret_traverse_deg_s: 30` (the shipped Lavi's number), so its gun waits for its turret: the pin moved on purpose.
//
// The shape: a 40 x 28 open field, two side-0 Lavis and one side-1 flanker, nobody else:
// - HOLD stands at (12.5, 14.5) facing east and is never ordered. The flanker comes into its sight from the north-east, about 45 degrees
//   off its hull, and crosses its front to the west: the first gun shot leaves far off the hull's bearing (the shot T3 GATES), the
//   bearing to the held target sweeps about 90 degrees (the SLEW), and the hull turns after it on its combat aim (the turn F3's free
//   hold clamps, §10.9.1 of the turret traverse design).
// - MARCH starts at (26.5, 12.5) facing west, marches west to (18.5, 12.5) and then, appended, south to (18.5, 22.5). A turreted hull on
//   the move is not turned by its aim (`aimHullAt`), so its hull swings 90 degrees onto the second leg while its gun holds the flanker
//   to its north-west: the hull turn made by `stepMovement`, under which the turret holds its world azimuth for free (§10.9.5 F5).
// - FLANKER, a hard-skinned gun vehicle the 120 seldom penetrates (so the run is not over at the first hit), drives a plain move from
//   the north-east corner across the Lavis' front, firing on the move.
//
// The run's read-outs are measured from events and state, never from a comment, and `determinism.test.ts` asserts each is present.

export const TURRET_WORLD_SEED = 0x1889;
export const TURRET_WORLD_TICKS = 400; // 20 s: the flanker's run is over by tick 320
/** The fire tolerance B+C held gates the gun at (§2.4, `TURRET_FIRE_TOL` in T3), in degrees: a literal, not an import. */
export const TURRET_WORLD_FIRE_TOL_DEG = 3;

export const TURRET_WORLD_FLANKER_START: readonly [number, number] = [
  24.5, 1.5,
];

// The shipped Lavi's combat numbers (data/units/kdf/mbt_lavi.json), as literals: the sim package imports no data. No APS: its roll would
// draw from the Lavi's stream on every incoming round and blur what the turret alone moves.
const LAVI: UnitTypeJson = {
  id: "tw_lavi",
  role: "mbt",
  hull: {
    hp: 3000,
    armor: { front: 700, side: 300, rear: 150, top: 80 },
    crew: 4,
    suppression_resistance: 0.8,
  },
  mobility: {
    speed_tiles_s: 1.1,
    turn_rate_deg_s: 40,
    turret_traverse_deg_s: 30,
  },
  sensors: {
    optics: 1.2,
    sight_tiles: 12,
    thermal: true,
    signature: 1.0,
    firing_signature_mult: 4.0,
  },
  weapons: [
    {
      id: "gun_120",
      type: "apfsds",
      range_tiles: 12,
      effective_range_tiles: 9.6,
      accuracy: 0.85,
      penetration: 1300,
      damage: 520,
      suppression: 40,
      rof_per_min: 9,
      can_target: ["ground", "structure"],
    },
    {
      id: "coax_mg",
      type: "hmg",
      range_tiles: 8,
      effective_range_tiles: 6.4,
      accuracy: 0.55,
      penetration: 20,
      damage: 35,
      suppression: 60,
      rof_per_min: 420,
      can_target: ["ground", "air"],
    },
  ],
};

const FLANKER: UnitTypeJson = {
  id: "tw_flanker",
  role: "ifv",
  hull: {
    hp: 3000,
    armor: { front: 1200, side: 1100, rear: 900, top: 300 },
    crew: 3,
  },
  mobility: { speed_tiles_s: 1.6, turn_rate_deg_s: 60 },
  sensors: { optics: 1.0, sight_tiles: 12, signature: 1.0 },
  weapons: [
    {
      id: "ac_30",
      type: "autocannon",
      range_tiles: 9,
      effective_range_tiles: 7,
      accuracy: 0.5,
      penetration: 60,
      damage: 60,
      suppression: 30,
      rof_per_min: 120,
      can_target: ["ground"],
    },
  ],
};

export interface TurretWorld {
  readonly sim: Sim;
  readonly hold: number;
  readonly march: number;
  readonly flanker: number;
}

/** The world at tick 0, its orders queued. */
export function turretWorld(
  flankerStart: readonly [number, number] = TURRET_WORLD_FLANKER_START,
): TurretWorld {
  const sim = new Sim({
    seed: TURRET_WORLD_SEED,
    width: 40,
    height: 28,
    capacity: 8,
  });
  const lavi = sim.addUnitType(LAVI);
  const flankerType = sim.addUnitType(FLANKER);
  const hold = sim.spawn(lavi, 0, fx.from(12.5), fx.from(14.5));
  const march = sim.spawn(lavi, 0, fx.from(26.5), fx.from(12.5), fx.from(0.5));
  const flanker = sim.spawn(
    flankerType,
    1,
    fx.from(flankerStart[0]),
    fx.from(flankerStart[1]),
  );
  sim.queueCommand({
    kind: "move",
    ids: [march],
    x: fx.from(18.5),
    y: fx.from(12.5),
  });
  sim.queueCommand({
    kind: "move",
    ids: [march],
    x: fx.from(18.5),
    y: fx.from(22.5),
    append: true,
  });
  sim.queueCommand({
    kind: "move",
    ids: [flanker],
    x: fx.from(2.5),
    y: fx.from(7.5),
  });
  return { sim, hold, march, flanker };
}

const DEG_PER_TURN = 360;
const deg = (turns: Fx): number => {
  const d = fx.toNumber(turns) * DEG_PER_TURN;
  return d < 0 ? -d : d;
};

export interface TurretWorldRun {
  readonly hash: number;
  /** HOLD's first gun_120 shot: its tick, and how far the target was off the hull's bearing then (degrees). */
  readonly holdFirstGunTick: number;
  readonly holdFirstGunOffDeg: number;
  /** Gun shots from either Lavi with the target more than the fire tolerance off the hull: the shots B+C held gates. */
  readonly gatedGunShots: number;
  /** Gun shots from either Lavi with the TURRET more than the fire tolerance off the bearing to the target: B+C held allows none. */
  readonly turretOffGunShots: number;
  /** Gun shots from either Lavi at all. */
  readonly gunShots: number;
  /** How far the bearing to HOLD's gun target swept while it held one target (degrees): the slew a turret must follow. */
  readonly holdSlewDeg: number;
  /** MARCH's hull turn on ticks it was on the move WITH a gun target (degrees, summed): the hull turn under the free hold. */
  readonly marchTurnEngagedDeg: number;
  /** HOLD's hull turn on ticks it held a gun target (degrees, summed): its combat aim's turn, under the turret. */
  readonly holdTurnEngagedDeg: number;
  /** Whether the flanker is alive at the end (the world must not be over before the march turns). */
  readonly flankerAlive: boolean;
}

/** The whole replay, read out. */
export function turretWorldRun(
  flankerStart: readonly [number, number] = TURRET_WORLD_FLANKER_START,
): TurretWorldRun {
  const w = turretWorld(flankerStart);
  const s = w.sim.state;
  const lavis = [w.hold, w.march];
  const bearing = (from: number, to: number): Fx =>
    fx.atan2(
      fx.sub(s.posY[to], s.posY[from]),
      fx.sub(s.posX[to], s.posX[from]),
    );
  const offHull = (i: number, target: number): number =>
    deg(fx.angleDiff(bearing(i, target), s.facing[i]));
  let holdFirstGunTick = -1;
  let holdFirstGunOffDeg = 0;
  let gatedGunShots = 0;
  let turretOffGunShots = 0;
  let gunShots = 0;
  let holdSlewDeg = 0;
  let holdHeld = -1;
  let holdBearing: Fx = 0;
  let marchTurnEngagedDeg = 0;
  let holdTurnEngagedDeg = 0;
  for (let t = 0; t < TURRET_WORLD_TICKS; t++) {
    const marchFacing = s.facing[w.march];
    const holdFacing = s.facing[w.hold];
    const events: SimEvent[] = w.sim.tick();
    for (const e of events) {
      if (
        e.kind !== "fire" ||
        e.weaponId !== "gun_120" ||
        !lavis.includes(e.shooter) ||
        e.target < 0
      )
        continue;
      gunShots++;
      const off = offHull(e.shooter, e.target);
      if (off > TURRET_WORLD_FIRE_TOL_DEG) gatedGunShots++;
      if (
        deg(
          fx.angleDiff(bearing(e.shooter, e.target), s.turretFacing[e.shooter]),
        ) > TURRET_WORLD_FIRE_TOL_DEG
      )
        turretOffGunShots++;
      if (e.shooter === w.hold && holdFirstGunTick < 0) {
        holdFirstGunTick = e.tick;
        holdFirstGunOffDeg = off;
      }
    }
    const ht = s.curTarget[w.hold];
    if (ht >= 0) {
      const b = bearing(w.hold, ht);
      if (ht === holdHeld) holdSlewDeg += deg(fx.angleDiff(b, holdBearing));
      holdHeld = ht;
      holdBearing = b;
      holdTurnEngagedDeg += deg(fx.angleDiff(s.facing[w.hold], holdFacing));
    } else holdHeld = -1;
    if (s.moving[w.march] === 1 && s.curTarget[w.march] >= 0)
      marchTurnEngagedDeg += deg(fx.angleDiff(s.facing[w.march], marchFacing));
  }
  return {
    hash: w.sim.hash(),
    holdFirstGunTick,
    holdFirstGunOffDeg,
    gatedGunShots,
    turretOffGunShots,
    gunShots,
    holdSlewDeg,
    marchTurnEngagedDeg,
    holdTurnEngagedDeg,
    flankerAlive: s.alive[w.flanker] === 1,
  };
}
