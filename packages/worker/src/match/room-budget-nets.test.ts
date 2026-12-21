// GH-2910 (the lead's ruling of 21 Dec, the fold-in): a PUBLIC charge counts each seat's address in the SAME statement as the public
// place. The statement itself, on the real ACCOUNTS schema over SQLite: all three rows or none, every cap refuses the whole charge, the
// give-back is one statement, and it fails closed. Oracles are literals; each check names its one-line mutation in the commit message.
import { describe, expect, it, vi } from 'vitest';
import type { D1Like } from '../d1';
import { openTestD1 } from '../test-d1';
import { metered, newMeter } from '../test-d1-meter';
import { ACCOUNTS_MIGRATIONS } from '../account/test-kit';
import { admitRoom, netsOver, refundRoom } from './room-budget';

const NOW = 1_790_000_000_000;
const DAY = 20717;   // literal: floor(1_790_000_000_000 / 86_400_000)
const db = (): D1Like & { raw: ReturnType<typeof openTestD1>['raw'] } => openTestD1({ dir: ACCOUNTS_MIGRATIONS });
const rows = (d: ReturnType<typeof db>) => d.raw.prepare('SELECT scope, key, day, n FROM rate_day ORDER BY scope, key, day').all();
const put = (d: ReturnType<typeof db>, scope: string, key: string, n: number, day = DAY) => d.raw.prepare('INSERT INTO rate_day (scope, key, day, n) VALUES (?, ?, ?, ?)').run(scope, key, day, n);
const nets = (a = 'net-a', b = 'net-b', cap = 6) => ({ keys: [a, b] as const, cap });
const charge = (env: Parameters<typeof admitRoom>[0], n = nets()) => admitRoom(env, 'public', NOW, undefined, { failClosed: true, nets: n });

