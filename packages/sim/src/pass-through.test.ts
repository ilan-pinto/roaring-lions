// The pass-through rule (GH-2990): a vehicle whose body is inside a standing hull may not begin a stop of the
// sim's own making (the end of a leg, a halt to fire) until it is clear. A stop is refused, never revoked.
//
// Fixtures are literals. A hull is 2 x 1 tiles (half length 1.0, half width 0.5), so its body is a segment one tile
// long with a half-tile radius. "Overlap" is `capsuleOverlap` at the drawn facing, raw Q16.16; 6554 raw is 0.1 tile,
// the depth under which two bodies are not "inside" each other.
import { describe, expect, it } from 'vitest';
import { fx, ONE, type Fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';
import { capsuleOverlap, hullCapsule } from './separation';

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
  attackMove: Uint8Array;
  engaging: Uint8Array;
  isEffectivelyMoving(i: number): boolean;
}
const inner = (sim: Sim): Inner => sim as unknown as Inner;
/** Under an attack-move and holding a target. */
const holdsTarget = (sim: Sim, id: number): boolean => sim.state.moving[id] === 1 && inner(sim).attackMove[id] === 1 && inner(sim).engaging[id] === 1;
/** Halted to fire: holding a target and counted as standing still (the stationary stance). */
const haltedToFire = (sim: Sim, id: number): boolean => holdsTarget(sim, id) && !inner(sim).isEffectivelyMoving(id);

function world(): { sim: Sim; tank: number; gunner: number; target: number } {
  const sim = new Sim({ seed: 5, width: 48, height: 40, capacity: 16 });
  return { sim, tank: sim.addUnitType(TANK), gunner: sim.addUnitType(GUNNER), target: sim.addUnitType(TARGET) };
}

describe('a halt to fire is refused inside a standing hull (GH-2990, site B)', () => {
  it('an attack-mover that meets its target while inside a parked hull drives clear, then halts', () => {
    const { sim, tank, gunner, target } = world();
    // A parked hull, and the attack-mover one tile behind its centre on the same line: bodies half a tile deep in
    // each other (segments 20.0..21.0 and 19.0..20.0 touch end to end; radius 0.5 each; overlap 1.0 tile).
    const parked = sim.spawn(tank, 0, fx.from(20.5), fx.from(20.5), EAST);
    const mover = sim.spawn(gunner, 0, fx.from(19.5), fx.from(20.5), EAST);
    sim.spawn(target, 1, fx.from(24.5), fx.from(24.5), WEST);
    expect(overlap(sim, parked, mover)).toBeGreaterThan(TENTH);
    sim.queueCommand({ kind: 'attackMove', ids: [mover], x: fx.from(44.5), y: fx.from(20.5), exact: true });
    const x0 = sim.state.posX[parked];
    const y0 = sim.state.posY[parked];
    let haltedInside = 0;
    for (let t = 0; t < 400; t++) {
      sim.tick();
      if (haltedToFire(sim, mover) && overlap(sim, parked, mover) > TENTH) haltedInside++;
    }
    // The parked hull never moves; the mover ends halted on its target, clear of it, and not far along.
    expect([sim.state.posX[parked], sim.state.posY[parked]]).toEqual([x0, y0]);
    expect(haltedToFire(sim, mover), `mover at ${at(sim, mover)}`).toBe(true);
    expect(overlap(sim, parked, mover), `mover at ${at(sim, mover)}`).toBeLessThanOrEqual(TENTH);
    expect(haltedInside, 'ticks halted to fire inside the parked hull').toBe(0);
    expect(xOf(sim, mover)).toBeLessThan(19.5 + 4);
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
