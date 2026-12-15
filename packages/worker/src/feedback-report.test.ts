// GH-1417 S3: a player's report of the other player's chat, through POST /api/feedback. The twin and the schema agree on the shape
// (`feedback-meta.test.ts`); this holds what the Worker does with it: it stores it, limits it (5 a session in 10 minutes), closes with
// the feedback switch, never makes it a GitHub issue link, and refuses every id a report must not carry.
import { describe, expect, it } from 'vitest';
import { handleFeedback } from './feedback-ingest';
import { RETENTION_MS, applyFeedbackAction, feedbackDetail, listFeedback, parseFeedbackFilter, purgeExpired, purgeReports, setFeedbackOpen } from './feedback-triage';
import { handleIngest } from './ingest';
import { FEEDBACK_HTML } from './feedback-page';
import { openTestD1 } from './test-d1';
import type { Env } from './d1';

const ORIGIN = 'https://game.example.workers.dev';
const NOW = 1_790_000_000_000;
const MIN = 60_000;
const S1 = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const S2 = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';
const PLAYER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const REPORT = {
  v: 1,
  t: NOW - 3000,
  source: 'match',
  category: 'report',
  text: 'He kept at it all match.',
  build: '0.133.11',
  session: S1,
  map: 'wadi_tarfan',
  context: { lines: ['1: you are rubbish', '0: gg', '1: report me then'], seat: 0, reported_seat: 1, reason: 'abuse', reported_public_id: 'K7M4Q2XW' },
};

function setup() {
  const db = openTestD1();
  const env: Env = { DB: db, ASSETS: { fetch: async () => new Response('') } };
  const post = (meta: unknown, now = NOW, extra: (f: FormData) => void = () => undefined, headers: Record<string, string> = {}) => {
    const f = new FormData();
    f.set('meta', JSON.stringify(meta));
    extra(f);
    return handleFeedback(new Request(`${ORIGIN}/api/feedback`, { method: 'POST', body: f, headers: { origin: ORIGIN, 'cf-connecting-ip': '203.0.113.9', ...headers } }), env, now);
  };
  const rows = () => db.raw.prepare('SELECT * FROM feedback ORDER BY id').all() as Record<string, unknown>[];
  return { db, env, post, rows };
}
const err = async (r: Response) => (await r.json()) as { error?: string; retryAfter?: number };

describe('the test database', () => {
  it('accepts the report category and the match source: migration 0007, with no fixture standing in for it', () => {
    const h = setup();
    expect(() =>
      h.db.raw.prepare(`INSERT INTO feedback (received_at, t, build, source, category, text, context, updated_at) VALUES (1, 1, '0.1.0', 'match', 'report', '', '{}', 1)`).run()
    ).not.toThrow();
  });
});

