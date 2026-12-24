/**
 * GH-3004: one open of /stats reads a bounded number of rows, however many are stored. Counted by D1's own `rows_read` (rows
 * scanned, not rows returned) on Miniflare's D1, through the real dispatcher, with every table the page reads filled
 * past its bound (`READ_MAX`).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { READ_MAX } from './recent-events';
import { STATS_HTML } from './stats-page';
import { ROWS_NOW, rowsOf, statsGet, storeOtherRows, storeRequests } from './stats-rows.test-helper';
import { openRowD1, type RowD1 } from './test-d1-rows';

/** What the page asks for when it opens (the feedback badge included), read from the page itself. */
const PANELS = [...new Set([...STATS_HTML.matchAll(/(?:get(?:Or)?\('|fetch\('\/stats\/api\/)([a-z/-]+)'[,)]/g)].map((m) => m[1] as string))].filter((p) => p !== 'timeline');
/** The ceilings, literal: 75 rows for each of the 2,500 a read may take, and 4 for a timeline. */
const PAGE_CEILING = 187_500;
const TIMELINE_CEILING = 10_000;
const B = 'beit_sahwan_breach';

describe('rows read by one open of /stats, every table past the bound', () => {
  let d1: RowD1;
  beforeAll(async () => {
    d1 = await openRowD1();
  }, 60_000);
  afterAll(() => d1.close());

  it('counts every panel the page asks for', () => {
    expect([...PANELS].sort()).toEqual(['accounts', 'crashes', 'feedback/count', 'funnel', 'health', 'loadouts', 'missions', 'per-day', 'reach', 'summary', 'testers']);
  });

  it('the legacy table alone: under the ceiling, and not a row more when more is stored', async () => {
    await storeOtherRows(d1.raw.db, READ_MAX + 500);
    const once = await rowsOf(d1, PANELS);
    await storeOtherRows(d1.raw.db, READ_MAX + 500);
    const twice = await rowsOf(d1, PANELS);
    expect(twice.by).toEqual(once.by);
    expect(twice.read, twice.log.join('\n')).toBeLessThanOrEqual(PAGE_CEILING);
  }, 60_000);

  it('requests of one event each: the same', async () => {
    await storeRequests(d1.raw.db, READ_MAX + 500, 1);
    const once = await rowsOf(d1, PANELS);
    await storeRequests(d1.raw.db, 2 * READ_MAX, 1);
    const twice = await rowsOf(d1, PANELS);
    expect(twice.by).toEqual(once.by);
    expect(twice.read, twice.log.join('\n')).toBeLessThanOrEqual(PAGE_CEILING);
  }, 60_000);

  it('a filter that matches little, or nothing, reads no further back to fill itself', async () => {
    for (const q of ['range=7d&who=testers', 'range=all&who=all&tester=dana', 'range=all&who=all&tester=nobody']) {
      expect((await rowsOf(d1, PANELS, q)).read, q).toBeLessThanOrEqual(PAGE_CEILING);
    }
  }, 60_000);

  it("a tester's timeline and a feedback note's timeline are bounded too", async () => {
    expect((await rowsOf(d1, ['timeline'], 'tester=dana')).read).toBeLessThanOrEqual(TIMELINE_CEILING);
    const last = (await d1.raw.db.prepare('SELECT MAX(id) AS id FROM event_batch').first<{ id: number }>())?.id;
    await d1.raw.db
      .prepare(`INSERT INTO feedback (received_at, t, session, build, source, category, text, context, updated_at) VALUES (?1, ?1, ?2, '0.1.0', 'pause', 'bug', 'x', '{}', ?1)`)
      .bind(ROWS_NOW, `s-p${last}`)
      .run();
    const { id } = (await d1.raw.db.prepare('SELECT MAX(id) AS id FROM feedback').first<{ id: number }>()) ?? { id: 0 };
    const note = await d1.measure(async () => (await (await statsGet(d1.db, `feedback/${id}`)).json()) as { timeline: { type: string }[] });
    expect(note.value.timeline.map((e) => e.type)).toEqual(['mission_start', 'feedback']);
    expect(note.read, note.log.join('\n')).toBeLessThanOrEqual(TIMELINE_CEILING);
  }, 60_000);

  // Each kind of event makes a different panel sort or group; the ceiling holds for each.
  const KINDS: Record<string, Record<string, unknown>> = {
    'won missions, each with a cause of its own': { type: 'mission_end', mission: B, result: 'victory', cause: 'c-@', tick: 5, roe: 5, orders: { move: 1 } },
    'errors, each with a stack of its own': { type: 'client_error', hash: '@', name: 'n', message: 'm' },
    'progress, each from a tester of its own': { type: 'campaign_progress', mission: B, tester: '@' },
  };
  for (const [name, event] of Object.entries(KINDS)) {
    it(`a full read of ${name}`, async () => {
      await storeRequests(d1.raw.db, READ_MAX + 1, 1, event);
      const got = await rowsOf(d1, PANELS);
      expect(got.read, got.log.join('\n')).toBeLessThanOrEqual(PAGE_CEILING);
    }, 60_000);
  }
});
