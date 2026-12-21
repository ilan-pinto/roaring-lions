import { describe, expect, it } from 'vitest';
import { fx, type StructureType, type WorksRefusal } from '@lions/sim';
import {
  auraChipKey,
  placementRefusalKey,
  refusalKey,
  siteOfSelection,
  siteSelection,
  worksCardModel,
  worksEventNotice,
  worksLegendKeys,
  worksPreview,
  worksRings,
  worksShapeOf,
  type WorksShape,
} from './works-model';

// Oracles are literals read off data/structures.json (radius 4 medic and
// workshop, sight 10 and tunnel radius 10 intel centre), never imported.
const MEDIC: WorksShape = { fw: 2, fh: 2, area: [{ radius: 4 }], sensor: null, contest: null };
const INTEL: WorksShape = { fw: 2, fh: 2, area: [], sensor: { sight: 10, tunnelRadius: 10 }, contest: null };
const WORKSHOP: WorksShape = { fw: 2, fh: 2, area: [{ radius: 4 }, { radius: 4 }], sensor: null, contest: null };
const OUTPOST: WorksShape = { fw: 2, fh: 2, area: [], sensor: null, contest: null };
// The forward camp: the medic's foot area and the workshop's vehicle area (both radius 4, drawn once) and the contest radius, 6 tiles.
const FORWARD: WorksShape = { fw: 2, fh: 2, area: [{ radius: 4 }, { radius: 4 }], sensor: null, contest: 6 };

describe('worksPreview', () => {
  it('the intel centre draws a dashed sight ring and a dotted tunnel ring, both at 10', () => {
    const p = worksPreview(INTEL, 5, 7, null);
    expect(p.rings).toEqual([
      { cx: 6, cy: 8, radius: 10, style: 'dashed' },
      { cx: 6, cy: 8, radius: 10, style: 'dotted' },
    ]);
  });

  it('the medic draws one dashed ring at 4, and the workshop’s two equal areas draw once', () => {
    expect(worksPreview(MEDIC, 0, 0, null).rings).toEqual([{ cx: 1, cy: 1, radius: 4, style: 'dashed' }]);
    expect(worksPreview(WORKSHOP, 0, 0, null).rings).toHaveLength(1);
  });

  it('a type with no aura area or sensor draws no ring', () => {
    expect(worksPreview(OUTPOST, 3, 3, null).rings).toEqual([]);
  });

  it('the pad is the footprint at the top-left tile, and valid only with no reason', () => {
    expect(worksPreview(MEDIC, 9, 4, null).pad).toEqual({ x: 9, y: 4, w: 2, h: 2, valid: true });
    for (const r of ['off_map', 'blocked', 'no_footing', 'not_level', 'overlap', 'seals_passage', 'locked', 'none_left'] as const) {
      const p = worksPreview(MEDIC, 9, 4, r);
      expect(p.pad.valid).toBe(false);
      expect(p.tooltipKey).toBe(`works.refuse.${r}`);
    }
    expect(worksPreview(MEDIC, 9, 4, null).tooltipKey).toBeNull();
  });

  it('draws no fill: neither the pad nor a ring carries a fill key (treatment B)', () => {
    const p = worksPreview(INTEL, 1, 1, null);
    expect(Object.keys(p.pad).sort()).toEqual(['h', 'valid', 'w', 'x', 'y']);
    for (const ring of p.rings) expect(Object.keys(ring).sort()).toEqual(['cx', 'cy', 'radius', 'style']);
  });
});

describe('the forward camp draws its contest ring (treatment B: footprint outline, dashed rings, no fill, no world status mark)', () => {
  it('a placement preview carries the aura ring at 4 and a second dashed ring at 6, centred on the footprint', () => {
    const p = worksPreview(FORWARD, 5, 7, null);
    expect(p.rings).toEqual([
      { cx: 6, cy: 8, radius: 4, style: 'dashed' },
      { cx: 6, cy: 8, radius: 6, style: 'dashed' },
    ]);
    expect(Object.keys(p.pad).sort()).toEqual(['h', 'valid', 'w', 'x', 'y']);
    for (const ring of p.rings) expect(Object.keys(ring).sort()).toEqual(['cx', 'cy', 'radius', 'style']);
  });

  it('a standing forward camp (hover or selection) draws the same two rings; a contest radius equal to an area radius draws once', () => {
    expect(worksRings(FORWARD, 12, 9)).toEqual([
      { cx: 12, cy: 9, radius: 4, style: 'dashed' },
      { cx: 12, cy: 9, radius: 6, style: 'dashed' },
    ]);
    expect(worksRings({ ...FORWARD, area: [{ radius: 6 }] }, 0, 0)).toEqual([{ cx: 0, cy: 0, radius: 6, style: 'dashed' }]);
  });

  it('only a production type gets the legend line that names the outer ring', () => {
    expect(worksLegendKeys(FORWARD)).toEqual(['dock.works.legend.contest']);
    expect(worksLegendKeys({ ...INTEL, contest: 6 })).toEqual(['dock.works.legend.sight', 'dock.works.legend.tunnel', 'dock.works.legend.contest']);
    expect(worksLegendKeys(MEDIC)).toEqual([]);
  });
});

