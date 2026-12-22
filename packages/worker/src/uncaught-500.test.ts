/**
 * GH-2485: a Worker route that throws (a D1 error, a bad stored row) answers a plain 500 the Worker wrote itself:
 * the security headers, `cache-control: no-store` and a JSON `{ error: 'internal' }`, with the error logged once.
 * Before, nothing caught it, so the platform's own HTML error page went out with none of them.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './index';
import { sessionCookieHeader } from './auth';
import type { Env } from './d1';
import { ERROR_MESSAGE_MAX } from './match/error-summary';

const ORIGIN = 'https://game.example.workers.dev';
const SECRET = 'pw-for-test';

/** A D1 binding whose every query throws, as a dropped database or a bad stored row does. */
const THROWING_DB = {
  prepare: () => {
    throw new Error('D1_ERROR: the test database is gone');
  },
  batch: () => {
    throw new Error('D1_ERROR: the test database is gone');
  },
};
const LIMIT = { limit: async () => ({ success: true }) };

function envWithThrowingDb(): Env {
  return {
    DB: THROWING_DB, ACCOUNTS: THROWING_DB, ACCOUNT_LIMIT: LIMIT, ACCOUNT_OP_LIMIT: LIMIT, STATS_PASSWORD: SECRET, TICKET_SECRET: 't',
    ASSETS: { fetch: async () => new Response('asset') },
  } as unknown as Env;
}

afterEach(() => vi.restoreAllMocks());

