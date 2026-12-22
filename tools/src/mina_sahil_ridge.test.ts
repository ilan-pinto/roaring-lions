// GH-3021: Mina Sahil I's kurkar ridge (docs/superpowers/specs/2026-12-17-flat-map-relief-design.md section 5.1), pinned as what it is:
// a change to what units can SEE and to nothing else.
//
//   1. What did not change. The blocked masks, the vehicle mask and the cover grid of the shipped map equal those of the same map with its
//      `elevation` key removed, both built through the real `parseMap` and `applyTerrain`. Every route a mission walks (the two wave lines,
//      the staging to the line and to both rallies, on foot and on wheels) is the same tile for tile, read off the real `FlowField` with the
//      mission's structures stamped, against the same world with its elevation zeroed.
//   2. What changed, and that it decides something. The line ATGM (31.5, 18.5) sees a column from 4 tiles out instead of 9; the staging
//      Lavi (41.5, 22.5) and the (38, 20) post lose their line to it and to the line's militia post; the crest (35.5, 22.5) still sees it.
//      A post on the crest sees MORE ground than on the flat (189 to 190), the line ATGM and the staging post see less (310 to 253 at the
//      ATGM's own sight 10; 346 to 295 at 12), and the hold posts of both quarters read the same, bar the one at (37, 33) that loses 1 of 166.
//
// Every claim is a pair: the ridge world and the same world with its elevation zeroed, read by the same function, so a check that cannot
// tell the two reads the same number on both and goes red on the first assertion that says they differ. The literals are measured here
// (22 Dec 2026) through the real Sim, none is read back from the data under test.
import { describe, expect, it } from 'vitest';
import { applyTerrain, parseMap, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { fx } from '../../packages/sim/src/fixed';
import { DIR_DX, DIR_DY, DIR_NONE, FlowField } from '../../packages/sim/src/flowfield';
import { Sim, type UnitTypeJson } from '../../packages/sim/src/sim';
import { missionStage } from './mission-harness';

const M1 = 'mina_sahil_1_buildup';
type Pt = readonly [number, number];

const shipped = maps.mina_sahil as unknown as MapJson & { elevation?: string[] };

/** The shipped map, built bare through the real terrain path; `flat` drops the `elevation` key and nothing else. */
function bare(flat: boolean): Sim {
  const json = { ...shipped } as MapJson & { elevation?: string[] };
  if (flat) delete json.elevation;
  const map = parseMap(json);
  const sim = new Sim({ seed: 1, width: map.width, height: map.height, capacity: 8 });
  applyTerrain(map, sim);
  return sim;
}
/** The mission's own world (terrain and structures, no units yet) with 1,500 places; `flat` zeroes the elevation of the SAME world. */
function stage(flat: boolean): Sim {
  const sim = missionStage(M1, 424242, 1500).sim;
  if (flat) sim.elevation.fill(0);
  return sim;
}

const OBSERVER = (sight: number): UnitTypeJson => ({
  id: `observer_${sight}`,
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: sight, signature: 0.6 },
});
/** Range plus the real line of sight, with no accumulated contact (the `sees()` pattern of tel_marum_doctrine.test.ts). */
function sees(sim: Sim, a: Pt, b: Pt, sight = 48): boolean {
  const t = sim.addUnitType(OBSERVER(sight));
  const watcher = sim.spawn(t, 0, fx.from(a[0]), fx.from(a[1]));
  const target = sim.spawn(t, 1, fx.from(b[0]), fx.from(b[1]));
  return sim.debugDetection(watcher, target)?.visible ?? false;
}
/** Open ground a post at `p` sees: tiles inside `sight` whose centre it detects. */
function viewshed(flat: boolean, p: Pt, sight: number): number {
  const sim = stage(flat);
  const t = sim.addUnitType(OBSERVER(sight));
  const watcher = sim.spawn(t, 0, fx.from(p[0]), fx.from(p[1]));
  let n = 0;
  for (let y = 0; y < 48; y++)
    for (let x = 0; x < 48; x++) {
      if (Math.hypot(x + 0.5 - p[0], y + 0.5 - p[1]) > sight) continue;
      const target = sim.spawn(t, 1, fx.from(x + 0.5), fx.from(y + 0.5));
      if (sim.debugDetection(watcher, target)?.visible) n++;
    }
  return n;
}
/** The easternmost x on y = 22.5, walking west from the staging edge, where a watcher at `at` first sees a body. */
function firstSightX(flat: boolean, at: Pt, sight: number): number {
  const sim = stage(flat);
  for (let x = 44.5; x >= 32.5; x -= 1) if (sees(sim, at, [x, 22.5], sight)) return x;
  return -1;
}

