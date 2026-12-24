/**
 * GH-1197 Phase 1: the munition table and the 155 anchor.
 *
 * Every oracle is a LITERAL from the lead-approved design
 * (`docs/superpowers/specs/2026-11-09-explosion-scale-and-building-physics-design.md`, §2 and the 155 table)
 * or is read from the weapon JSON the sim loads, never from `munitions.ts`'s own arithmetic.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { FIRE_SUPPORT, FS_AIR_STRIKE, FS_MORTAR_BARRAGE, fx } from '@lions/sim';
import { munitionHitStopMs, munitionLightSpec, munitionShake } from './blast-spec';
import {
  FIREBALL_DURATION_MS,
  MUNITIONS,
  classBlastRecipe,
  drawsClassBlast,
  fireballScaleFor,
  wallBurstRecipe,
  flipbookFireRadius,
  flipbookSmokeRadius,
  munitionCraterTiles,
  munitionFireballTiles,
  munitionForSupport,
  munitionForWeapon,
  munitionRow,
  munitionScorchTiles,
  RAGDOLL_PUSH_DEFAULT,
  ragdollPushFor,
  ragdollPushForWeapon,
  ragdollPushForKill,
  LATCH_AIR_STRIKE,
  LATCH_MORTAR_BARRAGE,
  LATCH_PLACED_CHARGE,
  SUPPORT_LATCH,
  SUPPORT_PROFILE,
  supportKindForProfile,
  recipeCount,
  ringSpecFor,
  withClassColumn,
  type MunitionClassId,
  type MunitionsTable,
} from './munitions';
import { FLIPBOOK_SMOKE_ALPHA } from './units/flipbook-fx';
import { jetsBody } from './ejecta-jets';

const UNITS_DIR = new URL('../../../../data/units/', import.meta.url);

interface WeaponJson {
  id: string;
  splash_tiles?: number;
  submunitions?: { splash_tiles: number };
}

/** Every weapon on the roster, as authored (a weapon id can carry a different splash per unit: `warhead`). */
function rosterWeapons(): WeaponJson[] {
  const out: WeaponJson[] = [];
  const walk = (dir: URL): void => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) walk(new URL(`${ent.name}/`, dir));
      else if (ent.name.endsWith('.json')) {
        const u = JSON.parse(readFileSync(new URL(ent.name, dir), 'utf8')) as { weapons?: WeaponJson[] };
        for (const w of u.weapons ?? []) out.push(w);
      }
    }
  };
  walk(UNITS_DIR);
  return out;
}

function hasReach(w: WeaponJson): boolean {
  return (w.splash_tiles ?? 0) > 0 || w.submunitions !== undefined;
}

function munitionOf(w: WeaponJson) {
  return munitionForWeapon(w.id, w.splash_tiles ?? 0, w.submunitions?.splash_tiles ?? 0);
}

function weapon(id: string): WeaponJson {
  const w = rosterWeapons().find((x) => x.id === id);
  if (!w) throw new Error(`no weapon ${id} on the roster`);
  return w;
}

describe('every weapon with a reach has a class (check a)', () => {
  it('maps every weapon with splash_tiles or submunitions', () => {
    const reach = rosterWeapons().filter(hasReach);
    // The roster has a dozen; an empty sweep would pass vacuously.
    expect(reach.length).toBeGreaterThanOrEqual(12);
    const unmapped = [...new Set(reach.filter((w) => munitionOf(w) === null).map((w) => w.id))];
    expect(unmapped, 'weapons with a reach and no munition class').toEqual([]);
  });

  it('maps no weapon the roster does not carry, and names only classes the table has', () => {
    const ids = new Set(rosterWeapons().map((w) => w.id));
    for (const [id, cls] of Object.entries(MUNITIONS.weapons)) {
      expect(ids.has(id), id).toBe(true);
      expect(() => munitionRow(cls)).not.toThrow();
    }
    for (const cls of [...Object.values(MUNITIONS.support), ...Object.values(MUNITIONS.charge)]) {
      expect(() => munitionRow(cls as MunitionClassId)).not.toThrow();
    }
  });

  it('gives every mapped weapon with a reach a ring of its own splash', () => {
    for (const w of rosterWeapons().filter(hasReach)) {
      const m = munitionOf(w);
      expect(m, w.id).not.toBeNull();
      const s = (w.splash_tiles ?? 0) > 0 ? (w.splash_tiles as number) : (w.submunitions?.splash_tiles as number);
      expect(m?.splash, w.id).toBe(s);
      if (m?.cls !== 'blade') expect(ringSpecFor(m!)?.splash, w.id).toBe(s);
    }
  });

  it('is a cluster round sized by its bomblets, and the grenade class draws no outer wave', () => {
    const m = munitionOf(weapon('dpicm_155'));
    expect(m).toEqual({ cls: 'grenade', splash: 0.8 });
    expect(ringSpecFor(m!)?.outerK).toBe(1);
  });
});

