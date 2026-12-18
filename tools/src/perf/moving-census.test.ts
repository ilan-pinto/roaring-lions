// The report-only moving-force reading (GH-2295): the arithmetic, the labelling, and the rule that it never moves an exit code.
import { describe, expect, it } from 'vitest';
import { exitWithGear, exitWithMoving, gearWitness, MOVING_LABEL, movingLines, movingReading, withDeadline, type GearVerdict, type MovingOutcome } from './moving-census';
import { MOVING_ORDER_TILES, movingGoalY } from './three-units';
import type { BackendReport, DrawCensus, MovingCensusReport, MovingGearCounts } from './three-units';
import type { CensusReading } from './draw-census';

const census = (calls: number, shadow: number): DrawCensus => ({ calls: [calls, calls, calls], triangles: [10, 10, 10], shadowCalls: [shadow, shadow, shadow] });

function report(moving: Partial<MovingCensusReport> | undefined): BackendReport {
  const m: MovingCensusReport | undefined =
    moving === undefined
      ? undefined
      : { target: 300, hullsOrdered: 140, hullsMoving: 129, hullsDisplaced: 128, hullsLiving: 134, livingAtMeasure: 260, tickCount: 155, ticksAfterOrder: 20, census: census(1000, 200), ...moving };
  return {
    backend: 'three',
    quality: 'high',
    canvas: { cssWidth: 1280, cssHeight: 720, pixelRatio: 1, bufferWidth: 1280, bufferHeight: 720 },
    emptyCensus: census(130, 30),
    checkpoints: [],
    ...(m === undefined ? {} : { movingCensus: m }),
  };
}

const PARKED: CensusReading = {
  emptyCalls: 131, calls: 1048, triangles: 1, living: 267, tickCount: 135, perUnit: 3.434, shadowCalls: 238, emptyShadowCalls: 31, shadowPerUnit: 0.775, farShadowPerUnit: 0.303,
};

describe('the moving reading', () => {
  it('is the units own submissions per living unit, shadow pass apart, from literals', () => {
    // (1000 - 130) / 260 = 3.346...; shadow (200 - 30) / 260 = 0.653...
    const out = movingReading(report({}));
    if (out.kind !== 'reading') throw new Error('expected a reading');
    expect(out.reading.perUnit).toBeCloseTo(870 / 260, 9);
    expect(out.reading.shadowPerUnit).toBeCloseTo(170 / 260, 9);
    expect(out.reading.hullsMoving).toBe(129);
    expect(out.reading.hullsLiving).toBe(134);
    expect(out.reading.hullsDisplaced).toBe(128);
  });

  it('is unavailable, never a throw, for a page with no moving census or an empty one', () => {
    expect(movingReading(undefined).kind).toBe('unavailable');
    expect(movingReading(report(undefined)).kind).toBe('unavailable');
    expect(movingReading(report({ census: { calls: [], triangles: [], shadowCalls: [] } })).kind).toBe('unavailable');
    expect(movingReading(report({ livingAtMeasure: 0 })).kind).toBe('unavailable');
  });

  it('prints every line labelled REPORT-ONLY on its first line, with the parked figure beside it, and says unavailable plainly', () => {
    const out = movingReading(report({}));
    const lines = movingLines(out, PARKED);
    expect(lines[0]).toContain(MOVING_LABEL);
    expect(lines[0]).toContain('129 of 134 living hulls moving');
    expect(lines[0]).toContain('128 displaced by the last tick');
    expect(lines.join('\n')).toContain('parked, for comparison: 1048 calls at 267 living');
    expect(lines.join('\n')).toContain('-0.088 calls a unit, -0.121 shadow');
    expect(lines.join('\n')).toContain('NOT the cost of movement');
    const none = movingLines({ kind: 'unavailable', why: 'x' }, PARKED);
    expect(none).toHaveLength(1);
    expect(none[0]).toContain(MOVING_LABEL);
    expect(none[0]).toContain('exit code are unchanged');
  });
});

describe('the exit code', () => {
  const outcomes: MovingOutcome[] = [
    movingReading(report({})),
    // a reading wildly outside anything the parked band would pass
    movingReading(report({ census: census(9999, 5000), hullsMoving: 0 })),
    { kind: 'unavailable', why: 'the page failed' },
  ];
  it('is never moved by the moving reading: 0 stays 0, 1 stays 1, 2 stays 2, whatever the reading or its page did', () => {
    for (const o of outcomes) for (const exit of [0, 1, 2]) expect(exitWithMoving(exit, o)).toBe(exit);
  });
});

