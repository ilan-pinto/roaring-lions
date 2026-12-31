// The pass-through rule (GH-2990): a vehicle whose body is inside a standing hull may not begin a stop of the
// sim's own making (the end of a leg, a halt to fire) until it is clear. A stop is refused, never revoked.
//
// Fixtures are literals. A hull is 2 x 1 tiles (half length 1.0, half width 0.5), so its body is a segment one tile
// long with a half-tile radius. "Overlap" is `capsuleOverlap` at the drawn facing, raw Q16.16; 6554 raw is 0.1 tile,
// the depth under which two bodies are not "inside" each other.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fx, ONE, type Fx } from './fixed';
import type { FormationJson } from './formation-template';
import { Sim, type UnitTypeJson } from './sim';
import { capsuleOverlap, hullCapsule } from './separation';
import { encodeSim, restoreSim } from './snapshot';
import { SEP_THRU_CLEAR, SEP_THRU_HALT_TICKS, SEP_THRU_HALT_TILES_SQ, SEP_THRU_HELD, SEP_THRU_HOLD, SEP_THRU_TICKS, SEP_THRU_TILES_SQ } from './tuning';

const TENTH = 6554;
const EAST = 0;
const WEST = ONE / 2;

const HULL = { hp: 30000, armor: { front: 300, side: 200, rear: 100 } };
const FOOTPRINT = { half_length_tiles: 1.0, half_width_tiles: 0.5 };
/** A hull with nothing to shoot with: 3 tiles/s is 0.15 tile a tick. */
const TANK: UnitTypeJson = {
  id: 'pt_tank',
  role: 'mbt',
  hull: HULL,
  mobility: { speed_tiles_s: 3, turn_rate_deg_s: 90, footprint: FOOTPRINT },
  sensors: { optics: 1, sight_tiles: 2, signature: 1 },
};
/** A gun that cannot hurt anything (damage 1 into 30000 hp), range 8: it only makes its owner halt to fight. */
const GUN = { id: 'gun', type: 'small_arms', range_tiles: 8, effective_range_tiles: 6, accuracy: 0.6, penetration: 8, damage: 1, suppression: 0, rof_per_min: 60 };
/** The same hull at 0.5 tile/s (0.025 tile a tick) with that gun and eyes that see 12 tiles. */
const GUNNER: UnitTypeJson = {
  ...TANK,
  id: 'pt_gunner',
  mobility: { speed_tiles_s: 0.5, turn_rate_deg_s: 90, footprint: FOOTPRINT },
  sensors: { optics: 1, sight_tiles: 12, signature: 1 },
  weapons: [GUN],
};
/** The gunner at 3 tiles/s (0.15 tile a tick). */
const FAST: UnitTypeJson = { ...GUNNER, id: 'pt_fast', mobility: { speed_tiles_s: 3, turn_rate_deg_s: 90, footprint: FOOTPRINT } };
/** A hull that barely moves or turns: a thousandth of a tile and a twentieth of a degree a tick, so in the 120 ticks
 *  a refusal lasts it covers an eighth of a tile and its body swings by six degrees. */
const CRAWLER: UnitTypeJson = { ...TANK, id: 'pt_crawler', mobility: { speed_tiles_s: 0.02, turn_rate_deg_s: 1, footprint: FOOTPRINT } };
/** A hull that is its own munition. */
const BOMB: UnitTypeJson = { ...TANK, id: 'pt_bomb', abilities: ['kamikaze'] };
/** A man with the same harmless gun: a circle, not a hull. */
const RIFLEMAN: UnitTypeJson = {
  id: 'pt_rifleman',
  role: 'infantry',
  hull: { hp: 30000, armor: { front: 300, side: 300, rear: 300 } },
  mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: 0.3, half_width_tiles: 0.3 } },
  sensors: { optics: 1, sight_tiles: 12, signature: 1 },
  weapons: [GUN],
};
/** A soft hull with the same armour all round and that gun: it turns its body onto a target as it moves. */
const SOFT: UnitTypeJson = { ...GUNNER, id: 'pt_soft', hull: { hp: 30000, armor: { front: 5, side: 5, rear: 5 } } };
/** Something the gun can hurt (armour 5), with more hit points than it will ever lose: an attack order's target. */
const PREY: UnitTypeJson = {
  id: 'pt_prey',
  role: 'infantry',
  hull: { hp: 30000, armor: { front: 5, side: 5, rear: 5 } },
  mobility: { speed_tiles_s: 0.5 },
  sensors: { optics: 1, sight_tiles: 4, signature: 4 },
};
/** Something to shoot at: it neither fires nor moves. */
const TARGET: UnitTypeJson = {
  id: 'pt_target',
  role: 'infantry',
  hull: { hp: 30000, armor: { front: 300, side: 300, rear: 300 } },
  mobility: { speed_tiles_s: 0.5 },
  sensors: { optics: 1, sight_tiles: 4, signature: 4 },
};

const capBuf = new Int32Array(10);
const outBuf = new Int32Array(4);
function overlap(sim: Sim, a: number, b: number): Fx {
  const ta = sim.unitTypes[sim.state.typeIdx[a]];
  const tb = sim.unitTypes[sim.state.typeIdx[b]];
  hullCapsule(sim.state.posX[a], sim.state.posY[a], sim.state.facing[a], ta.sepHalfLen, ta.sepHalfWid, ta.sepCentre, capBuf, 0);
  hullCapsule(sim.state.posX[b], sim.state.posY[b], sim.state.facing[b], tb.sepHalfLen, tb.sepHalfWid, tb.sepCentre, capBuf, 5);
  return capsuleOverlap(capBuf, 0, 5, outBuf);
}
const xOf = (sim: Sim, id: number): number => fx.toNumber(sim.state.posX[id]);
const yOf = (sim: Sim, id: number): number => fx.toNumber(sim.state.posY[id]);
const at = (sim: Sim, id: number): string => `${xOf(sim, id).toFixed(2)},${yOf(sim, id).toFixed(2)}`;
/** Raw internals a test reaches through a cast, the pattern the other specs use. */
interface Inner {
  sepPassage(clip: Uint8Array, tx: number, ty: number): boolean;
  blockedVehicleMask: Uint8Array;
  blocked: Uint8Array;
  attackMove: Uint8Array;
  engaging: Uint8Array;
  goalX: Int32Array;
  goalY: Int32Array;
  wpCount: Uint8Array;
  focusTarget: Int32Array;
  demolishOrder: Int32Array;
  garrisonGoal: Int32Array;
  boardGoal: Int32Array;
  chargeOrder: Int32Array;
  defuseOrder: Int32Array;
  buildSite: Int8Array;
  fmGroup: Int16Array;
  fmDuty: Uint8Array;
  fmLive: boolean;
  sepThruLive: boolean;
  sepThruX: Int32Array;
  sepThruY: Int32Array;
  pinned: Uint8Array;
  mobilityKilled: Uint8Array;
  displaced: Uint8Array;
  sweepOrder: Uint8Array;
  lastSeenValid: Uint8Array;
  lastSeenX: Int32Array;
  lastSeenY: Int32Array;
  isEffectivelyMoving(i: number): boolean;
  sepEndRefused(i: number): boolean;
  sepHoldRefused(i: number): boolean;
  sepAtContact(i: number, j: number, jStill: boolean): boolean;
}
const inner = (sim: Sim): Inner => sim as unknown as Inner;
/** Under an attack-move and holding a target. */
const holdsTarget = (sim: Sim, id: number): boolean => sim.state.moving[id] === 1 && inner(sim).attackMove[id] === 1 && inner(sim).engaging[id] === 1;
/** Halted to fire: holding a target and counted as standing still (the stationary stance). */
const haltedToFire = (sim: Sim, id: number): boolean => holdsTarget(sim, id) && !inner(sim).isEffectivelyMoving(id);

function world(): { sim: Sim; tank: number; gunner: number; target: number; fast: number; crawler: number } {
  const sim = new Sim({ seed: 5, width: 48, height: 40, capacity: 16 });
  return {
    sim,
    tank: sim.addUnitType(TANK),
    gunner: sim.addUnitType(GUNNER),
    target: sim.addUnitType(TARGET),
    fast: sim.addUnitType(FAST),
    crawler: sim.addUnitType(CRAWLER),
  };
}
/** A lane one tile wide along y 20 between boulder rows (a wall to a vehicle, open to the eye), shut at x 22: a
 *  hull at 20.4 inside a hull parked at 20.5 has nowhere to go. */
function boxedIn(): { sim: Sim; parked: number; mover: number; target: number } {
  const { sim, tank, gunner, target } = world();
  for (let x = 0; x < 48; x++) for (const y of [19, 21]) sim.setBoulder(x, y, true);
  sim.setBoulder(22, 20, true);
  const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
  const mover = sim.spawn(gunner, 0, fx.from(20.4), fx.from(20.5), EAST);
  const tgt = sim.spawn(target, 1, fx.from(24.5), fx.from(24.5), WEST);
  sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
  return { sim, parked, mover, target: tgt };
}
const passOf = (sim: Sim, id: number): number => sim.state.sepThru[id];
const isPassing = (p: number): boolean => p >= 1 && p <= SEP_THRU_TICKS;
const isClearing = (p: number): boolean => p > SEP_THRU_CLEAR && p < SEP_THRU_HELD;

describe('the three ranges of the column (GH-2990)', () => {
  it('are the literals the design names: 120 ticks of clearing from 129, accepted at 255; and 5 tiles', () => {
    expect([SEP_THRU_TICKS, SEP_THRU_CLEAR, SEP_THRU_HELD]).toEqual([120, 128, 255]);
    expect(SEP_THRU_TILES_SQ).toBe(5 * 5 * 65536);
  });

  it('a refused halt has the short allowance: 40 ticks of passing, and 1.5 tiles', () => {
    expect(SEP_THRU_HALT_TICKS).toBe(40);
    expect(SEP_THRU_HALT_TILES_SQ).toBe(1.5 * 1.5 * 65536);
  });
});

