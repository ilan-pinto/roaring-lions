/** GH-3004. What the bounded read returns (the view's own rows while everything stored fits), and what the page says when it does
 *  not. The rows it scans are counted in `stats-bounded.test.ts`. */
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { accounts, missions, reach, summary, testers, timeline, type StatsFilter } from './stats';
import { sessionTimeline } from './feedback-triage';
import { READ_MAX, recentEvents } from './recent-events';
import { STATS_HTML } from './stats-page';
import { ROWS_NOW, statsGet } from './stats-rows.test-helper';
import { openTestD1 } from './test-d1';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 1, 10, 22);
const MAX = READ_MAX.toLocaleString('en-US');
const B = 'beit_sahwan_breach';
const all: StatsFilter = { since: 0, testersOnly: false, includeDev: false };
type Db = ReturnType<typeof openTestD1>;

/** One stored request. */
const request = (db: Db, at: number, events: Record<string, unknown>[], player = 'p') =>
  db.raw.prepare('INSERT INTO event_batch (received_at, player, events) VALUES (?, ?, ?)').run(at, player, JSON.stringify(events.map((e) => ({ v: 1, player, session: `s-${player}`, build: '1', t: at, ...e }))));
const legacy = (db: Db, at: number, type: string, player = 'old') =>
  db.raw.prepare("INSERT INTO events (type, player, session, tester, build, mission, t, received_at, dev, payload) VALUES (?, ?, ?, NULL, '1', NULL, ?, ?, 0, '{}')").run(type, player, `s-${player}`, at, at);
/** `n` heartbeats in requests of 50, received from `at` on. */
const beats = (db: Db, n: number, at: number, player = 'p') => {
  for (let i = 0; i < n; i += 50) request(db, at + i, Array.from({ length: Math.min(50, n - i) }, () => ({ type: 'heartbeat', tester: 'dani' })), player);
};
const types = async (db: Db, max: number) => (await db.prepare(`SELECT type FROM ${recentEvents(max)} ORDER BY src, seq, pos`).all<{ type: string }>()).results.map((r) => r.type);

describe('the newest stored events', () => {
  it('the bound is 2,500, the one literal of it here', () => {
    expect(READ_MAX).toBe(2_500);
  });

  it('within the bound: every row of the view, column for column, in the order the view meets them', async () => {
    const db = openTestD1();
    legacy(db, T0, 'a');
    legacy(db, T0 + 1, 'b');
    request(db, T0 + 2, [{ type: 'c', mission: B, tester: 'dani' }, { type: 'd', dev: true }]);
    request(db, T0 + 3, [{ type: 'e' }], 'q');
    const cols = 'type, player, session, tester, build, mission, t, received_at, dev, payload';
    const got = (await db.prepare(`SELECT ${cols} FROM ${recentEvents(5)} ORDER BY src, seq, pos`).all()).results;
    expect(got).toEqual((await db.prepare(`SELECT ${cols} FROM events_all`).all()).results);
    expect(got).toHaveLength(5);
  });

  it('past it: the newest requests first, then the newest of the legacy table', async () => {
    const db = openTestD1();
    for (const [i, t] of ['old1', 'old2', 'old3'].entries()) legacy(db, T0 + i, t);
    for (const [i, t] of ['new1', 'new2', 'new3'].entries()) request(db, T0 + 10 + i, [{ type: t }]);
    expect(await types(db, 4)).toEqual(['old3', 'new1', 'new2', 'new3']);
    expect(await types(db, 2)).toEqual(['new2', 'new3']);
  });

  it('a gap in the ids (a deleted sender, the purge) does not shorten the read: the bound counts events, not ids', async () => {
    const db = openTestD1();
    for (let i = 0; i < 10; i++) request(db, T0 + i, [{ type: `e${i}` }]);
    db.raw.exec('DELETE FROM event_batch WHERE id BETWEEN 3 AND 9');
    expect(await types(db, 3)).toEqual(['e0', 'e1', 'e9']);
  });
});

