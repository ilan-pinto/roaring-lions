// GH-3327: the measurement itself is report-only; what is pinned here is that it reads repairs off the step it names, that
// the wraps do not change the game, and that it refuses a table when nothing was repaired. Small forces, for time.
import { describe, expect, it } from 'vitest';
import type { MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { FlowField } from '@lions/sim';
import { MAP_ID } from './three-units';
import { scratchMap64 } from './map64-spike-map';
import { instrumentFields, measure, parseArgs, refuseUnlessRepaired, refuseUnlessSameHash, reportLines } from './collapse-stall';

const base = maps[MAP_ID] as MapJson;
const SMALL = { target: 60, runs: 1, warmup: 2, settle: 3 };

describe('the collapse measurement (GH-3327)', () => {
  it('on both worlds, removing a structure repairs followed fields and flips tiles', () => {
    const reports = measure([base, scratchMap64(base)], SMALL, { structures: 1 });
    expect(reports.map((r) => [r.width, r.height])).toEqual([[48, 48], [64, 64]]);
    for (const m of reports) {
      for (const o of m.orders) {
        expect(o.rows[0].counts.repaired, `${m.width} ${o.order}`).toBeGreaterThan(0);
        expect(o.rows[0].flipped).toBeGreaterThan(0);
        expect(o.rows[0].stepMs).toBeGreaterThan(0);
      }
    }
    expect(() => refuseUnlessRepaired(reports)).not.toThrow();
    expect(reportLines(reports, SMALL).filter((l) => l.startsWith('| 48x48 |') || l.startsWith('| 64x64 |'))).toHaveLength(8);
  }, 300_000);

  it('refuses a table when the removal is left out', () => {
    const reports = measure([base], SMALL, { structures: 1, remove: false });
    expect(reports[0].orders[0].rows[0].counts.repaired).toBe(0);
    expect(() => refuseUnlessRepaired(reports)).toThrow(/no field was repaired/);
  }, 300_000);

  it('refuses a table with no structure in it, and two readings that part', () => {
    expect(() => refuseUnlessRepaired(measure([base], SMALL, { structures: 0 }))).toThrow(/no structure was removed/);
    expect(() => refuseUnlessSameHash(1, 2, 'here')).toThrow(/wrapped run ended on hash 2, the bare run on 1/);
    expect(() => refuseUnlessSameHash(3, 3, 'here')).not.toThrow();
  }, 300_000);

  it('puts the class back after a reading', () => {
    const proto = FlowField.prototype as unknown as Record<string, unknown>;
    const before = [proto.repair, proto.compute];
    const wrap = instrumentFields();
    expect(proto.repair).not.toBe(before[0]);
    wrap.restore();
    expect([proto.repair, proto.compute]).toEqual(before);
  });

  it('counts a repair that gives up as a repair and a rebuild, and not as a build of its own', () => {
    const field = new FlowField(8, 8);
    const open = new Uint8Array(64);
    const wrap = instrumentFields();
    try {
      field.compute(open, open, 3, 3);
      expect(wrap.counts).toMatchObject({ repaired: 0, rebuilt: 0, builds: 1 });
      const shut = new Uint8Array(64);
      shut[3 * 8 + 3] = 1; // the goal itself closes: the repair has nothing to start from and rebuilds
      field.repair(shut, open, [3 * 8 + 3], 1, false);
      expect(wrap.counts).toMatchObject({ repaired: 1, rebuilt: 1, builds: 1 });
    } finally {
      wrap.restore();
    }
  });

  it('refuses an unknown flag and a bad number', () => {
    expect(() => parseArgs(['--maps=2'])).toThrow(/unknown flag/);
    expect(() => parseArgs(['--runs=0'])).toThrow(/integer >= 1/);
    expect(parseArgs(['--runs=2']).runs).toBe(2);
  });
});
