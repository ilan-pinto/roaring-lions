/**
 * GH-3131: a mission start the server did not answer is sent again under the same id, and the win waits behind it.
 *
 * The fake server here keeps the Worker's two rules (`sync-kit.ts`, `now`): a start's time is the server's own clock when it
 * takes it, and a win is paid only when that clock has moved the mission's least time since, once per start. A win that
 * arrives sooner, or before its start, is answered and settled with nothing, for good. `worker/account/start-again.test.ts`
 * pins the same rules on the real routes. Every time here is a literal, on a stepped clock.
 */
import { describe, expect, it } from 'vitest';
import { minWinSeconds } from '@lions/data';
import { emptyAccount } from '@lions/economy';
import type { CampaignBody } from '@lions/economy';
import { accountLedgerStore } from './account-store';
import { cacheOf, memStorage, opIds, world } from './fixtures';
import { readHeld } from './local-held';
import { holdOf, outboxKey, readOutbox, type OutboxOp } from './outbox';
import { spendFlow } from './spend-flow';
import { signOut, startSync, HOLD_MARGIN_MS, HOLD_MAX_MS, type SyncHandle } from './sync';
import { clientFor, FakeServer, makeScheduler, sharedLocks, tick, type Sched } from './sync-kit';

const M = 'beit_sahwan_1_outskirts';
/** The mission's least time in these tests: 49 s. With the 2 s margin a held win goes 51 s after its start's answer. */
const FLOOR = 49_000;
const START = 'start-1';
const body = (n: number): CampaignBody => ({ ledger: { 'campaign.slots_issued': n }, brigade: emptyAccount(), tutorialDone: false });
const camp = (id: string, n: number): OutboxOp => ({ kind: 'campaign', opId: id, campaign: body(n) });
const startOp = (id = START): OutboxOp => ({ kind: 'mission.start', opId: id, missionId: M });
const winOp = (id: string, o: { start?: string | null; holdMs?: number } = {}): OutboxOp => ({
  kind: 'victory',
  opId: id,
  missionId: M,
  stars: 2,
  start: o.start === undefined ? START : o.start,
  campaign: null,
  ...(o.holdMs !== undefined ? { holdMs: o.holdMs } : {}),
});

function rig(o: Partial<{ server: FakeServer; storage: ReturnType<typeof memStorage>; sched: Sched; tabId: string; locks: LockManager }> = {}) {
  const sched = o.sched ?? makeScheduler();
  const server = o.server ?? new FakeServer();
  server.now = sched.now;
  server.floorMs = FLOOR;
  const storage = o.storage ?? memStorage();
  // eslint-disable-next-line prefer-const -- the store's onChange closes over the sync that is built after it
  let sync: SyncHandle | undefined;
  const changes = { n: 0 };
  const store = accountLedgerStore({ storage, cache: cacheOf(server.snapshot()), world, onChange: () => (changes.n++, sync?.kick()), newOpId: opIds(), tabId: o.tabId ?? 'T1' });
  const flow = spendFlow({ store });
  const client = clientFor(server);
  sync = startSync({ store, client, storage, locks: o.locks, now: sched.now, mono: sched.mono, schedule: sched.schedule, spread: () => 0, onVictory: (id, a) => flow.onVictory(id, a) });
  flow.attach(sync);
  return { server, client, storage, sched, store, sync, flow, changes };
}
type Rig = ReturnType<typeof rig>;
/** Step the clock a second at a time, letting every flush finish. */
async function go(r: { sched: Sched; sync: SyncHandle }, ms: number, step = 1000): Promise<void> {
  for (let left = ms; left > 0; left -= step) {
    await r.sched.advance(Math.min(left, step));
    await r.sync.idle();
  }
}
const NAMES: Record<string, string> = { 'POST mission/start': 'start', 'POST victory': 'win', 'PUT campaign': 'campaign' };
/** Every write the server was sent, in order. */
const all = (r: { server: FakeServer }): string[] => r.server.calls.filter((c) => c.opId !== undefined).map((c) => NAMES[c.name] ?? c.name);
/** The starts and wins alone. */
const sent = (r: { server: FakeServer }): string[] => all(r).filter((x) => x === 'start' || x === 'win');
const paid = (r: { server: FakeServer }): number => r.server.wallet.free;
/** What a win recorded with its start still unanswered looks like. */
const record = (r: Rig, o: { start?: string | null; pending?: boolean; holdMs?: number } = {}): void => {
  r.store.recordVictory({
    ledger: { 'campaign.slots_issued': 1 },
    account: null,
    roar: null,
    win: { missionId: M, stars: 2, ledger: {} },
    start: o.start === undefined ? START : o.start,
    ...(o.pending === false ? {} : { startPending: true }),
    ...(o.holdMs !== undefined ? { holdMs: o.holdMs } : {}),
  });
};

