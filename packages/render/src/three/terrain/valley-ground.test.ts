/**
 * GH-3393: the wet valley's two layers (mud and wet stone), read from the map's water and rock and from nothing else.
 * The grid is literal: a 16 x 8 map with a marsh column at x = 3, a ridge tile at (12, 2) and one cover tile beside the water.
 * Each spec names its one-line falsification.
 */
import { describe, expect, it } from 'vitest';
import { buildLandField } from './land-field';
import { isClumpFeature } from './clumps';
import { decorPlacements } from './decor-place';
import { DECOR_MARSH, DECOR_RIDGE } from './shared';
import type { TerrainInput } from './types';

const W = 16;
const H = 8;

function grid(water: boolean, rock = true): TerrainInput {
  const decor = new Uint8Array(W * H);
  const blocked = new Uint8Array(W * H);
  const cover = new Uint8Array(W * H);
  if (water) {
    for (let y = 0; y < H; y++) {
      decor[y * W + 3] = DECOR_MARSH;
      cover[y * W + 3] = 1;
    }
  }
  if (rock) {
    decor[2 * W + 12] = DECOR_RIDGE;
    blocked[2 * W + 12] = 1;
  }
  cover[5 * W + 4] = 2;
  return {
    width: W,
    height: H,
    decor,
    elevation: new Uint8Array(W * H),
    blocked,
    cover,
    boulder: new Uint8Array(W * H),
    landFields: true,
    valley: true,
  };
}

const FIELDS = new WeakMap<TerrainInput, ReturnType<typeof buildLandField>>();
/** `[mud, stone]`, 0 to 255, in the field's texel over a world point. */
function at(input: TerrainInput, px: number, pz: number): [number, number] {
  let field = FIELDS.get(input);
  if (field === undefined) FIELDS.set(input, (field = buildLandField(input)));
  const { size, data } = field;
  const i = Math.min(size - 1, Math.floor((px / input.width) * size));
  const j = Math.min(size - 1, Math.floor((pz / input.height) * size));
  return [data[(j * size + i) * 4] as number, data[(j * size + i) * 4 + 1] as number];
}

/** The mean of `[mud, stone]` over a column of points `px` across. */
function column(input: TerrainInput, px: number): [number, number] {
  let mud = 0;
  let stone = 0;
  let n = 0;
  for (let pz = 0.25; pz < H; pz += 0.25) {
    if (pz > 4.5 && pz < 6.5) continue; // the cover tile's rows
    const [r, g] = at(input, px, pz);
    mud += r;
    stone += g;
    n++;
  }
  return [mud / n, stone / n];
}

describe('GH-3393: the wet valley', () => {
  it('lies silt on a rim at the water and nowhere a unit stands off it', () => {
    // Falsify: `VALLEY_MUD_REACH` -> 0 (no rim), or -> 2.2 with `VALLEY_MUD_FULL` 0.9 (the first picture's, which hid the Sarim).
    const wet = grid(true, false);
    expect(column(wet, 4.15)[0]).toBeGreaterThan(120);
    for (let px = 4.75; px < W; px += 0.5) expect(column(wet, px)[0], `x ${px}`).toBe(0);
  });

  it('lies wet stones at the water\'s edge only', () => {
    // Falsify: `VALLEY_STRAND_REACH` -> 3: stones two tiles out.
    const wet = grid(true, false);
    expect(column(wet, 4.15)[1]).toBeGreaterThan(90);
    expect(column(wet, 6.5)[1]).toBe(0);
    const dry = grid(false, false);
    for (let px = 0.5; px < W; px += 1) expect(column(dry, px)[1], `x ${px}`).toBe(0);
  });

  it('lies fallen stones at the foot of rock', () => {
    // Falsify: `VALLEY_SCREE_REACH` -> 0.
    expect(at(grid(false, true), 11.8, 2.5)[1]).toBeGreaterThan(90);
    expect(at(grid(false, false), 11.8, 2.5)[1]).toBe(0);
  });

  it('puts no stones in the middle of a cover tile, and paints nothing on rock', () => {
    // Falsify: drop the open-ground share on the stone byte.
    const wet = grid(true);
    expect(at(wet, 4.5, 5.5)[1]).toBeLessThan(10);
    expect(at(wet, 12.5, 2.5)).toEqual([0, 0]);
  });

  it('clears the mud off a camp\'s ground', () => {
    // Falsify: drop the camp share on the mud byte.
    const clear = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 4; x < 9; x++) clear[y * W + x] = 2;
    const camp = { ...grid(true, false), treeClear: clear };
    expect(column(camp, 4.15)[0]).toBeLessThan(5);
  });

  it('gathers plants at the water, in a valley only', () => {
    // Falsify: drop the marsh test in `isClumpFeature`.
    const wet = grid(true, false);
    expect(isClumpFeature(wet, 3, 1)).toBe(true);
    expect(isClumpFeature({ ...wet, valley: undefined }, 3, 1)).toBe(false);
  });

  it('heaps no loose stones on the open floor, where a heap would read as cover', () => {
    // Falsify: drop the valley test beside `emitStoneGroup`.
    const n = 48;
    const flat: TerrainInput = {
      width: n,
      height: n,
      decor: new Uint8Array(n * n),
      elevation: new Uint8Array(n * n),
      blocked: new Uint8Array(n * n),
      cover: new Uint8Array(n * n),
      boulder: new Uint8Array(n * n),
      openScatter: { tree: 'oak', treePlain: 0, treeFoothill: 0, boulderPlain: 0.01, boulderFoothill: 0.03, bush: 0, chipPlain: 0.04, chipFoothill: 0.08, chipCluster: 0.3, sandKeep: 0 },
      clumps: true,
      landFields: true,
    };
    const stones = (input: TerrainInput): number => decorPlacements(input).filter((p) => p.family === 'boulder').length;
    expect(stones(flat)).toBeGreaterThan(3);
    expect(stones({ ...flat, valley: true })).toBe(0);
  });
});