describe('a halt to fire is refused inside a standing hull (GH-2990, site B)', () => {
  it('an attack-mover that meets its target while inside a parked hull drives clear, then halts', () => {
    const { sim, tank, gunner, target } = world();
    // A parked hull, and the attack-mover 0.6 tile ahead of its centre on the same line, on its way out of it:
    // segments 20.0..21.0 and 20.6..21.6, radius 0.5 each, overlap 1.0 tile. It takes its target, and would halt,
    // at x 21.63 (6 tiles from it), 0.87 tile inside: clear is 0.8 tile on, 31 ticks at its speed, within the
    // 40 ticks a refused halt is given.
    const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(gunner, 0, fx.from(21.1), fx.from(20.5), EAST);
    sim.spawn(target, 1, fx.from(26.1), fx.from(24.5), WEST);
    expect(overlap(sim, parked, mover)).toBeGreaterThan(TENTH);
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    const x0 = sim.state.posX[parked];
    const y0 = sim.state.posY[parked];
    let haltedInside = 0;
    let passedAsMover = 0;
    let passedStanding = 0;
    for (let t = 0; t < 400; t++) {
      sim.tick();
      if (haltedToFire(sim, mover) && overlap(sim, parked, mover) > TENTH) haltedInside++;
      if (isPassing(passOf(sim, mover)) && holdsTarget(sim, mover)) {
        // Holding a target with its halt refused: it is a mover to everyone, so it has the moving stance.
        if (inner(sim).isEffectivelyMoving(mover)) passedAsMover++;
        else passedStanding++;
      }
    }
    expect(passedAsMover, 'ticks it held a target and drove on').toBeGreaterThan(0);
    expect(passedStanding).toBe(0);
    expect(passOf(sim, mover), 'the halt, once clear, is accepted').toBe(255);
    // The parked hull never moves; the mover ends halted on its target, clear of it, and not far along.
    expect([sim.state.posX[parked], sim.state.posY[parked]]).toEqual([x0, y0]);
    expect(haltedToFire(sim, mover), `mover at ${at(sim, mover)}`).toBe(true);
    expect(overlap(sim, parked, mover), `mover at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
    expect(haltedInside, 'ticks halted to fire inside the parked hull').toBe(0);
    expect(xOf(sim, mover)).toBeLessThan(21.63 + 1.0);
  });

  it('deep inside a parked hull the mover drives on for 2 s and no longer, and halts where that leaves it', () => {
    const { sim, tank, gunner, target } = world();
    // One tile behind the parked hull's centre: it would halt at x 20.03, and clear is 2.4 tiles on. At its speed
    // the 40 ticks take it 1.0 tile.
    const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(gunner, 0, fx.from(19.5), fx.from(20.5), EAST);
    sim.spawn(target, 1, fx.from(24.5), fx.from(24.5), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    let passing = 0;
    let from = -1;
    for (let t = 0; t < 400; t++) {
      const before = xOf(sim, mover);
      sim.tick();
      if (isPassing(passOf(sim, mover))) {
        if (from < 0) from = before;
        passing++;
      }
    }
    expect(passing).toBe(40);
    expect(passOf(sim, mover)).toBe(255);
    expect(haltedToFire(sim, mover), `mover at ${at(sim, mover)}`).toBe(true);
    expect(overlap(sim, parked, mover), `mover at ${at(sim, mover)}`).toBeGreaterThan(TENTH);
    expect(xOf(sim, mover) - from).toBeGreaterThan(0.9);
    expect(xOf(sim, mover) - from).toBeLessThan(1.1);
  });
});

describe('a leg does not end inside a standing hull (GH-2990, site A)', () => {
  it('a contact stop that would leave the mover inside a second hull clears that hull first', () => {
    const { sim, tank } = world();
    // `goalHolder` stands on the mover's goal. `beside` is parked half a tile off the line, behind and beside the
    // point where the mover meets `goalHolder`: the contact stop is at x 27.9 (nose 28.9 against a tail at 28.9),
    // where the mover's segment 27.4..28.4 runs half a tile from `beside`'s 26.5..27.5, an overlap of 0.5 tile.
    const goalHolder = sim.spawn(tank, 0, fx.from(29.9), fx.from(20.5), EAST);
    const beside = sim.spawn(tank, 0, fx.from(27.0), fx.from(21.0), EAST);
    const mover = sim.spawn(tank, 0, fx.from(27.4), fx.from(20.5), EAST);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(29.9), y: fx.from(20.5), exact: true });
    for (let t = 0; t < 200; t++) sim.tick();
    expect(sim.state.moving[mover], `mover at ${at(sim, mover)}`).toBe(0);
    expect(overlap(sim, beside, mover), `mover at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
    expect(overlap(sim, goalHolder, mover), `mover at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
    // It came out the short way: still beside the hull it stopped at, not somewhere else.
    expect(Math.abs(xOf(sim, mover) - 27.9)).toBeLessThan(1.5);
    expect(Math.abs(yOf(sim, mover) - 20.5)).toBeLessThan(1.5);
  });
});

describe('a stop is refused, never revoked (GH-2990)', () => {
  it('two attack-movers abreast and inside each other: one passes, the other halts, and neither drives on through the enemy', () => {
    const { sim, fast, target } = world();
    // Abreast, 0.8 tile apart: bodies 0.2 tile inside each other, the same speed, parallel attack-moves to x 44.5.
    // The one that passes is clear 1.5 tiles ahead of the other (0.5 along and 0.8 across between the two bodies'
    // lines, 0.94 apart): at 0.6 tile apart the short allowance leaves them 0.22 tile inside each other.
    const a = sim.spawn(fast, 0, fx.from(8.5), fx.from(20.5), EAST);
    const b = sim.spawn(fast, 0, fx.from(8.5), fx.from(21.3), EAST);
    sim.spawn(target, 1, fx.from(30.5), fx.from(20.9), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [a], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    sim.queueCommand({ kind: 'attackMove', ids: [b], x: fx.from(44.5), y: fx.from(21.3), exact: true });
    let bothPassing = 0;
    for (let t = 0; t < 600; t++) {
      sim.tick();
      if (isPassing(passOf(sim, a)) && isPassing(passOf(sim, b))) bothPassing++;
    }
    // Each would keep the other from halting if a passing hull still counted as standing.
    expect(bothPassing, 'ticks both were refused at once').toBe(0);
    expect(haltedToFire(sim, a) && haltedToFire(sim, b), `a at ${at(sim, a)}, b at ${at(sim, b)}`).toBe(true);
    expect(Math.max(xOf(sim, a), xOf(sim, b)), 'short of the target at x 30.5').toBeLessThan(30.5);
    expect(overlap(sim, a, b)).toBeLessThanOrEqual(TENTH);
  });

  for (const first of ['the halted hull has the lower id', 'the newcomer has the lower id'] as const) {
    it(`a hull long halted on its target keeps its post when another stops inside it (${first})`, () => {
      const { sim, gunner, fast, target } = world();
      // The newcomer is parked far off until it is put inside the post-holder.
      const ids: number[] = [];
      const spawnPost = (): number => sim.spawn(gunner, 0, fx.from(20.5), fx.from(20.5), EAST);
      const spawnComer = (): number => sim.spawn(fast, 0, fx.from(4.5), fx.from(4.5), EAST);
      if (first === 'the halted hull has the lower id') {
        ids.push(spawnPost(), spawnComer());
      } else {
        const comerId = spawnComer();
        ids.push(spawnPost(), comerId);
      }
      const [post, comer] = ids;
      sim.spawn(target, 1, fx.from(25.5), fx.from(22.5), WEST);
      sim.queueCommand({ kind: 'attackMove', ids: [post], x: fx.from(44.5), y: fx.from(20.5), exact: true });
      for (let t = 0; t < 200; t++) sim.tick();
      expect(haltedToFire(sim, post), `post at ${at(sim, post)}`).toBe(true);
      const px = sim.state.posX[post];
      const py = sim.state.posY[post];
      // The newcomer appears 0.2 tile inside it, abreast, and is sent on an attack-move of its own: clear is 1.5
      // tiles ahead, which a refused halt is given.
      sim.teleport(comer, px, fx.add(py, fx.from(0.8)));
      sim.queueCommand({ kind: 'attackMove', ids: [comer], x: fx.from(44.5), y: fx.add(py, fx.from(0.8)), exact: true });
      for (let t = 0; t < 300; t++) {
        sim.tick();
        expect([sim.state.posX[post], sim.state.posY[post]], `tick ${t}`).toEqual([px, py]);
        expect(isPassing(passOf(sim, post)), `the post-holder refused at tick ${t}`).toBe(false);
      }
      expect(haltedToFire(sim, post)).toBe(true);
      expect(haltedToFire(sim, comer), `comer at ${at(sim, comer)}`).toBe(true);
      expect(overlap(sim, post, comer)).toBeLessThanOrEqual(TENTH);
    });
  }

  it("a player's halt is obeyed inside a standing hull", () => {
    const { sim, tank } = world();
    const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(tank, 0, fx.from(20.5), fx.from(21.1), EAST);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(40.5), y: fx.from(21.1), exact: true });
    sim.tick();
    sim.queueCommand({ kind: 'halt', ids: [mover] });
    for (let t = 0; t < 40; t++) sim.tick();
    expect(sim.state.moving[mover]).toBe(0);
    expect(overlap(sim, parked, mover)).toBeGreaterThan(TENTH);
    expect(passOf(sim, mover)).toBe(0);
  });
});

describe('every refusal ends (GH-2990)', () => {
  it('a halt refused where there is no way on is accepted after 40 ticks, where the hull stands', () => {
    const { sim, parked, mover } = boxedIn();
    let refusedTicks = 0;
    let acceptedAt = -1;
    for (let t = 0; t < 400; t++) {
      sim.tick();
      if (isPassing(passOf(sim, mover))) refusedTicks++;
      if (acceptedAt < 0 && refusedTicks > 0 && passOf(sim, mover) === 255) acceptedAt = t;
    }
    expect(refusedTicks).toBe(40);
    expect(acceptedAt).toBeGreaterThan(0);
    expect(haltedToFire(sim, mover), `mover at ${at(sim, mover)}`).toBe(true);
    expect(overlap(sim, parked, mover)).toBeGreaterThan(TENTH);
  });

  it('a hull pinned while its halt is refused stops where it is, at once', () => {
    const { sim, tank, gunner, target } = world();
    sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(gunner, 0, fx.from(19.5), fx.from(20.5), EAST);
    sim.spawn(target, 1, fx.from(24.5), fx.from(24.5), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    let t = 0;
    while (t < 400 && !isPassing(passOf(sim, mover))) {
      sim.tick();
      t++;
    }
    expect(isPassing(passOf(sim, mover)), 'the halt was refused').toBe(true);
    sim.state.pinned[mover] = 1;
    sim.tick();
    expect(passOf(sim, mover)).toBe(255);
  });

  it('a leg end refused on a hull too slow to get out in 120 ticks ends where it stands', () => {
    const { sim, tank, crawler } = world();
    const goalHolder = sim.spawn(tank, 0, fx.from(29.9), fx.from(20.5), EAST);
    const beside = sim.spawn(tank, 0, fx.from(27.0), fx.from(21.0), EAST);
    // Nose to tail with the hull on its goal from the start (27.9 + 1.0 = 28.9), half a tile inside `beside`.
    const mover = sim.spawn(crawler, 0, fx.from(27.899), fx.from(20.5), EAST);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(29.9), y: fx.from(20.5), exact: true });
    let clearingTicks = 0;
    let t = 0;
    for (; t < 400 && (t < 5 || sim.state.moving[mover] === 1); t++) {
      sim.tick();
      if (isClearing(passOf(sim, mover))) {
        clearingTicks++;
        // While it clears, its goal is where it stands; and a tick it stepped on is a tick it was displaced.
        expect([inner(sim).goalX[mover], inner(sim).goalY[mover]]).toEqual([sim.state.posX[mover], sim.state.posY[mover]]);
        if (clearingTicks > 1) expect(inner(sim).displaced[mover], `tick ${t}`).toBe(1);
      }
    }
    expect(sim.state.moving[mover], `mover at ${at(sim, mover)}`).toBe(0);
    expect(clearingTicks).toBe(SEP_THRU_TICKS);
    expect(overlap(sim, beside, mover)).toBeGreaterThan(TENTH);
    expect(overlap(sim, goalHolder, mover)).toBeLessThanOrEqual(TENTH);
    expect(passOf(sim, mover)).toBe(0);
  });

  it('a leg end with no way out that goes no deeper ends where it stands', () => {
    const { sim, tank } = world();
    // The same contact stop, with hulls parked on both sides of the line: either way out goes deeper into one.
    sim.spawn(tank, 0, fx.from(29.9), fx.from(20.5), EAST);
    const south = sim.spawn(tank, 0, fx.from(27.9), fx.from(21.1), EAST);
    const north = sim.spawn(tank, 0, fx.from(27.9), fx.from(19.9), EAST);
    const mover = sim.spawn(tank, 0, fx.from(27.4), fx.from(20.5), EAST);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(29.9), y: fx.from(20.5), exact: true });
    for (let t = 0; t < 100; t++) sim.tick();
    expect(sim.state.moving[mover], `mover at ${at(sim, mover)}`).toBe(0);
    expect(Math.abs(yOf(sim, mover) - 20.5)).toBeLessThan(0.05);
    expect(overlap(sim, south, mover)).toBeGreaterThan(TENTH);
    expect(overlap(sim, north, mover)).toBeGreaterThan(TENTH);
  });
});

describe('the column is saved and hashed (GH-2990)', () => {
  it('a snapshot cut while a halt is refused, and one cut while a leg is clearing, run on byte for byte', () => {
    const passing = (): { sim: Sim; run: (n: number) => void; id: number } => {
      const { sim, tank, gunner, target } = world();
      sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
      const id = sim.spawn(gunner, 0, fx.from(19.5), fx.from(20.5), EAST);
      sim.spawn(target, 1, fx.from(24.5), fx.from(24.5), WEST);
      sim.queueCommand({ kind: 'attackMove', ids: [id], x: fx.from(44.5), y: fx.from(20.5), exact: true });
      return { sim, id, run: (n) => { for (let t = 0; t < n; t++) sim.tick(); } };
    };
    const clearing = (): { sim: Sim; run: (n: number) => void; id: number } => {
      const { sim, tank, crawler } = world();
      sim.spawn(tank, 0, fx.from(29.9), fx.from(20.5), EAST);
      sim.spawn(tank, 0, fx.from(27.0), fx.from(21.0), EAST);
      const id = sim.spawn(crawler, 0, fx.from(27.899), fx.from(20.5), EAST);
      sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(29.9), y: fx.from(20.5), exact: true });
      return { sim, id, run: (n) => { for (let t = 0; t < n; t++) sim.tick(); } };
    };
    for (const [name, make, want] of [['passing', passing, isPassing], ['clearing', clearing, isClearing]] as const) {
      const live = make();
      let t = 0;
      while (t < 400 && !want(passOf(live.sim, live.id))) {
        live.run(1);
        t++;
      }
      live.run(3);
      expect(want(passOf(live.sim, live.id)), `${name}: cut mid-count`).toBe(true);
      expect(inner(live.sim).sepThruLive, `${name}: the refusal latched the fold`).toBe(true);
      const restored = make();
      restoreSim(restored.sim, encodeSim(live.sim));
      expect(passOf(restored.sim, restored.id), name).toBe(passOf(live.sim, live.id));
      expect(restored.sim.hash(), name).toBe(live.sim.hash());
      for (let k = 0; k < 300; k++) {
        live.run(1);
        restored.run(1);
        expect(restored.sim.hash(), `${name}, ${k} ticks on`).toBe(live.sim.hash());
      }
    }
  });

  it('the column joins the hash with the first refusal, and not before', () => {
    const { sim, tank } = world();
    const a = sim.spawn(tank, 0, fx.from(10.5), fx.from(10.5), EAST);
    sim.queueCommand({ kind: 'move', ids: [a], x: fx.from(14.5), y: fx.from(10.5), exact: true });
    for (let t = 0; t < 10; t++) sim.tick();
    // No stop has been refused in this world: a value in the column does not move the hash.
    const before = sim.hash();
    sim.state.sepThru[a] = 255;
    expect(sim.hash()).toBe(before);
    const z = sim as unknown as { sepThruLive: boolean; sepThruX: Int32Array; sepThruY: Int32Array };
    z.sepThruLive = true;
    const folded = sim.hash();
    expect(folded).not.toBe(before);
    // And each of the three columns is in it.
    for (const col of [sim.state.sepThru, z.sepThruX, z.sepThruY]) {
      col[a] ^= 1;
      expect(sim.hash()).not.toBe(folded);
      col[a] ^= 1;
      expect(sim.hash()).toBe(folded);
    }
  });
});

describe('who the rule reads, and what it leaves alone (GH-2990)', () => {
  it('three abreast: all three end halted to fire, clear of each other, short of the target', () => {
    const { sim, fast, target } = world();
    // 0.85 tile apart, each 0.15 tile inside its neighbour. With three, the one refused is taken as halted 1.35
    // tiles ahead (0.92 from its neighbour's line); at 0.8 apart that leaves the pair 0.13 tile inside each other.
    const ids = [20.5, 21.35, 22.2].map((y) => sim.spawn(fast, 0, fx.from(8.5), fx.from(y), EAST));
    sim.spawn(target, 1, fx.from(30.5), fx.from(21.35), WEST);
    ids.forEach((id, k) => sim.queueCommand({ kind: 'attackMove', ids: [id], x: fx.from(44.5), y: fx.from(20.5 + 0.85 * k), exact: true }));
    for (let t = 0; t < 600; t++) sim.tick();
    for (const id of ids) {
      expect(haltedToFire(sim, id), `unit ${id} at ${at(sim, id)}`).toBe(true);
      expect(xOf(sim, id)).toBeLessThan(30.5);
    }
    for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) expect(overlap(sim, ids[a], ids[b]), `${a}+${b}`).toBeLessThanOrEqual(TENTH);
  });

  it('a graze under a tenth of a tile is not "inside": the leg ends there', () => {
    const { sim, tank } = world();
    const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    // Abreast, 0.95 tile apart: the bodies overlap by 0.05.
    const mover = sim.spawn(tank, 0, fx.from(20.5), fx.from(21.45), EAST);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(20.7), y: fx.from(21.45), exact: true });
    for (let t = 0; t < 60; t++) {
      sim.tick();
      expect(isClearing(passOf(sim, mover)), `tick ${t}`).toBe(false);
    }
    expect(sim.state.moving[mover]).toBe(0);
    expect(overlap(sim, parked, mover)).toBeGreaterThan(0);
    expect(overlap(sim, parked, mover)).toBeLessThanOrEqual(TENTH);
  });

  it('a man who halts to fire inside a hull is not walked on: the rule reads hulls only', () => {
    const { sim, tank, target } = world();
    const rifleman = sim.addUnitType(RIFLEMAN);
    sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const man = sim.spawn(rifleman, 0, fx.from(20.3), fx.from(20.6), EAST);
    sim.spawn(target, 1, fx.from(24.5), fx.from(24.5), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [man], x: fx.from(44.5), y: fx.from(20.6), exact: true });
    let held = 0;
    for (let t = 0; t < 100; t++) {
      sim.tick();
      if (holdsTarget(sim, man)) held++;
      expect(passOf(sim, man), `tick ${t}`).toBe(0);
    }
    expect(held, 'ticks he held a target').toBeGreaterThan(0);
  });

  it('the end of a leg is refused only for a final leg of a hull that is not at its work, in no formation and not pinned', () => {
    const { sim, tank } = world();
    const bomb = sim.addUnitType(BOMB);
    sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(tank, 0, fx.from(10.5), fx.from(10.5), EAST);
    const man = sim.spawn(sim.addUnitType(RIFLEMAN), 0, fx.from(12.5), fx.from(10.5), EAST);
    const charge = sim.spawn(bomb, 0, fx.from(14.5), fx.from(10.5), EAST);
    sim.tick(); // the hull grid is built, with the parked hull in it
    for (const id of [mover, charge]) sim.teleport(id, fx.from(20.5), fx.from(21.1));
    const z = inner(sim);
    expect(z.sepEndRefused(mover), 'a hull, 0.4 tile inside another').toBe(true);
    sim.teleport(man, fx.from(20.5), fx.from(20.6));
    expect(z.sepEndRefused(man), 'a man, standing in the middle of it').toBe(false);
    expect(z.sepEndRefused(charge), 'a kamikaze').toBe(false);
    const off = (name: string, set: () => void, unset: () => void): void => {
      set();
      expect(z.sepEndRefused(mover), name).toBe(false);
      unset();
      expect(z.sepEndRefused(mover), `${name}, put back`).toBe(true);
    };
    off('a queued leg', () => (z.wpCount[mover] = 1), () => (z.wpCount[mover] = 0));
    // An accepted halt does not excuse the end of a leg: that halt is over.
    sim.state.sepThru[mover] = 255;
    expect(z.sepEndRefused(mover), 'with an accepted halt').toBe(true);
    sim.state.sepThru[mover] = 0;
    off('pinned', () => (sim.state.pinned[mover] = 1), () => (sim.state.pinned[mover] = 0));
    off('a sweep', () => (z.sweepOrder[mover] = 1), () => (z.sweepOrder[mover] = 0));
    off('a formation member', () => ((z.fmLive = true), (z.fmGroup[mover] = 0)), () => ((z.fmLive = false), (z.fmGroup[mover] = -1)));
    for (const col of ['focusTarget', 'demolishOrder', 'garrisonGoal', 'boardGoal', 'chargeOrder', 'defuseOrder', 'buildSite'] as const) {
      // (Not the parked hull's id: a unit boarding the hull it stands in is exempt from separation anyway.)
      off(col, () => (z[col][mover] = col === 'buildSite' ? 0 : man), () => (z[col][mover] = -1));
    }
    // Clear of it by a hair under a tenth of a tile: not inside.
    sim.teleport(mover, fx.from(20.5), fx.from(21.45));
    expect(z.sepEndRefused(mover), '0.05 tile inside').toBe(false);
  });

  it('a mover queueing for a goal does not end its leg behind a hull that is clearing out of that goal', () => {
    const { sim, tank } = world();
    const i = sim.spawn(tank, 0, fx.from(18.2), fx.from(20.5), EAST);
    const j = sim.spawn(tank, 0, fx.from(20.2), fx.from(20.5), EAST);
    const z = inner(sim);
    // Both bound for the same tile, j nearer and under way, i within reach of the goal: B+ ends i's leg at contact.
    for (const id of [i, j]) {
      z.goalX[id] = fx.from(20.5);
      z.goalY[id] = fx.from(20.5);
      sim.state.moving[id] = 1;
    }
    expect(z.sepAtContact(i, j, false), 'j under way to the goal').toBe(true);
    for (const [value, want, name] of [[5, true, 'passing'], [255, true, 'an accepted stop'], [129, false, 'clearing'], [248, false, 'clearing, last tick']] as const) {
      sim.state.sepThru[j] = value;
      expect(z.sepAtContact(i, j, false), name).toBe(want);
    }
  });
});

describe('an accepted stop (GH-2990)', () => {
  it('is kept while a standing hull is inside it, and forgotten on the first step that leaves it clear', () => {
    const { sim, tank } = world();
    const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(tank, 0, fx.from(20.5), fx.from(21.1), EAST);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(30.5), y: fx.from(21.1), exact: true });
    sim.tick();
    sim.state.sepThru[mover] = 255;
    let insideTicks = 0;
    let firstClear = -1;
    for (let t = 0; t < 60 && firstClear < 0; t++) {
      sim.tick();
      if (overlap(sim, parked, mover) > TENTH) {
        insideTicks++;
        expect(passOf(sim, mover), `tick ${t}, inside`).toBe(255);
      } else {
        firstClear = t;
        expect(passOf(sim, mover), `tick ${t}, the first step clear`).toBe(0);
      }
    }
    expect(insideTicks).toBeGreaterThan(3);
    expect(firstClear).toBeGreaterThan(0);
  });

  it('is kept through a pin: a hull halted on its target with a friend parked in it is still there when the pin lifts', () => {
    const { sim, tank, gunner, target } = world();
    const post = sim.spawn(gunner, 0, fx.from(20.5), fx.from(20.5), EAST);
    const friend = sim.spawn(tank, 0, fx.from(4.5), fx.from(4.5), EAST);
    sim.spawn(target, 1, fx.from(25.5), fx.from(22.5), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [post], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    for (let t = 0; t < 200; t++) sim.tick();
    expect(haltedToFire(sim, post), `post at ${at(sim, post)}`).toBe(true);
    expect(passOf(sim, post)).toBe(255);
    // A friend comes to stand 0.4 tile inside it; then the post is pinned for two seconds, and the pin lifts.
    sim.teleport(friend, sim.state.posX[post], fx.add(sim.state.posY[post], fx.from(0.6)));
    for (let t = 0; t < 300; t++) {
      if (t < 40) sim.state.pinned[post] = 1;
      sim.tick();
      expect(isPassing(passOf(sim, post)), `refused at tick ${t}`).toBe(false);
      expect(passOf(sim, post), `tick ${t}`).toBe(255);
    }
    expect(haltedToFire(sim, post)).toBe(true);
    expect(overlap(sim, post, friend)).toBeGreaterThan(TENTH);
  });

  it('does not excuse the end of a leg: a move that ends inside the same hull is refused like any other', () => {
    const { sim, tank } = world();
    const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(tank, 0, fx.from(20.5), fx.from(21.1), EAST);
    sim.state.sepThru[mover] = 255;
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(20.8), y: fx.from(21.1), exact: true });
    for (let t = 0; t < 100; t++) sim.tick();
    expect(sim.state.moving[mover]).toBe(0);
    expect(overlap(sim, parked, mover), `mover at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
  });
});

describe('the count cannot be restarted, and a refusal gives way (GH-2990)', () => {
  it('a target that comes and goes every few ticks cannot keep a boxed-in hull passing: 40 ticks, once', () => {
    const { sim, mover, target } = boxedIn();
    let passingTicks = 0;
    let after = 0;
    for (let t = 0; t < 600; t++) {
      // In sight for five ticks, gone for five.
      if (t % 10 === 5) sim.teleport(target, fx.from(2.5), fx.from(38.5));
      if (t % 10 === 0) sim.teleport(target, fx.from(24.5), fx.from(24.5));
      sim.tick();
      const p = passOf(sim, mover);
      if (isPassing(p)) {
        passingTicks++;
        expect(after, `passing again at tick ${t}`).toBe(0);
      } else if (passingTicks > 0) {
        after++;
        expect(p, `tick ${t}`).toBe(255);
      }
    }
    expect(passingTicks).toBe(40);
    expect(after).toBeGreaterThan(300);
  });

  it('a refused halt whose target is lost for good owes nothing once the hull is clear', () => {
    const { sim, tank, gunner, target } = world();
    // On its way out of the parked hull: its halt is refused at x 21.63, and clear is 31 ticks on, inside the 40
    // the count may run to.
    const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(gunner, 0, fx.from(21.1), fx.from(20.5), EAST);
    const tgt = sim.spawn(target, 1, fx.from(26.1), fx.from(24.5), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    let t = 0;
    for (; t < 400 && !isPassing(passOf(sim, mover)); t++) sim.tick();
    sim.teleport(tgt, fx.from(2.5), fx.from(38.5));
    let counted = 0;
    for (t = 0; t < 400 && overlap(sim, parked, mover) > TENTH; t++) {
      const before = passOf(sim, mover);
      sim.tick();
      if (passOf(sim, mover) === before + 1) counted++;
    }
    expect(counted, 'ticks the count ran on with no target held').toBeGreaterThan(5);
    expect(counted, 'it came clear before the count ran out').toBeLessThan(39);
    sim.tick();
    expect(passOf(sim, mover), `mover at ${at(sim, mover)}`).toBe(0);
    expect(sim.state.moving[mover]).toBe(1);
  });

  it('a hull passing through to a goal it reaches still inside clears it there, holding its target all the while', () => {
    const { sim, tank, gunner, target } = world();
    const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(gunner, 0, fx.from(19.5), fx.from(20.5), EAST);
    sim.spawn(target, 1, fx.from(24.5), fx.from(24.5), WEST);
    // Its goal is 0.1 tile past the parked hull's centre: its halt is refused at x 20.03, and the goal is 23 ticks
    // on from there, inside the 40 a refused halt is given, and deep inside the hull.
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(20.6), y: fx.from(20.5), exact: true });
    let passed = 0;
    let cleared = 0;
    let clearedHolding = 0;
    for (let t = 0; t < 400; t++) {
      sim.tick();
      const p = passOf(sim, mover);
      if (isPassing(p)) passed++;
      if (isClearing(p)) {
        cleared++;
        if (inner(sim).engaging[mover] === 1) clearedHolding++;
      }
    }
    expect(passed, 'ticks passing').toBeGreaterThan(20);
    expect(cleared, 'ticks clearing').toBeGreaterThan(0);
    expect(clearedHolding, 'of them, with a target held').toBeGreaterThan(0);
    expect(sim.state.moving[mover], `mover at ${at(sim, mover)}`).toBe(0);
    expect(overlap(sim, parked, mover)).toBeLessThanOrEqual(TENTH);
  });

  it('a hull pinned while it clears ends its leg where it is', () => {
    const { sim, tank, crawler } = world();
    sim.spawn(tank, 0, fx.from(29.9), fx.from(20.5), EAST);
    const beside = sim.spawn(tank, 0, fx.from(27.0), fx.from(21.0), EAST);
    const mover = sim.spawn(crawler, 0, fx.from(27.899), fx.from(20.5), EAST);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(29.9), y: fx.from(20.5), exact: true });
    let t = 0;
    for (; t < 50 && !isClearing(passOf(sim, mover)); t++) sim.tick();
    expect(isClearing(passOf(sim, mover))).toBe(true);
    sim.state.pinned[mover] = 1;
    sim.tick();
    expect([sim.state.moving[mover], passOf(sim, mover)]).toEqual([0, 0]);
    expect(overlap(sim, beside, mover)).toBeGreaterThan(TENTH);
  });

  it('a hull that loses its tracks while its halt is refused owes nothing', () => {
    const { sim, tank, gunner, target } = world();
    sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(gunner, 0, fx.from(19.5), fx.from(20.5), EAST);
    sim.spawn(target, 1, fx.from(24.5), fx.from(24.5), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    let t = 0;
    for (; t < 400 && !isPassing(passOf(sim, mover)); t++) sim.tick();
    expect(isPassing(passOf(sim, mover))).toBe(true);
    sim.state.mobilityKilled[mover] = 1;
    sim.tick();
    expect(passOf(sim, mover)).toBe(0);
  });

  // (Not toward either parked hull: a goal one of them covers ends the leg at contact, and that end is not refused
  // a second time in this place.)
  for (const how of ['an order', 'a goal written by the sim itself, a tile north', 'a goal written by the sim itself, three tiles north'] as const) {
    it(`a clearing hull given somewhere to go (${how}) goes there, and the clearing is over`, () => {
      const { sim, tank, crawler } = world();
      sim.spawn(tank, 0, fx.from(29.9), fx.from(20.5), EAST);
      sim.spawn(tank, 0, fx.from(27.0), fx.from(21.0), EAST);
      const mover = sim.spawn(crawler, 0, fx.from(27.899), fx.from(20.5), EAST);
      sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(29.9), y: fx.from(20.5), exact: true });
      let t = 0;
      for (; t < 50 && !isClearing(passOf(sim, mover)); t++) sim.tick();
      for (let k = 0; k < 5; k++) sim.tick();
      expect(isClearing(passOf(sim, mover))).toBe(true);
      const z = inner(sim);
      if (how === 'an order') sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(27.9), y: fx.from(10.5), exact: true });
      else z.goalY[mover] = fx.sub(z.goalY[mover], how.endsWith('three tiles north') ? 3 * ONE : ONE);
      sim.tick();
      const goal = [z.goalX[mover], z.goalY[mover]];
      for (let k = 0; k < 30; k++) {
        sim.tick();
        expect(passOf(sim, mover), `tick ${k} after`).toBe(0);
        expect(sim.state.moving[mover]).toBe(1);
        expect([z.goalX[mover], z.goalY[mover]], 'the goal it was given is kept').toEqual(goal);
      }
    });
  }
});

