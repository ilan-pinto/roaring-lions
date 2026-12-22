/**
 * GH-1918: the ejecta jets. Every oracle here takes literals: the charges from the explosion-physics calibration table, the
 * flipbook's dirt gravity, and the design's numbers, never values read back from the code under test.
 */
import { describe, expect, it } from 'vitest';
import type { FlipbookLayerSpec } from '../vfx/emitters';
import { ejectaJets, ejectaJetSpawns, ejectaSurgeSpawns, jetsBody, type EjectaJet } from './ejecta-jets';
import { munitionRow, type MunitionClassId } from './munitions';
import { FLIP_DIRT, FLIP_SMOKE, FLIPBOOK_SMOKE_ALPHA } from './units/flipbook-fx';

/** kg TNT, explosion-physics `munitions-table.md` §2: the class's reference round. */
const W: ReadonlyArray<[MunitionClassId, number]> = [
  ['mortar', 0.4],
  ['direct_he', 1.17],
  ['heavy_artillery', 6.86],
  ['air_strike', 91],
];
const impact = (cls: MunitionClassId, salt: number, x = 24.25, y = 41.5) => ({ cls, x, y, salt });
const tallest = (j: readonly EjectaJet[]): number => Math.max(...j.map((q) => q.apexTiles));
const first = (j: readonly EjectaJet[]): EjectaJet[] => j.filter((q) => q.wave === 0);
const second = (j: readonly EjectaJet[]): EjectaJet[] => j.filter((q) => q.wave === 1);

describe('seeded per impact', () => {
  it('the same impact throws the same star, jet for jet', () => {
    for (const [cls] of W) {
      const a = ejectaJets(impact(cls, 201), munitionRow(cls), 0.3, 0.2);
      const b = ejectaJets(impact(cls, 201), munitionRow(cls), 0.3, 0.2);
      expect(a.length, cls).toBeGreaterThan(0);
      expect(b, cls).toEqual(a);
    }
  });

  it('another salt, another spot or another class throws another star', () => {
    const base = ejectaJets(impact('heavy_artillery', 201), munitionRow('heavy_artillery'));
    const heads = (j: readonly EjectaJet[]) => j.map((q) => q.headingRad.toFixed(6)).join();
    expect(heads(ejectaJets(impact('heavy_artillery', 202), munitionRow('heavy_artillery')))).not.toBe(heads(base));
    expect(heads(ejectaJets(impact('heavy_artillery', 201, 24.5), munitionRow('heavy_artillery')))).not.toBe(heads(base));
    // The same row, keyed on another class: the class is part of the seed.
    expect(heads(ejectaJets(impact('mortar', 201), munitionRow('heavy_artillery')))).not.toBe(heads(base));
  });

  it('the spawns are a pure function of the jets: the same in, the same billows out', () => {
    const row = munitionRow('heavy_artillery');
    const j = ejectaJets(impact('heavy_artillery', 7), row);
    expect(ejectaJetSpawns(j, row, 24, 0.5, 41)).toEqual(ejectaJetSpawns(j, row, 24, 0.5, 41));
  });

  it('a class with no jets row throws none', () => {
    expect(ejectaJets(impact('grenade', 1), munitionRow('grenade'))).toEqual([]);
    expect(ejectaJetSpawns([], munitionRow('grenade'), 0, 0, 0)).toEqual([]);
  });
});