describe('the order: a start, then its win', () => {
  it('the store queues the start, the win\'s campaign, then the win, behind what was already queued, in one write', () => {
    const r = rig();
    r.store.sync.setOps([camp('X', 1)]);
    r.sync.stop(); // nothing is sent: this reads the queue only
    const before = r.changes.n;
    record(r, { holdMs: FLOOR });
    expect(r.store.sync.ops().map((x) => [x.kind, x.kind === 'victory' ? x.start : x.opId])).toEqual([['campaign', 'X'], ['mission.start', START], ['campaign', expect.any(String)], ['victory', START]]);
    expect(r.changes.n - before).toBe(1);
    expect(readOutbox(r.storage, 'T1').map((x) => x.kind)).toEqual(['campaign', 'mission.start', 'campaign', 'victory']);
    expect(holdOf(r.store.sync.ops()[3] as OutboxOp, HOLD_MAX_MS)).toBe(FLOOR);
    expect((r.store.sync.ops()[2] as { campaign: CampaignBody }).campaign.ledger).toEqual({ 'campaign.slots_issued': 1 });
    expect((r.store.sync.ops()[3] as { campaign: unknown }).campaign).toBeNull();
    // R17: the campaign queued ahead of the win pins this tab's send base, as one inside a win does.
    const fresh = rig();
    fresh.sync.stop();
    expect(fresh.store.sync.base()).toBeUndefined();
    record(fresh, { holdMs: FLOOR });
    expect(fresh.store.sync.base()).toBe(fresh.server.campaign?.revision);
  });

  it('an answered start queues the win alone, as before; a win with no start queues no start', () => {
    const a = rig();
    a.sync.stop();
    record(a, { pending: false });
    expect(a.store.sync.ops().map((x) => x.kind)).toEqual(['victory']);
    expect('holdMs' in (a.store.sync.ops()[0] as object)).toBe(false);
    expect((a.store.sync.ops()[0] as { campaign: CampaignBody | null }).campaign?.ledger).toEqual({ 'campaign.slots_issued': 1 });
    const b = rig();
    b.sync.stop();
    record(b, { start: null });
    expect(b.store.sync.ops().map((x) => x.kind)).toEqual(['victory']);
  });

  it('a hold that is not a positive, finite number of ms is not stored; a part of a ms is rounded up, never down', () => {
    for (const holdMs of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const r = rig();
      r.sync.stop();
      record(r, { holdMs });
      expect([holdMs, 'holdMs' in (r.store.sync.ops()[2] as object)]).toEqual([holdMs, false]);
    }
    const r = rig();
    r.sync.stop();
    record(r, { holdMs: 48_999.2 });
    expect((r.store.sync.ops()[2] as { holdMs?: number }).holdMs).toBe(49_000);
  });

  it('the win is never sent before its start is answered, however long the start takes', async () => {
    const r = rig();
    r.server.failWith.set(START, 503);
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    await go(r, 200_000);
    expect(sent(r).length).toBeGreaterThan(5);
    expect(sent(r).includes('win')).toBe(false);
    r.server.failWith.delete(START);
    await go(r, 60_000 + FLOOR + HOLD_MARGIN_MS);
    expect(sent(r).slice(-2)).toEqual(['start', 'win']);
    expect(sent(r).filter((x) => x === 'win')).toHaveLength(1);
    expect(paid(r)).toBe(10);
    expect(r.store.outboxSize()).toBe(0);
  });

  it('a 409 on a campaign write ahead of them drops the campaigns behind it and keeps the start ahead of the win', async () => {
    const r = rig();
    r.server.campaign = { ...(r.server.campaign as NonNullable<FakeServer['campaign']>), revision: 9, digest: 'd9' }; // another device wrote
    r.store.sync.setOps([camp('X', 1), startOp(), winOp('W', { holdMs: FLOOR })]);
    await r.sync.flush();
    await go(r, FLOOR + HOLD_MARGIN_MS);
    expect(sent(r)).toEqual(['start', 'win']);
    expect(paid(r)).toBe(10);
  });
});