describe('a hull whose leg end is refused follows no field (GH-2990)', () => {
  it('given a goal a tile west, behind a parked hull, it heads for it and the leg ends at contact: once in a place', () => {
    const { sim, tank, crawler } = world();
    sim.spawn(tank, 0, fx.from(29.9), fx.from(20.5), EAST);
    sim.spawn(tank, 0, fx.from(27.0), fx.from(21.0), EAST);
    const mover = sim.spawn(crawler, 0, fx.from(27.899), fx.from(20.5), EAST);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(29.9), y: fx.from(20.5), exact: true });
    for (let t = 0; t < 50 && !isClearing(passOf(sim, mover)); t++) sim.tick();
    for (let k = 0; k < 5; k++) sim.tick();
    expect(isClearing(passOf(sim, mover))).toBe(true);
    // The sim itself gives it somewhere to go, and no field with it. On the field of the leg that brought it here it
    // would crawl on east, away from the goal, for as long as anyone watched.
    const z = inner(sim);
    z.goalX[mover] = fx.sub(z.goalX[mover], ONE);
    let stopped = -1;
    for (let k = 0; k < 30 && stopped < 0; k++) {
      sim.tick();
      expect(passOf(sim, mover), `tick ${k} after`).toBe(0);
      if (sim.state.moving[mover] === 0) stopped = k;
    }
    expect(stopped, `mover at ${at(sim, mover)}`).toBeGreaterThanOrEqual(0);
  });
});

describe('the distance limit: 1.5 tiles from where the halt was refused, whichever comes first (GH-2990)', () => {
  /** A lane one tile wide between boulder rows, eight hulls parked in it nose to tail from x 20.5, and a fast gunner
   *  inside the first, attack-moving east down the lane with a target in reach the whole way. It cannot steer out,
   *  so once its valve opens it drives on through the row. */
  function alongARow(south: boolean): { sim: Sim; mover: number; target: number; row: number[] } {
    const { sim, tank, fast, target } = world();
    // `south` turns the whole fixture a quarter: the lane runs down x 14 and the row is parked from y 12.5.
    const P = (along: number, across: number): [Fx, Fx] => (south ? [fx.from(across - 6), fx.from(along - 8)] : [fx.from(along), fx.from(across)]);
    for (let a = 0; a < 40; a++) for (const c of [19, 21]) sim.setBoulder(south ? c - 6 : a, south ? a : c, true);
    const face = south ? ONE / 4 : EAST;
    const row = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => sim.spawn(tank, 0, ...P(20.5 + 2 * k, 20.5), face));
    const mover = sim.spawn(fast, 0, ...P(20.4, 20.5), face);
    // In reach from the first tick to the last (the limit stops the mover at about 21.9).
    const tgt = sim.spawn(target, 1, ...P(24.5, 24.5), WEST);
    const [gx, gy] = P(38.5, 20.5);
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: gx, y: gy, exact: true });
    return { sim, mover, target: tgt, row };
  }
  const insideAny = (sim: Sim, mover: number, row: readonly number[]): boolean => row.some((j) => overlap(sim, j, mover) > TENTH);

  for (const how of ['holding its target', 'its target lost on the way', 'holding its target, driving south'] as const) {
    it(`a fast hull passing down a row of parked ones stops 1.5 tiles on, still inside, long before 2 s (${how})`, () => {
      const south = how.endsWith('south');
      const { sim, mover, target, row } = alongARow(south);
      const along = (id: number): number => (south ? yOf(sim, id) : xOf(sim, id));
      let from = -1;
      let passingTicks = 0;
      let furthest = 0;
      for (let t = 0; t < 300; t++) {
        const xBefore = along(mover);
        sim.tick();
        if (isPassing(passOf(sim, mover))) {
          if (from < 0) {
            from = xBefore;
            if (how === 'its target lost on the way') sim.teleport(target, fx.from(2.5), fx.from(38.5));
          }
          passingTicks++;
          furthest = Math.max(furthest, along(mover) - from);
        }
      }
      expect(from, 'a halt was refused').toBeGreaterThan(0);
      expect(passingTicks).toBeLessThan(40);
      // One step of 0.15 tile is taken on the tick the limit is found passed.
      expect(furthest).toBeGreaterThan(1.3);
      expect(furthest).toBeLessThan(1.7);
      if (how !== 'its target lost on the way') {
        expect(haltedToFire(sim, mover), `mover at ${at(sim, mover)}`).toBe(true);
        expect(along(mover) - from).toBeLessThan(1.7);
        expect(insideAny(sim, mover, row)).toBe(true);
      }
    });
  }
});

