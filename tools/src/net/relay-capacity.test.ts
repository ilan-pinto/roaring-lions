import { describe, expect, it } from 'vitest';
import {
  DESIGN_BUSY,
  MEASURED,
  PRICES,
  freeMatchesPerDay,
  paidIncludedMatchesPerMonth,
  paidUsdPerMonth,
  perMatch,
  type MatchModel,
} from './relay-capacity.js';

// Every expected value below is a LITERAL worked by hand, not read back from the module (the oracle takes literals).
const m20: MatchModel = { label: 't', minutes: 20, inMsgsPerS: 7.59, rowsPerMin: 75.3 };

describe('relay-capacity arithmetic (GH-2060)', () => {
  it('per match: 20 minutes at 7.59 msg/s, 75.3 rows/min, 128 MB', () => {
    const p = perMatch(m20);
    expect(p.inMessages).toBeCloseTo(9108, 6); // 7.59 * 1200
    expect(p.rowsWritten).toBeCloseTo(1506, 6); // 75.3 * 20
    expect(p.gbSeconds).toBeCloseTo(150, 6); // 0.125 * 1200
    expect(p.doRequests).toBeCloseTo(4 + 20 + 9108 / 20, 6); // 479.4
  });

  it('Free: rows written bind, 66 matches a day measured, 37 at the 2.2 rows/s design bound', () => {
    const f = freeMatchesPerDay(m20);
    expect(f.binds).toBe('rows written');
    expect(f.matches).toBe(66); // floor(100000 / 1506)
    expect(f.byResource['DO duration']).toBeCloseTo(86.666, 2); // 13000 / 150
    expect(freeMatchesPerDay({ ...m20, ...DESIGN_BUSY }).matches).toBe(37); // floor(100000 / 2660)
  });

  it('Paid: the base fee covers 2,085 heavy 20-minute matches a month and DO requests run out first', () => {
    const i = paidIncludedMatchesPerMonth(m20);
    expect(i.binds).toBe('DO requests');
    expect(i.matches).toBe(2085); // floor(1,000,000 / 479.4)
  });

  it('Paid: the bill is the base fee until an allowance runs out, then overage at the published rates', () => {
    expect(paidUsdPerMonth(m20, 30).total).toBe(5); // 900 matches a month: nothing over
    // 1000 a day = 30,000 a month: requests 479.4*30000 = 14,382,000 (13,382,000 over, $0.15/M = 2.0073);
    // duration 150*30000 = 4,500,000 GB-s (4,100,000 over, $12.50/M = 51.25); rows 45,180,000 < 50M, nothing.
    const c = paidUsdPerMonth(m20, 1000);
    expect(c.requests).toBeCloseTo(2.0073, 3);
    expect(c.duration).toBeCloseTo(51.25, 6);
    expect(c.rows).toBe(0);
    expect(c.total).toBeCloseTo(58.2573, 3);
  });

  it('the published figures are pinned to what the note cites', () => {
    expect(PRICES.freeSqliteRowsWrittenPerDay.value).toBe(100_000);
    expect(PRICES.wsMessagesPerRequest.value).toBe(20);
    expect(PRICES.paidGbSecondsUsdPerMillion.value).toBe(12.5);
    expect(MEASURED.heavy.inMsgsPerS).toBe(7.59);
  });
});
