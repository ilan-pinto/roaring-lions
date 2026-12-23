/**
 * GH-1197 P2: the closed-form debris flight. Oracles are the design's literals (§3, the 155 table) or the
 * plan's own physics restated independently (a parabola's apex is v^2 / 2g), never `debris-flight.ts`'s helpers.
 */
import { describe, expect, it } from 'vitest';
import {
  DEBRIS_FADE_MS,
  DEBRIS_FADE_START_MS,
  debrisFadeAt,
  debrisPositionAt,
  debrisSpinAt,
  debrisThrowFor,
  planDebris,
  planWallDebris,
  restingPlan,
  type DebrisPlan,
} from './debris-flight';

const flat = (): number => 0;
const slope = (x: number, z: number): number => 0.1 * x - 0.05 * z;
/** The 155's row at its own splash: 36 clods + 18 chunks, thrown 2.4 t, apex 3.0 t (the design's 155 table). */
const T155 = debrisThrowFor({ clods: 36, chunks: 18, throw_tiles: 2.4, apex_tiles: 3.0 }, 2.4, 2.4);

function all(x: number, z: number, ground: (x: number, z: number) => number = flat): DebrisPlan[] {
  const out: DebrisPlan[] = [];
  for (let k = 0; k < T155.clods + T155.chunks; k++) out.push(planDebris(x, ground(x, z), z, k, k < T155.clods, T155, ground));
  return out;
}

describe('the class row scales by (S / ref)^2', () => {
  it('the 155 throws 36 clods and 18 chunks; a DPICM bomblet about 4 clods; the Grad more', () => {
    expect(T155).toEqual({ clods: 36, chunks: 18, throwTiles: 2.4, apexTiles: 3 });
    expect(debrisThrowFor({ clods: 8, chunks: 0, throw_tiles: 1.2, apex_tiles: 0.6 }, 0.8, 1.2).clods).toBe(4);
    const grad = debrisThrowFor({ clods: 36, chunks: 18, throw_tiles: 2.4, apex_tiles: 3.0 }, 3, 2.4);
    expect(grad.clods).toBe(56);
    expect(grad.throwTiles).toBeCloseTo(3, 9);
  });
});

describe('the rest pose is closed-form and reproducible', () => {
  it('the same landing plans every piece bit-identically, whatever was planned before it', () => {
    const a = all(12.3, 7.9, slope);
    all(3, 3); // an unrelated landing between the two captures
    const b = all(12.3, 7.9, slope);
    expect(b).toEqual(a);
  });

  it('flies continuously through both touchdowns and comes to rest exactly at the rest pose', () => {
    for (const p of all(10, 10, slope)) {
      const near = (u: number[], v: number[]): void => u.forEach((c, i) => expect(Math.abs(c - v[i])).toBeLessThan(1e-6));
      near(debrisPositionAt(p, p.t1 - 1e-6), debrisPositionAt(p, p.t1));
      near(debrisPositionAt(p, p.t2 - 1e-6), debrisPositionAt(p, p.t2));
      near(debrisPositionAt(p, p.t3 - 1e-6), [...p.rest]);
      expect(debrisPositionAt(p, p.t3 + 60_000)).toEqual([...p.rest]);
      expect(debrisSpinAt(p, p.t2)).toBe(0);
    }
  });

  it('climbs no higher than the apex, and comes to rest within the throw (2.4 t), bounce and slide included', () => {
    for (const p of all(0, 0)) {
      const apex = (p.v0[1] * p.v0[1]) / (2 * 9.8);
      expect(apex).toBeLessThanOrEqual(3.0 + 1e-9);
      // The design: the 155's "54 pieces at rest within 2.4 t" -- the bounce and the slide included.
      const d = Math.hypot(p.rest[0], p.rest[2]);
      expect(d).toBeLessThanOrEqual(2.4 + 1e-9);
      expect(Math.hypot(p.p1[0], p.p1[2])).toBeLessThanOrEqual(2.4 + 1e-9);
    }
  });

  it('a 155 flies about 1.5 s at most (2.4 t at a 3.0 t apex, the design)', () => {
    const longest = Math.max(...all(0, 0).map((p) => p.t1));
    expect(longest).toBeGreaterThan(1200);
    expect(longest).toBeLessThan(1700);
  });
});