describe('the clearing step (GH-2990)', () => {
  /** The mover is ordered onto a hull parked 2.5 tiles ahead, and its leg ends at contact, half a tile inside a hull
   *  parked beside it on `side`. `prepare` may wall the ground first. */
  function contactBeside(side: 'south' | 'north', y: number, prepare?: (sim: Sim) => void, make?: () => ReturnType<typeof world>) {
    const w = make?.() ?? world();
    prepare?.(w.sim);
    const goalHolder = w.sim.spawn(w.tank, 0, fx.from(29.9), fx.from(y), EAST);
    const beside = w.sim.spawn(w.tank, 0, fx.from(27.0), fx.from(side === 'south' ? y + 0.5 : y - 0.5), EAST);
    const mover = w.sim.spawn(w.tank, 0, fx.from(27.4), fx.from(y), EAST);
    w.sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(29.9), y: fx.from(y), exact: true });
    return { sim: w.sim, goalHolder, beside, mover };
  }

  for (const side of ['south', 'north'] as const) {
    it(`a hull beside it to the ${side}: it clears to the other side, turning to its step`, () => {
      const { sim, beside, goalHolder, mover } = contactBeside(side, 20.5);
      for (let t = 0; t < 200; t++) sim.tick();
      expect(sim.state.moving[mover], `mover at ${at(sim, mover)}`).toBe(0);
      expect(overlap(sim, beside, mover)).toBeLessThanOrEqual(TENTH);
      expect(overlap(sim, goalHolder, mover)).toBeLessThanOrEqual(TENTH);
      if (side === 'south') expect(yOf(sim, mover)).toBeLessThan(20.45);
      else expect(yOf(sim, mover)).toBeGreaterThan(20.55);
      expect(sim.state.facing[mover], 'it turned as it went').not.toBe(EAST);
    });
  }

  it('does not step onto ground a vehicle cannot cross: walled in to the north, it ends where it stands', () => {
    // Boulders along row 19: the only side that goes no deeper is across the tile line at y 20, 0.1 tile north.
    const { sim, beside, mover } = contactBeside('south', 20.1, (s) => {
      for (let x = 0; x < 48; x++) s.setBoulder(x, 19, true);
    });
    for (let t = 0; t < 200; t++) sim.tick();
    expect(sim.state.moving[mover], `mover at ${at(sim, mover)}`).toBe(0);
    expect(yOf(sim, mover)).toBeGreaterThanOrEqual(20);
    expect(overlap(sim, beside, mover)).toBeGreaterThan(TENTH);
  });

  it("does not step out of its side's set-up region: the band to the north, it ends where it stands", () => {
    const region = new Int8Array(48 * 40);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 48; x++) region[y * 48 + x] = y <= 19 ? -1 : 0;
    const { sim, beside, mover } = contactBeside('south', 20.1, undefined, () => {
      const w = world();
      w.sim.beginSetup({ untilTick: 4000, region });
      return w;
    });
    for (let t = 0; t < 200; t++) sim.tick();
    expect(sim.state.moving[mover], `mover at ${at(sim, mover)}`).toBe(0);
    expect(yOf(sim, mover)).toBeGreaterThanOrEqual(20);
    expect(overlap(sim, beside, mover)).toBeGreaterThan(TENTH);
  });

  it('a hull that aims with its body does not bend toward its target as it clears: a target behind it, and it still leaves forward', () => {
    const { sim, tank, target } = world();
    const soft = sim.addUnitType(SOFT);
    const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(soft, 0, fx.from(19.5), fx.from(20.5), EAST);
    // The target is behind and to the south of where the leg ends: bearing about 140 degrees off the way it drives.
    sim.spawn(target, 1, fx.from(16.5), fx.from(24.5), EAST);
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(21.2), y: fx.from(20.5), exact: true });
    let cleared = 0;
    for (let t = 0; t < 400; t++) {
      sim.tick();
      if (isClearing(passOf(sim, mover))) cleared++;
    }
    expect(cleared, 'ticks clearing').toBeGreaterThan(10);
    expect(sim.state.moving[mover], `mover at ${at(sim, mover)}`).toBe(0);
    expect(overlap(sim, parked, mover)).toBeLessThanOrEqual(TENTH);
    expect(xOf(sim, mover), 'it left forward, to the east').toBeGreaterThan(21.5);
  });
});

describe('a refused halt with no target left (GH-2990)', () => {
  it('still ends after 40 ticks when the hull cannot get clear, and never turns into a clearing', () => {
    const { sim, mover, target } = boxedIn();
    let passingTicks = 0;
    for (let t = 0; t < 400; t++) {
      sim.tick();
      const p = passOf(sim, mover);
      if (isPassing(p)) {
        if (passingTicks === 0) sim.teleport(target, fx.from(2.5), fx.from(38.5));
        passingTicks++;
      } else if (passingTicks > 0) {
        expect(p, `tick ${t}`).toBe(255);
      }
    }
    expect(passingTicks).toBe(40);
  });
});

