// GH-2484: a /stats/api panel whose database read throws answers a no-store JSON 503, { error: 'storage' }, the page can
// read, never the runtime's bare 500. The crashes panel keeps its own 'unavailable' answer and an unknown path its 404.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleStats } from './stats';
import { STATS_HTML } from './stats-page';
import { sessionCookieHeader } from './auth';
import { openTestD1 } from './test-d1';
import type { D1Like, Env } from './d1';

const T0 = Date.UTC(2026, 8, 20);
const SECRET = 'correct horse battery staple';
const PANELS = [
  '/stats/api/reach',
  '/stats/api/summary',
  '/stats/api/per-day',
  '/stats/api/funnel',
  '/stats/api/missions',
  '/stats/api/testers',
  '/stats/api/timeline?tester=dani',
  '/stats/api/accounts',
  '/stats/api/loadouts',
  '/stats/api/health',
];

const env = (db: D1Like): Env => ({ DB: db, ASSETS: { fetch: async () => new Response('') }, STATS_PASSWORD: SECRET });
/** A database whose prepare throws, as a binding that has gone away does. */
const throwingPrepare = { prepare: () => { throw new Error('D1_ERROR: storage'); } } as unknown as D1Like;
/** A database that prepares, then rejects the read, as a D1 timeout does. */
const rejectingRead = (() => {
  const reject = () => Promise.reject(new Error('D1_ERROR: timeout'));
  const stmt = { bind: () => stmt, all: reject, first: reject, run: reject, raw: reject };
  return { prepare: () => stmt, batch: reject } as unknown as D1Like;
})();

async function get(path: string, db: D1Like): Promise<Response> {
  const cookie = (await sessionCookieHeader(SECRET, T0)).split(';')[0];
  return handleStats(new Request(`https://g.dev${path}`, { headers: { cookie: cookie ?? '' } }), env(db), T0);
}

describe('a /stats/api panel whose read throws (GH-2484)', () => {
  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => logged.mockRestore());

  for (const [name, db] of [['prepare throws', throwingPrepare], ['the read rejects', rejectingRead]] as const) {
    for (const path of PANELS) {
      it(`${path}, ${name}: 503, {"error":"storage"}, no-store, logged`, async () => {
        const res = await get(path, db);
        expect(res.status).toBe(503);
        expect(await res.text()).toBe('{"error":"storage"}');
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(res.headers.get('content-type')).toBe('application/json');
        expect(logged).toHaveBeenCalledTimes(1);
      });
    }
  }

  it('the crashes panel keeps its own answer: 503, {"error":"unavailable"}, no-store', async () => {
    const res = await get('/stats/api/crashes', throwingPrepare);
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('{"error":"unavailable"}');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('an unknown panel is still 404, Not found, no-store', async () => {
    const res = await get('/stats/api/nonesuch', throwingPrepare);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('Not found');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('a panel whose read works answers 200 with its JSON, and logs nothing', async () => {
    const res = await get('/stats/api/summary', openTestD1());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"players":0,"sessions":0,"hoursPlayed":0,"medianMinutesPerPlayer":0,"returnedDay2":0,"returnRate":0}');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(logged).not.toHaveBeenCalled();
  });
});

describe('the /stats page reading a 503 (GH-2484)', () => {
  // The page's own get and getOr, run against a stubbed fetch: a JSON error body must not reach a panel as its data.
  const source = (name: string): string => {
    const m = STATS_HTML.match(new RegExp(`const ${name}=(\\([\\s\\S]*?\\));\\n`));
    if (!m?.[1]) throw new Error(`no ${name} in STATS_HTML`);
    return m[1];
  };
  const pageGetOr = (answer: Response) =>
    new Function('fetch', 'qs', `const get=${source('get')};return ${source('getOr')};`)(
      () => Promise.resolve(answer),
      () => new URLSearchParams()
    ) as (path: string, fallback: unknown) => Promise<unknown>;
  const answer = (status: number, body: string) => new Response(body, { status, headers: { 'content-type': 'application/json' } });

  it('a panel answering 503 {"error":"storage"} gets its fallback, so the tables after it still draw', async () => {
    await expect(pageGetOr(answer(503, '{"error":"storage"}'))('loadouts', { missions: [], capped: false })).resolves.toEqual({ missions: [], capped: false });
    await expect(pageGetOr(answer(503, '{"error":"unavailable"}'))('crashes', null)).resolves.toBeNull();
  });

  it('a panel answering 200 gets its data', async () => {
    await expect(pageGetOr(answer(200, '{"missions":[],"capped":true}'))('loadouts', null)).resolves.toEqual({ missions: [], capped: true });
  });
});
