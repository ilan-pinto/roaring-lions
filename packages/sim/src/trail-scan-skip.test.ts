// GH-2451: the tunnel scans' two exact skips. `trailStrengthFor` returns 0 at once while no trail tile is lit (the lit count, kept
// where stampTrail lights a tile and the decay darkens one, recounted by a restore), and both it and `markerSeeingRoute` skip a
// unit whose square window misses the route's tile box. Both live off the instance (`TRAIL_SCAN`), read here through
// `debugTrailScan`. Every expectation is a literal or a recount of the grid itself; the window-edge cases stand an observer
// exactly `reach` tiles off each side of the box, where the window touches one row or column of it, and one tile further out,
// where it touches none.
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import { encodeSim, restoreSim } from './snapshot';
import { Sim, type UnitTypeJson } from './sim';
import { TRAIL_MAX } from './tunnels';

const DIGGER: UnitTypeJson = {
  id: 'ts_digger',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1.0, sight_tiles: 8, signature: 0.6 },
  abilities: ['dig_tunnel'],
  weapons: [],
};
/** Sight 8 tiles, so the square scan window reaches 8 tiles each way. */
const WATCHER: UnitTypeJson = {
  id: 'ts_watcher',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1.0, sight_tiles: 8, signature: 0.6 },
  weapons: [],
};
const MARKER: UnitTypeJson = { ...WATCHER, id: 'ts_marker', abilities: ['mark_tunnel'] };

interface Insides {
  trail: Uint8Array;
  tnTiles: Set<number>[];
  trailStrengthFor(side: number, r: number): number;
  markerSeeingRoute(side: number, r: number): number;
}
/** The tick (`tickCount` after it) on which the dug route's last spoil weathers away: read off a run, then pinned. */
const TICK_EMPTY = 1137;
const ins = (sim: Sim): Insides => sim as unknown as Insides;
const litOf = (sim: Sim): number => sim.debugTrailScan(0).lit;
const lit = (sim: Sim): number => ins(sim).trail.reduce((n, v) => n + (v !== 0 ? 1 : 0), 0);

// ---- the count ------------------------------------------------------------------------------
/** A 16x16 world, the route (2,2) to (8,2) (7 tiles, length 6), and its digger at the mouth, side 1. */
function dug(): { sim: Sim; idx: number } {
  const sim = new Sim({ seed: 7, width: 16, height: 16, capacity: 8 });
  const idx = sim.addTunnel({ id: 'ts_a', points: [[2, 2], [8, 2]], dig_tiles_per_s: 1 });
  const digger = sim.addUnitType(DIGGER);
  sim.assignDigger(idx, sim.spawn(digger, 1, fx.from(2.5), fx.from(2.5)));
  return { sim, idx };
}

describe('the lit count follows the lit trail tiles (GH-2451)', () => {
  it('a fresh world has none lit; each stamp that lights a dark tile raises it, to the route\'s 7 tiles', () => {
    const { sim } = dug();
    expect(litOf(sim)).toBe(0);
    const seen: number[] = [];
    for (let t = 0; t < 160; t++) {
      sim.tick();
      expect(litOf(sim), `tick ${sim.tickCount}`).toBe(lit(sim));
      if (seen[seen.length - 1] !== litOf(sim)) seen.push(litOf(sim));
    }
    // the mouth on the first tick, then one tile a second as the head crawls 1 tile/s: never a jump, never a fall
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(litOf(sim)).toBe(7);
  });

  it('a re-stamp of a lit tile does not count it twice', () => {
    const { sim } = dug();
    for (let t = 0; t < 40; t++) sim.tick(); // the head well into tile 3: tiles 2 and 3 are re-stamped every tick it stays
    expect([litOf(sim), lit(sim)]).toEqual([3, 3]);
  });

  it('the decay that empties the last tile drops it to zero, and not a pass before', () => {
    const { sim } = dug();
    for (let t = 0; t < 160; t++) sim.tick();
    expect(litOf(sim)).toBe(7);
    let before = -1;
    for (let t = 0; t < 1200 && litOf(sim) > 0; t++) {
      before = litOf(sim);
      sim.tick();
      expect(litOf(sim), `tick ${sim.tickCount}`).toBe(lit(sim));
    }
    expect(litOf(sim)).toBe(0);
    expect(ins(sim).trail.every((v) => v === 0)).toBe(true);
    // the head's last two tiles, last stamped together as the dig ends, empty together TRAIL_MAX (255) decay passes of
    // TRAIL_DECAY_EVERY (4) ticks later: the count goes 2 -> 0 in that one pass
    expect(sim.tickCount).toBe(TICK_EMPTY);
    expect(before).toBe(2);
  });

  it('a snapshot restore recounts it from the restored grid (it is kept off the instance, never encoded)', () => {
    const { sim } = dug();
    for (let t = 0; t < 70; t++) sim.tick();
    expect(litOf(sim)).toBe(4); // 3.5 s at 1 tile/s: tiles 2 to 5
    const bytes = encodeSim(sim);
    const fresh = new Sim({ seed: 7, width: 16, height: 16, capacity: 8 });
    fresh.addTunnel({ id: 'ts_a', points: [[2, 2], [8, 2]], dig_tiles_per_s: 1 });
    fresh.addUnitType(DIGGER);
    expect(litOf(fresh)).toBe(0);
    restoreSim(fresh, bytes);
    expect([litOf(fresh), lit(fresh)]).toEqual([4, 4]);
    // and the two go on as one: same count and same hash a hundred ticks on
    for (let t = 0; t < 100; t++) {
      sim.tick();
      fresh.tick();
    }
    expect(litOf(fresh)).toBe(litOf(sim));
    expect(fresh.hash()).toBe(sim.hash());
  });

  it('recountTrail puts a stale count right (the fixture contract for a direct write)', () => {
    const { sim } = dug();
    ins(sim).trail[5 * 16 + 5] = TRAIL_MAX;
    ins(sim).trail[6 * 16 + 5] = TRAIL_MAX;
    expect(litOf(sim)).toBe(0); // a direct write is invisible to the count
    sim.recountTrail();
    expect(litOf(sim)).toBe(2);
  });
});