describe("site C: the hold of an attack order (GH-2990)", () => {
  /** A hull parked at 23.5, the mover at rest 0.4 tile east of its centre and deep inside it, and prey 6.6 tiles
   *  east of the mover: out of the 6 tiles it stops at. Run until the mover has identified the prey, then ordered
   *  to attack it: it drives east and comes into reach at x 24.5, a tile from the parked hull's centre and still
   *  inside it. `parked: false` leaves the parked hull out. */
  function attackFromInside(type: UnitTypeJson, opts: { parked?: boolean; order?: boolean; preyX?: number; corner?: boolean } = {}) {
    const { sim, tank } = world();
    // `corner` slides the whole fixture 22 tiles west and 19 north: the parked hull at 1.5, 1.5.
    const ox = opts.corner === true ? -22 : 0;
    const oy = opts.corner === true ? -19 : 0;
    const parked = opts.parked === false ? -1 : sim.spawn(tank, 0, fx.from(23.5 + ox), fx.from(20.5 + oy), EAST);
    const mover = sim.spawn(sim.addUnitType({ ...type, id: 'pt_attacker' }), 0, fx.from(23.9 + ox), fx.from(20.5 + oy), EAST);
    const prey = sim.spawn(sim.addUnitType(PREY), 1, fx.from((opts.preyX ?? 30.5) + ox), fx.from(20.5 + oy), WEST);
    for (let k = 0; k < 200 && !sim.canFocus(mover, prey); k++) sim.tick();
    expect(sim.canFocus(mover, prey), 'the prey is identified').toBe(true);
    if (opts.order !== false) sim.queueCommand({ kind: 'attack', ids: [mover], target: prey });
    return { sim, parked, mover, prey };
  }
  const reachOf = (sim: Sim, a: number, b: number): number => Math.hypot(xOf(sim, a) - xOf(sim, b), yOf(sim, a) - yOf(sim, b));

  it('in the clear it is today\'s hold: at rest on the tick it comes into reach, and nothing is ever owed', () => {
    const { sim, mover, prey } = attackFromInside(FAST, { parked: false });
    let rested = -1;
    for (let t = 0; t < 60; t++) {
      sim.tick();
      expect(passOf(sim, mover), `tick ${t}`).toBe(0);
      if (rested < 0 && sim.state.moving[mover] === 0 && t > 0) rested = t;
      if (rested >= 0) expect(sim.state.moving[mover], `tick ${t}`).toBe(0);
    }
    expect(rested).toBeGreaterThan(0);
    // It stops on the first tick it is within 6 tiles: one step of 0.15 at most inside that.
    expect(reachOf(sim, mover, prey)).toBeLessThanOrEqual(6);
    expect(reachOf(sim, mover, prey)).toBeGreaterThan(5.85);
    expect(inner(sim).focusTarget[mover]).toBe(prey);
  });

  for (const type of [FAST, GUNNER]) {
    it(`in reach inside a parked hull it clears that hull first, then holds, its order kept (${type.id})`, () => {
      const { sim, parked, mover, prey } = attackFromInside(type);
      let clearing = 0;
      let rested = -1;
      for (let t = 0; t < 400; t++) {
        sim.tick();
        const p = passOf(sim, mover);
        expect(p, `tick ${t}: a proposed hold never outlives its tick`).not.toBe(SEP_THRU_HOLD);
        if (isClearing(p)) {
          clearing++;
          expect(rested, `tick ${t}: clearing again after it came to rest`).toBe(-1);
          expect(sim.state.moving[mover]).toBe(1);
          expect(inner(sim).sepThruLive, 'the refusal joins the hash').toBe(true);
        } else if (clearing > 0 && rested < 0) {
          rested = t;
        }
        if (rested >= 0) {
          expect(sim.state.moving[mover], `tick ${t}`).toBe(0);
          expect(p, `tick ${t}`).toBe(0);
        }
        // Until it is clear it is never at rest in reach: the hold today's code would have made.
        if (clearing === 0 && reachOf(sim, mover, prey) <= 6) expect(sim.state.moving[mover], `tick ${t}`).toBe(1);
      }
      expect(clearing, 'ticks clearing').toBeGreaterThan(0);
      expect(clearing).toBeLessThan(SEP_THRU_TICKS);
      expect(rested).toBeGreaterThan(0);
      expect(overlap(sim, parked, mover), `mover at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
      expect(inner(sim).focusTarget[mover], 'the order stands').toBe(prey);
      expect(reachOf(sim, mover, prey)).toBeLessThanOrEqual(6.5);
    });
  }

  it('a hull at rest inside another, given an order on prey already in reach, stays at rest: a stop is never revoked', () => {
    const { sim, parked, mover, prey } = attackFromInside(FAST, { preyX: 29.5 });
    const from = at(sim, mover);
    for (let t = 0; t < 100; t++) {
      sim.tick();
      expect(passOf(sim, mover), `tick ${t}`).toBe(0);
      expect(sim.state.moving[mover], `tick ${t}`).toBe(0);
    }
    expect(at(sim, mover)).toBe(from);
    expect(inner(sim).focusTarget[mover]).toBe(prey);
    expect(overlap(sim, parked, mover)).toBeGreaterThan(TENTH);
  });

  it('and so does one whose last step was a tick ago: at rest is at rest, whatever it did the tick before', () => {
    const { sim, parked, mover, prey } = attackFromInside(FAST, { preyX: 29.5, order: false });
    const from = at(sim, mover);
    // Staged: it took the last step of an accepted leg on the tick before the order, and stands.
    inner(sim).displaced[mover] = 1;
    sim.queueCommand({ kind: 'attack', ids: [mover], target: prey });
    for (let t = 0; t < 100; t++) {
      sim.tick();
      expect(passOf(sim, mover), `tick ${t}`).toBe(0);
      expect(sim.state.moving[mover], `tick ${t}`).toBe(0);
    }
    expect(at(sim, mover)).toBe(from);
    expect(inner(sim).focusTarget[mover]).toBe(prey);
    expect(overlap(sim, parked, mover)).toBeGreaterThan(TENTH);
  });

  it('a hull halted on its target with a friend parked in it, given an order on that target, stays where it is: an accepted stop is never re-opened', () => {
    // Found by the sim-guard read of the merge with GH-2962. A halted attack-mover still has `moving` 1, and the
    // order took that for a hull under way: it proposed a hold, the hold was refused, and the hull drove 1.8 tiles
    // out of its post.
    const { sim, tank, gunner, target } = world();
    const post = sim.spawn(gunner, 0, fx.from(20.5), fx.from(20.5), EAST);
    const friend = sim.spawn(tank, 0, fx.from(4.5), fx.from(4.5), EAST);
    const prey = sim.spawn(target, 1, fx.from(25.5), fx.from(22.5), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [post], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    for (let t = 0; t < 200; t++) sim.tick();
    expect(haltedToFire(sim, post), `post at ${at(sim, post)}`).toBe(true);
    expect(passOf(sim, post)).toBe(255);
    expect(sim.canFocus(post, prey), 'the target is identified').toBe(true);
    sim.teleport(friend, sim.state.posX[post], fx.add(sim.state.posY[post], fx.from(0.6)));
    for (let t = 0; t < 40; t++) sim.tick();
    const from = at(sim, post);
    sim.queueCommand({ kind: 'attack', ids: [post], target: prey });
    for (let t = 0; t < 300; t++) {
      sim.tick();
      expect(sim.state.moving[post], `under way at tick ${t}, at ${at(sim, post)}`).toBe(0);
      expect(isClearing(passOf(sim, post)), `clearing at tick ${t}`).toBe(false);
    }
    expect(at(sim, post)).toBe(from);
    expect(inner(sim).focusTarget[post]).toBe(prey);
    expect(overlap(sim, post, friend)).toBeGreaterThan(TENTH);
  });

  it('an order to attack and then a halt, a hold stance or smoke in the same tick: the later order is obeyed where the hull stands', () => {
    // Found by the second sim-guard read. The attack order proposed a hold; the later order took the focus away but
    // not the proposal, and the leftover was settled as refused: the hull drove 1.6 tiles under no order at all.
    const later: [string, ((sim: Sim, id: number) => void) | null][] = [
      ['nothing', null],
      ['a halt', (sim, id) => sim.queueCommand({ kind: 'halt', ids: [id] })],
      ['a hold stance', (sim, id) => sim.queueCommand({ kind: 'setStance', ids: [id], stance: 'hold' })],
      ['smoke', (sim, id) => sim.queueCommand({ kind: 'smoke', ids: [id], x: fx.from(26.5), y: fx.from(20.5) })],
    ];
    expect(later.length).toBe(4);
    for (const [name, order] of later) {
      const { sim, tank } = world();
      const parked = sim.spawn(tank, 0, fx.from(23.5), fx.from(20.5), EAST);
      const mover = sim.spawn(sim.addUnitType({ ...GUNNER, id: 'pt_attacker', abilities: ['smoke'] }), 0, fx.from(23.7), fx.from(20.5), EAST);
      const prey = sim.spawn(sim.addUnitType(PREY), 1, fx.from(28.5), fx.from(20.5), WEST);
      for (let k = 0; k < 200 && !sim.canFocus(mover, prey); k++) sim.tick();
      expect(sim.canFocus(mover, prey), 'the prey is identified').toBe(true);
      sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(40.5), y: fx.from(20.5), exact: true });
      for (let t = 0; t < 5; t++) sim.tick();
      expect(sim.state.moving[mover], name).toBe(1);
      expect(overlap(sim, mover, parked), name).toBeGreaterThan(TENTH);
      const from = at(sim, mover);
      sim.queueCommand({ kind: 'attack', ids: [mover], target: prey });
      if (order !== null) order(sim, mover);
      let cleared = 0;
      for (let t = 0; t < 400; t++) {
        sim.tick();
        if (isClearing(passOf(sim, mover))) cleared++;
      }
      if (order === null) {
        // The control: the order alone is refused its hold, the hull clears the parked one and holds there.
        expect(cleared, name).toBeGreaterThan(0);
        expect(overlap(sim, mover, parked), name).toBeLessThanOrEqual(TENTH);
        expect(inner(sim).focusTarget[mover], name).toBe(prey);
      } else {
        expect(cleared, name).toBe(0);
        expect(at(sim, mover), name).toBe(from);
        expect(inner(sim).focusTarget[mover], name).toBe(-1);
      }
      expect(sim.state.moving[mover], name).toBe(0);
    }
  });

  it('a hull waiting at a formation checkpoint, a friend parked in it, given an order on prey in reach, stays where it is: it has no stop to refuse', () => {
    // Found by the second sim-guard read. A member held at a checkpoint has `moving` 1 and stands. The order took it
    // for a hull under way, proposed a hold, the hold was refused, and the hull drove 1.8 tiles out of its place.
    // And by the third: so it did on the tick the member arrived, when its last step was a tick old.
    const column = JSON.parse(readFileSync(new URL('../../../data/formations/column.json', import.meta.url), 'utf8')) as FormationJson;
    for (const when of ['waiting', 'the tick it arrived'] as const) {
      const { sim, tank } = world();
      // The shipped Column with the longest dress the schema allows, so the lead waits long enough to be given an order.
      sim.addFormationType({ ...column, id: 'pt_column', march: { legs: true, leg_tiles: 8, pace: 'slowest_ground', dress_s: 10 } });
      const lead = sim.spawn(sim.addUnitType({ ...FAST, id: 'pt_lead' }), 0, fx.from(8.5), fx.from(20.5), EAST);
      const lag = sim.spawn(sim.addUnitType({ ...GUNNER, id: 'pt_lag' }), 0, fx.from(4.5), fx.from(20.5), EAST);
      const friend = sim.spawn(tank, 0, fx.from(4.5), fx.from(4.5), EAST);
      const prey = sim.spawn(sim.addUnitType(PREY), 1, fx.from(44.5), fx.from(36.5), WEST);
      sim.queueCommand({ kind: 'move', ids: [lead, lag], x: fx.from(40.5), y: fx.from(20.5), formation: 'pt_column' });
      const z = inner(sim);
      for (let k = 0; k < 900 && z.fmDuty[lead] !== 1; k++) sim.tick();
      expect(z.fmDuty[lead], 'the lead waits at its checkpoint').toBe(1);
      sim.teleport(friend, sim.state.posX[lead], fx.add(sim.state.posY[lead], fx.from(0.6)));
      sim.teleport(prey, fx.add(sim.state.posX[lead], fx.from(4)), sim.state.posY[lead]);
      for (let t = 0; t < 60 && !sim.canFocus(lead, prey); t++) sim.tick();
      expect(sim.canFocus(lead, prey), 'the prey is identified').toBe(true);
      expect(z.fmDuty[lead], 'and it still waits').toBe(1);
      expect(sim.state.moving[lead]).toBe(1);
      expect(z.displaced[lead]).toBe(0);
      // Staged for the second case: its last step was on the tick before the order.
      if (when === 'the tick it arrived') z.displaced[lead] = 1;
      expect(overlap(sim, lead, friend)).toBeGreaterThan(TENTH);
      const from = at(sim, lead);
      sim.queueCommand({ kind: 'attack', ids: [lead], target: prey });
      for (let t = 0; t < 300; t++) {
        sim.tick();
        expect(at(sim, lead), `${when}: moved at tick ${t}`).toBe(from);
        expect(isClearing(passOf(sim, lead)), `${when}: clearing at tick ${t}`).toBe(false);
      }
      expect(z.focusTarget[lead], when).toBe(prey);
    }
  });

  it('a move and then an order to attack in the same tick, given to a hull that stands: it has not taken a step, and stays', () => {
    // Found by the fourth sim-guard read. The move put `moving` 1 on a hull that stood, the order read it as under
    // way, and the hull drove 1.6 tiles out of its place. Under way is also having really moved, or a refusal.
    for (const first of ['move', 'attackMove'] as const) {
      for (const how of ['at rest', 'halted on its target'] as const) {
        const { sim, tank, gunner, target } = world();
        const post = sim.spawn(gunner, 0, fx.from(20.5), fx.from(20.5), EAST);
        const friend = sim.spawn(tank, 0, fx.from(4.5), fx.from(4.5), EAST);
        const prey = sim.spawn(target, 1, fx.from(25.5), fx.from(21.5), WEST);
        if (how === 'halted on its target') sim.queueCommand({ kind: 'attackMove', ids: [post], x: fx.from(44.5), y: fx.from(20.5), exact: true });
        for (let t = 0; t < 200; t++) sim.tick();
        if (how === 'halted on its target') expect(haltedToFire(sim, post), `post at ${at(sim, post)}`).toBe(true);
        else expect(sim.state.moving[post]).toBe(0);
        expect(sim.canFocus(post, prey), 'the target is identified').toBe(true);
        sim.teleport(friend, sim.state.posX[post], fx.add(sim.state.posY[post], fx.from(0.6)));
        for (let t = 0; t < 40; t++) sim.tick();
        expect(overlap(sim, post, friend)).toBeGreaterThan(TENTH);
        const from = at(sim, post);
        sim.queueCommand({ kind: first, ids: [post], x: fx.from(44.5), y: fx.from(20.5), exact: true });
        sim.queueCommand({ kind: 'attack', ids: [post], target: prey });
        for (let t = 0; t < 300; t++) {
          sim.tick();
          expect(at(sim, post), `${first}, ${how}: moved at tick ${t}`).toBe(from);
          expect(isClearing(passOf(sim, post)), `${first}, ${how}: clearing at tick ${t}`).toBe(false);
        }
        expect(inner(sim).focusTarget[post], `${first}, ${how}`).toBe(prey);
      }
    }
  });

  it('a hull under way whose step was refused for a tick is under way still: an order given then is refused its hold, and it clears', () => {
    // Found by the third sim-guard read, in its world (raw Q16.16). "Really moved on the last tick" was the wrong
    // reading of under way: this hull, 8 ticks into a refused halt, stood for a tick with its step refused, and an
    // order given then stopped it 0.84 tile inside the hull the rule had just driven it into.
    const { sim, tank, fast } = world();
    const parked = [sim.spawn(tank, 0, 1329945, 1368774, 64724), sim.spawn(tank, 0, 1146182, 1324624, 45212)]; // at 20.29,20.89 and 17.49,20.21
    const mover = sim.spawn(fast, 0, fx.from(13), fx.from(20.5), EAST);
    const prey = sim.spawn(sim.addUnitType(PREY), 1, 1481276, 1535655, WEST); // at 22.60,23.43
    const deepest = (): Fx => Math.max(...parked.map((q) => overlap(sim, q, mover)));
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(40.5), y: fx.from(20.5), exact: true });
    for (let t = 0; t < 76; t++) sim.tick();
    expect(isPassing(passOf(sim, mover)), `its halt is refused (${passOf(sim, mover)})`).toBe(true);
    expect(sim.state.moving[mover]).toBe(1);
    expect(inner(sim).displaced[mover], 'and on this tick its step was refused: it stood').toBe(0);
    expect(deepest()).toBeGreaterThan(TENTH);
    sim.queueCommand({ kind: 'attack', ids: [mover], target: prey });
    for (let t = 0; t < 250; t++) sim.tick();
    expect(deepest(), `at rest at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
    expect(sim.state.moving[mover]).toBe(0);
    expect(inner(sim).focusTarget[mover]).toBe(prey);
  });

  it('and so is one whose newest order still waits for its path (GH-2779): driving out of a hull, sent on and then told to attack in the same tick, it clears', () => {
    // Past its side's build budget an order of one unit queues for its field and the unit stands, and others read it as standing
    // (`sepMoves`). This question is about the tick before the order, so it must not. Mutation: ask `sepMoves` there. It ends a tile inside.
    const { sim, parked, mover, prey } = attackFromInside(GUNNER, { order: false, preyX: 29.5 });
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    for (let t = 0; t < 4; t++) sim.tick();
    expect(inner(sim).displaced[mover], 'it is driving').toBe(1);
    expect(overlap(sim, mover, parked), 'and still inside').toBeGreaterThan(TENTH);
    (sim as unknown as { fieldBudgetSpent: () => boolean }).fieldBudgetSpent = () => true;
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(44.5), y: fx.from(30.5), exact: true });
    sim.queueCommand({ kind: 'attack', ids: [mover], target: prey });
    sim.tick();
    expect(sim.deferredSlotFields, 'its move waits for a path').toBe(1);
    for (let t = 0; t < 250; t++) sim.tick();
    expect(overlap(sim, mover, parked), `at rest at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
    expect(sim.state.moving[mover]).toBe(0);
    expect(inner(sim).focusTarget[mover]).toBe(prey);
  });

  it('a hull that has driven off an accepted stop and is still inside the hull beside it is a hull under way: its hold is refused like any other', () => {
    // The other half of "an accepted stop is never re-opened": what the order reads is whether the hull really
    // moved on the last tick, not whether a stop was once accepted here. Read from the mark of the accepted stop
    // (255), this hull was stopped where it was, deeper than its post.
    const { sim, tank, gunner, target } = world();
    const post = sim.spawn(gunner, 0, fx.from(20.5), fx.from(20.5), EAST);
    const friend = sim.spawn(tank, 0, fx.from(4.5), fx.from(4.5), EAST);
    const prey = sim.spawn(target, 1, fx.from(25.5), fx.from(22.5), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [post], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    for (let t = 0; t < 200; t++) sim.tick();
    expect(haltedToFire(sim, post), `post at ${at(sim, post)}`).toBe(true);
    sim.teleport(friend, sim.state.posX[post], fx.add(sim.state.posY[post], fx.from(0.6)));
    for (let t = 0; t < 40; t++) sim.tick();
    sim.queueCommand({ kind: 'move', ids: [post], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    for (let t = 0; t < 3; t++) sim.tick();
    expect(passOf(sim, post), 'the accepted stop is still marked').toBe(255);
    expect(inner(sim).displaced[post]).toBe(1);
    expect(overlap(sim, post, friend)).toBeGreaterThan(TENTH);
    sim.queueCommand({ kind: 'attack', ids: [post], target: prey });
    let cleared = 0;
    for (let t = 0; t < 300; t++) {
      sim.tick();
      if (isClearing(passOf(sim, post))) cleared++;
    }
    expect(cleared).toBeGreaterThan(0);
    expect(overlap(sim, post, friend)).toBeLessThanOrEqual(TENTH);
    expect(sim.state.moving[post]).toBe(0);
    expect(inner(sim).focusTarget[post]).toBe(prey);
  });

  it('by the corner of the map a first hold is refused like any other: 0, 0 is no place', () => {
    // The hold is proposed at about 2.5, 1.5: under 3 tiles from the corner, where an unwritten place reads.
    const { sim, parked, mover } = attackFromInside(FAST, { corner: true });
    let clearing = 0;
    for (let t = 0; t < 200; t++) {
      sim.tick();
      if (isClearing(passOf(sim, mover))) clearing++;
    }
    expect(clearing).toBeGreaterThan(0);
    expect(sim.state.moving[mover]).toBe(0);
    expect(overlap(sim, parked, mover), `mover at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
  });

  it('a man who comes into reach inside a hull stops as he always has', () => {
    const { sim, mover } = attackFromInside(RIFLEMAN);
    let rested = false;
    for (let t = 0; t < 200; t++) {
      sim.tick();
      expect(passOf(sim, mover), `tick ${t}`).toBe(0);
      if (t > 0 && sim.state.moving[mover] === 0) rested = true;
    }
    expect(rested).toBe(true);
    expect(xOf(sim, mover), `at ${at(sim, mover)}`).toBeLessThan(24.6);
  });

  it('a clearing hull is not steered by its order: prey that leaves reach does not start the count again', () => {
    const { sim, parked, mover, prey } = attackFromInside(GUNNER);
    const z = inner(sim);
    let clearing = 0;
    let last = 0;
    let chased = false;
    for (let t = 0; t < 400 && !chased; t++) {
      sim.tick();
      const p = passOf(sim, mover);
      if (isClearing(p)) {
        // The prey steps out of reach, still in plain sight, on the first clearing tick.
        if (clearing === 0) sim.teleport(prey, fx.from(36.5), fx.from(20.5));
        clearing++;
        expect(p, `tick ${t}: the count only rises`).toBe(last === 0 ? SEP_THRU_CLEAR + 1 : last + 1);
        last = p;
        expect([z.goalX[mover], z.goalY[mover]], `tick ${t}`).toEqual([sim.state.posX[mover], sim.state.posY[mover]]);
      } else if (clearing > 0) {
        // The clearing over, the order takes it up: under way toward the prey's tile.
        if (sim.state.moving[mover] === 1 && z.goalX[mover] >> 16 === 36) chased = true;
      }
    }
    // 0.025 tile a tick: a hull's length takes it tens of ticks, where a steered one would have had one.
    expect(clearing).toBeGreaterThan(10);
    expect(chased, `mover at ${at(sim, mover)}`).toBe(true);
    expect(overlap(sim, parked, mover)).toBeLessThanOrEqual(TENTH);
  });

  it('a hold is refused once in a place: within 5 tiles of the last refusal it is accepted, and 0, 0 is nowhere', () => {
    for (const [dx, refused] of [[0, true], [4.5, false], [-4.5, false], [5.5, true]] as const) {
      const { sim, parked, mover } = attackFromInside(FAST);
      const z = inner(sim);
      // Where a hold of this order was last refused: `dx` tiles along y from where this one will be proposed
      // (24.5, 20.5). 0 is none. Written once the order is taken up, which is what forgets an older order's place.
      sim.tick();
      expect(z.focusTarget[mover]).toBeGreaterThanOrEqual(0);
      if (dx !== 0) {
        z.sepThruX[mover] = fx.from(24.5);
        z.sepThruY[mover] = fx.from(20.5 + dx);
      }
      let clearing = 0;
      for (let t = 0; t < 200; t++) {
        sim.tick();
        if (isClearing(passOf(sim, mover))) clearing++;
      }
      expect(sim.state.moving[mover]).toBe(0);
      expect(clearing > 0, `last refused ${dx} tiles off`).toBe(refused);
      expect(overlap(sim, parked, mover) > TENTH, `last refused ${dx} tiles off: at ${at(sim, mover)}`).toBe(!refused);
      // A refused hold writes where it was proposed: the first step inside 6 tiles of the prey, on the mover's row.
      if (refused) {
        expect(fx.toNumber(z.sepThruX[mover]), 'the place is written').toBeCloseTo(24.5, 2);
        expect(z.sepThruY[mover]).toBe(fx.from(20.5));
      }
    }
  });

  it('no order forgets the place: not the same order given again, and not one on another target', () => {
    // (No parked hull: nothing is refused here, so nothing but an order could move the place.)
    const { sim, mover, prey } = attackFromInside(FAST, { order: false, parked: false });
    const z = inner(sim);
    const other = sim.spawn(sim.unitTypes.findIndex((u) => u.id === 'pt_prey'), 1, fx.from(30.5), fx.from(22.5), WEST);
    for (let k = 0; k < 200 && !sim.canFocus(mover, other); k++) sim.tick();
    z.sepThruX[mover] = fx.from(10.5);
    z.sepThruY[mover] = fx.from(11.5);
    for (const [target, name] of [[prey, 'a first order'], [prey, 'the same order again'], [other, 'another target']] as const) {
      sim.queueCommand({ kind: 'attack', ids: [mover], target });
      sim.tick();
      expect(z.focusTarget[mover], name).toBe(target);
      expect([z.sepThruX[mover], z.sepThruY[mover]], name).toEqual([fx.from(10.5), fx.from(11.5)]);
    }
  });

  it('the same order given again while it clears changes nothing: it goes on clearing, and then holds', () => {
    const { sim, parked, mover, prey } = attackFromInside(GUNNER);
    let clearing = 0;
    for (let t = 0; t < 500; t++) {
      sim.tick();
      if (isClearing(passOf(sim, mover)) && ++clearing === 5) sim.queueCommand({ kind: 'attack', ids: [mover], target: prey });
    }
    expect(clearing).toBeGreaterThan(10);
    expect(sim.state.moving[mover]).toBe(0);
    expect(inner(sim).focusTarget[mover]).toBe(prey);
    expect(overlap(sim, parked, mover), `mover at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
  });

  it('prey that dies while it clears does not end the clearing: it gets clear, and then the order is over', () => {
    const { sim, parked, mover, prey } = attackFromInside(GUNNER);
    let clearing = 0;
    for (let t = 0; t < 500; t++) {
      sim.tick();
      if (isClearing(passOf(sim, mover)) && ++clearing === 5) sim.debugKill(prey);
    }
    expect(clearing).toBeGreaterThan(10);
    expect(sim.state.moving[mover]).toBe(0);
    expect(inner(sim).focusTarget[mover]).toBe(-1);
    expect(overlap(sim, parked, mover), `mover at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
  });

  for (const how of ['a hull', 'a hull that had a stop refused 2 tiles from here', 'a man'] as const) {
    it(`an order on prey already in reach, given to ${how} driving through a parked hull, is a hold proposed like any other`, () => {
      const { sim, tank } = world();
      const parked = sim.spawn(tank, 0, fx.from(23.5), fx.from(20.5), EAST);
      // The man walks 0.5 tile a second like the hull, so the same clock brings both past the middle.
      const type = how === 'a man' ? { ...RIFLEMAN, mobility: { ...RIFLEMAN.mobility, speed_tiles_s: 0.5 } } : GUNNER;
      const mover = sim.spawn(sim.addUnitType({ ...type, id: 'pt_attacker' }), 0, fx.from(21), fx.from(20.5), EAST);
      const prey = sim.spawn(sim.addUnitType(PREY), 1, fx.from(28.5), fx.from(20.5), WEST);
      for (let k = 0; k < 200 && !sim.canFocus(mover, prey); k++) sim.tick();
      // A plain move east, through the parked hull (a hull waits for the valve; a man walks in). The order comes
      // when it is past the middle.
      sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(40.5), y: fx.from(20.5), exact: true });
      for (let k = 0; k < 900 && !(xOf(sim, mover) > 23.6 && xOf(sim, mover) < 24.4); k++) sim.tick();
      expect(xOf(sim, mover), `mover at ${at(sim, mover)}`).toBeGreaterThan(23.6);
      expect(xOf(sim, mover)).toBeLessThan(24.4);
      expect(sim.state.moving[mover]).toBe(1);
      expect(reachOf(sim, mover, prey)).toBeLessThan(6);
      const z = inner(sim);
      if (how.endsWith('from here')) {
        z.sepThruX[mover] = fx.add(sim.state.posX[mover], 2 * ONE);
        z.sepThruY[mover] = sim.state.posY[mover];
      }
      const x0 = xOf(sim, mover);
      sim.queueCommand({ kind: 'attack', ids: [mover], target: prey });
      let clearing = 0;
      for (let t = 0; t < 500; t++) {
        sim.tick();
        if (isClearing(passOf(sim, mover))) clearing++;
      }
      expect(sim.state.moving[mover]).toBe(0);
      expect(z.focusTarget[mover]).toBe(prey);
      if (how === 'a hull') {
        expect(clearing).toBeGreaterThan(0);
        expect(overlap(sim, parked, mover), `mover at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
      } else {
        // Once in a place, and hulls only: it stops where the order found it.
        expect(clearing).toBe(0);
        expect(xOf(sim, mover)).toBe(x0);
      }
    });
  }

  it('a refusal runs on from a halt into a hold: an order given while its halt is refused clears, although the place is this one', () => {
    // Prey 5.6 tiles off: inside the 6 the gun fights at, so an attack-move east halts to fire at once, inside the
    // parked hull, and that halt is refused.
    const { sim, parked, mover, prey } = attackFromInside(GUNNER, { order: false, preyX: 29.5 });
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    let passing = 0;
    for (let t = 0; t < 60 && passing < 3; t++) {
      sim.tick();
      if (isPassing(passOf(sim, mover))) passing++;
    }
    expect(passing, 'its halt is refused').toBe(3);
    expect(overlap(sim, parked, mover)).toBeGreaterThan(TENTH);
    sim.queueCommand({ kind: 'attack', ids: [mover], target: prey });
    sim.tick();
    expect(isClearing(passOf(sim, mover)), `column ${passOf(sim, mover)}`).toBe(true);
    for (let t = 0; t < 300; t++) sim.tick();
    expect(sim.state.moving[mover]).toBe(0);
    expect(overlap(sim, parked, mover), `mover at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
  });

  it('a proposed hold is settled only for a living hull with its tracks and its order, not gone to ground; and on a mover it is nothing', () => {
    for (const how of ['as it is', 'dead', 'tracks gone', 'gone to ground', 'no order', 'under way'] as const) {
      const { sim, tank, gunner } = world();
      sim.spawn(tank, 0, fx.from(23.5), fx.from(20.5), EAST);
      const mover = sim.spawn(gunner, 0, fx.from(24.5), fx.from(20.5), EAST);
      const prey = sim.spawn(sim.addUnitType(PREY), 1, fx.from(28.5), fx.from(20.5), WEST);
      const z = inner(sim);
      sim.tick();
      for (let k = 0; k < 200 && !sim.canFocus(mover, prey); k++) sim.tick();
      expect(sim.canFocus(mover, prey), 'the prey is identified').toBe(true);
      // Staged: at rest inside the parked hull on an order to attack prey in reach, with a hold proposed this tick.
      sim.state.sepThru[mover] = SEP_THRU_HOLD;
      if (how === 'dead') sim.debugKill(mover);
      // (After the kill, which takes the focus with it: each case but 'no order' has one.)
      if (how !== 'no order') z.focusTarget[mover] = prey;
      if (how === 'tracks gone') z.mobilityKilled[mover] = 1;
      if (how === 'gone to ground') z.pinned[mover] = 1;
      // Asked directly as well: a hull that dies between the proposal and the settle still has its focus.
      if (how !== 'under way') expect(z.sepHoldRefused(mover), how).toBe(how === 'as it is');
      if (how === 'under way') sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(40.5), y: fx.from(20.5), exact: true });
      sim.tick();
      const p = passOf(sim, mover);
      if (how === 'as it is') {
        expect(isClearing(p), how).toBe(true);
        expect(sim.state.moving[mover], how).toBe(1);
      } else {
        expect(p, how).toBe(0);
        expect(sim.state.moving[mover], how).toBe(how === 'under way' ? 1 : 0);
      }
    }
  });

  it('a save cut while it clears resumes to the same bytes', () => {
    const live = attackFromInside(GUNNER);
    let cut = false;
    for (let t = 0; t < 120 && !cut; t++) {
      live.sim.tick();
      cut = passOf(live.sim, live.mover) > SEP_THRU_CLEAR + 5;
    }
    expect(cut, 'it is clearing').toBe(true);
    const restored = attackFromInside(GUNNER, { order: false });
    restoreSim(restored.sim, encodeSim(live.sim));
    expect(restored.sim.hash()).toBe(live.sim.hash());
    for (let t = 0; t < 200; t++) {
      live.sim.tick();
      restored.sim.tick();
      expect(restored.sim.hash(), `tick ${t} after the cut`).toBe(live.sim.hash());
    }
    expect(live.sim.state.moving[live.mover]).toBe(0);
  });
});

describe('a building job ends a clearing (GH-2990)', () => {
  const PAD = { id: 'pt_pad', name: 'Pad', hp_per_tile: 200, garrison_slots: 2, rubble_cover: 1, owner: 0, buildable: { cost: { logistics: 250 }, build_time_s: 20, footprint: [2, 2] } };
  /** A hull that builds, at 1 tile/s. */
  const DOZER: UnitTypeJson = { ...TANK, id: 'pt_dozer', role: 'engineer', abilities: ['construct'], mobility: { speed_tiles_s: 1, wheeled: true, turn_rate_deg_s: 90, footprint: FOOTPRINT } };

  it('a dozer whose leg end was refused a tick ago, told to build beside itself, builds from where it stands', () => {
    // Found by the second sim-guard read. The job's approach tile was the tile the dozer stood on, so its new goal
    // was its own position, which is also how a clearing knows itself. It went on clearing, came to rest out of
    // reach of the site, and the job was never done.
    const { sim, tank } = world();
    const pad = sim.addStructureType(PAD);
    const dozer = sim.spawn(sim.addUnitType(DOZER), 0, fx.from(20.3), fx.from(20.5), EAST);
    const parked = sim.spawn(tank, 0, fx.from(21.0), fx.from(21.1), EAST);
    for (let t = 0; t < 5; t++) sim.tick();
    sim.queueCommand({ kind: 'move', ids: [dozer], x: fx.from(20.5), y: fx.from(20.5), exact: true });
    for (let k = 0; k < 60 && !isClearing(passOf(sim, dozer)); k++) sim.tick();
    expect(isClearing(passOf(sim, dozer)), 'the end of its leg is refused').toBe(true);
    expect(at(sim, dozer)).toBe('20.50,20.50');
    sim.queueCommand({ kind: 'construct', ids: [dozer], structType: pad, x: 18, y: 20 });
    let done = -1;
    for (let t = 0; t < 600 && done < 0; t++) for (const e of sim.tick()) if (e.kind === 'structureComplete') done = t;
    expect(done, `no pad after 600 ticks; the dozer is at ${at(sim, dozer)}`).toBeGreaterThan(0);
    // At its work it is where it means to be, inside the parked hull or not.
    expect(at(sim, dozer)).toBe('20.50,20.50');
    expect(overlap(sim, dozer, parked)).toBeGreaterThan(TENTH);
    expect(passOf(sim, dozer)).toBe(0);
  });

  it('only a clearing: a job given while a halt is refused, or over an accepted stop, wipes nothing', () => {
    for (const staged of [60, 255] as const) {
      const { sim, tank } = world();
      const pad = sim.addStructureType(PAD);
      sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
      const dozer = sim.spawn(sim.addUnitType(DOZER), 0, fx.from(20.9), fx.from(20.5), EAST);
      sim.queueCommand({ kind: 'move', ids: [dozer], x: fx.from(44.5), y: fx.from(20.5), exact: true });
      for (let t = 0; t < 3; t++) sim.tick();
      // Staged: under way inside the parked hull, 60 ticks into a refused halt, or with a stop accepted here.
      sim.state.sepThru[dozer] = staged;
      sim.queueCommand({ kind: 'construct', ids: [dozer], structType: pad, x: 30, y: 20 });
      sim.tick();
      // The halt is over with the order that wanted it, and what is left is the mark of a stop decided here.
      expect(passOf(sim, dozer), `staged ${staged}`).toBe(255);
      expect(sim.state.moving[dozer], `staged ${staged}`).toBe(1);
    }
  });
});

describe('a stop is refused once in a place (GH-2990)', () => {
  for (const [every, slow] of [[3, false], [10, false], [20, false], [3, true], [10, true]] as const) {
    it(`an attack-move to a goal inside the hull, given again every ${every} ticks${slow ? ' to a slow hull' : ''}: one refusal, then it halts to fire where it is`, () => {
      const { sim, tank, fast, gunner, target } = world();
      sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
      const mover = sim.spawn(slow ? gunner : fast, 0, fx.from(20.6), fx.from(20.5), EAST);
      sim.spawn(target, 1, fx.from(25.5), fx.from(22.5), WEST);
      for (let k = 0; k < 60; k++) sim.tick(); // the target is identified
      let owed = 0;
      let lastStep = -1;
      for (let t = 0; t < 800; t++) {
        if (t % every === 0) sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(20.9), y: fx.from(20.5), exact: true });
        const px = sim.state.posX[mover];
        const py = sim.state.posY[mover];
        sim.tick();
        const p = passOf(sim, mover);
        if (p !== 0 && p < SEP_THRU_HELD) owed++;
        if (sim.state.posX[mover] !== px || sim.state.posY[mover] !== py) lastStep = t;
      }
      // One refusal: a halt (40 ticks at most) that may run on into the end of the leg (120 more).
      expect(owed).toBeGreaterThan(0);
      expect(owed).toBeLessThanOrEqual(SEP_THRU_HALT_TICKS + SEP_THRU_TICKS);
      expect(lastStep, `its last step; mover at ${at(sim, mover)}`).toBeLessThan(SEP_THRU_HALT_TICKS + SEP_THRU_TICKS + 2 * every);
      expect(haltedToFire(sim, mover)).toBe(true);
    });
  }

  it('a move to a goal inside the hull, given again every 3 ticks: the first arrival is refused, and no other', () => {
    const { sim, tank } = world();
    sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(tank, 0, fx.from(20.6), fx.from(20.5), EAST);
    let refusals = 0;
    let was = 0;
    let driven = 0;
    for (let t = 0; t < 800; t++) {
      if (t % 3 === 0) sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(20.9), y: fx.from(20.5), exact: true });
      const px = xOf(sim, mover);
      const py = yOf(sim, mover);
      sim.tick();
      const p = passOf(sim, mover);
      if (isClearing(p) && !isClearing(was)) refusals++;
      was = p;
      driven += Math.hypot(xOf(sim, mover) - px, yOf(sim, mover) - py);
    }
    expect(refusals).toBe(1);
    expect(driven, `tiles driven; mover at ${at(sim, mover)}`).toBeLessThan(3);
  });

  it('the end of a leg: within 5 tiles of the last refusal it ends where it is, and 0, 0 is nowhere', () => {
    for (const [dx, refused, held] of [[0, true, 0], [4.5, false, 0], [-4.5, false, 0], [5.5, true, 0], [4.5, false, 255], [5.5, true, 255]] as const) {
      const { sim, tank } = world();
      const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
      const mover = sim.spawn(tank, 0, fx.from(20.5), fx.from(21.1), EAST);
      const z = inner(sim);
      // Where a stop of this hull was last refused: `dx` tiles along x from where this leg ends. 0 is none.
      if (dx !== 0) {
        z.sepThruX[mover] = fx.from(20.8 + dx);
        z.sepThruY[mover] = fx.from(21.1);
      }
      // (`held`: with a halt accepted, which is no refusal running on: the place is asked all the same.)
      sim.state.sepThru[mover] = held;
      sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(20.8), y: fx.from(21.1), exact: true });
      let clearing = 0;
      for (let t = 0; t < 100; t++) {
        sim.tick();
        if (isClearing(passOf(sim, mover))) clearing++;
      }
      expect(sim.state.moving[mover]).toBe(0);
      expect(clearing > 0, `last refused ${dx} tiles off, column ${held}`).toBe(refused);
      expect(overlap(sim, parked, mover) > TENTH, `last refused ${dx} tiles off, column ${held}: at ${at(sim, mover)}`).toBe(!refused);
      // A refused end writes where the leg ended.
      if (refused) expect([z.sepThruX[mover], z.sepThruY[mover]]).toEqual([fx.from(20.8), fx.from(21.1)]);
    }
  });

  it('a halt to fire: within 5 tiles of the last refusal it is accepted where the hull is', () => {
    // The mover takes its target, and would halt, half a tile on: at x 21.63, 6 tiles from it and 0.87 tile inside
    // the parked hull, which a refused halt clears in its 40 ticks. `dx` is from 21.1.
    for (const [dx, refused] of [[0, true], [4, false], [-4, false], [6, true], [-5, true]] as const) {
      const { sim, tank, gunner, target } = world();
      const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
      const mover = sim.spawn(gunner, 0, fx.from(21.1), fx.from(20.5), EAST);
      sim.spawn(target, 1, fx.from(26.1), fx.from(24.5), WEST);
      const z = inner(sim);
      if (dx !== 0) {
        z.sepThruX[mover] = fx.from(21.1 + dx);
        z.sepThruY[mover] = fx.from(20.5);
      }
      sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
      let passing = 0;
      for (let t = 0; t < 400; t++) {
        sim.tick();
        if (isPassing(passOf(sim, mover))) passing++;
      }
      expect(haltedToFire(sim, mover), `last refused ${dx} tiles off`).toBe(true);
      expect(passing > 0, `last refused ${dx} tiles off`).toBe(refused);
      expect(overlap(sim, parked, mover) > TENTH, `last refused ${dx} tiles off: at ${at(sim, mover)}`).toBe(!refused);
    }
  });

  it('a sweeper whose leg ends inside a hull is at its work: it searches where it stands and goes on', () => {
    const { sim, tank, target } = world();
    sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(sim.addUnitType({ ...FAST, id: 'pt_sweeper' }), 0, fx.from(20.3), fx.from(20.5), EAST);
    // Two enemies far out of sight, each remembered somewhere else: one on the parked hull, one 16 tiles east.
    const near = sim.spawn(target, 1, fx.from(46.5), fx.from(38.5), WEST);
    const far = sim.spawn(target, 1, fx.from(46.5), fx.from(2.5), WEST);
    const z = inner(sim);
    for (const [k, x] of [[near, 20.5], [far, 36.5]] as const) {
      z.lastSeenValid[k] = 1;
      z.lastSeenX[k] = fx.from(x);
      z.lastSeenY[k] = fx.from(20.5);
    }
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: sim.state.posX[mover], y: sim.state.posY[mover], exact: true, sweep: true });
    let clearing = 0;
    for (let t = 0; t < 600; t++) {
      sim.tick();
      if (isClearing(passOf(sim, mover))) clearing++;
    }
    expect(clearing).toBe(0);
    expect([z.lastSeenValid[near], z.lastSeenValid[far]], `mover at ${at(sim, mover)}`).toEqual([0, 0]);
  });
});

