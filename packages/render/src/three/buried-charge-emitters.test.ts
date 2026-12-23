/**
 * GH-2887: the roadside charge's own emitters (`data/vfx/buried_charge_blast.json`, and `buried_charge_flank.json` for a charge under a hull).
 * The lead's read of the sheets: the first quarter second was a white fireball, the dust went in a second, and (second pass) the soil was round
 * discs, mustard, small, and gone by 4 s. So what is pinned here is what makes the look: a DARK, GREY-BROWN soil burst first made of lit RAGGED
 * flipbook billows (never hard round discs), NO flame (no additive layer, no fire or ember colour, never `white_hot`, never the pooled fireball
 * mesh), and a grey-brown dust column that is still visible at 4 s yet stays thinner than the smoke screen (explosion-physics rule 6: under 0.45
 * after 0.6 s). Oracles are literals; the particle alpha is read with the particle system's own `sampleLerp`, and the flipbook's dust density with
 * the shader's own constants (`FLIPBOOK_SMOKE_ALPHA` 0.85, its fade `1 - smoothstep(0.4, 1, t)`).
 */
import { describe, expect, it } from 'vitest';
import blast from '../../../../data/vfx/buried_charge_blast.json';
import flank from '../../../../data/vfx/buried_charge_flank.json';
import demolition from '../../../../data/vfx/demolition_blast.json';
import { munitionRow } from './munitions';
import { DEFAULT_HULL_HALF_WIDTH_TILES, FLANK_CLEARANCE_TILES } from './units/device-blast';
import { sampleLerp } from '../vfx/particles';

interface Layer {
  sprite?: string;
  count: [number, number];
  lifetime_ms: [number, number];
  color_over_life: string[];
  alpha_over_life?: number[];
  additive?: boolean;
  mesh_burst?: boolean;
}
interface Flip {
  type: 'fire' | 'smoke' | 'dirt' | 'spark';
  count: number;
  duration_ms: [number, number];
  scale: { base: number; rand?: number };
  tint?: number;
  white?: number;
  alpha?: number;
}
const flipOf = (e: object): Flip[] => ((e as { flipbook?: Flip[] }).flipbook ?? []) as Flip[];
/** The shader's smoke density at `ms` of a billow living `life` ms (`flipbook-fx.ts`: `alpha * 0.85 * (1 - smoothstep(0.4, 1, t))`; noise density is at most 1). */
const FLIPBOOK_SMOKE_ALPHA = 0.85;
const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const smokeDensityAt = (f: Flip, ms: number, life: number): number => (f.alpha ?? 1) * FLIPBOOK_SMOKE_ALPHA * (1 - smoothstep(0.4, 1, ms / life));
const layers = (e: { particles: unknown[] }): Layer[] => e.particles as Layer[];
const dustOf = (e: { particles: unknown[] }): Layer => layers(e).filter((l) => l.sprite === 'smoke_puff')[0];
/** The densest a puff of this layer is at 0.6 s: the longest-lived one has aged least, so it is the densest. */
const alphaAt600ms = (l: Layer): number => sampleLerp(l.alpha_over_life, 600 / l.lifetime_ms[1], 0);