describe("the Te'o 155 anchor, the design's 155 table (literals)", () => {
  // The heavy row itself, at the 155's literal splash: these cases pin the ROW. Whether the howitzer reaches it
  // is the first case (and the coverage case above).
  const m = { cls: 'heavy_artillery', splash: 2.4 } as const;
  const row = munitionRow(m.cls);

  it('reads its splash from the weapon JSON and draws its own class', () => {
    expect(munitionOf(weapon('howitzer_155'))).toEqual({ cls: 'heavy_artillery', splash: 2.4 });
    expect(drawsClassBlast(m)).toBe(true);
  });

  it('fireball 1.2, crater 0.96, scorch 1.44', () => {
    expect(munitionFireballTiles(row, m.splash)).toBeCloseTo(1.2, 9);
    expect(munitionCraterTiles(row)).toBeCloseTo(0.96, 9);
    expect(munitionScorchTiles(row, m.splash)).toBeCloseTo(1.44, 9);
  });

  it('light 3.2 over 6 t for 450 ms, shake 4 px for 360 ms falling off over 12 t, no hit-stop', () => {
    expect(munitionLightSpec(row, m.splash)).toEqual({ color: 'vfx.fire', intensity: 3.2, radius_tiles: 6, decay_ms: 450 });
    expect(munitionShake(row)).toEqual({ amplitudePx: 4, durationMs: 360, falloffTiles: 12 });
    expect(munitionHitStopMs(row)).toBe(0);
  });

  it('rings: inner 2.4 t in 260 ms, outer to 3.84 t by 520 ms', () => {
    const spec = ringSpecFor(m)!;
    expect(spec.splash).toBe(2.4);
    expect(spec.innerMs).toBe(260);
    expect(spec.outerK * spec.splash).toBeCloseTo(3.84, 9);
    expect(spec.outerEndMs).toBe(520);
    expect(spec.innerColor).toBe('vfx.white_hot');
    expect(spec.outerColor).toBe('dust.2');
  });

  it('the recipe: one fireball of r 1.2 t at 200 ms, 5 lobes, a 7-billow column, a 20-billow skirt: 33 (GH-1918: was 76)', () => {
    const recipe = classBlastRecipe(row, m.splash);
    // GH-1918: the class throws ejecta jets, so its 36 dirt billows go (the jets are its clods) and its 14-billow column keeps half.
    expect(recipe.map((l) => [l.type, l.count])).toEqual([
      ['fire', 1],
      ['fire', 5],
      ['smoke', 7],
      ['smoke', 20],
    ]);
    expect(recipeCount(recipe)).toBe(33);
    // GH-1918: the fireball lives 0.6x (420 ms, not FIREBALL_DURATION_MS 700) and is rescaled to keep this anchor.
    expect(recipe[0].duration_ms).toEqual([0.6 * FIREBALL_DURATION_MS, 0.6 * FIREBALL_DURATION_MS]);
    expect(flipbookFireRadius(recipe[0].scale.base, 200, recipe[0].duration_ms[0])).toBeCloseTo(1.2, 6);
    // The lobes come to rest 2.0 t out (the fire billow's drag is 4/s).
    expect(recipe[1].velocity.radial[0] / 4).toBeCloseTo(2.0, 9);
  });

  it('throws no round dirt clump: its clods are its ejecta jets, 3.8 t high (GH-1918)', () => {
    expect(classBlastRecipe(row, m.splash).some((l) => l.type === 'dirt')).toBe(false);
    expect(row.jets?.apex_tiles).toBe(3.8);
  });

  it('keeps its dust under the design ceilings: column 0.27 (0.45 x 0.6, GH-1918), skirt 0.35', () => {
    const recipe = classBlastRecipe(row, m.splash);
    expect((recipe[2].alpha ?? 1) * FLIPBOOK_SMOKE_ALPHA).toBeCloseTo(0.27, 9);
    expect((recipe[3].alpha ?? 1) * FLIPBOOK_SMOKE_ALPHA).toBeCloseTo(0.35, 9);
  });

  it('stands its column 4.0 t high at 3 s, and keeps its skirt inside the outer wave', () => {
    const recipe = classBlastRecipe(row, m.splash);
    const up = recipe[2].velocity.up[1];
    // flipbook-fx.ts's smoke: vel * (1 - exp(-1.2 age)) / 1.2 + 0.22 age.
    expect((up * (1 - Math.exp(-3.6))) / 1.2 + 0.22 * 3).toBeCloseTo(4.0, 6);
    const skirt = recipe[3];
    const far = skirt.velocity.radial[1] / 1.2;
    const biggest = flipbookSmokeRadius(skirt.scale.base + (skirt.scale.rand ?? 0), 0.5);
    expect(far + biggest).toBeLessThanOrEqual(3.84 + 1e-9);
    expect(skirt.velocity.radial[0] / 1.2).toBeGreaterThan(2.4);
  });
});

describe('the Grad shares the heavy class (the lead, 9 Nov), at its own splash', () => {
  const m = { cls: 'heavy_artillery', splash: 3 } as const;
  const row = munitionRow(m.cls);
  it('fireball 1.5, crater the class mean 0.96 (GH-1892: one size per class), scorch 1.8, light radius 7.5, rings 3.0 / 4.8', () => {
    expect(munitionOf(weapon('grad_122'))).toEqual({ cls: 'heavy_artillery', splash: 3 });
    expect(munitionFireballTiles(row, 3)).toBeCloseTo(1.5, 9);
    expect(munitionCraterTiles(row)).toBeCloseTo(0.96, 9);
    expect(munitionScorchTiles(row, 3)).toBeCloseTo(1.8, 9);
    expect(munitionLightSpec(row, 3)?.radius_tiles).toBeCloseTo(7.5, 9);
    expect(ringSpecFor(m)!.outerK * 3).toBeCloseTo(4.8, 9);
  });
  it('spends no more than the cap of 76 billows (GH-1918: 33, its jets taking the dirt\'s place)', () => {
    expect(recipeCount(classBlastRecipe(row, 3))).toBe(33);
  });
});

describe('only heavy artillery (and, since GH-1930, the tank gun) draws its row (the brief, coordinator ruling Q1)', () => {
  it('every other class keeps its emitter', () => {
    const drawn = Object.entries(MUNITIONS.classes)
      .filter(([, r]) => r?.blast_from === 'class')
      .map(([c]) => c)
      .sort();
    // GH-1930: the tank gun's structure and ground strikes draw the `tank_gun` row (its sizing S is nominal, never a reach).
    expect(drawn).toEqual(['heavy_artillery', 'tank_gun']);
    expect(drawsClassBlast(munitionOf(weapon('mortar_82'))!)).toBe(false);
    expect(drawsClassBlast(munitionOf(weapon('gl_40'))!)).toBe(false);
  });
});

describe('the fireball order: grenade < mortar < heavy < strike (check d)', () => {
  // Each class's range of drawn fireballs over the weapons that fire it, the strike at the sim's own splash.
  function range(cls: MunitionClassId): [number, number] {
    const sizes = rosterWeapons()
      .filter(hasReach)
      .map((w) => munitionOf(w))
      .filter((m) => m !== null && m.cls === cls)
      .map((m) => munitionFireballTiles(munitionRow(m!.cls), m!.splash));
    if (cls === 'air_strike') sizes.push(munitionFireballTiles(munitionRow(cls), fx.toNumber(FIRE_SUPPORT[0].splash)));
    expect(sizes.length, cls).toBeGreaterThan(0);
    return [Math.min(...sizes), Math.max(...sizes)];
  }
  it('every class fireball is larger than the class below it', () => {
    const order: MunitionClassId[] = ['grenade', 'mortar', 'heavy_artillery', 'air_strike'];
    for (let i = 1; i < order.length; i++) {
      const [, lowMax] = range(order[i - 1]);
      const [highMin] = range(order[i]);
      expect(lowMax, `${order[i - 1]} < ${order[i]}`).toBeLessThan(highMin);
    }
  });
});