describe('refusalKey', () => {
  it('names every refusal the runtime can return', () => {
    const all: Record<WorksRefusal, string> = {
      not_listed: 'works.refuse.not_listed',
      none_left: 'works.refuse.none_left',
      locked: 'works.refuse.locked',
      unaffordable: 'works.refuse.unaffordable',
      needs_engineers: 'works.refuse.needs_engineers',
      needs_blade: 'works.refuse.needs_blade',
      no_line_slot: 'works.refuse.no_line_slot',
      off_map: 'works.refuse.off_map',
      blocked: 'works.refuse.blocked',
      no_footing: 'works.refuse.no_footing',
      not_level: 'works.refuse.not_level',
      overlap: 'works.refuse.overlap',
      seals_passage: 'works.refuse.seals_passage',
      protected_zone: 'works.refuse.protected_zone',
    };
    for (const [r, key] of Object.entries(all)) expect(refusalKey(r as WorksRefusal)).toBe(key);
  });
});

describe('worksShapeOf', () => {
  it('roots the squared radii back to the authored tiles', () => {
    const type = {
      buildable: { fw: 2, fh: 2 },
      aura: {
        area: [{ radiusSq: fx.from(16) }],
        sensor: { sight: fx.from(10), tunnelRadiusSq: fx.from(100) },
      },
    } as unknown as StructureType;
    expect(worksShapeOf(type)).toEqual({ fw: 2, fh: 2, area: [{ radius: 4 }], sensor: { sight: 10, tunnelRadius: 10 }, contest: null });
  });

  it('a production type carries the contest radius, 6 tiles (36 tile^2, rooted); a type with none carries null', () => {
    const type = { buildable: { fw: 2, fh: 2 }, aura: { area: [{ radiusSq: fx.from(16) }], sensor: null }, production: { roles: null } } as unknown as StructureType;
    expect(worksShapeOf(type).contest).toBe(6);
    expect(worksShapeOf({ buildable: { fw: 2, fh: 2 }, aura: null, production: null } as unknown as StructureType).contest).toBeNull();
  });
});

