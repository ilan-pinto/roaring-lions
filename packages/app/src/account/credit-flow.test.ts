// @vitest-environment jsdom
// GH-1680 C4: a member's credit Buys go to the server (`credits/spend`) while the server holds the credits, and stay the
// local campaign op they were while `flags.credits` is closed. The REAL Garage over the real account store, sync loop and
// spend flow, with the credit handlers built by `creditControls` exactly as main.ts builds them; only the Worker is a fake.
// Prices are literals: mbt_lavi armour tiers 360, 545, 770; the Lavi's `unlock.price` 720.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { units, type UpgradableUnit } from '@lions/data';
import { emptyAccount, type CampaignView, type CreditAskWire, type CreditsView, type ServerState } from '@lions/economy';
import en from '../i18n/en.json';
import { setCatalogue, t } from '../i18n/t';
import { accountView } from '../account-view';
import { buyTierWithCredits } from '../credit-buy';
import { buyUnlock } from '../brigade-account';
import { blockedLedgerStore, newCampaign } from '../ledger-store';
import { showBrigade, type BrigadeUnit, type GarageState } from '../ui/brigade';
import { accountLedgerStore } from './account-store';
import type { AccountClient, CallResult } from './client';
import { cacheOf, memStorage, opIds, world } from './fixtures';
import { creditControls, garageServerMode, serverControls, type CreditHandlers } from './garage-server';
import { spendFlow, type SpendFlow } from './spend-flow';
import { startSync } from './sync';
import { clientFor, FakeServer, makeScheduler, tick } from './sync-kit';

beforeAll(() => setCatalogue('en', en));

const UNIT = 'mbt_lavi';
const TRACK = 'armour';
const ok = <T,>(body: T): CallResult<T> => ({ ok: true, status: 200, body });
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await tick();
};
const row = (over: Partial<CreditsView> = {}): CreditsView => ({
  balance: 5000,
  earned_total: 5000,
  paid: {},
  campaign_paid: {},
  unlocks: [],
  upgrades: {},
  picks: {},
  legacy: {},
  revision: 4,
  ...over,
});

function roster(bought: ReadonlySet<string>): BrigadeUnit[] {
  return Object.values(units)
    .filter((u) => u.faction === 'kdf')
    .map((u) => {
      const raw = 'unlock' in u ? (u.unlock as { roe_rating_min?: number; stars_min?: number; after_mission?: string; price?: number }) : undefined;
      return {
        id: u.id,
        name: u.name,
        role: u.role,
        unlock: raw && { roeMin: raw.roe_rating_min, starsMin: raw.stars_min, afterMission: raw.after_mission, price: raw.price, bought: bought.has(u.id) },
        isKamikaze: false,
        transportSlots: 0,
        isSoft: false,
        canCarry: null,
        canEmbark: false,
        upgrades: 'upgrades' in u ? u.upgrades : undefined,
      } as BrigadeUnit;
    });
}

/**
 * A member's device. `credits`: the server's row (the flag open), `null` (open, no row) or `undefined` (closed: the state
 * has no field). `coinLavi`: the Lavi is coin-owned, so its tracks sell (the unit Buy then is not offered).
 */
