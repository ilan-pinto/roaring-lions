import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  DESIGN_BUSY,
  MEASURED,
  PRICES,
  WATCHDOG_ALARM_S,
  freeMatchesPerDay,
  main,
  models,
  paidIncludedMatchesPerMonth,
  paidUsdPerMonth,
  perMatch,
  type MatchModel,
} from './relay-capacity.js';
import { ROOM_DAY_CAP_DEFAULT, ROOM_DAY_PUBLIC_CAP_DEFAULT } from '../../../packages/worker/src/match/room-budget';

// Every expected value below is a LITERAL worked by hand, not read back from the module (the oracle takes literals).
const m20: MatchModel = { label: 't', minutes: 20, inMsgsPerS: 7.59, rowsPerMin: 75.3 };

describe('relay-capacity arithmetic (GH-2060)', () => {
  it('per match: 20 minutes at 7.59 msg/s, 75.3 rows/min, 128 MB', () => {
    const p = perMatch(m20);
    expect(p.inMessages).toBeCloseTo(9108, 6); // 7.59 * 1200
    expect(p.rowsWritten).toBeCloseTo(1506, 6); // 75.3 * 20
    expect(p.gbSeconds).toBeCloseTo(150, 6); // 0.125 * 1200
    expect(p.alarms).toBeCloseTo(240, 6); // 1200 s / 5 s watchdog
    expect(p.doRequests).toBeCloseTo(4 + 20 + 9108 / 20 + 240, 6); // 719.4: the 240 alarm invocations are DO requests too
  });

  it('the alarm term is a third of the requests, and the idle match is 624', () => {
    expect(perMatch({ ...m20, inMsgsPerS: 6.0, rowsPerMin: 73.7 }).doRequests).toBeCloseTo(624, 6); // 4 + 20 + 360 + 240
    expect(perMatch({ ...m20, minutes: 35 }).alarms).toBeCloseTo(420, 6); // 2100 / 5
    expect(perMatch({ ...m20, minutes: 0 }).doRequests).toBe(4); // no minutes, no snapshots, no messages, no alarms
  });

  it('the watchdog period is the worker\'s: WATCHDOG_MS in match-room.ts, read from the source', () => {
    const src = readFileSync(new URL('../../../packages/worker/src/match/match-room.ts', import.meta.url), 'utf8');
    const ms = /export const WATCHDOG_MS = (\d+);/.exec(src)?.[1];
    expect(ms).toBe('5000');
    expect(WATCHDOG_ALARM_S * 1000).toBe(Number(ms));
  });

  it('Free: rows written bind, 66 matches a day measured, 37 at the 2.2 rows/s design bound', () => {
    const f = freeMatchesPerDay(m20);
    expect(f.binds).toBe('rows written');
    expect(f.matches).toBe(66); // floor(100000 / 1506)
    expect(f.byResource['DO duration']).toBeCloseTo(86.666, 2); // 13000 / 150
    expect(f.byResource['DO requests']).toBeCloseTo(139.0, 1); // 100000 / 719.4, alarms included
    expect(freeMatchesPerDay({ ...m20, ...DESIGN_BUSY }).matches).toBe(37); // floor(100000 / 2660)
  });

  it('the worker\'s room day cap fits Free at the design bound: it is at most freeMatchesPerDay of a busy 20-minute match (GH-2154)', () => {
    // 38 ran one above the 37.6 bound, about 1% over the row allowance on a full day; the cap must never pass the model again.
    const bound = freeMatchesPerDay({ ...m20, ...DESIGN_BUSY }).matches;
    expect(bound).toBe(37);
    expect(ROOM_DAY_CAP_DEFAULT).toBeLessThanOrEqual(bound);
    expect(ROOM_DAY_PUBLIC_CAP_DEFAULT).toBeLessThanOrEqual(ROOM_DAY_CAP_DEFAULT);
  });

  it('Paid: the base fee covers 1,390 heavy 20-minute matches a month and DO requests run out first', () => {
    const i = paidIncludedMatchesPerMonth(m20);
    expect(i.binds).toBe('DO requests');
    expect(i.matches).toBe(1390); // floor(1,000,000 / 719.4)
  });

  it('Paid: the bill is the base fee until an allowance runs out, then overage at the published rates', () => {
    expect(paidUsdPerMonth(m20, 30).total).toBe(5); // 900 matches a month: nothing over
    // 1000 a day = 30,000 a month: requests 719.4*30000 = 21,582,000 (20,582,000 over, $0.15/M = 3.0873);
    // duration 150*30000 = 4,500,000 GB-s (4,100,000 over, $12.50/M = 51.25); rows 45,180,000 < 50M, nothing.
    const c = paidUsdPerMonth(m20, 1000);
    expect(c.requests).toBeCloseTo(3.0873, 3);
    expect(c.duration).toBeCloseTo(51.25, 6);
    expect(c.rows).toBe(0);
    expect(c.total).toBeCloseTo(59.3373, 3);
    // 300 a day = 9,000 a month: requests 6,474,600 (5,474,600 over = 0.8212), duration 1,350,000 GB-s (950,000 over = 11.875).
    expect(paidUsdPerMonth(m20, 300).total).toBeCloseTo(17.6962, 3);
  });

  it('every published and measured figure, as a literal (a changed constant is a changed table)', () => {
    const values = Object.fromEntries(Object.entries(PRICES).map(([k, v]) => [k, v.value]));
    expect(values).toEqual({
      freeDoRequestsPerDay: 100000,
      freeDoGbSecondsPerDay: 13000,
      freeSqliteRowsWrittenPerDay: 100000,
      freeWorkerRequestsPerDay: 100000,
      wsMessagesPerRequest: 20,
      paidBaseUsdPerMonth: 5,
      paidIncludedDoRequestsPerMonth: 1000000,
      paidDoRequestsUsdPerMillion: 0.15,
      paidIncludedGbSecondsPerMonth: 400000,
      paidGbSecondsUsdPerMillion: 12.5,
      paidIncludedRowsWrittenPerMonth: 50000000,
      paidRowsWrittenUsdPerMillion: 1,
    });
    expect(MEASURED).toEqual({ idle: { inMsgsPerS: 6, rowsPerMin: 73.7 }, heavy: { inMsgsPerS: 7.59, rowsPerMin: 75.3 } });
    expect(DESIGN_BUSY).toEqual({ inMsgsPerS: 7, rowsPerMin: 133 });
  });

  it('models(): six rows, 20 and 35 minutes, idle then heavy then the design bound', () => {
    expect(models().map((m) => [m.label, m.minutes, m.inMsgsPerS, m.rowsPerMin])).toEqual([
      ['idle, 20 min', 20, 6, 73.7],
      ['heavy (measured), 20 min', 20, 7.59, 75.3],
      ['design bound, 20 min', 20, 7, 133],
      ['idle, 35 min', 35, 6, 73.7],
      ['heavy (measured), 35 min', 35, 7.59, 75.3],
      ['design bound, 35 min', 35, 7, 133],
    ]);
  });

  it('main() prints the table the note quotes', () => {
    const chunks: string[] = [];
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((c: string | Uint8Array) => {
      chunks.push(String(c));
      return true;
    }) as typeof process.stdout.write);
    try {
      main();
    } finally {
      spy.mockRestore();
    }
    const out = chunks.join('');
    expect(out).toContain('heavy (measured), 20 min       rows 1,506  DO req 719 (alarms 240)  GB-s 150  -> Free 66/day (binds: rows written;');
    expect(out).toContain('design bound, 20 min           rows 2,660  DO req 684 (alarms 240)  GB-s 150  -> Free 37/day');
    expect(out).toContain('Paid base covers 1,390/month (binds: DO requests)');
    expect(out).toContain('  300 a day: $17.70 (base 5, requests 0.82, duration 11.88, rows 0.00)');
    expect(out).toContain(' 1000 a day: $59.34 (base 5, requests 3.09, duration 51.25, rows 0.00)');
    expect(out).toContain(' 3000 a day: $263.85');
  });
});
