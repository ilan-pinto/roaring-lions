import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import AjvModule from 'ajv/dist/2020.js';
import { describe, it, expect } from 'vitest';
import { feedbackMetaProblem, feedbackRef } from './feedback-meta';

const Ajv2020 = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;
const schema = JSON.parse(readFileSync(fileURLToPath(new URL('../../../data/schemas/feedback.schema.json', import.meta.url)), 'utf8')) as object;
const validate = new Ajv2020({ allErrors: true }).compile(schema);

const BASE = {
  v: 1,
  t: 1_790_000_000_000,
  source: 'pause',
  category: 'bug',
  text: 'It walked to the far wall.',
  build: '0.122.0',
  context: {},
};
const RATING = { ...BASE, source: 'debrief', category: 'rating', rating: 4, text: '' };

const PRIVACY = { ...BASE, source: 'privacy', category: 'privacy', build: '0.0.0', text: 'Request: deletion', contact: 'dana' };

// GH-2877: a report of another member from a public match: source `match`, the reported member's PUBLIC id and a reason, and no other id.
const REPORT = { ...BASE, source: 'match', category: 'report', text: '', report: { reported_public_id: 'K7Q2ABCD', reason: 'cheating' } };

// GH-2249: a report may carry the reporter's own copy of the room's last chat lines.
const L = (by: string, text: string): { by: string; text: string } => ({ by, text });
const withLines = (lines: unknown): Record<string, unknown> => ({ ...REPORT, report: { reported_public_id: 'K7Q2ABCD', reason: 'abuse', lines } });
const TEN = Array.from({ length: 10 }, (_, i) => L(i % 2 === 0 ? 'reported' : 'reporter', `line ${i}`));

const VALID: Record<string, unknown>[] = [
  REPORT,
  withLines([L('reported', 'gg ez')]),
  withLines(TEN),
  withLines([L('reported', 'x'.repeat(280)), L('reporter', 'שלום, مرحبا 👋')]),
  { ...REPORT, text: 'They saw my units through the fog.', contact: 'dana' },
  { ...REPORT, report: { reported_public_id: '0123456Z', reason: 'abuse' } },
  { ...REPORT, report: { reported_public_id: 'K7Q2ABCD', reason: 'other' } },
  PRIVACY,
  { ...PRIVACY, contact: undefined, text: 'a\nb' },
  BASE,
  { ...BASE, commit: '41bc520b', player: '0f8fad5b-d9cb-469f-a165-70867728950e', session: '7c9e6679-7425-40de-944b-e07fc1f90ae7', tester: 'dana', mission: 'beit_sahwan_2_foothold', map: 'beit_sahwan_outskirts', tick: 467, dev: true },
  { ...BASE, source: 'menu', category: 'idea', contact: 'dana on Discord' },
  { ...BASE, category: 'praise', text: 'line one\nline two\ttabbed' },
  { ...BASE, text: 'x'.repeat(2000) },
  { ...BASE, text: '😀'.repeat(2000) },
  RATING,
  { ...RATING, rating: 1, text: 'too hard' },
  { ...RATING, text: 'x'.repeat(280) },
  { ...BASE, context: { renderer: 'three', viewport: [1920, 1080], feed: ['a', 'b'] } },
];