describe('the caps that keep the fight visible (the design §3)', () => {
  it('no piece is larger than 0.35 t, and none at rest stands taller than 0.12 t', () => {
    for (const p of all(5, 5, slope)) {
      expect(p.size).toBeLessThanOrEqual(0.35);
      expect(p.size * 0.34).toBeLessThanOrEqual(0.12);
    }
  });

  it('rests ON the ground the renderer draws: half its height above it, never under it', () => {
    for (const p of all(5, 5, slope)) {
      const half = (p.size * 0.34) / 2;
      expect(p.rest[1] - slope(p.rest[0], p.rest[2])).toBeCloseTo(half, 9);
      // The first touchdown is solved onto the slope in four fixed steps: within a ten-thousandth.
      expect(Math.abs(p.p1[1] - slope(p.p1[0], p.p1[2]) - half)).toBeLessThan(1e-4);
    }
  });
});

describe('a catch-up places the debris at rest', () => {
  it('a resting plan is at its rest pose from its first frame, with no spin', () => {
    const p = restingPlan(all(4, 4)[0]);
    expect(debrisPositionAt(p, 0)).toEqual([...p.rest]);
    expect(debrisSpinAt(p, 0)).toBe(0);
  });
});

describe('settled debris fades into the ground at 90 s, on the sim clock', () => {
  it('whole until 90 s, gone by 91.5 s', () => {
    expect(debrisFadeAt(0)).toBe(1);
    expect(debrisFadeAt(89_999)).toBe(1);
    expect(DEBRIS_FADE_START_MS).toBe(90_000);
    expect(DEBRIS_FADE_MS).toBe(1_500);
    expect(debrisFadeAt(90_750)).toBeCloseTo(0.5, 9);
    expect(debrisFadeAt(91_500)).toBe(0);
  });
});

