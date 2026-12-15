// GH-687 P0, check 4: the queue's cost is pinned before the queue exists. Rows per pairing at most 2 and alarms per pairing at most 1,
// at 10, 100 and 1,000 queuers, over the fake DO's storage. Oracles take literals: the bounds are the spec's, written here, not read from the model.
import { describe, expect, it } from 'vitest';
import { BAND_STEPS, bandAt, QUEUER_COUNTS, QUEUE_BOUNDS, report, runQueueModel, waitForGap } from './queue-budget';

describe('the queue cost model (spec section 5, P0)', () => {
  it('pins the bounds as the spec states them', () => {
    expect(QUEUE_BOUNDS).toEqual({ rowsPerPairing: 2, alarmsPerPairing: 1 });
    expect([...QUEUER_COUNTS]).toEqual([10, 100, 1000]);
  });

  it.each([10, 100, 1000])('%i queuers: every pair that can be made is made, at most 2 rows and 1 alarm a pairing', (n) => {
    const r = runQueueModel(n);
    expect(r.pairings, 'a model that paired nothing proves nothing').toBe(n / 2);
    expect(r.rowsPerPairing).toBeLessThanOrEqual(2);
    expect(r.alarmsPerPairing).toBeLessThanOrEqual(1);
    expect(r.workerRequests).toBe(n);
  });

  it('writes the day counter and no entry: nothing is stored when a queuer joins', () => {
    for (const n of QUEUER_COUNTS) expect(runQueueModel(n).storedKeys).toEqual(['budget']);
  });

  it('is deterministic: the same queuers give the same report', () => {
    expect(runQueueModel(100)).toEqual(runQueueModel(100));
    expect(report()).toBe(report());
  });

  it('the bounds can fail: storing each entry on join is over the row bound at every size', () => {
    for (const n of QUEUER_COUNTS) {
      const r = runQueueModel(n, { persistEntries: true });
      expect(r.rowsPerPairing, `${n} queuers`).toBeGreaterThan(2);
      expect(r.storedKeys.length).toBeGreaterThan(n);
    }
  });

  it('the bounds can fail: a 5 s alarm in place of the next-feasible one is over both bounds in a small queue (a timer costs by the clock, not by the pairing)', () => {
    const r = runQueueModel(10, { periodicMs: 5000 });
    expect(r.alarmsPerPairing).toBeGreaterThan(1);
    expect(r.rowsPerPairing).toBeGreaterThan(2);
  });

  it('REPORTED, not pinned: the spec read literally (re-aim the alarm after every change) is over the bound at 10 queuers; the design pins the lazy rule', () => {
    expect(runQueueModel(10, { alarmRule: 'eager' }).rowsPerPairing).toBeGreaterThan(2);
    expect(runQueueModel(10, { alarmRule: 'eager' }).alarmsPerPairing).toBeGreaterThan(1);
  });

  it('the band steps are the spec table: 100, 200, 400, 700, then unbounded at 15, 30, 60 and 120 s', () => {
    expect(BAND_STEPS.map(([from, half]) => [from, half])).toEqual([[0, 100], [15_000, 200], [30_000, 400], [60_000, 700], [120_000, Infinity]]);
    expect([0, 14_999, 15_000, 30_000, 60_000, 119_999, 120_000].map(bandAt)).toEqual([100, 100, 200, 400, 700, 700, Infinity]);
    expect([50, 100, 101, 400, 700, 701, 5000].map(waitForGap)).toEqual([0, 0, 15_000, 30_000, 60_000, 120_000, 120_000]);
  });
});