const INVALID: [string, unknown][] = [
  ['a report from the pause form', { ...REPORT, source: 'pause' }],
  ['a report from the menu', { ...REPORT, source: 'menu' }],
  ['a report from the privacy form', { ...REPORT, source: 'privacy' }],
  ['a form kind on the match source', { ...BASE, source: 'match' }],
  ['a privacy request on the match source', { ...PRIVACY, source: 'match' }],
  ['a report with no report part', { ...REPORT, report: undefined }],
  ['a report part on a form kind', { ...BASE, report: { reported_public_id: 'K7Q2ABCD', reason: 'cheating' } }],
  ['a report with no reported id', { ...REPORT, report: { reason: 'cheating' } }],
  ['a report with no reason', { ...REPORT, report: { reported_public_id: 'K7Q2ABCD' } }],
  ['a report with a lower-case public id', { ...REPORT, report: { reported_public_id: 'k7q2abcd', reason: 'cheating' } }],
  ['a report with a 7-character public id', { ...REPORT, report: { reported_public_id: 'K7Q2ABC', reason: 'cheating' } }],
  ['a report with a letter outside the alphabet (I)', { ...REPORT, report: { reported_public_id: 'K7Q2ABCI', reason: 'cheating' } }],
  ['a report with an internal member id', { ...REPORT, report: { reported_public_id: 'member-1', reason: 'cheating' } }],
  ['a report with an unknown reason', { ...REPORT, report: { reported_public_id: 'K7Q2ABCD', reason: 'smell' } }],
  ['a report with another id inside it', { ...REPORT, report: { reported_public_id: 'K7Q2ABCD', reason: 'cheating', reporter: 'ADMQ0001' } }],
  ['a report with a player id', { ...REPORT, player: '0f8fad5b-d9cb-469f-a165-70867728950e' }],
  ['a report with a session id', { ...REPORT, session: '7c9e6679-7425-40de-944b-e07fc1f90ae7' }],
  ['a report with a tester label', { ...REPORT, tester: 'dana' }],
  ['a report with a mission', { ...REPORT, mission: 'beit_sahwan_2_foothold' }],
  ['a report with a map', { ...REPORT, map: 'beit_sahwan_outskirts' }],
  ['a report with a tick', { ...REPORT, tick: 5 }],
  ['a report with a commit', { ...REPORT, commit: '41bc520b' }],
  ['a report with dev', { ...REPORT, dev: true }],
  ['a report with context', { ...REPORT, context: { renderer: 'three' } }],
  ['report lines that are not an array', withLines('gg ez')],
  ['report lines, empty', withLines([])],
  ['report lines, eleven', withLines([...TEN, L('reported', 'one more')])],
  ['a report line that is a string', withLines(['reported: gg ez'])],
  ['a report line with an unknown by', withLines([L('them', 'gg ez')])],
  ['a report line with no by', withLines([{ text: 'gg ez' }])],
  ['a report line with a seat in it', withLines([{ by: 'reported', text: 'gg ez', seat: 1 }])],
  ['a report line, empty', withLines([L('reported', '')])],
  ['a report line over 280', withLines([L('reported', 'x'.repeat(281))])],
  ['a report line with a newline', withLines([L('reported', 'a\nb')])],
  ['a report line with a tab', withLines([L('reported', 'a\tb')])],
  ['a report line with DEL', withLines([L('reported', 'a\u007Fb')])],
  ['a report line with a line separator', withLines([L('reported', 'a\u2028b')])],
  ['a report line with a paragraph separator', withLines([L('reported', 'a\u2029b')])],
  ['a report line with a right-to-left override', withLines([L('reported', 'a\u202Eb')])],
  ['a report line with a left-to-right embedding', withLines([L('reported', 'a\u202Ab')])],
  ['a report line with a first-strong isolate', withLines([L('reported', 'a\u2068b')])],
  ['a report line with a pop isolate', withLines([L('reported', 'a\u2069b')])],
  ['a report line with a left-to-right mark', withLines([L('reported', 'a\u200Eb')])],
  ['a report line with a right-to-left mark', withLines([L('reported', 'a\u200Fb')])],
  ['a report line with an Arabic letter mark', withLines([L('reported', 'a\u061Cb')])],
  ['a report line with a zero-width space', withLines([L('reported', 'a\u200Bb')])],
  ['a report line with a byte-order mark', withLines([L('reported', 'a\uFEFFb')])],
  ['a report line with a private-use character', withLines([L('reported', 'a\uE000b')])],
  ['a report line with a lone surrogate', withLines([L('reported', 'a\uD800b')])],
  ['a report line with a C1 control', withLines([L('reported', 'a\u0085b')])],
  ['a report with a rating', { ...REPORT, rating: 3 }],
  ['a report with text over 2000', { ...REPORT, text: 'x'.repeat(2001) }],
  ['privacy from the pause form', { ...PRIVACY, source: 'pause' }],
  ['privacy from the menu', { ...PRIVACY, source: 'menu' }],
  ['privacy from the debrief', { ...PRIVACY, source: 'debrief' }],
  ['a form kind on the privacy source', { ...PRIVACY, category: 'idea' }],
  ['privacy with a rating', { ...PRIVACY, rating: 3 }],
  ['privacy with a player id', { ...PRIVACY, player: '0f8fad5b-d9cb-469f-a165-70867728950e' }],
  ['privacy with a session id', { ...PRIVACY, session: '7c9e6679-7425-40de-944b-e07fc1f90ae7' }],
  ['privacy with a tester label', { ...PRIVACY, tester: 'dana' }],
  ['privacy with a mission', { ...PRIVACY, mission: 'beit_sahwan_2_foothold' }],
  ['privacy with a map', { ...PRIVACY, map: 'beit_sahwan_outskirts' }],
  ['privacy with a tick', { ...PRIVACY, tick: 5 }],
  ['privacy with a commit', { ...PRIVACY, commit: '41bc520b' }],
  ['privacy with dev', { ...PRIVACY, dev: true }],
  ['privacy with context', { ...PRIVACY, context: { renderer: 'three' } }],
  ['privacy with empty text', { ...PRIVACY, text: '' }],
  ['privacy with text over 2000', { ...PRIVACY, text: 'x'.repeat(2001) }],
  ['not an object', 'bug'],
  ['wrong version', { ...BASE, v: 2 }],
  ['unknown field', { ...BASE, email: 'x@y.z' }],
  ['unknown source', { ...BASE, source: 'hud' }],
  ['unknown category', { ...BASE, category: 'rant' }],
  ['empty text on a form', { ...BASE, text: '' }],
  ['text over 2000', { ...BASE, text: 'x'.repeat(2001) }],
  ['text with a control character', { ...BASE, text: 'a\u0000b' }],
  ['rating on a form', { ...BASE, rating: 3 }],
  ['rating from the pause form', { ...RATING, source: 'pause' }],
  ['a form kind from the debrief', { ...BASE, source: 'debrief' }],
  ['rating missing', { ...RATING, rating: undefined }],
  ['rating out of range', { ...RATING, rating: 6 }],
  ['rating line over 280', { ...RATING, text: 'x'.repeat(281) }],
  ['rating line with a newline', { ...RATING, text: 'a\nb' }],
  ['contact over 120', { ...BASE, contact: 'x'.repeat(121) }],
  ['empty contact', { ...BASE, contact: '' }],
  ['bad build', { ...BASE, build: 'dev' }],
  ['bad commit', { ...BASE, commit: 'HEAD' }],
  ['bad player', { ...BASE, player: 'me' }],
  ['tester with a space', { ...BASE, tester: 'dana k' }],
  ['bad mission', { ...BASE, mission: 'Beit Sahwan' }],
  ['float tick', { ...BASE, tick: 1.5 }],
  ['dev false', { ...BASE, dev: false }],
  ['context is an array', { ...BASE, context: [] }],
  ['context missing', { ...BASE, context: undefined }],
];

