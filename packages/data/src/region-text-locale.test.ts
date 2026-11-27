// applyRegionTextLocale: the region faction and doctrine overlay (GH-1406). See index.ts's header on this section.
import { describe, expect, it } from 'vitest';
import worldJson from '../../../data/campaign/world.json';
import { applyRegionTextLocale, type RegionTextLocaleOverlay } from './index';

const world = {
  name: 'The Sahar Basin',
  regions: [
    { id: 'marj', name: 'The Marj Strip', faction: 'Ashwar Front', doctrine: 'tunnels, IEDs', towns: [{ id: 't1' }] },
    { id: 'sur', name: 'Sur', faction: 'Sarim Brigades', doctrine: 'rockets', towns: [] },
  ],
};

describe('applyRegionTextLocale', () => {
  it('replaces the faction and the doctrine of the region it names, and nothing else', () => {
    const out = applyRegionTextLocale(world, { marj: { faction: 'Front Ashwar', doctrine: 'tunnels, EEI' } });
    expect(out.regions[0]).toEqual({ ...world.regions[0], faction: 'Front Ashwar', doctrine: 'tunnels, EEI' });
    expect(out.regions[0].towns).toBe(world.regions[0].towns);
    expect(out.regions[1]).toBe(world.regions[1]);
    expect(out.name).toBe(world.name);
  });
  it('falls back to English per field', () => {
    expect(applyRegionTextLocale(world, { marj: { faction: 'Front Ashwar' } }).regions[0]).toEqual({ ...world.regions[0], faction: 'Front Ashwar' });
    expect(applyRegionTextLocale(world, { marj: { doctrine: 'tunnels, EEI' } }).regions[0]).toEqual({ ...world.regions[0], doctrine: 'tunnels, EEI' });
  });
  it('returns the world BY REFERENCE for a null overlay, an absent id, an empty entry, an empty text, a text equal to the English and a src-only entry', () => {
    expect(applyRegionTextLocale(world, null)).toBe(world);
    expect(applyRegionTextLocale(world, {})).toBe(world);
    expect(applyRegionTextLocale(world, { other: { faction: 'X' } })).toBe(world);
    expect(applyRegionTextLocale(world, { marj: {} })).toBe(world);
    expect(applyRegionTextLocale(world, { marj: { faction: '', doctrine: '' } })).toBe(world);
    expect(applyRegionTextLocale(world, { marj: { faction: 'Ashwar Front' } })).toBe(world);
    expect(applyRegionTextLocale(world, { marj: { src: { faction: 'ab12cd34' } } })).toBe(world);
  });
  it('never reaches the prototype: a region id that is a built-in member finds no entry', () => {
    const odd = { regions: [{ id: 'constructor', faction: 'F', doctrine: 'D' }] };
    expect(applyRegionTextLocale(odd, {})).toBe(odd);
    const proto = Object.prototype as unknown as Record<string, unknown>;
    proto.faction = 'INHERITED';
    try {
      expect(applyRegionTextLocale(odd, {} as RegionTextLocaleOverlay)).toBe(odd);
    } finally {
      delete proto.faction;
    }
  });
  it('does not touch the source world, and works on the real campaign world', () => {
    const before = JSON.stringify(worldJson);
    const first = worldJson.regions[0];
    const out = applyRegionTextLocale(worldJson, { [first.id]: { faction: 'Changed', doctrine: 'Changed' } });
    expect(out).not.toBe(worldJson);
    expect(out.regions[0].faction).toBe('Changed');
    expect(out.regions.slice(1)).toEqual(worldJson.regions.slice(1));
    expect(JSON.stringify(worldJson)).toBe(before);
  });
});