describe('GH-2485: a route that throws answers the Worker\'s own 500', () => {
  it('on an /api/account route: 500, JSON internal, no-store, the security headers, one console.error', async () => {
    const cases: [string, Request][] = [
      ['GET /api/account/open', new Request(`${ORIGIN}/api/account/open`, { headers: { 'x-rl-account': '1' } })],
    ];
    for (const [name, req] of cases) {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const res = await worker.fetch(req, envWithThrowingDb());
      expect(res.status, name).toBe(500);
      expect(res.headers.get('cache-control'), name).toBe('no-store');
      expect(res.headers.get('content-type'), name).toBe('application/json; charset=utf-8');
      expect(await res.json(), name).toEqual({ error: 'internal' });
      expect(res.headers.get('x-content-type-options'), name).toBe('nosniff');
      expect(res.headers.get('referrer-policy'), name).toBe('same-origin');
      expect(res.headers.get('x-frame-options'), name).toBe('DENY');
      expect(res.headers.get('content-security-policy'), name).toBe("default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
      expect(logged, name).toHaveBeenCalledTimes(1);
      logged.mockRestore();
    }
  });

  it('a /stats panel whose read throws answers its own 503 (GH-2484), and still carries the security headers', async () => {
    // GH-2484 catches a panel's D1 error inside handleStats, so a /stats panel no longer reaches this catch: the merge with dev
    // moved this file's /stats case here, and the throwing route above (and the log line below) to /api/account.
    const cookie = (await sessionCookieHeader(SECRET, Date.now())).split(';')[0];
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await worker.fetch(new Request(`${ORIGIN}/stats/api/summary`, { headers: { cookie } }), envWithThrowingDb());
    expect(res.status).toBe(503);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    logged.mockRestore();
  });

  it('the game\'s own files are not the Worker\'s to catch: an ASSETS fetch that throws still throws', async () => {
    const env = { ...envWithThrowingDb(), ASSETS: { fetch: async () => { throw new Error('assets down'); } } } as unknown as Env;
    await expect(worker.fetch(new Request(`${ORIGIN}/index.html`), env)).rejects.toThrow('assets down');
  });
});

describe('GH-2485: the log line names the method and the path, and nothing the client sent beyond them', () => {
  it('a throw on a request carrying a query string and a session cookie logs "worker: GET <pathname> threw" and the error, with no query, cookie or header', async () => {
    const cookie = (await sessionCookieHeader(SECRET, Date.now())).split(';')[0] ?? '';
    const sessionValue = cookie.split('=').slice(1).join('=');
    expect(sessionValue.length).toBeGreaterThan(8);
    const req = new Request(`${ORIGIN}/api/account/open?tester=query-secret-42`, { headers: { cookie, 'user-agent': 'ua-secret-17', 'x-rl-account': '1' } });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await worker.fetch(req, envWithThrowingDb());
      expect(res.status).toBe(500);
      expect(logged).toHaveBeenCalledTimes(1);
      const args = logged.mock.calls[0] ?? [];
      expect(args).toHaveLength(2);
      expect(args[0]).toBe('worker: GET /api/account/open threw');
      // GH-2715: the error's name and message as a string (`errorSummary`), never the object with its stack.
      expect(args[1]).toBe('Error: D1_ERROR: the test database is gone');
      const text = args.map((a) => (a instanceof Error ? `${a.message} ${a.stack ?? ''}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
      for (const secret of ['query-secret-42', 'tester=', '?', sessionValue, 'ua-secret-17', ORIGIN]) expect(text, secret).not.toContain(secret);
    } finally {
      logged.mockRestore();
    }
  });

  // GH-2715 (the R5 read of PR 2496): a route that throws a parse error on a bad stored row logged the whole error, and a
  // `JSON.parse` message quotes the text it failed on: a member's data. Now the name and the message with no quoted span, cut.
  it('a parse error that quotes a stored row logs its name and no quoted text; a long message is cut at ERROR_MESSAGE_MAX', async () => {
    let quoted: unknown;
    try { JSON.parse('dana.cohen@example.com, Herzl 12'); } catch (e) { quoted = e; }
    expect(quoted).toBeInstanceOf(SyntaxError);
    expect(String((quoted as Error).message)).toContain('dana');   // the platform's message does quote the row: the input that matters
    const long = new Error(`D1_ERROR: ${'x'.repeat(400)} tail-secret`);
    // The steward's read of PR 2724 (F1): quotes in the stored text unbalance any pairing. V8 writes the token `'` as `'''`, and a
    // bare value inside an object leaves the key between two quotes that do not belong together. Nothing after the first quote.
    const parsed = (text: string): unknown => { try { JSON.parse(text); } catch (e) { return e; } return null; };
    const unbalanced = parsed("['dana@ex.com']");
    const keyed = parsed('{"email":dana@x.com}');
    const backticked = new Error('bad value `dana@x.com` in row');
    // GH-2726 (N4): a message whose FIRST character is the quote: `JSON.parse('NaN')` says `"NaN" is not valid JSON`.
    const leading = parsed('NaN');
    expect(String((leading as Error).message).startsWith('"'), 'the platform leads with the quote').toBe(true);
    for (const e of [unbalanced, keyed]) expect(e).toBeInstanceOf(SyntaxError);
    expect(String((unbalanced as Error).message), 'the platform quotes the row').toContain('dana');
    const cases = [
      ['parse', quoted, /^SyntaxError: [^"'`]*…$/], ['long', long, /^Error: D1_ERROR: x+…$/], ['unbalanced', unbalanced, /^SyntaxError: [^"'`]*…$/],
      ['keyed', keyed, /^SyntaxError: [^"'`]*…$/], ['backticked', backticked, /^Error: bad value …$/],
      ['leading', leading, /^SyntaxError: …$/],
    ] as const;
    for (const [name, thrown, want] of cases) {
      const db = { prepare: () => { throw thrown; }, batch: () => { throw thrown; } };
      const env = { ...envWithThrowingDb(), DB: db, ACCOUNTS: db } as unknown as Env;
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const res = await worker.fetch(new Request(`${ORIGIN}/api/account/open`, { headers: { 'x-rl-account': '1' } }), env);
        expect(res.status, name).toBe(500);
        const args = logged.mock.calls[0] ?? [];
        expect(args, name).toHaveLength(2);
        expect(typeof args[1], name).toBe('string');
        expect(args[1], name).toMatch(want);
        for (const secret of ['dana', 'Herzl', 'tail-secret', 'email', 'x.com', 'ex.com']) expect(args[1], `${name} ${secret}`).not.toContain(secret);
        expect([...(args[1] as string)].length, name).toBeLessThanOrEqual('Error: '.length + ERROR_MESSAGE_MAX + 1);
      } finally {
        logged.mockRestore();
      }
    }
  });
});
