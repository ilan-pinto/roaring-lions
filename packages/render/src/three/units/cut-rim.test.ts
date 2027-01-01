import { describe, expect, it } from 'vitest';
import { CUT_RIM_JITTER_TILES, CUT_RIM_WALL_TILES } from './building-cutaway';
import { CUT_RIM_MARGIN_TILES, GARRISON_FIGURE_HEIGHT_TILES, keptWallAbove, keptWallHeight, lowestSlabBottom, topFloorLevel } from './cut-rim';

/** A quad (two triangles) at height y over [0, w] x [0, d], facing down (ny < 0) or up. */
function slab(y: number, w: number, d: number, down: boolean): number[] {
  const a = [0, y, 0];
  const b = [w, y, 0];
  const c = [w, y, d];
  const e = [0, y, d];
  // (a, b, c) has normal -y (down); (a, c, b) +y.
  return down ? [...a, ...b, ...c, ...a, ...c, ...e] : [...a, ...c, ...b, ...a, ...e, ...c];
}

describe('lowestSlabBottom: the lowest horizontal deck that spans the footprint', () => {
  it('finds a house\'s ground-storey ceiling and ignores the floor, a window sill and the decks above it', () => {
    const p = [
      ...slab(0, 4, 3, true), // the floor's underside: under SLAB_MIN_HEIGHT_TILES
      ...slab(1.28, 3.6, 2.6, true), // the ceiling, ~80% of the footprint
      ...slab(1.37, 4, 3, false), // the slab's top, higher than its underside
      ...slab(0.9, 0.5, 0.3, true), // a window sill, a sliver
      ...slab(2.6, 4, 3, true), // the roof's underside, higher
    ];
    expect(lowestSlabBottom(p, null, 0)).toBeCloseTo(1.28, 1);
  });
  it('is measured above the ground the building stands on', () => {
    const p = slab(11.28, 4, 3, true).concat(slab(10, 4, 3, true));
    expect(lowestSlabBottom(p, null, 10)).toBeCloseTo(1.28, 1);
  });
  it('reads an indexed triangle list', () => {
    const verts = [0, 1.28, 0, 4, 1.28, 0, 4, 1.28, 3, 0, 1.28, 3];
    expect(lowestSlabBottom(verts, [0, 1, 2, 0, 2, 3], 0)).toBeCloseTo(1.28, 1);
  });
  it('a roof that is ONE up-facing plane is a slab too (the hall\'s deck): the cut must go below it', () => {
    expect(lowestSlabBottom(slab(0.87, 4, 3, false), null, 0)).toBeCloseTo(0.88, 1);
  });
  it('is Infinity with no slab at all (nothing horizontal over the floor)', () => {
    expect(lowestSlabBottom(slab(0.3, 4, 3, false).concat(slab(0.4, 0.5, 0.4, true)), null, 0)).toBe(Infinity);
    expect(lowestSlabBottom([], null, 0)).toBe(Infinity);
  });
});

describe('keptWallHeight: min(0.9 t, lowest slab - margin)', () => {
  it('the margin covers the ragged top and a hand', () => {
    // The numbers, as literals: the jitter is 0.12 t and the margin 0.16 t (the jitter plus a hand's 0.04), not read back from the constants.
    expect(CUT_RIM_JITTER_TILES).toBe(0.12);
    expect(CUT_RIM_MARGIN_TILES).toBeCloseTo(0.16, 12);
    expect(CUT_RIM_WALL_TILES).toBe(0.9);
  });
  it('never over 0.9 t, and a slab keeps the rim and its ragged top under it', () => {
    expect(keptWallHeight(Infinity)).toBe(0.9);
    expect(keptWallHeight(1.28)).toBe(0.9);
    expect(keptWallHeight(1.0)).toBeCloseTo(0.84, 12);
    for (const slabY of [0.7, 0.9, 1.0, 1.28]) expect(keptWallHeight(slabY) + CUT_RIM_JITTER_TILES).toBeLessThan(slabY);
  });
  it('never under 0.2 t', () => {
    expect(keptWallHeight(0.3)).toBe(0.2);
  });
});