describe('POST /api/feedback with a report', () => {
  it('stores it as new, with the reporter\'s session and the evidence in context, and no tester, contact or player', async () => {
    const h = setup();
    const res = await h.post(REPORT);
    expect(res.status).toBe(201);
    const [row] = h.rows();
    expect(row).toMatchObject({ source: 'match', category: 'report', status: 'new', session: S1, player: null, tester: null, contact: null, map: 'wadi_tarfan', text: 'He kept at it all match.' });
    expect(JSON.parse(row.context as string)).toEqual(REPORT.context);
  });

  it('a report with no note and no session (an opt-out) is stored and read as a report', async () => {
    const h = setup();
    const res = await h.post({ ...REPORT, text: '', session: undefined });
    expect(res.status).toBe(201);
    expect(h.rows()[0]).toMatchObject({ category: 'report', text: '', session: null });
  });

  it.each([
    ['a tester label', { tester: 'dana' }, 'tester'],
    ['a contact', { contact: 'dana on Discord' }, 'contact'],
    ['the persistent player id', { player: PLAYER }, 'player'],
    ['a room code in the context', { context: { ...REPORT.context, room_code: 'ABC234' } }, 'context key'],
    ['no lines', { context: { ...REPORT.context, lines: [] } }, 'context.lines'],
    ['a persistent anonymous id as the reported id', { context: { ...REPORT.context, reported_public_id: PLAYER } }, 'context.reported_public_id'],
    ['the pause source', { source: 'pause' }, 'category does not match source'],
  ])('refuses %s with 400 "%s" and stores nothing', async (_n, patch, why) => {
    const h = setup();
    const res = await h.post({ ...REPORT, ...patch });
    expect(res.status).toBe(400);
    expect((await err(res)).error).toBe(why);
    expect(h.rows()).toEqual([]);
  });

  it('refuses a picture and a replay with a report: only the pause form sends those', async () => {
    const h = setup();
    const png = new Uint8Array(64);
    png.set(new TextEncoder().encode('RIFF'), 0);
    png.set(new TextEncoder().encode('WEBP'), 8);
    const shot = await h.post(REPORT, NOW, (f) => f.set('shot', new Blob([png], { type: 'image/webp' }), 'shot.webp'));
    expect(shot.status).toBe(400);
    const replay = await h.post(REPORT, NOW, (f) => f.set('replay', new Blob(['{}'], { type: 'application/json' }), 'replay.json'));
    expect(replay.status).toBe(400);
    expect(h.rows()).toEqual([]);
  });

  it('is closed by the feedback switch (410) and by a foreign origin (403)', async () => {
    const h = setup();
    expect((await h.post(REPORT, NOW, () => undefined, { origin: 'https://evil.example' })).status).toBe(403);
    await setFeedbackOpen(h.db, false, NOW);
    expect((await h.post(REPORT)).status).toBe(410);
    expect(h.rows()).toEqual([]);
  });
});

describe('the report limit (the lead\'s D7): 5 a session in 10 minutes', () => {
  it('the sixth report from one session inside the window is 429 with a retry time, and a different session is not affected', async () => {
    const h = setup();
    for (let i = 0; i < 5; i++) expect((await h.post(REPORT, NOW + i * 1000)).status, `report ${i + 1}`).toBe(201);
    const sixth = await h.post(REPORT, NOW + 5000);
    expect(sixth.status).toBe(429);
    const wait = (await err(sixth)).retryAfter ?? 0;
    // the oldest of the five was at NOW, so the window frees it at NOW + 10 min: 595 s after the sixth try
    expect(wait).toBe(595);
    expect((await h.post({ ...REPORT, session: S2 }, NOW + 5000)).status).toBe(201);
    expect(h.rows()).toHaveLength(6);
  });

  it('the window moves: ten minutes after the oldest, a report is accepted again', async () => {
    const h = setup();
    for (let i = 0; i < 5; i++) await h.post(REPORT, NOW + i * 1000);
    expect((await h.post(REPORT, NOW + 10 * MIN - 1)).status).toBe(429);
    expect((await h.post(REPORT, NOW + 10 * MIN + 1)).status).toBe(201);
  });

  it('ordinary notes from the session do not spend its five, and reports do not leave it unable to send a note', async () => {
    const h = setup();
    const note = { v: 1, t: NOW, source: 'pause', category: 'idea', text: 'x', build: '0.133.11', session: S1, context: {} };
    for (let i = 0; i < 4; i++) expect((await h.post(note, NOW + i)).status).toBe(201);
    for (let i = 0; i < 5; i++) expect((await h.post(REPORT, NOW + 10 + i)).status, `report ${i + 1}`).toBe(201);
    // ten in the hour is the general limit: nine rows so far, so one more note is the tenth and a further one is refused by THAT limit
    expect((await h.post(note, NOW + 100)).status).toBe(201);
    expect((await h.post(note, NOW + 101)).status).toBe(429);
  });

  it('reports with no session share a smaller ceiling of 20 in 10 minutes, and do not count toward any session\'s five', async () => {
    const h = setup();
    const anon = { ...REPORT, session: undefined };
    for (let i = 0; i < 20; i++) expect((await h.post(anon, NOW + i, () => undefined, { 'cf-connecting-ip': `198.51.100.${i + 1}` })).status, `anonymous ${i + 1}`).toBe(201);
    expect((await h.post(anon, NOW + 30, () => undefined, { 'cf-connecting-ip': '198.51.100.99' })).status).toBe(429);
    expect((await h.post(REPORT, NOW + 31)).status).toBe(201);
  });
});

