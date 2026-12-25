// GH-3103: the body stain's arithmetic on numbers against a literal transcription of the legacy GLSL (`blood.ts`, `GLSL`), which is the
// oracle: it takes only its literals, never the function under test.
import { describe, expect, it } from 'vitest';
import { NUMBER_OPS } from '../fog-ops';
import { BLOOD_BODY_DUSK_LIFT, BLOOD_DUSK_LIFT, BLOOD_STAIN_ROUGHNESS, bloodToneHexFor, bloodStainOps } from './blood-maths';

const ss = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

type V = [number, number, number];
/** The GLSL, line for line (`rlFi >= 0` is `active === 1`). */
function glsl(rest: V, wp: V, age0: number, fs: number, lie: number, active: number, c: V[], base: V): { rgb: V; k: number } {
  const age = Math.max(age0, 0);
  let k = 0;
  const d: V = [base[0], base[1], base[2]];
  if (active > 0.5) {
    const grow = ss(0, 5, age);
    const p: V = [rest[0] - wp[0], rest[1] - wp[1], rest[2] - wp[2]];
    const dy = lie > 0.5 || p[1] >= 0 ? p[1] : p[1] * 0.4;
    const dd = Math.hypot(p[0], dy, p[2]);
    const nz = Math.sin(p[0] * 41 + fs) * Math.sin(p[1] * 31 + fs * 1.7) * Math.sin(p[2] * 37 + fs * 2.3);
    const rad = 0.21 * mix(0.3, 1, grow) * (1 + 0.45 * nz);
    const mask = 1 - ss(rad * 0.55, rad, dd);
    const pl = Math.hypot(p[0], p[1], p[2]);
    const core = 1 - ss(0.035, 0.055, pl);
    const rim = 1 - ss(0.055, 0.095, pl);
    const toMid = ss(8, 30, age);
    const toDry = ss(30, 120, age);
    const rlIn = ss(0, 0.8, age);
    for (let ch = 0; ch < 3; ch++) {
      const stain = mix(mix(c[0][ch], c[1][ch], toMid), c[2][ch], toDry);
      const wet = mix(c[0][ch], c[1][ch], toMid * 0.5);
      d[ch] = mix(d[ch], stain, mask * 0.93 * rlIn);
      d[ch] = mix(d[ch], wet, rim * 0.95 * rlIn);
      d[ch] = mix(d[ch], c[2][ch] * 0.55, core * rlIn);
    }
    k = Math.max(mask, rim) * rlIn;
  }
  return { rgb: d, k };
}

function lcg(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 4294967296;
  };
}

describe('bloodStainOps on numbers', () => {
  const tones: V[] = [
    [0.27, 0.006, 0.005],
    [0.145, 0.007, 0.006],
    [0.07, 0.015, 0.006],
  ];
  it('equals the GLSL transcription on 600 seeded points (standing and lying, active and not, every age band)', () => {
    const r = lcg(3103);
    let stained = 0;
    let maxK = 0;
    for (let n = 0; n < 600; n++) {
      const wp: V = [r() * 0.4 - 0.2, 0.5 + r() * 0.5, r() * 0.2 - 0.1];
      // Points near the wound as well as far: the blot is a few centimetres to a quarter metre across.
      const near = n % 3 !== 0;
      const tiny = n % 4 === 1; // inside the core and rim (a few centimetres of the wound), which the wider scatter hardly reaches
      const rest: V = tiny
        ? [wp[0] + (r() - 0.5) * 0.1, wp[1] + (r() - 0.5) * 0.1, wp[2] + (r() - 0.5) * 0.1]
        : near ? [wp[0] + (r() - 0.5) * 0.4, wp[1] + (r() - 0.5) * 0.5, wp[2] + (r() - 0.5) * 0.4] : [r() - 0.5, r() * 1.8, r() - 0.5];
      const age = [-1, 0.1, 0.5, 2, 6, 20, 50, 130, 400][n % 9];
      const lie = n % 2;
      const active = n % 7 === 0 ? 0 : 1;
      const fs = r() * 50;
      const base: V = [r(), r(), r()];
      const want = glsl(rest, wp, age, fs, lie, active, tones, base);
      const got = bloodStainOps(NUMBER_OPS, { rest, wound: wp, age, seed: fs, lie, active, fresh: tones[0], mid: tones[1], dry: tones[2], rgb: base });
      for (let ch = 0; ch < 3; ch++) expect(got.rgb[ch], `n=${n} ch=${ch}`).toBeCloseTo(want.rgb[ch], 9);
      expect(got.k, `n=${n} k`).toBeCloseTo(want.k, 9);
      if (want.k > 0.5) stained++;
      maxK = Math.max(maxK, want.k);
      if (active === 0) {
        expect(got.k).toBe(0);
        expect(got.rgb).toEqual(base);
      }
    }
    // Anti-vacuity: a real share of the points are stained, and some are fully.
    expect(stained).toBeGreaterThan(40);
    expect(maxK).toBeGreaterThan(0.9);
  });
  it('is the literal 0.72 roughness the GLSL surface rule uses', () => {
    expect(BLOOD_STAIN_ROUGHNESS).toBe(0.72);
  });
});