describe('the moving page deadline', () => {
  it('abandons work that never settles, naming it, and passes through work that does', async () => {
    await expect(withDeadline(new Promise<number>(() => undefined), 20, 'the moving page')).rejects.toThrow('the moving page took over 0 s');
    await expect(withDeadline(Promise.resolve(7), 1000, 'x')).resolves.toBe(7);
    await expect(withDeadline(Promise.reject(new Error('boom')), 1000, 'x')).rejects.toThrow('boom');
  });
});

// GH-2651: literal gear counts. `G` is a healthy frame: 40 hulls marked moved and drawn, 2 gear parts each, 36 of them on the move.
const G: MovingGearCounts = { instances: 80, hullsMoved: 40, partsMoved: 80, hullsMoving: 36, partsMoving: 72, hullsOnClone: 0, hullsUndrawn: 0, instancing: true };
const gearOf = (gear: Partial<MovingGearCounts> | undefined): GearVerdict =>
  gearWitness(movingReading(report(gear === undefined ? {} : { gear: { ...G, ...gear } })));

describe('the gear witness (GH-2651)', () => {
  it('passes when the gear instances drawn equal the moved hulls gear parts, and names every count', () => {
    const v = gearOf({});
    expect(v.kind).toBe('pass');
    expect(v.line).toContain('PASS, 80 gear instances drawn; 80 gear parts on 40 drawn moved hulls (72 on the 36 of them moving at the frame)');
    expect(v.line).toContain('apart: 0 with gear on the clone, 0 not drawn');
  });

  it('fails when moving hulls draw no gear instance: the frozen-wheels break (`if (false && part.gear ...)` in syncVehicleParts)', () => {
    const v = gearOf({ instances: 0 });
    expect(v.kind).toBe('fail');
    expect(v.line).toContain('FAIL, the gear instances drawn are not the moved hulls\' gear parts (0 != 80)');
  });

  it('fails on any difference, one instance short or one over: a count, not a band', () => {
    expect(gearOf({ instances: 79 }).kind).toBe('fail');
    expect(gearOf({ instances: 81 }).kind).toBe('fail');
  });

  it('keeps the two named classes out of the sum: hulls with gear on the clone, and hulls not drawn, are counted apart', () => {
    const v = gearOf({ hullsOnClone: 3, hullsUndrawn: 5 });
    expect(v.kind).toBe('pass');
    expect(v.line).toContain('apart: 3 with gear on the clone, 5 not drawn');
  });

  it('fails when no hull on the move carries a gear part, even with every count equal: nothing was witnessed', () => {
    const v = gearOf({ instances: 0, hullsMoved: 0, partsMoved: 0, hullsMoving: 0, partsMoving: 0 });
    expect(v.kind).toBe('fail');
    expect(v.line).toContain('nothing is witnessed');
  });

  it('is unavailable, and votes nothing, with no page, no gear counts, or instancing off', () => {
    const none = gearWitness({ kind: 'unavailable', why: 'the page failed: boom' });
    expect(none.kind).toBe('unavailable');
    expect(none.line).toContain('the page failed: boom; it votes nothing');
    expect(gearOf(undefined).kind).toBe('unavailable');
    expect(gearOf(undefined).line).toContain('carried no gear counts');
    expect(gearOf({ instancing: false, instances: 0 }).kind).toBe('unavailable');
  });

  it('raises the exit code to at least 1 on a FAIL alone; a PASS or an unavailable witness leaves it', () => {
    const fail = gearOf({ instances: 0 });
    for (const exit of [0, 1, 2]) {
      expect(exitWithGear(exit, fail)).toBe(Math.max(exit, 1));
      expect(exitWithGear(exit, gearOf({}))).toBe(exit);
      expect(exitWithGear(exit, gearOf(undefined))).toBe(exit);
    }
  });
});

describe('where a hull is sent', () => {
  it('goes MOVING_ORDER_TILES along y toward the edge with room, clamped inside the map, and never stays put', () => {
    expect(movingGoalY(10, 48)).toBe(10 + MOVING_ORDER_TILES);
    expect(movingGoalY(40, 48)).toBe(40 - MOVING_ORDER_TILES);
    expect(movingGoalY(1.5, 20)).toBe(19 - 0.5);
    for (const y of [0.5, 5.5, 23.5, 30.5, 46.5]) expect(Math.abs(movingGoalY(y, 48) - y)).toBeGreaterThan(5);
  });
});
