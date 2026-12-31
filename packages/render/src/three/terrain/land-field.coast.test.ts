/**
 * GH-3325, the coastal plain's ground: the land field with `landFields` (field soil in R, house dust in G). Each spec
 * names its one-line falsification.
 */
import { describe, expect, it } from 'vitest';
import { DECOR_RIDGE } from './shared';
import { buildLandField, landDustAt, landFieldAt, landFieldEdgeAt, landHouseDistance, LAND_DUST_REACH, LAND_FIELD_HOUSE_HI, LAND_FIELD_HOUSE_LO, LAND_SIZE } from './land-field';
import { isClumpFeature } from './clumps';
import type { TerrainInput } from './types';

const W = 48;
function input(over: Partial<TerrainInput> = {}): TerrainInput {
  return { width: W, height: W, decor: new Uint8Array(W * W), elevation: null, blocked: new Uint8Array(W * W), cover: new Uint8Array(W * W), ...over };
}
/** One 2 x 2 building at tiles (20..21, 20..21) and one cliff tile at (40, 40). */
function town(): TerrainInput {
  const blocked = new Uint8Array(W * W);
  const decor = new Uint8Array(W * W);
  for (const [x, y] of [[20, 20], [21, 20], [20, 21], [21, 21]] as const) blocked[y * W + x] = 1;
  blocked[40 * W + 40] = 1;
  decor[40 * W + 40] = DECOR_RIDGE;
  return input({ blocked, decor, landFields: true });
}
const at = (f: { data: Uint8Array }, px: number, pz: number, ch: number): number =>
  f.data[(Math.floor((pz / W) * LAND_SIZE) * LAND_SIZE + Math.floor((px / W) * LAND_SIZE)) * 4 + ch] as number;

