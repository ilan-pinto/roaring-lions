/**
 * A write the server refused for the day: the queue sends nothing until the answer's `retry-after` is up, where it used to
 * ask again every minute. Every time here is a literal, on a stepped clock; the fake server counts the requests.
 */
import { describe, expect, it } from 'vitest';
import { emptyAccount } from '@lions/economy';
import type { CampaignBody } from '@lions/economy';
import { accountLedgerStore } from './account-store';
import { cacheOf, memStorage, opIds, slotOf, world } from './fixtures';
import { readHeld } from './local-held';
import type { OutboxOp } from './outbox';
import { startSync, REST_LOOK_MS, REST_MAX_MS, REST_SPREAD_MS, type SyncHandle } from './sync';
import { clientFor, FakeServer, makeScheduler, sharedLocks, type Sched } from './sync-kit';

const body = (n: number): CampaignBody => ({ ledger: { 'campaign.slots_issued': n }, brigade: emptyAccount(), tutorialDone: false });
const camp = (id: string, n: number): OutboxOp => ({ kind: 'campaign', opId: id, campaign: body(n) });
const put = (id: string, slotId = 's1'): OutboxOp => ({ kind: 'slot.put', opId: id, slotId, slot: slotOf(slotId), origin: 'player' });
const HOUR = 3_600_000;

function rig(o: Partial<{ server: FakeServer; storage: ReturnType<typeof memStorage>; sched: Sched; tabId: string; locks: LockManager; spread: number }> = {}) {
  const server = o.server ?? new FakeServer();
  const storage = o.storage ?? memStorage();
  const sched = o.sched ?? makeScheduler();
  // eslint-disable-next-line prefer-const -- the store's onChange closes over the sync that is built after it
  let sync: SyncHandle | undefined;
  const store = accountLedgerStore({ storage, cache: cacheOf(server.snapshot()), world, onChange: () => sync?.kick(), newOpId: opIds(), tabId: o.tabId ?? 'T1' });
  sync = startSync({ store, client: clientFor(server), storage, locks: o.locks, now: sched.now, schedule: sched.schedule, spread: () => o.spread ?? 0 });
  return { server, storage, sched, store, sync };
}
/** Step the clock in looks of five minutes for `ms` in all, letting every flush finish. */
async function pass(r: ReturnType<typeof rig>, ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= REST_LOOK_MS) {
    await r.sched.advance(Math.min(left, REST_LOOK_MS));
    await r.sync.idle();
  }
}
const writes = (r: ReturnType<typeof rig>): number => r.server.calls.filter((c) => c.opId !== undefined).length;

