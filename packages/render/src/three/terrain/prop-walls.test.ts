/** GH-3104: the low pieces a prop keeps clear of, and each rule on where it may be moved. */
import { describe, expect, it } from 'vitest';
import { cachedRoadGraph } from './decor-place';
import { standOffPieces, type Stand } from './prop-place';
import { lowPiecesOf, rectGap, tilesUnder, type GroundRect, type PieceWorld } from './prop-walls';
import type { TerrainInput } from './types';

const W = 12;

function open(extra: Partial<TerrainInput> = {}, blocked: readonly (readonly [number, number])[] = []): TerrainInput {
  const mask = new Uint8Array(W * W);
  for (const [x, z] of blocked) mask[z * W + x] = 1;
  return { width: W, height: W, decor: null, elevation: null, blocked: mask, cover: new Uint8Array(W * W), boulder: new Uint8Array(W * W), ...extra };
}

function boulders(...at: [number, number][]): Uint8Array {
  const mask = new Uint8Array(W * W);
  for (const [x, z] of at) mask[z * W + x] = 1;
  return mask;
}

/** A tyre pile near the south edge of tile (5, 5), with a wall run just north of its centre: the near way out is south. */
const PILE: Stand = { kind: 'tyre_pile', x: 5.5, z: 5.75, yawTurns: 0 };
const WALL: GroundRect = { x: 5.5, z: 5.6, halfX: 0.5, halfZ: 0.1, yawTurns: 0 };
const run = (input: TerrainInput, props: readonly Stand[] = [PILE], pieces: readonly GroundRect[] = [WALL]): Stand[] =>
  standOffPieces(input, cachedRoadGraph(input), props, pieces);

describe('a prop in a wall (GH-3104)', () => {
  it('moves the short way, at most a tile, and ends a hand clear', () => {
    const [moved] = run(open());
    expect(moved.x).toBeCloseTo(5.5, 6);
    expect(moved.z).toBeCloseTo(5.95, 6);
    expect(rectGap({ x: moved.x, z: moved.z, halfX: 1.42 / 6, halfZ: 1.29 / 6, yawTurns: moved.yawTurns }, WALL)).toBeGreaterThanOrEqual(0.1 / 3);
  });

  it('stays, as the same object, when the wall is a hand away', () => {
    const beside: GroundRect = { ...WALL, z: PILE.z - 1.29 / 6 - 0.1 - 0.04 };
    expect(run(open(), [PILE], [beside])[0]).toBe(PILE);
  });

  it.each([
    ['a marker', open({ propKeepOut: [[5, 6]] })],
    ['a doorstep, east of a building', open({}, [[4, 6]])],
    // Boulders, not blocked tiles: a blocked one would be a building and make (5, 6) a doorstep too.
    ['a gap a vehicle drives through', open({ boulder: boulders([4, 6], [6, 6]) })],
  ])('does not spill onto %s: it goes the other way', (_, input) => {
    const [moved] = run(input);
    expect(moved.z).toBeLessThan(5.6);
    expect([...tilesUnder({ x: moved.x, z: moved.z, halfX: 0.23, halfZ: 0.21, yawTurns: moved.yawTurns }, W, W)]).not.toContain(6 * W + 5);
  });

  it('keeps clear of the other props', () => {
    const neighbour: Stand = { kind: 'water_tank', x: 5.5, z: 6.25, yawTurns: 0 };
    const [moved, same] = run(open(), [PILE, neighbour]);
    expect(same).toBe(neighbour);
    expect(moved.z).toBeLessThan(5.6);
  });

  it('is left out when nothing within a tile is clear', () => {
    const rows = Array.from({ length: 16 }, (_, i): GroundRect => ({ ...WALL, halfX: 3, z: 4.1 + i * 0.22 }));
    expect(run(open(), [PILE], rows)).toEqual([]);
  });
});

describe('lowPiecesOf', () => {
  const world = (types: number[], at: [number, number][]): PieceWorld => ({
    width: W,
    height: W,
    structureCount: at.length,
    structures: { minX: at.map((a) => a[0]), minY: at.map((a) => a[1]), maxX: at.map((a) => a[0]), maxY: at.map((a) => a[1]), typeIdx: types },
    structureTypes: [
      { id: 'wall', lowProfile: true, perTile: true },
      { id: 'house', lowProfile: false, perTile: false },
    ],
  });

  it('turns a north-south run a quarter and keeps only low types, standing or not', () => {
    // No `alive` is read: the structure table keeps a fallen wall, and so does the list.
    expect(lowPiecesOf(world([0, 0, 1], [[2, 2], [2, 3], [7, 7]]))).toEqual([
      { x: 2.5, z: 2.5, halfX: 0.5, halfZ: 0.1, yawTurns: 0.25 },
      { x: 2.5, z: 3.5, halfX: 0.5, halfZ: 0.1, yawTurns: 0.25 },
    ]);
  });
});