describe('fire support reads its reach from the sim (FIRE_SUPPORT)', () => {
  it('the strike rings 2.0 / 3.2 and the barrage round 1.0 / 1.25', () => {
    const strike = munitionForSupport('air_strike', fx.toNumber(FIRE_SUPPORT[0].splash))!;
    const barrage = munitionForSupport('mortar_barrage', fx.toNumber(FIRE_SUPPORT[1].splash))!;
    expect(strike.splash).toBe(2);
    expect(ringSpecFor(strike)!.outerK * strike.splash).toBeCloseTo(3.2, 9);
    expect(barrage.splash).toBe(1);
    expect(ringSpecFor(barrage)!.outerK * barrage.splash).toBeCloseTo(1.25, 9);
  });
});

describe('the table fails loud', () => {
  it('throws on a class it does not carry', () => {
    const t = { classes: {}, weapons: { x: 'mortar' }, support: {}, charge: {} } as unknown as MunitionsTable;
    expect(() => munitionRow('mortar', t)).toThrow(/no class "mortar"/);
  });
  it('a weapon with no reach draws no ring', () => {
    expect(ringSpecFor({ cls: 'mortar', splash: 0 })).toBeNull();
  });
});

describe('the ragdoll push per class (GH-1223)', () => {
  it('the default is a bullet\'s: 0.5 m/s away (GH-3153), and no lift (GH-3132)', () => {
    expect(RAGDOLL_PUSH_DEFAULT).toEqual({ horizontalMS: 0.5, upMS: 0 });
    expect(ragdollPushFor(null)).toEqual({ horizontalMS: 0.5, upMS: 0 });
    expect(ragdollPushForWeapon(undefined)).toEqual({ horizontalMS: 0.5, upMS: 0 });
    expect(ragdollPushForWeapon('rifle_556')).toEqual({ horizontalMS: 0.5, upMS: 0 });
    expect(ragdollPushForWeapon('')).toEqual({ horizontalMS: 0.5, upMS: 0 });
  });
  it('a class value reaches the push, by class and by weapon (literals)', () => {
    expect(ragdollPushFor('mortar')).toEqual({ horizontalMS: 3.0, upMS: 1.6 });
    expect(ragdollPushForWeapon('howitzer_155')).toEqual({ horizontalMS: 5.0, upMS: 2.8 });
    expect(ragdollPushForWeapon('gl_40')).toEqual({ horizontalMS: 2.0, upMS: 1.0 });
    expect(ragdollPushForWeapon('rpg')).toEqual({ horizontalMS: 3.5, upMS: 1.8 });
  });
  it('a class with no entry falls back to the default (a table with none)', () => {
    const t = { classes: { mortar: { ...munitionRow('mortar'), ragdoll_push: undefined } }, weapons: { m: 'mortar' }, support: {}, charge: {} } as unknown as MunitionsTable;
    expect(ragdollPushForWeapon('m', t)).toEqual(RAGDOLL_PUSH_DEFAULT);
  });

  it('a latched strike or charge key reads its support / charge class; a weapon id still reads the weapons table (GH-1223)', () => {
    expect(ragdollPushForKill(LATCH_AIR_STRIKE)).toEqual({ horizontalMS: 5.0, upMS: 2.8 });
    expect(ragdollPushForKill(LATCH_MORTAR_BARRAGE)).toEqual({ horizontalMS: 3.0, upMS: 1.6 });
    expect(ragdollPushForKill(LATCH_PLACED_CHARGE)).toEqual({ horizontalMS: 4.0, upMS: 2.2 });
    expect(ragdollPushForKill('rpg')).toEqual({ horizontalMS: 3.5, upMS: 1.8 });
    expect(ragdollPushForKill(undefined)).toEqual(RAGDOLL_PUSH_DEFAULT);
  });
  it('a strike profile the table does not know borrows no push: null, a console.error, and the default (GH-1223)', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(supportKindForProfile(7)).toBeNull();
      expect(err).toHaveBeenCalledTimes(1);
      expect(ragdollPushForKill('support:future_he')).toEqual(RAGDOLL_PUSH_DEFAULT);
      expect(ragdollPushForKill('support:future_he')).not.toEqual(ragdollPushForKill(LATCH_AIR_STRIKE));
    } finally {
      err.mockRestore();
    }
  });
  it('an unknown strike profile logs once per profile per reporting set, however many events and batches (GH-1223)', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const reported = new Set<number>();
      for (let batch = 0; batch < 2; batch++) for (let ev = 0; ev < 2; ev++) expect(supportKindForProfile(7, reported)).toBeNull();
      expect(err).toHaveBeenCalledTimes(1);
      supportKindForProfile(8, reported);
      expect(err).toHaveBeenCalledTimes(2);
      supportKindForProfile(7, new Set<number>());
      expect(err).toHaveBeenCalledTimes(3);
    } finally {
      err.mockRestore();
    }
  });
  it('every support kind has its own latch and profile, and the profile copy matches tuning.ts', () => {
    expect(SUPPORT_PROFILE.air_strike).toBe(FS_AIR_STRIKE);
    expect(SUPPORT_PROFILE.mortar_barrage).toBe(FS_MORTAR_BARRAGE);
    expect(supportKindForProfile(FS_AIR_STRIKE)).toBe('air_strike');
    expect(supportKindForProfile(FS_MORTAR_BARRAGE)).toBe('mortar_barrage');
    expect(new Set(Object.values(SUPPORT_LATCH)).size).toBe(Object.keys(SUPPORT_LATCH).length);
  });
  it('heavier classes push harder than the default and than the class below', () => {
    const h = (c: MunitionClassId): number => ragdollPushFor(c).horizontalMS;
    expect(h('grenade')).toBeGreaterThan(0.5);
    expect(h('mortar')).toBeGreaterThan(h('grenade'));
    expect(h('direct_he')).toBeGreaterThan(h('mortar'));
    expect(h('heavy_artillery')).toBeGreaterThan(h('direct_he'));
  });
});

