// GH-73 (B2): the line drag's pure half. Every oracle is a literal: a direction, a length, a tile list, a count of runtime
// questions. Directions are the sim's: 0 east, 1 south, 2 west, 3 north.
import { describe, expect, it } from 'vitest';
import type { WorksRefusal } from '@lions/sim';
import { planRun, runBuildSeconds, runFromDrag, runTile } from './works-run';

describe('runFromDrag: the dominant axis, snapped orthogonal, clamped', () => {
  it('a click is a run of one, east', () => {
    expect(runFromDrag(5, 5, 5, 5, 12)).toEqual({ dir: 0, len: 1 });
  });
  it('east, south, west and north by the longer leg', () => {
    expect(runFromDrag(5, 5, 9, 6, 12)).toEqual({ dir: 0, len: 5 });
    expect(runFromDrag(5, 5, 6, 8, 12)).toEqual({ dir: 1, len: 4 });
    expect(runFromDrag(5, 5, 2, 4, 12)).toEqual({ dir: 2, len: 4 });
    expect(runFromDrag(5, 5, 4, 0, 12)).toEqual({ dir: 3, len: 6 });
  });
  it('a tie runs east-west', () => {
    expect(runFromDrag(5, 5, 8, 8, 12)).toEqual({ dir: 0, len: 4 });
    expect(runFromDrag(5, 5, 2, 8, 12)).toEqual({ dir: 2, len: 4 });
  });
  it('clamped to 12 tiles and to the tiles left, never below one', () => {
    expect(runFromDrag(0, 0, 30, 0, 99)).toEqual({ dir: 0, len: 12 });
    expect(runFromDrag(0, 0, 30, 0, 3)).toEqual({ dir: 0, len: 3 });
    expect(runFromDrag(0, 0, 30, 0, 0)).toEqual({ dir: 0, len: 1 });
  });
});

describe('runTile', () => {
  it('walks the run from its origin', () => {
    expect([0, 1, 2].map((i) => runTile(4, 4, 3, i))).toEqual([{ x: 4, y: 4 }, { x: 4, y: 3 }, { x: 4, y: 2 }]);
    expect(runTile(4, 4, 2, 2)).toEqual({ x: 2, y: 4 });
  });
});

describe('planRun: the longest valid prefix, and the seal marks the whole run', () => {
  /** A runtime that refuses any run reaching past `ok` tiles with `why`, counting the questions. */
  function rt(ok: number, why: WorksRefusal): { reason: (len: number) => WorksRefusal | null; asked: number[] } {
    const asked: number[] = [];
    return { asked, reason: (len) => (asked.push(len), len > ok ? why : null) };
  }

  it('a run the runtime takes whole: one question, every tile valid, all of it sent', () => {
    const r = rt(4, 'blocked');
    const p = planRun(2, 3, { dir: 1, len: 4 }, r.reason);
    expect(r.asked).toEqual([4]);
    expect(p.send).toBe(4);
    expect(p.why).toBe(null);
    expect(p.whyLen).toBe(4);
    expect(p.sealed).toBe(false);
    expect(p.tiles).toEqual([
      { x: 2, y: 3, valid: true }, { x: 2, y: 4, valid: true }, { x: 2, y: 5, valid: true }, { x: 2, y: 6, valid: true },
    ]);
  });

  it('an occupied third tile clips the run to its first two; the tail is invalid and says why', () => {
    const r = rt(2, 'blocked');
    const p = planRun(0, 0, { dir: 0, len: 5 }, r.reason);
    expect(r.asked).toEqual([5, 1, 2, 3]);
    expect(p.send).toBe(2);
    expect(p.why).toBe('blocked');
    expect(p.whyLen).toBe(3);
    expect(p.tiles.map((t) => t.valid)).toEqual([true, true, false, false, false]);
  });

  it('a first tile refused: nothing is sent', () => {
    const p = planRun(0, 0, { dir: 0, len: 3 }, rt(0, 'none_left').reason);
    expect(p.send).toBe(0);
    expect(p.tiles.map((t) => t.valid)).toEqual([false, false, false]);
  });

  it('a seal, even only past the third tile, reddens the whole run and sends nothing', () => {
    const p = planRun(0, 0, { dir: 0, len: 5 }, rt(3, 'seals_passage').reason);
    expect(p.sealed).toBe(true);
    expect(p.send).toBe(0);
    expect(p.why).toBe('seals_passage');
    expect(p.whyLen).toBe(4); // the seal's kind is asked of the four tiles that seal, not the five dragged
    expect(p.tiles.map((t) => t.valid)).toEqual([false, false, false, false, false]);
  });

  it('refused whole but by no shorter prefix: the refused length is the whole run', () => {
    const p = planRun(0, 0, { dir: 0, len: 3 }, (len) => (len === 3 ? 'seals_passage' : null));
    expect(p.whyLen).toBe(3);
    expect(p.send).toBe(0);
  });
});

describe('runBuildSeconds: the sim per-tile ticks, tile after tile', () => {
  // build_time_s 2 at 20 Hz: buildStep trunc(65536 / 40) = 1638; one builder at rate 1 needs ceil(65536 / 1638) = 41 ticks.
  it('one engineer at rate 1: 41 ticks a tile, three tiles in 7 s (123 ticks)', () => {
    expect(runBuildSeconds(3, 1638, [65536], 20)).toBe(7);
  });
  it('two engineers: 21 ticks a tile, three tiles in 4 s (63 ticks)', () => {
    expect(runBuildSeconds(3, 1638, [65536, 65536], 20)).toBe(4);
  });
  it('no builder selected reads as one at rate 1', () => {
    expect(runBuildSeconds(3, 1638, [], 20)).toBe(7);
  });
});