describe('the folded public charge (GH-2910)', () => {
  it('admits in ONE statement and writes all three rows: the public place and one count an address', async () => {
    const d = db(); const m = newMeter();
    const r = await charge({ ACCOUNTS: metered(d, m) });
    expect(r).toEqual({ ok: true, ticket: { ip: null, key: 'public', nets: ['net-a', 'net-b'] } });
    expect(m.n).toBe(1);
    expect(rows(d)).toEqual([
      { scope: 'queue-ip', key: 'net-a', day: DAY, n: 1 }, { scope: 'queue-ip', key: 'net-b', day: DAY, n: 1 }, { scope: 'rooms', key: 'public', day: DAY, n: 1 },
    ]);
  });
  it('an address AT its cap refuses the whole charge in ONE statement and writes NOTHING (the guard is read before any row is written)', async () => {
    for (const seat of ['net-a', 'net-b']) {
      const d = db(); const m = newMeter();
      put(d, 'queue-ip', seat, 6);
      const r = await charge({ ACCOUNTS: metered(d, m) });
      expect(r, seat).toEqual({ ok: false, ticket: { ip: null, key: null } });
      expect(m.n).toBe(1);
      expect(rows(d), seat).toEqual([{ scope: 'queue-ip', key: seat, day: DAY, n: 6 }]);
    }
  });
  it('one under the cap is admitted and reaches it', async () => {
    const d = db();
    put(d, 'queue-ip', 'net-b', 5);
    expect((await charge({ ACCOUNTS: d })).ok).toBe(true);
    expect((rows(d) as { key: string; n: number }[]).find((x) => x.key === 'net-b')?.n).toBe(6);
  });
  it("another day's count, another scope's and another address's are not this address's", async () => {
    const d = db();
    put(d, 'queue-ip', 'net-a', 6, DAY - 1);
    put(d, 'rooms-ip', 'net-a', 9);
    put(d, 'queue-ip', 'net-c', 9);
    expect((await charge({ ACCOUNTS: d })).ok).toBe(true);
  });
  it('the public row, the open places and the day\'s total each refuse it, and then no address is counted either', async () => {
    const cases: [string, string, number, Record<string, string>][] = [
      ['the public row at 22', 'public', 22, {}],
      ['the open places at 30', 'guest', 30, { ROOM_DAY_GUEST_CAP: '30' }],
      ['the day\'s total at 37', 'member', 37, {}],
      ['the legacy row in the total', 'all', 37, {}],
    ];
    for (const [what, key, n, env] of cases) {
      const d = db();
      put(d, 'rooms', key, n);
      expect((await charge({ ACCOUNTS: d, ...env })).ok, what).toBe(false);
      expect(rows(d), what).toEqual([{ scope: 'rooms', key, day: DAY, n }]);
    }
  });
  it('two equal keys are ONE address, counted once (the matchmaker never pairs one address, so this is a guard)', async () => {
    const d = db();
    expect((await charge({ ACCOUNTS: d }, nets('same', 'same'))).ok).toBe(true);
    expect((rows(d) as { scope: string; n: number }[]).filter((x) => x.scope === 'queue-ip')).toEqual([{ scope: 'queue-ip', key: 'same', day: DAY, n: 1 }]);
  });
  it('the address cap is the caller\'s: 2 refuses at 2', async () => {
    const d = db();
    put(d, 'queue-ip', 'net-a', 2);
    expect((await charge({ ACCOUNTS: d }, nets('net-a', 'net-b', 2))).ok).toBe(false);
    expect((await charge({ ACCOUNTS: d }, nets('net-a', 'net-b', 3))).ok).toBe(true);
  });
  it('the give-back is ONE statement for all three rows, and a row at 0 stays at 0', async () => {
    const d = db(); const m = newMeter();
    const r = await charge({ ACCOUNTS: d });
    await refundRoom({ ACCOUNTS: metered(d, m) }, r.ticket, NOW);
    expect(m.n).toBe(1);
    expect((rows(d) as { n: number }[]).map((x) => x.n)).toEqual([0, 0, 0]);
    await refundRoom({ ACCOUNTS: d }, r.ticket, NOW);
    expect((rows(d) as { n: number }[]).map((x) => x.n)).toEqual([0, 0, 0]);
  });
  it('the give-back touches only its own three rows', async () => {
    const d = db();
    put(d, 'queue-ip', 'net-c', 4); put(d, 'rooms', 'guest', 4); put(d, 'rooms-ip', 'net-a', 4);
    const r = await charge({ ACCOUNTS: d });
    await refundRoom({ ACCOUNTS: d }, r.ticket, NOW);
    expect((rows(d) as { scope: string; key: string; n: number }[]).map((x) => `${x.scope}/${x.key}=${x.n}`)).toEqual(['queue-ip/net-a=0', 'queue-ip/net-b=0', 'queue-ip/net-c=4', 'rooms/guest=4', 'rooms/public=0', 'rooms-ip/net-a=4']);
  });
  it('fails CLOSED: a throw, a missing database and a hang are a `failed` refusal that holds nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const boom = { prepare: () => { throw new Error('D1 is over its write quota'); }, batch: async () => [] } as unknown as D1Like;
    expect(await charge({ ACCOUNTS: boom })).toEqual({ ok: false, ticket: { ip: null, key: null }, failed: true });
    expect(await charge({})).toEqual({ ok: false, ticket: { ip: null, key: null }, failed: true });
    vi.useFakeTimers();
    try {
      const hang = { prepare: () => ({ bind: () => ({ first: () => new Promise(() => undefined) }) }), batch: async () => [] } as unknown as D1Like;
      const p = charge({ ACCOUNTS: hang });
      await vi.advanceTimersByTimeAsync(801);
      expect(await p).toEqual({ ok: false, ticket: { ip: null, key: null }, failed: true });
    } finally { vi.useRealTimers(); }
  });
  it('a charge that lands AFTER its timeout gives all three back when it does', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const d = db();
    const slow = { prepare: (sql: string) => { const st = d.prepare(sql); return { bind: (...v: unknown[]) => { const b = st.bind(...v); return { ...b, first: async () => { await new Promise((r) => setTimeout(r, 1000)); return b.first(); } }; } }; }, batch: d.batch.bind(d) } as unknown as D1Like;
    expect((await charge({ ACCOUNTS: slow })).failed).toBe(true);
    await new Promise((r) => setTimeout(r, 1300));
    expect((rows(d) as { n: number }[]).map((x) => x.n)).toEqual([0, 0, 0]);
  });
  it('refuses, writing nothing and asking nothing, a key that is empty, a kind that is not public, and a charge that would fail open', async () => {
    const d = db(); const m = newMeter();
    const env = { ACCOUNTS: metered(d, m) };
    expect((await charge(env, nets('', 'net-b'))).ok).toBe(false);
    expect((await admitRoom(env, 'guest', NOW, undefined, { failClosed: true, nets: nets() })).ok).toBe(false);
    expect((await admitRoom(env, 'public', NOW, undefined, { nets: nets() })).ok).toBe(false);
    expect(m.n).toBe(0);
    expect(rows(d)).toEqual([]);
  });
  it('a charge without nets (a friend room, a guest) is unchanged: no address row of the queue is written', async () => {
    const d = db();
    expect((await admitRoom({ ACCOUNTS: d }, 'public', NOW, undefined, { failClosed: true })).ticket).toEqual({ ip: null, key: 'public' });
    expect(rows(d)).toEqual([{ scope: 'rooms', key: 'public', day: DAY, n: 1 }]);
  });
});

describe('netsOver: which seat of a refused charge is at its limit (GH-2910)', () => {
  it('reads each seat, today only, at the caller\'s cap, in ONE statement', async () => {
    const d = db(); const m = newMeter();
    put(d, 'queue-ip', 'net-b', 6); put(d, 'queue-ip', 'net-a', 5); put(d, 'queue-ip', 'net-a', 9, DAY - 1);
    expect(await netsOver({ ACCOUNTS: metered(d, m) }, NOW, nets())).toEqual([false, true]);
    expect(m.n).toBe(1);
    expect(await netsOver({ ACCOUNTS: d }, NOW, nets('net-a', 'net-b', 5))).toEqual([true, true]);
    expect(await netsOver({ ACCOUNTS: d }, NOW, nets('net-x', 'net-y'))).toEqual([false, false]);
  });
  it('throws with no database', async () => {
    await expect(netsOver({}, NOW, nets())).rejects.toThrow();
  });
});
