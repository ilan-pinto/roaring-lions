// @vitest-environment jsdom
/**
 * GH-1680 C5, the client: while the SERVER holds a member's credits (`flags.credits` open and a row: `serverCredits()`),
 *   - `writeAccount` and `resetAccount` throw `ServerCreditsError` (the twin of `ServerCoinsError`);
 *   - a won mission queues its ledger and `credit` facts and NO local pay (`settleVictory`'s member path);
 *   - "New campaign" clears the per-campaign record through `credits/new-campaign`, never a local write;
 *   - hole 4: a slot load (and any `restoreCampaign`) puts back the ledger and the tutorial flag only, never the brigade;
 *   - the debrief's credit line is provisional and corrected from the server's answer (`victoryCreditLine`).
 * With the credits local (no `credits` in the state: the flag closed) every one of these is what it was.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { emptyAccount, type CreditsView } from '@lions/economy';
import en from '../i18n/en.json';
import { setCatalogue } from '../i18n/t';
import { newCampaign } from '../ledger-store';
import { loadSlot, saveSlot, writeActive } from '../profile';
import { settleVictory } from '../victory-settle';
import { accountLedgerStore, ServerCoinsError, ServerCreditsError } from './account-store';
import type { VictoryAnswer } from './client';
import { cacheOf, confirmedState, memStorage, opIds, world } from './fixtures';
import { victoryCreditLine } from './mission-flow';
import { readOutbox } from './outbox';
import type { SpendFlow } from './spend-flow';
import { spendFlow } from './spend-flow';
import type { SyncHandle } from './sync';

beforeAll(() => setCatalogue('en', en));
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const ROW: CreditsView = { balance: 5000, earned_total: 5000, paid: { m1: 300 }, campaign_paid: { m1: 300 }, unlocks: ['mbt_lavi'], upgrades: { inf_squad: { armour: 2 } }, picks: {}, legacy: {}, revision: 7 };
/** The campaign brigade the view holds: the server's mirror of ROW, as the Worker writes it. */
const MIRROR = { ...emptyAccount(), balance: 5000, earned_total: 5000, paid: { m1: 300 }, campaign_paid: { m1: 300 }, unlocks: ['mbt_lavi'], upgrades: { inf_squad: { armour: 2 } }, grants: [{ source: 'earned' as const, amount: 5000, missionId: 'm1', at: 1 }] };
/** An old save's brigade: fewer credits, an older tier. Loading it must not bring any of it back. */
const OLD = { ...emptyAccount(), balance: 90_000, earned_total: 90_000, upgrades: { inf_squad: { armour: 1 } }, grants: [{ source: 'earned' as const, amount: 90_000, missionId: 'm1', at: 1 }] };

function make(credits: CreditsView | undefined) {
  const storage = memStorage();
  const base = confirmedState();
  const confirmed = { ...base, campaign: { ...(base.campaign as NonNullable<typeof base.campaign>), brigade: MIRROR }, ...(credits !== undefined ? { credits } : {}) };
  const store = accountLedgerStore({ storage, cache: cacheOf(confirmed), world, onChange: () => undefined, newOpId: opIds(), tabId: 'T' });
  return { storage, store, ops: () => readOutbox(storage, 'T') };
}
const queuedBrigade = (m: ReturnType<typeof make>) => {
  const op = m.ops().at(-1);
  return op !== undefined && (op.kind === 'campaign' || op.kind === 'victory') ? op.campaign?.brigade : undefined;
};

describe('ServerCreditsError (GH-1680 C5)', () => {
  it('writeAccount and resetAccount throw it while the server holds the credits, and queue nothing', () => {
    const m = make(ROW);
    expect(m.store.serverCredits()).toBe(true);
    expect(() => m.store.writeAccount({ ...emptyAccount(), balance: 1 })).toThrow(ServerCreditsError);
    expect(() => m.store.resetAccount()).toThrow(ServerCreditsError);
    expect(m.ops()).toEqual([]);
  });

  it('with the credits local (the flag closed), writeAccount queues the brigade and resetAccount is the coins refusal, as before', () => {
    const m = make(undefined);
    expect(m.store.serverCredits()).toBe(false);
    m.store.writeAccount({ ...emptyAccount(), balance: 1 });
    expect(queuedBrigade(m)).toMatchObject({ balance: 1 });
    expect(() => m.store.resetAccount()).toThrow(ServerCoinsError);
    expect(() => m.store.resetAccount()).not.toThrow(ServerCreditsError);
  });
});

describe("a member's won mission queues no local pay (GH-1680 C5)", () => {
  const win = (m: ReturnType<typeof make>) =>
    settleVictory(m.store, {
      ledger: { 'campaign.mission_results': {} },
      account: { ...MIRROR, balance: 5220, earned_total: 5220 },
      win: { missionId: 'beit_sahwan_breach', stars: 2, ledger: {} },
      world,
      at: 1,
      start: 'nonce',
      credit: { carryingComplete: 0, fielded: 9, lost: 0, roe: 100 } as never,
    });
  it('the victory op carries the ledger and the facts, and the brigade the view holds, never the local pay', () => {
    const m = make(ROW);
    expect(win(m).write).toBe('saved');
    const op = m.ops()[0];
    expect(op).toMatchObject({ kind: 'victory', credit: { carrying: 0, fielded: 9, lost: 0, roe: 100 }, campaign: { ledger: { 'campaign.mission_results': {} } } });
    expect(queuedBrigade(m)).toEqual(MIRROR);
    expect(m.store.readAccount().balance).toBe(5000); // the server's row until it answers
  });
  it('with the credits local, the local pay is queued as before', () => {
    const m = make(undefined);
    win(m);
    expect(queuedBrigade(m)).toMatchObject({ balance: 5220 });
  });
});