describe('the hold: a win stays behind its late start for the mission\'s least time', () => {
  it('a start taken after the mission, then the win 49 s and the margin later: paid', async () => {
    const r = rig();
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    expect(sent(r)).toEqual(['start']);
    await go(r, FLOOR + HOLD_MARGIN_MS - 1000);
    expect(sent(r)).toEqual(['start']);
    await go(r, 1000);
    expect(sent(r)).toEqual(['start', 'win']);
    expect(paid(r)).toBe(10);
  });

  it('with no hold the win goes straight after its start and is unpaid for good: what the hold is for', async () => {
    const r = rig();
    record(r); // a mission that ran less than its least time is not held
    await r.sync.flush();
    expect(sent(r)).toEqual(['start', 'win']);
    expect(paid(r)).toBe(0);
    expect(r.store.outboxSize()).toBe(0);
  });

  it('the hold is one timer for what is left; a kick, a flush and a Buy during it send nothing', async () => {
    const r = rig();
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    expect(r.sched.delays.filter((d) => d !== 10_000)).toEqual([FLOOR + HOLD_MARGIN_MS]);
    await go(r, 20_000);
    r.sync.kick();
    await r.sync.flush();
    expect(await r.flow.buy({ kind: 'unit', unitId: 'breach_team' })).toBe('syncing');
    expect(sent(r)).toEqual(['start']);
    expect(r.sched.delays.filter((d) => d !== 10_000)).toEqual([FLOOR + HOLD_MARGIN_MS, FLOOR + HOLD_MARGIN_MS - 20_000]);
    await go(r, 31_000);
    expect(sent(r)).toEqual(['start', 'win']);
    expect(paid(r)).toBe(10);
  });

  it('a start answered during the mission, 20 s short of the least time at the win: the win waits those 20 s', async () => {
    const r = rig();
    r.server.starts.set(START, { missionId: M, at: r.sched.now() - 29_000, used: false }); // taken 29 s before the win
    record(r, { pending: false, holdMs: 20_000 });
    await r.sync.flush();
    expect(all(r)).toEqual(['campaign']); // what was won does not wait with the pay
    await go(r, 20_000 + HOLD_MARGIN_MS - 1000);
    expect(sent(r)).toEqual([]);
    await go(r, 1000);
    expect(sent(r)).toEqual(['win']);
    expect(paid(r)).toBe(10);
  });

  it.each([['forward', 3_600_000], ['back', -3_600_000]])('a device clock set an hour %s during the hold changes nothing: the win goes when its hold ends, never sooner', async (_way, by) => {
    const r = rig();
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    await go(r, 20_000);
    r.sched.setNow(r.sched.now() + by);
    r.server.now = () => r.sched.now() - by; // the server's clock was not touched
    await r.sync.flush();
    await go(r, FLOOR + HOLD_MARGIN_MS - 21_000);
    expect(sent(r)).toEqual(['start']);
    await go(r, 1000);
    expect(sent(r)).toEqual(['start', 'win']);
    expect(paid(r)).toBe(10);
  });

  it('what the player won is on the server at once: only the pay waits', async () => {
    const r = rig();
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    expect(all(r)).toEqual(['start', 'campaign']);
    expect(r.server.campaign?.ledger).toEqual({ 'campaign.slots_issued': 1 });
    expect(r.store.sync.ops().map((x) => x.kind)).toEqual(['victory']);
    expect(paid(r)).toBe(0);
  });

  it('"New campaign" during the hold clears the server\'s credit record when the win has gone, not before and not never', async () => {
    const r = rig();
    let cleared = 0;
    const at: number[] = [];
    r.client.creditNewCampaign = () => {
      cleared++;
      at.push(sent(r).length);
      return Promise.resolve({ ok: false, status: 409, body: {} });
    };
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    const done = r.sync.creditNewCampaign();
    await go(r, 30_000);
    expect(cleared).toBe(0);
    await go(r, FLOOR + HOLD_MARGIN_MS - 30_000);
    await go(r, 2000);
    await done;
    expect([cleared, at, sent(r)]).toEqual([1, [2], ['start', 'win']]);
    expect(paid(r)).toBe(10);
  });

  it('"New campaign" stops waiting when the member is signed out during the hold', async () => {
    const r = rig();
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    let over = false;
    const done = r.sync.creditNewCampaign().then(() => (over = true));
    let asked = 0;
    r.client.me = () => (asked++, Promise.resolve({ kind: 'signedOut' }));
    r.server.signedIn = false;
    await r.sync.refresh();
    await go(r, 10 * (FLOOR + HOLD_MARGIN_MS));
    expect(over).toBe(true);
    await done;
    expect(asked).toBeLessThan(12);
    expect(sent(r)).toEqual(['start']);
  });

  it('signing out during the hold waits for none: the win goes unpaid, as a win with no start does, and what is behind it is kept', async () => {
    const r = rig();
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    r.store.writeLedger({ 'campaign.slots_issued': 7 });
    await signOut({ sync: r.sync, store: r.store, client: r.client, storage: r.storage, now: r.sched.now, schedule: r.sched.schedule });
    expect(all(r)).toEqual(['start', 'campaign', 'win', 'campaign']);
    expect(r.server.campaign?.ledger).toEqual({ 'campaign.slots_issued': 7 });
    expect(readHeld(r.storage)).toEqual([]);
  });

  it('a stored hold is read as written by anyone: only a positive, finite number counts, rounded up, and never more than the longest hold', () => {
    const of = (holdMs: unknown): number => holdOf({ ...winOp('W'), holdMs } as OutboxOp, HOLD_MAX_MS);
    expect([of(49_000), of(1), of(1.5), of(0.001), of(HOLD_MAX_MS), of(HOLD_MAX_MS + 1), of(9e15)]).toEqual([49_000, 1, 2, 1, 300_000, 300_000, 300_000]);
    expect([of(0), of(-1), of(Number.NaN), of(Number.POSITIVE_INFINITY), of('49000'), of(null), of(undefined), of({})]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(holdOf(startOp(), HOLD_MAX_MS)).toBe(0);
    expect(holdOf(camp('X', 1), HOLD_MAX_MS)).toBe(0);
  });

  it('the longest hold covers every mission\'s least time, with the margin', () => {
    const floors = Object.values(minWinSeconds);
    expect(floors.length).toBeGreaterThan(40);
    expect(Math.max(...floors) * 1000 + HOLD_MARGIN_MS).toBeLessThanOrEqual(HOLD_MAX_MS);
  });
});

describe('a start that will never be answered does not keep the win', () => {
  it('refused as bad (400): the start is dropped, the win goes after its hold and is unpaid, and nothing is left queued or filed', async () => {
    const r = rig();
    r.server.failWith.set(START, 400);
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    await go(r, FLOOR + HOLD_MARGIN_MS);
    expect(sent(r)).toEqual(['start', 'win']);
    expect(paid(r)).toBe(0);
    expect(r.store.outboxSize()).toBe(0);
    expect(readHeld(r.storage)).toEqual([]);
  });

  it('five 500s: the start is dropped like any wedged write, and the win and what is behind it still go', async () => {
    const r = rig();
    r.server.failWith.set(START, 500);
    r.store.sync.setOps([startOp(), winOp('W', { holdMs: FLOOR }), camp('Y', 2)]);
    await r.sync.flush();
    await go(r, 120_000);
    expect(all(r)).toEqual(['start', 'start', 'start', 'start', 'start', 'win', 'campaign']);
    expect(r.store.outboxSize()).toBe(0);
  });

  it('a 200 that does not name the start is no answer: the win stays behind it', async () => {
    const r = rig();
    const real = r.server.missionStart.bind(r.server);
    let lies = 2;
    r.server.missionStart = async (op) => {
      const a = await real(op);
      return lies-- > 0 && a.ok ? { ...a, body: { ...a.body, start: 'someone-else' } } : a;
    };
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    expect(sent(r)).toEqual(['start']);
    await go(r, 6000 + FLOOR + HOLD_MARGIN_MS);
    expect(sent(r)).toEqual(['start', 'start', 'start', 'win']);
  });
});

describe('a start refused for the day', () => {
  it('the queue rests until the next day, then sends the start, holds, and the win is paid: three requests in all', async () => {
    const r = rig();
    r.server.dayFull = 3 * 3600;
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    await go(r, 3 * 3_600_000 - 10_000, 10_000);
    expect(sent(r)).toEqual(['start']);
    r.server.dayFull = null;
    await go(r, 10_000);
    expect(sent(r)).toEqual(['start', 'start']);
    await go(r, FLOOR + HOLD_MARGIN_MS);
    expect(sent(r)).toEqual(['start', 'start', 'win']);
    expect(paid(r)).toBe(10);
  });

  it('an older server, whose refusal does not say when: the start is asked again on the backoff, and the win is still held and paid', async () => {
    const r = rig();
    r.server.failWith.set(START, 429);
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    await go(r, 300_000);
    expect(sent(r).includes('win')).toBe(false);
    r.server.failWith.delete(START);
    await go(r, 60_000 + FLOOR + HOLD_MARGIN_MS);
    expect(sent(r).slice(-2)).toEqual(['start', 'win']);
    expect(paid(r)).toBe(10);
  });
});

describe('a reload between the start and the win', () => {
  it('offline at the win, the page reloaded: the stored queue still has both, in order, and the win is paid', async () => {
    const server = new FakeServer();
    const storage = memStorage();
    const sched = makeScheduler();
    const a = rig({ server, storage, sched });
    server.failWith.set(START, 0); // no connection
    record(a, { holdMs: FLOOR });
    await a.sync.flush();
    a.sync.stop();
    expect((JSON.parse(storage.map.get(outboxKey('T1')) ?? '{}') as { ops: OutboxOp[] }).ops.map((x) => x.kind)).toEqual(['mission.start', 'campaign', 'victory']);
    server.failWith.delete(START);
    const b = rig({ server, storage, sched });
    await b.sync.flush();
    expect(sent(b)).toEqual(['start', 'start']);
    await go(b, FLOOR + HOLD_MARGIN_MS);
    expect(sent(b)).toEqual(['start', 'start', 'win']);
    expect(paid(b)).toBe(10);
  });

  it('reloaded during the hold: the hold begins again, so the win goes later, never sooner, and is paid', async () => {
    const server = new FakeServer();
    const storage = memStorage();
    const sched = makeScheduler();
    const a = rig({ server, storage, sched });
    record(a, { holdMs: FLOOR });
    await a.sync.flush();
    await go(a, 40_000);
    a.sync.stop();
    const b = rig({ server, storage, sched });
    await b.sync.flush();
    await go(b, FLOOR + HOLD_MARGIN_MS - 1000);
    expect(sent(b)).toEqual(['start']);
    await go(b, 1000);
    expect(sent(b)).toEqual(['start', 'win']);
    expect(paid(b)).toBe(10);
  });
});

describe('who is signed in is read again before a late start or a held win goes', () => {
  const other = (r: Rig): void => {
    r.client.me = () => Promise.resolve({ kind: 'signedIn', publicId: 'someone-else' } as never);
  };
  it('another member signed in before the start could go: neither it, nor the campaign, nor the win is sent as theirs', async () => {
    const r = rig();
    await r.sync.flush();
    r.server.failWith.set(START, 0);
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    r.server.failWith.delete(START);
    const before = all(r).length;
    other(r);
    await go(r, 300_000);
    expect(all(r).length).toBe(before);
    expect(r.store.sync.ops().map((x) => x.kind)).toEqual(['mission.start', 'campaign', 'victory']);
  });
  it('another member signed in during the hold: the win stays queued', async () => {
    const r = rig();
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    other(r);
    await go(r, 300_000);
    expect(all(r)).toEqual(['start', 'campaign']);
    expect(r.store.sync.ops().map((x) => x.kind)).toEqual(['victory']);
  });
  it('signed out when the win is queued: nothing goes and nothing is dropped; the same member signs in, the page boots, and the win is paid', async () => {
    const r = rig();
    r.server.signedIn = false;
    r.client.me = () => Promise.resolve({ kind: 'signedOut' });
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    await go(r, 300_000);
    expect(paid(r)).toBe(0);
    expect(r.server.starts.size).toBe(0);
    expect(readOutbox(r.storage, 'T1').map((x) => x.kind)).toEqual(['mission.start', 'campaign', 'victory']);
    r.sync.stop();
    r.server.signedIn = true;
    const again = rig({ server: r.server, storage: r.storage, sched: r.sched });
    await again.sync.flush();
    await go(again, FLOOR + HOLD_MARGIN_MS);
    expect(paid(again)).toBe(10);
    expect(again.store.outboxSize()).toBe(0);
  });
  it('"New campaign" does not go on waiting when the browser refuses the queue\'s lock', async () => {
    let refuse = false;
    const locks = { request: (_n: string, cb: () => Promise<unknown>) => (refuse ? Promise.reject(new Error('no lock')) : cb()) } as unknown as LockManager;
    const r = rig({ locks });
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    refuse = true;
    let over = false;
    void r.sync.creditNewCampaign().then(() => (over = true), () => (over = true));
    await r.sched.advance(1000);
    for (let i = 0; i < 20; i++) await tick();
    expect(over).toBe(true);
  });
  it('no answer to that question is no refusal: it is asked again, and the win is then paid', async () => {
    const r = rig();
    record(r, { holdMs: FLOOR });
    await r.sync.flush();
    const me = r.client.me;
    r.client.me = () => Promise.resolve({ kind: 'off' });
    await go(r, FLOOR + HOLD_MARGIN_MS + 20_000);
    expect(sent(r)).toEqual(['start']);
    r.client.me = me;
    await go(r, 60_000);
    expect(sent(r)).toEqual(['start', 'win']);
    expect(paid(r)).toBe(10);
  });
});

describe('two tabs', () => {
  it('a tab that dies with its start and win queued: the other adopts both in order, holds, and the win is paid', async () => {
    const server = new FakeServer();
    const storage = memStorage();
    const sched = makeScheduler();
    const locks = sharedLocks();
    const dead = rig({ server, storage, sched, locks, tabId: 'T2' });
    server.failWith.set(START, 0);
    record(dead, { holdMs: FLOOR });
    await dead.sync.flush();
    dead.sync.stop(); // no more heartbeats
    server.failWith.delete(START);
    const live = rig({ server, storage, sched, locks, tabId: 'T1' });
    await go(live, 61_000);
    live.store.writeLedger({ 'campaign.slots_issued': 5 }); // any write wakes the loop, which then finds the orphan
    await go(live, 3000 + FLOOR + HOLD_MARGIN_MS);
    expect(sent(live)).toEqual(['start', 'start', 'win']);
    expect(server.starts.get(START)?.used).toBe(true);
    expect(paid(live)).toBe(10);
  });

  it('two live tabs, each with its own start and win: each win follows its own start by a hold, and both are paid', async () => {
    const server = new FakeServer();
    const storage = memStorage();
    const sched = makeScheduler();
    const locks = sharedLocks();
    const a = rig({ server, storage, sched, locks, tabId: 'T1' });
    const b = rig({ server, storage, sched, locks, tabId: 'T2' });
    a.store.sync.setOps([startOp('start-a'), winOp('win-a', { start: 'start-a', holdMs: FLOOR })]);
    b.store.sync.setOps([startOp('start-b'), winOp('win-b', { start: 'start-b', holdMs: FLOOR })]);
    await Promise.all([a.sync.flush(), b.sync.flush()]);
    for (let s = 0; s < 52; s++) {
      await sched.advance(1000);
      await Promise.all([a.sync.idle(), b.sync.idle()]);
    }
    const order = server.calls.filter((c) => c.opId !== undefined).map((c) => c.opId);
    expect([...order].sort()).toEqual(['start-a', 'start-b', 'win-a', 'win-b']);
    expect(order.indexOf('start-a')).toBeLessThan(order.indexOf('win-a'));
    expect(order.indexOf('start-b')).toBeLessThan(order.indexOf('win-b'));
    expect(server.wallet.free).toBe(20);
  });
});

describe('the debrief\'s coin line for a win behind a late start: only the words it already had', () => {
  it('opens provisional, says will sync while the win is held, and is corrected to the server\'s figure when it is paid', async () => {
    const r = rig();
    record(r, { holdMs: FLOOR });
    const opId = (r.store.sync.ops().find((x) => x.kind === 'victory') as { opId: string }).opId;
    const line = r.flow.coinLine(opId, { coins: 120, balance: 5120, phase: 'provisional' });
    const seen: string[] = [];
    line.subscribe((s) => seen.push(`${s.phase}:${s.coins}`));
    await r.sync.flush();
    for (let i = 0; i < 8; i++) await tick();
    expect(seen).toEqual(['willSync:120']);
    await go(r, FLOOR + HOLD_MARGIN_MS);
    for (let i = 0; i < 8; i++) await tick();
    expect(seen).toEqual(['willSync:120', 'saved:10']);
  });
});

describe('a queue stored by an older build', () => {
  it('a win stored with no hold is sent as it always was, and its bytes are unchanged by a read', async () => {
    const storage = memStorage();
    const old = JSON.stringify({ publicId: 'pub1', ops: [{ kind: 'victory', opId: 'W', missionId: M, stars: 2, start: 'n', campaign: null }] });
    storage.setItem(outboxKey('T1'), old);
    expect(readOutbox(storage, 'T1')).toEqual([{ kind: 'victory', opId: 'W', missionId: M, stars: 2, start: 'n', campaign: null }]);
    expect(storage.map.get(outboxKey('T1'))).toBe(old);
    const r = rig({ storage });
    await r.sync.flush();
    expect(sent(r)).toEqual(['win']);
  });

  it('a stored start with no mission is dropped on the read, like any entry that does not parse; a whole one is kept', () => {
    const storage = memStorage();
    storage.setItem(outboxKey('T1'), JSON.stringify({ publicId: 'pub1', ops: [{ kind: 'mission.start', opId: 'a' }, { kind: 'mission.start', opId: 'b', missionId: M }, { kind: 'mission.start', missionId: M }] }));
    expect(readOutbox(storage, 'T1')).toEqual([{ kind: 'mission.start', opId: 'b', missionId: M }]);
  });
});