// GH-1962: the emitter classes stand their smoke column at the class's own figure, with every cap-bearing field untouched.
describe('the emitter classes stand their dust column at the table figure (GH-1962)', () => {
  const emitterRecipe = (id: string) =>
    (JSON.parse(readFileSync(new URL(`../../../../data/vfx/${id}.json`, import.meta.url), 'utf8')) as { flipbook: import('../vfx/emitters').FlipbookLayerSpec[] }).flipbook;
  // flipbook-fx.ts's smoke: vel * (1 - exp(-1.2 age)) / 1.2 + 0.22 age, read at 3 s. Spelled out here, not imported.
  const topAt3s = (up: number) => (up * (1 - Math.exp(-1.2 * 3))) / 1.2 + 0.22 * 3;
  // The COLUMN's smoke layers: a ground-hugging one (`at_ground`: the dense core, the grounded cloud) is not the column.
  const smokeOf = (r: readonly import('../vfx/emitters').FlipbookLayerSpec[]) => r.filter((l) => l.type === 'smoke' && l.at_ground !== true);
  const groundSmokeOf = (r: readonly import('../vfx/emitters').FlipbookLayerSpec[]) => r.filter((l) => l.type === 'smoke' && l.at_ground === true);

  // The approved figures, as literals (lead, 1 Dec 2026: "raise the heights toward the real values"): tiles of 3 m.
  const FIGURES: ReadonlyArray<readonly [MunitionClassId, number, readonly string[]]> = [
    ['grenade', 1.6, ['missile_impact', 'shell_impact']],
    ['mortar', 2.0, ['shell_impact', 'barrage_impact']],
    ['direct_he', 3.0, ['shell_impact', 'missile_impact']],
    ['air_strike', 11.5, ['air_strike_impact']],
  ];

  it.each(FIGURES)('%s: the table says %d t, and each emitter that draws it tops out there at 3 s', (cls, tiles, emitters) => {
    const row = munitionRow(cls);
    expect(row.dust?.column_tiles).toBe(tiles);
    for (const id of emitters) {
      const drawn = withClassColumn(emitterRecipe(id), row);
      const smoke = smokeOf(drawn);
      expect(smoke.length, `${id} has a smoke layer`).toBeGreaterThan(0);
      for (const l of smoke) expect(topAt3s(l.velocity.up[1])).toBeCloseTo(tiles, 6);
    }
  });

  it.each(FIGURES)('%s changes nothing but the smoke layer\'s rise: count, scale, alpha, tint, life and delay are the emitter\'s own (the GH-1197 caps)', (cls, _t, emitters) => {
    const row = munitionRow(cls);
    for (const id of emitters) {
      const base = emitterRecipe(id);
      const drawn = withClassColumn(base, row);
      expect(drawn.length).toBe(base.length);
      drawn.forEach((l, i) => {
        const sansUp = (v: typeof l.velocity) => ({ ...v, up: 0, radial: [0, 0] as [number, number] });
        expect({ ...l, velocity: sansUp(l.velocity) }).toEqual({ ...base[i], velocity: sansUp(base[i].velocity) });
        if (l.type !== 'smoke') expect(l.velocity).toEqual(base[i].velocity);
      });
    }
  });

  it('a shared emitter draws a different column for each class that uses it (shell_impact: mortar 2.0 t, direct_he 3.0 t)', () => {
    const base = emitterRecipe('shell_impact');
    const m = smokeOf(withClassColumn(base, munitionRow('mortar')))[0].velocity.up[1];
    const d = smokeOf(withClassColumn(base, munitionRow('direct_he')))[0].velocity.up[1];
    expect(d).toBeGreaterThan(m);
    expect(topAt3s(m)).toBeCloseTo(2.0, 6);
    expect(topAt3s(d)).toBeCloseTo(3.0, 6);
  });

  it.each(FIGURES)('%s: the slowest billow leaves at a quarter of the top billow\'s speed, so the column stands on the ground (tech-artist, GH-1962)', (cls, _t, emitters) => {
    for (const id of emitters) {
      for (const l of smokeOf(withClassColumn(emitterRecipe(id), munitionRow(cls)))) expect(l.velocity.up[0]).toBeCloseTo(0.25 * l.velocity.up[1], 9);
    }
  });

  it.each(FIGURES)('%s: the smoke billows leave sideways at up to half the top rise speed, a broad cauliflower (the Mk 82 and AT-4 photos, via RL Old Mac)', (cls, _t, emitters) => {
    expect(munitionRow(cls).dust?.spread).toBe(0.5);
    for (const id of emitters) {
      for (const l of smokeOf(withClassColumn(emitterRecipe(id), munitionRow(cls)))) {
        expect(l.velocity.radial[1]).toBeCloseTo(0.5 * l.velocity.up[1], 9);
        expect(l.velocity.radial[0]).toBeCloseTo(0.25 * l.velocity.radial[1], 9);
      }
    }
  });

  it('a row with no spread keeps the emitter\'s own sideways speed', () => {
    const base = emitterRecipe('shell_impact');
    const row = { ...munitionRow('mortar'), dust: { column_tiles: 2.0, life_ms: [5000, 5000] as [number, number] } };
    expect(smokeOf(withClassColumn(base, row))[0].velocity.radial).toEqual(smokeOf(base)[0].velocity.radial);
  });

  it('fresh bursts are grey-brown dust, not white HE smoke: tint 0.8 and no `white` on the four emitters (the photos, via RL Old Mac)', () => {
    for (const id of ['shell_impact', 'missile_impact', 'barrage_impact', 'air_strike_impact']) {
      for (const l of smokeOf(emitterRecipe(id))) expect(l.tint, id).toBe(0.8);
      for (const l of emitterRecipe(id)) expect((l as { white?: number }).white, id).toBeUndefined();
    }
  });

  it('only the air strike overrides the jets body (alpha 0.3, trail -0.3); the others keep the shared 0.6 and -0.6', () => {
    expect(munitionRow('air_strike').jets?.body).toEqual({ alpha: 0.3, trail: -0.3 });
    for (const cls of ['mortar', 'direct_he', 'heavy_artillery'] as const) expect(munitionRow(cls).jets?.body).toBeUndefined();
    const shared = smokeOf(jetsBody(withClassColumn(emitterRecipe('air_strike_impact'), munitionRow('air_strike'))))[0];
    const own = smokeOf(jetsBody(withClassColumn(emitterRecipe('air_strike_impact'), munitionRow('air_strike')), undefined, munitionRow('air_strike').jets?.body))[0];
    expect(shared.stretch_s).toBe(-0.6);
    expect(own.stretch_s).toBe(-0.3);
    expect(own.alpha).toBeCloseTo(0.3, 9);
    expect(shared.alpha).toBeCloseTo(0.6, 9);
  });

  it('the air strike\'s dense dark core and the RPG\'s grounded cloud are ground-hugging smoke the column rule and the jets body leave alone (GH-1962, Old Mac\'s round 2)', () => {
    const strike = emitterRecipe('air_strike_impact');
    const core = groundSmokeOf(strike);
    expect(core.length).toBe(1);
    expect(core[0]).toMatchObject({ count: 6, tint: 0.35, duration_ms: [2500, 3500], velocity: { radial: [0.8, 2.0], up: [0.7, 2.9] } });
    const missile = groundSmokeOf(emitterRecipe('missile_impact'));
    expect(missile.length).toBe(1);
    expect(missile[0]).toMatchObject({ count: 6, scale: { base: 0.9, rand: 0.3 }, tint: 0.4, duration_ms: [3500, 4500], velocity: { up: [0.05, 0.3] } });
    // Neither the class column nor the jets body touches a ground layer: it comes through as the very object it went in as.
    for (const [cls, rec] of [['air_strike', strike], ['direct_he', emitterRecipe('missile_impact')]] as const) {
      const through = jetsBody(withClassColumn(rec, munitionRow(cls)), undefined, munitionRow(cls).jets?.body);
      for (const g of groundSmokeOf(rec)) expect(through.some((l) => l === g), `${cls} ground layer survives`).toBe(true);
    }
  });

  it('the heights rise with the class, like the real ones: grenade < mortar < direct_he < air_strike', () => {
    const tops = FIGURES.map(([cls]) => munitionRow(cls).dust!.column_tiles);
    expect([...tops].sort((a, b) => a - b)).toEqual(tops);
  });

  it('the heavy class draws its own row and is returned as it came; so is a recipe with no smoke layer and a row with no dust', () => {
    const base = emitterRecipe('shell_impact');
    expect(withClassColumn(base, munitionRow('heavy_artillery'))).toBe(base);
    const noSmoke = base.filter((l) => l.type !== 'smoke');
    expect(withClassColumn(noSmoke, munitionRow('mortar'))).toEqual(noSmoke);
    expect(withClassColumn(base, munitionRow('blade'))).toBe(base);
  });
});