describe('a hull may always leave a hull it is already inside (GH-2990)', () => {
  /** A longer, slower hull (2.4 x 1.2 tiles, 2 tiles/s, 45 degrees/s), for a pair of two sizes. */
  const LONG: UnitTypeJson = { ...TANK, id: 'pt_long', mobility: { speed_tiles_s: 2, turn_rate_deg_s: 45, footprint: { half_length_tiles: 1.2, half_width_tiles: 0.6 } } };

  it('two parked hulls overlapping on open ground, one ordered to ground clear of the other: it arrives, and stands clear', () => {
    // The mover beside, across, nose in, tail in and askew, 0.2 to 0.6 tile inside; the goal 4 tiles off in eight
    // directions, which is clear of the parked hull at any facing (centres over 2 tiles apart never touch).
    const places: [string, number, number, number][] = [
      ['beside, 0.2', 0, 0.8, EAST],
      ['beside, 0.6', 0, 0.4, EAST],
      ['across, 0.6', 0, 0.9, ONE / 4],
      ['nose in, 0.6', -1.4, 0, EAST],
      ['tail in, 0.4', 1.6, 0, EAST],
      ['askew, 0.5', -0.9, 0.7, ONE / 8],
    ];
    const off = [4, 2.83, 0, -2.83, -4, -2.83, 0, 2.83];
    for (const [name, dx, dy, f] of places) {
      for (let d = 0; d < 8; d++) {
        const { sim, tank } = world();
        const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
        const mover = sim.spawn(tank, 0, fx.from(20.5 + dx), fx.from(20.5 + dy), f);
        for (let t = 0; t < 40; t++) sim.tick();
        expect(overlap(sim, parked, mover), name).toBeGreaterThan(TENTH);
        const gx = fx.from(20.5 + dx + off[d]);
        const gy = fx.from(20.5 + dy + off[(d + 6) % 8]);
        sim.queueCommand({ kind: 'move', ids: [mover], x: gx, y: gy, exact: true });
        for (let t = 0; t < 400; t++) sim.tick();
        const tag = `${name}, goal ${d * 45} degrees round: at ${at(sim, mover)}`;
        expect([sim.state.posX[mover], sim.state.posY[mover]], tag).toEqual([gx, gy]);
        expect(sim.state.moving[mover], tag).toBe(0);
        expect(overlap(sim, parked, mover), tag).toBeLessThanOrEqual(0);
        expect(passOf(sim, mover), tag).toBe(0);
      }
    }
  });

  it('and to a goal close beside the hull it is inside: it is not held on its spot, it arrives', () => {
    // Two worlds from a random census of 1,500 overlapping parked pairs, as raw Q16.16. In both, a hold that reads
    // the parked hull as "covering the goal" kept the mover on its spot through three orders (GH-2962 alone, at
    // b5547f1bc); with no hold it drives out and arrives. The rule refuses stops and holds nothing.
    const worlds: { name: string; long: boolean; parkedF: number; mx: number; my: number; mf: number; gx: number; gy: number }[] = [
      { name: '0.65 inside, goal 1.7 tiles off', long: false, parkedF: 50454, mx: 1365847, my: 1359705, mf: 17311, gx: 1254355, gy: 1352436 },
      { name: '0.23 inside, goal 2.9 tiles off', long: true, parkedF: 42729, mx: 1406368, my: 1291442, mf: 35774, gx: 1263141, gy: 1415323 },
    ];
    for (const wd of worlds) {
      const sim = new Sim({ seed: 5, width: 48, height: 40, capacity: 8 });
      const tank = sim.addUnitType(TANK);
      const long = sim.addUnitType(LONG);
      const parked = sim.spawn(tank, 0, 1343488, 1343488, wd.parkedF); // at 20.5,20.5
      const mover = sim.spawn(wd.long ? long : tank, 0, wd.mx, wd.my, wd.mf);
      for (let t = 0; t < 40; t++) sim.tick();
      expect(overlap(sim, parked, mover), wd.name).toBeGreaterThan(TENTH);
      expect([sim.state.posX[mover], sim.state.posY[mover]], wd.name).toEqual([wd.mx, wd.my]);
      sim.queueCommand({ kind: 'move', ids: [mover], x: wd.gx, y: wd.gy, exact: true });
      for (let t = 0; t < 400; t++) sim.tick();
      expect([sim.state.posX[mover], sim.state.posY[mover]], `${wd.name}: at ${at(sim, mover)}`).toEqual([wd.gx, wd.gy]);
      expect(sim.state.moving[mover], wd.name).toBe(0);
    }
  });
});

