/**
 * GH-1197 P4, GH-1947: hole growth and the cap; the SHAPE of each opening (pitted, ragged, coursed, cut, bay), its cracks, rebar,
 * spall and soot, all through the TypeScript mirror (`holeAt`, `building-holes-shapes.ts` on numbers). Oracles are the design's
 * literals (section 3a, explosion-physics 7.6) or the geometry restated by hand, never the code under test.
 */
import { describe, expect, it } from 'vitest';
import { NUMBER_INT_OPS, NUMBER_OPS } from '../fog-ops';
import {
  HOLE_BRICK_STEP_TILES,
  HOLE_CAP,
  HOLE_COURSE_TILES,
  HOLE_EDGE_OCTAVES,
  HOLE_LIP_TILES,
  HOLE_PITS_MAX,
  HOLE_SHAPE_ID,
  addHole,
  type Hole,
  type HoleHit,
  type HoleShape,
  type HoleSpec,
} from './building-holes';
import { holeAt, holeNoiseOps, holePitCount, holeReach } from './building-holes-shapes';

const spec = (shape: HoleShape, hw: number, hh: number, extra: Partial<HoleSpec> = {}): HoleSpec => ({
  shape, hw, hh, spall: 0, soot: 0.5, crackCount: 0, crackReach: 0, rebar: false, ...extra,
});
const RAGGED = spec('ragged', 0.3, 0.3);
const wall = (x: number, y: number, s: HoleSpec = RAGGED, seed = 7): HoleHit => ({ c: [x, y, 0], axis: [0, 0, 1], seed, spec: s });
/** A hole at the origin on a wall facing +z: the basis is t = +x, b = +y, so the plane is (x, y) = (world x, world y). */
const holeOf = (s: HoleSpec, seed = 11): Hole => addHole([], wall(0, 0, s, seed))[0];
const at = (h: Hole, x: number, y: number) => holeAt(h, [x, y, 0]);

