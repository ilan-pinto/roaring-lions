// The equivariance probes' own checks (GH-1807). Both tools are report-only, so what must not pass quietly is the
// instrument: a twin check that cannot see a broken image reads "equivariant" for any sim, and a factor read whose
// forces are not half-turn twins is not a seat read. The oracles are literals. Each test was seen red under the
// one-line mutation named beside it (the commit message lists them).
import { describe, expect, it } from 'vitest';
import type { Command } from '@lions/sim';
import type { MapId } from '@lions/data';
import { seedOf } from './versus-probe';
import { buildFactorWorld, cellCode, lanePoints, parseCell } from './versus-factor';
import { halfTurn, imageMismatch, runTwin, type CommandImage, type TwinField } from './versus-twin';

const ONE = 65536;
const W = 80 * ONE;
const H = 80 * ONE;

/** Two entities in world A and their exact half-turn images in world B. */
type Rows = Record<TwinField, number[]>;
function pair(): { a: Rows; b: Rows } {
  const a: Rows = { posX: [10 * ONE + 5, 30 * ONE], posY: [12 * ONE, 50 * ONE + 7], alive: [1, 1], hp: [100, 80], moving: [1, 0], curTarget: [-1, 3], suppression: [0, 2] };
  const b: Rows = { posX: a.posX.map((x) => W - x), posY: a.posY.map((y) => H - y), alive: [...a.alive], hp: [...a.hp], moving: [...a.moving], curTarget: [...a.curTarget], suppression: [...a.suppression] };
  return { a, b };
}

describe('imageMismatch', () => {
  it('an exact half-turn image is not a mismatch', () => {
    // mutation: `va + vb - W` -> `va - vb` reports entity 0 posX
    const { a, b } = pair();
    expect(imageMismatch(a, b, 2, W, H, 0)).toBeNull();
  });
  it('a position off its image by more than tol is reported, by entity and field', () => {
    // mutation: `return { entity: i, ... }` -> `continue` (a blind check) returns null here
    const { a, b } = pair();
    b.posY[1] -= 257;
    expect(imageMismatch(a, b, 2, W, H, 256)).toEqual({ entity: 1, field: 'posY', a: a.posY[1], b: b.posY[1] });
  });
  it('a position off by exactly tol is inside it', () => {
    // mutation: `<= tol` -> `< tol` reports this one
    const { a, b } = pair();
    b.posX[0] += 256;
    expect(imageMismatch(a, b, 2, W, H, 256)).toBeNull();
  });
  it('a non-position field must be equal, not imaged', () => {
    // mutation: dropping 'hp' from TWIN_FIELDS returns null here
    const { a, b } = pair();
    b.hp[1] = 79;
    expect(imageMismatch(a, b, 2, W, H, 0)).toEqual({ entity: 1, field: 'hp', a: 80, b: 79 });
  });
});

describe('halfTurn', () => {
  it('turns a move order through the map centre and keeps everything else', () => {
    const c: Command = { kind: 'attackMove', ids: [4, 5], x: 20 * ONE, y: 70 * ONE + 3 };
    expect(halfTurn(c, W, H)).toEqual({ kind: 'attackMove', ids: [4, 5], x: 60 * ONE, y: 10 * ONE - 3 });
  });
  it('refuses a command it cannot image', () => {
    expect(() => halfTurn({ kind: 'halt', ids: [1] }, W, H)).toThrow(/cannot image/);
  });
});

describe('the factor cells', () => {
  it('parse and print the three labels', () => {
    expect(parseCell('ES1')).toEqual({ seat: 'E', first: false, side: 1 });
    expect(cellCode(parseCell('WF0'))).toBe('WF0');
    expect(() => parseCell('WX0')).toThrow(/bad cell/);
  });
  it('place the two forces as exact half-turn twins in every cell on Rujm Sawda', () => {
    // mutation: `east[0] - dx` -> `east[0] + dx` in buildFactorWorld gives every cell nonzero mismatches
    const lanes = lanePoints('rujm_sawda' as MapId, ['ford_ne', 'ford_sw']);
    for (const code of ['WF0', 'WS1', 'EF1', 'ES0']) {
      const w = buildFactorWorld('rujm_sawda' as MapId, seedOf(0), parseCell(code), lanes, true);
      expect(w.splitIds.length).toBeGreaterThan(10);
      expect(w.mismatches, code).toBe(0);
    }
  });
});

describe('runTwin on a deliberately non-equivariant fixture (no sim edit)', () => {
  // The fixture is the command image: world B is fed each order one tile east of its half-turn image. That breaks
  // equivariance on purpose, outside the sim. Measured on Rujm Sawda, seedOf(0), tol 4096 (a sixteenth of a tile): the
  // exact twin first diverges at tick 240, in the fight, and the shifted one at tick 45. The tolerance was 256 until GH-3293:
  // foot teams have bodies now, and one raw unit of rounding makes two of them touch a tick earlier in one half than in the
  // other, which reads as 0.02 tile on a D9 at tick 42. The bound here is 60 ticks, so the exact twin must read
  // clean and the shifted one must be reported inside it.
  const lanes = lanePoints('rujm_sawda' as MapId, ['ford_ne', 'ford_sw']);
  const base = { mapId: 'rujm_sawda' as MapId, seed: seedOf(0), lanes, armourLeft: true, ticks: 60, tol: 4096 };
  const shifted: CommandImage = (c, w, h) => {
    const d = halfTurn(c, w, h);
    return d.kind === 'move' || d.kind === 'attackMove' ? { ...d, x: d.x + ONE } : d;
  };
  it('the exact twin reads no divergence in 60 ticks', () => {
    // mutation: halfTurn -> identity (B fed A's own points) reports a divergence here
    expect(runTwin(base)).toBeNull();
  });
  it('the one-tile-off twin is reported, at a tick and entity', () => {
    // mutation: imageMismatch -> `return null` (a blind twin) reads null here
    const d = runTwin({ ...base, image: shifted });
    expect(d).not.toBeNull();
    expect(d?.tick).toBeLessThanOrEqual(60);
    expect(d?.field === 'posX' || d?.field === 'posY').toBe(true);
  });
});
