/**
 * GH-1892: the crater's size order, its per-impact determinism and its elongation against the arrival
 * angle. Oracles are literals (the class means are `crater_c x reference_splash_tiles` worked by hand
 * from data/vfx/munitions.json), never the module's own helpers.
 */
import { describe, expect, it } from 'vitest';
import { craterAspect, craterRadiusBounds, craterShape, ejectaFan, type CraterImpact } from './crater-shape';
import { ejectaAlpha } from './decal-maths';
import { munitionCraterTiles, munitionRow, type MunitionClassId } from './munitions';

/** Smallest charge to largest (kg TNT: grenade 0.24, 82 mm 0.40, RPG-7 1.17, 155 mm 6.86, Mk 82 91). */
const LADDER: readonly MunitionClassId[] = ['grenade', 'mortar', 'direct_he', 'heavy_artillery', 'air_strike'];
/** The hand-worked means, tiles: 0.25 x 1.2, 0.25 x 2.0, 0.42 x 1.3, 0.4 x 2.4, 0.9 x 2.0. */
const MEANS: Readonly<Record<string, number>> = { grenade: 0.3, mortar: 0.5, direct_he: 0.546, heavy_artillery: 0.96, air_strike: 1.8 };

const impact = (cls: MunitionClassId, over: Partial<CraterImpact> = {}): CraterImpact => ({
  cls, x: 12.25, y: 30.5, bearingRad: 0.3, elevationDeg: 60, salt: 4242, ...over,
});

describe('GH-1892: crater size keeps the order of the charge', () => {
  it('each class mean is the table number, and the means rise with the charge', () => {
    for (const c of LADDER) expect(munitionCraterTiles(munitionRow(c)), c).toBeCloseTo(MEANS[c], 9);
    for (let i = 1; i < LADDER.length; i++) {
      const lo = munitionCraterTiles(munitionRow(LADDER[i - 1]));
      const hi = munitionCraterTiles(munitionRow(LADDER[i]));
      expect(hi, `${LADDER[i]} mean over ${LADDER[i - 1]}`).toBeGreaterThan(lo);
    }
  });

  it('each class states its spread (the lead: soil, burial and fuze depth vary a crater), as the table says', () => {
    const SPREAD: Readonly<Record<string, number>> = { grenade: 0.2, mortar: 0.2, direct_he: 0.15, heavy_artillery: 0.25, air_strike: 0.2 };
    for (const c of LADDER) {
      const b = craterRadiusBounds(munitionRow(c));
      expect(b.min, `${c} min`).toBeCloseTo(MEANS[c] * (1 - SPREAD[c]), 9);
      expect(b.max, `${c} max`).toBeCloseTo(MEANS[c] * (1 + SPREAD[c]), 9);
    }
  });

  it('the spread bounds keep the order too: neither the smallest nor the largest of a bigger class is smaller', () => {
    for (let i = 1; i < LADDER.length; i++) {
      const a = craterRadiusBounds(munitionRow(LADDER[i - 1]));
      const b = craterRadiusBounds(munitionRow(LADDER[i]));
      expect(b.min, `${LADDER[i]} min`).toBeGreaterThan(a.min);
      expect(b.max, `${LADDER[i]} max`).toBeGreaterThan(a.max);
    }
    // the lead's sentence: a bomb's crater is bigger than a shell's, every bomb over every shell
    expect(craterRadiusBounds(munitionRow('air_strike')).min).toBeGreaterThan(craterRadiusBounds(munitionRow('heavy_artillery')).max);
  });

  it('every impact draws inside its class bounds, and the impacts average to the class mean', () => {
    for (const c of LADDER) {
      const { min, max } = craterRadiusBounds(munitionRow(c));
      let sum = 0;
      const n = 2000;
      for (let k = 0; k < n; k++) {
        const r = craterShape(impact(c, { x: 3 + (k % 40) * 0.37, y: 5 + Math.floor(k / 40) * 0.41, salt: k }), munitionRow(c)).radius;
        expect(r).toBeGreaterThanOrEqual(min - 1e-12);
        expect(r).toBeLessThanOrEqual(max + 1e-12);
        sum += r;
      }
      expect(sum / n, `${c} sample mean`).toBeCloseTo(MEANS[c], 1);
    }
  });
});