describe('growth and the cap (design 3a: six holes, 25% growth within 1.2 extents, capped at 1.6x)', () => {
  it('a hit within 1.2 extents of a hole grows it by 25% instead of taking a slot', () => {
    let holes: Hole[] = addHole([], wall(0, 1));
    holes = addHole(holes, wall(0.35, 1)); // 0.35 < 1.2 x 0.3 = 0.36
    expect(holes).toHaveLength(1);
    expect(holes[0].hw).toBeCloseTo(0.375, 12);
  });
  it('a hit just past 1.2 extents opens a second hole', () => {
    let holes: Hole[] = addHole([], wall(0, 1));
    holes = addHole(holes, wall(0.37, 1));
    expect(holes).toHaveLength(2);
  });
  it('growth stops at 1.6x the class half-width: 0.48 for a 0.30 hole', () => {
    let holes: Hole[] = addHole([], wall(0, 1));
    for (let i = 0; i < 10; i++) holes = addHole(holes, wall(0, 1));
    expect(holes).toHaveLength(1);
    expect(holes[0].hw).toBeCloseTo(0.48, 12);
  });
  it('growth scales BOTH half-extents, the spall and the soot by one factor; the tank breach stays 0.13 : 0.21', () => {
    const tank = spec('coursed', 0.13, 0.21, { soot: 0.62, spall: 0.2 });
    let holes: Hole[] = addHole([], wall(0, 1, tank));
    holes = addHole(holes, wall(0, 1, tank));
    const h = holes[0];
    expect(h.hw).toBeCloseTo(0.13 * 1.25, 12);
    expect(h.hh).toBeCloseTo(0.21 * 1.25, 12);
    expect(h.soot).toBeCloseTo(0.62 * 1.25, 12);
    expect(h.spall).toBeCloseTo(0.2 * 1.25, 12);
    for (let i = 0; i < 12; i++) holes = addHole(holes, wall(0, 1, tank));
    expect(holes[0].hw).toBeCloseTo(0.13 * 1.6, 12);
    expect(holes[0].hh).toBeCloseTo(0.21 * 1.6, 12);
    expect(holes[0].classHw).toBe(0.13);
  });
  it('growth is measured on the larger half-extent: a 0.13 x 0.21 hole takes a hit 0.25 up as the same hole', () => {
    const tank = spec('coursed', 0.13, 0.21);
    const holes = addHole(addHole([], wall(0, 1, tank)), wall(0, 1.25, tank)); // 0.25 < 1.2 x 0.21 = 0.252
    expect(holes).toHaveLength(1);
  });
  it('six holes at most: a seventh distinct hit grows the nearest', () => {
    let holes: Hole[] = [];
    for (let i = 0; i < 6; i++) holes = addHole(holes, wall(i * 2, 1));
    expect(holes).toHaveLength(HOLE_CAP);
    expect(HOLE_CAP).toBe(6);
    holes = addHole(holes, wall(10.9, 1));
    expect(holes).toHaveLength(6);
    expect(holes[5].hw).toBeCloseTo(0.375, 12);
    expect(holes.slice(0, 5).every((h) => h.hw === 0.3)).toBe(true);
  });
  it('is pure: the list it was handed is untouched', () => {
    const one = addHole([], wall(0, 1));
    const before = JSON.stringify(one);
    addHole(one, wall(0, 1));
    expect(JSON.stringify(one)).toBe(before);
  });
  it('a hole carries its class shape id and its crack and rebar fields as the row gave them', () => {
    const h = addHole([], wall(0, 1, spec('coursed', 0.13, 0.21, { crackCount: 6, crackReach: 1.5, rebar: true })))[0];
    expect(h.shape).toBe(HOLE_SHAPE_ID.coursed);
    expect(h.shape).toBe(2);
    expect([h.crackCount, h.crackReach, h.rebar]).toEqual([6, 1.5, 1]);
    expect(Object.values(HOLE_SHAPE_ID).sort()).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('the noise (broken masonry, periodic, seeded)', () => {
  const noise = (theta: number, seed: number, salt = 0): number => holeNoiseOps(NUMBER_OPS, NUMBER_INT_OPS, theta, seed, salt);
  it('wraps exactly at 2 pi (no seam), and is the same for the same seed', () => {
    for (const seed of [0, 3, 4095]) {
      expect(noise(0, seed)).toBeCloseTo(noise(Math.PI * 2, seed), 12);
      expect(noise(-0.5, seed)).toBeCloseTo(noise(Math.PI * 2 - 0.5, seed), 12);
      expect(noise(Math.PI * 2 - 1e-9, seed)).toBeCloseTo(noise(0, seed), 6);
      expect(noise(1.234, seed)).toBe(noise(1.234, seed));
    }
    expect(noise(1.234, 3)).not.toBe(noise(1.234, 4));
    // A salt is another noise: the soot's streaks are not the edge.
    expect(noise(1.234, 3, 8)).not.toBe(noise(1.234, 3, 0));
  });
  it('has at least three octaves: turning back inside one first-octave cell for most seeds', () => {
    expect(HOLE_EDGE_OCTAVES).toBeGreaterThanOrEqual(3);
    let wiggly = 0;
    for (let seed = 0; seed < 40; seed++) {
      let turns = 0;
      let prev = noise(0, seed);
      let dir = 0;
      for (let i = 1; i <= 64; i++) {
        const v = noise((i / 64) * (Math.PI / 2), seed);
        const d = Math.sign(v - prev);
        if (d !== 0 && dir !== 0 && d !== dir) turns++;
        if (d !== 0) dir = d;
        prev = v;
      }
      if (turns > 0) wiggly++;
    }
    expect(wiggly).toBeGreaterThan(30);
  });
});

/** The first x along `+x` from the centre at height `y` where the fragment is no longer cut (the edge), or Infinity. */
function edgeX(h: Hole, y: number, limit = 1.2): number {
  for (let x = 0; x < limit; x += 0.0005) if (at(h, x, y).cut === 0) return x;
  return Infinity;
}
/** The first y up from the centre at x where the fragment is no longer cut. */
function edgeY(h: Hole, x: number, limit = 1.2): number {
  for (let y = 0; y < limit; y += 0.0005) if (at(h, x, y).cut === 0) return y;
  return Infinity;
}

describe('ragged: an ellipse of broken edge, +-15% of each half-extent', () => {
  const h = holeOf(spec('ragged', 0.3, 0.15));
  it('is cut at the centre, whole well outside, and taller or wider by its half-extents: 2 : 1 here', () => {
    expect(at(h, 0, 0).cut).toBe(1);
    expect(at(h, 1, 0).cut).toBe(0);
    const ex = edgeX(h, 0);
    const ey = edgeY(h, 0);
    expect(ex).toBeGreaterThanOrEqual(0.3 * 0.85 - 1e-3);
    expect(ex).toBeLessThanOrEqual(0.3 * 1.15 + 1e-3);
    expect(ey).toBeGreaterThanOrEqual(0.15 * 0.85 - 1e-3);
    expect(ey).toBeLessThanOrEqual(0.15 * 1.15 + 1e-3);
    expect(ex / ey).toBeGreaterThan(1.3);
  });
  it('is not a circle: the same hole at radius 0.2 is cut along x and whole along y', () => {
    expect(at(h, 0.2, 0).cut).toBe(1);
    expect(at(h, 0, 0.2).cut).toBe(0);
  });
  it('with hw = hh it is the old round hole: the edge swings through 0.85 r .. 1.15 r and uses most of it', () => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let seed = 0; seed < 20; seed++) {
      const r = holeOf(spec('ragged', 1, 1), seed);
      for (let i = 0; i < 90; i++) {
        const th = (i / 90) * Math.PI * 2;
        let e = 0;
        for (let rho = 0.5; rho < 1.5; rho += 0.002) {
          if (at(r, rho * Math.cos(th), rho * Math.sin(th)).cut === 0) {
            e = rho;
            break;
          }
        }
        lo = Math.min(lo, e);
        hi = Math.max(hi, e);
      }
    }
    expect(lo).toBeGreaterThanOrEqual(0.85 - 0.003);
    expect(hi).toBeLessThanOrEqual(1.15 + 0.003);
    expect(hi - lo).toBeGreaterThan(0.2);
  });
});

describe('coursed (a tank round): the edge is quantised to brick courses, never a curve', () => {
  const tank = spec('coursed', 0.13, 0.21);
  const rowHalfWidth = (h: Hole, row: number): number => edgeX(h, (row + 0.5) * HOLE_COURSE_TILES);
  it('along ONE course the edge x is constant: the same width at the bottom, the middle and the top of the row', () => {
    for (let seed = 0; seed < 12; seed++) {
      const h = holeOf(tank, seed);
      for (const row of [-2, -1, 0, 1]) {
        const lo = rowHalfWidth(h, row);
        for (const f of [0.02, 0.25, 0.5, 0.75, 0.98]) expect(edgeX(h, (row + f) * HOLE_COURSE_TILES), `seed ${seed} row ${row} at ${f}`).toBeCloseTo(lo, 3);
      }
    }
  });
  it('every course edge is a whole number of half-brick steps, and consecutive courses differ by multiples of it', () => {
    let steps = 0;
    for (let seed = 0; seed < 12; seed++) {
      const h = holeOf(tank, seed);
      let prev = NaN;
      for (const row of [-3, -2, -1, 0, 1, 2]) {
        const w = rowHalfWidth(h, row);
        const n = w / HOLE_BRICK_STEP_TILES;
        expect(Math.abs(n - Math.round(n)), `seed ${seed} row ${row}: ${w}`).toBeLessThan(0.01);
        if (!Number.isNaN(prev)) {
          const d = (w - prev) / HOLE_BRICK_STEP_TILES;
          expect(Math.abs(d - Math.round(d))).toBeLessThan(0.01);
          if (Math.abs(d) > 0.5) steps++;
        }
        prev = w;
      }
    }
    // A stepped outline really steps: most seeds change width between neighbouring courses somewhere.
    expect(steps).toBeGreaterThan(12);
  });
  it('is not an ellipse: the edge at a row differs from the ellipse by a step, and the outline has square teeth', () => {
    const h = holeOf(tank, 3);
    let off = 0;
    for (const row of [-3, -2, -1, 0, 1, 2]) {
      const yc = (row + 0.5) * HOLE_COURSE_TILES;
      const ell = 0.13 * Math.sqrt(Math.max(0, 1 - (yc / 0.21) ** 2));
      if (Math.abs(rowHalfWidth(h, row) - ell) > 0.01) off++;
    }
    expect(off).toBeGreaterThanOrEqual(4);
  });
  it('is taller than wide, about 0.26 x 0.42 t (0.76 x 1.27 m), and cut at the centre', () => {
    const h = holeOf(tank, 5);
    expect(at(h, 0, 0).cut).toBe(1);
    expect(edgeY(h, 0)).toBeGreaterThan(0.12);
    expect(edgeY(h, 0)).toBeLessThan(0.3);
    expect(edgeX(h, 0)).toBeGreaterThanOrEqual(HOLE_BRICK_STEP_TILES - 1e-3);
    expect(edgeX(h, 0)).toBeLessThan(0.27);
    expect(edgeY(h, 0)).toBeGreaterThan(edgeX(h, 0));
  });
  it('its cracks are stair-steps: runs of one fixed height and then one fixed x, alternating, out of the corner', () => {
    const h = holeOf(spec('coursed', 0.13, 0.21, { crackCount: 1, crackReach: 1.5 }), 9);
    // Crack 0 leaves the (+, +) corner: along x for ls, up y for ls, along x, up y. ls = reach x ext x 0.25 x (0.7 + 0.3 hash) in 0.0735 .. 0.105.
    const marks: [number, number][] = [];
    for (let x = 0.1; x < 0.7; x += 0.004) for (let y = 0.1; y < 0.7; y += 0.004) if (at(h, x, y).crack === 1) marks.push([x, y]);
    expect(marks.length).toBeGreaterThan(40);
    const xs = marks.map((m) => m[0]);
    const ys = marks.map((m) => m[1]);
    // Axis-aligned segments only: every mark sits on a horizontal line (a y shared with a run of x) or a vertical one.
    const byY = new Map<number, number>();
    const byX = new Map<number, number>();
    for (const [x, y] of marks) {
      byY.set(Math.round(y * 250), (byY.get(Math.round(y * 250)) ?? 0) + 1);
      byX.set(Math.round(x * 250), (byX.get(Math.round(x * 250)) ?? 0) + 1);
    }
    const longRows = [...byY.values()].filter((n) => n >= 8).length;
    const longCols = [...byX.values()].filter((n) => n >= 8).length;
    expect(longRows, 'two horizontal runs').toBeGreaterThanOrEqual(2);
    expect(longCols, 'two vertical runs').toBeGreaterThanOrEqual(2);
    // It climbs: the far end is farther out in BOTH axes than the near end.
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.1);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.1);
  });
});

