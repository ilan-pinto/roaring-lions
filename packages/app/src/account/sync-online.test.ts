/**
 * GH-3385: a write that waits because nothing answered goes out when the connection returns, where it used to wait out a backoff
 * of up to a minute. It is the waiting retry sent early, never one more. Every time here is a literal, on a stepped clock; the
 * fake server counts the requests.
 */
import { describe, expect, it } from 'vitest';
import { emptyAccount } from '@lions/economy';
import { accountLedgerStore } from './account-store';
import { writeBinding } from './binding';
import type { ConnectionEvents } from './connection';
import { cacheOf, memStorage, opIds, world } from './fixtures';
import type { MeResult } from './client';
import type { OutboxOp } from './outbox';
import { startSync, type SyncHandle } from './sync';
import { clientFor, FakeServer, makeScheduler } from './sync-kit';

const camp = (id: string): OutboxOp => ({ kind: 'campaign', opId: id, campaign: { ledger: { 'campaign.slots_issued': 1 }, brigade: emptyAccount(), tutorialDone: false } });

/** A loop on a stepped clock. `hears: false` is the loop as it was before: nobody tells it that the connection came back. */
function rig(hears = true) {
  const server = new FakeServer();
  const storage = memStorage();
  writeBinding(storage, { version: 1, publicId: 'pub1' });
  const sched = makeScheduler();
  /** `me`: what `GET me` says while `on` is false: nothing at all, or the server's own error. */
  const line: { on: boolean; me: MeResult; asks: number; silent: boolean } = { on: true, me: { kind: 'off' }, asks: 0, silent: false };
  const cbs = new Set<() => void>();
  const events: ConnectionEvents = {
    addEventListener: (type, cb) => void (type === 'online' && cbs.add(cb)),
    removeEventListener: (type, cb) => void (type === 'online' && cbs.delete(cb)),
  };
  // eslint-disable-next-line prefer-const -- the store's onChange closes over the sync that is built after it
  let sync: SyncHandle | undefined;
  const store = accountLedgerStore({ storage, cache: cacheOf(server.snapshot()), world, onChange: () => sync?.kick(), newOpId: opIds(), tabId: 'T1' });
  const client = clientFor(server, { me: () => (line.asks++, line.on && !line.silent ? { kind: 'signedIn', publicId: 'pub1', displayName: 'D', showRecord: false, avatar: { kind: 'preset', id: 'crest-chevrons', chosen: false }, createdDay: 0, fresh: false, identities: [] } : line.me) });
  sync = startSync({ store, client, storage, now: sched.now, mono: sched.mono, schedule: sched.schedule, spread: () => 0, online: () => line.on, events: hears ? events : null });
  const loop = sync;
  /** Down: the server's answer to the op is a failed request, as the browser's own is. */
  const connection = (on: boolean): void => {
    line.on = on;
    if (on) server.failWith.delete('X');
    else server.failWith.set('X', 0);
    if (on) for (const cb of [...cbs]) cb();
  };
  const pass = async (s: number): Promise<void> => {
    for (let i = 0; i < s; i++) {
      await sched.advance(1000);
      await loop.idle();
    }
  };
  const sent = (): number => server.calls.filter((c) => c.opId === 'X').length;
  return { server, store, sync: loop, sched, line, cbs, connection, pass, sent };
}
type Rig = ReturnType<typeof rig>;

/** X queued and tried with the connection down, then left until the wait has grown to a minute: 0, 2, 6, 14, 30, 62 s. */
async function downForAMinute(r: Rig): Promise<void> {
  await r.sync.flush(); // the loop learns who is signed in
  r.connection(false);
  r.store.sync.setOps([camp('X')]);
  await r.sync.flush();
  await r.pass(63);
  expect(r.sent()).toBe(6);
}