describe('the panels past the bound', () => {
  it('count the newest events up to the bound, and reach says when the newest event left out was received', async () => {
    const db = openTestD1();
    request(db, T0, [{ type: 'mission_start', mission: B, tester: 'dani' }], 'early');
    beats(db, READ_MAX, T0 + DAY);
    expect(await missions(db, all)).toEqual([]);
    expect(await summary(db, all)).toMatchObject({ players: 1, sessions: 1 });
    expect(await timeline(db, 'dani')).toEqual([]);
    expect(await sessionTimeline(db, 's-early')).toEqual([]);
    expect((await reach(db, all)).events).toEqual({ before: T0, inRange: true });
    // A range that starts after the newest event left out misses nothing.
    expect((await reach(db, { ...all, since: T0 })).events).toEqual({ before: T0, inRange: true });
    expect((await reach(db, { ...all, since: T0 + 1 })).events).toEqual({ before: T0, inRange: false });
  });

  it('exactly the bound stored: nothing left out', async () => {
    const db = openTestD1();
    request(db, T0, [{ type: 'mission_start', mission: B }], 'early');
    beats(db, READ_MAX - 1, T0 + DAY);
    expect(await missions(db, all)).toMatchObject([{ mission: B, attempts: 1 }]);
    expect(await reach(db, all)).toEqual({ events: { before: null, inRange: false }, players: { before: null }, accounts: { before: null } });
  });

  it('players and account snapshots: the newest up to the bound, and reach says from when, from one row past it', async () => {
    const db = openTestD1();
    const player = db.raw.prepare('INSERT INTO players (player, first_seen, last_seen, tester) VALUES (?1, ?2 - 7, ?2, ?3)');
    const account = db.raw.prepare("INSERT INTO accounts (player, t, credits, earned, unlocks, tiers, tester, dev) VALUES (?, ?, 1, 1, '[]', '[]', ?, 0)");
    db.raw.exec('BEGIN');
    for (let i = 0; i < READ_MAX; i++) {
      player.run(`p${i}`, T0 + i, i === 0 ? 'first' : null);
      account.run(`p${i}`, T0 + i, i === 0 ? 'first' : null);
    }
    db.raw.exec('COMMIT');
    const first = { ...all, tester: 'first' };
    expect((await testers(db, all)).map((t) => t.tester)).toEqual(['first']);
    expect(await accounts(db, first)).toHaveLength(1);
    expect(await reach(db, all)).toMatchObject({ players: { before: null }, accounts: { before: null } });
    player.run('late', T0 + 9_999, null);
    account.run('late', T0 + 9_999, null);
    expect(await testers(db, all)).toEqual([]);
    expect(await accounts(db, first)).toEqual([]);
    expect(await reach(db, all)).toMatchObject({ players: { before: T0 - 7 }, accounts: { before: T0 } });
  });

  it('crash reports: the newest up to the bound are counted, and the panel says what it left out', async () => {
    const db = openTestD1();
    const crash = db.raw.prepare("INSERT INTO crash_report (received_at, t, kind, launch, uptime_s, version, electron, platform, arch, gpu) VALUES (?, 1, 'renderer_gone', 'l', 1, '1', '33', 'darwin', 'arm64', 'g')");
    const at = ROWS_NOW - DAY;
    db.raw.exec('BEGIN');
    for (let i = 0; i < READ_MAX; i++) crash.run(at + i);
    db.raw.exec('COMMIT');
    const read = async (range = 'all') => (await (await statsGet(db, `crashes?range=${range}`)).json()) as { latest: unknown[]; groups: { n: number }[]; before: number | null };
    expect(await read()).toMatchObject({ groups: [{ n: READ_MAX }], before: null });
    crash.run(at + READ_MAX);
    const past = await read();
    expect(past).toMatchObject({ groups: [{ n: READ_MAX }], before: at });
    expect(past.latest).toHaveLength(50);
    db.raw.prepare('UPDATE crash_report SET received_at = ? WHERE id = 1').run(ROWS_NOW - 8 * DAY);
    expect((await read('7d')).before).toBeNull(); // the one left out is outside the range
  });
});

/** The real page, its script running, its requests answered by the real dispatcher over `db`. */
async function openPage(db: Db, down: readonly string[] = []) {
  const dom = new JSDOM(STATS_HTML, {
    url: 'https://g.dev/stats',
    runScripts: 'dangerously',
    beforeParse(w) {
      w.fetch = ((path: string) =>
        down.some((d) => path.startsWith(`/stats/api/${d}`)) ? Promise.resolve(new Response('{}', { status: 503 })) : statsGet(db, path.replace('/stats/api/', ''))) as typeof fetch;
    },
  });
  const doc = dom.window.document;
  /** The visible notes, by panel; the notes of the event panels must all read the same. */
  const notes = () => {
    const out: Record<string, string> = {};
    const seen: Record<string, number> = {};
    for (const p of doc.querySelectorAll<HTMLElement>('[data-cut]')) {
      const k = p.dataset.cut ?? '';
      if (p.hidden) continue;
      if (out[k] !== undefined) expect(p.textContent).toBe(out[k]);
      out[k] = p.textContent ?? '';
      seen[k] = (seen[k] ?? 0) + 1;
    }
    return { text: out, seen };
  };
  // The tester list is drawn after the notes are set.
  const settled = () => expect.poll(() => doc.querySelectorAll('#testers th').length, { timeout: 10_000 }).toBeGreaterThan(0);
  await settled();
  return { dom, doc, notes };
}

