/**
 * GH-3385: a write waiting on the retry timer goes when the connection returns, in that try's place. The fake server counts
 * the requests; a network failure is its status 0, and every time here is a literal on a stepped clock.
 */
import { describe, expect, it } from 'vitest';
import { emptyAccount } from '@lions/economy';
import type { CampaignBody } from '@lions/economy';
import { accountLedgerStore } from './account-store';
import { writeBinding } from './binding';
import type { MeResult } from './client';
import { cacheOf, memStorage, opIds, world } from './fixtures';
import type { OutboxOp } from './outbox';
import { startSync, type SyncHandle } from './sync';
import { clientFor, FakeServer, makeScheduler } from './sync-kit';

const body = (n: number): CampaignBody => ({ ledger: { 'campaign.slots_issued': n }, brigade: emptyAccount(), tutorialDone: false });
const camp = (id: string, n: number): OutboxOp => ({ kind: 'campaign', opId: id, campaign: body(n) });
/** The heartbeat, which is no retry. */
const BEAT = 10_000;

function rig(me?: () => MeResult) {
  const server = new FakeServer();
  const storage = memStorage();
  const sched = makeScheduler();
  // eslint-disable-next-line prefer-const -- the store's onChange closes over the sync that is built after it
  let sync: SyncHandle | undefined;
  const store = accountLedgerStore({ storage, cache: cacheOf(server.snapshot()), world, onChange: () => sync?.kick(), newOpId: opIds(), tabId: 'T1' });
  sync = startSync({ store, client: clientFor(server, me === undefined ? {} : { me }), storage, now: sched.now, schedule: sched.schedule, spread: () => 0 });
  return { server, storage, sched, store, sync };
}
type R = ReturnType<typeof rig>;
const writes = (r: R): number => r.server.calls.filter((c) => c.opId !== undefined).length;
const retries = (r: R): number[] => r.sched.delays.filter((d) => d !== BEAT);
async function after(r: R, ms: number): Promise<void> {
  await r.sched.advance(ms);
  await r.sync.idle();
}
async function back(r: R): Promise<void> {
  r.sync.connectionBack();
  await r.sync.idle();
}
/** One write, queued with no connection, after five failed tries: the sixth is 60 s away. */
async function waiting(): Promise<R> {
  const r = rig();
  r.server.failWith.set('X', 0);
  r.store.sync.setOps([camp('X', 1)]);
  await r.sync.flush();
  for (const s of [2, 4, 8, 16]) await after(r, s * 1000);
  expect(retries(r)).toEqual([2000, 4000, 8000, 16000, 32000]);
  await after(r, 32_000);
  expect(retries(r).at(-1)).toBe(60_000);
  expect(writes(r)).toBe(6);
  return r;
}

describe('a waiting write and the connection returning (GH-3385)', () => {
  it('goes at once, with no time passing', async () => {
    const r = await waiting();
    r.server.failWith.delete('X');
    await back(r);
    expect(writes(r)).toBe(7);
    expect(r.store.outboxSize()).toBe(0);
  });

  it('takes the waiting try\'s place: one request, then the next step of the backoff, and nothing at the old time', async () => {
    const r = await waiting();
    await back(r); // the connection said it was back, and was not
    expect(writes(r)).toBe(7);
    expect(retries(r).at(-1)).toBe(60_000);
    await after(r, 59_999);
    expect(writes(r)).toBe(7); // the replaced timer does not fire as well
    await after(r, 1);
    expect(writes(r)).toBe(8);
  });

  it('a connection that flaps sends one early try until the timed one has run', async () => {
    const r = await waiting();
    for (let i = 0; i < 20; i++) await back(r);
    expect(writes(r)).toBe(7);
    await after(r, 60_000);
    expect(writes(r)).toBe(8);
    for (let i = 0; i < 20; i++) await back(r);
    expect(writes(r)).toBe(9);
  });

  it('an answered write gives the next wait its early try back', async () => {
    const r = await waiting();
    r.server.failWith.delete('X');
    await back(r); // the early try is answered: no timed one runs
    expect(r.store.outboxSize()).toBe(0);
    r.server.failWith.set('Y', 0);
    r.store.sync.setOps([camp('Y', 2)]);
    await r.sync.flush();
    const before = writes(r);
    await back(r);
    expect(writes(r)).toBe(before + 1);
  });

  it('sends nothing during a day\'s rest', async () => {
    const r = rig();
    r.server.dayFull = 3600;
    r.store.sync.setOps([camp('X', 1)]);
    await r.sync.flush();
    await back(r);
    expect(writes(r)).toBe(1);
  });

  it('a loop that has not heard who is signed in asks only when a write is waiting', async () => {
    let asked = 0;
    const r = rig(() => {
      asked++;
      return { kind: 'off' }; // no answer: the loop stays unverified, with a retry waiting
    });
    writeBinding(r.storage, { version: 1, publicId: 'pub1', claimedAt: 5 });
    await r.sync.flush();
    expect(asked).toBe(1);
    await back(r);
    expect(asked).toBe(1); // nothing is queued
    r.store.sync.setOps([camp('X', 1)]);
    await back(r);
    expect(asked).toBe(2);
  });

  it('a stopped loop sends nothing', async () => {
    const r = await waiting();
    r.sync.stop();
    await back(r);
    expect(writes(r)).toBe(6);
  });
});
