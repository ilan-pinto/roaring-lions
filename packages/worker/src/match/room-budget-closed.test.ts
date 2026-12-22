// GH-2892: `admitRoom`'s `failClosed` (a PUBLIC mint, casual queue design 3.4) refuses where the friend room's path admits, and gives back
// whatever was already taken. Oracles are literals.
import { describe, expect, it, vi } from 'vitest';
import type { D1Like } from '../d1';
import { openTestD1 } from '../test-d1';
import { ACCOUNTS_MIGRATIONS } from '../account/test-kit';
import { dayOf } from '../rate-day';
import { admitRoom } from './room-budget';

const NOW = 1_790_000_000_000;
const d = () => openTestD1({ dir: ACCOUNTS_MIGRATIONS });
const rows = (db: ReturnType<typeof d>): { scope: string; key: string; n: number }[] => db.raw.prepare('SELECT scope, key, n FROM rate_day ORDER BY scope, key').all() as { scope: string; key: string; n: number }[];
/** An ACCOUNTS whose statements containing `text` throw, or never answer (`hang`), or answer after `lateMs`. */
function faulty(db: D1Like, text: string, how: 'throw' | 'hang' | 'late'): D1Like {
  const wrap = (sql: string, st: ReturnType<D1Like['prepare']>): ReturnType<D1Like['prepare']> => {
    const bad = (f: () => Promise<unknown>) => async () => { if (how === 'throw') throw new Error('D1 is over its write quota'); if (how === 'hang') return new Promise(() => undefined); await new Promise((r) => setTimeout(r, 1200)); return f(); };
    return { ...st, bind: (...v: unknown[]) => wrap(sql, st.bind(...v)), first: bad(() => st.first()), all: bad(() => st.all()), run: bad(() => st.run()) } as never;
  };
  return { ...db, prepare: (sql: string) => (sql.includes(text) ? wrap(sql, db.prepare(sql)) : db.prepare(sql)), batch: db.batch.bind(db) } as D1Like;
}

describe('admitRoom with failClosed', () => {
  it.each([['throws', 'throw'], ['never answers', 'hang']] as const)('the guarded statement %s: refused with failed, nothing held, and the friend path still admits', async (_n, how) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const db = d();
    const env = { ACCOUNTS: faulty(db, 'INSERT INTO rate_day (scope, key, day, n) SELECT', how) };
    expect(await admitRoom(env, 'public', NOW, undefined, { failClosed: true })).toEqual({ ok: false, ticket: { ip: null, key: null }, failed: true });
    expect((await admitRoom(env, 'guest', NOW)).ok, 'a friend room fails open, as it always did').toBe(true);
    expect(rows(db)).toEqual([]);
  });
  it('no accounts database is a refusal for a public mint and an admission for a friend room', async () => {
    expect((await admitRoom({}, 'public', NOW, undefined, { failClosed: true })).failed).toBe(true);
    expect(await admitRoom({}, 'public', NOW)).toEqual({ ok: true, ticket: { ip: null, key: null } });
  });
  it('the address count throwing is a refusal too, and the guarded statement was never reached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const db = d();
    const env = { ACCOUNTS: faulty(db, "scope, key, day, n) VALUES (?1, ?2, ?3, 1)", 'throw'), TICKET_SECRET: 's' };
    expect((await admitRoom(env, 'guest', NOW, '203.0.113.9', { failClosed: true })).failed).toBe(true);
    expect(rows(db)).toEqual([]);
  });
  it('the guarded statement failing AFTER the address was counted gives the address back', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const db = d();
    const env = { ACCOUNTS: faulty(db, 'INSERT INTO rate_day (scope, key, day, n) SELECT', 'throw'), TICKET_SECRET: 's' };
    expect((await admitRoom(env, 'guest', NOW, '203.0.113.9', { failClosed: true })).failed).toBe(true);
    expect(rows(db).map((r) => r.n)).toEqual([0]);   // the address row exists at 0
  });
  it('a count that LANDS after the timeout is given back when it does', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const db = d();
    const env = { ACCOUNTS: faulty(db, 'INSERT INTO rate_day (scope, key, day, n) SELECT', 'late') };
    expect((await admitRoom(env, 'public', NOW, undefined, { failClosed: true })).failed).toBe(true);
    await new Promise((r) => setTimeout(r, 1500));
    expect(rows(db), 'counted at 1.2 s, then given back').toEqual([{ scope: 'rooms', key: 'public', n: 0 }]);
    void dayOf;
  });
  it('control: healthy, it charges the public row once', async () => {
    const db = d();
    expect((await admitRoom({ ACCOUNTS: db }, 'public', NOW, undefined, { failClosed: true })).ok).toBe(true);
    expect(rows(db)).toEqual([{ scope: 'rooms', key: 'public', n: 1 }]);
  });
});