describe('GH-1892: a crater is the impact\'s own, and the same impact draws the same crater', () => {
  it('the same impact twice gives the same shape, bit for bit', () => {
    const row = munitionRow('heavy_artillery');
    expect(craterShape(impact('heavy_artillery'), row)).toEqual(craterShape(impact('heavy_artillery'), row));
  });

  it('a changed salt, position or class changes the crater', () => {
    const row = munitionRow('heavy_artillery');
    const base = craterShape(impact('heavy_artillery'), row);
    for (const over of [{ salt: 4243 }, { x: 12.25 + 1 / 32 }, { y: 30.5 - 1 / 32 }]) {
      const other = craterShape(impact('heavy_artillery', over), row);
      expect(other.crater.seed, JSON.stringify(over)).not.toBe(base.crater.seed);
      expect(other.radius, JSON.stringify(over)).not.toBe(base.radius);
    }
    const asMortar = craterShape(impact('mortar'), row);
    expect(asMortar.crater.seed).not.toBe(base.crater.seed);
  });

  it('the seeds of many impacts spread over [0, 1) (no constant seed)', () => {
    const row = munitionRow('mortar');
    const seeds = new Set<number>();
    for (let k = 0; k < 200; k++) seeds.add(Math.floor(craterShape(impact('mortar', { salt: k }), row).crater.seed * 10));
    expect(seeds.size).toBe(10);
  });
});

describe('GH-1892: elongation rises as the impact angle falls', () => {
  it('a constructed steep and shallow pair: the shallow hit is long with a downrange fan, the steep one near round with a ring', () => {
    const row = munitionRow('heavy_artillery');
    const steep = craterShape(impact('heavy_artillery', { elevationDeg: 80 }), row);
    const shallow = craterShape(impact('heavy_artillery', { elevationDeg: 6 }), row);
    expect(steep.aspect).toBeLessThan(1.07);
    expect(shallow.aspect).toBeGreaterThan(1.65);
    expect(steep.fan).toBe(0);
    expect(shallow.fan).toBe(1);
    // the long axis is the line of fire: the decal's length runs along the round's bearing
    expect(shallow.crater.halfLength).toBeGreaterThan(shallow.crater.halfWidth);
    expect(Math.abs(shallow.crater.facingRad - 0.3)).toBeLessThanOrEqual(0.08);
    // the stretch keeps the area: length x width = r^2
    expect(shallow.crater.halfLength * shallow.crater.halfWidth).toBeCloseTo(shallow.radius * shallow.radius, 9);
    // the shallow crater sits downrange of the impact point, the steep one on it
    expect(shallow.crater.x - 12.25).toBeGreaterThan(0);
    expect(steep.crater.x).toBeCloseTo(12.25, 12);
  });

  it('the stretch and the fan never fall as the angle rises from grazing to vertical', () => {
    let aPrev = Infinity;
    let fPrev = Infinity;
    for (let deg = 0; deg <= 90; deg += 1) {
      const a = craterAspect(deg);
      const f = ejectaFan(deg);
      expect(a, `${deg} deg`).toBeLessThanOrEqual(aPrev);
      expect(f, `${deg} deg`).toBeLessThanOrEqual(fPrev);
      aPrev = a;
      fPrev = f;
    }
    expect(craterAspect(0)).toBeCloseTo(1.75, 12);
    expect(craterAspect(90)).toBe(1);
    expect(craterAspect(10)).toBeGreaterThan(craterAspect(40));
  });

  it('the blanket: a fan throws the earth downrange and clears uprange, a ring throws it all round', () => {
    // offset units of the ejecta stamp (the crater rim at 0.5); s runs downrange
    const at = (s: number, t: number, fan: number): number => {
      let sum = 0;
      for (let k = 0; k < 64; k++) {
        const th = Math.atan2(t, s) + ((k - 32) / 64) * 0.6; // average over the rays
        const r = Math.hypot(s, t);
        sum += ejectaAlpha(r * Math.cos(th), r * Math.sin(th), 0.37, fan);
      }
      return sum / 64;
    };
    expect(at(0.7, 0, 1)).toBeGreaterThan(0.05);
    expect(at(-0.7, 0, 1)).toBe(0); // beyond the pulled-in uprange reach: nothing
    expect(at(-0.7, 0, 0)).toBeGreaterThan(0.05);
    // a ring's two sides are the same order of thick (the rays and the outline make them unequal)
    const ratio = at(-0.7, 0, 0) / at(0.7, 0, 0);
    expect(ratio).toBeGreaterThan(0.4);
    expect(ratio).toBeLessThan(2.5);
    // no blanket inside the crater
    expect(ejectaAlpha(0.1, 0.1, 0.37, 0)).toBe(0);
  });
});
