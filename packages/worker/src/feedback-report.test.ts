/**
 * GH-2877 (casual queue slice 4, the chat-safety design's report path): a report of another member from a public match reaches the feedback path
 * as category `report`, with the reported member's PUBLIC id and no other id. Oracles are literals.
 */
import { describe, expect, it } from 'vitest';
import { handleFeedback } from './feedback-ingest';
import { applyFeedbackAction, feedbackDetail, purgeExpired, splitReportLines } from './feedback-triage';
import { openTestD1 } from './test-d1';
import type { Env } from './d1';

const ORIGIN = 'https://game.example.workers.dev';
const NOW = 1_790_000_000_000;
const DAY = 86_400_000;
const REPORT = { v: 1, t: NOW - 5000, source: 'match', category: 'report', text: '', build: '0.139.0', context: {}, report: { reported_public_id: 'K7Q2ABCD', reason: 'cheating' } };

function setup() {
  const db = openTestD1();
  const env: Env = { DB: db, ASSETS: { fetch: async () => new Response('') } };
  const post = (meta: unknown, ip = '203.0.113.9', now = NOW) => {
    const f = new FormData();
    f.set('meta', JSON.stringify(meta));
    return handleFeedback(new Request(`${ORIGIN}/api/feedback`, { method: 'POST', body: f, headers: { origin: ORIGIN, 'cf-connecting-ip': ip } }), env, now);
  };
  const rows = () => db.raw.prepare('SELECT * FROM feedback ORDER BY id').all() as Record<string, unknown>[];
  return { db, env, post, rows };
}

