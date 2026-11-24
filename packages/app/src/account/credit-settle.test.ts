/**
 * GH-1680 C10, the claim split, on the client: the claim no longer seeds the member's server-held credits, and its answer's
 * `state.credits: null` (the flag open, no row yet) is the marker. The sync loop answers it with ONE `credits.settle` outbox
 * op per loop, and the row it answers lands in the cache. Closed (`credits` absent) or with nothing to migrate (no campaign)
 * nothing is queued; a 404 (closed since) drops the op and re-reads the state.
 */
import { describe, expect, it } from 'vitest';
import type { CreditsView, ServerState } from '@lions/economy';
import { accountLedgerStore } from './account-store';
import { cacheOf, memStorage, opIds, world } from './fixtures';
import { readOutbox } from './outbox';
import { startSync, FLUSH_DEBOUNCE_MS } from './sync';
import { clientFor, FakeServer, makeScheduler, tick } from './sync-kit';

const ROW: CreditsView = { balance: 310, earned_total: 310, paid: {}, campaign_paid: {}, unlocks: [], upgrades: {}, picks: {}, legacy: {}, revision: 1 };

function rig(server: FakeServer, cacheFrom?: ServerState) {
  const storage = memStorage();
  const sched = makeScheduler();
  const cache = cacheOf(cacheFrom ?? server.snapshot());
  // eslint-disable-next-line prefer-const -- the store's onChange closes over the sync that is built after it
  let sync: ReturnType<typeof startSync> | undefined;
  const store = accountLedgerStore({ storage, cache, world, onChange: () => sync?.kick(), newOpId: opIds(), tabId: 'T1' });
  sync = startSync({ store, client: clientFor(server), storage, now: sched.now, schedule: sched.schedule });
  return { storage, sched, cache, store, sync };
}
async function settled(r: ReturnType<typeof rig>): Promise<void> {
  await r.sync.refresh();
  await r.sched.advance(FLUSH_DEBOUNCE_MS);
  await r.sync.idle();
  await tick();
}

describe('the claim marker answered by credits/settle (GH-1680 C10)', () => {
  it('credits null beside a campaign: one settle op is queued and sent, and the row lands in the cache', async () => {
    const server = new FakeServer();
    server.credits = null;
    server.seedsTo = ROW;
    const r = rig(server);
    await settled(r);
    expect(server.count('POST credits/settle').length).toBe(1);
    expect(r.cache.confirmed.credits).toEqual(ROW);
    expect(readOutbox(r.storage, 'T1')).toEqual([]);
    // Once per loop: later refreshes (the row is there now) queue nothing more.
    await settled(r);
    expect(server.count('POST credits/settle').length).toBe(1);
  });

  it('once per loop even when the server seeds nothing (credits stays null): no settle storm', async () => {
    const server = new FakeServer();
    server.credits = null;
    server.seedsTo = null;
    const r = rig(server);
    await settled(r);
    await settled(r);
    await settled(r);
    expect(server.count('POST credits/settle').length).toBe(1);
    expect(r.cache.confirmed.credits).toBeNull();
  });

  it('the flag closed (credits absent), a row already held, or no campaign to migrate: nothing is queued', async () => {
    for (const set of [(s: FakeServer) => void s, (s: FakeServer) => (s.credits = ROW), (s: FakeServer) => ((s.credits = null), (s.campaign = null))]) {
      const server = new FakeServer();
      set(server);
      const r = rig(server);
      await settled(r);
      expect(server.count('POST credits/settle').length).toBe(0);
    }
  });

  it('a 404 (the flag closed since the state that queued it) drops the op and re-reads the state, which drops credits', async () => {
    const server = new FakeServer();
    server.credits = null;
    server.settleStatus = 404;
    const r = rig(server);
    const states = (): number => server.count('GET state').length;
    await r.sync.refresh();
    const before = states();
    server.credits = undefined;
    await r.sched.advance(FLUSH_DEBOUNCE_MS);
    await r.sync.idle();
    await tick();
    expect(server.count('POST credits/settle').length).toBe(1);
    expect(readOutbox(r.storage, 'T1')).toEqual([]);
    expect(states()).toBeGreaterThan(before);
    expect(r.cache.confirmed.credits).toBeUndefined();
  });
});
