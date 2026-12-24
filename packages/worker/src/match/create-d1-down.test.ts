// What room creation and joining answer when the database refuses EVERY statement: both D1 bindings (`DB` and `ACCOUNTS`) are
// a database whose every `run`, `all`, `first` and `batch` throws. The answers and the statement counts are pinned by literal:
// a friend room is admitted fail-open, a seat is a guest, and a join reaches the room. The counts are the statements that were
// attempted (each one threw).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { D1Like, D1Stmt, Env, RateLimiter } from '../d1';
import { handleMatch } from './routes';
import { SESSION_COOKIE } from '../account/config';

const NOW = 1_790_000_000_000;
const ORIGIN = 'https://roaring-lions.pint12.workers.dev';
const IP = '203.0.113.9';
const ok: RateLimiter = { limit: async () => ({ success: true }) };

/** A database that refuses every statement, counting the attempts. */
function down(): { db: D1Like; tries: () => number } {
  let n = 0;
  const refuse = async (): Promise<never> => { n++; throw new Error('D1 refused the statement'); };
  const stmt = (): D1Stmt => ({ bind: () => stmt(), run: refuse, all: refuse, first: refuse } as unknown as D1Stmt);
  return { db: { prepare: () => stmt(), batch: async (s: D1Stmt[]) => { n += s.length; throw new Error('D1 refused the batch'); } }, tries: () => n };
}

function world(extra: Partial<Env> = {}) {
  const tele = down();
  const acc = down();
  const created: string[] = [];
  const stub = {
    fetch: async (req: Request): Promise<Response> => {
      const path = new URL(req.url).pathname;
      if (path === '/create') { created.push(path); return new Response('', { status: 201 }); }
      if (path === '/join') return Response.json({ seat: 1 });
      return new Response('', { status: 404 });
    },
  };
  const env = {
    DB: tele.db, ACCOUNTS: acc.db, ASSETS: { fetch: async () => new Response('') },
    TICKET_SECRET: 'secret', ROOM_LIMIT: ok, WS_LIMIT: ok, ROOMS: { idFromName: (n: string) => n, get: () => stub },
    ...extra,
  } as unknown as Env;
  return { env, created, tele, acc };
}
const post = (path: string, body: unknown, cookie?: string): Request => new Request(`${ORIGIN}/api/match${path}`, {
  method: 'POST',
  headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': IP, ...(cookie === undefined ? {} : { cookie }) },
  body: JSON.stringify(body),
});
const VERSUS = { player: 'p1', build: 'b1', mode: 'versus', map: 'tel_marum' };
const COOKIE = `${SESSION_COOKIE}=not-a-live-token`;

afterEach(() => { vi.restoreAllMocks(); });

describe('room creation and joining with a database that refuses every statement', () => {
  const quiet = (): void => { vi.spyOn(console, 'error').mockImplementation(() => undefined); };

  it('a guest versus create is admitted fail-open: 201, the room is made', async () => {
    quiet();
    const w = world();
    const res = await handleMatch(post('', VERSUS), w.env, NOW);
    expect([res.status, w.created.length, w.tele.tries(), w.acc.tries()]).toEqual([201, 1, 0, 2]);
  });
  it('a guest sandbox create is admitted fail-open as a versus one: 201, the room is made', async () => {
    quiet();
    const w = world();
    const res = await handleMatch(post('', { ...VERSUS, mode: 'sandbox' }), w.env, NOW);
    expect([res.status, w.created.length, w.tele.tries(), w.acc.tries()]).toEqual([201, 1, 0, 2]);
  });
  it('a versus create with a session cookie seats a guest and is admitted: 201', async () => {
    quiet();
    const w = world();
    const res = await handleMatch(post('', VERSUS, COOKIE), w.env, NOW);
    expect([res.status, w.created.length, w.tele.tries(), w.acc.tries()]).toEqual([201, 1, 0, 3]);
  });
  it('a join reaches the room: 200, with and without a cookie', async () => {
    quiet();
    const a = world();
    expect([(await handleMatch(post('/ABC234/join', { player: 'p2' }), a.env, NOW)).status, a.tele.tries(), a.acc.tries()]).toEqual([200, 0, 0]);
    const b = world();
    expect([(await handleMatch(post('/ABC234/join', { player: 'p2' }, COOKIE), b.env, NOW)).status, b.tele.tries(), b.acc.tries()]).toEqual([200, 0, 1]);
  });
});