describe('buried_charge_blast: soil first, no flame, never the masonry charge\'s fireball', () => {
  it('draws no white-hot colour and no pooled fireball mesh, which are what made the first quarter second a white ball', () => {
    for (const l of layers(blast)) {
      expect(l.color_over_life, JSON.stringify(l.color_over_life)).not.toContain('vfx.white_hot');
      expect(l.mesh_burst ?? false).toBe(false);
    }
    // The shared masonry blast it replaces for this device DOES: the check is not vacuous.
    expect(layers(demolition).some((l) => l.color_over_life.includes('vfx.white_hot') && l.mesh_burst === true)).toBe(true);
  });

  it('has no flame at all: no additive (hot) layer, no fire or spark billow, no fire or ember colour (the lead\'s ruling: no source shows flame there)', () => {
    expect(layers(blast).filter((l) => l.additive === true)).toHaveLength(0);
    expect(flipOf(blast).filter((f) => f.type === 'fire' || f.type === 'spark')).toHaveLength(0);
    // The soil is the flipbook's lit dirt billows; the particle layers that are left are dust, and there is at least one.
    expect(layers(blast).length).toBeGreaterThanOrEqual(1);
    expect(flipOf(blast).filter((f) => f.type === 'dirt').length).toBeGreaterThanOrEqual(2);
    for (const l of layers(blast)) expect(l.color_over_life.every((c) => /^(mud|dust|karst)\./.test(c))).toBe(true);
  });

  it('the soil is lit RAGGED billows, not flat discs: the ONLY particle sprite is smoke_puff (no soft_dot, hard_dot or shard, each of which draws a flat see-through disc), at least two dirt billow layers of different sizes', () => {
    // GH-2887 third pass: the `shard` layer drew about six flat brown discs round the crater at 250 ms and one on the turret. It is a
    // 3 to 5 px sprite, so a check that only named soft_dot let it through; this one names the one sprite that is allowed.
    for (const l of layers(blast)) expect(l.sprite).toBe('smoke_puff');
    const dirt = flipOf(blast).filter((f) => f.type === 'dirt');
    expect(dirt.length).toBeGreaterThanOrEqual(2);
    expect(new Set(dirt.map((f) => f.scale.base)).size).toBeGreaterThanOrEqual(2);
    // The first version's round discs were 5 to 9 px: this is what the check refused.
    expect(layers(blast).some((l) => l.sprite === 'soft_dot')).toBe(false);
  });

  it('the soil is grey-brown, not mustard: every dirt billow greys at least 0.4 toward gunmetal, every dust billow carries a soot share (tint under 0.7, over 0.2)', () => {
    for (const f of flipOf(blast).filter((x) => x.type === 'dirt')) expect(f.white ?? 0).toBeGreaterThanOrEqual(0.4);
    for (const f of flipOf(blast).filter((x) => x.type === 'smoke')) {
      expect(f.tint ?? 1).toBeLessThan(0.7);
      expect(f.tint ?? 1).toBeGreaterThan(0.2);
    }
    // The fallback particle dust is the ground-tone grey-brown ramp, not the dust ramp.
    expect(dustOf(blast).color_over_life.every((c) => c.startsWith('karst.'))).toBe(true);
  });

  it('the soil burst is 1.5 to 2 times the first version\'s: the jets\' billows are 0.30 to 0.40 tiles (they were 0.2) and the body clods are over 0.28', () => {
    const row = munitionRow('buried_charge').jets;
    if (row === undefined) throw new Error('buried_charge has no jets row');
    expect(row.puff_tiles / 0.2).toBeGreaterThanOrEqual(1.5);
    expect(row.puff_tiles / 0.2).toBeLessThanOrEqual(2.0);
    // ...at the same sourced height: the first wave's apex stays 1.0 tile (3 m, 0.6 x the dense column's 10 W^(1/3)).
    expect(row.apex_tiles).toBe(1.0);
    for (const f of flipOf(blast).filter((x) => x.type === 'dirt')) expect(f.scale.base).toBeGreaterThanOrEqual(0.28);
  });

  it('the dust hangs: still visible at 4 s (density over 0.12 for the shortest-lived billow) and under the 0.45 cap at 0.6 s and at its peak', () => {
    const smoke = flipOf(blast).filter((f) => f.type === 'smoke');
    expect(smoke.length).toBeGreaterThanOrEqual(1);
    for (const f of smoke) {
      expect(smokeDensityAt(f, 600, f.duration_ms[1])).toBeLessThanOrEqual(0.45);
      expect(smokeDensityAt(f, 100, f.duration_ms[1])).toBeLessThanOrEqual(0.45);
      expect(smokeDensityAt(f, 4000, f.duration_ms[0])).toBeGreaterThanOrEqual(0.12);
    }
    // The fallback particle puff (atlases not loaded) hangs as long, and is under the cap too.
    const d = dustOf(blast);
    expect(d.lifetime_ms[0]).toBeGreaterThanOrEqual(5000);
    expect(alphaAt600ms(d)).toBeLessThanOrEqual(0.45);
    // The emitter it replaces is over the cap at 0.6 s, which was the finding: the check can fail.
    expect(alphaAt600ms(dustOf(demolition))).toBeGreaterThan(0.45);
  });
});

