// A report of the other seat of a public match (GH-2911): the exact body the client sends, and the server's shape rules it must keep.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import AjvModule from 'ajv/dist/2020.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isClosed, resetClosedForTest } from './gate';
import { REPORT_NOTE_MAX, REPORT_REASONS, buildReport, fitReportLines, reportLineOf, sendReport, type RecordedLine } from './report';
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

// GH-2249: a report from the chat carries the reporter's copy of the room's last lines. The server's caps, as literals (oracles take
// literals): at most 10 lines, 1 to 280 code points each, none of \p{Cc} \p{Cf} \p{Co} \p{Cs} U+2028 U+2029, not blank, and the whole
// `report` part at most 9216 bytes serialised.
describe('a report\'s chat lines (GH-2249)', () => {
  const R = (seat: 0 | 1, text: string): RecordedLine => ({ seat, text });
  const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

  it('names each line by whose it is, from the REPORTED seat, whichever seat this player sits in', () => {
    expect(reportLineOf(R(1, 'hi'), 1)).toEqual({ by: 'reported', text: 'hi' });
    expect(reportLineOf(R(0, 'hi'), 1)).toEqual({ by: 'reporter', text: 'hi' });
    expect(reportLineOf(R(0, 'hi'), 0)).toEqual({ by: 'reported', text: 'hi' });
  });

  it('cleans what the server refuses: controls, separators, bidi and zero-width marks become a space, then trimmed; blank is dropped', () => {
    expect(reportLineOf(R(1, 'a\u202Eb\u200Fc\u2028d\u0007e\uFEFFf'), 1)?.text).toBe('a b c d e f');
    expect(reportLineOf(R(1, ' \u200B\u0009 '), 1)).toBeNull();
    expect(reportLineOf(R(1, 'x'.repeat(300)), 1)?.text).toHaveLength(280);
    // cut by code point, never through a surrogate pair
    expect([...(reportLineOf(R(1, '\u{1F981}'.repeat(300)), 1)?.text ?? '')]).toHaveLength(280);
  });

  it('keeps the newest ten, oldest first, with each line\'s preview beside it', () => {
    const rec = Array.from({ length: 12 }, (_, i) => R((i % 2) as 0 | 1, `n${i}`));
    const shown = rec.map((l, i) => (i === 11 ? null : l.text));
    const fit = fitReportLines(rec, 1, shown);
    expect(fit.dropped).toBe(0);
    expect(fit.lines.map((z) => z.line.text)).toEqual(['n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9', 'n10', 'n11']);
    expect(fit.lines[9]?.shown).toBeNull();
    expect(fit.lines[0]?.shown).toBe('n2');
  });

  it('the worst the room relays fits whole: ten lines of 280 three-byte characters', () => {
    const fit = fitReportLines(Array.from({ length: 10 }, () => R(1, '\u2588'.repeat(280))), 1);
    expect(fit).toMatchObject({ dropped: 0 });
    expect(fit.lines).toHaveLength(10);
  });

  it('over 9 KB it leaves out the OLDEST until the report fits, and says how many', () => {
    // 280 code points of a four-byte letter: ten serialise to about 11.5 KB.
    const rec = Array.from({ length: 10 }, (_, i) => R(1, `${i}${'\u{1D538}'.repeat(279)}`));
    const fit = fitReportLines(rec, 1);
    expect(fit.dropped).toBeGreaterThan(0);
    expect(fit.lines.length + fit.dropped).toBe(10);
    expect(fit.lines[fit.lines.length - 1]?.line.text.startsWith('9')).toBe(true);
    const meta = buildReport({ publicId: 'ZZZZZZZZ', reason: 'cheating', note: '', lines: fit.lines.map((z) => z.line) }, '0.122.0', 1);
    expect(bytes(meta?.report)).toBeLessThanOrEqual(9216);
    // and one more line would not have fitted
    const more = { reported_public_id: 'ZZZZZZZZ', reason: 'cheating', lines: rec.slice(-(fit.lines.length + 1)).map((l) => ({ by: 'reported', text: l.text })) };
    expect(bytes(more)).toBeGreaterThan(9216);
  });

  it('buildReport cleans and fits lines again, whatever its caller passed: an unfitted set still makes a report the server takes', () => {
    const raw = Array.from({ length: 14 }, (_, i) => ({ by: 'reported' as const, text: `${i}\u202E${'\u{1D538}'.repeat(300)}` }));
    const meta = buildReport({ publicId: 'ZZZZZZZZ', reason: 'cheating', note: '', lines: [{ by: 'reporter', text: ' \u200B ' }, ...raw] }, '0.122.0', 1);
    const lines = meta?.report.lines ?? [];
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThanOrEqual(10);
    expect(lines.every((l) => [...l.text].length <= 280 && !/[\p{Cf}]/u.test(l.text))).toBe(true);
    expect(lines[lines.length - 1]?.text.startsWith('13 ')).toBe(true);
    expect(bytes(meta?.report)).toBeLessThanOrEqual(9216);
    expect(validate(meta), JSON.stringify(validate.errors)).toBe(true);
  });

  it('a blank line does not cost an older line its place among the newest ten', () => {
    const rec = [R(1, 'oldest'), ...Array.from({ length: 9 }, (_, i) => R(1, `n${i}`)), R(1, '\u200B')];
    expect(fitReportLines(rec, 1).lines.map((z) => z.line.text)).toEqual(['oldest', 'n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8']);
  });

  it('a report with lines matches the schema; one with none carries no `lines` key at all', () => {
    const fit = fitReportLines([R(1, 'you are bad'), R(0, 'gg')], 1);
    const withLines = buildReport({ publicId: 'K7Q2M4XA', reason: 'abuse', note: '', lines: fit.lines.map((z) => z.line) }, '0.122.0', 1);
    expect(withLines?.report.lines).toEqual([{ by: 'reported', text: 'you are bad' }, { by: 'reporter', text: 'gg' }]);
    expect(validate(withLines), JSON.stringify(validate.errors)).toBe(true);
    const none = buildReport({ publicId: 'K7Q2M4XA', reason: 'abuse', note: '', lines: [] }, '0.122.0', 1);
    expect(none !== null && 'lines' in none.report).toBe(false);
    expect(validate(none)).toBe(true);
  });

  it('a line the schema refuses never leaves a fitted report: every refused class is cleaned or dropped', () => {
    const nasty = ['\u0000', '\u001F', '\u007F', '\u0085', '\u061C', '\u200B', '\u200E', '\u202A', '\u2066', '\u2069', '\u2028', '\u2029', '\uFEFF', '\uE000', '\uD800'];
    const fit = fitReportLines(nasty.map((c) => R(1, `a${c}b`)).slice(-10), 1);
    const meta = buildReport({ publicId: 'K7Q2M4XA', reason: 'other', note: '', lines: fit.lines.map((z) => z.line) }, '0.122.0', 1);
    expect(fit.lines.every((z) => z.line.text === 'a b')).toBe(true);
    expect(validate(meta), JSON.stringify(validate.errors)).toBe(true);
  });

  it('the session sends the lines it is given, under the same no-identity rules', async () => {
    const fetch = created();
    const session = createFeedbackSession(deps(fetch));
    await session.report({ publicId: 'K7Q2M4XA', reason: 'abuse', note: '', lines: [{ by: 'reported', text: 'hi' }] });
    const meta = JSON.stringify(await metaOf(fetch));
    expect(meta).not.toContain(PLAYER);
    expect(meta).not.toContain('dana');
    expect(meta).toContain('"lines":[{"by":"reported","text":"hi"}]');
  });
});