describe('hole 4: loading a save never rolls credits back (GH-1680 C5)', () => {
  it('a slot load writes the ledger and the flag, and no brigade; the account reads the server row after it', () => {
    const m = make(ROW);
    saveSlot(m.store, 's1', 'Old', { ledger: { 'x.y': 1 } as never, account: OLD, tutorialDone: true }, 'b', 1);
    const slot = loadSlot(m.store, 's1');
    expect(slot?.account.balance).toBe(90_000);
    expect(() => writeActive(m.store, { ledger: slot?.ledger ?? {}, account: slot?.account ?? OLD, tutorialDone: true })).not.toThrow();
    const campaigns = m.ops().filter((o) => o.kind === 'campaign');
    expect(campaigns.length).toBeGreaterThan(0);
    for (const op of campaigns) expect(op.kind === 'campaign' ? op.campaign.brigade : null).toEqual(MIRROR);
    expect(m.store.readLedger()).toEqual({ 'x.y': 1 });
    expect(m.store.tutorialDone()).toBe(true);
    expect(m.store.readAccount()).toMatchObject({ balance: 5000, upgrades: { inf_squad: { armour: 2 } } });
  });
  it('restoreCampaign (a refused write\'s undo) puts back the ledger and the flag only', () => {
    const m = make(ROW);
    m.store.restoreCampaign({ ledger: '{"a.b":2}', account: JSON.stringify(OLD), tutorial: '1' });
    expect(queuedBrigade(m)).toEqual(MIRROR);
    expect(m.store.readLedger()).toEqual({ 'a.b': 2 });
  });
  it('with the credits local, a slot load restores the brigade, as before', () => {
    const m = make(undefined);
    writeActive(m.store, { ledger: {}, account: OLD, tutorialDone: false });
    expect(m.store.readAccount().balance).toBe(90_000);
  });
});

describe('"New campaign" with the server holding the credits (GH-1680 C5)', () => {
  it('calls credits/new-campaign once and queues no brigade; with the credits local it clears the record locally, as before', async () => {
    const m = make(ROW);
    const call = vi.fn(async () => undefined);
    m.store.sync.bindNewCampaign(call);
    newCampaign(m.store);
    await Promise.resolve();
    expect(call).toHaveBeenCalledTimes(1);
    for (const op of m.ops()) expect(op.kind === 'campaign' ? op.campaign.brigade : null).toEqual(MIRROR); // the record is not touched here

    const local = make(undefined);
    newCampaign(local.store);
    expect(queuedBrigade(local)).toMatchObject({ campaign_paid: {}, paid: { m1: 300 } });
  });
  it('no sync loop bound: nothing is written, and it says so', () => {
    const m = make(ROW);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    m.store.startCampaign();
    expect(m.ops()).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('the debrief credit line (GH-1680 C5)', () => {
  function flowFor(m: ReturnType<typeof make>): SpendFlow {
    const flow = spendFlow({ store: m.store, online: () => true });
    flow.attach({ flush: async () => undefined } as unknown as SyncHandle);
    return flow;
  }
  const answer = (credits?: VictoryAnswer['credits']): VictoryAnswer => ({ coins: 0, awards: [], wallet: confirmedState().wallet, campaign: null, ...(credits !== undefined ? { credits } : {}) });

  it('opens provisional on the estimate and is corrected in place to what the server granted', () => {
    const m = make(ROW);
    m.store.recordVictory({ ledger: {}, account: null, roar: null, win: { missionId: 'm', stars: 2, ledger: {} }, start: 'n' });
    const flow = flowFor(m);
    const feed = victoryCreditLine({ flow, eligible: true, before: new Set(), ops: m.store.sync.ops(), start: 'n', paid: 220, balance: 5220 });
    expect(feed?.initial).toEqual({ paid: 220, balance: 5220, phase: 'provisional' });
    const seen: unknown[] = [];
    feed?.subscribe((s) => seen.push(s));
    flow.onVictory(m.store.sync.ops()[0]?.opId ?? '', answer({ granted: 120, balance: 5120 }));
    expect(seen).toEqual([{ paid: 120, balance: 5120, phase: 'saved' }]);
  });

  it('an answer with no credits (the flag closed meanwhile) granted nothing; no nonce grants nothing at once; no flow is willSync', () => {
    const m = make(ROW);
    m.store.recordVictory({ ledger: {}, account: null, roar: null, win: { missionId: 'm', stars: 2, ledger: {} }, start: 'n' });
    const flow = flowFor(m);
    const feed = victoryCreditLine({ flow, eligible: true, before: new Set(), ops: m.store.sync.ops(), start: 'n', paid: 220, balance: 5220 });
    const seen: unknown[] = [];
    feed?.subscribe((s) => seen.push(s));
    flow.onVictory(m.store.sync.ops()[0]?.opId ?? '', answer());
    expect(seen).toEqual([{ paid: 0, balance: 5000, phase: 'saved' }]);
    expect(victoryCreditLine({ flow, eligible: true, before: new Set(), ops: [], start: null, paid: 220, balance: 5220 })?.initial).toEqual({ paid: 0, balance: 5000, phase: 'saved' });
    expect(victoryCreditLine({ flow: null, eligible: true, before: new Set(), ops: [], start: 'n', paid: 220, balance: 5220 })?.initial).toEqual({ paid: 220, balance: 5220, phase: 'willSync' });
    expect(victoryCreditLine({ flow, eligible: false, before: new Set(), ops: [], start: 'n', paid: 220, balance: 5220 })).toBeUndefined();
  });
});