function rig(o: { credits?: CreditsView | null; coinLavi?: boolean; online?: boolean; answer?: 'ok' | 'short' | 'closed'; seedOnPut?: CreditsView } = {}) {
  const server = new FakeServer();
  server.campaign = { ...(server.campaign as CampaignView), brigade: { ...emptyAccount(), balance: 900, earned_total: 900 } };
  if (o.coinLavi !== false) {
    const ent = clone(server.wallet.entitlements);
    ent.units[UNIT] = { free: true };
    server.wallet = { ...server.wallet, entitlements: ent };
  }
  let credits = o.credits === undefined ? undefined : clone(o.credits);
  const state = (): ServerState => ({ ...server.snapshot(), ...(credits !== undefined ? { credits: clone(credits) } : {}) });
  const asks: CreditAskWire[] = [];
  const online = { on: o.online ?? true };
  const base = clientFor(server);
  const client: AccountClient = {
    ...base,
    state: async () => ok(state()),
    creditSpend: async (ask) => {
      asks.push(ask);
      const c = credits ?? row();
      if (o.answer === 'short') return { ok: false, status: 409, body: { error: 'refused', reason: 'credits', credits: clone(c) } };
      if (o.answer === 'closed') {
        // The lead closed the flag since this device's last state: the route is the dispatcher's 404, and so is the state.
        credits = undefined;
        return { ok: false, status: 404, body: { error: 'not_found' } };
      }
      const next =
        ask.item === 'unit'
          ? { ...c, balance: c.balance - 720, unlocks: [...c.unlocks, ask.unitId] }
          : { ...c, balance: c.balance - 360, upgrades: { ...c.upgrades, [ask.unitId]: { ...(c.upgrades[ask.unitId] ?? {}), [ask.track]: ask.to } } };
      credits = { ...next, revision: c.revision + 1 };
      return ok({ credits: clone(credits) });
    },
    // GH-1680 C6: the flag open and no row yet, a PUT seeds the row and answers it as `credits` (as the Worker does).
    putCampaign: async (op, b) => {
      const r = await base.putCampaign(op, b);
      if (!r.ok || o.seedOnPut === undefined) return r;
      credits = clone(o.seedOnPut);
      return ok({ ...r.body, credits: clone(credits) });
    },
    // GH-1680 C5: a victory grants 220 and answers the row; a reset empties it and answers it as `creditsRow`.
    victory: async (op, b) => {
      const r = await base.victory(op, b);
      if (!r.ok) return r;
      const c = credits ?? row();
      credits = { ...c, balance: c.balance + 220, revision: c.revision + 1 };
      return ok({ ...r.body, credits: { granted: 220, balance: credits.balance, row: clone(credits) } });
    },
    resetFree: async () => {
      const c = credits ?? row();
      credits = { ...c, balance: 0, earned_total: 0, unlocks: [], upgrades: {}, paid: {}, campaign_paid: {}, revision: c.revision + 1 };
      return ok({ wallet: clone(server.wallet), campaign: null, creditsRow: clone(credits) });
    },
    creditNewCampaign: async () => {
      // GH-1680 C5: what was still queued when this arrived (the barrier sends it only on an empty outbox).
      newCampaignAt.push(store.outboxSize());
      if (o.answer === 'closed') {
        credits = undefined;
        return { ok: false, status: 404, body: { error: 'not_found' } };
      }
      const c = credits ?? row();
      credits = { ...c, campaign_paid: {}, revision: c.revision + 1 };
      return ok({ credits: clone(credits) });
    },
  };
  const newCampaignAt: number[] = [];
  const storage = memStorage();
  const sched = makeScheduler();
  // eslint-disable-next-line prefer-const -- the store's onChange closes over the flow, which is built after it
  let flowRef: SpendFlow | undefined;
  const store = accountLedgerStore({ storage, cache: cacheOf(state()), world, onChange: () => flowRef?.notify(), newOpId: opIds(), tabId: 'T1' });
  const flow = spendFlow({ store, online: () => online.on });
  flowRef = flow;
  const sync = startSync({ store, client, storage, now: sched.now, schedule: sched.schedule, online: () => online.on, onChange: () => flow.notify() });
  flow.attach(sync);
  const writeAccount = vi.spyOn(store, 'writeAccount');
  return { server, store, flow, sync, asks, online, writeAccount, newCampaignAt, setCredits: (c: CreditsView | null | undefined) => (credits = c) };
}
type Rig = ReturnType<typeof rig>;