describe('cut (a placed charge): straight sides, square corners', () => {
  const door = spec('cut', 0.13, 0.21, { crackCount: 2, crackReach: 0.8 });
  it('the side is one x all the way up: constant within 0.01 t over the full height', () => {
    for (let seed = 0; seed < 8; seed++) {
      const h = holeOf(door, seed);
      const xs: number[] = [];
      for (let y = -0.19; y <= 0.19; y += 0.02) xs.push(edgeX(h, y));
      expect(Math.max(...xs) - Math.min(...xs), `seed ${seed}`).toBeLessThan(1e-3);
      expect(xs[0]).toBeGreaterThanOrEqual(0.13 - 1e-3);
      expect(xs[0]).toBeLessThanOrEqual(0.13 + 0.01 + 1e-3);
    }
  });
  it('the top is one y all the way across, and the corners are square: the point 0.01 inside both edges is cut', () => {
    const h = holeOf(door, 4);
    const tops = [-0.12, -0.05, 0, 0.05, 0.12].map((x) => edgeY(h, x));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1e-3);
    const ex = edgeX(h, 0);
    const ey = edgeY(h, 0);
    expect(at(h, ex - 0.01, ey - 0.01).cut).toBe(1);
    expect(at(h, -(ex - 0.01), -(ey - 0.01)).cut).toBe(1);
    // An ellipse of the same extents would not hold its corner.
    expect((0.9 * ex / 0.13) ** 2 + (0.9 * ey / 0.21) ** 2).toBeGreaterThan(1);
    expect(at(h, 0.9 * ex, 0.9 * ey).cut).toBe(1);
    expect(at(h, ex + 0.005, 0).cut).toBe(0);
  });
  it('has little noise: the half-extents are the row\'s to 0.01 t', () => {
    for (let seed = 0; seed < 20; seed++) {
      const h = holeOf(door, seed);
      expect(edgeX(h, 0)).toBeLessThanOrEqual(0.14 + 1e-3);
      expect(edgeY(h, 0)).toBeLessThanOrEqual(0.22 + 1e-3);
    }
  });
});

