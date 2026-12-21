// A report of the other seat of a public match (GH-2911): the exact body the client sends, and the server's shape rules it must keep.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import AjvModule from 'ajv/dist/2020.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isClosed, resetClosedForTest } from './gate';
import { REPORT_NOTE_MAX, REPORT_REASONS, buildReport, sendReport } from './report';
import { createFeedbackSession, type SessionDeps } from './session';
import { TESTER_KEY, type StorageLike } from '../telemetry/identity';

const Ajv2020 = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;
const schema = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../data/schemas/feedback.schema.json', import.meta.url)), 'utf8')) as {
  properties: { report: { properties: { reason: { enum: string[] } } }; text: { maxLength: number } };
};
const validate = new Ajv2020({ allErrors: true }).compile(schema);

const PLAYER = '0b0b0b0b-1111-4222-8333-444444444444';
const SESSION = '0c0c0c0c-1111-4222-8333-444444444444';
const store = (init: Record<string, string> = {}): StorageLike => {
  const d = { ...init };
  return { getItem: (k) => d[k] ?? null, setItem: (k, v) => void (d[k] = v) };
};
const created = () => vi.fn(async () => new Response(JSON.stringify({ ref: 'FB-0009' }), { status: 201 }));
/** Everything a reporter could be named by is present: a tester label in the URL AND the store, telemetry ids, a commit. */
const deps = (fetch: ReturnType<typeof created>, o: Partial<SessionDeps> = {}): SessionDeps => ({
  env: { prod: true, hostname: 'game.example', query: new URLSearchParams('tester=dana'), storage: store({ [TESTER_KEY]: 'dana' }) },
  optedOut: false,
  build: '0.122.0',
  commit: 'abcdef1234567',
  url: 'https://game.example/api/feedback',
  fetch,
  ids: () => ({ player: PLAYER, session: SESSION, tester: 'dana' }),
  now: () => 5,
  ...o,
});
const bodyOf = (fetch: ReturnType<typeof created>): FormData => ((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData);
const metaOf = async (fetch: ReturnType<typeof created>): Promise<unknown> => JSON.parse(await (bodyOf(fetch).get('meta') as Blob).text());

afterEach(() => resetClosedForTest());

describe('FeedbackSession.report (GH-2911)', () => {
  it('(a) sends exactly the reported public id, the reason and the note, and nothing that names the reporter', async () => {
    const fetch = created();
    const s = createFeedbackSession(deps(fetch));
    // The same session's form note carries the reporter's ids: the report must not.
    expect(s.ids()).toEqual({ tester: 'dana', player: PLAYER, session: SESSION });
    expect(await s.report({ publicId: 'K7Q2M4XA', reason: 'cheating', note: '  hid units under the ridge  ' })).toEqual({ kind: 'sent', ref: 'FB-0009' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe('https://game.example/api/feedback');
    // The WHOLE meta, not a subset: an added key of any kind turns this red.
    expect(await metaOf(fetch)).toEqual({
      v: 1,
      t: 0, // `now` is 5 ms: floored to the minute
      source: 'match',
      category: 'report',
      text: 'hid units under the ridge',
      build: '0.122.0',
      report: { reported_public_id: 'K7Q2M4XA', reason: 'cheating' },
      context: {},
    });
    // And the body is that one part: no picture, no replay.
    expect([...new Set(bodyOf(fetch).keys())]).toEqual(['meta']);
  });

  it('(a) what it sends is a report the server\'s schema takes', async () => {
    const fetch = created();
    await createFeedbackSession(deps(fetch)).report({ publicId: 'K7Q2M4XA', reason: 'abuse', note: '' });
    const m = await metaOf(fetch);
    expect(validate(m), JSON.stringify(validate.errors)).toBe(true);
  });

  it('is a dry run off a production host: no request leaves the machine', async () => {
    const fetch = created();
    const s = createFeedbackSession(deps(fetch, { env: { prod: true, hostname: 'localhost', query: new URLSearchParams(''), storage: store() } }));
    expect(await s.report({ publicId: 'K7Q2M4XA', reason: 'other', note: 'x' })).toEqual({ kind: 'dry-run' });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('a report\'s request and answers (review N1, N3)', () => {
  const init = (fetch: ReturnType<typeof created>): RequestInit => (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
  it('(N1) a report sends no cookie; the feedback form\'s note keeps its own same-origin', async () => {
    const fetch = created();
    const s = createFeedbackSession(deps(fetch));
    await s.report({ publicId: 'K7Q2M4XA', reason: 'other', note: '' });
    expect(init(fetch).credentials).toBe('omit');
    const formFetch = created();
    const context = { renderer: 'three', viewport: [1, 1], dpr: 1, locale: 'en', ua: '', route: '/', settings: { uiScale: 'auto', textSize: 1, motion: 'system', colorVision: 'default' }, errors: [] } as never;
    await createFeedbackSession(deps(formFetch)).send({ source: 'pause', category: 'idea', text: 'more smoke', where: { context } });
    expect(init(formFetch).credentials).toBe('same-origin');
  });
  it('(N3) an origin 403 is a refusal, not "closed", and a report never closes the feedback form for the session', async () => {
    const at = (status: number) => vi.fn(async () => new Response(JSON.stringify({ error: 'x' }), { status }));
    const s = (f: ReturnType<typeof at>) => createFeedbackSession(deps(f as never));
    expect(await s(at(403)).report({ publicId: 'K7Q2M4XA', reason: 'other', note: '' })).toEqual({ kind: 'failed', status: 403 });
    expect(isClosed()).toBe(false);
    expect(await s(at(410)).report({ publicId: 'K7Q2M4XA', reason: 'other', note: '' })).toEqual({ kind: 'closed' });
    expect(isClosed()).toBe(false);
    expect(await s(at(413)).report({ publicId: 'K7Q2M4XA', reason: 'other', note: '' })).toEqual({ kind: 'failed', status: 413 });
    // The form's own note still reads a 410 as the kill switch, held for the session.
    const context = { renderer: 'three', viewport: [1, 1], dpr: 1, locale: 'en', ua: '', route: '/', settings: { uiScale: 'auto', textSize: 1, motion: 'system', colorVision: 'default' }, errors: [] } as never;
    expect(await s(at(410)).send({ source: 'pause', category: 'idea', text: 'x', where: { context } })).toEqual({ kind: 'closed' });
    expect(isClosed()).toBe(true);
  });
});

describe('buildReport (GH-2911)', () => {
  it('floors a report\'s t to the minute; a form note\'s t stays exact', async () => {
    // 1,766,000,123,456 ms is minute 29,433,335 and 23,456 ms: the minute starts at 29,433,335 x 60,000 = 1,766,000,100,000.
    expect(buildReport({ publicId: 'K7Q2M4XA', reason: 'other', note: '' }, '0.122.0', 1_766_000_123_456)?.t).toBe(1_766_000_100_000);
    expect(buildReport({ publicId: 'K7Q2M4XA', reason: 'other', note: '' }, '0.122.0', 1_766_000_100_000)?.t).toBe(1_766_000_100_000);
    expect(buildReport({ publicId: 'K7Q2M4XA', reason: 'other', note: '' }, '0.122.0', 1_766_000_159_999)?.t).toBe(1_766_000_100_000);
    const formFetch = created();
    const context = { renderer: 'three', viewport: [1, 1], dpr: 1, locale: 'en', ua: '', route: '/', settings: { uiScale: 'auto', textSize: 1, motion: 'system', colorVision: 'default' }, errors: [] } as never;
    await createFeedbackSession(deps(formFetch, { now: () => 1_766_000_123_456 })).send({ source: 'pause', category: 'idea', text: 'x', where: { context } });
    expect((await metaOf(formFetch) as { t: number }).t).toBe(1_766_000_123_456);
  });

  it('(c) the reasons are the server\'s fixed list, and the note cap is the server\'s', () => {
    expect([...REPORT_REASONS]).toEqual(['cheating', 'abuse', 'other']);
    expect([...REPORT_REASONS]).toEqual(schema.properties.report.properties.reason.enum);
    expect(REPORT_NOTE_MAX).toBe(2000);
    expect(REPORT_NOTE_MAX).toBe(schema.properties.text.maxLength);
  });

  it('(c) a note over the cap is cut to 2000 code points, never splitting a character', () => {
    const long = buildReport({ publicId: 'K7Q2M4XA', reason: 'other', note: 'x'.repeat(2500) }, '0.122.0', 1);
    expect(long?.text.length).toBe(2000);
    const astral = buildReport({ publicId: 'K7Q2M4XA', reason: 'other', note: '\u{1F981}'.repeat(2001) }, '0.122.0', 1);
    expect([...(astral?.text ?? '')].length).toBe(2000);
    expect(astral?.text).toBe('\u{1F981}'.repeat(2000));
    // Control characters the server refuses are dropped; tab and newline stay.
    expect(buildReport({ publicId: 'K7Q2M4XA', reason: 'other', note: 'a\u0007b\tc\nd' }, '0.122.0', 1)?.text).toBe('ab\tc\nd');
  });

  it('(c) a reason outside the list, or an id that is not a public id, builds nothing and sends nothing', async () => {
    expect(buildReport({ publicId: 'K7Q2M4XA', reason: 'spam' as never, note: '' }, '0.122.0', 1)).toBeNull();
    expect(buildReport({ publicId: 'k7q2m4xa', reason: 'abuse', note: '' }, '0.122.0', 1)).toBeNull();
    expect(buildReport({ publicId: 'K7Q2M4XA1', reason: 'abuse', note: '' }, '0.122.0', 1)).toBeNull();
    const fetch = created();
    expect(await sendReport({ publicId: 'K7Q2M4XA', reason: 'spam' as never, note: '' }, '0.122.0', 1, { sends: true, url: 'https://x.example/api/feedback', fetch })).toEqual({ kind: 'failed', status: null });
    expect(fetch).not.toHaveBeenCalled();
  });
});