describe("the tank gun's strike on a building or the ground (GH-1930, tech art's table on the issue)", () => {
  const tank = munitionRow('tank_gun');
  const heavy = munitionRow('heavy_artillery');
  const m = munitionForWeapon('gun_120', 0);

  it('gun_120 maps to tank_gun, sized by a nominal S of 1.0 because the sim gives it no splash', () => {
    expect(weapon('gun_120').splash_tiles ?? 0).toBe(0);
    expect(m).toEqual({ cls: 'tank_gun', splash: 1.0 });
    expect(drawsClassBlast(m!)).toBe(true);
  });

  it('draws no ring: nothing looks like a danger reach (explosion-physics rule 1)', () => {
    expect(tank.ring).toBeUndefined();
    expect(ringSpecFor(m!)).toBeNull();
  });

  it("fireball 0.62 t, crater mean 0.58 t (+-20%), scorch 0.87 t, its coursed breach (GH-1947), the table's literals", () => {
    expect(munitionFireballTiles(tank, m!.splash)).toBeCloseTo(0.62, 9);
    expect(munitionCraterTiles(tank)).toBeCloseTo(0.58, 9);
    expect(tank.crater_spread).toBe(0.2);
    expect(munitionScorchTiles(tank, m!.splash)).toBeCloseTo(0.87, 9);
    expect(tank.hole).toEqual({ axis: 'wall', shape: 'coursed', half_width_tiles: 0.13, half_height_tiles: 0.21, soot_tiles: 0.62, cracks: { count: 4, reach: 0.8 } });
    expect(tank.breach).toEqual({ back: 22, away: 0 });
  });

  it('a shell that bursts on a wall (GH-3088): a 3.7 m ball for 300 ms and a 50 ms core, centred 0.08 tile outside the face', () => {
    expect(tank.wall_burst).toEqual({ life_ms: 300, core_ms: 50, offset_tiles: 0.08, dust_mul: 1.5, dust_drift: 0.5 });
    const recipe = wallBurstRecipe(tank, m!.splash);
    expect(recipe).toHaveLength(2);
    const [ball, core] = recipe;
    expect([ball.type, ball.count, ball.duration_ms]).toEqual(['fire', 1, [300, 300]]);
    expect([core.type, core.count, core.duration_ms]).toEqual(['fire', 1, [50, 50]]);
    expect(ball.offset).toEqual({ along_bore: 0.08 });
    expect(core.offset).toEqual({ along_bore: 0.08 });
    // The ball is the class's own 0.62 tile radius: 2 x 0.62 x 3 m = 3.72 m, inside the 3.5 to 4 m of ~1.5 kg of TNT (skill, table).
    expect(2 * 0.62 * 3).toBeGreaterThanOrEqual(3.5);
    expect(2 * 0.62 * 3).toBeLessThanOrEqual(4);
    expect(ball.scale.base).toBeCloseTo(fireballScaleFor(0.62, 300), 9);
    // The core is under a fifth of a second, 2 to 3 frames at 60 fps (50 ms = 3), and a smaller ball inside the fireball.
    expect(core.duration_ms[1] / (1000 / 60)).toBeGreaterThanOrEqual(2);
    expect(core.duration_ms[1] / (1000 / 60)).toBeLessThanOrEqual(3);
    expect(core.scale_from).toBe('fireball');
    expect(core.scale.base).toBeLessThan(0.5);
  });

  it('only the tank gun and the missile warhead have a wall burst (the round that explodes ON a wall); every other class has none and draws no layer', () => {
    const withBurst = Object.entries(MUNITIONS.classes).filter(([, row]) => (row as { wall_burst?: unknown }).wall_burst !== undefined).map(([id]) => id);
    expect(withBurst.sort()).toEqual(['missile_he', 'tank_gun']);
    expect(wallBurstRecipe(munitionRow('direct_he'), 1)).toEqual([]);
  });

  it('its fireball is measured at 200 ms on its own short life (build note B1)', () => {
    const recipe = classBlastRecipe(tank, m!.splash);
    const life = recipe[0]!.duration_ms[0];
    // 360 ms authored, x0.6 for a class that throws jets (`jetsBody`): 216 ms, so it has faded by about 200 ms as the table
    // asks, and is still alive at the 200 ms the radius is measured at.
    expect(life).toBeCloseTo(216, 9);
    expect(flipbookFireRadius(recipe[0]!.scale.base, 200, life)).toBeCloseTo(0.62, 6);
    expect(life).toBeLessThan(FIREBALL_DURATION_MS);
  });

  it("is smaller than the 155 in every channel: fireball, crater's largest, scorch, debris, dust, cap, light, shake, push", () => {
    expect(munitionFireballTiles(tank, 1.0)).toBeLessThan(munitionFireballTiles(heavy, 2.4));
    // The tank's largest crater stays under the 155's smallest: 0.58 x 1.2 = 0.70 < 0.96 x 0.75 = 0.72.
    expect(munitionCraterTiles(tank) * (1 + tank.crater_spread!)).toBeLessThan(munitionCraterTiles(heavy) * (1 - heavy.crater_spread!));
    expect(munitionScorchTiles(tank, 1.0)).toBeLessThan(munitionScorchTiles(heavy, 2.4));
    expect(tank.debris.clods).toBeLessThan(heavy.debris.clods);
    expect(tank.debris.chunks).toBeLessThan(heavy.debris.chunks);
    expect(tank.debris.throw_tiles).toBeLessThan(heavy.debris.throw_tiles);
    expect(tank.dust!.column_tiles).toBeLessThan(heavy.dust!.column_tiles);
    expect(tank.dust!.life_ms[1]).toBeLessThan(heavy.dust!.life_ms[1]);
    expect(tank.dust!.alpha!).toBeLessThan(heavy.dust!.alpha!);
    expect(tank.flipbook_cap!).toBeLessThan(heavy.flipbook_cap!);
    expect(tank.jets!.apex_tiles).toBeLessThan(heavy.jets!.apex_tiles);
    const tl = munitionLightSpec(tank, 1.0)!;
    const hl = munitionLightSpec(heavy, 2.4)!;
    expect(tl.intensity ?? 0).toBeLessThan(hl.intensity ?? 0);
    expect(tl.radius_tiles ?? 0).toBeLessThan(hl.radius_tiles ?? 0);
    expect(tl.decay_ms ?? 0).toBeLessThan(hl.decay_ms ?? 0);
    // The shake is 0.6x the 155's, as the issue asks: 2.4 px of 4, falloff 7 t of 12.
    expect(munitionShake(tank)!.amplitudePx).toBeCloseTo(0.6 * munitionShake(heavy)!.amplitudePx, 9);
    expect(munitionShake(tank)!.durationMs).toBeLessThan(munitionShake(heavy)!.durationMs);
    expect(munitionHitStopMs(tank)).toBe(0);
    expect(tank.ragdoll_push!.horizontal_m_s).toBeLessThan(heavy.ragdoll_push!.horizontal_m_s);
  });

  it("keeps its dust thinner than the smoke screen and its column 1.8 t, under physics' 3.8 t (flag F2)", () => {
    expect(tank.dust).toEqual({ column_tiles: 1.8, billows: 8, life_ms: [4000, 6000], alpha: 0.4 });
    expect(tank.dust!.alpha!).toBeLessThan(0.72);
  });
});