describe('a report reaches the feedback path', () => {
  it('is stored as category report, source match, with the reported public id and NO other id, and answers 201', async () => {
    const h = setup();
    const res = await h.post({ ...REPORT, text: 'They saw through the fog.' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ref: 'FB-0001', id: 1 });
    expect(h.rows()).toEqual([expect.objectContaining({
      category: 'report', source: 'match', text: 'They saw through the fog.', status: 'new', received_at: NOW,
      player: null, session: null, tester: null, mission: null, map: null, tick: null, "commit": null, contact: null, shot_bytes: null, replay_bytes: null, dev: 0,
      context: '{"report":{"reported_public_id":"K7Q2ABCD","reason":"cheating"}}',
    })]);
  });

  it.each([
    ['a player id', { player: '0f8fad5b-d9cb-469f-a165-70867728950e' }],
    ['a session id', { session: '7c9e6679-7425-40de-944b-e07fc1f90ae7' }],
    ['a tester label', { tester: 'dana' }],
    ['a mission', { mission: 'beit_sahwan_2_foothold' }],
    ['a context', { context: { who: 'Sandstorm' } }],
    ['a reporter id inside the report', { report: { reported_public_id: 'K7Q2ABCD', reason: 'abuse', reporter: 'ADMQ0001' } }],
    ['an internal member id as the reported id', { report: { reported_public_id: 'member-1', reason: 'abuse' } }],
    ['the pause source', { source: 'pause' }],
  ])('a report with %s is a 400 and stores nothing', async (_n, patch) => {
    const h = setup();
    expect((await h.post({ ...REPORT, ...patch })).status).toBe(400);
    expect(h.rows()).toEqual([]);
  });

  it('a picture or a replay never rides a report (they are the pause form\'s)', async () => {
    const h = setup();
    const f = new FormData();
    f.set('meta', JSON.stringify(REPORT));
    f.set('shot', new Blob([new Uint8Array(12)], { type: 'image/webp' }), 'shot.webp');
    const res = await handleFeedback(new Request(`${ORIGIN}/api/feedback`, { method: 'POST', body: f, headers: { origin: ORIGIN } }), h.env, NOW);
    expect(res.status).toBe(400);
    expect(h.rows()).toEqual([]);
  });

  it('counts in its OWN daily bucket of 60: the 61st is a 429, and ordinary feedback is untouched by it (and it by feedback)', async () => {
    const h = setup();
    const ins = h.db.raw.prepare("INSERT INTO feedback (received_at, t, build, source, category, text, context, updated_at) VALUES (?, ?, '0.1.0', 'match', 'report', '', '{}', ?)");
    for (let i = 0; i < 60; i++) ins.run(NOW - 1000, NOW - 1000, NOW - 1000);
    // 60 anonymous notes beside them: the anonymous bucket (100) holds only if the 60 reports are left out of it
    const idea0 = h.db.raw.prepare("INSERT INTO feedback (received_at, t, build, source, category, text, context, updated_at) VALUES (?, ?, '0.1.0', 'menu', 'idea', 'x', '{}', ?)");
    for (let i = 0; i < 60; i++) idea0.run(NOW - 1000, NOW - 1000, NOW - 1000);
    const over = await h.post(REPORT, '203.0.113.20');
    expect(over.status).toBe(429);
    expect(((await over.json()) as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
    const idea = { v: 1, t: NOW, source: 'menu', category: 'idea', text: 'more maps', build: '0.139.0', context: {} };
    expect((await h.post(idea, '203.0.113.21')).status).toBe(201);
    // the global ceiling (500) likewise leaves the reports out: 450 notes by named players plus 60 reports are 510 rows, 450 of them counted
    const h3 = setup();
    const named = h3.db.raw.prepare("INSERT INTO feedback (received_at, t, player, build, source, category, text, context, updated_at) VALUES (?, ?, ?, '0.1.0', 'menu', 'idea', 'x', '{}', ?)");
    for (let i = 0; i < 450; i++) named.run(NOW - 1000, NOW - 1000, `p-${i}`, NOW - 1000);
    const rep3 = h3.db.raw.prepare("INSERT INTO feedback (received_at, t, build, source, category, text, context, updated_at) VALUES (?, ?, '0.1.0', 'match', 'report', '', '{}', ?)");
    for (let i = 0; i < 60; i++) rep3.run(NOW - 1000, NOW - 1000, NOW - 1000);
    expect((await h3.post(idea, '203.0.113.24')).status).toBe(201);
    // and the other way: 500 feedback notes in the day (the global ceiling) do not close reports
    const h2 = setup();
    const note = h2.db.raw.prepare("INSERT INTO feedback (received_at, t, build, source, category, text, context, updated_at) VALUES (?, ?, '0.1.0', 'menu', 'idea', 'x', '{}', ?)");
    for (let i = 0; i < 500; i++) note.run(NOW - 1000, NOW - 1000, NOW - 1000);
    expect((await h2.post(REPORT, '203.0.113.22')).status).toBe(201);
    expect((await h2.post(idea, '203.0.113.23')).status).toBe(429);
  });

  it('the per-address count of ten a day still limits one reporter (a report is anonymous, so the address is its only key)', async () => {
    const h = setup();
    const env = { ...h.env, TICKET_SECRET: 'sekrit' } as Env;
    const send = () => {
      const f = new FormData();
      f.set('meta', JSON.stringify(REPORT));
      return handleFeedback(new Request(`${ORIGIN}/api/feedback`, { method: 'POST', body: f, headers: { origin: ORIGIN, 'cf-connecting-ip': '203.0.113.50' } }), env, NOW);
    };
    for (let i = 0; i < 10; i++) expect((await send()).status).toBe(201);
    expect((await send()).status).toBe(429);
  });
});

// GH-2249: a report may carry the reporter's own copy of the room's last chat lines.
const LINES = [{ by: 'reported', text: 'gg ez noob' }, { by: 'reporter', text: 'please stop' }];
const WITH_LINES = { ...REPORT, report: { reported_public_id: 'K7Q2ABCD', reason: 'abuse', lines: LINES } };

describe('a report with chat lines (GH-2249)', () => {
  it('is stored with its lines inside the report part, and still no other id', async () => {
    const h = setup();
    expect((await h.post(WITH_LINES)).status).toBe(201);
    expect(h.rows()).toEqual([expect.objectContaining({
      category: 'report', player: null, session: null, tester: null, map: null, mission: null,
      context: '{"report":{"reported_public_id":"K7Q2ABCD","reason":"abuse","lines":[{"by":"reported","text":"gg ez noob"},{"by":"reporter","text":"please stop"}]}}',
    })]);
  });

  it.each([
    ['a seat number in a line', [{ by: 'reported', text: 'x', seat: 1 }]],
    ['a right-to-left override', [{ by: 'reported', text: 'a\u202Eb' }]],
    ['eleven lines', Array.from({ length: 11 }, () => ({ by: 'reported', text: 'x' }))],
    ['a report part over 9 KB', Array.from({ length: 10 }, () => ({ by: 'reported', text: '𝔸'.repeat(280) }))],
    ['a left-to-right mark', [{ by: 'reported', text: 'a\u200Eb' }]],
    ['a whitespace-only line', [{ by: 'reported', text: '  ' }]],
  ])('a report with %s is a 400 and stores nothing', async (_n, lines) => {
    const h = setup();
    expect((await h.post({ ...REPORT, report: { reported_public_id: 'K7Q2ABCD', reason: 'abuse', lines } })).status).toBe(400);
    expect(h.rows()).toEqual([]);
  });

  it('the detail lists the lines apart, and the table keeps the id and the reason alone', async () => {
    const h = setup();
    await h.post(WITH_LINES);
    const d = await feedbackDetail(h.env, 1, ORIGIN);
    expect(d).toMatchObject({ issue: null, context: { report: { reported_public_id: 'K7Q2ABCD', reason: 'abuse' } }, lines: LINES });
    expect((d?.context.report as Record<string, unknown>).lines).toBeUndefined();
  });

  it('a note that is not a report never has its context split (a form note may carry any context keys)', () => {
    expect(splitReportLines({ renderer: 'three' })).toEqual({ context: { renderer: 'three' }, lines: [] });
    expect(splitReportLines({ report: { reported_public_id: 'K7Q2ABCD', reason: 'abuse', lines: [{ by: 'them', text: 'x' }, 'y'] } }).lines).toEqual([]);
  });

  it('at 180 days the lines go with the id and the note; the row stays as a count', async () => {
    const h = setup();
    await h.post({ ...WITH_LINES, text: 'a note' }, '203.0.113.1', NOW - 181 * DAY);
    expect(await purgeExpired(h.env, NOW)).toBe(1);
    expect(h.rows()[0]).toMatchObject({ category: 'report', text: '', context: '{}' });
    expect(String(h.rows()[0]?.context)).not.toContain('gg ez');
  });
});

describe('triage and retention', () => {
  it('a report is never offered as a GitHub issue link, and filing one is refused', async () => {
    const h = setup();
    await h.post(REPORT);
    const d = await feedbackDetail(h.env, 1, ORIGIN);
    expect(d).toMatchObject({ category: 'report', source: 'match', issue: null, context: { report: { reported_public_id: 'K7Q2ABCD', reason: 'cheating' } } });
    expect(await applyFeedbackAction(h.env, 1, { action: 'file' }, NOW)).toEqual({ ok: false, code: 409, error: 'reports are never filed on GitHub' });
    expect(await applyFeedbackAction(h.env, 1, { action: 'issue', issue: 5 }, NOW)).toEqual({ ok: false, code: 409, error: 'reports are never filed on GitHub' });
  });

  it('at 180 days the reported public id and the note are removed; the row stays as a count; a younger report is untouched', async () => {
    const h = setup();
    await h.post({ ...REPORT, text: 'a note naming someone' }, '203.0.113.1', NOW - 181 * DAY);
    await h.post({ ...REPORT, text: 'a young note' }, '203.0.113.2', NOW - 10 * DAY);
    expect(await purgeExpired(h.env, NOW)).toBe(1);
    const [old, young] = h.rows();
    expect(old).toMatchObject({ category: 'report', source: 'match', text: '', context: '{}', received_at: NOW - 181 * DAY });
    expect(young).toMatchObject({ text: 'a young note', context: '{"report":{"reported_public_id":"K7Q2ABCD","reason":"cheating"}}' });
    expect(await purgeExpired(h.env, NOW)).toBe(0);   // idempotent
  });
});
