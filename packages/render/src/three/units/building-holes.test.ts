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

describe('growth and the cap (design 3a: six holes, 25% growth within 1.2 extents, capped at 1.6x)', { timeout: 60_000 }, () => {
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

describe('the noise (broken masonry, periodic, seeded)', { timeout: 60_000 }, () => {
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
/** Inside the opening: cut, or the sill's rubble lying in it (a tank's breach). */
const opened = (l: { cut: number; rubble: number }): boolean => l.cut === 1 || l.rubble === 1;
function edgeX(h: Hole, y: number, limit = 1.2): number {
  for (let x = 0; x < limit; x += 0.0005) if (!opened(at(h, x, y))) return x;
  return Infinity;
}
/** The first y up from the centre at x where the fragment is no longer cut. */
function edgeY(h: Hole, x: number, limit = 1.2): number {
  for (let y = 0; y < limit; y += 0.0005) if (!opened(at(h, x, y))) return y;
  return Infinity;
}

/** A roof hole at the origin (axis up): its plane is (x, y) = (world z, world x), and it is never stepped by course. */
const roofOf = (sp: HoleSpec, seed = 11): Hole => addHole([], { c: [0, 0, 0], axis: [0, 1, 0], seed, spec: sp })[0];
const atRoof = (h: Hole, x: number, y: number) => holeAt(h, [y, 0, x]);
/** The edge radius along angle `th` from the centre (the first uncut fragment), by `look`. */
function edgeAlong(look: (x: number, y: number) => { cut: number }, th: number, limit = 1.5): number {
  for (let r = 0; r < limit; r += 0.0005) if (look(r * Math.cos(th), r * Math.sin(th)).cut === 0) return r;
  return Infinity;
}

describe('ragged (GH-1947 photographs, explosion-physics 7.6.1): an angular, toothed polygon, never an oval', { timeout: 60_000 }, () => {
  it('keeps its class size: over the turn and the seeds, the edge averages 0.8-1.2 of the half-extent', () => {
    let sum = 0;
    let n = 0;
    for (let seed = 0; seed < 12; seed++) {
      const h = roofOf(spec('ragged', 0.2, 0.2), seed * 37 + 1);
      for (let k = 0; k < 72; k++) {
        sum += edgeAlong((x, y) => atRoof(h, x, y), (k / 72) * Math.PI * 2);
        n++;
      }
    }
    const mean = sum / n / 0.2;
    expect(mean).toBeGreaterThan(0.8);
    expect(mean).toBeLessThan(1.2);
  });
  it('is toothed: around the turn the edge JUMPS at the chip sectors, where a smooth polygon or oval moves by a hair', () => {
    for (let seed = 0; seed < 6; seed++) {
      const h = roofOf(spec('ragged', 0.3, 0.3), seed * 53 + 2);
      let jumps = 0;
      let prev = edgeAlong((x, y) => atRoof(h, x, y), 0);
      for (let k = 1; k <= 720; k++) {
        const e = edgeAlong((x, y) => atRoof(h, x, y), (k / 720) * Math.PI * 2);
        // A 0.5 deg step moves a smooth edge at 0.3 t by about 0.003 t; a chip moves it by up to 30%.
        if (Math.abs(e - prev) > 0.02) jumps++;
        prev = e;
      }
      expect(jumps, `seed ${seed}`).toBeGreaterThanOrEqual(8);
    }
  });
  it('on a wall at least three courses tall it steps by course: within one course the opening\'s end does not move', () => {
    const rowEdge = (h: Hole, y: number): number => edgeX(h, y, 1.5);
    let rows = 0;
    for (let seed = 0; seed < 8; seed++) {
      const h = holeOf(spec('ragged', 0.3, 0.3), seed * 19 + 5);
      for (const row of [-2, -1, 0, 1]) {
        const lo = rowEdge(h, (row + 0.05) * HOLE_COURSE_TILES);
        if (!Number.isFinite(lo) || lo === 0) continue;
        rows++;
        for (const f of [0.25, 0.5, 0.75, 0.95]) expect(rowEdge(h, (row + f) * HOLE_COURSE_TILES), `seed ${seed} row ${row} at ${f}`).toBeCloseTo(lo, 3);
      }
    }
    expect(rows).toBeGreaterThan(20);
  });
  it('a smaller wall hole (an RPG\'s, under three courses) and a roof hole are NOT stepped: the edge moves within a course', () => {
    let moved = 0;
    for (let seed = 0; seed < 8; seed++) {
      const rpg = holeOf(spec('ragged', 0.07, 0.07), seed * 23 + 1);
      if (Math.abs(edgeX(rpg, 0.005) - edgeX(rpg, 0.035)) > 1e-3) moved++;
      const roof = roofOf(spec('ragged', 0.3, 0.3), seed * 23 + 1);
      const ex = (y: number): number => edgeAlong((x, yy) => atRoof(roof, x, yy + y), 0);
      if (Math.abs(ex(0.005) - ex(0.035)) > 1e-3) moved++;
    }
    expect(moved).toBeGreaterThanOrEqual(10);
  });
  it('is cut at the centre and never reaches past its longest stretched vertex (1.65 x sqrt(1.8) half-extents)', () => {
    for (let seed = 0; seed < 10; seed++) {
      const h = roofOf(spec('ragged', 0.2, 0.2), seed * 7 + 3);
      expect(atRoof(h, 0, 0).cut).toBe(1);
      for (let k = 0; k < 36; k++) expect(edgeAlong((x, y) => atRoof(h, x, y), (k / 36) * Math.PI * 2)).toBeLessThanOrEqual(0.2 * 1.65 * Math.sqrt(1.8) + 1e-3);
    }
  });
});

describe('coursed (a tank round): the edge is quantised to brick courses, never a curve', { timeout: 60_000 }, () => {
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

describe('cut (a placed charge): a door cut, its head and sill straight, each course\'s jamb chipped at its joint (S77)', { timeout: 60_000 }, () => {
  const door = spec('cut', 0.13, 0.21, { crackCount: 2, crackReach: 0.8 });
  it('within one course the jamb is one x; between courses it moves, by no more than the 0.04 t chip', () => {
    let moves = 0;
    for (let seed = 0; seed < 8; seed++) {
      const h = holeOf(door, seed);
      let prev = NaN;
      for (const row of [-2, -1, 0, 1]) {
        const lo = edgeX(h, (row + 0.05) * HOLE_COURSE_TILES);
        for (const f of [0.3, 0.6, 0.95]) expect(edgeX(h, (row + f) * HOLE_COURSE_TILES), `seed ${seed} row ${row}`).toBeCloseTo(lo, 3);
        expect(lo).toBeGreaterThanOrEqual(0.13 - 0.04 - 1e-3);
        expect(lo).toBeLessThanOrEqual(0.13 + 0.04 + 1e-3);
        if (!Number.isNaN(prev) && Math.abs(lo - prev) > 0.01) moves++;
        prev = lo;
      }
    }
    expect(moves, 'the jambs really step between courses').toBeGreaterThan(8);
  });
  it('the head is one y all the way across, and the corners are square: the point 0.01 inside both edges is cut', () => {
    const h = holeOf(door, 4);
    const tops = [-0.08, -0.04, 0, 0.04, 0.08].map((x) => edgeY(h, x));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1e-3);
    const ey = edgeY(h, 0);
    const ex = edgeX(h, ey - 0.01);
    expect(at(h, ex - 0.01, ey - 0.01).cut).toBe(1);
    expect(at(h, ex + 0.005, ey - 0.01).cut).toBe(0);
  });
  it('has little noise: the head and sill sit at the row\'s half-height to 0.01 t', () => {
    for (let seed = 0; seed < 20; seed++) {
      const h = holeOf(door, seed);
      expect(edgeY(h, 0)).toBeGreaterThanOrEqual(0.21 - 1e-3);
      expect(edgeY(h, 0)).toBeLessThanOrEqual(0.22 + 1e-3);
    }
  });
});

describe('bay (an air strike): an angular 5-vertex tear on its authored aspect, long axis along x', { timeout: 60_000 }, () => {
  const bay = spec('bay', 0.8, 0.55, { crackCount: 6, crackReach: 1.5, soot: 0.8 });
  it('is wider along x than y, over the seeds, by about its half-extents', () => {
    let ex = 0;
    let ey = 0;
    for (let seed = 0; seed < 16; seed++) {
      const h = roofOf(bay, seed * 13 + 2);
      for (const th of [0, Math.PI]) ex += edgeAlong((x, y) => atRoof(h, x, y), th, 2.5);
      for (const th of [Math.PI / 2, -Math.PI / 2]) ey += edgeAlong((x, y) => atRoof(h, x, y), th, 2.5);
    }
    expect(ex / ey).toBeGreaterThan(1.2);
  });
  it('keeps its class size: over the turn and the seeds, the edge averages 0.8-1.2 of the half-extents\' ellipse radius', () => {
    let ratio = 0;
    let n = 0;
    for (let seed = 0; seed < 10; seed++) {
      const h = roofOf(bay, seed * 29 + 1);
      for (let k = 0; k < 48; k++) {
        const th = (k / 48) * Math.PI * 2;
        const ell = 1 / Math.hypot(Math.cos(th) / 0.8, Math.sin(th) / 0.55);
        ratio += edgeAlong((x, y) => atRoof(h, x, y), th, 2.5) / ell;
        n++;
      }
    }
    expect(ratio / n).toBeGreaterThan(0.8);
    expect(ratio / n).toBeLessThan(1.2);
  });
});

describe('pitted (a grenade, a vest): NO discard, and 6-10 pits', { timeout: 60_000 }, () => {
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

describe('soot (7.6.1, S74, S75): a wide, soft fan, DOWN a wall and hashed on a roof, darker at the core, never up', { timeout: 60_000 }, () => {
  const sootHole = holeOf(spec('pitted', 0.06, 0.06, { soot: 1 }), 21);
  const roofSoot = (seed: number): Hole => roofOf(spec('pitted', 0.06, 0.06, { soot: 1 }), seed);
  const meanAlphaOn = (look: (x: number, y: number) => { soot: number }, r: number, lo: number, hi: number, n = 720): number => {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const th = lo + ((hi - lo) * (i + 0.5)) / n;
      sum += look(r * Math.cos(th), r * Math.sin(th)).soot;
    }
    return sum / n;
  };
  const onWall = (h: Hole) => (x: number, y: number) => at(h, x, y);
  const onRoof = (h: Hole) => (x: number, y: number) => atRoof(h, x, y);
  it('alpha falls with radius along every ray, at most 1, and none past 2.5x the soot radius', () => {
    for (let k = 0; k < 24; k++) {
      const th = (k / 24) * Math.PI * 2;
      let prev = Infinity;
      for (let r = 0.01; r <= 2.6001; r += 0.05) {
        const a = at(sootHole, r * Math.cos(th), r * Math.sin(th)).soot;
        expect(a).toBeLessThanOrEqual(prev + 1e-12);
        prev = a;
      }
    }
    let peak = 0;
    for (let k = 0; k < 72; k++) peak = Math.max(peak, at(sootHole, 0.001 * Math.cos((k / 72) * Math.PI * 2), 0.001 * Math.sin((k / 72) * Math.PI * 2)).soot);
    expect(peak).toBeGreaterThan(0.7);
    expect(peak).toBeLessThanOrEqual(1);
    for (let k = 0; k < 24; k++) expect(at(sootHole, 2.51 * Math.cos(k), 2.51 * Math.sin(k)).soot).toBe(0);
  });
  it('is a lopsided fan, not a ring: on every seed the strongest quadrant at r 0.6 is at least twice the weakest', () => {
    for (let seed = 0; seed < 20; seed++) {
      const h = roofSoot(seed * 97);
      const q = [0, 1, 2, 3].map((k) => meanAlphaOn(onRoof(h), 0.6, (k * Math.PI) / 2, ((k + 1) * Math.PI) / 2, 90));
      expect(Math.max(...q), `seed ${seed}`).toBeGreaterThan(2 * Math.min(...q));
    }
  });
  it('on a wall it runs DOWN (S75): over 40 seeds the lower half carries at least 2.5x the upper, and it is never shifted up', () => {
    let up = 0;
    let down = 0;
    for (let seed = 0; seed < 40; seed++) {
      const h = holeOf(spec('pitted', 0.06, 0.06, { soot: 1 }), seed * 61 + 3);
      for (const r of [0.3, 0.6, 0.9]) {
        up += meanAlphaOn(onWall(h), r, 0, Math.PI, 90);
        down += meanAlphaOn(onWall(h), r, Math.PI, 2 * Math.PI, 90);
      }
    }
    expect(down / up).toBeGreaterThan(2.5);
  });
  it('on a roof its direction is the seed\'s: over 40 seeds every quadrant is the strongest at least 5 times, and no side wins on average', () => {
    const wins = [0, 0, 0, 0];
    let a = 0;
    let b = 0;
    for (let seed = 0; seed < 40; seed++) {
      const h = roofSoot(seed * 97 + 5);
      const q = [0, 1, 2, 3].map((k) => meanAlphaOn(onRoof(h), 0.4, (k * Math.PI) / 2, ((k + 1) * Math.PI) / 2, 90));
      wins[q.indexOf(Math.max(...q))]++;
      a += q[0] + q[1];
      b += q[2] + q[3];
    }
    for (const w of wins) expect(w).toBeGreaterThanOrEqual(5);
    expect(Math.abs(a - b) / ((a + b) / 2)).toBeLessThan(0.25);
  });
  it('is long where it runs: on a wall it reaches 0.9-2.5x the soot radius below, and at most 0.5x straight above', () => {
    for (let seed = 0; seed < 12; seed++) {
      const h = holeOf(spec('pitted', 0.06, 0.06, { soot: 0.5 }), seed * 13 + 1);
      expect(at(h, 0, 0.1).soot, `seed ${seed}`).toBeGreaterThan(0);
      expect(at(h, 0, 0.26).soot, `seed ${seed}`).toBe(0);
      expect(at(h, 0, -0.45).soot, `seed ${seed}`).toBeGreaterThan(0);
      expect(at(h, 0, -1.26).soot, `seed ${seed}`).toBe(0);
    }
  });
  it('the core is darker: core 1 at the centre, 0 at the rim, falling with radius', () => {
    expect(at(sootHole, 0, 0.0001).core).toBeCloseTo(1, 3);
    let prev = Infinity;
    for (let r = 0; r <= 1.0; r += 0.05) {
      const c = at(sootHole, 0, -r).core;
      expect(c).toBeLessThanOrEqual(prev + 1e-12);
      prev = c;
    }
    expect(at(sootHole, 0, 1.01).core).toBe(0);
  });
  it('a SMEAR (S75): a near-constant fill to a sharp, lobed edge, not a gradient', () => {
    for (let seed = 0; seed < 10; seed++) {
      const h = holeOf(spec('pitted', 0.06, 0.06, { soot: 0.5 }), seed * 29 + 3);
      const edges: number[] = [];
      for (let k = 0; k < 120; k++) {
        const th = -Math.PI / 2 + ((k - 60) / 60) * (Math.PI / 4);
        let e = 0;
        for (let r = 0.01; r < 1.3; r += 0.002) if (at(h, r * Math.cos(th), r * Math.sin(th)).soot === 0) { e = r; break; }
        edges.push(e);
        // Sharp: just inside the edge the fill is still at least 0.6; just past it, nothing.
        expect(at(h, (e - 0.004) * Math.cos(th), (e - 0.004) * Math.sin(th)).soot, `seed ${seed}`).toBeGreaterThanOrEqual(0.6);
      }
      // Lobed: within 45 deg of down the edge's radius swings by at least 20%.
      expect(Math.max(...edges) / Math.min(...edges), `seed ${seed}`).toBeGreaterThan(1.2);
    }
  });
  it('a tank round\'s soot: under 0.31 straight up the wall, and its smear down to 0.6-1.55 below', () => {
    const h = holeOf(spec('coursed', 0.13, 0.21, { soot: 0.62 }), 1);
    expect(at(h, 0, 0.1).soot).toBeGreaterThan(0);
    expect(at(h, 0, 0.32).soot).toBe(0);
    expect(at(h, 0, -0.55).soot).toBeGreaterThan(0);
    expect(at(h, 0, -1.56).soot).toBe(0);
  });
});

describe('spall: the plaster flakes (7.6.1, S78), an angular patch round the opening, with no discard', { timeout: 60_000 }, () => {
  const ragged = spec('ragged', 0.12, 0.12, { spall: 0.25, soot: 0.28 });
  it('reaches 0.33-1.25 x the spall radius (a chipped 6-vertex polygon), lopsided, and never inside the cut', () => {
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
        if (last === 0) continue;
        outerLo = Math.min(outerLo, last);
        outerHi = Math.max(outerHi, last);
      }
      expect(spall).toBeGreaterThan(300);
      expect(outerHi).toBeLessThanOrEqual(0.25 * 1.25 + 2e-3);
      expect(outerLo).toBeGreaterThanOrEqual(0.25 * 0.47 * 0.7 - 2e-3);
      expect(outerHi - outerLo, 'lopsided, not a ring').toBeGreaterThan(0.05);
    }
  });
  it('a hole with no spall radius draws none', () => {
    const h = holeOf(spec('ragged', 0.12, 0.12, { spall: 0 }), 3);
    for (let x = -0.4; x <= 0.4; x += 0.01) for (let y = -0.4; y <= 0.4; y += 0.01) expect(at(h, x, y).spall).toBe(0);
  });
  it('only the through-opening is discarded: every spall fragment is solid wall, and the spall is drawn outside the opening', () => {
    const h = roofOf(ragged, 4);
    let outside = 0;
    for (let x = -0.35; x <= 0.35; x += 0.01) for (let y = -0.35; y <= 0.35; y += 0.01) {
      const l = atRoof(h, x, y);
      if (l.spall === 1) {
        expect(l.cut).toBe(0);
        outside++;
      }
    }
    expect(outside).toBeGreaterThan(50);
  });
});

describe('radial cracks, the lip and the rebar mesh', { timeout: 60_000 }, () => {
  const heavy = spec('ragged', 0.2, 0.2, { spall: 0.33, soot: 0.5, crackCount: 6, crackReach: 2, rebar: true });
  it('a crack is a broken wedge out of the edge (S74, S77): its count comes from the row, and it is drawn in dashes', () => {
    // The cracks' angles: every crack fragment on a fine grid, binned by angle; a crack is one run of bins.
    const runsOf = (h: Hole): { runs: number; gaps: number } => {
      const bins = new Array<number>(360).fill(0);
      const radial = new Map<number, number[]>();
      for (let x = -0.5; x <= 0.5; x += 0.002) for (let y = -0.5; y <= 0.5; y += 0.002) {
        if (at(h, x, y).crack !== 1) continue;
        const bin = Math.floor(((Math.atan2(y, x) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 180));
        bins[bin] = 1;
        const rs = radial.get(bin) ?? [];
        rs.push(Math.hypot(x, y));
        radial.set(bin, rs);
      }
      let runs = 0;
      for (let i = 0; i < 360; i++) if (bins[i] === 1 && bins[(i + 359) % 360] === 0) runs++;
      // A dash gap: along a crack's own bin, marked radii that skip more than 0.02 t.
      let gaps = 0;
      for (const rs of radial.values()) {
        rs.sort((p, q) => p - q);
        for (let i = 1; i < rs.length; i++) if (rs[i] - rs[i - 1] > 0.02) gaps++;
      }
      return { runs, gaps };
    };
    let gaps = 0;
    for (let seed = 1; seed < 9; seed++) {
      const r = runsOf(holeOf(spec('ragged', 0.07, 0.07, { crackCount: 4, crackReach: 3 }), seed * 53));
      expect(r.runs, `seed ${seed}`).toBeLessThanOrEqual(4);
      expect(r.runs, `seed ${seed}`).toBeGreaterThanOrEqual(1);
      gaps += r.gaps;
    }
    expect(gaps, 'the cracks are broken into dashes').toBeGreaterThan(8);
    // None when the row says 0.
    expect(runsOf(holeOf(spec('ragged', 0.07, 0.07, { crackCount: 0, crackReach: 3 }), 3)).runs).toBe(0);
  });
  it('a crack is no longer than reach x the larger half-extent (0.4 t for the 155: 2.0 x 0.2), and nothing is marked past it', () => {
    for (let seed = 0; seed < 6; seed++) {
      const h = holeOf({ ...heavy, rebar: false }, seed * 31 + 1);
      let far = 0;
      for (let x = -1.1; x <= 1.1; x += 0.01) for (let y = -1.1; y <= 1.1; y += 0.01) if (at(h, x, y).crack === 1) far = Math.max(far, Math.hypot(x, y));
      // Past the opening's longest stretched vertex (1.65 x sqrt(1.8) x 0.2), at most the 0.4 reach.
      expect(far).toBeLessThanOrEqual(0.2 * 1.65 * Math.sqrt(1.8) + 2.0 * 0.2 + 0.02);
      expect(far).toBeGreaterThan(0.2 * 0.4 + 0.1);
    }
  });
  it('a 0.03 t lip just outside the cut, and nowhere inside it', () => {
    const h = roofOf(spec('ragged', 0.3, 0.3), 11);
    for (const th of [0, 1, 2, 3, 4, 5]) {
      const edge = edgeAlong((x, y) => atRoof(h, x, y), th);
      const p = (r: number) => atRoof(h, r * Math.cos(th), r * Math.sin(th));
      expect(p(edge + 0.005).lip, `theta ${th}`).toBe(1);
      expect(p(edge + HOLE_LIP_TILES * 3).lip, `theta ${th}`).toBe(0);
      expect(p(edge - 0.01).lip, `theta ${th}`).toBe(0);
    }
  });
  it('the bars (S76): stubs from the opening\'s edge, broken 0.3-1.0 extents in (GH-1971) and bent; outside only at the rim; about 45% kept; never cut', () => {
    const roofHeavy = { ...heavy, spall: 0.33 };
    let stubs = 0;
    let bent = 0;
    let rim = 0;
    for (let seed = 0; seed < 4; seed++) {
      const h = roofOf(roofHeavy, seed * 17 + 6);
      const bare = roofOf({ ...roofHeavy, rebar: false }, seed * 17 + 6);
      for (let x = -0.45; x <= 0.45; x += 0.003) for (let y = -0.45; y <= 0.45; y += 0.003) {
        const l = atRoof(h, x, y);
        const inOpening = atRoof(bare, x, y).cut === 1;
        if (l.rebar === 1) {
          expect(l.cut).toBe(0);
          if (!inOpening) {
            // Outside, only at the broken rim (S76): within 0.06 t of the opening's edge along its ray (and the scan's step).
            let back = 0;
            const th0 = Math.atan2(y, x);
            while (back < 0.2 && atRoof(bare, (Math.hypot(x, y) - back) * Math.cos(th0), (Math.hypot(x, y) - back) * Math.sin(th0)).cut === 0) back += 0.002;
            expect(back, `${x},${y}`).toBeLessThanOrEqual(0.06 + 0.01);
            rim++;
          }
          // (The centre point itself has no direction: its depth reads 0 there, a single fragment.)
          if (!inOpening || Math.hypot(x, y) < 0.005) continue;
          stubs++;
          // A stub: no deeper into the opening, along its ray, than 1.0 of the 0.2 extent (GH-1971; and the scan's step).
          const th = Math.atan2(y, x);
          let depth = 0;
          while (atRoof(bare, (Math.hypot(x, y) + depth) * Math.cos(th), (Math.hypot(x, y) + depth) * Math.sin(th)).cut === 1) depth += 0.002;
          expect(depth, `${x},${y}`).toBeLessThanOrEqual(1.0 * 0.2 + 0.01);
          // Bent: off its straight line by more than half a bar.
          const off = (c: number): number => Math.abs(c - Math.round(c / 0.07) * 0.07);
          if (Math.min(off(x), off(y)) > 0.016) bent++;
        } else if (inOpening) {
          expect(l.cut).toBe(1);
        }
      }
    }
    expect(stubs, 'stubs are left in the opening').toBeGreaterThan(30);
    expect(bent, 'some stubs bend away from their line').toBeGreaterThan(3);
    expect(rim, 'bar ends show at the broken rim').toBeGreaterThan(5);
    // About 45% of the bar lines survive: along each line inside a big opening, near its edge where a stub hardly bends.
    let kept = 0;
    let lines = 0;
    for (let seed = 0; seed < 10; seed++) {
      const m = roofOf(spec('cut', 0.6, 0.6, { rebar: true }), seed * 11 + 1);
      for (let i = -7; i <= 7; i++) {
        lines++;
        let on = false;
        // Midway between the cross bars (7.5 and 8.5 spacings), so only this line's own bar can answer.
        for (const y of [0.525, 0.595]) if (atRoof(m, i * 0.07, y).rebar === 1 || atRoof(m, i * 0.07, -y).rebar === 1) on = true;
        if (on) kept++;
      }
    }
    expect(kept / lines).toBeGreaterThan(0.25);
    expect(kept / lines).toBeLessThan(0.65);
    // None where the row says no rebar.
    const bare = roofOf({ ...roofHeavy, rebar: false }, 6);
    for (let x = -0.4; x <= 0.4; x += 0.01) for (let y = -0.4; y <= 0.4; y += 0.01) expect(atRoof(bare, x, y).rebar).toBe(0);
  });
  it('a tank breach keeps rubble on its sill (S77): 0.06 t of chunks above its lowest course\'s foot, kept, about half', () => {
    let rubble = 0;
    let cells = 0;
    for (let seed = 0; seed < 8; seed++) {
      const h = holeOf(spec('coursed', 0.13, 0.21), seed * 5 + 1);
      for (let x = -0.3; x <= 0.3; x += 0.004) for (let y = -0.3; y <= 0.3; y += 0.004) {
        const l = at(h, x, y);
        if (l.rubble === 1) {
          rubble++;
          expect(l.cut).toBe(0);
          // On the sill: the lowest course's foot is -0.24 for a 0.21 half-height in 0.08 courses.
          expect(y).toBeGreaterThanOrEqual(-0.24 - 1e-9);
          expect(y).toBeLessThan(-0.24 + 0.06);
        }
        if (y >= -0.24 && y < -0.18 && (l.cut === 1 || l.rubble === 1)) cells++;
      }
    }
    expect(rubble / cells).toBeGreaterThan(0.35);
    expect(rubble / cells).toBeLessThan(0.75);
    // Only a coursed breach heaps rubble.
    for (const shape of ['ragged', 'cut', 'bay'] as const) {
      const h = holeOf(spec(shape, 0.13, 0.21), 3);
      for (let x = -0.3; x <= 0.3; x += 0.01) for (let y = -0.3; y <= 0.3; y += 0.01) expect(at(h, x, y).rubble).toBe(0);
    }
  });
});

describe('every shape is seeded: same seed, same outline; another seed, another', { timeout: 60_000 }, () => {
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

describe('what a fragment is, against one hole: the plane and the depth', { timeout: 60_000 }, () => {
  const h = holeOf(spec('ragged', 0.3, 0.3), 11);
  it('cut at the centre, whole well outside', () => {
    expect(at(h, 0, 0).cut).toBe(1);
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
  it('a roof hole (axis up) has its plane flat: the long x of a bay runs along world z, over the seeds', () => {
    let alongZ = 0;
    let alongX = 0;
    for (let seed = 0; seed < 12; seed++) {
      const roof = addHole([], { c: [0, 0, 0], axis: [0, 1, 0], seed: seed * 7 + 3, spec: spec('bay', 0.8, 0.4) })[0];
      for (let r = 0; r <= 1.2; r += 0.01) {
        alongZ += holeAt(roof, [0, 0, r]).cut + holeAt(roof, [0, 0, -r]).cut;
        alongX += holeAt(roof, [r, 0, 0]).cut + holeAt(roof, [-r, 0, 0]).cut;
      }
    }
    expect(alongZ / alongX).toBeGreaterThan(1.4);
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

describe('GH-1971: the bars HANG into the void (S76) and read rust with a dark core (S81)', { timeout: 60_000 }, () => {
  // The camera's view across a roof hole's plane, per unit of depth (literals from VIEW_DIRECTION (0.6124, 0.5, 0.6124): plane x
  // is world z, plane y world x, so both 0.6124 / 0.5). A point z under the slab is SEEN 1.2247 z toward the camera's side.
  const VIEW = 0.6124 / 0.5;
  const heavy = spec('ragged', 0.2, 0.2, { spall: 0.33, soot: 0.5, crackCount: 6, crackReach: 2, rebar: true });
  /** The stub fragments of seeds 0..n-1 in the opening, by half: `far` (away from the camera) or `near`. */
  function stubs(n: number) {
    const out: { far: boolean; x: number; y: number; depth: number; core: number; h: Hole }[] = [];
    for (let seed = 0; seed < n; seed++) {
      const h = roofOf(heavy, seed * 17 + 6);
      const bare = roofOf({ ...heavy, rebar: false }, seed * 17 + 6);
      for (let x = -0.4; x <= 0.4; x += 0.003) for (let y = -0.4; y <= 0.4; y += 0.003) {
        const l = atRoof(h, x, y) as ReturnType<typeof atRoof> & { rebarCore?: number };
        if (l.rebar !== 1 || atRoof(bare, x, y).cut !== 1 || Math.hypot(x, y) < 0.005) continue;
        // How far in from the edge it reaches: out along its ray to the opening's edge (the S76 spec's measure).
        const th = Math.atan2(y, x);
        let depth = 0;
        while (depth < 0.5 && atRoof(bare, (Math.hypot(x, y) + depth) * Math.cos(th), (Math.hypot(x, y) + depth) * Math.sin(th)).cut === 1) depth += 0.002;
        out.push({ far: x * VIEW + y * VIEW < 0, x, y, depth, core: l.rebarCore ?? -1, h });
      }
    }
    return out;
  }

  /** The least-squares quadratic coefficient of `c(d)` (literal normal equations, so not the code under test). */
  function quadCoefficient(ds: number[], cs: number[]): number {
    let s1 = 0, s2 = 0, s3 = 0, s4 = 0, t0 = 0, t1 = 0, t2 = 0;
    const s0 = ds.length;
    ds.forEach((d, k) => {
      s1 += d; s2 += d * d; s3 += d ** 3; s4 += d ** 4; t0 += cs[k]; t1 += cs[k] * d; t2 += cs[k] * d * d;
    });
    const det = (m: number[][]): number =>
      m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    return det([[s0, s1, t0], [s1, s2, t1], [s2, s3, t2]]) / det([[s0, s1, s2], [s1, s2, s3], [s2, s3, s4]]);
  }

  it('a bar on the far half CURVES as it goes in (a sag, quadratic in depth), where a kink alone is straight', () => {
    // Follow each kept bar of the plane's x family in from the far edge of a big roof opening (the air strike's bay, and a big
    // ragged), its centre at every 0.002 t of depth, and fit c(d) = a0 + a1 d + a2 d^2. The kink is LINEAR in depth (it adds to
    // a1, either way); only the hang is quadratic: a2 = VIEW x HANG x h / len, 0.8-2.7 here, less where the edge is oblique or
    // its teeth jog the depth. Per bar the fit is noisy; the median over every bar is the measure.
    const a2: number[] = [];
    for (const [shape, hw, hh] of [['bay', 0.8, 0.55], ['ragged', 0.6, 0.6]] as const) {
      const big = spec(shape, hw, hh, { soot: 0.5, rebar: true });
      for (let seed = 0; seed < 20; seed++) {
        const h = roofOf(big, seed * 13 + 3);
        const bare = roofOf({ ...big, rebar: false }, seed * 13 + 3);
        for (let i = -6; i <= 2; i++) {
          const x0 = i * 0.07;
          let e = -1.6;
          while (atRoof(bare, x0, e).cut !== 1 && e < 0) e += 0.0005;
          if (atRoof(h, x0, e + 0.012).rebar !== 1) continue;
          let c = x0;
          const ds: number[] = [];
          const cs: number[] = [];
          for (let d = 0.012; d <= 0.14; d += 0.002) {
            const y = e + d;
            if (atRoof(h, c, y).rebar !== 1) {
              let found = false;
              for (let k = 1; k <= 8 && !found; k++) for (const sg of [-1, 1]) if (!found && atRoof(h, c + sg * k * 0.001, y).rebar === 1) {
                c += sg * k * 0.001;
                found = true;
              }
              if (!found) break;
            }
            let lo = c;
            let hi = c;
            while (atRoof(h, lo - 0.0005, y).rebar === 1 && c - lo < 0.06) lo -= 0.0005;
            while (atRoof(h, hi + 0.0005, y).rebar === 1 && hi - c < 0.06) hi += 0.0005;
            if (hi - lo > 0.03) continue; // a crossing bar
            c = (lo + hi) / 2;
            ds.push(d);
            cs.push(c);
          }
          if (ds.length >= 20 && ds[ds.length - 1] >= 0.1) a2.push(quadCoefficient(ds, cs));
        }
      }
    }
    expect(a2.length, 'tracked bars').toBeGreaterThan(30);
    const median = [...a2].sort((p, q) => p - q)[Math.floor(a2.length / 2)];
    // Falsify (HOLE_REBAR_HANG 0, as before GH-1971): the median reads about -0.05 (0.6 with the hang).
    expect(median, 'the median bar\'s sag').toBeGreaterThan(0.3);
  });

  it('a bar on the camera\'s half hangs under the slab out of sight: only its broken end shows, 0.3 of a far bar\'s reach', () => {
    const all = stubs(10);
    const near = all.filter((s) => !s.far);
    const far = all.filter((s) => s.far);
    expect(near.length).toBeGreaterThan(5);
    // Falsify (the near half drawn like the far, as before): near bars reach 0.75 of the 0.2 extent.
    const nearMax = Math.max(...near.map((s) => s.depth));
    expect(nearMax, 'the deepest near-half bar fragment').toBeLessThanOrEqual(0.3 * 0.2 + 0.006);
    expect(Math.max(...far.map((s) => s.depth)), 'a far bar reaches well past a near one').toBeGreaterThan(0.1);
  });

  it('a bar is rust with a dark core (S81): about half its fragments are core, the rest its rust edges', () => {
    const all = stubs(4);
    // Falsify (one tone, as before GH-1971): no core layer.
    const core = all.filter((s) => s.core === 1).length;
    const edge = all.filter((s) => s.core === 0).length;
    expect(core + edge).toBe(all.length);
    expect(core / all.length).toBeGreaterThan(0.3);
    expect(core / all.length).toBeLessThan(0.7);
  });
});

// GH-3031. A door cut stands with its foot on the ground, so the wall smear, which runs DOWN from the hole's centre, had no
// wall to run down and showed as a dark dome beside the opening (the lead's pictures of 23 Dec). The first cure, an even
// near-black band with a lip inside it, read as a drawn outline round a door (the manager, 23 Dec). A wall cut's soot is
// now soft patches on its edge, mostly low and at the corners, in streaks, in the halo's grey alone; and its rim is fresh
// stone only where a stone broke. Both charges' rows, as literals: the breach 0.167 x 0.317 t, the thrown charge
// 0.13 x 0.21 t, soot 0.3. Thresholds are literals set from a measurement of 40 seeds (in each test's comment).
describe('GH-3031: a wall cut\'s soot is soft uneven patches in streaks, and its rim is fresh stone only where a stone broke', { timeout: 240_000 }, () => {
  const ROWS: readonly (readonly [number, number])[] = [[0.167, 0.317], [0.13, 0.21]];
  const SEEDS = 40;
  const door = (hw: number, hh: number, seed: number): Hole => holeOf(spec('cut', hw, hh, { soot: 0.3 }), seed * 61 + 3);
  /** Distance outside the AUTHORED rectangle, tiles. */
  const outside = (hw: number, hh: number, x: number, y: number): number => Math.hypot(Math.max(Math.abs(x) - hw, 0), Math.max(Math.abs(y) - hh, 0));
  const mean = (v: readonly number[]): number => v.reduce((p, q) => p + q, 0) / v.length;
  /** The soot 0.05 t outside the rectangle (past every chip), up both jambs and across the head, with each sample's height. */
  const ring = (h: Hole, hw: number, hh: number): { y: number; soot: number }[] => {
    const out: { y: number; soot: number }[] = [];
    for (let y = -hh + 0.01; y <= hh; y += 0.01) for (const sx of [-1, 1]) out.push({ y, soot: at(h, sx * (hw + 0.05), y).soot });
    for (let x = -hw; x <= hw; x += 0.01) out.push({ y: hh + 0.03, soot: at(h, x, hh + 0.03).soot });
    return out;
  };

  it('never near black and never a line round it: the halo\'s grey at 0.75 at most, no core, no lip, on 40 seeds of both rows', () => {
    for (const [hw, hh] of ROWS) {
      let darkest = 0;
      for (let seed = 0; seed < SEEDS; seed++) {
        const h = door(hw, hh, seed);
        for (let x = -0.7; x <= 0.7; x += 0.0125) {
          for (let y = -hh; y <= 0.8; y += 0.0125) {
            const l = at(h, x, y);
            if (l.cut > 0.5) continue;
            expect(l.lip, `lip at (${x}, ${y}), seed ${seed}`).toBe(0);
            if (l.soot > 0) expect(l.core, `core at (${x}, ${y}), seed ${seed}`).toBe(0);
            darkest = Math.max(darkest, l.soot);
          }
        }
      }
      expect(darkest).toBeLessThanOrEqual(0.75);
      expect(darkest).toBeGreaterThan(0.6); // and it IS drawn: somewhere on these seeds the edge is at its darkest
    }
  });

  it('soft: no step anywhere (under 0.15 between fragments 0.005 t apart; the band stepped 0.75), nothing past 0.42 t, nothing past the early-out', () => {
    for (const [hw, hh] of ROWS) {
      let step = 0;
      let far = 0;
      for (let seed = 0; seed < 8; seed++) {
        const h = door(hw, hh, seed);
        const reach = holeReach(h);
        for (let i = -130; i <= 130; i++) {
          for (let j = 0; j <= 220; j++) {
            const x = i * 0.005;
            const y = -hh + j * 0.005;
            const l = at(h, x, y);
            if (l.cut > 0.5) continue;
            if (l.soot > 0) {
              far = Math.max(far, outside(hw, hh, x, y));
              expect(Math.hypot(x, y), `sooted at (${x}, ${y}), seed ${seed}`).toBeLessThan(reach);
            }
            for (const [dx, dy] of [[0.005, 0], [0, 0.005]]) {
              const n = at(h, x + dx, y + dy);
              if (n.cut < 0.5) step = Math.max(step, Math.abs(n.soot - l.soot));
            }
          }
        }
      }
      expect(step).toBeLessThan(0.15); // measured 0.078 and 0.099
      expect(step).toBeGreaterThan(0.01);
      expect(far).toBeLessThanOrEqual(0.42 + 0.005); // 1.4 x soot 0.3
      expect(far).toBeGreaterThan(0.25); // and a streak does run out
    }
  });

  it('uneven: about a quarter of the edge is clean, it is darker low than high, and darker at the corners than mid-edge', () => {
    for (const [hw, hh] of ROWS) {
      const clean: number[] = [];
      const low: number[] = [];
      const high: number[] = [];
      const corner: number[] = [];
      const mid: number[] = [];
      for (let seed = 0; seed < SEEDS; seed++) {
        const h = door(hw, hh, seed);
        const r = ring(h, hw, hh);
        clean.push(r.filter((p) => p.soot < 0.03).length / r.length);
        low.push(mean(r.filter((p) => p.y < 0).map((p) => p.soot)));
        high.push(mean(r.filter((p) => p.y >= 0).map((p) => p.soot)));
        corner.push(mean([at(h, -(hw + 0.05), hh + 0.03).soot, at(h, hw + 0.05, hh + 0.03).soot, at(h, -(hw + 0.05), -hh + 0.005).soot, at(h, hw + 0.05, -hh + 0.005).soot]));
        mid.push(mean([at(h, -(hw + 0.05), 0).soot, at(h, hw + 0.05, 0).soot, at(h, 0, hh + 0.03).soot]));
      }
      // Measured: clean 0.25 (0 to 0.85 by seed); low 0.23 against high 0.18; corners 0.25 against mid-edge 0.16.
      expect(mean(clean)).toBeGreaterThan(0.15);
      expect(mean(clean)).toBeLessThan(0.5);
      expect(mean(low)).toBeGreaterThan(mean(high) * 1.1);
      expect(mean(corner)).toBeGreaterThan(mean(mid) * 1.3);
      // Not a ring: on the average seed the edge's soot is well under half of its darkest.
      expect(mean(low.map((v, k) => (v + high[k]) / 2))).toBeLessThan(0.3);
    }
  });

  it('streaks, not a ring: the soot\'s reach differs by direction, its longest about twice its median', () => {
    for (const [hw, hh] of ROWS) {
      const ratio: number[] = [];
      for (let seed = 0; seed < SEEDS; seed++) {
        const h = door(hw, hh, seed);
        const reaches: number[] = [];
        for (let k = 0; k < 72; k++) {
          const a = (k / 72) * Math.PI * 2;
          if (Math.sin(a) < -0.2) continue;
          let r = 0;
          for (let d = 0.2; d < 0.9; d += 0.004) {
            const x = Math.cos(a) * d;
            const y = Math.sin(a) * d;
            if (y < -hh) break;
            const l = at(h, x, y);
            if (l.cut < 0.5 && l.soot > 0.02) r = Math.max(r, outside(hw, hh, x, y));
          }
          if (r > 0) reaches.push(r);
        }
        reaches.sort((p, q) => p - q);
        ratio.push(reaches.length > 0 ? reaches[reaches.length - 1] / reaches[Math.floor(reaches.length / 2)] : 0);
      }
      expect(mean(ratio)).toBeGreaterThan(1.6); // measured 2.1
      expect(Math.min(...ratio)).toBeGreaterThan(1.15); // measured 1.33: an even band is 1.0
    }
  });

  it('fresh stone only where a stone broke: about a fifth of the rim, on the courses the opening is widest at, never deep', () => {
    for (const [hw, hh] of ROWS) {
      const share: number[] = [];
      let jambSeeds = 0;
      let headSeeds = 0;
      for (let seed = 0; seed < SEEDS; seed++) {
        const h = door(hw, hh, seed);
        let fresh = 0;
        let total = 0;
        let jamb = 0;
        let head = 0;
        // One sample per course centre on each jamb (courses are 0.08 t), scanned across the chip's range.
        for (let j = Math.ceil(-hh / 0.08); (j + 0.5) * 0.08 < hh; j++) {
          const y = (j + 0.5) * 0.08;
          if (y < -hh) continue;
          for (const sx of [-1, 1]) {
            total++;
            let hit = false;
            for (let d = -0.04; d <= 0.09; d += 0.004) {
              const l = at(h, sx * (hw + d), y);
              if (l.cut < 0.5 && l.spall > 0.5) hit = true;
            }
            if (hit) {
              fresh++;
              jamb++;
              // Independent of the mark: that course's jamb stands at least 0.02 t outside the authored width.
              expect(at(h, sx * (hw + 0.02), y).cut, `seed ${seed}, course ${j}, side ${sx}`).toBe(1);
            }
          }
        }
        for (let x = -hw + 0.02; x < hw - 0.02; x += 0.008) {
          total++;
          let hit = false;
          for (let d = 0; d <= 0.06; d += 0.004) {
            const l = at(h, x, hh + d);
            if (l.cut < 0.5 && l.spall > 0.5) hit = true;
          }
          if (hit) {
            fresh++;
            head++;
          }
        }
        share.push(fresh / total);
        if (jamb > 0) jambSeeds++;
        if (head > 0) headSeeds++;
        for (let x = -0.4; x <= 0.4; x += 0.01) {
          for (let y = -hh; y <= hh + 0.2; y += 0.01) {
            const l = at(h, x, y);
            // 0.045 t deep, from an outline chipped up to 0.04 t past the rectangle (0.01 at the head).
            if (l.cut < 0.5 && l.spall > 0.5) expect(outside(hw, hh, x, y), `seed ${seed} at (${x}, ${y})`).toBeLessThan(0.045 + 0.04 + 0.001);
          }
        }
      }
      // Measured: 0.19 of the rim by this count, 0.5 on the fullest seed; on a jamb on 37 to 40 seeds, on the head on 21 to 27.
      expect(mean(share)).toBeGreaterThan(0.08);
      expect(mean(share)).toBeLessThan(0.35);
      expect(Math.max(...share)).toBeLessThan(0.6);
      expect(jambSeeds).toBeGreaterThanOrEqual(30);
      expect(headSeeds).toBeGreaterThanOrEqual(15);
      expect(headSeeds).toBeLessThan(SEEDS);
    }
  });

  it('these are the WALL cut\'s alone: a cut on a roof keeps its lip and its dark patch, and a wall hole of another shape its lip and its smear down', () => {
    let roofFar = 0;
    let roofLip = 0;
    let roofCore = 0;
    for (let seed = 0; seed < 20; seed++) {
      const h = roofOf(spec('cut', 0.1, 0.1, { soot: 1 }), seed * 97);
      for (let k = 0; k < 72; k++) {
        const th = (k / 72) * Math.PI * 2;
        const far = atRoof(h, 0.95 * Math.cos(th), 0.95 * Math.sin(th));
        if (far.soot > 0) roofFar++; // 0.95 from the centre is 0.8 outside a 0.1 cut: past a wall cut's 0.42 x soot
        if (atRoof(h, 0.125 * Math.cos(th), 0.125 * Math.sin(th)).lip > 0) roofLip++;
        roofCore = Math.max(roofCore, atRoof(h, 0.3 * Math.cos(th), 0.3 * Math.sin(th)).core);
      }
    }
    expect(roofFar).toBeGreaterThan(0);
    expect(roofLip).toBeGreaterThan(0);
    expect(roofCore).toBeGreaterThan(0);
    const pitted = holeOf(spec('pitted', 0.06, 0.06, { soot: 1 }), 3);
    let low = 0;
    for (let k = 0; k < 36; k++) if (at(pitted, 1.2 * Math.cos(-Math.PI * (k / 36)), 1.2 * Math.sin(-Math.PI * (k / 36))).soot > 0) low++;
    expect(low).toBeGreaterThan(0);
    const coursed = holeOf(spec('coursed', 0.3, 0.2, { soot: 0.3 }), 5);
    let lip = 0;
    for (let x = 0; x <= 0.5; x += 0.005) if (at(coursed, x, 0.04).lip > 0) lip++;
    expect(lip).toBeGreaterThan(0);
  });
});
