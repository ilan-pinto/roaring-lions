/**
 * GH-2887: the flank points of a hull a buried charge goes off under, and which jets leave from which flank. Oracles are literals: a hull at
 * (10, 20) facing east (0 turns) has its sides north and south, so its flanks are at (10, 20 +- (0.9 + 0.15)); facing south (0.25 turns) its sides are
 * east and west.
 */
import { describe, expect, it } from 'vitest';
import type { EjectaJet } from '../ejecta-jets';
import { DEFAULT_HULL_HALF_WIDTH_TILES, FLANK_CLEARANCE_TILES, hullFlankPoints, jetsLeavingFlank } from './device-blast';

const jet = (headingTurns: number): EjectaJet => ({
  headingRad: headingTurns * Math.PI * 2, elevationRad: 1.2, speed: 6, apexTiles: 1.6, reachAtApexTiles: 1, wave: 1, delayMs: 100,
});

describe('hullFlankPoints', () => {
  it('a hull facing east has its flanks north and south of it, a half-width and the clearance out', () => {
    const [a, b] = hullFlankPoints(10, 20, 0, 0.9);
    const d = 0.9 + FLANK_CLEARANCE_TILES;
    expect(d).toBeCloseTo(1.05, 12);
    expect([a.x, a.y]).toEqual([10 + 0 * d, 20 + d].map((v) => expect.closeTo(v, 9)));
    expect(a.nx).toBeCloseTo(0, 9);
    expect(a.ny).toBeCloseTo(1, 9);
    expect(b.x).toBeCloseTo(10, 9);
    expect(b.y).toBeCloseTo(20 - 1.05, 9);
    expect(b.ny).toBeCloseTo(-1, 9);
  });

  it('a hull facing south (a quarter turn) has them east and west', () => {
    const [a, b] = hullFlankPoints(10, 20, 0.25, 0.9);
    expect(a.x).toBeCloseTo(10 - 1.05, 9);
    expect(a.y).toBeCloseTo(20, 9);
    expect(b.x).toBeCloseTo(10 + 1.05, 9);
  });

  it('the two flanks are a hull apart, never on the hull: no flank point is inside the half-width', () => {
    for (const f of [0, 0.1, 0.37, 0.5, 0.83]) {
      const [a, b] = hullFlankPoints(5, 5, f, DEFAULT_HULL_HALF_WIDTH_TILES);
      expect(Math.hypot(a.x - 5, a.y - 5)).toBeGreaterThan(DEFAULT_HULL_HALF_WIDTH_TILES);
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(2 * (DEFAULT_HULL_HALF_WIDTH_TILES + FLANK_CLEARANCE_TILES), 9);
    }
  });
});

describe('jetsLeavingFlank', () => {
  it('keeps the jets whose heading points to the flank\'s side of the hull, and drops those that point across the deck', () => {
    const [north, south] = hullFlankPoints(10, 20, 0, 0.9); // outward normals (0, +1) and (0, -1): the sim's y grows southward
    const jets = [jet(0.25), jet(0.75), jet(0.1), jet(0.6)]; // 0.25 turns = +y; 0.75 = -y
    expect(jetsLeavingFlank(jets, north).map((j) => j.headingRad)).toEqual([jets[0].headingRad, jets[2].headingRad]);
    expect(jetsLeavingFlank(jets, south).map((j) => j.headingRad)).toEqual([jets[1].headingRad, jets[3].headingRad]);
  });

  it('every jet leaves from one flank or the other, none from both (a jet straight along the hull is dropped by both: it would cross the deck)', () => {
    const jets = Array.from({ length: 24 }, (_, i) => jet((i + 0.37) / 24));
    const [a, b] = hullFlankPoints(0, 0, 0.13, 1);
    const fromA = jetsLeavingFlank(jets, a);
    const fromB = jetsLeavingFlank(jets, b);
    expect(fromA.length + fromB.length).toBe(jets.length);
    expect(fromA.some((j) => fromB.includes(j))).toBe(false);
  });
});