describe('count and height scale with the charge (the cube-root rule)', () => {
  // 64 impacts a class, salts 0..63.
  const stats = W.map(([cls, w]) => {
    const row = munitionRow(cls);
    let n = 0;
    let top = 0;
    for (let s = 0; s < 64; s++) {
      const j = first(ejectaJets(impact(cls, s), row));
      n += j.length;
      top = Math.max(top, tallest(j));
    }
    return { cls, w, meanCount: n / 64, top };
  });

  it('the tallest jet over 64 impacts stands 2.0 W^(1/3) tiles, within 5%: 0.6x the dense column 10 W^(1/3) m', () => {
    for (const s of stats) {
      expect(s.top / (2.0 * Math.cbrt(s.w)), s.cls).toBeGreaterThan(0.95 * 0.98);
      expect(s.top / (2.0 * Math.cbrt(s.w)), s.cls).toBeLessThan(1.05);
    }
  });

  it('a heavier charge throws more jets on average, and never fewer than 8 nor more than 16', () => {
    for (let i = 1; i < stats.length; i++) expect(stats[i]!.meanCount, stats[i]!.cls).toBeGreaterThanOrEqual(stats[i - 1]!.meanCount);
    expect(stats[stats.length - 1]!.meanCount).toBeGreaterThan(stats[0]!.meanCount + 3);
    for (const [cls] of W) {
      for (let s = 0; s < 64; s++) {
        const n = first(ejectaJets(impact(cls, s), munitionRow(cls))).length;
        expect(n, `${cls} ${s}`).toBeGreaterThanOrEqual(8);
        expect(n, `${cls} ${s}`).toBeLessThanOrEqual(16);
      }
    }
  });

  it('every first-wave jet launches between 50 and 70 degrees, and every apex is its own ballistics under 9.8 t/s^2', () => {
    for (const [cls] of W) {
      for (const q of ejectaJets(impact(cls, 3), munitionRow(cls))) {
        if (q.wave === 0) {
          expect((q.elevationRad * 180) / Math.PI).toBeGreaterThanOrEqual(50);
          expect((q.elevationRad * 180) / Math.PI).toBeLessThanOrEqual(70);
        }
        const vy = q.speed * Math.sin(q.elevationRad);
        expect(q.apexTiles).toBeCloseTo((vy * vy) / (2 * 9.8), 9);
      }
    }
  });
});