describe('the blood ramp under dusk light (GH-3103, Old Mac\'s dusk pictures)', () => {
  const channels = (hex: string): V => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as V;
  const RAMP = { fresh: '#8E1210', mid: '#6A1511', dry: '#4A2012' } as const;
  const TONES = ['fresh', 'mid', 'dry'] as const;
  const dusk = (lift?: Readonly<Record<'fresh' | 'mid' | 'dry', number>>): V[] => TONES.map((t) => channels(bloodToneHexFor(RAMP[t], 'dusk', t, lift)));
  it('day and dawn keep every palette tone as it is, byte for byte', () => {
    for (const t of TONES) {
      expect(bloodToneHexFor(RAMP[t], 'day', t)).toBe(RAMP[t]);
      expect(bloodToneHexFor(RAMP[t], 'dawn', t)).toBe(RAMP[t]);
    }
  });
  it('the factors are the ones read off the pictures', () => {
    expect(BLOOD_DUSK_LIFT).toEqual({ fresh: 1.4, mid: 1.7, dry: 2.3 });
    expect(channels(bloodToneHexFor('#102030', 'dusk', 'dry'))).toEqual([37, 74, 110]);
  });
  it('a dusk pool never gets brighter as it ages: the lifted red falls fresh, drying, dry', () => {
    const [f, m, d] = dusk();
    expect(f[0]).toBeGreaterThan(m[0]);
    expect(m[0]).toBeGreaterThan(d[0]);
  });
  it('the earlier dry-only lift of 1.9 breaks that ordering (the check can fail)', () => {
    const [, m, d] = dusk({ fresh: 1, mid: 1, dry: 1.9 });
    expect(d[0]).toBeGreaterThan(m[0]);
  });
  it('red stays the largest channel of every dusk tone, at least twice green', () => {
    for (const [r, g, b] of dusk()) {
      expect(r).toBeGreaterThanOrEqual(2 * g);
      expect(g).toBeGreaterThanOrEqual(b);
      expect(r).toBeLessThan(255);
    }
  });
});

describe('the blood on a uniform under dusk light (GH-3103, the second round of Old Mac\'s dusk pictures)', () => {
  const channels = (hex: string): readonly [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as readonly [number, number, number];
  const RAMP = { fresh: '#8E1210', mid: '#6A1511', dry: '#4A2012' } as const;
  const TONES = ['fresh', 'mid', 'dry'] as const;
  const body = (lift: Readonly<Record<'fresh' | 'mid' | 'dry', number>>): (readonly [number, number, number])[] => TONES.map((t) => channels(bloodToneHexFor(RAMP[t], 'dusk', t, lift)));
  /** The rule: the stain is never brighter in red than fresh blood by DAY on the same cloth, and the dry tone reads brown, not orange. */
  const dayFreshRed = channels(RAMP.fresh)[0];
  it('the body\'s own factors start at 1.0: the cloth is lit by the same dusk sun', () => {
    expect(BLOOD_BODY_DUSK_LIFT).toEqual({ fresh: 1, mid: 1, dry: 1 });
  });
  it('no body tone is brighter in red than fresh blood by day, and the dry tone is brown (red at most 100), at the body\'s factors', () => {
    const tones = body(BLOOD_BODY_DUSK_LIFT);
    for (const [r] of tones) expect(r).toBeLessThanOrEqual(dayFreshRed);
    const [r, g, b] = tones[2] as readonly [number, number, number];
    expect(r).toBeLessThanOrEqual(100);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
  });
  it('the ground\'s shared factors FAIL that rule (today\'s: the dry tone is orange, red 170 against fresh-by-day 142)', () => {
    const tones = body(BLOOD_DUSK_LIFT);
    expect(tones[2]?.[0]).toBeGreaterThan(dayFreshRed);
    expect(tones[2]?.[0]).toBeGreaterThan(100);
  });
  it('the ground\'s own lift is untouched: the pool and the drops keep fresh 1.4, drying 1.7, dry 2.3', () => {
    expect(BLOOD_DUSK_LIFT).toEqual({ fresh: 1.4, mid: 1.7, dry: 2.3 });
  });
});
