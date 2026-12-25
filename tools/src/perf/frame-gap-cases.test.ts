import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { missions } from '@lions/data/content';
import { caseOf } from './frame-gap-cases';

describe('GH-3181: the pages the frame-gap tool can open', () => {
  it('reads a base and its suffixes in any order', () => {
    expect(caseOf('jeep1x')).toEqual({
      name: 'jeep1x',
      mission: 'jurf_nadi_2_foothold',
      sync: false,
      names: false,
      cpu: false,
      kind: 'order',
      unit: 'jeep_shoded',
      speed: 1,
      press: false,
      menu: false,
    });
    expect(caseOf('drone2x+press+sync')).toMatchObject({ unit: 'recon_drone', speed: 2, press: true, sync: true, names: false });
    expect(caseOf('eq-live+names')).toEqual({
      name: 'eq-live+names',
      mission: 'ein_qasab_3_buildup',
      sync: false,
      names: true,
      cpu: false,
      kind: 'qasab',
      live: true,
    });
    expect(caseOf('eq-ff')).toMatchObject({ kind: 'qasab', live: false });
    expect(() => caseOf('eq-live+nowarm')).toThrow(/unknown suffix \+nowarm/);
  });

  it('refuses what it does not know, before any browser starts', () => {
    expect(() => caseOf('jeep3x')).toThrow(/unknown case jeep3x/);
    expect(() => caseOf('jeep1x+trace')).toThrow(/unknown suffix \+trace/);
    expect(caseOf('eq-live+cpu+names')).toMatchObject({ cpu: true, names: true, sync: false });
    expect(caseOf('jeep1x+cpu')).toMatchObject({ cpu: true, press: false, menu: false });
    expect(caseOf('jeep1x+menu')).toMatchObject({ menu: true, press: false });
    expect(() => caseOf('eq-live+menu')).toThrow(/order page/);
    expect(() => caseOf('jeep1x+sync+sync')).toThrow(/twice/);
    expect(() => caseOf('eq-ff+press')).toThrow(/\+press and \+menu are for an order page/);
  });

  it('names units and missions that ship', () => {
    for (const n of ['jeep1x', 'jeep2x', 'eitan1x', 'drone1x', 'drone2x', 'eq-live']) {
      const c = caseOf(n);
      expect(Object.keys(missions)).toContain(c.mission);
      if (c.kind === 'order') expect(Object.keys(units)).toContain(c.unit);
    }
  });
});