describe('bay (an air strike): a rectangle-ish bite, long axis along x', () => {
  const bay = spec('bay', 0.8, 0.55, { crackCount: 6, crackReach: 1.5, soot: 0.8 });
  it('is wider along x than y by the half-extents, and fills the corners an ellipse would not', () => {
    const h = holeOf(bay, 2);
    const ex = edgeX(h, 0, 2);
    const ey = edgeY(h, 0, 2);
    expect(ex / ey).toBeGreaterThan(1.2);
    expect(ex).toBeGreaterThan(0.8 * 0.93 - 0.14 * 0.8 - 1e-2);
    // The point at 0.75 of both half-extents lies outside the ellipse (0.75^2 x 2 = 1.125) and inside the bay.
    expect(at(h, 0.75 * 0.8, 0.75 * 0.55).cut).toBe(1);
    const r = holeOf(spec('ragged', 0.8, 0.55), 2);
    expect(at(r, 0.75 * 0.8, 0.75 * 0.55).cut).toBe(0);
  });
  it('has MILD noise: the long edge stays within 0.93 +- 0.14 of its half-width', () => {
    for (let seed = 0; seed < 12; seed++) {
      const e = edgeX(holeOf(bay, seed), 0, 2);
      expect(e).toBeGreaterThanOrEqual(0.8 * 0.93 - 1e-2);
      expect(e).toBeLessThanOrEqual(0.8 * 1.07 + 1e-2);
    }
  });
});