describe('worksMarkSvg', () => {
  it('draws six distinct currentColor marks with no colour literal', async () => {
    const { worksMarkSvg, WORKS_MARK_IDS } = await import('./mark');
    expect(WORKS_MARK_IDS).toEqual(['kdf_medic_station', 'kdf_outpost', 'kdf_intel_centre', 'kdf_aid_post', 'kdf_forward_camp', 'kdf_workshop']);
    const svgs = WORKS_MARK_IDS.map((id) => worksMarkSvg(id, 16));
    expect(new Set(svgs).size).toBe(6);
    for (const svg of svgs) {
      expect(svg).toContain('stroke="currentColor"');
      expect(svg).not.toMatch(/#[0-9a-fA-F]{3,6}|rgb/);
    }
  });
});

describe('works rings, legend, chips, card, feed', () => {
  it('worksRings centres on the given point (a standing works), same set as the preview', () => {
    expect(worksRings(INTEL, 12, 9)).toEqual([
      { cx: 12, cy: 9, radius: 10, style: 'dashed' },
      { cx: 12, cy: 9, radius: 10, style: 'dotted' },
    ]);
    expect(worksRings(OUTPOST, 12, 9)).toEqual([]);
  });

  it('the legend names sight and tunnel for the intel centre only', () => {
    expect(worksLegendKeys(INTEL)).toEqual(['dock.works.legend.sight', 'dock.works.legend.tunnel']);
    expect(worksLegendKeys(MEDIC)).toEqual([]);
  });

  // REGEN_FRAC is 16 (0.00024 of hp a tick): the literal, not the import.
  it('the medic chip needs a foot unit, a heal rate ABOVE the field-regen floor, and hp below max', () => {
    const base = { domain: 0, healRate: 100, hp: 5, maxHp: 10, compAt: 0, componentKilled: false };
    expect(auraChipKey(base)).toBe('hud.card.chip.medic');
    expect(auraChipKey({ ...base, healRate: 16 })).toBeNull(); // field regen alone does not light it
    expect(auraChipKey({ ...base, healRate: 0 })).toBeNull();
    expect(auraChipKey({ ...base, hp: 10 })).toBeNull();
  });

  it('the workshop chip is for a vehicle: healed, or a killed component in a repair area', () => {
    const base = { domain: 1, healRate: 100, hp: 5, maxHp: 10, compAt: 0, componentKilled: false };
    expect(auraChipKey(base)).toBe('hud.card.chip.workshop');
    expect(auraChipKey({ ...base, healRate: 0, compAt: 600, componentKilled: true })).toBe('hud.card.chip.workshop');
    expect(auraChipKey({ ...base, healRate: 0, compAt: 600, componentKilled: false })).toBeNull();
    expect(auraChipKey({ ...base, domain: 0 })).toBe('hud.card.chip.medic');
  });

  it('the card refund is (cost x (ONE - progress)) >> 16, whole units', () => {
    // 300 logistics, 25% built: 300 * 0.75 = 225.
    expect(worksCardModel('Workshop', 16384, 65536, 300)).toEqual({ name: 'Workshop', percent: 25, refund: 225, tiles: null });
    expect(worksCardModel('Workshop', 0, 65536, 300).refund).toBe(300);
    // 10 logistics, one third built (21845): 10 * 43691 >> 16 = 6 (truncated).
    expect(worksCardModel('X', 21845, 65536, 10).refund).toBe(6);
  });

  it('a run tile (GH-73 B2): the run percent, its tiles, and the runtime refund for the whole run', () => {
    // 4 tiles, 1 finished, the cursor tile half built: (1 + 0.5) / 4 = 37.5%, floored to 37. The refund is the runtime's.
    expect(worksCardModel('Wire', 32768, 65536, 10, { tiles: 4, built: 1, refund: 25 })).toEqual({
      name: 'Wire', percent: 37, refund: 25, tiles: { built: 1, total: 4 },
    });
    // Nothing staked yet: 0%, and the whole price back.
    expect(worksCardModel('Wire', 0, 65536, 40, { tiles: 4, built: 0, refund: 40 })).toEqual({
      name: 'Wire', percent: 0, refund: 40, tiles: { built: 0, total: 4 },
    });
  });

  it('the feed escapes a structure name', () => {
    const started = { kind: 'works', tick: 1, phase: 'started', typeId: 'x', site: 0, builder: 3, refund: 0 } as const;
    const [html] = worksEventNotice(started, '<b>Tent</b>')!;
    expect(html).not.toContain('<b>Tent</b>');
    expect(html).toContain('&lt;b&gt;Tent&lt;/b&gt;');
    expect(html).toContain('works begun');
  });

  it('a refusal names its reason', () => {
    const refused = { kind: 'works', tick: 1, phase: 'refused', typeId: 'x', site: -1, builder: -1, refund: 100, reason: 'overlap' } as const;
    expect(worksEventNotice(refused, 'Tent')![0]).toContain('occupied');
  });

  it('GH-1798: a full structure table reads as its own line, not a raw key', () => {
    const refused = { kind: 'works', tick: 1, phase: 'refused', typeId: 'x', site: -1, builder: -1, refund: 100, reason: 'no_structure_slot' } as const;
    const [html, tone] = worksEventNotice(refused, 'Tent')!;
    expect(html).toContain('no room for more works');
    expect(html).not.toContain('works.refuse');
    expect(tone).toBe('bad');
  });
});

describe('the works selection encoding', () => {
  it('a structure row and nothing are never a site; a site round-trips', () => {
    expect(siteOfSelection(-1)).toBe(-1);
    expect(siteOfSelection(0)).toBe(-1);
    expect(siteOfSelection(12)).toBe(-1);
    expect(siteSelection(0)).toBe(-2);
    expect(siteSelection(5)).toBe(-7);
    expect(siteOfSelection(-2)).toBe(0);
    expect(siteOfSelection(-7)).toBe(5);
  });
});

describe('placementRefusalKey (GH-73 B3)', () => {
  it('a seal names the ground the runtime says it cuts off; no kind keeps the plain seal line; other refusals never ask', () => {
    let asked = 0;
    const kind = (k: 'start' | 'supply' | 'objective' | 'line' | null) => () => {
      asked++;
      return k;
    };
    expect(placementRefusalKey('seals_passage', kind('supply'))).toBe('works.refuse.seal.supply');
    expect(placementRefusalKey('seals_passage', kind('line'))).toBe('works.refuse.seal.line');
    expect(placementRefusalKey('seals_passage', kind(null))).toBe('works.refuse.seals_passage');
    expect(asked).toBe(3);
    expect(placementRefusalKey('protected_zone', kind('start'))).toBe('works.refuse.protected_zone');
    expect(asked).toBe(3);
  });
  it('every seal kind has a line in en.json', async () => {
    const en = (await import('../i18n/en.json')).default as Record<string, string>;
    for (const k of ['start', 'supply', 'objective', 'line']) expect(en[`works.refuse.seal.${k}`], k).toBeTruthy();
    expect(en['works.refuse.protected_zone']).toBeTruthy();
  });
});
