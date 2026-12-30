// GH-3004: the room-creation switch (`room-switch.ts`): env `ROOMS_CLOSED` first and with no statement, then the ACCOUNTS `flags`
// row `rooms`; default open; a failed read leaves creation open, as the create route's own room count does. Literals throughout.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { D1Like, D1Stmt, Env, RateLimiter } from '../d1';
import { openTestD1 } from '../test-d1';
import { metered, newMeter } from '../test-d1-meter';
import { ACCOUNTS_MIGRATIONS } from '../account/test-kit';
import { handleMatch } from './routes';
import { roomCreationOpen, roomsClosedByEnv } from './room-switch';
import { ROOM_BUDGET_SCOPE } from './room-budget';

const NOW = 1_790_000_000_000;
const ORIGIN = 'https://roaring-lions.pint12.workers.dev';
const ok: RateLimiter = { limit: async () => ({ success: true }) };
const VERSUS = { player: 'p1', build: 'b1', mode: 'versus', map: 'tel_marum' };
const SANDBOX = { ...VERSUS, mode: 'sandbox' };

/** A database that refuses every statement, counting the attempts. */
function down(): { db: D1Like; tries: () => number } {
  let n = 0;
  const refuse = async (): Promise<never> => { n++; throw new Error('D1 refused the statement'); };
  const stmt = (): D1Stmt => ({ bind: () => stmt(), run: refuse, all: refuse, first: refuse } as unknown as D1Stmt);
  return { db: { prepare: () => stmt(), batch: async (s: D1Stmt[]) => { n += s.length; throw new Error('D1 refused the batch'); } }, tries: () => n };
}

function rooms() {
  const made: string[] = [];
  const stub = { fetch: async (req: Request): Promise<Response> => {
    const path = new URL(req.url).pathname;
    made.push(path);
    if (path === '/create') return new Response('', { status: 201 });
    if (path === '/join') return Response.json({ seat: 1 });
    if (path === '/ws') return new Response('upgraded');
    return new Response('', { status: 404 });
  } };
  return { made, ns: { idFromName: (n: string) => n, get: () => stub } };
}
const post = (path: string, body: unknown): Request => new Request(`${ORIGIN}/api/match${path}`, {
  method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(body),
});
const setRow = (d: ReturnType<typeof openTestD1>, value: string): void => {
  d.raw.prepare(`INSERT INTO flags (name, value, updated_at) VALUES ('rooms', ?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value`).run(value, NOW);
};
const counted = (d: ReturnType<typeof openTestD1>): number => (d.raw.prepare('SELECT COALESCE(SUM(n), 0) AS n FROM rate_day WHERE scope = ?').get(ROOM_BUDGET_SCOPE) as { n: number }).n;

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('GH-3004: the room-creation switch', () => {
  it('the env half: any value but empty, 0 or false closes, case and spaces aside', () => {
    expect(['1', 'yes', 'closed', ' TRUE ', 'x'].map((v) => roomsClosedByEnv({ ROOMS_CLOSED: v }))).toEqual([true, true, true, true, true]);
    expect(['', '0', 'false', ' False ', '  '].map((v) => roomsClosedByEnv({ ROOMS_CLOSED: v }))).toEqual([false, false, false, false, false]);
    expect(roomsClosedByEnv({})).toBe(false);
  });

  it('ROOMS_CLOSED alone closes versus and sandbox creates with no statement on either database, even one that refuses every statement', async () => {
    const tele = down();
    const acc = down();
    const r = rooms();
    const env = { DB: tele.db, ACCOUNTS: acc.db, TICKET_SECRET: 'secret', ROOM_LIMIT: ok, ROOMS: r.ns, ROOMS_CLOSED: '1' } as unknown as Env;
    const answers: [number, string][] = [];
    for (const body of [VERSUS, SANDBOX]) { const res = await handleMatch(post('', body), env, NOW); answers.push([res.status, await res.text()]); }
    expect(answers).toEqual([[503, 'rooms are closed'], [503, 'rooms are closed']]);
    expect([tele.tries(), acc.tries(), r.made.length]).toEqual([0, 0, 0]);
  });

  it('the accounts row `rooms` = closed closes versus and sandbox creates: one statement, nothing counted, no room asked', async () => {
    const d = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    setRow(d, 'closed');
    const m = newMeter();
    const r = rooms();
    const env = { DB: {}, ACCOUNTS: metered(d, m), TICKET_SECRET: 'secret', ROOM_LIMIT: ok, ROOMS: r.ns } as unknown as Env;
    const statuses: number[] = [];
    for (const body of [VERSUS, SANDBOX]) statuses.push((await handleMatch(post('', body), env, NOW)).status);
    expect(statuses).toEqual([503, 503]);
    expect([m.calls, m.n]).toEqual([2, 2]);
    expect([counted(d), r.made.length]).toEqual([0, 0]);
  });

  it('default open: no row, or a row reading anything but closed, makes the room', async () => {
    for (const value of [null, 'open', 'testers', 'CLOSED']) {
      const d = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
      if (value !== null) setRow(d, value);
      const r = rooms();
      const env = { DB: {}, ACCOUNTS: d, TICKET_SECRET: 'secret', ROOM_LIMIT: ok, ROOMS: r.ns } as unknown as Env;
      expect((await handleMatch(post('', VERSUS), env, NOW)).status, String(value)).toBe(201);
      expect(r.made, String(value)).toEqual(['/create']);
    }
  });

  it('closed, rooms already made are untouched: a join and a socket upgrade still reach the room', async () => {
    const d = openTestD1({ dir: ACCOUNTS_MIGRATIONS });
    setRow(d, 'closed');
    const r = rooms();
    const env = { DB: {}, ACCOUNTS: d, TICKET_SECRET: 'secret', ROOM_LIMIT: ok, WS_LIMIT: ok, ROOMS: r.ns, ROOMS_CLOSED: '1' } as unknown as Env;
    expect((await handleMatch(post('/ABC234/join', { player: 'p2' }), env, NOW)).status).toBe(200);
    const ws = await handleMatch(new Request(`${ORIGIN}/api/match/ABC234/ws`, { headers: { origin: ORIGIN, upgrade: 'websocket' } }), env, NOW);
    expect(await ws.text()).toBe('upgraded');
    expect(r.made).toEqual(['/join', '/ws']);
  });

  it('a read that fails leaves creation open, as the room count does: a throw, no database, and a read with no answer in 800 ms', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await roomCreationOpen({ ACCOUNTS: down().db })).toBe(true);
    expect(await roomCreationOpen({})).toBe(true);
    vi.useFakeTimers();
    const hang: D1Like = { prepare: () => ({ bind: () => { throw new Error('unused'); }, first: () => new Promise(() => undefined), run: () => new Promise(() => undefined), all: () => new Promise(() => undefined) } as unknown as D1Stmt), batch: () => new Promise(() => undefined) };
    let answer: boolean | null = null;
    void roomCreationOpen({ ACCOUNTS: hang }).then((a) => { answer = a; });
    await vi.advanceTimersByTimeAsync(799);
    expect(answer).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toBe(true);
  });
});