describe('pitted (a grenade, a vest): NO discard, and 6-10 pits', () => {
  const grenade = spec('pitted', 0.06, 0.06, { soot: 0.15 });
  it('never cuts: a fine scan of the soot disc finds not one discarded fragment, for many seeds', () => {
    for (let seed = 0; seed < 25; seed++) {
      const h = holeOf(grenade, seed * 163);
      for (let x = -0.2; x <= 0.2; x += 0.005) for (let y = -0.2; y <= 0.2; y += 0.005) expect(at(h, x, y).cut).toBe(0);
    }
  });
  it('has 6 to 10 pits whatever the seed, and every count in the range turns up', () => {
    const seen = new Set<number>();
    for (let seed = 0; seed < 400; seed++) {
      const n = holePitCount(seed);
      expect(n).toBeGreaterThanOrEqual(6);
      expect(n).toBeLessThanOrEqual(10);
      expect(Number.isInteger(n)).toBe(true);
      seen.add(n);
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([6, 7, 8, 9, 10]);
    expect(HOLE_PITS_MAX).toBe(10);
  });
  it('the pits are dark discs inside the soot radius, scattered, never beyond it, and 6 to 10 separate ones', () => {
    for (const seed of [1, 40, 700, 2222]) {
      const h = holeOf(spec('pitted', 0.1, 0.1, { soot: 0.35 }), seed);
      const cells = new Set<string>();
      let pitted = 0;
      for (let x = -0.45; x <= 0.45; x += 0.004) {
        for (let y = -0.45; y <= 0.45; y += 0.004) {
          if (at(h, x, y).pit === 1) {
            pitted++;
            expect(Math.hypot(x, y), `seed ${seed}`).toBeLessThanOrEqual(0.35 + 1e-9);
            cells.add(`${Math.round(x / 0.06)},${Math.round(y / 0.06)}`);
          }
        }
      }
      expect(pitted).toBeGreaterThan(30);
      expect(cells.size).toBeGreaterThanOrEqual(3);
    }
  });
  it('a pitted hole draws no lip, no spall and no crack: only pits and soot', () => {
    const h = holeOf(spec('pitted', 0.06, 0.06, { soot: 0.15, spall: 0.1, crackCount: 6, crackReach: 1.5 }), 5);
    for (let x = -0.2; x <= 0.2; x += 0.01) {
      for (let y = -0.2; y <= 0.2; y += 0.01) {
        const l = at(h, x, y);
        expect(l.lip + l.crack + l.rebar).toBe(0);
      }
    }
  });
});

describe('soot: a radial halo, darker at the core, NOT biased upward (7.6: the upward V is a fire pattern)', () => {
  const sootHole = holeOf(spec('pitted', 0.06, 0.06, { soot: 1 }), 21);
  const meanAlphaOn = (h: Hole, r: number, lo: number, hi: number, n = 720): number => {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const th = lo + ((hi - lo) * (i + 0.5)) / n;
      sum += at(h, r * Math.cos(th), r * Math.sin(th)).soot;
    }
    return sum / n;
  };
  it('alpha falls with radius along every ray, from 0.8 at the centre to 0 at soot_tiles', () => {
    for (let k = 0; k < 24; k++) {
      const th = (k / 24) * Math.PI * 2;
      let prev = Infinity;
      // (r = 0 has no angle: it reads the streak at theta 0, so a ray starts just off the centre.)
      for (let r = 0.01; r <= 1.0001; r += 0.05) {
        const a = at(sootHole, r * Math.cos(th), r * Math.sin(th)).soot;
        expect(a).toBeLessThanOrEqual(prev + 1e-12);
        prev = a;
      }
    }
    expect(at(sootHole, 0, 0).soot).toBeGreaterThan(0.55);
    expect(at(sootHole, 0, 0).soot).toBeLessThanOrEqual(0.8);
    expect(at(sootHole, 1.0, 0).soot).toBe(0);
    expect(at(sootHole, 2.0, 0.3).soot).toBe(0);
  });
  it('is radially symmetric: over the seeds, the mean alpha at a radius is the same in every quadrant to 6%', () => {
    for (const r of [0.2, 0.5, 0.8]) {
      const q = [0, 0, 0, 0];
      for (let seed = 0; seed < 40; seed++) {
        const h = holeOf(spec('pitted', 0.06, 0.06, { soot: 1 }), seed * 97);
        for (let k = 0; k < 4; k++) q[k] += meanAlphaOn(h, r, (k * Math.PI) / 2, ((k + 1) * Math.PI) / 2, 90) / 40;
      }
      const mean = (q[0] + q[1] + q[2] + q[3]) / 4;
      for (const v of q) expect(Math.abs(v - mean) / mean, `r ${r}`).toBeLessThan(0.06);
    }
  });
  it('is NOT shifted up: the mean alpha above the centre equals the mean below, within 4%, over 60 seeds', () => {
    let up = 0;
    let down = 0;
    for (let seed = 0; seed < 60; seed++) {
      const h = holeOf(spec('pitted', 0.06, 0.06, { soot: 1 }), seed * 61 + 3);
      for (const r of [0.15, 0.3, 0.5, 0.7]) {
        up += meanAlphaOn(h, r, 0, Math.PI, 90);
        down += meanAlphaOn(h, r, Math.PI, 2 * Math.PI, 90);
      }
    }
    expect(Math.abs(up - down) / ((up + down) / 2)).toBeLessThan(0.04);
    // The oracle bites: a centre shifted up by 0.15 t would read well over 4% (here, for the same sample).
    const shifted = holeOf(spec('pitted', 0.06, 0.06, { soot: 1 }), 3);
    let su = 0;
    let sd = 0;
    for (let i = 0; i < 360; i++) {
      const th = (i / 360) * Math.PI * 2;
      const a = at(shifted, 0.5 * Math.cos(th), 0.15 + 0.5 * Math.sin(th)).soot;
      if (Math.sin(th) >= 0) su += a;
      else sd += a;
    }
    expect(Math.abs(su - sd) / ((su + sd) / 2)).toBeGreaterThan(0.1);
  });
  it('the core is darker: core 1 at the centre, 0 at the rim, falling with radius', () => {
    expect(at(sootHole, 0, 0).core).toBe(1);
    expect(at(sootHole, 0.5, 0).core).toBeCloseTo(0.25, 6);
    expect(at(sootHole, 1, 0).core).toBe(0);
  });
  it('has faint streaks: along one radius the alpha differs between angles by the noise, but never by more than 30%', () => {
    const vals: number[] = [];
    for (let k = 0; k < 90; k++) {
      const th = (k / 90) * Math.PI * 2;
      vals.push(at(sootHole, 0.4 * Math.cos(th), 0.4 * Math.sin(th)).soot);
    }
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    expect(hi - lo).toBeGreaterThan(0.01);
    expect(hi / lo).toBeLessThan(1.34);
  });
  it('reaches the class soot_tiles: a tank round draws soot out to 0.62 and none at 0.65', () => {
    const h = holeOf(spec('coursed', 0.13, 0.21, { soot: 0.62 }), 1);
    expect(at(h, 0.6, 0).soot).toBeGreaterThan(0);
    expect(at(h, 0, 0.6).soot).toBeGreaterThan(0);
    expect(at(h, 0.65, 0).soot).toBe(0);
    expect(at(h, 0, -0.65).soot).toBe(0);
  });
});