/** The tiles a walker on `sim` visits from `from` to `to`, off the real FlowField (the mission-harness stage, not a copy). */
function route(sim: Sim, from: Pt, to: Pt, wheeled: boolean): string {
  const field = new FlowField(48, 48);
  field.compute(wheeled ? sim.blockedVehicle : sim.blocked, sim.elevation, Math.floor(to[0]), Math.floor(to[1]));
  let x = Math.floor(from[0]);
  let y = Math.floor(from[1]);
  const out = [`${x},${y}`];
  while (!(x === Math.floor(to[0]) && y === Math.floor(to[1]))) {
    const d = field.dirs[y * 48 + x];
    if (d === undefined || d === DIR_NONE || out.length > 400) return `no route after ${out.join(' ')}`;
    x += DIR_DX[d] ?? 0;
    y += DIR_DY[d] ?? 0;
    out.push(`${x},${y}`);
  }
  return out.join(' ');
}

const ATGM: Pt = [31.5, 18.5];
const LINE_POST: Pt = [30.5, 21.5];
const STAGING_LAVI: Pt = [41.5, 22.5];

describe('the ridge changes no tile of the ground', () => {
  const ridge = bare(false);
  const flat = bare(true);

  it('the shipped map carries the ridge, and the control has none', () => {
    expect(ridge.elevation.some((v) => v !== 0)).toBe(true);
    expect(flat.elevation.every((v) => v === 0)).toBe(true);
  });
  it('the blocked mask, the vehicle mask and the cover grid are the same, tile for tile', () => {
    expect(Array.from(ridge.blocked)).toEqual(Array.from(flat.blocked));
    expect(Array.from(ridge.blockedVehicle)).toEqual(Array.from(flat.blockedVehicle));
    expect(Array.from(ridge.cover)).toEqual(Array.from(flat.cover));
  });
  it('control: one `#` drawn into the rows moves the blocked mask, and this comparison sees it', () => {
    const json = { ...shipped, rows: shipped.rows.map((r, y) => (y === 22 ? r.slice(0, 35) + '#' + r.slice(36) : r)) } as MapJson;
    const map = parseMap(json);
    const walled = new Sim({ seed: 1, width: 48, height: 48, capacity: 8 });
    applyTerrain(map, walled);
    expect(Array.from(walled.blocked)).not.toEqual(Array.from(flat.blocked));
  });
  it('the ridge is 38 tiles: level 2 on x = 35 from y 16 to 27, a 1-level skirt either side, a one-tile spur at each end (y 15 and 28), nothing else', () => {
    const at = (x: number, y: number) => ridge.elevation[y * 48 + x];
    let raised = 0;
    for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) if (at(x, y) !== 0) raised++;
    expect(raised).toBe(38);
    for (let y = 16; y <= 27; y++) expect([at(34, y), at(35, y), at(36, y)], `y ${y}`).toEqual([1, 2, 1]);
    for (const y of [15, 28]) expect([at(34, y), at(35, y), at(36, y)], `y ${y}`).toEqual([0, 1, 0]);
    expect(Math.max(...ridge.elevation)).toBe(2);
  });
});