describe('the breach and heat table (GH-1947: explosion-physics 7.6, the lead\'s numbers of 1 Dec 2026)', () => {
  // One tile is 3 m. Every number is a LITERAL of the approved table, never read back from the code under test.
  const T: Record<string, { axis: string; shape: string; hw: number; hh: number; spall?: number; soot: number; count: number; reach: number; rebar?: boolean }> = {
    grenade: { axis: 'wall', shape: 'pitted', hw: 0.06, hh: 0.06, soot: 0.15, count: 0, reach: 0 },
    // RL Old Mac's review against the photographs (S74, S77): a light crater 2-3x the RPG's entry, and little cracking on masonry.
    direct_he: { axis: 'wall', shape: 'ragged', hw: 0.07, hh: 0.07, spall: 0.2, soot: 0.25, count: 2, reach: 0.6 },
    missile_he: { axis: 'wall', shape: 'ragged', hw: 0.2, hh: 0.2, spall: 0.3, soot: 0.4, count: 3, reach: 0.6 },
    tank_gun: { axis: 'wall', shape: 'coursed', hw: 0.13, hh: 0.21, soot: 0.62, count: 4, reach: 0.8 },
    demolition: { axis: 'wall', shape: 'cut', hw: 0.13, hh: 0.21, soot: 0.3, count: 2, reach: 0.8 },
    vest: { axis: 'wall', shape: 'pitted', hw: 0.1, hh: 0.1, soot: 0.35, count: 0, reach: 0 },
    // GH-1947 photographs (explosion-physics 7.6.1, S76): a reinforced roof slab keeps its bars, so every roof row carries the mesh.
    mortar: { axis: 'roof', shape: 'ragged', hw: 0.12, hh: 0.12, spall: 0.4, soot: 0.28, count: 4, reach: 1.5, rebar: true },
    heavy_artillery: { axis: 'roof', shape: 'ragged', hw: 0.2, hh: 0.2, spall: 0.33, soot: 0.5, count: 6, reach: 2.0, rebar: true },
    // The table said soot 0.8; it is measured from the centre, so 0.8 hid inside the 0.8 x 0.55 bite: 1.2 shows a 0.4 t band (review).
    air_strike: { axis: 'roof', shape: 'bay', hw: 0.8, hh: 0.55, soot: 1.2, count: 6, reach: 1.5, rebar: true },
  };
  for (const [cls, want] of Object.entries(T)) {
    it(`${cls}: ${want.axis}, ${want.shape}, ${want.hw} x ${want.hh}, soot ${want.soot}, ${want.count} cracks at ${want.reach}`, () => {
      const hole = munitionRow(cls as MunitionClassId).hole;
      expect(hole).toEqual({
        axis: want.axis, shape: want.shape, half_width_tiles: want.hw, half_height_tiles: want.hh, ...(want.spall === undefined ? {} : { spall_tiles: want.spall }),
        soot_tiles: want.soot, cracks: { count: want.count, reach: want.reach }, ...(want.rebar ? { rebar: true } : {}),
      });
    });
  }
  it('the blade has no hole, and no class still carries the retired `radius_tiles`', () => {
    expect(munitionRow('blade').hole).toBeUndefined();
    for (const [cls, row] of Object.entries(MUNITIONS.classes)) expect('radius_tiles' in (row.hole ?? {}), cls).toBe(false);
    expect(Object.keys(MUNITIONS.classes).filter((c) => MUNITIONS.classes[c as MunitionClassId]!.hole !== undefined).sort()).toEqual(Object.keys(T).sort());
  });
  it('every hole is well formed: positive half-extents, soot beyond the opening where it has one, cracks within the shader\'s six', () => {
    for (const [cls, row] of Object.entries(MUNITIONS.classes)) {
      const h = row.hole;
      if (h === undefined) continue;
      expect(h.half_width_tiles, cls).toBeGreaterThan(0);
      expect(h.half_height_tiles, cls).toBeGreaterThan(0);
      expect(h.cracks.count, cls).toBeLessThanOrEqual(6);
      expect(Number.isInteger(h.cracks.count), cls).toBe(true);
      // Soot is measured from the hole's centre: a radius inside the opening draws none (the bay's 0.8 did, GH-1947 review).
      expect(h.soot_tiles, cls).toBeGreaterThan(Math.max(h.half_width_tiles, h.half_height_tiles));
      if (h.spall_tiles !== undefined) expect(h.spall_tiles, cls).toBeGreaterThan(Math.max(h.half_width_tiles, h.half_height_tiles) * 1.15);
      if (h.shape === 'pitted') expect(h.spall_tiles, `${cls}: a pitted hole has no ring`).toBeUndefined();
    }
  });
  it('the weapons map: the RPG is direct_he; the Hellfire and the kamikaze warhead are missile_he; the vest is vest; the charge is demolition', () => {
    expect(MUNITIONS.weapons.rpg).toBe('direct_he');
    expect(MUNITIONS.weapons.hellfire).toBe('missile_he');
    expect(MUNITIONS.weapons.warhead).toBe('missile_he');
    expect(MUNITIONS.weapons.vest).toBe('vest');
    expect(MUNITIONS.weapons.charges).toBe('demolition');
    expect(MUNITIONS.charge.placed_charge).toBe('demolition');
    expect(MUNITIONS.weapons.gun_120).toBe('tank_gun');
    expect(MUNITIONS.weapons.gl_40).toBe('grenade');
  });
  it('the new classes keep their parent\'s blast in EVERY channel, so the blast looks as it did: only the hole differs', () => {
    const blast = (c: MunitionClassId): Record<string, unknown> => ({ ...munitionRow(c), hole: undefined, wall_burst: undefined });
    expect(blast('missile_he')).toEqual(blast('direct_he'));
    expect(blast('vest')).toEqual(blast('demolition'));
    expect(munitionRow('missile_he').hole).not.toEqual(munitionRow('direct_he').hole);
    expect(munitionRow('vest').hole).not.toEqual(munitionRow('demolition').hole);
  });
  it('missile_he is sized from its warhead by cube-root scaling of the field breach (7.6): hw about 0.2', () => {
    // Field breach: 5 lb (2.27 kg) of C-4, a man-sized hole 1.27 x 0.76 m (7.6, S68 = FM 3-06.11 paras 7-1k and 8-9a(3)): mean half-extent
    // sqrt(0.635 x 0.38) = 0.49 m = 0.164 t. The Hellfire (AGM-114): about 9 kg warhead, 4-6 kg of explosive; take 5 kg of
    // HMX/RDX-class (RE about 1.5) = 7.5 kg TNT against 2.27 x 1.34 = 3.04 kg TNT: ratio 2.47, cube root 1.35: 0.164 x 1.35 = 0.22 t.
    // A shaped charge spends part of its energy in a jet that makes a small entry rather than a wide breach (the RPG's under 20 cm),
    // so the row takes 0.2, round (a jet's entry is) and ragged. The kamikaze warhead has no source of its own: same row.
    const fieldMean = Math.sqrt((1.27 / 2) * (0.76 / 2)) / 3;
    const ratio = (5 * 1.5) / (2.27 * 1.34);
    const scaled = fieldMean * Math.cbrt(ratio);
    expect(fieldMean).toBeCloseTo(0.164, 3);
    expect(scaled).toBeGreaterThan(0.2);
    expect(scaled).toBeLessThan(0.24);
    const hole = munitionRow('missile_he').hole!;
    expect(hole.half_width_tiles).toBeLessThanOrEqual(scaled);
    expect(hole.half_width_tiles).toBeGreaterThan(0.85 * 0.2);
    expect(hole.half_width_tiles).toBe(hole.half_height_tiles);
  });
});

