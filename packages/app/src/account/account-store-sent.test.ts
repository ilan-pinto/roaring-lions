// @vitest-environment jsdom
/**
 * GH-2525: the account store's `sent` op ids used to grow for the life of a signed-in tab: markSent added every op id the
 * sync loop sent and nothing ever deleted one. An id now leaves the set when its op leaves the queue (acknowledged,
 * dropped, failed for good), so the set holds at most this tab's outbox. coalesce answers as before for every queue.
 */
import { describe, expect, it } from 'vitest';
import { emptyAccount } from '@lions/economy';
import type { CampaignBody } from '@lions/economy';
import { accountLedgerStore } from './account-store';
import { cacheOf, confirmedState, memStorage, opIds, world } from './fixtures';
import type { OutboxOp } from './outbox';
import { startSync } from './sync';
import { clientFor, FakeServer, makeScheduler, tick } from './sync-kit';

const MARK = 'campaign.slots_issued';
const body = (n: number): CampaignBody => ({ ledger: { [MARK]: n }, brigade: emptyAccount(), tutorialDone: false });

function rig() {
  const server = new FakeServer();
  const storage = memStorage();
  const sched = makeScheduler();
  const store = accountLedgerStore({ storage, cache: cacheOf(server.snapshot()), world, onChange: () => undefined, newOpId: opIds(), tabId: 'T1' });
  const sync = startSync({ store, client: clientFor(server), storage, now: sched.now, schedule: sched.schedule });
  return { server, store, sync };
}

describe('GH-2525: the sent op ids hold at most this tab\'s queue', () => {
  it('send and acknowledge 40 ops: the set is back to 0, and so is the queue', async () => {
    const r = rig();
    for (let n = 1; n <= 40; n++) {
      r.store.writeLedger({ [MARK]: n });
      await r.sync.flush();
      await tick();
    }
    expect(r.server.calls.filter((c) => c.name === 'PUT campaign')).toHaveLength(40);
    expect(r.store.outboxSize()).toBe(0);
    expect(r.store.sync.sentSize()).toBe(0);
    r.sync.stop();
  });

  it('an op that fails for good leaves the set with the queue', async () => {
    const r = rig();
    r.store.writeLedger({ [MARK]: 1 });
    const id = r.store.sync.ops()[0]?.opId ?? '';
    r.server.failWith.set(id, 400); // a refusal that is not transient: the op is dropped
    await r.sync.flush();
    await tick();
    expect(r.store.outboxSize()).toBe(0);
    expect(r.store.sync.sentSize()).toBe(0);
    r.sync.stop();
  });

  it('a queued, sent, unacknowledged campaign op is still never coalesced over, also after the queue is rewritten around it', () => {
    const store = accountLedgerStore({ storage: memStorage(), cache: cacheOf(confirmedState()), world, onChange: () => undefined, newOpId: opIds(), tabId: 'T1' });
    store.writeLedger({ [MARK]: 1 });
    const a = store.sync.ops()[0] as OutboxOp;
    store.sync.markSent(a.opId);
    expect(store.sync.sentSize()).toBe(1);
    // A rewrite that keeps the op (an adoption appends, a conflict reorders) keeps it sent.
    const other: OutboxOp = { kind: 'credits.settle', opId: 'x1' };
    store.sync.setOps([other, a]);
    store.sync.setOps([a]);
    expect(store.sync.sentSize()).toBe(1);
    store.writeLedger({ [MARK]: 2 });
    expect(store.sync.ops().map((o) => o.opId)).toEqual([a.opId, store.sync.ops()[1]?.opId]);
    expect(store.sync.ops()).toHaveLength(2); // not coalesced over the op in flight
    // An unsent campaign op still coalesces: only the newest of the two unsent ones stays.
    store.writeLedger({ [MARK]: 3 });
    expect(store.sync.ops()).toHaveLength(2);
    expect(store.sync.ops()[1]?.kind === 'campaign' ? store.sync.ops()[1] : null).toMatchObject({ campaign: body(3) });
    // The ack: the op leaves the queue, and its id leaves the set.
    store.sync.setOps(store.sync.ops().filter((o) => o.opId !== a.opId));
    expect(store.sync.sentSize()).toBe(0);
  });
});