describe('triage: a report is read on /stats and never filed as a GitHub issue', () => {
  it('its detail carries the evidence and no issue link, and the file and issue actions answer 409', async () => {
    const h = setup();
    await h.post(REPORT);
    const d = await feedbackDetail(h.env, 1, ORIGIN);
    expect(d?.category).toBe('report');
    expect(d?.issue).toEqual({ url: '', title: '', body: '', truncated: false });
    expect(d?.context).toEqual(REPORT.context);
    for (const action of [{ action: 'file' }, { action: 'file', issue: 12 }, { action: 'issue', issue: 12 }]) {
      const r = await applyFeedbackAction(h.env, 1, action, NOW);
      expect(r).toEqual({ ok: false, code: 409, error: 'a report is never filed as a GitHub issue' });
    }
    expect(h.rows()[0].status).toBe('new');
  });

  it('the lead can still triage, dismiss, note and delete it', async () => {
    const h = setup();
    await h.post(REPORT);
    expect((await applyFeedbackAction(h.env, 1, { action: 'triage' }, NOW))).toMatchObject({ ok: true, status: 'triaged' });
    expect((await applyFeedbackAction(h.env, 1, { action: 'note', note: 'read it' }, NOW))).toMatchObject({ ok: true });
    expect((await applyFeedbackAction(h.env, 1, { action: 'delete' }, NOW))).toMatchObject({ ok: true, status: 'deleted' });
    expect(h.rows()).toEqual([]);
  });

  it('an ordinary note still gets its issue link (the refusal is for reports alone)', async () => {
    const h = setup();
    await h.post({ v: 1, t: NOW, source: 'pause', category: 'idea', text: 'more routes', build: '0.133.11', context: {} });
    const d = await feedbackDetail(h.env, 1, ORIGIN);
    expect(d?.issue?.url).toContain('https://github.com/');
  });
});