describe('the ridge changes no route', () => {
  const ridge = stage(false);
  const flat = stage(true);
  // The mission's markers: the two wave lines, and the staging start to both rallies and to the firing line's front.
  const PAIRS: readonly (readonly [string, Pt, Pt])[] = [
    ['staging to the line front', [44.5, 22.5], [32.5, 22.5]],
    ['west_n to east_rally (the 120 s and 300 s waves)', [20.5, 0.5], [34.5, 8.5]],
    ['city_sw to south_rally (the 210 s wave)', [10.5, 38.5], [40.5, 34.5]],
    ['staging to east_rally', [44.5, 22.5], [34.5, 8.5]],
    ['staging to south_rally', [44.5, 22.5], [40.5, 34.5]],
  ];
  for (const [what, from, to] of PAIRS)
    for (const wheeled of [false, true])
      it(`${what}, ${wheeled ? 'wheels' : 'foot'}: the same tiles`, () => {
        const a = route(ridge, from, to, wheeled);
        expect(a.startsWith('no route'), a).toBe(false);
        expect(a).toBe(route(flat, from, to, wheeled));
      });
  it('control: a wall on the staging route changes it, and this comparison sees it', () => {
    const walled = stage(true);
    const before = route(walled, [44.5, 22.5], [32.5, 22.5], false);
    walled.blocked[22 * 48 + 38] = 1;
    expect(route(walled, [44.5, 22.5], [32.5, 22.5], false)).not.toBe(before);
  });
});

describe('the ridge decides what the line can see', () => {
  const ridge = stage(false);
  const flat = stage(true);

  it('the staging Lavi sees the line ATGM on the flat and does not behind the ridge', () => {
    expect(sees(flat, STAGING_LAVI, ATGM)).toBe(true);
    expect(sees(ridge, STAGING_LAVI, ATGM)).toBe(false);
  });
  it('so do the (38, 20) post to the ATGM and to the line militia post', () => {
    expect(sees(flat, [38, 20], ATGM)).toBe(true);
    expect(sees(ridge, [38, 20], ATGM)).toBe(false);
    expect(sees(flat, [38, 20], LINE_POST)).toBe(true);
    expect(sees(ridge, [38, 20], LINE_POST)).toBe(false);
  });
  it('the crest still sees the ATGM: watching the line and assembling for it are two places', () => {
    expect(sees(flat, [35.5, 22.5], ATGM)).toBe(true);
    expect(sees(ridge, [35.5, 22.5], ATGM)).toBe(true);
  });
  it('the line ATGM first sees a column on y 22.5 from 9 tiles out on the flat, and from 4 once it crests the ridge', () => {
    expect(firstSightX(true, ATGM, 10)).toBe(40.5);
    expect(firstSightX(false, ATGM, 10)).toBe(35.5);
  });
  it('the line ATGM and the staging post see less ground, the crest more', () => {
    expect([viewshed(true, ATGM, 10), viewshed(false, ATGM, 10)]).toEqual([310, 253]);
    expect([viewshed(true, STAGING_LAVI, 12), viewshed(false, STAGING_LAVI, 12)]).toEqual([346, 295]);
    expect([viewshed(true, [35.5, 22.5], 8), viewshed(false, [35.5, 22.5], 8)]).toEqual([189, 190]);
  });
  it('the hold posts of both quarters see what they did, bar the southern one at (37, 33), which loses 1 of 166', () => {
    const POSTS: readonly (readonly [Pt, number])[] = [
      [[36, 8], 121], [[38, 9], 110], [[42, 9], 87], [[40, 34], 81], [[44, 35], 102],
    ];
    for (const [p, n] of POSTS) expect([viewshed(true, p, 8), viewshed(false, p, 8)], JSON.stringify(p)).toEqual([n, n]);
    expect([viewshed(true, [37, 33], 8), viewshed(false, [37, 33], 8)]).toEqual([166, 165]);
  });
});