// ---- the box and the window edge -----------------------------------------------------------
/** A 32x32 world, the L-shaped route (9,10) to (16,10) to (16,13): box x 9..16, y 10..13, all four extents different. Spoil
 *  on every route tile. One unit of `type` at tile (x, y), side 0. */
function edge(type: UnitTypeJson, x: number, y: number): { sim: Sim; idx: number } {
  const sim = new Sim({ seed: 9, width: 32, height: 32, capacity: 8 });
  const idx = sim.addTunnel({ id: 'ts_b', points: [[9, 10], [16, 10], [16, 13]], dig_tiles_per_s: 1 });
  for (let tx = 9; tx <= 16; tx++) ins(sim).trail[10 * 32 + tx] = TRAIL_MAX;
  for (let ty = 11; ty <= 13; ty++) ins(sim).trail[ty * 32 + 16] = TRAIL_MAX;
  sim.recountTrail();
  sim.spawn(sim.addUnitType(type), 0, fx.from(x + 0.5), fx.from(y + 0.5));
  return { sim, idx };
}
/** [x, y, touches]: 8 tiles off each side of the box (its window's far ring touches the box), and 9 off (it does not). Each
 *  stands in line with a route tile on that extreme row or column, so a mark_tunnel carrier (sight 8, round) reaches it too. */
const EDGES: readonly (readonly [number, number, boolean])[] = [
  [13, 2, true],
  [13, 1, false],
  [16, 21, true],
  [16, 22, false],
  [1, 10, true],
  [0, 10, false],
  [24, 12, true],
  [25, 12, false],
];

describe('the route box skip is exact at the window edge (GH-2451)', () => {
  it('the box is the route\'s tiles, and the lit count its eleven tiles', () => {
    const { sim, idx } = edge(WATCHER, 31, 31);
    expect(sim.debugTrailScan(idx)).toEqual({ lit: 11, box: [9, 10, 16, 13] });
    expect(ins(sim).tnTiles[idx].size).toBe(11);
    expect(EDGES).toHaveLength(8);
  });

  it('a second route gets its own box, and the first keeps its own', () => {
    const sim = new Sim({ seed: 9, width: 32, height: 32, capacity: 8 });
    sim.addTunnel({ id: 'ts_b', points: [[9, 10], [16, 10], [16, 13]], dig_tiles_per_s: 1 });
    sim.addTunnel({ id: 'ts_c', points: [[3, 20], [3, 26], [7, 26]], dig_tiles_per_s: 1 });
    expect([sim.debugTrailScan(0).box, sim.debugTrailScan(1).box]).toEqual([
      [9, 10, 16, 13],
      [3, 20, 7, 26],
    ]);
  });

  it('a route with no tile on the map gets an empty box', () => {
    const sim = new Sim({ seed: 9, width: 8, height: 8, capacity: 4 });
    const idx = sim.addTunnel({ id: 'ts_off', points: [[20, 20], [24, 20]], dig_tiles_per_s: 1 });
    expect(sim.debugTrailScan(idx).box).toEqual([8, 8, -1, -1]);
  });

  for (const [x, y, touches] of EDGES) {
    it(`trail: an observer at (${x}, ${y}) ${touches ? 'sees the edge tile' : 'sees nothing'}`, () => {
      // mutation: any side of the box test moved in by one (`<=` for `<`): the touching observer is skipped and reads 0
      const { sim, idx } = edge(WATCHER, x, y);
      const s = ins(sim).trailStrengthFor(0, idx);
      if (touches) expect(s).toBeGreaterThan(0);
      else expect(s).toBe(0);
    });
    it(`marker: a mark_tunnel carrier at (${x}, ${y}) ${touches ? 'sees the route' : 'does not'}`, () => {
      const { sim, idx } = edge(MARKER, x, y);
      expect(ins(sim).markerSeeingRoute(0, idx)).toBe(touches ? 0 : -1);
    });
  }

  it('one lit tile is enough for the scan to run (the early exit is `lit === 0`, nothing looser); none reads 0', () => {
    // mutation: the early exit made `lit <= 1`: the single tile below goes unseen and reads 0
    const { sim, idx } = edge(WATCHER, 13, 13);
    ins(sim).trail.fill(0);
    ins(sim).trail[10 * 32 + 13] = TRAIL_MAX;
    sim.recountTrail();
    expect(sim.debugTrailScan(idx).lit).toBe(1);
    expect(ins(sim).trailStrengthFor(0, idx)).toBeGreaterThan(0);
    ins(sim).trail.fill(0);
    sim.recountTrail();
    expect(ins(sim).trailStrengthFor(0, idx)).toBe(0);
  });
});
