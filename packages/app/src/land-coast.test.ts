/**
 * GH-3248, the coastal-plain MOCK, round 2: what the app hands the renderer for a Beit Sahwan map that carries the block.
 * Nothing here ships; the mock branch has no PR. Oracles are literals typed from `data/palette.json`.
 */
import { describe, expect, it } from 'vitest';
import { parseMap, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { rendererOptionsFor } from './renderer-options';
import { quantise, quantisePalette } from '@lions/render/terrain';
import { mixHex, withLandGround } from './land-ground';

function tones(query = '', timeOfDay?: string): NonNullable<ReturnType<typeof withLandGround>['options']['terrainTones']> {
  const parsed = parseMap(maps.beit_sahwan_outskirts as MapJson);
  const before = rendererOptionsFor(parsed, { colorVision: 'default', quality: 'high' }, '/');
  return withLandGround(before, parsed, { preset: 'high', ...(timeOfDay === undefined ? {} : { timeOfDay }) }, new URLSearchParams(query)).options.terrainTones;
}

describe('GH-3248 (mock, round 2): the coastal plain\'s tones', () => {
  it('mixes two colours half and half, channel by channel', () => {
    expect(mixHex('#000000', '#FFFFFF')).toBe('#808080');
    expect(mixHex('#D9C7A7', '#C8B494')).toBe('#D1BE9E');
  });

  it('the sand is limestone.2 and limestone.3 half and half; &sand=3 and &sand=2 draw one key alone', () => {
    // Falsify: `open: coastOpen` -> `open: tone(COAST_GROUND.open[0])`: the first line reads #D9C7A7.
    expect(tones().open).toBe('#D1BE9E');
    expect(tones('sand=3').open).toBe('#C8B494');
    expect(tones('sand=2').open).toBe('#D9C7A7');
    // At dusk each key is one step down its ramp: limestone.3 and limestone.4.
    expect(tones('', 'dusk').open).toBe('#C0AB8B');
  });

  it('the mixed sand is DRAWN: the ground snaps colours to its palette, and the mix is in it', () => {
    // Run 13 drew plain limestone.2 where the mix was handed over: the handed tone was pinned, the drawn one was not.
    // Falsify: drop `paletteExtra` from the coast tones: the first line reads #D9C7A7.
    for (const [query, tod, drawn] of [['', undefined, '#D1BE9E'], ['', 'dusk', '#C0AB8B'], ['sand=3', undefined, '#C8B494'], ['sand=2', undefined, '#D9C7A7']] as const) {
      const t = tones(query, tod);
      expect(quantise(t.open, quantisePalette(t))).toBe(drawn);
    }
    // Only the mix adds a colour; a key alone leaves the palette as it is.
    expect(tones('sand=3').paletteExtra).toBeUndefined();
    expect(quantise('#D1BE9E', quantisePalette({}))).toBe('#D9C7A7');
  });

  it('kurkar is limestone.3 lit and limestone.5 in shade, the field soil terracotta.2 at 0.55, the dust karst.1 at 0.85', () => {
    const t = tones();
    expect([t.rockLit, t.rock]).toEqual(['#C8B494', '#A28C6E']);
    expect([t.earth, t.earthStrength]).toEqual(['#7A3B24', 0.55]);
    expect([t.landDust, t.landDustStrength]).toEqual(['#ABA698', 0.85]);
    expect(t.macroHue).toEqual(['#D9C7A7', '#D1A668']);
    expect(tones('hamra=0.7').earthStrength).toBe(0.7);
  });
});
