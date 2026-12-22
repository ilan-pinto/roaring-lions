// @vitest-environment jsdom
/**
 * GH-2516: every account API call has a deadline. A request the server accepts and never answers used to keep sync's
 * drain() inside the `lions.account.flush` Web Lock for good, so every barrier call, a coin or credit Buy and signOut's
 * logout queued behind it. A timed-out call is the network failure every caller already handles.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountLedgerStore } from './account-store';
import { ACCOUNT_CALL_DEADLINE_MS, createAccountClient } from './client';
import { emptyAccount } from '@lions/economy';
import { cacheOf, confirmedState, memStorage, opIds, world } from './fixtures';
import { startSync } from './sync';
import { makeScheduler, sharedLocks } from './sync-kit';

/** A fetch the server accepted and never answers: it settles only if the caller aborts it. */
function hangingFetch(): { fetch: typeof fetch; calls: number; aborted: number } {
  const r = { calls: 0, aborted: 0, fetch: undefined as unknown as typeof fetch };
  r.fetch = ((_u: RequestInfo | URL, init?: RequestInit) => {
    r.calls++;
    return new Promise<Response>((_res, rej) => {
      init?.signal?.addEventListener('abort', () => {
        r.aborted++;
        rej(new DOMException('aborted', 'AbortError'));
      });
    });
  }) as typeof fetch;
  return r;
}
/** A fetch that ignores the signal altogether: the deadline must still settle the call. */
const deafFetch = (() => new Promise<Response>(() => undefined)) as unknown as typeof fetch;

const NEVER = 'never settled' as const;
/** `p`'s value, or NEVER when it has not settled after `ms` of fake time. */
async function within<T>(p: Promise<T>, ms: number): Promise<T | typeof NEVER> {
  let out: T | typeof NEVER = NEVER;
  void p.then((v) => {
    out = v;
  });
  await vi.advanceTimersByTimeAsync(ms);
  return out;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('GH-2516: an account call has a deadline', () => {
  it('the deadline is 10 s', () => {
    expect(ACCOUNT_CALL_DEADLINE_MS).toBe(10_000);
  });

  it('state(), spend and logout each resolve to the network result at the deadline, and not a moment before', async () => {
    for (const f of [hangingFetch().fetch, deafFetch]) {
      const c = createAccountClient({ enabled: true, fetch: f, newOpId: () => 'op' });
      const state = c.state();
      const spend = c.spend({ item: 'unit', unitId: 'u' });
      const logout = c.logout();
      expect(await within(state, 9_999)).toBe(NEVER);
      expect(await within(state, 1)).toEqual({ ok: false, status: 0, body: { error: 'network' } });
      expect(await within(spend, 0)).toEqual({ ok: false, status: 0, body: { error: 'network' } });
      expect(await within(logout, 0)).toEqual({ error: 'network', status: 0 });
    }
  });

  it('a body over 32 KiB stretches the deadline a second per whole 32 KiB (a 1 MiB claim must still land on a slow uplink)', async () => {
    const c = createAccountClient({ enabled: true, fetch: hangingFetch().fetch, newOpId: () => 'op' });
    // About 100 000 bytes of JSON: three whole 32 768-byte steps, so 13 s.
    const big = c.putCampaign({ kind: 'campaign', opId: 'c1', campaign: { ledger: { pad: 'x'.repeat(100_000) }, brigade: emptyAccount(), tutorialDone: false } }, 3);
    expect(await within(big, 12_999)).toBe(NEVER);
    expect(await within(big, 1)).toEqual({ ok: false, status: 0, body: { error: 'network' } });
  });

  it('an answer whose headers land in time is never cut while its body is read, even past the deadline', async () => {
    const f = ((_u: RequestInfo | URL, init?: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(ctl) {
          init?.signal?.addEventListener('abort', () => ctl.error(new DOMException('aborted', 'AbortError')));
          setTimeout(() => {
            ctl.enqueue(new TextEncoder().encode(JSON.stringify({ at: 9 })));
            ctl.close();
          }, 20_000);
        },
      });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } }));
    }) as typeof fetch;
    const c = createAccountClient({ enabled: true, fetch: f, newOpId: () => 'op' });
    expect(await within(c.state(), 20_000)).toEqual({ ok: true, status: 200, body: { at: 9 } });
  });

  it('a timed-out request is aborted, so the browser drops it', async () => {
    const h = hangingFetch();
    const c = createAccountClient({ enabled: true, fetch: h.fetch, newOpId: () => 'op' });
    await within(c.me(), 10_000);
    expect(h.calls).toBe(1);
    expect(h.aborted).toBe(1);
  });

  it('an answer inside the deadline is untouched, and no timer outlives the call', async () => {
    const c = createAccountClient({ enabled: true, fetch: (async () => Response.json({ ok: true, at: 7 })) as unknown as typeof fetch, newOpId: () => 'op' });
    expect(await within(c.spend({ item: 'unit', unitId: 'u' }), 0)).toEqual({ ok: true, status: 200, body: { ok: true, at: 7 } });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a drain holding the flush lock releases it at the deadline, so the next holder runs', async () => {
    const storage = memStorage();
    const sched = makeScheduler();
    const locks = sharedLocks();
    const client = createAccountClient({ enabled: true, fetch: hangingFetch().fetch, newOpId: () => 'op' });
    const store = accountLedgerStore({ storage, cache: cacheOf(confirmedState()), world, onChange: () => undefined, newOpId: opIds(), tabId: 'T1' });
    const sync = startSync({ store, client, storage, locks, now: sched.now, schedule: sched.schedule });
    store.writeLedger({ 'campaign.slots_issued': 1 }); // a queued campaign op: the drain sends it and the request hangs
    const flushing = sync.flush();
    let next = false;
    const behind = locks.request('lions.account.flush', async () => {
      next = true;
    });
    expect(await within(behind, ACCOUNT_CALL_DEADLINE_MS - 1)).toBe(NEVER);
    expect(next).toBe(false);
    await within(behind, 1);
    expect(next).toBe(true);
    expect(await within(flushing, 0)).toBeUndefined();
    sync.stop();
  });
});