// GH-2249, review S1: the code keeps the copy's promise ("a report is never shown beside" the visit's usage reports or other feedback).
// The reporter's session sits beside a note of theirs that carries a tester label and a contact, and telemetry that carries their
// persistent player id. None of it reaches the report's detail or the list row, and the report reaches none of theirs.
describe('a report is never joined to its session (review S1)', () => {
  const TESTER = 'dana-tester';
  const CONTACT = 'dana@example.org';
  async function seeded() {
    const h = setup();
    const ev = (t: number, extra: Record<string, unknown>) => ({ v: 1, player: PLAYER, session: S1, build: '0.133.11', t, ...extra });
    const ingest = await handleIngest(
      new Request(`${ORIGIN}/api/events`, {
        method: 'POST',
        body: JSON.stringify({ events: [ev(NOW - 9 * MIN, { type: 'mission_start', mission: 'beit_sahwan_2_foothold', replay: false })] }),
      }),
      h.env,
      NOW
    );
    expect(ingest.status).toBeLessThan(300);
    // The same browser's ordinary note: it names its tester and contact, and carries the player id.
    const note = await h.post({ v: 1, t: NOW - 5 * MIN, source: 'pause', category: 'idea', text: 'more routes', build: '0.133.11', session: S1, player: PLAYER, tester: TESTER, contact: CONTACT, context: {} }, NOW - 5 * MIN);
    expect(note.status).toBe(201);
    expect((await h.post(REPORT)).status).toBe(201);
    const ids = h.rows().map((r) => [r.category, r.id] as const);
    const noteId = Number(ids.find(([c]) => c === 'idea')?.[1]);
    const reportId = Number(ids.find(([c]) => c === 'report')?.[1]);
    // The fixture really does hold what must not leak: telemetry with the player id, and the note with tester and contact, on S1.
    expect(h.db.raw.prepare('SELECT COUNT(*) AS n FROM events_all WHERE session = ?').get(S1)).toEqual({ n: 1 });
    expect(h.rows().find((r) => r.id === noteId)).toMatchObject({ session: S1, player: PLAYER, tester: TESTER, contact: CONTACT });
    return { h, noteId, reportId };
  }
  const leaks = (v: unknown): string[] => {
    const text = JSON.stringify(v);
    return [TESTER, CONTACT, PLAYER, PLAYER.slice(0, 8), S1, S1.slice(0, 8), 'mission_start', 'FB-'].filter((x) => text.includes(x));
  };

  it('the report\'s detail shows no session, no timeline, no telemetry and none of the session\'s other notes', async () => {
    const { h, reportId } = await seeded();
    const d = await feedbackDetail(h.env, reportId, ORIGIN);
    expect(d?.category).toBe('report');
    expect(d?.timeline).toEqual([]);
    expect(d?.session).toBeNull();
    // Everything but its own ref (FB-000n, which names nothing) and its own evidence.
    expect(leaks({ ...d, ref: '' })).toEqual([]);
  });

  it('the report\'s detail page, as the stats page paints it, carries none of it either', async () => {
    const { h, reportId } = await seeded();
    const d = await feedbackDetail(h.env, reportId, ORIGIN);
    const script = FEEDBACK_HTML.slice(FEEDBACK_HTML.indexOf('<script'), FEEDBACK_HTML.lastIndexOf('</script>'));
    const src = script.slice(script.indexOf('function kvRow'), script.indexOf('\nfunction paintSwitch'));
    const paint = new Function(
      'const esc=(s)=>String(s??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");const when=()=>"";const clock=()=>"";' + src + ';return detailHtml;',
    )() as (d: unknown) => string;
    const html = paint(d);
    expect(html).toContain('you are rubbish');
    expect(leaks(html.replace(/FB-\d+/g, ''))).toEqual([]);
  });

  it('the report\'s list row shows no session, so it cannot be read across to the same session\'s notes', async () => {
    const { h, reportId, noteId } = await seeded();
    const list = await listFeedback(h.db, parseFeedbackFilter(new URL(`${ORIGIN}/stats/feedback?status=all`)));
    const report = list.rows.find((r) => r.id === reportId);
    expect(report?.session).toBeNull();
    expect(leaks({ ...report, ref: '' })).toEqual([]);
    // The ordinary note keeps its short session (only the report is cut off from it).
    expect(list.rows.find((r) => r.id === noteId)?.session).toBe(S1.slice(0, 8));
  });

  it('the report never appears in the timeline of the same session\'s other notes', async () => {
    const { h, noteId, reportId } = await seeded();
    const d = await feedbackDetail(h.env, noteId, ORIGIN);
    const ids = (d?.timeline ?? []).map((e) => e.feedbackId);
    expect(ids).toContain(noteId);
    expect(ids).not.toContain(reportId);
    expect(d?.timeline.map((e) => e.type)).toEqual(['mission_start', 'feedback']);
  });
});

// Review: W15, the session-less ceiling counts only session-less reports.
describe('the session-less report ceiling (review W15)', () => {
  it('twenty reports WITH sessions do not spend the session-less twenty, and twenty without do', async () => {
    const h = setup();
    const { session: _s, ...noSession } = REPORT;
    void _s;
    for (let i = 0; i < 20; i++) {
      // twenty different sessions, so the per-session five never bites
      const sess = `7c9e6679-7425-40de-944b-e07fc1f9${String(i).padStart(4, '0')}`;
      expect((await h.post({ ...REPORT, session: sess }, NOW + i)).status, `with session ${i}`).toBe(201);
    }
    // the session-less count is still zero: a session-less report is accepted
    expect((await h.post(noSession, NOW + 30, () => undefined, { 'cf-connecting-ip': '198.51.100.1' })).status).toBe(201);
  });
  it('twenty session-less reports in ten minutes fill their ceiling; the twenty-first waits', async () => {
    const h = setup();
    const { session: _s, ...noSession } = REPORT;
    void _s;
    for (let i = 0; i < 20; i++) expect((await h.post(noSession, NOW + i * 1000, () => undefined, { 'cf-connecting-ip': `198.51.100.${i + 1}` })).status, `n=${i}`).toBe(201);
    const r = await h.post(noSession, NOW + 21_000, () => undefined, { 'cf-connecting-ip': '198.51.100.99' });
    expect(r.status).toBe(429);
  });
});