describe('spall: a darker, broken band from the edge out to its radius, with no discard', () => {
  const ragged = spec('ragged', 0.12, 0.12, { spall: 0.25, soot: 0.28 });
  it('lies between the opening and its radius, broken at the outer edge, and never inside the cut', () => {
    for (let seed = 0; seed < 10; seed++) {
      const h = holeOf(ragged, seed * 7 + 1);
      let spall = 0;
      let outerLo = Infinity;
      let outerHi = 0;
      for (let k = 0; k < 90; k++) {
        const th = (k / 90) * Math.PI * 2;
        let last = 0;
        for (let r = 0; r < 0.4; r += 0.002) {
          const l = at(h, r * Math.cos(th), r * Math.sin(th));
          if (l.cut === 1) expect(l.spall).toBe(0);
          if (l.spall === 1) {
            spall++;
            last = r;
          }
        }
        expect(last, `seed ${seed} theta ${k}`).toBeGreaterThan(0.12);
        outerLo = Math.min(outerLo, last);
        outerHi = Math.max(outerHi, last);
      }
      expect(spall).toBeGreaterThan(300);
      expect(outerHi).toBeLessThanOrEqual(0.25 + 1e-3);
      expect(outerLo).toBeGreaterThanOrEqual(0.25 * 0.7 - 1e-3);
      expect(outerHi - outerLo, 'a broken edge, not a circle').toBeGreaterThan(0.02);
    }
  });
  it('a hole with no spall radius draws none', () => {
    const h = holeOf(spec('ragged', 0.12, 0.12, { spall: 0 }), 3);
    for (let x = -0.4; x <= 0.4; x += 0.01) for (let y = -0.4; y <= 0.4; y += 0.01) expect(at(h, x, y).spall).toBe(0);
  });
  it('only the through-opening is discarded: the spall band is solid wall (not cut) and the cut is no bigger than the ragged edge', () => {
    const h = holeOf(ragged, 4);
    expect(at(h, 0.2, 0).cut).toBe(0);
    expect(edgeX(h, 0)).toBeLessThan(0.12 * 1.15 + 1e-3);
  });
});