describe('buried_charge: the roadside device\'s class (GH-2887), by cube-root scaling for about 1.7 kg of TNT', () => {
  // Every oracle is the physics (explosion-physics skill, physics.md sections 3.1, 4.5, 4.6, 5.1, 5.2, 2.1) computed here from the charge,
  // never read back from the row. 1.7 kg is the charge the issue names; one tile is 3 m.
  const W = 1.7;
  const w = Math.cbrt(W); // 1.1935
  const row = (): ReturnType<typeof munitionRow> => munitionRow('buried_charge');
  const DEVICE_SPLASH = JSON.parse(readFileSync(new URL('../../../../data/devices.json', import.meta.url), 'utf8')).types.roadside_charge.splash_tiles as number;

  it('draws the sim\'s own reach as the inner ring (rule 1): 1.6 tiles is the 10 psi line, 4.0 w = 4.77 m, within 2%', () => {
    expect(DEVICE_SPLASH).toBe(1.6);
    expect(Math.abs(DEVICE_SPLASH - (4.0 * w) / 3) / DEVICE_SPLASH).toBeLessThan(0.02);
    const ring = ringSpecFor({ cls: 'buried_charge', splash: DEVICE_SPLASH });
    expect(ring?.splash).toBe(DEVICE_SPLASH);
  });

  it('draws the outer wave on the 5 psi line, 5.6 w = 6.68 m = 2.23 tiles, within 2%, and fainter than the inner ring (not additive)', () => {
    const r = row().ring!;
    expect(Math.abs(r.outer_k * DEVICE_SPLASH - (5.6 * w) / 3) / ((5.6 * w) / 3)).toBeLessThan(0.02);
    expect(r.inner_additive).toBe(false);
  });

  it('digs a BURIED crater: 2.6 to 3.1 m across (the 0.45 kg buried-charge tests, S51: 1.7 m from 0.15-0.45 kg and about 2 m from 0.45 kg, scaled by cube root), 2.7 to 3.3 times the surface formula', () => {
    const diameterM = 2 * munitionCraterTiles(row()) * 3;
    const surface = 0.8 * w; // Kinney & Graham, physics.md 5.1
    expect(diameterM).toBeGreaterThanOrEqual(2.6); // the low S51 figure scaled to 1.7 kg (physics-reviewer's reading)
    expect(diameterM).toBeLessThanOrEqual(3.1 * 1.01); // 2 m from 0.45 kg, scaled by (1.7 / 0.45)^(1/3)
    expect(diameterM / surface).toBeGreaterThan(2.7);
    expect(diameterM / surface).toBeLessThan(3.3);
  });

  it('scorches about the fireball\'s footprint: 3.2 to 3.4 w across, so a radius of 0.63 to 0.68 tiles, within 10%', () => {
    const r = munitionScorchTiles(row(), DEVICE_SPLASH);
    expect(r).toBeGreaterThan(((3.2 * w) / 2 / 3) * 0.9);
    expect(r).toBeLessThan(((3.4 * w) / 2 / 3) * 1.1);
  });

  it('throws soil CLODS, never stone chunks, and leaves no wall hole', () => {
    expect(row().debris.clods).toBeGreaterThan(0);
    expect(row().debris.chunks).toBe(0);
    expect(row().hole).toBeUndefined();
  });

  it('throws its clods out to 5 w = 6 m (the fast few) at the cone\'s ballistic apex: range x tan(47.5 deg) / 4, within 15%', () => {
    const rangeM = row().debris.throw_tiles * 3;
    expect(Math.abs(rangeM - 5 * w) / (5 * w)).toBeLessThan(0.05);
    const apexM = (rangeM * Math.tan((47.5 * Math.PI) / 180)) / 4;
    expect(Math.abs(row().debris.apex_tiles * 3 - apexM) / apexM).toBeLessThan(0.15);
  });

  it('crowns the first second with 8 to 16 jets in a 45 to 50 degree cone (rule 8), the fastest throwing 5 to 10 w (6 to 12 m)', () => {
    const j = row().jets!;
    expect(j.count[0]).toBeGreaterThanOrEqual(8);
    expect(j.count[1]).toBeLessThanOrEqual(16);
    expect(j.elevation_deg).toEqual([45, 50]);
    // The fastest jet tops out at `apex_tiles` at its own elevation: its range is 4 x apex / tan(elevation) (JET_GRAVITY, ejecta-jets.ts).
    for (const deg of j.elevation_deg) {
      const rangeM = ((4 * j.apex_tiles) / Math.tan((deg * Math.PI) / 180)) * 3;
      expect(rangeM, `${deg} deg`).toBeGreaterThanOrEqual(5 * w);
      expect(rangeM, `${deg} deg`).toBeLessThanOrEqual(10 * w * 1.05);
    }
  });

  // GH-2887 (the lead, 22 Dec 2026: "the soil goes up and not only outwards"): a steeper SECOND wave, the thin fast core the burst throws over its
  // skirt (physics.md 4.6: speed falls steeply with launch radius; the cone is a little steeper near the centre). The near-vertical steepness is a
  // stated craft choice, [game], not a source: what stays sourced is that its throw is no wider than the first wave's 10 w and its top is under the
  // authored 0.6 of the dense column 10 w (4 tiles), so a taller core cannot be bought by throwing the soil further.
  it('throws a steeper, taller second wave (GH-2887) whose throw stays inside the sourced 10 w and whose top stays under 0.6 of the dense column', () => {
    const j = row().jets!;
    const s = j.secondary!;
    expect(s.elevation_deg).toEqual([66, 78]);
    expect(Math.min(...s.elevation_deg)).toBeGreaterThan(Math.max(...j.elevation_deg)); // steeper than the first wave, all of it
    const apexTiles = j.apex_tiles * s.apex_share;
    expect(apexTiles).toBeGreaterThan(j.apex_tiles); // taller than the first wave
    const columnTiles = (10 * w) / 3;
    expect(apexTiles).toBeLessThanOrEqual(0.6 * columnTiles);
    for (const deg of s.elevation_deg) {
      const rangeM = ((4 * apexTiles) / Math.tan((deg * Math.PI) / 180)) * 3;
      expect(rangeM, `${deg} deg`).toBeLessThanOrEqual(10 * w * 1.05);
    }
    expect(s.delay_ms[0]).toBeGreaterThan(0); // after the first wave, never with it
    expect(s.count_share).toBeLessThanOrEqual(0.5); // a core, not a second crown
  });

  // A shallow burial leaves only local currents from each ray, not a full ring (S51, S60); the reach is GH-1918's stylised 1.1 w, kept inside the drawn splash.
  it('keeps the base surge FAINT (rule 8): inside the drawn reach, reaching 1.1 w tiles, at an alpha under every other class\'s 0.3', () => {
    const s = row().jets!.surge!;
    expect(Math.abs(s.reach_tiles - 1.1 * w) / (1.1 * w)).toBeLessThan(0.03);
    expect(s.reach_tiles).toBeLessThan(DEVICE_SPLASH);
    expect(s.alpha).toBeLessThan(0.3);
    expect(row().jets!.sheath.alpha).toBeLessThanOrEqual(0.3);
  });
});