describe('the queue rests after a write is refused for the day', () => {
  it('refused with three hours to go: one request, none for three hours, then the write is sent and taken', async () => {
    const r = rig();
    r.server.dayFull = 3 * 3600;
    r.store.sync.setOps([camp('X', 1), put('Y')]);
    await r.sync.flush();
    expect(writes(r)).toBe(1);
    await pass(r, 3 * HOUR - 1000);
    expect(writes(r)).toBe(1);
    expect(r.store.outboxSize()).toBe(2);
    r.server.dayFull = null; // the next UTC day
    await pass(r, 1000);
    expect(r.server.calls.filter((c) => c.opId !== undefined).map((c) => c.opId)).toEqual(['X', 'X', 'Y']);
    expect(r.store.outboxSize()).toBe(0);
    expect(readHeld(r.storage)).toEqual([]);
  });

  it('the old way, for the same three hours: a refusal that does not say when is asked again every minute', async () => {
    const r = rig();
    r.server.failWith.set('X', 429);
    r.store.sync.setOps([camp('X', 1)]);
    await r.sync.flush();
    for (let s = 0; s < 3 * 3600; s++) {
      await r.sched.advance(1000);
      await r.sync.idle();
    }
    // 2, 4, 8, 16 and 32 s, then one a minute: 184 requests where the rest above made 1.
    expect(writes(r)).toBe(184);
    expect(readHeld(r.storage)).toEqual([]);
  });

  it('while it rests the queue is looked at every five minutes and nothing else: no timer is set for longer', async () => {
    const r = rig();
    r.server.dayFull = 20 * 60;
    r.store.sync.setOps([camp('X', 1)]);
    await r.sync.flush();
    await pass(r, 20 * 60_000 - 1);
    expect(r.sched.delays.filter((d) => d !== 10_000)).toEqual([300_000, 300_000, 300_000, 300_000]);
    expect(writes(r)).toBe(1);
  });

  it('a kick, a flush and a new write during the rest send nothing; the new write goes up behind the first when it ends', async () => {
    const r = rig();
    r.server.dayFull = 3600;
    r.store.sync.setOps([camp('X', 1)]);
    await r.sync.flush();
    r.store.sync.setOps([...r.store.sync.ops(), put('Y')]);
    r.sync.kick();
    await r.sync.flush();
    await r.sync.flush();
    await pass(r, 30 * 60_000);
    expect(writes(r)).toBe(1);
    r.server.dayFull = null;
    await pass(r, 30 * 60_000);
    expect(r.server.calls.filter((c) => c.opId !== undefined).map((c) => c.opId)).toEqual(['X', 'X', 'Y']);
  });

  it('a refusal for the day is no strike: after a rest the op is still there, never filed as refused', async () => {
    const r = rig();
    r.server.dayFull = 60;
    r.store.sync.setOps([camp('X', 1)]);
    await r.sync.flush();
    for (let i = 0; i < 8; i++) await pass(r, 61_000); // told again each time: eight rests
    expect(writes(r)).toBe(9);
    expect(readHeld(r.storage)).toEqual([]);
    expect(r.store.outboxSize()).toBe(1);
  });

  it('after the rest the backoff starts where it was, at 2 s, not at a minute', async () => {
    const r = rig();
    r.server.dayFull = 600;
    r.store.sync.setOps([camp('X', 1)]);
    await r.sync.flush();
    r.server.dayFull = null;
    r.server.failWith.set('X', 503);
    await pass(r, 600_000);
    await r.sched.advance(2000);
    await r.sync.idle();
    expect(r.sched.delays.filter((d) => d !== 10_000)).toEqual([300_000, 300_000, 2000, 4000]);
  });

  it('the longest rest is a day, whatever the answer says', async () => {
    const r = rig();
    r.server.dayFull = 999_999_999;
    r.store.sync.setOps([camp('X', 1)]);
    await r.sync.flush();
    r.server.dayFull = null;
    await pass(r, REST_MAX_MS - REST_LOOK_MS);
    expect(writes(r)).toBe(1);
    await pass(r, REST_LOOK_MS);
    expect(writes(r)).toBe(2);
  });

  it('a clock set back does not stretch the rest: an end further off than a day and the spread is no rest', async () => {
    const r = rig();
    r.server.dayFull = 3600;
    r.store.sync.setOps([camp('X', 1)]);
    await r.sync.flush();
    r.server.dayFull = null;
    r.sched.setNow(r.sched.now() - 2 * REST_MAX_MS); // the device's clock goes back two days
    await r.sync.flush(); // the next look (a real timer runs on, whatever the wall clock says)
    expect(writes(r)).toBe(2);
    expect(r.store.outboxSize()).toBe(0);
  });

  it('a loop that was never refused is not resting, whatever its clock reads: before 1970 included', async () => {
    const r = rig({ sched: makeScheduler(-5_000_000) });
    r.store.sync.setOps([camp('X', 1)]);
    await r.sync.flush();
    expect(writes(r)).toBe(1);
    expect(r.store.outboxSize()).toBe(0);
  });

  it('a clock set forward ends the rest at the next look', async () => {
    const r = rig();
    r.server.dayFull = 6 * 3600;
    r.store.sync.setOps([camp('X', 1)]);
    await r.sync.flush();
    r.server.dayFull = null;
    r.sched.setNow(r.sched.now() + 7 * HOUR);
    await r.sync.flush();
    expect(writes(r)).toBe(2);
  });

  it('each loop adds its own part of five minutes, so tabs told the same second do not come back in the same second', async () => {
    const at = async (spread: number): Promise<number> => {
      const r = rig({ spread });
      r.server.dayFull = 600;
      r.store.sync.setOps([camp('X', 1)]);
      await r.sync.flush();
      r.server.dayFull = null;
      const t0 = r.sched.now();
      for (let i = 0; i < 1000 && writes(r) < 2; i++) {
        await r.sched.advance(1000);
        await r.sync.idle();
      }
      return r.sched.now() - t0;
    };
    expect(await at(0)).toBe(600_000);
    expect(await at(0.5)).toBe(600_000 + REST_SPREAD_MS / 2);
    expect(await at(1)).toBe(600_000 + REST_SPREAD_MS);
    expect(await at(7)).toBe(600_000 + REST_SPREAD_MS); // a place outside 0 to 1 is held to it
  });

  it("the per-minute limit's 429, which says nothing of when, backs off as it always did", async () => {
    const r = rig();
    r.server.failWith.set('X', 429);
    r.store.sync.setOps([camp('X', 1)]);
    await r.sync.flush();
    for (let i = 0; i < 3; i++) {
      await r.sched.advance(60_000);
      await r.sync.idle();
    }
    expect(r.sched.delays.filter((d) => d !== 10_000)).toEqual([2000, 4000, 8000, 16000]);
  });

  it('a write the server answered before the day filled is replayed, not refused: its lost answer is collected during a full day', async () => {
    const r = rig();
    r.server.loseResponse.add('X');
    r.store.sync.setOps([camp('X', 1)]);
    await r.sync.flush(); // applied on the server; the answer is lost
    r.server.dayFull = 3600;
    await r.sched.advance(2000);
    await r.sync.idle();
    expect(r.store.outboxSize()).toBe(0);
    expect(writes(r)).toBe(2);
  });

  it('two tabs, one refused: the other finds out with one request of its own, and both come back after the rest', async () => {
    const server = new FakeServer();
    const storage = memStorage();
    const sched = makeScheduler();
    const locks = sharedLocks();
    const a = rig({ server, storage, sched, locks, tabId: 'T1' });
    const b = rig({ server, storage, sched, locks, tabId: 'T2' });
    server.dayFull = 3600;
    a.store.sync.setOps([put('A')]);
    b.store.sync.setOps([put('B', 's2')]);
    await Promise.all([a.sync.flush(), b.sync.flush()]);
    for (let left = 3_590_000; left > 0; left -= 10_000) {
      await sched.advance(10_000); // both tabs keep their heartbeats, so neither is adopted
      await Promise.all([a.sync.idle(), b.sync.idle()]);
    }
    expect(server.calls.filter((c) => c.opId !== undefined).map((c) => c.opId).sort()).toEqual(['A', 'B']);
    server.dayFull = null;
    await sched.advance(10_000);
    await Promise.all([a.sync.idle(), b.sync.idle()]);
    expect(server.calls.filter((c) => c.opId !== undefined).map((c) => c.opId).sort()).toEqual(['A', 'A', 'B', 'B']);
    expect([a.store.outboxSize(), b.store.outboxSize()]).toEqual([0, 0]);
  });

  it('a reload forgets the rest: the new page asks once and is told again', async () => {
    const server = new FakeServer();
    const storage = memStorage();
    const sched = makeScheduler();
    const a = rig({ server, storage, sched });
    server.dayFull = 3600;
    a.store.sync.setOps([camp('X', 1)]);
    await a.sync.flush();
    a.sync.stop();
    const b = rig({ server, storage, sched });
    await b.sync.flush();
    await pass(b, 30 * 60_000);
    expect(writes(b)).toBe(2);
    expect(b.store.outboxSize()).toBe(1);
  });
});