// Review W20: the stats page never offers "File as GitHub issue" for a report.
describe('the stats page for a report (review W20)', () => {
  const detailHtml = (): ((d: unknown) => string) => {
    const script = FEEDBACK_HTML.slice(FEEDBACK_HTML.indexOf('<script'), FEEDBACK_HTML.lastIndexOf('</script>'));
    const from = script.indexOf('function kvRow');
    const to = script.indexOf('\nfunction paintSwitch');
    const src = script.slice(from, to);
    const fn = new Function(
      'const esc=(s)=>String(s??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");const when=()=>"";const clock=()=>"";' + src + ';return detailHtml;',
    );
    return fn() as (d: unknown) => string;
  };
  const base = { id: 1, ref: 'FB-1', category: 'report', who: 'anonymous', receivedAt: 0, status: 'new', text: '', issueNumber: null, note: '', replay: null, shot: null, timeline: [], context: { lines: ['1: x'] }, source: 'match', build: 'b', transitions: ['filed', 'triaged', 'dismissed'] };
  it('a report has no File button and says it is never turned into an issue', () => {
    const html = detailHtml()({ ...base, issue: { url: '', title: '', body: '', truncated: false } });
    expect(html).not.toContain('data-act="file"');
    expect(html).toContain('never turned into a GitHub issue link');
    expect(html).toContain('data-act="triage"');
  });
  it('an ordinary note still has it (so the guard above is not vacuous)', () => {
    const html = detailHtml()({ ...base, category: 'bug', issue: { url: 'https://github.com/x', title: 't', body: 'b', truncated: false } });
    expect(html).toContain('data-act="file"');
  });
  // GH-2249: the page carries three cases, one per kind of link: a privacy request has NONE (null, GH-1417 C2), a report an EMPTY one.
  it('a privacy request (no link at all) has no File button and no issue preview, and says it is private, not a report', () => {
    const html = detailHtml()({ ...base, category: 'privacy', source: 'privacy', context: {}, issue: null });
    expect(html).not.toContain('data-act="file"');
    expect(html).not.toContain('class="issue"');
    expect(html).toContain('A private privacy request');
    expect(html).not.toContain("A report of a player");
  });
  it('a report shows no issue preview either, and an ordinary note does', () => {
    expect(detailHtml()({ ...base, issue: { url: '', title: 'T', body: 'B', truncated: false } })).not.toContain('class="issue"');
    expect(detailHtml()({ ...base, category: 'bug', issue: { url: 'https://github.com/x', title: 't', body: 'b', truncated: false } })).toContain('class="issue"');
  });
});