describe('GH-2887 third pass: no dip at 1 s', () => {
  // The retake read: at 1 s the soil is gone and the dust, which began at 80 ms as small billows, was a small dark puff that then grew. The
  // dust now begins with the burst and at a size that already shows; the soil lives past 1 s, so one hands over to the other.
  it('the dust starts within 50 ms of the burst, at 0.7 tiles or more, and the soil billows live to at least 1.5 s (the burst) and 1.2 s (the flank) at the longest', () => {
    for (const [e, soilMs, minBase] of [[blast, 1500, 0.7], [flank, 1200, 0.65]] as const) {
      for (const f of flipOf(e).filter((x) => x.type === 'smoke')) {
        expect((f as Flip & { delay_ms: [number, number] }).delay_ms[0] + (f as Flip & { delay_ms: [number, number] }).delay_ms[1]).toBeLessThanOrEqual(50);
        expect(f.scale.base).toBeGreaterThanOrEqual(minBase);
      }
      expect(Math.max(...flipOf(e).filter((x) => x.type === 'dirt').map((x) => x.duration_ms[1]))).toBeGreaterThanOrEqual(soilMs);
    }
  });
});

describe('GH-2887 roof: the late dust under a hull stays off the roof panel', () => {
  // The lead's approval ("yes, with a clear roof"): the blue roof panel read 115 with no blast, 114 to 115 at 1 s, then 87 at 2 s and 59 at
  // 4 s, faded by the flank dust drifting over the hull. A hull has no centre emitter (a charge under it throws from its two flanks), so
  // the dust over the roof is the flank emitter's own, and what puts it there is geometry: where its billows start (`FLANK_CLEARANCE_TILES`
  // outside the hull's side), how far they drift in (the smoke model stops at v / 1.2) and how wide they grow (`scale * (0.55 + 1.3 sqrt(t))`,
  // the flipbook shader's own, `flipbook-fx.ts`). The check is that worst-case INNER REACH, at 2 s and 4 s, stays outside the roof's lateral
  // half-width. A billow's rim is soft, so its effective radius is 0.7 of the drawn one. Literals, not the emitter's own numbers.
  const ROOF_HALF_WIDTH_TILES = 0.45;
  const RIM = 0.7;
  const centre = DEFAULT_HULL_HALF_WIDTH_TILES + FLANK_CLEARANCE_TILES;
  const TILE_PX = 45;

  it('every flank dust billow, worst case (the shortest life, the widest scale, the fastest inward drift), is clear of the roof at 2 s and 4 s', () => {
    for (const f of [flank].flatMap((e) => flipOf(e).filter((x) => x.type === 'smoke')) as (Flip & { velocity: { radial: [number, number]; along_bore?: [number, number] } })[]) {
      for (const ms of [2000, 4000]) {
        const t = Math.min(1, ms / f.duration_ms[0]);
        // The flank's bore is its outward normal (`ThreeRenderer.onDeviceDetonated`): `along_bore` is drift AWAY from the hull, and a billow's
        // radial part, at its worst, points straight in. The inward speed is what is left of that after the slowest outward drift.
        const inward = Math.max(0, f.velocity.radial[1] - (f.velocity.along_bore?.[0] ?? 0));
        const drift = (inward / 1.2) * (1 - Math.exp(-1.2 * (ms / 1000)));
        const radius = RIM * 0.5 * (f.scale.base + (f.scale.rand ?? 0)) * (0.55 + 1.3 * Math.sqrt(t));
        expect(centre - drift - radius, `billow at ${ms} ms`).toBeGreaterThanOrEqual(ROOF_HALF_WIDTH_TILES);
      }
    }
  });

  it('no flank billow can head toward the hull at all, and none leaves faster than the old burst did (the first quarter second does not move out)', () => {
    for (const f of [flank].flatMap((e) => flipOf(e).filter((x) => x.type === 'smoke')) as (Flip & { velocity: { radial: [number, number]; along_bore?: [number, number] } })[]) {
      const outwardMin = (f.velocity.along_bore?.[0] ?? 0) - f.velocity.radial[1];
      expect(outwardMin, 'the slowest billow, with its radial part pointing straight in, still goes out').toBeGreaterThan(0);
      // 0.35 tiles/s: the old data's fastest radial speed (a billow in the old data could go that fast outward, at one heading in 360).
      expect((f.velocity.along_bore?.[1] ?? 0) + f.velocity.radial[1], 'the fastest outward speed').toBeLessThanOrEqual(0.35);
    }
  });

  it('...and so is the fallback particle puff (a straight-line bound: the fastest puff, drag 0.8, the widest it grows)', () => {
    for (const l of layers(flank) as (Layer & { speed_tiles_s: [number, number]; size_px: [number, number]; size_over_life: number[]; drag: number })[]) {
      for (const ms of [2000, 4000]) {
        if (ms >= l.lifetime_ms[0]) continue;
        const drift = (l.speed_tiles_s[1] / l.drag) * (1 - Math.exp(-l.drag * (ms / 1000)));
        const radius = RIM * 0.5 * (l.size_px[1] * Math.max(...l.size_over_life)) / TILE_PX;
        expect(centre - drift - radius, `puff at ${ms} ms`).toBeGreaterThanOrEqual(ROOF_HALF_WIDTH_TILES);
      }
    }
  });

  it('the dust beside the hull is as visible as it was while it lasts: the same count, density and billow width, and the soft puffs still hang at 4 s', () => {
    for (const e of [flank]) {
      const smoke = flipOf(e).filter((x) => x.type === 'smoke');
      expect(smoke.reduce((a, f) => a + f.count, 0)).toBeGreaterThanOrEqual(5);
      for (const f of smoke) {
        expect(f.alpha).toBeGreaterThanOrEqual(0.34);
        // GH-2887 (Old Mac's 3 s peak): five billows of 0.65 to 0.75 tiles, not four of 0.7 to 0.95: the same dust in smaller pieces, so the top
        // rim of a billow rising in front of the hull does not reach the roof panel.
        expect(f.scale.base + (f.scale.rand ?? 0)).toBeLessThanOrEqual(0.8);
        expect(f.scale.base).toBeGreaterThanOrEqual(0.65);
        // GH-2887 (the roof, in screen space): a billow rises about a tile by 4 s and is drawn over the hull from the camera's side, so the
        // flipbook dust is all but gone by 4 s (at most 0.05 for the longest-lived one) and holds at least 0.15 at 2 s. What hangs on to 4 s is the puff layer.
        expect(smokeDensityAt(f, 4000, f.duration_ms[1]), 'the longest-lived billow at 4 s').toBeLessThanOrEqual(0.05);
        expect(smokeDensityAt(f, 2000, f.duration_ms[0])).toBeGreaterThanOrEqual(0.15);
      }
      for (const l of layers(e)) expect(sampleLerp(l.alpha_over_life, 4000 / l.lifetime_ms[0], 0)).toBeGreaterThanOrEqual(0.08);
    }
  });
});