describe('a wall hit throws its masonry outward from the first frame, never as a stack (GH-3088, the Metal pictures)', () => {
  // The tank's row at its own splash (munitions.json `tank_gun`): 12 clods + 4 chunks thrown 1.4 t, apex 1.8 t; the hit is on a
  // face whose normal is +x, at 1.5 high, so the group's spread ALONG the wall is z and its height is y.
  const T120 = debrisThrowFor({ clods: 12, chunks: 4, throw_tiles: 1.4, apex_tiles: 1.8 }, 1.0, 1.0);
  const HIT = { x: 22.05, y: 1.5, z: 10 };
  const wall = (n: number): DebrisPlan[] => Array.from({ length: n }, (_, k) => planWallDebris(HIT.x, HIT.y, HIT.z, 40 * 64 + k, k < 12, 0, 1, flat));
  const spread = (plans: DebrisPlan[], ms: number): { along: number; out: number; height: number } => {
    const at = plans.map((p) => debrisPositionAt(p, ms));
    const range = (i: number): number => Math.max(...at.map((q) => q[i])) - Math.min(...at.map((q) => q[i]));
    return { along: range(2), out: range(0), height: range(1) };
  };

  it('at 0.2 s the group is wider along the wall than it is tall; the old throw (a steep lob over its range) was the other way round', () => {
    const now = spread(wall(22), 200);
    expect(now.along).toBeGreaterThan(now.height);
    const old: DebrisPlan[] = [];
    for (let k = 0; k < 22; k++) old.push(planDebris(HIT.x, HIT.y, HIT.z, 40 * 64 + k, k < 12, T120, flat, { dirRad: 0, spreadRad: (35 * Math.PI) / 180 }));
    const before = spread(old, 200);
    expect(before.along).toBeLessThan(before.height);
  });

  it('over 64 different hits the group is wider than tall at 0.2 s in the median (1.2 x) and never the column it was (every hit at least 0.9 x)', () => {
    const ratios: number[] = [];
    for (let hit = 0; hit < 64; hit++) {
      const plans = Array.from({ length: 22 }, (_, k) => planWallDebris(HIT.x, HIT.y, HIT.z, hit * 64 + k, k < 12, 0, 1, flat));
      const g = spread(plans, 200);
      ratios.push(g.along / g.height);
    }
    ratios.sort((x, y) => x - y);
    expect(ratios[32]).toBeGreaterThan(1.2);
    expect(ratios[0]).toBeGreaterThan(0.9);
  });

  it('every piece leaves AWAY from the wall at once: a horizontal speed along the normal, inside a 76 degree cone', () => {
    const cone = (38 * Math.PI) / 180;
    for (const p of wall(64)) {
      const [vx, vy, vz] = p.v0;
      expect(vx).toBeGreaterThan(0);
      expect(Math.abs(Math.atan2(vz, vx))).toBeLessThanOrEqual(cone + 1e-9);
      // At 0.05 s it is already off the wall, and no piece is going mostly up (elevation at most 60 degrees).
      expect(debrisPositionAt(p, 50)[0]).toBeGreaterThan(HIT.x);
      expect(Math.atan2(vy, Math.hypot(vx, vz))).toBeLessThanOrEqual((60 * Math.PI) / 180 + 1e-9);
    }
  });

  it('the first direction is spread: at 0.1 s the pieces already span 0.65 tile along the wall (they left as one clump before), and come from across the hole, not from one point', () => {
    const plans = wall(22);
    expect(spread(plans, 100).along).toBeGreaterThan(0.65);
    // Launch points across the 0.45 x 0.3 patch, never all one point.
    const zs = plans.map((p) => p.p0[2]);
    const ys = plans.map((p) => p.p0[1]);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(0.3);
    expect(Math.max(...zs) - Math.min(...zs)).toBeLessThanOrEqual(0.45 + 1e-9);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.18);
    // A burst a third the size comes from a third of the patch.
    const small = Array.from({ length: 22 }, (_, k) => planWallDebris(HIT.x, HIT.y, HIT.z, 40 * 64 + k, k < 12, 0, 0.3, flat));
    expect(Math.max(...small.map((p) => p.p0[2])) - Math.min(...small.map((p) => p.p0[2]))).toBeLessThanOrEqual(0.45 * 0.3 + 1e-9);
  });

  it('elevation: most pieces between -10 and +35 degrees, a few higher; 3 to 12 m/s (a tile is 3 m) for a piece not climbing, slower the steeper it goes', () => {
    const plans = wall(400);
    const elev = plans.map((p) => (Math.atan2(p.v0[1], Math.hypot(p.v0[0], p.v0[2])) * 180) / Math.PI);
    const speed = plans.map((p) => Math.hypot(...p.v0) * 3);
    const inBand = elev.filter((e) => e >= -10 - 1e-9 && e <= 35 + 1e-9).length / plans.length;
    expect(inBand).toBeGreaterThan(0.78);
    expect(inBand).toBeLessThan(0.92);
    expect(Math.min(...elev)).toBeGreaterThanOrEqual(-10 - 1e-9);
    expect(Math.max(...elev)).toBeGreaterThan(50);
    expect(Math.max(...speed)).toBeLessThanOrEqual(12 + 1e-9);
    expect(Math.max(...speed) - Math.min(...speed)).toBeGreaterThan(6);
    // Level pieces (not climbing) keep the whole 3 to 12; the steepest give up at most 60% of it.
    for (let i = 0; i < plans.length; i++) if (elev[i] <= 0) expect(speed[i]).toBeGreaterThanOrEqual(3 - 1e-9);
    expect(Math.min(...speed)).toBeGreaterThanOrEqual(3 * 0.4 - 1e-9);
  });

  it('a smaller burst throws slower (the 30 mm at its step scale), and it still rests on the ground it drew', () => {
    const slow = planWallDebris(HIT.x, HIT.y, HIT.z, 7, false, 0, 0.28, flat);
    const fast = planWallDebris(HIT.x, HIT.y, HIT.z, 7, false, 0, 1, flat);
    expect(Math.hypot(...slow.v0)).toBeCloseTo(0.28 * Math.hypot(...fast.v0), 9);
    for (const p of wall(32)) expect(p.rest[1]).toBeCloseTo(p.size * 0.34 / 2, 9);
  });

  it('is a pure function of its inputs', () => {
    expect(planWallDebris(1, 2, 3, 4, true, 0.5, 1, flat)).toEqual(planWallDebris(1, 2, 3, 4, true, 0.5, 1, flat));
  });
});