describe('a refused stop is not carried into a one-tile passage (GH-2990)', () => {
  /** A wall to vehicles down x 30 (boulders: open to the eye), with a gate at y 20 and, when `wide`, at y 21 too. */
  function gated(wide: boolean): ReturnType<typeof world> {
    const w = world();
    for (let y = 0; y < 40; y++) if (y !== 20 && !(wide && y === 21)) w.sim.setBoulder(30, y, true);
    return w;
  }
  it('what a one-tile passage is: an open tile walled on both sides, west and east or north and south', () => {
    const sim = new Sim({ seed: 5, width: 48, height: 40, capacity: 16 });
    // A wall down x 30 with a gate at y 20 and a two-tile gate at y 30 and 31, running into both edges of the map.
    for (let y = 1; y < 40; y++) if (y !== 20 && y !== 30 && y !== 31) sim.setBoulder(30, y, true);
    // A wall along y 10 with a gate at x 12, and one tile of wall at x 1: the tile between it and the map's edge.
    for (let x = 8; x < 20; x++) if (x !== 12) sim.setBoulder(x, 10, true);
    sim.setBoulder(1, 25, true);
    sim.setBoulder(46, 26, true);
    sim.setBoulder(5, 1, true);
    sim.setBoulder(6, 38, true);
    const z = inner(sim);
    const vehicle = (x: number, y: number): boolean => z.sepPassage(z.blockedVehicleMask, x, y);
    expect(vehicle(30, 20), 'a gate in a wall running north to south').toBe(true);
    expect(vehicle(12, 10), 'a gate in a wall running west to east').toBe(true);
    expect(vehicle(30, 19), 'wall beside the gate').toBe(false);
    expect(vehicle(30, 15), 'wall with wall on both sides').toBe(false);
    expect(vehicle(11, 10), 'wall beside the other gate').toBe(false);
    expect(vehicle(30, 30), 'half of a gate two tiles wide').toBe(false);
    expect(vehicle(30, 31), 'its other half').toBe(false);
    expect(vehicle(29, 20), 'open ground before the gate').toBe(false);
    expect(vehicle(31, 20), 'open ground beyond it').toBe(false);
    expect(vehicle(12, 9), 'open ground north of the other gate').toBe(false);
    expect(vehicle(20, 10), 'open ground at the end of a wall: wall on one side only').toBe(false);
    expect(vehicle(7, 10), 'open ground at its other end').toBe(false);
    expect(vehicle(29, 15), 'open ground west of a wall').toBe(false);
    expect(vehicle(31, 15), 'open ground east of a wall').toBe(false);
    expect(vehicle(15, 9), 'open ground north of a wall').toBe(false);
    expect(vehicle(15, 11), 'open ground south of a wall').toBe(false);
    expect(vehicle(30, 0), 'the tile between the wall and the north edge').toBe(true);
    expect(vehicle(0, 25), 'between a wall tile and the west edge').toBe(true);
    expect(vehicle(47, 26), 'between a wall tile and the east edge').toBe(true);
    expect(vehicle(5, 0), 'between a wall tile and the north edge').toBe(true);
    expect(vehicle(6, 39), 'between a wall tile and the south edge').toBe(true);
    expect(vehicle(0, 0), 'a corner of an open map').toBe(false);
    expect(vehicle(0, 12), 'an edge tile with open ground beside it').toBe(false);
    // Boulders are a wall to a vehicle only: on the mask a man walks by, nothing here is a passage.
    expect(z.sepPassage(z.blocked, 30, 20), 'the same gate, on foot').toBe(false);
  });

  /** Whether a 2 x 1 hull lying along x at `x` has any of its body over the gate tile (x 30 to 31). */
  const overGate = (x: number): boolean => x + 1.0 > 30.0 && x - 1.0 < 31.0;

  it('a halt to fire wanted inside a hull parked before a gate is kept there: the mover does not drive on to fight from the gate', () => {
    // Found in qasr_liwan_4_clearance: three vehicles made for the clinic's one-tile south gate, the IFV's halt was
    // refused inside the APC, the first clear ground was the gate, and it fought from there for 25 s with the
    // forecourt's people shut in behind it.
    const { sim, tank, gunner, target } = gated(false);
    const parked = sim.spawn(tank, 0, fx.from(28.5), fx.from(20.5), EAST);
    const mover = sim.spawn(gunner, 0, fx.from(27.6), fx.from(20.5), EAST);
    // The gun halts its owner at 6 tiles: from here that is x 28.75, inside the parked hull.
    sim.spawn(target, 1, fx.from(34.4), fx.from(22.5), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    let halted = 0;
    for (let t = 0; t < 400; t++) {
      sim.tick();
      // Not refused for a single tick: the halt is where it was wanted, not a step on.
      expect(isPassing(passOf(sim, mover)), `its halt was refused, tick ${t}`).toBe(false);
      if (!haltedToFire(sim, mover)) continue;
      halted++;
      // Where it wanted to halt, 6 tiles from its target: a passage is looked for as far as a tile beyond the nose.
      expect(xOf(sim, mover), `halted at ${at(sim, mover)}, tick ${t}`).toBeLessThan(28.9);
      expect(overGate(xOf(sim, mover)), `halted over the gate at ${at(sim, mover)}, tick ${t}`).toBe(false);
    }
    expect(halted).toBeGreaterThan(100);
    expect(overlap(sim, parked, mover), 'where it would have halted before the rule').toBeGreaterThan(TENTH);
  });

  it('a mover whose nose is in the gate when it wants to halt, its centre short of it, halts there: it is not driven into the gate', () => {
    // The second way the same mission was lost (seed 20): the APC wanted to halt with its nose in the gate.
    const { sim, tank, gunner, target } = gated(false);
    const parked = sim.spawn(tank, 0, fx.from(28.8), fx.from(20.5), EAST);
    const mover = sim.spawn(gunner, 0, fx.from(28.2), fx.from(20.5), EAST);
    sim.spawn(target, 1, fx.from(35.0), fx.from(22.5), WEST); // 6 tiles off at x 29.34: nose at 30.34, in the gate
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    let halted = 0;
    for (let t = 0; t < 400; t++) {
      sim.tick();
      if (!haltedToFire(sim, mover)) continue;
      halted++;
      expect(xOf(sim, mover), `halted at ${at(sim, mover)}, tick ${t}`).toBeLessThan(30.0);
    }
    expect(halted).toBeGreaterThan(100);
    expect(overlap(sim, parked, mover), 'where it halted before the rule').toBeGreaterThan(TENTH);
  });

  it('a halt refused well short of a gate is accepted when the gate comes within reach: the mover stops before it, still inside', () => {
    const { sim, tank, fast, target } = gated(false);
    // The halt is wanted on tile 27, from where the gate (two tiles on from tile 28) is not yet on the mover's way.
    // The 1.5 tiles a refused halt is given would end with its nose in the gate; the gate comes within reach as
    // the mover crosses onto tile 28, and the halt is taken there.
    const parked = sim.spawn(tank, 0, fx.from(27.5), fx.from(20.5), EAST);
    const mover = sim.spawn(fast, 0, fx.from(26.0), fx.from(20.5), EAST);
    sim.spawn(target, 1, fx.from(33.2), fx.from(22.5), WEST); // 6 tiles off at x 27.54
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    let refused = 0;
    let halted = 0;
    let from = -1;
    for (let t = 0; t < 400; t++) {
      const before = xOf(sim, mover);
      sim.tick();
      if (isPassing(passOf(sim, mover))) {
        if (from < 0) from = before;
        refused++;
      }
      if (!haltedToFire(sim, mover)) continue;
      halted++;
      expect(overGate(xOf(sim, mover)), `halted over the gate at ${at(sim, mover)}, tick ${t}`).toBe(false);
    }
    expect(from, 'where its halt was first refused: on tile 27').toBeGreaterThan(27.5);
    expect(from).toBeLessThan(28.0);
    expect(refused, 'ticks its halt was refused').toBeGreaterThan(1);
    expect(halted).toBeGreaterThan(100);
    // Clear of the parked hull is x 29.5, which is over the gate: it stopped short of that, on the gate's account.
    expect(overlap(sim, parked, mover), `halted at ${at(sim, mover)}`).toBeGreaterThan(TENTH);
  });

  // The sixth sim-guard read: a hull follows its route at once and turns at its turn rate, so one that has just
  // come round onto the gate's row still points well off it, and a look along the facing alone misses the gate.
  const TURNER: UnitTypeJson = { ...GUNNER, id: 'pt_turner', mobility: { speed_tiles_s: 3, turn_rate_deg_s: 60, footprint: FOOTPRINT }, sensors: { optics: 1, sight_tiles: 14, signature: 1 } };
  const SLOW_TURN: UnitTypeJson = { ...TANK, id: 'pt_slow_turn', mobility: { speed_tiles_s: 3, turn_rate_deg_s: 60, footprint: FOOTPRINT } };
  const turns = (t: number): number => Math.round(t * ONE) & 0xffff;
  const inGate = (sim: Sim, id: number): boolean => Math.floor(xOf(sim, id)) === 30 && Math.floor(yOf(sim, id)) === 20;

  for (const c of [
    { how: 'coming down onto the gate from the north, still pointing 80 degrees off its route', parked: [29.4, 19.8, 0.15], mover: [26.0, 12.4, 0.17], prey: [35.3, 21.7], goal: [44.5, 20.5] },
    { how: 'a few degrees off the row, an eighth of a tile short of the gate', parked: [28.65, 20.4, 0.17], mover: [26.5, 18.5, 0.07], prey: [35.8, 20.4], goal: [44.5, 20.5] },
    // The straight line to this goal runs into the wall south of the gate: only the field's way goes through it.
    { how: 'its goal off the row beyond the wall, so the way through the gate is the field\'s alone', parked: [29.4, 19.8, 0.15], mover: [26.0, 12.4, 0.17], prey: [35.3, 21.7], goal: [33.5, 30.5] },
  ]) {
    it(`a gate on the route but not along the facing is seen (${c.how}): the mover does not halt in the gate`, () => {
      const { sim, target } = gated(false);
      const tank = sim.addUnitType(SLOW_TURN);
      const turner = sim.addUnitType(TURNER);
      sim.spawn(tank, 0, fx.from(c.parked[0]), fx.from(c.parked[1]), turns(c.parked[2]));
      const mover = sim.spawn(turner, 0, fx.from(c.mover[0]), fx.from(c.mover[1]), turns(c.mover[2]));
      sim.spawn(target, 1, fx.from(c.prey[0]), fx.from(c.prey[1]), WEST);
      sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(c.goal[0]), y: fx.from(c.goal[1]), exact: true });
      let halted = 0;
      for (let t = 0; t < 500; t++) {
        sim.tick();
        if (!haltedToFire(sim, mover)) continue;
        halted++;
        expect(inGate(sim, mover), `halted in the gate at ${at(sim, mover)}, tick ${t}`).toBe(false);
      }
      expect(halted).toBeGreaterThan(50);
    });
  }

  it('a clearing step does not cut the corner into the gate: a step shorter than the look-ahead is asked of its own tile', () => {
    const { sim } = gated(false);
    const tank = sim.addUnitType(SLOW_TURN);
    sim.spawn(tank, 0, fx.from(29.35), fx.from(20.92), turns(0.65));
    const mover = sim.spawn(tank, 0, fx.from(29.6), fx.from(20.41), turns(0.11));
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(29.25), y: fx.from(20.39), exact: true });
    for (let t = 0; t < 250; t++) sim.tick();
    expect(sim.state.moving[mover]).toBe(0);
    expect(inGate(sim, mover), `at rest at ${at(sim, mover)}`).toBe(false);
  });

  for (const c of [
    { parked: [28.73, 21.51, 0.01], mover: [28.28, 21.11, 0.987], goal: [28.42, 22.19] },
    { parked: [28.82, 21.25, 0.162], mover: [29.6, 21.41, 0.951], goal: [28.46, 21.26] },
  ]) {
    it(`a clearing does not run up into a gate's mouth (leg end ${c.goal[0]},${c.goal[1]}): a step towards a passage is not taken`, () => {
      // From the read's random clearings beside a gate: without the look along each step these two came to rest at
      // 29.98,20.55 and 29.99,20.33, on the gate's row with the nose in the gate.
      const { sim } = gated(false);
      const tank = sim.addUnitType(SLOW_TURN);
      const parked = sim.spawn(tank, 0, fx.from(c.parked[0]), fx.from(c.parked[1]), turns(c.parked[2]));
      const mover = sim.spawn(tank, 0, fx.from(c.mover[0]), fx.from(c.mover[1]), turns(c.mover[2]));
      sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(c.goal[0]), y: fx.from(c.goal[1]), exact: true });
      let cleared = 0;
      for (let t = 0; t < 250; t++) {
        sim.tick();
        if (isClearing(passOf(sim, mover))) cleared++;
      }
      expect(cleared, 'the end of the leg was refused').toBeGreaterThan(0);
      expect(sim.state.moving[mover]).toBe(0);
      const inMouth = xOf(sim, mover) > 29.0 && Math.abs(yOf(sim, mover) - 20.5) < 0.5;
      expect(inMouth, `at rest at ${at(sim, mover)}`).toBe(false);
      expect(overlap(sim, parked, mover), `at rest at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
    });
  }

  it('a hull in a lane one tile wide clears along it: a step from one passage tile to the next is taken', () => {
    const { sim, tank } = world();
    for (let x = 0; x < 48; x++) for (const y of [19, 21]) sim.setBoulder(x, y, true);
    const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(tank, 0, fx.from(20.9), fx.from(20.5), EAST);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(21.3), y: fx.from(20.5), exact: true });
    for (let t = 0; t < 400; t++) sim.tick();
    expect(sim.state.moving[mover]).toBe(0);
    // Clear of the parked hull is x 22.5, a tile on along the lane.
    expect(overlap(sim, parked, mover), `at rest at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
    expect(xOf(sim, mover)).toBeGreaterThan(22.0);
  });

  it('a mover with no field makes straight for its goal, and the gate is looked for along that line', () => {
    // Movement's final leg: with no direction of the field's on its tile a unit steps straight at its goal. The
    // field is taken away before every tick, so the whole approach is that line, through the gate.
    // It starts pointing along the wall, a quarter turn off that line, with its target already in reach: the look
    // is along the line it will move on, not along its facing.
    const { sim, tank, target } = gated(false);
    const turner = sim.addUnitType(TURNER);
    sim.spawn(tank, 0, fx.from(28.5), fx.from(20.5), EAST);
    const mover = sim.spawn(turner, 0, fx.from(28.2), fx.from(20.5), turns(0.75));
    sim.spawn(target, 1, fx.from(33.5), fx.from(22.5), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(32.5), y: fx.from(20.5), exact: true });
    let halted = 0;
    for (let t = 0; t < 400; t++) {
      (inner(sim) as unknown as { fieldRef: Int32Array }).fieldRef[mover] = -1;
      sim.tick();
      expect(isPassing(passOf(sim, mover)), `its halt was refused, tick ${t}`).toBe(false);
      if (!haltedToFire(sim, mover)) continue;
      halted++;
      // It takes a few ticks to pick its target up, at 3 tiles a second: it halts short of the gate all the same.
      expect(xOf(sim, mover), `halted at ${at(sim, mover)}, tick ${t}`).toBeLessThan(30.0);
    }
    expect(halted).toBeGreaterThan(100);
  });

  it('a gate the mover is pointing at but not making for is none of its business: its halt is refused as anywhere', () => {
    // Its way is north, along the wall; it starts facing the gate, a tile and a half off. A look along the facing
    // would take the halt where it stands, inside the parked hull.
    const { sim, target } = gated(false);
    const tank = sim.addUnitType(SLOW_TURN);
    const turner = sim.addUnitType(TURNER);
    sim.spawn(tank, 0, fx.from(28.5), fx.from(19.9), EAST);
    const mover = sim.spawn(turner, 0, fx.from(28.5), fx.from(20.5), EAST);
    sim.spawn(target, 1, fx.from(28.5), fx.from(15.5), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(28.5), y: fx.from(8.5), exact: true });
    let refused = 0;
    for (let t = 0; t < 200; t++) {
      sim.tick();
      if (isPassing(passOf(sim, mover))) refused++;
    }
    expect(refused, 'ticks its halt was refused').toBeGreaterThan(0);
  });

  it('on its goal\'s tile a mover is not leaving it: a gate beyond the goal is not looked for, and its halt is refused as anywhere', () => {
    const { sim, tank, gunner, target } = gated(false);
    sim.spawn(tank, 0, fx.from(28.3), fx.from(20.5), EAST);
    const mover = sim.spawn(gunner, 0, fx.from(29.05), fx.from(20.5), EAST);
    sim.spawn(target, 1, fx.from(34.0), fx.from(22.5), WEST); // in range from the start
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(29.7), y: fx.from(20.5), exact: true });
    let refused = 0;
    for (let t = 0; t < 200; t++) {
      sim.tick();
      if (isPassing(passOf(sim, mover))) refused++;
      expect(xOf(sim, mover), `at ${at(sim, mover)}, tick ${t}`).toBeLessThan(30.0);
    }
    expect(refused, 'ticks its halt was refused').toBeGreaterThan(0);
  });

  it('a gate in a wall running west to east is seen down the way as one in a wall running north to south is', () => {
    const { sim, tank, gunner, target } = world();
    for (let x = 0; x < 48; x++) if (x !== 20) sim.setBoulder(x, 30, true);
    const south = turns(0.25);
    const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(28.5), south);
    const mover = sim.spawn(gunner, 0, fx.from(20.5), fx.from(27.6), south);
    sim.spawn(target, 1, fx.from(22.5), fx.from(34.4), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(20.5), y: fx.from(38.5), exact: true });
    let halted = 0;
    for (let t = 0; t < 400; t++) {
      sim.tick();
      expect(isPassing(passOf(sim, mover)), `its halt was refused, tick ${t}`).toBe(false);
      if (!haltedToFire(sim, mover)) continue;
      halted++;
      expect(yOf(sim, mover), `halted at ${at(sim, mover)}, tick ${t}`).toBeLessThan(28.9);
    }
    expect(halted).toBeGreaterThan(100);
    expect(overlap(sim, parked, mover), 'where it would have halted before the rule').toBeGreaterThan(TENTH);
  });

  it('a gate two tiles wide is no passage: the halt is refused as anywhere, and the mover halts clear', () => {
    const { sim, tank, gunner, target } = gated(true);
    // It would halt at x 29.69, 0.81 tile inside the parked hull: clear is 0.7 tile on, inside a refused halt's 40 ticks.
    const parked = sim.spawn(tank, 0, fx.from(28.5), fx.from(20.5), EAST);
    const mover = sim.spawn(gunner, 0, fx.from(29.2), fx.from(20.5), EAST);
    sim.spawn(target, 1, fx.from(35.35), fx.from(22.5), WEST);
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    let first = -1;
    for (let t = 0; t < 400 && first < 0; t++) {
      sim.tick();
      if (haltedToFire(sim, mover)) first = t;
    }
    expect(first).toBeGreaterThan(0);
    expect(overlap(sim, parked, mover), `halted at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
  });

  it('a mover whose centre is in the gate, inside a hull parked there, goes on through: the way out of a passage is on', () => {
    const { sim, tank, fast, target } = gated(false);
    // The parked hull's centre is just short of the gate, so clear of it is 1.4 tiles on from the halt: inside the
    // 1.5 a refused halt is given. The mover ends with its centre through the gate.
    const parked = sim.spawn(tank, 0, fx.from(29.9), fx.from(20.5), EAST);
    const mover = sim.spawn(fast, 0, fx.from(29.8), fx.from(20.5), EAST);
    sim.spawn(target, 1, fx.from(36.0), fx.from(22.5), WEST); // 6 tiles off at x 30.34: its centre is in the gate
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    let first = -1;
    for (let t = 0; t < 400 && first < 0; t++) {
      sim.tick();
      if (haltedToFire(sim, mover)) first = t;
    }
    expect(first).toBeGreaterThan(0);
    expect(overlap(sim, parked, mover), `halted at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
    expect(xOf(sim, mover), `halted at ${at(sim, mover)}`).toBeGreaterThan(31.0);
  });

  it('a leg that ends inside a hull parked before a gate does not clear into the gate: it slides out to one side', () => {
    const { sim, tank } = gated(false);
    const parked = sim.spawn(tank, 0, fx.from(28.5), fx.from(20.5), EAST);
    const mover = sim.spawn(tank, 0, fx.from(27.6), fx.from(20.5), EAST);
    sim.queueCommand({ kind: 'move', ids: [mover], x: fx.from(27.9), y: fx.from(20.5), exact: true });
    let cleared = 0;
    for (let t = 0; t < 400; t++) {
      sim.tick();
      if (isClearing(passOf(sim, mover))) cleared++;
    }
    expect(cleared, 'the end of the leg was refused').toBeGreaterThan(0);
    expect(sim.state.moving[mover]).toBe(0);
    const gate = Math.hypot(xOf(sim, mover) - 30.5, yOf(sim, mover) - 20.5);
    // Before: at rest at 30.45,20.50, in the gate. Now beside its mouth, its centre over a tile from the gate's.
    expect(gate, `at rest at ${at(sim, mover)}`).toBeGreaterThan(1.0);
    expect(overlap(sim, parked, mover), `at rest at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
  });
});