describe('buried_charge_flank: under a hull, soil and dust and nothing hot', () => {
  it('has no additive (hot) layer, no flame billow, no round disc and no mesh burst: nothing bright can land on the deck', () => {
    for (const l of layers(flank)) {
      expect(l.additive ?? false).toBe(false);
      expect(l.mesh_burst ?? false).toBe(false);
      expect(l.sprite).toBe('smoke_puff');   // never soft_dot, hard_dot or shard: each is a flat disc
      expect(l.color_over_life.some((c) => c.startsWith('vfx.'))).toBe(false);
    }
    expect(flipOf(flank).filter((f) => f.type === 'fire' || f.type === 'spark')).toHaveLength(0);
  });

  it('its dust is thinner than the open-ground blast\'s (0.3 against 0.4 at the peak), so the roof panel reads through it, and still hangs to 4 s', () => {
    const peak = (e: object): number => Math.max(...flipOf(e).filter((f) => f.type === 'smoke').map((f) => smokeDensityAt(f, 600, f.duration_ms[1])));
    expect(peak(flank)).toBeLessThanOrEqual(0.3);
    expect(peak(flank)).toBeLessThan(peak(blast));
    for (const l of layers(flank)) expect(sampleLerp(l.alpha_over_life, 4000 / l.lifetime_ms[0], 0)).toBeGreaterThanOrEqual(0.08);
  });

  it('two flanks together throw no more dust billows than the single open-ground blast does, plus one', () => {
    const n = (e: object): number => flipOf(e).filter((f) => f.type === 'smoke').reduce((a, f) => a + f.count, 0);
    expect(n(flank) * 2).toBeLessThanOrEqual(n(blast) + 1);
  });
});