describe('GH-3385: a queued write when the connection returns', () => {
  it('goes out two seconds later, where it waited for the rest of a minute', async () => {
    const old = rig(false);
    await downForAMinute(old);
    old.connection(true);
    await old.pass(58);
    expect(old.store.outboxSize()).toBe(1); // as it was: still waiting 58 s on
    await old.pass(1);
    expect(old.store.outboxSize()).toBe(0);
    expect(old.sent()).toBe(7);

    const r = rig();
    await downForAMinute(r);
    r.connection(true);
    await r.pass(1);
    expect(r.sent()).toBe(6);
    await r.pass(1);
    expect(r.sent()).toBe(7);
    expect(r.store.outboxSize()).toBe(0);
    await r.pass(300);
    expect(r.sent()).toBe(7); // the retry it stood in for is not sent as well
  });

  it('when the early one fails too, the next goes when it would have: no more requests than the old timer made', async () => {
    const at = async (r: Rig): Promise<number[]> => {
      await downForAMinute(r);
      r.connection(true);
      r.server.failWith.set('X', 0); // the browser says online, and still nothing answers
      const seen: number[] = [];
      for (let s = 1; s <= 200; s++) {
        const before = r.sent();
        await r.pass(1);
        if (r.sent() > before) seen.push(s);
      }
      return seen;
    };
    expect(await at(rig(false))).toEqual([59, 119, 179]);
    expect(await at(rig())).toEqual([2, 119, 179]);
  });

  it('a connection that comes and goes every five seconds for five minutes makes no more requests than the old timer', async () => {
    const flaps = async (r: Rig): Promise<number> => {
      await downForAMinute(r);
      for (let i = 0; i < 60; i++) {
        r.connection(true);
        r.server.failWith.set('X', 0);
        await r.pass(3);
        r.connection(false);
        await r.pass(2);
      }
      return r.sent();
    };
    const old = await flaps(rig(false));
    expect(old).toBe(11); // six before, then one a minute for five minutes
    expect(await flaps(rig())).toBeLessThanOrEqual(old);
  });

  it('gone again before the two seconds are up: nothing is sent, and the retry keeps its turn', async () => {
    const r = rig();
    await downForAMinute(r);
    r.connection(true);
    await r.pass(1);
    r.connection(false);
    await r.pass(57);
    expect(r.sent()).toBe(6);
    await r.pass(1);
    expect(r.sent()).toBe(7); // 59 s, as the old timer
  });

  it('a server that answered "later" (503) is not hurried', async () => {
    const r = rig();
    await r.sync.flush();
    r.server.failWith.set('X', 503);
    r.store.sync.setOps([camp('X')]);
    await r.sync.flush();
    await r.pass(63);
    expect(r.sent()).toBe(6);
    for (const cb of r.cbs) cb();
    await r.pass(58);
    expect(r.sent()).toBe(6);
  });

  // The device's clock can be set while a write waits (a time sync as the connection returns). It moves no timer.
  it.each([
    ['forward', 600_000],
    ['back', -900_000],
  ])('the device\'s clock set %s while it waits changes nothing', async (_name, by) => {
    const r = rig();
    await downForAMinute(r);
    r.sched.setNow(r.sched.now() + by);
    r.connection(true);
    r.server.failWith.set('X', 0);
    const seen: number[] = [];
    for (let s = 1; s <= 200; s++) {
      const before = r.sent();
      await r.pass(1);
      if (r.sent() > before) seen.push(s);
    }
    expect(seen).toEqual([2, 119, 179]);
  });

  it('the connection returns while a request is still in the air: the retry after it is not left to its full wait', async () => {
    const r = rig();
    await downForAMinute(r);
    await r.pass(58); // the next goes at 59 s, and the one after it a minute later
    let release = (): void => {};
    r.server.holds.push(new Promise((done) => (release = done)));
    await r.sched.advance(1000);
    expect(r.sent()).toBe(7);
    r.connection(true);
    r.server.failWith.set('X', 0); // this one is lost all the same
    release();
    await r.sync.idle();
    r.server.failWith.delete('X');
    await r.pass(1);
    expect(r.sent()).toBe(7);
    await r.pass(1);
    expect(r.sent()).toBe(8);
  });

  it('a loop that never learned who is signed in is hurried too; one the server answered with an error is not', async () => {
    const at = async (me: MeResult): Promise<number | null> => {
      const r = rig();
      r.line.on = false;
      r.line.me = me;
      r.store.sync.setOps([camp('X')]);
      await r.sync.flush();
      await r.pass(63);
      expect(r.sent()).toBe(0);
      r.line.on = true;
      for (const cb of [...r.cbs]) cb();
      for (let s = 1; s <= 70; s++) {
        await r.pass(1);
        if (r.sent() > 0) return s;
      }
      return null;
    };
    expect(await at({ kind: 'off' })).toBe(2);
    expect(await at({ kind: 'off', answered: true })).toBe(59);
  });

  it('a held win keeps its hold', async () => {
    const r = rig();
    await r.sync.flush();
    // The start fails first, unanswered, so the wait before the hold is one the event could have cut short.
    r.server.failWith.set('S', 0);
    r.store.recordVictory({ ledger: { 'campaign.slots_issued': 1 }, account: null, roar: null, win: { missionId: 'beit_sahwan_1_outskirts', stars: 2, ledger: {} }, start: 'S', startPending: true, holdMs: 49_000 });
    await r.sync.flush();
    await r.pass(7);
    r.server.failWith.delete('S');
    await r.sync.flush(); // 7 s before the retry was due
    const wins = (): number => r.server.calls.filter((c) => c.name === 'POST victory').length;
    expect(r.server.calls.some((c) => c.name === 'POST mission/start')).toBe(true);
    expect(wins()).toBe(0);
    const timers = r.sched.delays.length;
    for (const cb of [...r.cbs]) cb();
    expect(r.sched.delays.length).toBe(timers);
    await r.pass(45);
    expect(wins()).toBe(0);
    await r.pass(10);
    expect(wins()).toBe(1);
  });

  it('a sign-out that was refused starts the waits again from the shortest', async () => {
    const r = rig();
    await downForAMinute(r);
    r.connection(true);
    r.server.failWith.set('X', 0);
    await r.pass(2);
    expect(r.sent()).toBe(7);
    r.sync.stop();
    r.sync.resume();
    const seen: number[] = [];
    for (let s = 1; s <= 40; s++) {
      const before = r.sent();
      await r.pass(1);
      if (r.sent() > before) seen.push(s);
    }
    expect(seen).toEqual([2, 4, 8, 16, 32]);
  });

  it('a day\'s rest is not cut short', async () => {
    const r = rig();
    await r.sync.flush();
    r.server.dayFull = 3600;
    r.store.sync.setOps([camp('X')]);
    await r.sync.flush();
    r.connection(false);
    r.connection(true);
    await r.pass(600);
    expect(r.sent()).toBe(1);
  });

  it('a rest looked at while nobody answers who is signed in: a connection that comes and goes asks no more often', async () => {
    const asks = async (r: Rig): Promise<number> => {
      await r.sync.flush();
      r.server.dayFull = 3600;
      r.store.sync.setOps([camp('X')]);
      await r.sync.flush();
      r.sync.stop(); // a sign-out that is refused: who is signed in is asked again, and nothing answers
      r.sync.resume();
      r.line.silent = true;
      const before = r.line.asks;
      for (let i = 0; i < 600; i++) {
        for (const cb of [...r.cbs]) cb();
        await r.pass(5);
      }
      expect(r.sent()).toBe(1);
      return r.line.asks - before;
    };
    const old = await asks(rig(false));
    expect(old).toBeGreaterThan(5);
    expect(await asks(rig())).toBe(old);
  });

  it('with nothing queued the event asks and sends nothing', async () => {
    const r = rig();
    r.connection(false);
    r.connection(true);
    await r.pass(120);
    expect(r.line.asks).toBe(0);
    expect(r.server.calls).toEqual([]);
  });

  it('a stopped loop hears nothing, and one that resumes hears once', async () => {
    const r = rig();
    expect(r.cbs.size).toBe(1);
    r.sync.stop();
    expect(r.cbs.size).toBe(0);
    r.sync.resume();
    expect(r.cbs.size).toBe(1);
  });
});
