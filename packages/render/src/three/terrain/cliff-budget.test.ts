/**
 * GH-3389, the cliffs' budget on a made-up map: which tiles `cliffContext` leaves plain when a map cannot afford to cut
 * them all (`CLIFF_BUDGET_TRIANGLES` in `cliff.ts`). The shipped maps are held in `packages/app/src/land-hills.test.ts`;
 * on them every tile left plain is three tiles inside the rock, so they cannot show that a step over OPEN ground stays cut.
 *
 * The map, 32 by 32, all ridge rock but one tile. Oracles are literals.
 *   - East of column 8: rows of level 5 and 4 by turns, so every even row is a bench step with a face to the south: 384
 *     steps the camera sees, far over the budget on their own.
 *   - West of column 8: level 6, level 7 from row 16 down and level 9 from row 24 down. Row 16's tiles in columns 0 to 6
 *     step down one level to the north and nowhere else: bench steps the camera never sees. Row 24's step down two: a
 *     wall the camera never sees.
 *   - Tile (3, 15) is open ground at level 6, so (2, 16), (3, 16) and (4, 16) stand over open ground.
 */
import { describe, expect, it } from 'vitest';
import { buildTerrainSurface } from './surface';
import { cliffContext, forgetCliffCut } from './cliff';
import { cliffRoundField } from './cliff-bend';
import type { TerrainInput } from './types';

const W = 32;
function massif(): TerrainInput {
  // `4` is DECOR_RIDGE, a literal.
  const decor = new Uint8Array(W * W).fill(4);
  const blocked = new Uint8Array(W * W).fill(1);
  const elevation = new Uint8Array(W * W);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) elevation[y * W + x] = x >= 8 ? (y % 2 === 0 ? 5 : 4) : y >= 24 ? 9 : y >= 16 ? 7 : 6;
  decor[15 * W + 3] = 0;
  blocked[15 * W + 3] = 0;
  return { width: W, height: W, decor, elevation, blocked, cover: new Uint8Array(W * W), landform: true, cliffs: true };
}

describe('GH-3389: the cliffs\' budget on a stepped massif', () => {
  const input = massif();
  const ctx = cliffContext(input, buildTerrainSurface(input));
  if (ctx === null) throw new Error('the massif has no cliff tile');
  const spared = (x: number, y: number): number => (ctx.spared === null ? 0 : (ctx.spared[y * W + x] as number));
  const cut = (x: number, y: number): number => ctx.mask[y * W + x] as number;

  it('leaves plain the unseen bench steps over rock, at every depth', () => {
    // Falsify: `d >= (seen ? CLIFF_SPARE_SEEN_DEPTH : 1)` -> `d >= 3` in `cliffSpare` ((1, 16) and (5, 16) are two deep).
    for (const x of [0, 1, 5, 6]) {
      expect(spared(x, 16), `${x},16`).toBe(1);
      expect(cut(x, 16), `${x},16`).toBe(0);
    }
  });

  it('never a step over open ground: the three tiles beside the open one stay cut', () => {
    // Falsify: in `cliffKind`, drop `if (decor[ny * width + nx] !== DECOR_RIDGE) bench = false;`.
    for (const x of [2, 3, 4]) {
      expect(spared(x, 16), `${x},16`).toBe(0);
      expect(cut(x, 16), `${x},16`).toBe(1);
    }
  });

  it('never a wall: row 24 drops two levels to the north, over rock, and stays cut; so does column 7, which drops to the east', () => {
    // Falsify: in `cliffKind`, `bench: bench && most <= 1` -> `bench`.
    for (let x = 0; x < 7; x++) {
      expect(spared(x, 24), `${x},24`).toBe(0);
      expect(cut(x, 24), `${x},24`).toBe(1);
    }
    for (let y = 0; y < W; y++) {
      expect(spared(7, y), `7,${y}`).toBe(0);
      expect(cut(7, y), `7,${y}`).toBe(1);
    }
  });

  it('then the seen steps, the deepest in the rock first, a whole depth at a time, and no more than the budget asks: the nine columns furthest from the open tile', () => {
    // Falsify: in `cliffSpare`'s walk, `depth[n] = (depth[t] as number) + 1` -> `depth[n] = 1` (no step is deep, none is
    // left plain); or `cost -= seen ? CLIFF_COST_SEEN_LOW : CLIFF_COST_FAR_LOW` -> `cost -= 0` (it never fits, and every
    // seen step two or more deep goes plain).
    let plain = 0;
    let shallowest = Infinity;
    for (let y = 0; y < W; y += 2) {
      for (let x = 8; x < W; x++) {
        if (spared(x, y) === 0) continue;
        plain++;
        // Its depth: columns from the open tile at (3, 15), or rows if that is more.
        shallowest = Math.min(shallowest, Math.max(x - 3, Math.abs(y - 15)));
      }
    }
    // The estimate, by hand from the prices typed here (225 a seen low step, 145 an unseen one or a seen wall tile, 100
    // an unseen wall tile): 384 x 225 + 7 x 145 + 32 x 145 + 7 x 100 = 92,755. Less the four unseen benches, 92,175: it
    // is 32,175 over 60,000, which is 143 seen steps and a bit. A depth here is a column of 16 steps, so nine columns go:
    // 144 steps, columns 23 to 31, the nearest of them 20 tiles from the open one.
    expect(plain).toBe(144);
    expect(shallowest).toBe(20);
  });
});

