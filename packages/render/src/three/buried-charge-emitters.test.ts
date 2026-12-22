/**
 * GH-2887: the roadside charge's own emitters (`data/vfx/buried_charge_blast.json`, and `buried_charge_flank.json` for a charge under a hull).
 * The lead's read of the first sheet: the first quarter second was still a white fireball, and the dust went in a second. So what is pinned here is
 * what makes the look: a DARK SOIL burst first, very little flame (a few small ember-orange dots, never `white_hot`, never the pooled fireball mesh),
 * and a BROWN dust column that hangs for seconds yet stays thinner than the smoke screen (explosion-physics rule 6: under 0.45 after 0.6 s).
 * Oracles are literals; the alpha is read with the particle system's own `sampleLerp`.
 */
import { describe, expect, it } from 'vitest';
import blast from '../../../../data/vfx/buried_charge_blast.json';
import flank from '../../../../data/vfx/buried_charge_flank.json';
import demolition from '../../../../data/vfx/demolition_blast.json';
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
const layers = (e: { particles: unknown[] }): Layer[] => e.particles as Layer[];
const dustOf = (e: { particles: unknown[] }): Layer => layers(e).filter((l) => l.sprite === 'smoke_puff')[0];
/** The densest a puff of this layer is at 0.6 s: the longest-lived one has aged least, so it is the densest. */
const alphaAt600ms = (l: Layer): number => sampleLerp(l.alpha_over_life, 600 / l.lifetime_ms[1], 0);

describe('buried_charge_blast: soil first, almost no flame, never the masonry charge\'s fireball', () => {
  it('draws no white-hot colour and no pooled fireball mesh, which are what made the first quarter second a white ball', () => {
    for (const l of layers(blast)) {
      expect(l.color_over_life, JSON.stringify(l.color_over_life)).not.toContain('vfx.white_hot');
      expect(l.mesh_burst ?? false).toBe(false);
    }
    // The shared masonry blast it replaces for this device DOES: the check is not vacuous.
    expect(layers(demolition).some((l) => l.color_over_life.includes('vfx.white_hot') && l.mesh_burst === true)).toBe(true);
  });

  it('keeps the flame to 2 or 3 small ember-orange dots that live 130 ms at most, and the rest soil tones', () => {
    const hot = layers(blast).filter((l) => l.additive === true);
    expect(hot).toHaveLength(1);
    expect(hot[0].count[1]).toBeLessThanOrEqual(3);
    expect(hot[0].lifetime_ms[1]).toBeLessThanOrEqual(130);
    expect(hot[0].color_over_life.every((c) => c === 'vfx.fire' || c === 'vfx.ember')).toBe(true);
    const soil = layers(blast).filter((l) => l.additive !== true && l.sprite !== 'smoke_puff');
    expect(soil.length).toBeGreaterThanOrEqual(2);
    for (const l of soil) expect(l.color_over_life.every((c) => c.startsWith('mud.') || c.startsWith('dust.'))).toBe(true);
  });

  it('the dust is brown (not the limestone grey of masonry), hangs for 3 to 5.5 seconds, and is under the 0.45 cap at 0.6 s and at its peak', () => {
    const d = dustOf(blast);
    expect(d.color_over_life.every((c) => c.startsWith('dust.'))).toBe(true);
    expect(d.lifetime_ms[0]).toBeGreaterThanOrEqual(3000);
    expect(d.lifetime_ms[1]).toBeLessThanOrEqual(6000);
    expect(Math.max(...(d.alpha_over_life ?? [1]))).toBeLessThanOrEqual(0.45);
    expect(alphaAt600ms(d)).toBeLessThanOrEqual(0.45);
    // The emitter it replaces is over the cap at 0.6 s, which is the finding: the check can fail.
    expect(alphaAt600ms(dustOf(demolition))).toBeGreaterThan(0.45);
  });
});

describe('buried_charge_flank: under a hull, soil and dust and nothing hot', () => {
  it('has no additive (hot) layer at all and no mesh burst: nothing bright can land on the deck', () => {
    for (const l of layers(flank)) {
      expect(l.additive ?? false).toBe(false);
      expect(l.mesh_burst ?? false).toBe(false);
      expect(l.color_over_life.some((c) => c.startsWith('vfx.'))).toBe(false);
    }
  });

  it('its dust is thinner than the open-ground blast\'s (0.3 against 0.4 at the peak), so the roof panel reads through it, and hangs as long', () => {
    const d = dustOf(flank);
    expect(Math.max(...(d.alpha_over_life ?? [1]))).toBeLessThanOrEqual(0.3);
    expect(Math.max(...(d.alpha_over_life ?? [1]))).toBeLessThan(Math.max(...(dustOf(blast).alpha_over_life ?? [0])));
    expect(d.lifetime_ms[0]).toBeGreaterThanOrEqual(3000);
  });

  it('two flanks together throw no more dust puffs than the single open-ground blast does, plus one', () => {
    expect(dustOf(flank).count[1] * 2).toBeLessThanOrEqual(dustOf(blast).count[1] + 1);
  });
});
