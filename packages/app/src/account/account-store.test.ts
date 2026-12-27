import { describe, expect, it, vi } from 'vitest';
import { emptyAccount, emptyRoar, worldMissionIds } from '@lions/economy';
import { creditInputFrom, creditsFor, type MissionRuntime } from '@lions/sim';
import { accountLedgerStore, ServerCoinsError } from './account-store';
import { readOutbox } from './outbox';
import { deleteSlot, listSlots, loadSlot, saveSlot } from '../profile';
import { settleVictory } from '../victory-settle';
import { cacheOf, confirmedState, memStorage, opIds, slotOf, world } from './fixtures';

function make(over: { confirmed?: ReturnType<typeof confirmedState>; bodies?: Record<string, ReturnType<typeof slotOf>> } = {}) {
  const storage = memStorage();
  const onChange = vi.fn();
  const store = accountLedgerStore({ storage, cache: cacheOf(over.confirmed, over.bodies), world, onChange, newOpId: opIds(), tabId: 'T' });
  return { storage, onChange, store };
}
const active = { ledger: {}, account: emptyAccount(), tutorialDone: false };

describe('accountLedgerStore', () => {
  it('server_coins_only: every coin write throws ServerCoinsError (§0.9)', () => {
    const { store } = make();
    expect(() => store.writeRoar(emptyRoar())).toThrow(ServerCoinsError);
    expect(() => store.restoreRoar(null)).toThrow(ServerCoinsError);
    expect(() => store.resetAccount()).toThrow(ServerCoinsError);
    expect(store.pendingSpends.size).toBe(0);
  });

  it('reads the view\'s wallet', () => {
    const { store } = make({ confirmed: confirmedState({ wallet: { ...confirmedState().wallet, free: 42 } }) });
    expect(store.readRoar().coins).toEqual({ free: 42, paid: 0 });
    expect((JSON.parse(store.snapshotRoar() ?? 'null') as { coins: unknown }).coins).toEqual({ free: 42, paid: 0 });
  });

  it('slots_round_trip: saveSlot queues one slot.put and listSlots shows it', () => {
    const { store, storage } = make();
    saveSlot(store, 's1', 'First', active, 'b1', 5);
    const q = readOutbox(storage, 'T');
    expect(q.map((o) => o.kind)).toEqual(['slot.put']);
    expect(listSlots(store).map((s) => s.id)).toEqual(['s1']);
    expect(loadSlot(store, 's1')?.name).toBe('First');
    // Saving it again coalesces; an unchanged write queues nothing more.
    saveSlot(store, 's1', 'First', active, 'b1', 5);
    expect(readOutbox(storage, 'T')).toHaveLength(1);
    deleteSlot(store, 's1');
    expect(readOutbox(storage, 'T').map((o) => o.kind)).toEqual(['slot.put', 'slot.delete']);
    expect(listSlots(store)).toEqual([]);
  });

  it('a slot with no downloaded body is never deleted by someone else\'s save', () => {
    const meta = { id: 'far', name: 'Far', savedAt: 1, build: 'b', origin: 'player' as const, bytes: 9 };
    const { store, storage } = make({ confirmed: confirmedState({ slots: [meta] }) });
    expect(store.readSlotsRaw()).toBeNull();
    saveSlot(store, 'near', 'Near', active, 'b', 2);
    expect(readOutbox(storage, 'T').map((o) => o.kind)).toEqual(['slot.put']);
  });

  it('a damaged entry in the slot blob is not sent', () => {
    const { store, storage } = make();
    store.writeSlotsRaw(JSON.stringify({ bad: { nope: 1 } }));
    expect(readOutbox(storage, 'T')).toEqual([]);
  });

  it('campaign writes append one whole-campaign op each and tell the loop', () => {
    const { store, storage, onChange } = make();
    store.writeLedger({ 'campaign.slots_issued': 4 });
    store.setTutorialDone(true);
    store.writeAccount({ ...emptyAccount(), balance: 9 });
    const q = readOutbox(storage, 'T');
    expect(q).toHaveLength(1); // adjacent campaign ops coalesce
    expect(q[0]).toMatchObject({ kind: 'campaign', campaign: { ledger: { 'campaign.slots_issued': 4 }, tutorialDone: true, brigade: { balance: 9 } } });
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(store.readAccount().balance).toBe(9);
    expect(store.tutorialDone()).toBe(true);
    store.clearLedger();
    expect(store.readLedger()).toEqual({});
  });

  it('startCampaign clears the per-campaign record and leaves the account', () => {
    const acct = { ...emptyAccount(), balance: 5, campaign_paid: { m: { stars: 1, credits: 2 } } as never };
    const confirmed = confirmedState();
    confirmed.campaign = { ledger: {}, brigade: acct, tutorialDone: false, revision: 1, digest: 'd' };
    const { store } = make({ confirmed });
    store.startCampaign();
    expect(store.readAccount().balance).toBe(5);
    expect(store.readAccount().campaign_paid).toEqual({});
  });

  it('snapshotCampaign / restoreCampaign round trip through one campaign op (profile.writeActive\'s undo)', () => {
    const { store, storage } = make();
    store.writeAccount({ ...emptyAccount(), balance: 1 });
    const snap = store.snapshotCampaign();
    store.writeAccount({ ...emptyAccount(), balance: 99 });
    store.restoreCampaign(snap);
    expect(store.readAccount().balance).toBe(1);
    expect(readOutbox(storage, 'T')).toHaveLength(1);
  });

  it('recordVictory queues one victory op; settleVictory over it shows the provisional award and writes no coin', () => {
    const { store, storage } = make();
    const id = worldMissionIds(world)[0] ?? '';
    const ledger = { 'campaign.completed_missions': [id] };
    const r = settleVictory(store, { ledger, account: null, win: { missionId: id, stars: 2, ledger }, world, at: 1, start: 'nonce' });
    expect(r.write).toBe('saved');
    expect(r.total).toBe(120);
    const q = readOutbox(storage, 'T');
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ kind: 'victory', missionId: id, stars: 2, start: 'nonce' });
    expect(store.readRoar().coins.free).toBe(120); // the view, not a stored wallet
    expect(store.readLedger()).toEqual(ledger);
  });

  it('GH-3131: settleVictory hands a pending start and its hold to the store, which queues the start, the campaign and the win in that order; the award is provisional as ever', () => {
    const { store, storage } = make();
    const id = worldMissionIds(world)[0] ?? '';
    const ledger = { 'campaign.completed_missions': [id] };
    const r = settleVictory(store, { ledger, account: null, win: { missionId: id, stars: 2, ledger }, world, at: 1, start: 'the-start', startPending: true, holdMs: 49_000 });
    expect([r.write, r.total]).toEqual(['saved', 120]);
    const q = readOutbox(storage, 'T');
    expect(q[0]).toEqual({ kind: 'mission.start', opId: 'the-start', missionId: id });
    expect(q[1]).toMatchObject({ kind: 'campaign', campaign: { ledger } });
    expect(q[2]).toMatchObject({ kind: 'victory', missionId: id, start: 'the-start', holdMs: 49_000, campaign: null });
    expect(q).toHaveLength(3);
    expect(store.readLedger()).toEqual(ledger);
    expect(store.readRoar().coins.free).toBe(120);
    // An answered start hands on nothing: the queue is the one win, with no hold key at all.
    const plain = make();
    settleVictory(plain.store, { ledger, account: null, win: { missionId: id, stars: 2, ledger }, world, at: 1, start: 'the-start', startPending: false, holdMs: 0 });
    const pq = readOutbox(plain.storage, 'T');
    expect(pq.map((o) => o.kind)).toEqual(['victory']);
    expect('holdMs' in (pq[0] as object)).toBe(false);
    // A mission that pays no coins (the tutorial) queues a campaign write and never a start.
    const tut = make();
    settleVictory(tut.store, { ledger, account: null, win: null, world, at: 1, start: 'the-start', startPending: true, holdMs: 49_000 });
    expect(readOutbox(tut.storage, 'T').map((o) => o.kind)).toEqual(['campaign']);
  });

  it('GH-1395: a beaten challenge rides the victory op, and the provisional view pays its 10 once', () => {
    const { store, storage } = make();
    const id = worldMissionIds(world)[0] ?? '';
    const ledger = { 'campaign.completed_missions': [id] };
    const r = settleVictory(store, { ledger, account: null, win: { missionId: id, stars: 2, ledger, challenge: true }, world, at: 1, start: 'nonce' });
    expect(r.total).toBe(130);
    expect(readOutbox(storage, 'T')[0]).toMatchObject({ kind: 'victory', missionId: id, challenge: true });
    // A plain win queues no flag at all, so an outbox written before GH-1395 and one written after read the same.
    const plain = make();
    settleVictory(plain.store, { ledger, account: null, win: { missionId: id, stars: 2, ledger }, world, at: 1, start: 'nonce' });
    expect(Object.hasOwn(readOutbox(plain.storage, 'T')[0] ?? {}, 'challenge')).toBe(false);
  });

  it('GH-1680 C0: the victory op carries `credit`, the very facts creditsFor saw; a caller with none queues none', () => {
    const { store, storage } = make();
    const id = worldMissionIds(world)[0] ?? '';
    const ledger = { 'campaign.completed_missions': [id] };
    // Two carrying secondaries complete (one open, one non-carrying, one primary: not counted), 9 fielded, 6 home.
    const objectiveList = [
      { primary: true, carries: true, status: 'complete' },
      { primary: false, carries: true, status: 'complete' },
      { primary: false, carries: true, status: 'complete' },
      { primary: false, carries: true, status: 'active' },
      { primary: false, carries: false, status: 'complete' },
    ] as unknown as MissionRuntime['objectiveList'];
    const input = creditInputFrom({ result: 'victory', objectiveList, startingCount: 9, startingHome: 6 }, 87, 40);
    // `input` is what main.ts hands `creditsFor` AND `settleVictory` (one variable: posture-wiring.test.ts pins it).
    expect(creditsFor(input)).toBeGreaterThan(0);
    settleVictory(store, { ledger, account: null, win: { missionId: id, stars: 2, ledger }, world, at: 1, start: 'nonce', credit: input });
    expect(readOutbox(storage, 'T')[0]).toMatchObject({ kind: 'victory', missionId: id, credit: { carrying: 2, fielded: 9, lost: 3, roe: 87 } });
    // An older caller (no credit, or null) queues an op with no `credit` key, the shape an outbox written before C0 has.
    for (const credit of [undefined, null]) {
      const plain = make();
      settleVictory(plain.store, { ledger, account: null, win: { missionId: id, stars: 2, ledger }, world, at: 1, start: 'nonce', credit });
      expect(Object.hasOwn(readOutbox(plain.storage, 'T')[0] ?? {}, 'credit')).toBe(false);
    }
    // A tutorial win (no `win`) is a campaign op, and carries no credit even when one is given.
    const tut = make();
    tut.store.recordVictory({ ledger, account: null, roar: null, win: null, start: null, credit: { carrying: 0, fielded: 1, lost: 0, roe: 100 } });
    expect(readOutbox(tut.storage, 'T')).toEqual([expect.not.objectContaining({ credit: expect.anything() })]);
  });

  it('a tutorial victory (no win) is only a campaign write', () => {
    const { store, storage } = make();
    store.recordVictory({ ledger: { 'campaign.slots_issued': 1 }, account: null, roar: null, win: null, start: null });
    expect(readOutbox(storage, 'T').map((o) => o.kind)).toEqual(['campaign']);
  });

  it('a refused outbox write keeps the memory copy', () => {
    const boom = (): never => {
      throw new Error('quota');
    };
    const store = accountLedgerStore({ storage: { getItem: () => null, setItem: boom, removeItem: boom }, cache: cacheOf(), world, onChange: () => {}, newOpId: opIds(), tabId: 'T' });
    store.writeAccount({ ...emptyAccount(), balance: 3 });
    expect(store.readAccount().balance).toBe(3);
    expect(store.outboxSize()).toBe(1);
  });

  it('picks up an outbox already on disk', () => {
    const a = make();
    a.store.writeAccount({ ...emptyAccount(), balance: 8 });
    const b = accountLedgerStore({ storage: a.storage, cache: cacheOf(), world, onChange: () => {}, newOpId: opIds(), tabId: 'T' });
    expect(b.readAccount().balance).toBe(8);
  });

  it('reads are copies: mutating one does not reach the queue', () => {
    const { store } = make();
    store.writeAccount({ ...emptyAccount(), balance: 2 });
    store.readAccount().balance = 500;
    expect(store.readAccount().balance).toBe(2);
  });

  it('a_replaced_confirmed_state_shows_through_with_the_queued_op_on_top (A2-17, second half)', () => {
    const cache = cacheOf();
    const storage = memStorage();
    const store = accountLedgerStore({ storage, cache, world, onChange: () => {}, newOpId: opIds(), tabId: 'T' });
    store.writeAccount({ ...emptyAccount(), unlocks: ['purchase_b'] });
    expect(store.view().campaign?.brigade.unlocks).toEqual(['purchase_b']); // memoised
    const fresh = confirmedState();
    fresh.campaign = { ...fresh.campaign!, revision: 9 };
    fresh.wallet = { ...fresh.wallet, free: 77 };
    cache.confirmed = fresh; // what the sync loop does after a response
    expect(store.view().campaign?.revision).toBe(9);
    expect(store.view().wallet.free).toBe(77);
    expect(store.view().campaign?.brigade.unlocks).toEqual(['purchase_b']);
  });

  it('M1 downloading(): a listed slot with no body is reported; one with a body, or a queued put, is not (§0.19)', () => {
    const meta = { id: 's9', name: 'Nine', savedAt: 5, build: 'b', origin: 'player' as const, bytes: 10 };
    const { store } = make({ confirmed: confirmedState({ slots: [meta] }) });
    expect(store.downloading()).toEqual([{ id: 's9', name: 'Nine', savedAt: 5 }]);
    expect(store.readSlotsRaw()).toBeNull(); // still not loadable
    const b = make({ confirmed: confirmedState({ slots: [meta] }), bodies: { s9: slotOf('s9', 'Nine', 5) } });
    expect(b.store.downloading()).toEqual([]);
  });
});