describe('the page says where it stopped', { timeout: 30_000 }, () => {
  const past = () => {
    const db = openTestD1();
    request(db, T0, [{ type: 'mission_start', mission: B, tester: 'dani' }], 'early');
    beats(db, READ_MAX, ROWS_NOW - DAY);
    db.raw.prepare("INSERT INTO players (player, first_seen, last_seen, tester) VALUES ('p', 1, ?, 'dani')").run(ROWS_NOW - DAY);
    return db;
  };

  it('everything stored was read: no top line and no note', async () => {
    const db = openTestD1();
    beats(db, READ_MAX, ROWS_NOW - DAY);
    const page = await openPage(db);
    expect(page.notes().text).toEqual({});
    page.dom.window.close();
  });

  it('beside every event panel when the range reaches past the bound; the undated lists whatever the range', async () => {
    const page = await openPage(past());
    const range = page.doc.getElementById('range') as HTMLSelectElement;
    // 30 days back from 20 December does not reach 1 November.
    const FURTHEST = `Furthest won reaches back to 2026-11-01 10:22 UTC: only the newest ${MAX} stored events are read, so it can be too low or missing.`;
    // The top line names the date whatever the range.
    const TOP = `This page reads the newest ${MAX} stored events: its figures reach back to 2026-11-01 10:22 UTC.`;
    expect(page.notes().text).toEqual({ page: TOP, testers: FURTHEST });
    range.value = 'all';
    range.dispatchEvent(new page.dom.window.Event('change'));
    await expect.poll(() => page.notes().text).toEqual({
      page: TOP,
      events:
        `These figures reach back to 2026-11-01 10:22 UTC: only the newest ${MAX} stored events are read. The chosen range starts earlier, so counts are too low, rates and medians cover the newer events only, and the first day shown may be incomplete.`,
      testers: FURTHEST,
    });
    expect(page.notes().seen.page).toBe(1);
    const [first] = page.doc.querySelectorAll('[data-cut]'); // above every panel
    expect((first as HTMLElement).dataset.cut).toBe('page');
    expect(page.notes().seen.events).toBe(8); // summary, per day, funnel, both tutorial funnels, missions, loadouts, field health
    (page.doc.querySelector('#testers button') as HTMLButtonElement).click();
    await expect.poll(() => page.notes().text.timeline).toBe(`This timeline reaches back to 2026-11-01 10:22 UTC: only the newest ${MAX} stored events are searched. Earlier ones are not listed.`);
    page.dom.window.close();
  });

  it('players, account snapshots and crash reports past their bound', async () => {
    const db = openTestD1();
    const n = READ_MAX + 1;
    const c = `WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < ${n})`;
    const at = ROWS_NOW - DAY;
    db.raw.exec(`${c} INSERT INTO players (player, first_seen, last_seen) SELECT 'p' || i, ${at} + 90000 * i, ${at} FROM c`);
    db.raw.exec(`${c} INSERT INTO accounts (player, t, credits, earned, unlocks, tiers, dev) SELECT 'p' || i, ${at} + i, 1, 1, '[]', '[]', 0 FROM c`);
    db.raw.exec(`${c} INSERT INTO crash_report (received_at, t, kind, launch, uptime_s, version, electron, platform, arch, gpu) SELECT ${at} + i, 1, 'renderer_gone', 'l', 1, '1', '33', 'darwin', 'arm64', 'g' FROM c`);
    const page = await openPage(db);
    expect(page.notes().text).toEqual({
      page: `This page reads the newest ${MAX} rows of each kind, and some lists below are cut off: the note beside each says how far back it reaches.`,
      testers: `This list reaches back to first visits on 2026-12-19 00:01 UTC: only the newest ${MAX} browsers are read, so a tester who first came earlier can be missing, or show too few missions and hours.`,
      accounts: `This list reaches back to 2026-12-19 00:00 UTC: only the newest ${MAX} account snapshots are read. Older ones are not listed.`,
      crashes: `These counts reach back to 2026-12-19 00:00 UTC: only the newest ${MAX} crash reports are read. Reports received earlier are not counted.`,
    });
    page.dom.window.close();
    // Any one of them cut off is enough for the top line.
    db.raw.exec('DELETE FROM players; DELETE FROM accounts;');
    const crashesOnly = await openPage(db);
    expect(Object.keys(crashesOnly.notes().text)).toEqual(['page', 'crashes']);
    crashesOnly.dom.window.close();
  });

  it('the feedback badge counts to 100 exactly, then says more than that', async () => {
    const badge = async (n: number) => {
      const db = openTestD1();
      const note = db.raw.prepare("INSERT INTO feedback (received_at, t, build, source, category, text, context, updated_at) VALUES (1, 1, '1', 'pause', 'bug', 'x', '{}', 1)");
      for (let i = 0; i < n; i++) note.run();
      const page = await openPage(db);
      await expect.poll(() => page.doc.getElementById('fb-new')?.textContent).not.toBe('');
      const text = page.doc.getElementById('fb-new')?.textContent;
      page.dom.window.close();
      return text;
    };
    expect(await badge(99)).toBe('99 new');
    expect(await badge(100)).toBe('100 new');
    expect(await badge(101)).toBe('100+ new');
    expect(await badge(250)).toBe('100+ new');
  });

  it('when that check does not answer, the page says it does not know', async () => {
    const page = await openPage(past(), ['reach']);
    const unknown = 'This page could not check whether older data was left out of these figures.';
    expect(page.notes().text).toEqual({ page: unknown, events: unknown, testers: unknown, accounts: unknown });
    page.dom.window.close();
  });
});