const strip = (x: unknown): unknown => JSON.parse(JSON.stringify(x)) as unknown; // drops undefined, as the wire does

describe('feedback meta: the hand-written twin agrees with data/schemas/feedback.schema.json', () => {
  it.each(VALID.map((v, i) => [i, v]))('valid #%i passes both', (_i, v) => {
    expect(validate(strip(v)), JSON.stringify(validate.errors)).toBe(true);
    expect(feedbackMetaProblem(strip(v))).toBeNull();
  });

  it.each(INVALID)('%s fails both', (_name, v) => {
    expect(validate(strip(v))).toBe(false);
    expect(feedbackMetaProblem(strip(v))).not.toBeNull();
  });

  it('the 8 KB context cap is the twin\'s alone (a schema cannot measure serialised size)', () => {
    const big = { ...BASE, context: { feed: ['x'.repeat(8200)] } };
    expect(validate(big)).toBe(true);
    expect(feedbackMetaProblem(big)).toBe('context over 8 KB');
  });

  it('the 9 KB cap on a report part is the twin\'s alone: ten lines of 280 four-byte characters are over it', () => {
    const big = withLines(Array.from({ length: 10 }, () => L('reported', '𝔸'.repeat(280))));
    expect(validate(strip(big)), JSON.stringify(validate.errors)).toBe(true);
    expect(feedbackMetaProblem(strip(big))).toBe('report over 9 KB');
  });

  it('the cap still takes the worst the room relays: ten lines of 280 three-byte characters, as the longest reason reports them', () => {
    // 8,743 bytes serialised; an 8 KB cap refused this, so the reported player could make their own lines unreportable.
    const relayed = { ...REPORT, report: { reported_public_id: 'ZZZZZZZZ', reason: 'cheating', lines: Array.from({ length: 10 }, () => L('reported', '\u2588'.repeat(280))) } };
    expect(new TextEncoder().encode(JSON.stringify(relayed.report)).length).toBe(8743);
    expect(validate(strip(relayed)), JSON.stringify(validate.errors)).toBe(true);
    expect(feedbackMetaProblem(strip(relayed))).toBeNull();
  });

  it('a whitespace-only line is the twin\'s alone too', () => {
    const blank = withLines([L('reported', '   ')]);
    expect(validate(strip(blank))).toBe(true);
    expect(feedbackMetaProblem(strip(blank))).toBe('report lines');
  });

  it('whitespace-only text is the twin\'s alone too', () => {
    expect(feedbackMetaProblem({ ...BASE, text: '   ' })).toBe('text');
  });

  it('references are FB- and four digits, growing rather than wrapping', () => {
    expect([feedbackRef(1), feedbackRef(42), feedbackRef(12345)]).toEqual(['FB-0001', 'FB-0042', 'FB-12345']);
  });
});