describe('GH-3348: the plain steps are kept from one call to the next, and are never another map\'s', () => {
  const of = (input: TerrainInput): { plain: number[]; cut: number[] } => {
    const ctx = cliffContext(input, buildTerrainSurface(input));
    if (ctx === null) throw new Error('no cliff tile');
    return { plain: Array.from(ctx.spared ?? []), cut: Array.from(ctx.mask) };
  };
  const twin = (change: (m: { decor: Uint8Array; blocked: Uint8Array; elevation: Uint8Array }) => void): TerrainInput => {
    const m = massif();
    change(m as { decor: Uint8Array; blocked: Uint8Array; elevation: Uint8Array });
    return m;
  };
  // Each differs from the massif in one thing `cliffSpare` reads, and in no other.
  const twins: Record<string, TerrainInput> = {
    // Falsify: drop `sameBytes(had.decor, decor)` in `keptSpare`. Row 15 is the low one of its pair, so no cliff tile goes.
    'a tile in the middle that is not rock': twin((m) => { m.decor[15 * W + 26] = 0; }),
    // Falsify: drop `sameBytes(had.levels, levels)`. The same tiles stand over a drop, and row 16's is two levels now.
    'a row one level higher': twin((m) => { for (let x = 9; x < W; x++) m.elevation[16 * W + x] = 6; }),
    // Falsify: drop `sameBytes(had.mask, mask)`. The rock is there and drawn as open ground.
    'a step drawn smooth': twin((m) => { m.blocked[16 * W + 30] = 0; }),
    // Falsify: the whole comparison -> `had !== null`. A map that fits, loaded after one that does not.
    'a rock that fits the budget': twin((m) => { m.elevation.fill(6); m.elevation.fill(8, 0, W); }),
  };
  for (const [name, input] of Object.entries(twins)) {
    it(`${name}: loaded after the massif, it is cut as if it were the first`, () => {
      forgetCliffCut();
      const alone = of(input);
      forgetCliffCut();
      const massifs = of(massif());
      expect(alone, 'the twin is another case').not.toEqual(massifs);
      expect(of(input)).toEqual(alone);
      // And back: the massif after its twin.
      expect(of(massif())).toEqual(massifs);
    });
  }

  it('a second call for the same rock takes the first one\'s answer', () => {
    // Falsify: in `keptSpare`, never keep (`SPARE = null` for the last assignment); or drop `mask.set(had.cut)`, or keep
    // `whole` for `cut`: the ground would leave a step plain and the plants beside it stand as if it were cut.
    forgetCliffCut();
    const a = cliffContext(massif(), buildTerrainSurface(massif()));
    const b = cliffContext(massif(), buildTerrainSurface(massif()));
    expect(a?.spared).not.toBeNull();
    expect(b?.spared).toBe(a?.spared);
    expect(b?.mask).toEqual(a?.mask);
  });

  it('the outline\'s field is read off a surface once, and made afresh for another strength or another rock on it', () => {
    // The massif has no open side to curve: a rock three levels high whose east side steps out by one, two and three tiles.
    const isRock = (x: number, y: number): boolean => x >= 6 && y >= 6 && y < 26 && x < (y < 11 ? 14 : y < 17 ? 16 : y < 22 ? 19 : 15);
    const input: TerrainInput = { ...massif(), cliffsRound: 'strong' };
    for (let t = 0; t < W * W; t++) {
      const rock = isRock(t % W, Math.floor(t / W));
      (input.decor as Uint8Array)[t] = rock ? 4 : 0;
      (input.blocked as Uint8Array)[t] = rock ? 1 : 0;
      (input.elevation as Uint8Array)[t] = rock ? 3 : 0;
    }
    const real = buildTerrainSurface(input);
    let reads = 0;
    const surface = Object.create(real, { terrace: { get: () => { reads++; return real.terrace; } } }) as typeof real;
    const field = cliffRoundField(input, surface);
    expect(field).not.toBeNull();
    const first = reads;
    expect(first).toBeGreaterThan(0);
    // Falsify: `had !== undefined` -> `had === undefined` in `cliffRoundField`, with the field asked for again.
    expect(cliffRoundField(input, surface)).toBe(field);
    expect(reads).toBe(first);
    // Falsify: drop `had.strength === input.cliffsRound`.
    const gentle = cliffRoundField({ ...input, cliffsRound: 'gentle' }, surface);
    expect(gentle).not.toBeNull();
    expect(gentle?.dx).not.toEqual(field?.dx);
    // Falsify: drop `had.decor === input.decor`.
    const decor = (input.decor as Uint8Array).slice();
    for (let y = 0; y < W; y++) for (let x = 12; x < W; x++) decor[y * W + x] = 0;
    cliffRoundField(input, surface);
    expect(cliffRoundField({ ...input, decor }, surface)?.dx).not.toEqual(field?.dx);
  });
});