describe('radial cracks, the lip and the rebar cross', () => {
  const heavy = spec('ragged', 0.2, 0.2, { spall: 0.33, soot: 0.5, crackCount: 6, crackReach: 2, rebar: true });
  it('a crack is a wedge that tapers to a point out of the edge: its count and its reach come from the row', () => {
    // Count the angular runs of crack coverage on a ring just outside the lip.
    const ring = (h: Hole, out: number): number => {
      let runs = 0;
      let prev = 0;
      for (let k = 0; k <= 3600; k++) {
        const th = (k / 3600) * Math.PI * 2;
        // The edge radius along th, found by scanning, then `out` beyond it.
        let e = 0;
        for (let r = 0.05; r < 1; r += 0.002) if (at(h, r * Math.cos(th), r * Math.sin(th)).cut === 0) {
          e = r;
          break;
        }
        const rr = e + out;
        const c = at(h, rr * Math.cos(th), rr * Math.sin(th)).crack;
        if (c === 1 && prev === 0) runs++;
        prev = c;
      }
      return runs;
    };
    let four = 0;
    for (let seed = 1; seed < 9; seed++) {
      const h = holeOf(spec('ragged', 0.07, 0.07, { crackCount: 4, crackReach: 1.5 }), seed * 53);
      const runs = ring(h, 0.004);
      expect(runs).toBeLessThanOrEqual(4);
      expect(runs).toBeGreaterThanOrEqual(2);
      if (runs === 4) four++;
    }
    expect(four, 'most seeds show all four cracks').toBeGreaterThanOrEqual(5);
    // Six at reach 2.0 on the 155; none when the row says 0.
    expect(ring(holeOf(spec('ragged', 0.07, 0.07, { crackCount: 0, crackReach: 1.5 }), 3), 0.004)).toBe(0);
    expect(ring(holeOf(heavy, 3), 0.004)).toBeGreaterThanOrEqual(4);
  });
  it('a crack is no longer than reach x the larger half-extent (0.4 t for the 155: 2.0 x 0.2), and nothing is marked past it', () => {
    for (let seed = 0; seed < 6; seed++) {
      const h = holeOf({ ...heavy, rebar: false }, seed * 31 + 1);
      let far = 0;
      for (let x = -1.1; x <= 1.1; x += 0.01) for (let y = -1.1; y <= 1.1; y += 0.01) if (at(h, x, y).crack === 1) far = Math.max(far, Math.hypot(x, y));
      expect(far).toBeLessThanOrEqual(0.2 * 1.15 + 2.0 * 0.2 + 0.02);
      expect(far).toBeGreaterThan(0.2 * 0.85 + 0.1);
    }
  });
  it('a 0.03 t lip just outside the cut, and nowhere inside it', () => {
    const h = holeOf(spec('ragged', 0.3, 0.3), 11);
    const edge = edgeX(h, 0);
    expect(at(h, edge + 0.01, 0).lip).toBe(1);
    expect(at(h, edge + HOLE_LIP_TILES + 0.01, 0).lip).toBe(0);
    expect(at(h, edge - 0.01, 0).lip).toBe(0);
  });
  it('the rebar cross is two lines through the centre along x and y, out to the spall radius, and only where the row says rebar', () => {
    const h = holeOf(heavy, 6);
    // Outside the opening on the axes, inside the spall radius.
    expect(at(h, 0.28, 0).rebar).toBe(1);
    expect(at(h, -0.28, 0.004).rebar).toBe(1);
    expect(at(h, 0, 0.28).rebar).toBe(1);
    expect(at(h, 0.004, -0.28).rebar).toBe(1);
    expect(at(h, 0.28, 0.05).rebar).toBe(0);
    expect(at(h, 0.05, 0.28).rebar).toBe(0);
    expect(at(h, 0.4, 0).rebar, 'past the spall radius').toBe(0);
    expect(at(holeOf({ ...heavy, rebar: false }, 6), 0.28, 0).rebar).toBe(0);
    // Inside the opening nothing is drawn: it is discarded.
    expect(at(h, 0.05, 0).cut).toBe(1);
    expect(at(h, 0.05, 0).rebar).toBe(0);
  });
});