describe('GH-3325: the coastal plain\'s land field', () => {
  it('a building is a blocked tile that is not a cliff, and the distance is to its edge', () => {
    const t = town();
    // Falsify: drop `!isCliff` from `isHouse`: the cliff tile at (40, 40) counts as a building.
    expect(landHouseDistance(t, 40.5, 38.5)).toBe(Infinity);
    expect(landHouseDistance(t, 20.5, 20.5)).toBe(0);
    expect(landHouseDistance(t, 23.5, 20.5)).toBeCloseTo(1.5, 6);
    expect(landHouseDistance(t, 30.5, 20.5)).toBe(Infinity);
  });

  it('field soil keeps off the houses and covers about a third of an empty plain, in whole patches', () => {
    // Falsify: make `landFieldAt` ignore `away` (return the noise share alone): the first two lines fail.
    // (3.5, 3.5) is inside a patch: the share is whole away from a house, and nothing beside one.
    expect(landFieldAt(3.5, 3.5, Infinity)).toBeGreaterThan(0.9);
    expect(landFieldAt(3.5, 3.5, LAND_FIELD_HOUSE_LO)).toBe(0);
    expect(landFieldAt(3.5, 3.5, 0)).toBe(0);
    // LITERALS: none within 4 tiles of a building, whole from 6. Falsify: `LAND_FIELD_HOUSE_LO` -> 2, or `_HI` -> 8.
    expect(landFieldAt(3.5, 3.5, 4)).toBe(0);
    expect(landFieldAt(3.5, 3.5, 4.5)).toBeGreaterThan(0);
    expect(landFieldAt(3.5, 3.5, 6)).toBe(landFieldAt(3.5, 3.5, Infinity));
    expect(landFieldAt(3.5, 3.5, 5.5)).toBeLessThan(landFieldAt(3.5, 3.5, Infinity));
    let full = 0;
    let none = 0;
    let edge = 0;
    for (let y = 0; y < W; y++) {
      for (let x = 0; x < W; x++) {
        const v = landFieldAt(x + 0.5, y + 0.5, Infinity);
        expect(landFieldAt(x + 0.5, y + 0.5, LAND_FIELD_HOUSE_HI)).toBe(v);
        if (v >= 0.9) full++;
        else if (v <= 0.1) none++;
        if (landFieldEdgeAt(x + 0.5, y + 0.5)) edge++;
      }
    }
    const n = W * W;
    // Falsify: raise `LAND_FIELD_LO` to 0.3 (and HI with it): under a tenth of the plain is field.
    expect(full / n).toBeGreaterThan(0.2);
    expect(full / n).toBeLessThan(0.5);
    expect(none / n).toBeGreaterThan(0.35);
    // The soft edge is a minority of the ground, and it is exactly the tiles that are neither.
    expect(edge).toBe(n - full - none);
    expect(edge / n).toBeLessThan(0.25);
  });

  it('dust lies against a building and is gone at its reach', () => {
    // Falsify: drop `1 - ` from `landDustAt` (the share then grows with the distance): the first line fails.
    expect(landDustAt(5.5, 5.5, 0)).toBeGreaterThanOrEqual(0.6);
    expect(landDustAt(5.5, 5.5, LAND_DUST_REACH / 2)).toBeGreaterThan(0.25);
    expect(landDustAt(5.5, 5.5, LAND_DUST_REACH)).toBe(0);
    expect(landDustAt(5.5, 5.5, Infinity)).toBe(0);
    // LITERAL: the reach is 2 tiles. Falsify: `LAND_DUST_REACH` -> 3.
    expect(landDustAt(5.5, 5.5, 2)).toBe(0);
    expect(landDustAt(5.5, 5.5, 1.9)).toBeGreaterThan(0);
  });

  it('no field soil on a camp\'s ground, and the same soil as before three tiles from it', () => {
    // A camp's ground (the second bit of `treeClear`) on tiles 4..15 x 4..15 of an empty plain.
    const clear = new Uint8Array(W * W);
    for (let y = 4; y < 16; y++) for (let x = 4; x < 16; x++) clear[y * W + x] = 3;
    const free = buildLandField(input({ landFields: true }));
    const camp = buildLandField(input({ landFields: true, treeClear: clear }));
    let onCampBefore = 0;
    let far = 0;
    for (let y = 0; y < W; y++) {
      for (let x = 0; x < W; x++) {
        const inCamp = x >= 4 && x < 16 && y >= 4 && y < 16;
        const away = x < 1 || x >= 19 || y < 1 || y >= 19;
        for (const [px, pz] of [[x + 0.25, y + 0.25], [x + 0.75, y + 0.75]] as const) {
          if (inCamp) {
            onCampBefore = Math.max(onCampBefore, at(free, px, pz, 0));
            // Falsify: drop the `* smoothstep(0, LAND_FIELD_CAMP_TILES, landCampDistance(...))` factor in `buildLandField`.
            expect(at(camp, px, pz, 0)).toBe(0);
          } else if (away) {
            expect(at(camp, px, pz, 0)).toBe(at(free, px, pz, 0));
            far = Math.max(far, at(camp, px, pz, 0));
          }
        }
      }
    }
    // The check can fail: without the camp there IS field soil on those tiles, and there is soil elsewhere with it.
    expect(onCampBefore).toBeGreaterThan(128);
    expect(far).toBeGreaterThan(128);
    // A mask with the first bit alone (a tree's reach, no camp) moves nothing.
    const reach = buildLandField(input({ landFields: true, treeClear: clear.map((v) => (v === 0 ? 0 : 1)) }));
    expect(Buffer.from(reach.data).equals(Buffer.from(free.data))).toBe(true);
  });

  it('the field writes soil to R and dust to G on open ground only, and no pocket; without the option G stays 0', () => {
    const f = buildLandField(town());
    // Beside the building: dust, and no field soil.
    expect(at(f, 22.6, 20.5, 1)).toBeGreaterThan(100);
    expect(at(f, 22.6, 20.5, 0)).toBe(0);
    // On the building and on the cliff: nothing.
    for (const [px, pz] of [[20.5, 20.5], [40.5, 40.5]] as const) for (const ch of [0, 1, 2]) expect(at(f, px, pz, ch)).toBe(0);
    let soil = 0;
    let dust = 0;
    for (let o = 0; o < f.data.length; o += 4) {
      if ((f.data[o] as number) > 128) soil++;
      if ((f.data[o + 1] as number) > 0) dust++;
      // Falsify: write `landTopPocketAt` to B in the fields branch: the cliff tile's texels carry a pocket.
      expect(f.data[o + 2]).toBe(0);
    }
    expect(soil / (LAND_SIZE * LAND_SIZE)).toBeGreaterThan(0.2);
    // Dust is a ring two tiles wide round a 2 x 2 building: under 36 of 2,304 tiles.
    expect(dust / (LAND_SIZE * LAND_SIZE)).toBeLessThan(36 / (W * W));
    expect(dust).toBeGreaterThan(0);
    // The highland's field (no option) has no G at all, building or not.
    const t = town();
    const plain = buildLandField({ ...t, landFields: undefined });
    for (let o = 1; o < plain.data.length; o += 4) expect(plain.data[o]).toBe(0);
  });

  it('a field patch\'s edge is a feature the plain\'s scrub gathers at, with the option and only with it', () => {
    // An empty plain has no other feature: no ridge, knoll, grove, boulder or step.
    let onEdge = 0;
    let off = 0;
    for (let y = 0; y < W; y++) {
      for (let x = 0; x < W; x++) {
        const edge = landFieldEdgeAt(x + 0.5, y + 0.5);
        // Falsify: drop the `landFieldEdgeAt` line from `isClumpFeature`: no tile of the plain is a feature.
        expect(isClumpFeature(input({ landFields: true }), x, y), `${x},${y}`).toBe(edge);
        // Falsify: drop `input.landFields === true &&` from that line: the highland's plain grows features too.
        expect(isClumpFeature(input(), x, y), `${x},${y}`).toBe(false);
        if (edge) onEdge++;
        else off++;
      }
    }
    expect(onEdge).toBeGreaterThan(100);
    expect(off).toBeGreaterThan(1000);
  });
});