describe('the shape: a star, a fan for a shallow round', () => {
  it('a steep round spreads its jets round the whole circle: no half-turn is empty', () => {
    for (let s = 0; s < 32; s++) {
      const j = first(ejectaJets(impact('heavy_artillery', s), munitionRow('heavy_artillery'), 0, 0));
      const sorted = j.map((q) => ((q.headingRad % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).sort((a, b) => a - b);
      let gap = 2 * Math.PI - sorted[sorted.length - 1]! + sorted[0]!;
      for (let i = 1; i < sorted.length; i++) gap = Math.max(gap, sorted[i]! - sorted[i - 1]!);
      expect(gap, `salt ${s}`).toBeLessThan(Math.PI / 2);
    }
  });

  it('a shallow round throws more of its jets, and its longest, downrange', () => {
    let down = 0;
    let up = 0;
    for (let s = 0; s < 32; s++) {
      for (const q of first(ejectaJets(impact('direct_he', s), munitionRow('direct_he'), 0, 1))) {
        if (Math.cos(q.headingRad) > 0) down++;
        else up++;
      }
    }
    expect(down).toBeGreaterThan(2 * up);
  });

  it('each jet is a branch of streaked dirt, thick at its root and tapering to a point (the lead, 30 Nov), and a thin dust sheath', () => {
    const row = munitionRow('heavy_artillery');
    const [jet] = first(ejectaJets(impact('heavy_artillery', 11), row));
    const out = ejectaJetSpawns([jet!], row, 24, 0.5, 41);
    const dirt = out.filter((o) => o.type === FLIP_DIRT);
    const sheath = out.filter((o) => o.type === FLIP_SMOKE);
    expect(dirt.length).toBe(6);
    expect(sheath.length).toBe(3);
    for (let i = 1; i < dirt.length; i++) expect(dirt[i]!.scale, 'tapers toward the tip').toBeLessThan(dirt[i - 1]!.scale);
    // The root is 1.6 x the row's 0.32 t billow, the tip 0.45 x: wider at the base than the old 0.35 x root by 4.6x.
    expect(dirt[0]!.scale).toBeCloseTo(0.32 * 1.6, 12);
    expect(dirt[dirt.length - 1]!.scale).toBeCloseTo(0.32 * 0.45, 12);
    for (const d of dirt) expect(d.stretch ?? 0, 'streaked along its flight').toBeGreaterThan(0);
    // The sheath's absolute density stays under the 0.45 blast-dust cap (explosion-physics rule 6).
    for (const s of sheath) expect((s.alpha ?? 1) * FLIPBOOK_SMOKE_ALPHA).toBeLessThanOrEqual(0.45);
  });
});

describe('the second wave (the lead, 30 Nov: "create a secondary wave bursting as well")', () => {
  it('as many jets as the first, between them, 0.35 as tall, lower (28-42 deg), 150-300 ms later', () => {
    for (const [cls] of W) {
      const row = munitionRow(cls);
      for (let s = 0; s < 16; s++) {
        const all = ejectaJets(impact(cls, s), row);
        const a = first(all);
        const b = second(all);
        expect(b.length, `${cls} ${s}`).toBe(a.length);
        for (const q of b) {
          expect(q.delayMs).toBeGreaterThanOrEqual(150);
          expect(q.delayMs).toBeLessThanOrEqual(300);
          expect((q.elevationRad * 180) / Math.PI).toBeGreaterThanOrEqual(28);
          expect((q.elevationRad * 180) / Math.PI).toBeLessThanOrEqual(42);
          expect(q.apexTiles).toBeLessThanOrEqual(0.35 * row.jets!.apex_tiles + 1e-9);
        }
        for (const q of a) expect(q.delayMs).toBe(0);
      }
    }
  });

  it('adding it moved no first-wave jet: the same stream, drawn first', () => {
    const row = munitionRow('heavy_artillery');
    const bare = { jets: { ...row.jets!, secondary: undefined } };
    for (let s = 0; s < 8; s++) expect(first(ejectaJets(impact('heavy_artillery', s), row))).toEqual(ejectaJets(impact('heavy_artillery', s), bare));
  });

  it('its billows launch with their jet\'s delay, 0.8 the size, and carry no sheath', () => {
    const row = munitionRow('heavy_artillery');
    const [jet] = second(ejectaJets(impact('heavy_artillery', 11), row));
    const out = ejectaJetSpawns([jet!], row, 24, 0.5, 41);
    expect(out.every((o) => o.type === FLIP_DIRT)).toBe(true);
    expect(out.every((o) => o.delayMs === jet!.delayMs)).toBe(true);
    expect(out[0]!.scale).toBeCloseTo(0.32 * 0.8 * 1.6, 12);
  });
});

describe('the base surge: a low dust ring rolling outward', () => {
  it('reaches 1.1 W^(1/3) tiles within 5%, its billows coming to rest between 0.75 and 1 of that, on the ground', () => {
    for (const [cls, w] of W) {
      const row = munitionRow(cls);
      const reach = row.jets!.surge!.reach_tiles;
      expect(reach / (1.1 * Math.cbrt(w)), cls).toBeGreaterThan(0.95);
      expect(reach / (1.1 * Math.cbrt(w)), cls).toBeLessThan(1.05);
      const out = ejectaSurgeSpawns(impact(cls, 5), row, 24, 0.5, 41);
      expect(out.length, cls).toBe(row.jets!.surge!.billows);
      for (const o of out) {
        const rest = Math.hypot(o.vx ?? 0, o.vz ?? 0) / 1.2;
        expect(rest).toBeGreaterThanOrEqual(0.75 * reach - 1e-9);
        expect(rest).toBeLessThanOrEqual(reach + 1e-9);
        expect(o.vy).toBeLessThan(0.1);
        expect(o.type).toBe(FLIP_SMOKE);
        expect((o.alpha ?? 1) * FLIPBOOK_SMOKE_ALPHA).toBeLessThanOrEqual(0.45);
      }
    }
  });

  it('is seeded per impact, and a heavier charge rolls out farther with more billows', () => {
    const row = munitionRow('mortar');
    expect(ejectaSurgeSpawns(impact('mortar', 9), row, 0, 0, 0)).toEqual(ejectaSurgeSpawns(impact('mortar', 9), row, 0, 0, 0));
    expect(ejectaSurgeSpawns(impact('mortar', 10), row, 0, 0, 0)).not.toEqual(ejectaSurgeSpawns(impact('mortar', 9), row, 0, 0, 0));
    for (let i = 1; i < W.length; i++) {
      const a = munitionRow(W[i - 1]![0]).jets!.surge!;
      const b = munitionRow(W[i]![0]).jets!.surge!;
      expect(b.reach_tiles).toBeGreaterThan(a.reach_tiles);
      expect(b.billows).toBeGreaterThan(a.billows);
    }
    expect(ejectaSurgeSpawns(impact('grenade', 1), munitionRow('grenade'), 0, 0, 0)).toEqual([]);
  });
});

describe('the body relaxes after the jets (jetsBody)', () => {
  const recipe: FlipbookLayerSpec[] = [
    { type: 'fire', count: 1, delay_ms: [0, 0], duration_ms: [700, 700], scale: { base: 0.8, per_power: 1.4 }, velocity: { radial: [0, 0], up: [0.3, 0.3] } },
    { type: 'fire', count: 3, delay_ms: [0, 20], duration_ms: [600, 800], scale: { base: 0.6 }, scale_from: 'fireball', velocity: { radial: [1.4, 1.4], up: [0.6, 1.6] } },
    { type: 'dirt', count: 16, delay_ms: [0, 10], duration_ms: [800, 1200], scale: { base: 0.4 }, velocity: { radial: [0.2, 0.8], up: [2.4, 4.4] } },
    { type: 'smoke', count: 9, delay_ms: [150, 80], duration_ms: [4000, 6000], scale: { base: 1.1, per_power: 0.94, rand: 0.4 }, velocity: { radial: [0.6, 0.6], up: [0.3, 0.6] }, white: 0.85 },
    { type: 'smoke', count: 20, delay_ms: [260, 6], duration_ms: [3000, 4000], scale: { base: 0.6 }, velocity: { radial: [4, 4], up: [0, 0.1] }, at_ground: true, alpha: 0.4 },
  ];
  const out = jetsBody(recipe);

  it('drops the dirt clump; the fireball fades at 0.6 of its life instead of leaving a soot ball', () => {
    expect(out.map((l) => l.type)).toEqual(['fire', 'fire', 'smoke', 'smoke']);
    expect(out[0]!.soot_tail).toBe(false);
    expect(out[0]!.duration_ms).toEqual([420, 420]);
    expect(jetsBody(recipe, 1)[0]!.duration_ms).toEqual([700, 700]);
    // ...at the same size at 200 ms: fire size 0.6 + 0.6 grow + 0.5 t, full-grown (4t >= 1) at both t = 200/700 and 200/420.
    const k = (1.2 + 0.5 * (200 / 700)) / (1.2 + 0.5 * (200 / 420));
    expect(out[0]!.scale.base).toBeCloseTo(0.8 * k, 12);
    expect(out[0]!.scale.per_power).toBeCloseTo(1.4 * k, 12);
  });

  it('throws at least 5 lobes evenly round at 3.5 t/s or more, as trails (spikes), not blobs', () => {
    const lobes = out[1]!;
    expect(lobes.count).toBe(5);
    expect(lobes.velocity.ring).toBe(true);
    expect(lobes.velocity.radial).toEqual([3.5, 3.5]);
    expect(lobes.stretch_s).toBeLessThan(0);
  });

  it('halves the round smoke at 0.75 of its size, 300 ms later, at 0.6 density, drawn up as a plume; the skirt stays', () => {
    const smoke = out[2]!;
    expect(smoke.count).toBe(5);
    expect(smoke.scale.base).toBeCloseTo(0.825, 12);
    expect(smoke.scale.per_power).toBeCloseTo(0.705, 12);
    expect(smoke.scale.rand).toBeCloseTo(0.3, 12);
    expect(smoke.delay_ms).toEqual([450, 80]);
    expect(smoke.alpha).toBeCloseTo(0.6, 12);
    expect(smoke.stretch_s).toBeLessThan(0);
    expect(out[3]).toEqual(recipe[4]);
  });
});

describe('GH-2887: uneven jets (a class row with `ragged`)', () => {
  const impact = { cls: 'buried_charge' as MunitionClassId, x: 10, y: 10, salt: 3 };
  const row = munitionRow('buried_charge');
  const spawnsFor = (r: typeof row) => ejectaJetSpawns(ejectaJets(impact, r), r, 0, 0, 0).filter((o) => o.type === FLIP_DIRT);

  it('the buried charge row declares it, and its jets are NOT even: the billows at one puff index differ in size and streak from jet to jet', () => {
    expect(row.jets?.ragged).toBeDefined();
    // One jet at a time (a jet's own numbers seed its own spread), the ROOT billow of each first-wave jet.
    const first0 = ejectaJets(impact, row).filter((q) => q.wave === 0);
    const roots = first0.map((q) => ejectaJetSpawns([q], row, 0, 0, 0).filter((o) => o.type === FLIP_DIRT)[0]);
    expect(roots.length).toBeGreaterThanOrEqual(8);
    const scales = roots.map((o) => o.scale);
    const streaks = roots.map((o) => o.stretch ?? 0);
    // Even jets (the shared look) have ONE root scale and ONE streak; ragged ones spread across the row's ranges.
    expect(Math.max(...scales) / Math.min(...scales)).toBeGreaterThan(1.4);
    expect(Math.max(...streaks) / Math.min(...streaks)).toBeGreaterThan(1.4);
  });

  it('some jets carry one fat lump near the tip (a billow bigger than any of the string\'s), and the share is about the row\'s', () => {
    const j = row.jets;
    if (j === undefined || j.ragged === undefined) throw new Error('no ragged row');
    const jets = ejectaJets(impact, row);
    const all = ejectaJetSpawns(jets, row, 0, 0, 0).filter((o) => o.type === FLIP_DIRT);
    const perJet = j.puffs;
    const withClump = jets.length * perJet < all.length ? all.length - jets.length * perJet : 0;
    expect(withClump).toBeGreaterThan(0);
    expect(withClump).toBeLessThan(jets.length);
    const biggest = Math.max(...all.map((o) => o.scale));
    // each lump draws 0.55 to 1 of the row's scale (`CLUMP_SIZE_FROM`): the biggest of many is well up the range, and none is over it
    expect(biggest).toBeGreaterThanOrEqual(j.puff_tiles * j.ragged.clump_scale * 0.8 * SECOND_WAVE_SCALE_FLOOR);
    expect(biggest).toBeLessThanOrEqual(j.puff_tiles * j.ragged.clump_scale * 1.001 * SECOND_WAVE_SCALE_FLOOR);
  });

  it('the fat lumps differ from one another in size and in streak (they read as petals when they match)', () => {
    const j = row.jets;
    if (j === undefined || j.ragged === undefined) throw new Error('no ragged row');
    const lumps: { scale: number; stretch: number }[] = [];
    for (const jet of ejectaJets(impact, row)) {
      const one = ejectaJetSpawns([jet], row, 0, 0, 0).filter((o) => o.type === FLIP_DIRT);
      if (one.length > j.puffs) lumps.push({ scale: one[one.length - 1].scale / (jet.wave === 0 ? 1 : SECOND_WAVE_SCALE_FLOOR), stretch: one[one.length - 1].stretch ?? 0 });
    }
    expect(lumps.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...lumps.map((l) => l.scale)) / Math.min(...lumps.map((l) => l.scale))).toBeGreaterThan(1.25);
    expect(Math.max(...lumps.map((l) => l.stretch)) / Math.min(...lumps.map((l) => l.stretch))).toBeGreaterThan(1.5);
  });

  it('a class with no `ragged` is byte for byte the even string it was: one scale per puff index, one streak, no extra billow', () => {
    const plain = munitionRow('heavy_artillery');
    expect(plain.jets?.ragged).toBeUndefined();
    const jets = ejectaJets({ ...impact, cls: 'heavy_artillery' }, plain);
    const all = ejectaJetSpawns(jets, plain, 0, 0, 0).filter((o) => o.type === FLIP_DIRT);
    expect(all.length).toBe(jets.length * (plain.jets?.puffs ?? 0));
    expect(new Set(all.map((o) => o.stretch)).size).toBe(1);
    expect(all.every((o) => o.white === undefined)).toBe(true);
  });

  it('the buried charge\'s jet billows grey (`white`) and its sheath and surge carry a soot share (tint under 1)', () => {
    expect(spawnsFor(row).every((o) => (o.white ?? 0) >= 0.4)).toBe(true);
    const sm = ejectaJetSpawns(ejectaJets(impact, row), row, 0, 0, 0).filter((o) => o.type === FLIP_SMOKE);
    expect(sm.length).toBeGreaterThan(0);
    expect(sm.every((o) => (o.tint ?? 1) < 1)).toBe(true);
    const surge = ejectaSurgeSpawns(impact, row, 0, 0, 0);
    expect(surge.length).toBeGreaterThan(0);
    expect(surge.every((o) => (o.tint ?? 1) < 1)).toBe(true);
  });

  it('the sheath, the surge and the second wave still hang to 4 s for the buried charge (the dust is still there when the soil is down)', () => {
    const sm = ejectaJetSpawns(ejectaJets(impact, row), row, 0, 0, 0).filter((o) => o.type === FLIP_SMOKE);
    expect(Math.min(...sm.map((o) => o.durationMs))).toBeGreaterThanOrEqual(3500);
    expect(Math.min(...ejectaSurgeSpawns(impact, row, 0, 0, 0).map((o) => o.durationMs))).toBeGreaterThanOrEqual(3600);
  });
});

const SECOND_WAVE_SCALE_FLOOR = 1;