// Review (design 3.4): reports are deleted whole at 180 days, because their context holds another player's words. GH-2249: by
// `purgeReports`, on the retention pass alone; `purgeExpired` runs on both passes and never touches a report.
describe('a report is deleted at 180 days', () => {
  const envOf = (h: ReturnType<typeof setup>) => ({ DB: h.db, ASSETS: { fetch: async () => new Response('') } }) as Env;
  const sessionOf = (n: number) => `7c9e6679-7425-40de-944b-e07fc1f9${String(n).padStart(4, '0')}`;

  it('the whole row goes at 180 days, a newer report stays, and an ordinary old note keeps its note and context', async () => {
    const h = setup();
    expect((await h.post(REPORT, NOW)).status).toBe(201);
    expect((await h.post({ ...REPORT, session: S2 }, NOW + 1000)).status).toBe(201);
    expect((await h.post({ v: 1, t: NOW, source: 'menu', category: 'idea', text: 'keep this note', build: '0.133.11', session: S1, context: { route: '/' } }, NOW + 2000)).status).toBe(201);
    const old = (h.rows()[0] as { id: number }).id;
    const oldNote = (h.rows()[2] as { id: number }).id;
    h.db.raw.prepare('UPDATE feedback SET received_at = ? WHERE id IN (?, ?)').run(NOW - RETENTION_MS - 1, old, oldNote);
    const env = envOf(h);
    // The main pass's purge (both passes run it): the old note loses its session, and the old report is not touched at all.
    expect(await purgeExpired(env, NOW + 5000)).toBe(1);
    type Left = { id: number; category: string; text: string; context: string; session: string | null };
    const kept = (h.rows() as Left[]).find((r) => r.id === old);
    expect(kept?.session, 'purgeExpired leaves a report whole for purgeReports').toBe(S1);
    expect(JSON.parse(kept?.context ?? '{}').lines).toHaveLength(3);
    // The retention pass's delete: the old report goes whole; the newer report and the ordinary note stay.
    expect(await purgeReports(env, NOW + 5000)).toBe(1);
    const left = h.rows() as Left[];
    expect(left.some((r) => r.id === old)).toBe(false);
    expect(left.filter((r) => r.category === 'report')).toHaveLength(1);
    const note = left.find((r) => r.id === oldNote);
    expect(note?.text).toBe('keep this note');
    expect(note?.session).toBeNull();
  });

  it('a report one millisecond inside 180 days stays; one millisecond past goes', async () => {
    const h = setup();
    expect((await h.post(REPORT, NOW)).status).toBe(201);
    expect((await h.post({ ...REPORT, session: S2 }, NOW + 1)).status).toBe(201);
    const [a, b] = (h.rows() as { id: number }[]).map((r) => r.id);
    const at = NOW + 10_000;
    h.db.raw.prepare('UPDATE feedback SET received_at = ? WHERE id = ?').run(at - RETENTION_MS, a); // exactly 180 days: not yet
    h.db.raw.prepare('UPDATE feedback SET received_at = ? WHERE id = ?').run(at - RETENTION_MS - 1, b);
    expect(await purgeReports(envOf(h), at)).toBe(1);
    expect((h.rows() as { id: number }[]).map((r) => r.id)).toEqual([a]);
  });

  it('a backlog past the limit: one run clears the limit, oldest first, the next the rest, and a third finds nothing', async () => {
    const h = setup();
    for (let i = 0; i < 7; i++) expect((await h.post({ ...REPORT, session: sessionOf(i) }, NOW + i)).status).toBe(201);
    const ids = (h.rows() as { id: number }[]).map((r) => r.id);
    h.db.raw.prepare('UPDATE feedback SET received_at = ?').run(NOW - RETENTION_MS - 1);
    const env = envOf(h);
    expect(await purgeReports(env, NOW + 10_000, 6)).toBe(6);
    expect((h.rows() as { id: number }[]).map((r) => r.id)).toEqual([ids[6]]);
    expect(await purgeReports(env, NOW + 10_000, 6)).toBe(1);
    expect(h.rows()).toHaveLength(0);
    expect(await purgeReports(env, NOW + 10_000, 6)).toBe(0);
  });

  it('never deletes a row of any other category, however old', async () => {
    const h = setup();
    expect((await h.post({ v: 1, t: NOW, source: 'menu', category: 'idea', text: 'an idea', build: '0.133.11', session: S1, context: { route: '/' } }, NOW)).status).toBe(201);
    expect((await h.post({ v: 1, t: NOW, source: 'debrief', category: 'rating', rating: 3, text: '', build: '0.133.11', session: S2, context: {} }, NOW + 1)).status).toBe(201);
    h.db.raw.prepare('UPDATE feedback SET received_at = ?').run(NOW - RETENTION_MS - 1);
    expect(await purgeReports(envOf(h), NOW + 10_000)).toBe(0);
    expect(h.rows()).toHaveLength(2);
  });
});