describe('topFloorLevel: where the top occupied floor stands (the garrison roof cut)', () => {
  /** A two-storey house: floor slab 1.60-1.68, roof deck 2.96-3.08, a ridge to 4.2. */
  const house = [...slab(1.6, 4, 4, true), ...slab(1.68, 4, 4, false), ...slab(2.96, 4, 4, true), ...slab(3.08, 4, 4, false), ...slab(4.2, 0.1, 0.1, false)];
  it('one floor: the ground, nothing lifted', () => {
    expect(topFloorLevel(house, null, 0, 1).floor).toBe(0);
  });
  it('two floors: the upper face of the first interior slab, with the roof deck as the ceiling', () => {
    const lv = topFloorLevel(house, null, 0, 2);
    expect(lv.floor).toBeCloseTo(1.68, 1);
    expect(lv.ceiling).toBeCloseTo(2.96, 1);
    expect(keptWallAbove(lv.floor, lv.ceiling)).toBeCloseTo(0.9, 5);
  });
  it('three floors on a mesh that models only its roof deck: two thirds of the way up it', () => {
    const apartment = [...slab(6.48, 5, 5, true), ...slab(6.52, 5, 5, false), ...slab(7.7, 0.1, 0.1, false)];
    const lv = topFloorLevel(apartment, null, 0, 3);
    expect(lv.floor).toBeCloseTo((2 / 3) * 6.48, 1);
    expect(lv.floor).toBeGreaterThan(topFloorLevel(apartment, null, 0, 2).floor);
  });
  it('a lone roof deck is not an interior floor', () => {
    expect(topFloorLevel(slab(1.28, 4, 4, false).concat(slab(1.4, 0.1, 0.1, false)), null, 0, 2).floor).toBeCloseTo(0.64, 1);
  });
  it('the kept wall above a floor stays under the next slab', () => {
    expect(keptWallAbove(1.68, 2.3)).toBeCloseTo(2.3 - 1.68 - CUT_RIM_MARGIN_TILES, 5);
  });
  describe('floorShare (GH-1704): an authored share of the deck, on the fallback only', () => {
    /** The hall: a lone roof deck at 0.88 t on a 2-floor type, its ridge to 1.52. */
    const hall = [...slab(0.88, 3, 3, true), ...slab(0.88, 3, 3, false), ...slab(1.52, 0.1, 0.1, false)];
    it('replaces (floors-1)/floors where the mesh models no interior floor', () => {
      expect(topFloorLevel(hall, null, 0, 2).floor).toBeCloseTo(0.44, 2);
      expect(topFloorLevel(hall, null, 0, 2, 0.3).floor).toBeCloseTo(0.264, 3);
    });
    it('is a share, so the deck above it stays the ceiling and the figure then fits under it', () => {
      const lv = topFloorLevel(hall, null, 0, 2, 0.3);
      expect(lv.modelled).toBe(false);
      expect(lv.ceiling).toBeCloseTo(0.88, 2);
      expect(lv.ceiling - lv.floor).toBeGreaterThan(GARRISON_FIGURE_HEIGHT_TILES);
    });
    it('is ignored where the mesh models the floor (the drawn slab is the truth), on one floor, and when it is not a share', () => {
      const house = [...slab(1.6, 4, 4, true), ...slab(1.68, 4, 4, false), ...slab(2.96, 4, 4, true), ...slab(3.08, 4, 4, false), ...slab(4.2, 0.1, 0.1, false)];
      expect(topFloorLevel(house, null, 0, 2, 0.3).floor).toBeCloseTo(1.68, 1);
      expect(topFloorLevel(hall, null, 0, 1, 0.3).floor).toBe(0);
      for (const bad of [0, 1, -0.2, 1.5, NaN]) expect(topFloorLevel(hall, null, 0, 2, bad).floor, String(bad)).toBeCloseTo(0.44, 2);
    });
  });
  it('a mesh with no deck at all (the camp) has no upper floor: its garrison stands on the ground, whatever `floors` or a share says (GH-1868)', () => {
    // Two vertical walls 4 t x 4 t, 1.3 t high, and not one horizontal triangle: a footprint, a highest vertex, no slab.
    const camp = [0, 0, 0, 4, 0, 0, 4, 1.3, 0, 0, 0, 0, 0, 0, 4, 0, 1.3, 4];
    for (const [floors, share] of [[2, undefined], [2, 0.4], [3, undefined]] as const) {
      expect(topFloorLevel(camp, null, 0, floors, share)).toEqual({ floor: 0, ceiling: Infinity, modelled: true, open: true });
    }
    // One deck anywhere and it is a roofed building again; a one-storey type is never asked.
    expect(topFloorLevel([...camp, ...slab(1.2, 4, 4, false)], null, 0, 2)).toMatchObject({ open: false, modelled: false });
    expect(topFloorLevel(camp, null, 0, 1).open).toBe(false);
    expect(topFloorLevel(house, null, 0, 2).open).toBe(false);
  });
  it('modelled: true where the mesh has a slab at the top floor (the house), false on the fallback (the apartment deck, a lone roof)', () => {
    expect(topFloorLevel(house, null, 0, 2).modelled).toBe(true);
    expect(topFloorLevel([...slab(6.48, 5, 5, true), ...slab(6.52, 5, 5, false)], null, 0, 3).modelled).toBe(false);
    expect(topFloorLevel(house, null, 0, 1).modelled).toBe(true);
  });
});