const mounted: (() => void)[] = [];
afterEach(() => {
  for (const d of mounted.splice(0)) d();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

/** The Garage as main.ts wires it for a member: `serverControls` and `creditControls` over the store and the flow. */
function garage(r: Rig, flow: SpendFlow | null = r.flow): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const now = (): GarageState => {
    const a = accountView(r.store);
    return { units: roster(a.boughtUnits), credits: a.balance, owned: a.ownedTiers, earned: r.store.readAccount().upgrades };
  };
  const mode = garageServerMode(r.store, flow);
  const ctl = serverControls<GarageState>(mode, now, { guest: () => ({}) as never, flow: (f) => ({ buy: (ask) => f.buy(ask).then(() => now()), reset: () => now(), redeem: () => ({ state: now(), result: 'failed' }) }) });
  const credit = creditControls<GarageState>(mode, now, local(r, now));
  const a0 = accountView(r.store);
  mounted.push(
    showBrigade(host, {
      units: roster(a0.boughtUnits),
      ledger: {},
      missionName: () => undefined,
      baseOf: (id) => ((units as Record<string, unknown>)[id] as UpgradableUnit | undefined) ?? { id },
      possibleStars: 3,
      credits: a0.balance,
      owned: a0.ownedTiers,
      earned: r.store.readAccount().upgrades,
      reducedMotion: () => true,
      ...(ctl.gate !== undefined ? { gate: ctl.gate, pendingTracks: ctl.gate.pendingTracks } : {}),
      onBuy: credit.unit,
      onBuyUpgrade: credit.tier,
    })
  );
  return host;
}

/** main.ts's local credit handlers, over the store. */
function local(r: Rig, now: () => GarageState): CreditHandlers<GarageState> {
  return {
    unit: (unitId, price) => {
      const { account, ok: landed } = buyUnlock(r.store.readAccount(), unitId, price);
      if (!landed) return { ...now(), landed: false };
      r.store.writeAccount(account);
      return { ...now(), landed: true };
    },
    tier: (unitId, track, tier, price) => {
      const prices = (roster(accountView(r.store).boughtUnits).find((u) => u.id === unitId)?.upgrades?.[track]?.tiers ?? []).map((x) => x.price);
      const done = buyTierWithCredits({ account: r.store.readAccount(), owned: accountView(r.store).ownedTiers, roar: r.store.readRoar() }, prices, unitId, track, tier, price);
      if (!done.ok) return { ...now(), landed: false };
      r.store.writeAccount(done.account);
      return { ...now(), landed: true };
    },
  };
}

const q = (h: HTMLElement, sel: string): HTMLButtonElement => {
  const e = h.querySelector<HTMLButtonElement>(sel);
  if (e === null) throw new Error(`no ${sel}`);
  return e;
};
const open = (h: HTMLElement, unit = UNIT): void => q(h, `[data-unit="${unit}"]`).click();
const rung = (h: HTMLElement): HTMLButtonElement => q(h, `[data-focus-key="buy:${TRACK}"]`);

describe('"New campaign" while the server holds the credits (GH-1680 C5)', () => {
  it('the ledger ops drain first, then ONE credits/new-campaign clears the record; nothing local touches the brigade', async () => {
    const r = rig({ credits: row({ paid: { m1: 300 }, campaign_paid: { m1: 300 } }) });
    newCampaign(r.store);
    await settle();
    expect(r.newCampaignAt).toEqual([0]);
    expect(r.store.view().credits).toMatchObject({ campaign_paid: {}, paid: { m1: 300 }, revision: 5 });
    expect(r.store.readAccount().campaign_paid).toEqual({});
    expect(r.writeAccount).not.toHaveBeenCalled();
  });
  it('a 404 (the flag closed meanwhile) re-reads the state and clears the record on the local path instead', async () => {
    const r = rig({ credits: row({ campaign_paid: { m1: 300 } }), answer: 'closed' });
    r.server.campaign = { ...(r.server.campaign as CampaignView), brigade: { ...emptyAccount(), balance: 900, earned_total: 900, campaign_paid: { m1: 300 } } };
    await r.sync.refresh();
    newCampaign(r.store);
    await settle();
    await settle();
    expect(r.store.serverCredits()).toBe(false);
    expect(r.store.readAccount().campaign_paid).toEqual({});
  });
});

describe('answers carry the row (GH-1680 C5)', () => {
  it("a victory's credits.row and a reset's creditsRow move the cached credits at once, with no refresh", async () => {
    const r = rig({ credits: row() });
    r.store.recordVictory({ ledger: {}, account: null, roar: null, win: { missionId: 'beit_sahwan_breach', stars: 2, ledger: {} }, start: 'n' });
    await r.sync.flush();
    await settle();
    expect(r.store.outboxSize()).toBe(0);
    expect(r.store.view().credits).toMatchObject({ balance: 5220, revision: 5 });
    expect(r.store.readAccount().balance).toBe(5220);
    expect(await r.flow.reset()).toBe('ok');
    expect(r.store.view().credits).toMatchObject({ balance: 0, upgrades: {}, revision: 6 });
  });
});

describe('a PUT that seeds the row (GH-1680 C6)', () => {
  it("adopts the PUT answer's credits at once: the device holds the server's credits with no refresh", async () => {
    const seeded = row({ balance: 400, earned_total: 1000, revision: 1 });
    const r = rig({ credits: null, seedOnPut: seeded });
    expect(r.store.serverCredits()).toBe(false);
    r.store.writeLedger({ 'campaign.completed_missions': [] } as never);
    await r.sync.flush();
    await settle();
    expect(r.store.outboxSize()).toBe(0);
    expect(r.store.serverCredits()).toBe(true);
    expect(r.store.view().credits).toMatchObject({ balance: 400, revision: 1 });
    expect(r.store.readAccount().balance).toBe(400); // the row's, not the campaign brigade's 900
  });
});

describe('the flag closed under a running device (the C4 review)', () => {
  it('a credit Buy answered 404 reads the state again, so the credits are local at once, not after a reload', async () => {
    const r = rig({ credits: row(), answer: 'closed' });
    expect(r.store.serverCredits()).toBe(true);
    expect(await r.flow.buyCredits({ item: 'tier', unitId: UNIT, track: TRACK, to: 1 })).toBe('error');
    await settle();
    expect(r.store.serverCredits()).toBe(false);
    expect(r.store.view()).not.toHaveProperty('credits');
    expect(r.store.readAccount().balance).toBe(900); // the campaign brigade's, the local path again
  });
});

describe('a member whose credits the server holds (flags.credits open, a row)', () => {
  it('a Garage credit Buy sends credits/spend with the item and the run, never a price, and writes no local account', async () => {
    const r = rig({ credits: row() });
    expect(r.store.serverCredits()).toBe(true);
    expect(r.store.readAccount().balance).toBe(5000); // the server's row, not the campaign brigade's 900
    const h = garage(r);
    open(h);
    rung(h).click();
    await settle();
    expect(r.asks).toEqual([{ item: 'tier', unitId: UNIT, track: TRACK, to: 1 }]);
    expect(JSON.stringify(r.asks)).not.toContain('price');
    expect(r.writeAccount).not.toHaveBeenCalled();
    expect(r.store.outboxSize()).toBe(0);
    // The view moved by the server's answer: 5000 - 360, armour 1.
    expect(r.store.readAccount()).toMatchObject({ balance: 4640, upgrades: { [UNIT]: { [TRACK]: 1 } } });
    expect(r.store.view().credits?.revision).toBe(5);
    expect(h.querySelector('.rl-garage__wallet')?.textContent ?? '').toContain('4640');
  });

  it('a unit Buy sends the unit alone; a refused answer lands nothing and adopts the row it carries', async () => {
    const r = rig({ credits: row(), coinLavi: false, answer: 'short' });
    const h = garage(r);
    open(h);
    q(h, '[data-focus-key="unit-buy"]').click();
    await settle();
    expect(r.asks).toEqual([{ item: 'unit', unitId: UNIT }]);
    expect(r.writeAccount).not.toHaveBeenCalled();
    expect(r.store.readAccount().unlocks).toEqual([]);
  });

  it('offline (ruling Q6), the credit Buy is drawn disabled with stores.offlineCredits and asks nothing', async () => {
    const r = rig({ credits: row(), online: false });
    const h = garage(r);
    open(h);
    expect(rung(h).disabled).toBe(true);
    expect(rung(h).title).toBe(t('stores.offlineCredits'));
    expect(r.asks).toEqual([]);
  });

  it('GH-3229: drawn offline, the connection returns with no other event, and the credit Buy opens', async () => {
    const r = rig({ credits: row(), online: false });
    const h = garage(r);
    open(h);
    expect(rung(h).disabled).toBe(true);
    r.online.on = true;
    window.dispatchEvent(new Event('online'));
    expect(rung(h).disabled).toBe(false);
    expect(rung(h).title).not.toBe(t('stores.offlineCredits'));
    expect(r.asks).toEqual([]);
  });

  it('GH-3229: drawn online, the connection drops with no other event, and the credit Buy closes with stores.offlineCredits', async () => {
    const r = rig({ credits: row() });
    const h = garage(r);
    open(h);
    expect(rung(h).disabled).toBe(false);
    r.online.on = false;
    window.dispatchEvent(new Event('offline'));
    expect(rung(h).disabled).toBe(true);
    expect(rung(h).title).toBe(t('stores.offlineCredits'));
  });

  it('with no flow (the offline Garage), the gate no longer exempts a credit Buy, and a stale handle writes nothing', async () => {
    const r = rig({ credits: row() });
    const h = garage(r, null);
    open(h);
    expect(rung(h).disabled).toBe(true);
    expect(rung(h).title).toBe(t('stores.offlineCredits'));
    const now = (): GarageState => ({ units: [], credits: 0 });
    const ctl = creditControls<GarageState>(garageServerMode(r.store, null), now, { unit: () => { throw new Error('local'); }, tier: () => { throw new Error('local'); } });
    expect(await ctl.tier(UNIT, TRACK, 1, 360)).toEqual({ units: [], credits: 0, landed: false });
    expect(r.writeAccount).not.toHaveBeenCalled();
  });

  it('a refresh whose state has no credits (the flag closed again) hands the credits back to the local path', async () => {
    const r = rig({ credits: row() });
    r.setCredits(undefined);
    await r.sync.refresh();
    expect(r.store.view()).not.toHaveProperty('credits');
    expect(r.store.serverCredits()).toBe(false);
    expect(r.store.readAccount().balance).toBe(900);
  });
});

describe('a member whose credits are local (the flag closed, or no row yet): today\'s path', () => {
  for (const credits of [undefined, null] as const) {
    it(`credits ${String(credits)}: the credit Buy is the local campaign op, sent as a PUT, and credits/spend is never called`, async () => {
      const r = rig({ credits });
      expect(r.store.serverCredits()).toBe(false);
      const h = garage(r);
      open(h);
      expect(rung(h).disabled).toBe(false);
      rung(h).click();
      await settle();
      expect(r.asks).toEqual([]);
      expect(r.writeAccount).toHaveBeenCalledTimes(1);
      expect(r.store.readAccount()).toMatchObject({ balance: 540, upgrades: { [UNIT]: { [TRACK]: 1 } } });
      expect(r.store.sync.ops().map((x) => x.kind)).toEqual(['campaign']);
    });
  }

  it('with a flow and no connection, the credit Buy is live and queues (only server-held credits wait for the network)', async () => {
    const r = rig({ online: false });
    const h = garage(r);
    open(h);
    expect(rung(h).disabled).toBe(false);
    expect(rung(h).title).toBe('');
    rung(h).click();
    await settle();
    expect(r.asks).toEqual([]);
    expect(r.writeAccount).toHaveBeenCalledTimes(1);
  });

  it('offline, the credit Buy still works and queues (the offline gate exempts local credits, as before C4)', async () => {
    const r = rig({ online: false });
    const h = garage(r, null);
    open(h);
    expect(rung(h).disabled).toBe(false);
    rung(h).click();
    await settle();
    expect(r.writeAccount).toHaveBeenCalledTimes(1);
    expect(r.store.outboxSize()).toBe(1);
  });
});

describe('a guest', () => {
  it('gets its own local handlers back by identity, and no gate', () => {
    const store = blockedLedgerStore();
    const local: CreditHandlers<GarageState> = { unit: () => ({ units: [] }), tier: () => ({ units: [] }) };
    const mode = garageServerMode(store, null);
    expect(creditControls<GarageState>(mode, () => ({ units: [] }), local)).toBe(local);
    expect(serverControls<GarageState>(mode, () => ({ units: [] }), { guest: () => ({}) as never, flow: () => ({}) as never }).gate).toBeUndefined();
  });
});

// GH-3385: a member whose credits the server holds has the board's credit Buy closed offline. The focus waits on its track.
describe('GH-3385: the board\'s credit Buy keeps the focus across offline and online', () => {
  it('parked on the track head while it is closed, and focused again when the connection returns', () => {
    const r = rig({ credits: row() });
    const h = garage(r);
    open(h);
    const connection = (on: boolean): void => {
      r.online.on = on;
      window.dispatchEvent(new Event(on ? 'online' : 'offline'));
    };
    rung(h).focus();
    expect(document.activeElement).toBe(rung(h));
    connection(false);
    expect(rung(h).disabled).toBe(true); // premise
    expect(document.activeElement).toBe(q(h, `[data-focus-key="track:${TRACK}"]`));
    connection(true);
    expect(document.activeElement).toBe(rung(h));
  });

  it('a player who clicked away from the track head is not pulled back, however many redraws follow', () => {
    const r = rig({ credits: row() });
    const h = garage(r);
    open(h);
    const connection = (on: boolean): void => {
      r.online.on = on;
      window.dispatchEvent(new Event(on ? 'online' : 'offline'));
    };
    rung(h).focus();
    connection(false);
    const parked = document.activeElement as HTMLElement;
    expect(parked).toBe(q(h, `[data-focus-key="track:${TRACK}"]`)); // premise
    parked.blur();
    connection(true);
    expect(parked.isConnected).toBe(false); // premise: the first redraw drew the track anew
    expect(document.activeElement).toBe(document.body);
    connection(true);
    expect(document.activeElement).toBe(document.body);
  });
});