describe('every shape is seeded: same seed, same outline; another seed, another', () => {
  const outline = (h: Hole): string => {
    let s = '';
    for (let k = 0; k < 48; k++) {
      const th = (k / 48) * Math.PI * 2;
      for (let r = 0.01; r < 1.2; r += 0.004) {
        if (at(h, r * Math.cos(th), r * Math.sin(th)).cut === 0) {
          s += `${Math.round(r * 500)},`;
          break;
        }
      }
    }
    return s;
  };
  const marks = (h: Hole): string => {
    let s = '';
    for (let x = -0.5; x <= 0.5; x += 0.02) for (let y = -0.5; y <= 0.5; y += 0.02) {
      const l = at(h, x, y);
      s += `${l.pit}${l.crack}${l.spall}${Math.round(l.soot * 20)}`;
    }
    return s;
  };
  for (const [shape, hw, hh] of [['ragged', 0.3, 0.3], ['coursed', 0.13, 0.21], ['cut', 0.13, 0.21], ['bay', 0.5, 0.35]] as const) {
    it(`${shape}: the outline repeats for a seed and differs for another`, () => {
      const s = spec(shape, hw, hh, { crackCount: 4, crackReach: 1.2 });
      expect(outline(holeOf(s, 5))).toBe(outline(holeOf(s, 5)));
      let differs = 0;
      for (const other of [6, 77, 901, 3000]) if (outline(holeOf(s, other)) !== outline(holeOf(s, 5))) differs++;
      expect(differs, `${shape}: the outline must depend on the seed`).toBeGreaterThanOrEqual(3);
    });
  }
  it('pitted: the pit field and its soot repeat for a seed and differ for another', () => {
    const s = spec('pitted', 0.1, 0.1, { soot: 0.35 });
    expect(marks(holeOf(s, 5))).toBe(marks(holeOf(s, 5)));
    expect(marks(holeOf(s, 5))).not.toBe(marks(holeOf(s, 6)));
  });
  it('the soot streaks and the spall edge depend on the seed too', () => {
    const s = spec('ragged', 0.12, 0.12, { spall: 0.25, soot: 0.28 });
    expect(marks(holeOf(s, 5))).not.toBe(marks(holeOf(s, 6)));
  });
});

describe('what a fragment is, against one hole: the plane and the depth', () => {
  const h = holeOf(spec('ragged', 0.3, 0.3), 11);
  it('cut at the centre, whole well outside', () => {
    expect(at(h, 0, 0).cut).toBe(1);
    expect(at(h, 0.2, 0.05).cut).toBe(1);
    const far = at(h, 3, 0);
    expect(far.cut + far.lip + far.crack + far.soot + far.spall).toBe(0);
  });
  it('cuts the near wall and never the far one: 0.6 t along the axis either side', () => {
    expect(holeAt(h, [0, 0, 0.59]).cut).toBe(1);
    expect(holeAt(h, [0, 0, -0.59]).cut).toBe(1);
    expect(holeAt(h, [0, 0, 0.61]).cut).toBe(0);
    expect(holeAt(h, [0, 0, 0.61]).inDepth).toBe(false);
    expect(holeAt(h, [0, 0, -1.0]).cut).toBe(0);
  });
  it('a roof hole (axis up) has its plane flat: the long x of a bay runs along world z', () => {
    const roof = addHole([], { c: [0, 0, 0], axis: [0, 1, 0], seed: 3, spec: spec('bay', 0.8, 0.4) })[0];
    expect(holeAt(roof, [0, 0, 0.6]).cut).toBe(1);
    expect(holeAt(roof, [0.6, 0, 0]).cut).toBe(0);
  });
  it('marks nothing past the early-out reach (the shader skips the hole there): the soot, cracks and spall all end inside it', () => {
    for (const s of [spec('ragged', 0.2, 0.2, { spall: 0.33, soot: 0.5, crackCount: 6, crackReach: 2 }), spec('pitted', 0.06, 0.06, { soot: 0.15 }), spec('coursed', 0.13, 0.21, { soot: 0.62, crackCount: 6, crackReach: 1.5 }), spec('bay', 0.8, 0.55, { soot: 0.8, crackCount: 6, crackReach: 1.5 })]) {
      for (let seed = 0; seed < 5; seed++) {
        const hole = holeOf(s, seed * 41);
        const reach = holeReach(hole);
        const step = reach / 90;
        for (let x = -reach * 1.6; x <= reach * 1.6; x += step) {
          for (let y = -reach * 1.6; y <= reach * 1.6; y += step) {
            if (Math.hypot(x, y) < reach) continue;
            const l = at(hole, x, y);
            expect(l.cut + l.lip + l.crack + l.rebar + l.pit + l.spall + l.soot, `${s.shape} seed ${seed} at ${x},${y}`).toBe(0);
          }
        }
      }
    }
  });
});
