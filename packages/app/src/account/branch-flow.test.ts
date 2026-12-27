// @vitest-environment jsdom
// GH-1384: a signed-in owner's Switch and Return. Every spec drives the REAL Garage over the real account store, sync loop and spend
// flow; only the Worker is a fake, and it decides with the economy's own `switchLegacy` / `returnLegacy`, as the real route does.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: true }));

const { units } = await import('@lions/data');
const { emptyAccount, emptyRoar, returnLegacy, switchLegacy, shippedBranched } = await import('@lions/economy');
const { default: en } = await import('../i18n/en.json');
const { setCatalogue } = await import('../i18n/t');
const { accountView } = await import('../account-view');
const { showBrigade } = await import('../ui/brigade');
const { legacyOffers } = await import('../garage-legacy');
const { accountLedgerStore } = await import('./account-store');
const { cacheOf, memStorage, opIds, world } = await import('./fixtures');
const { creditControls, garageServerMode, legacyControls, serverControls } = await import('./garage-server');
const { spendFlow } = await import('./spend-flow');
const { startSync } = await import('./sync');
const { clientFor, FakeServer, makeScheduler, sharedLocks, tick } = await import('./sync-kit');

type AccountClient = import('./client').AccountClient;
type CampaignView = import('@lions/economy').CampaignView;
type GarageState = import('../ui/brigade').GarageState;
type BrigadeUnit = import('../ui/brigade').BrigadeUnit;
type UpgradableUnit = import('@lions/data').UpgradableUnit;
type BranchPick = import('@lions/economy').BranchPick;

beforeAll(() => setCatalogue('en', en));

const UNIT = 'at_team';
const TRACK = 'sensors';
const at = units.at_team as unknown as UpgradableUnit & { name: string; role: string };
const PRICE = (at.upgrades?.[TRACK]?.tiers[2] as { price: number }).price;
const UNREACHED = 'Could not reach your account just now. Nothing was sent. Try again in a moment.';
const FAILED = 'That did not work. Try again in a minute.';
const WAITING = 'Waiting for your account...';
const NO_ANSWER = 'No answer from your account. Open the Garage again to see whether it went through.';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await tick();
};
const gate = () => {
  let release!: () => void;
  const promise = new Promise<void>((r) => (release = r));
  return { promise, release };
};

type Server = InstanceType<typeof FakeServer>;

/**
 * A member who owns the whole Tier 3 from before the choice, no pick. `open`: the server holds the credits, and the marker is on
 * its row alone, as the Worker settles it (the stored campaign of an old member has none). Local: the marker is on the campaign.
 */
function keptServer(open = true, balance = 100): Server {
  const server = new FakeServer();
  const brigade = { ...emptyAccount(), balance, earned_total: balance + PRICE, unlocks: [UNIT], upgrades: { [UNIT]: { [TRACK]: 3 } }, legacy: { [UNIT]: { [TRACK]: true as const } } };
  server.campaign = { ...(server.campaign as CampaignView), brigade: open ? { ...brigade, legacy: {} } : brigade };
  if (open) {
    const b = brigade;
    server.credits = { balance: b.balance, earned_total: b.earned_total, paid: {}, campaign_paid: {}, unlocks: b.unlocks, upgrades: b.upgrades, picks: {}, legacy: b.legacy, revision: 1 };
  }
  return server;
}

interface Sent {
  action: 'switch' | 'return';
  unitId: string;
  track: string;
  pick?: BranchPick;
}
interface Net {
  /** Held before the server looks at the request. */
  hold: Promise<void> | null;
  /** The answer is lost: 'applied' after the server acted, 'dropped' before it did. */
  lose: 'applied' | 'dropped' | null;
  /** The route answers 409 `refused` and changes nothing. */
  refuse: boolean;
  /** `GET state` fails too. */
  stateDown: boolean;
  online: boolean;
}

/** The Worker's two routes over `server`, deciding with the economy's own functions. */
function clientOf(server: Server, net: Net, sent: Sent[]): AccountClient {
  const base = clientFor(server);
  return {
    ...base,
    creditSpend: async () => {
      const held = server.credits as NonNullable<Server['credits']>;
      return { ok: true, status: 200, body: { credits: clone(held) } };
    },
    state: async () => (net.stateDown ? { ok: false, status: 0, body: { error: 'network' } } : base.state()),
    branchMove: async (action, ask) => {
      sent.push({ action, ...ask });
      server.calls.push({ name: `POST branch/${action}`, id: `${ask.unitId}.${ask.track}` });
      if (net.hold !== null) await net.hold;
      if (net.lose === 'dropped') return { ok: false, status: 0, body: { error: 'network' } };
      if (net.refuse) return { ok: false, status: 409, body: { error: 'refused', wallet: clone(server.wallet), campaign: clone(server.campaign) } };
      const campaign = server.campaign as CampaignView;
      const held = server.credits ?? null;
      const account = held === null ? campaign.brigade : { ...campaign.brigade, balance: held.balance, unlocks: held.unlocks, upgrades: held.upgrades, picks: held.picks, legacy: held.legacy };
      // No await between this read and the write below: the real route's revision guard serialises two requests.
      const roar = { ...emptyRoar(), entitlements: clone(server.wallet.entitlements) };
      const r =
        action === 'switch'
          ? switchLegacy(account, roar, ask.unitId, ask.track, shippedBranched(), ask.pick)
          : returnLegacy(account, roar, ask.unitId, ask.track, 1);
      if (!r.ok) {
        return { ok: false, status: 409, body: { error: 'refused', wallet: clone(server.wallet), campaign: clone(campaign) } };
      }
      const a = r.account;
      server.campaign = { ...campaign, brigade: a, revision: campaign.revision + 1, digest: `b${campaign.revision + 1}` };
      server.wallet = { ...server.wallet, entitlements: clone(r.roar.entitlements), revision: server.wallet.revision + 1 };
      if (held !== null) server.credits = { ...held, balance: a.balance, upgrades: a.upgrades, picks: a.picks ?? {}, legacy: a.legacy ?? {}, revision: held.revision + 1 };
      if (net.lose === 'applied') return { ok: false, status: 0, body: { error: 'network' } };
      return { ok: true, status: 200, body: { wallet: clone(server.wallet), campaign: clone(server.campaign), ...(server.credits ? { creditsRow: clone(server.credits) } : {}) } };
    },
  };
}

function roster(): BrigadeUnit[] {
  return [
    {
      id: UNIT,
      name: at.name,
      role: at.role,
      unlock: undefined,
      isKamikaze: false,
      transportSlots: 0,
      isSoft: true,
      canCarry: null,
      canEmbark: false,
      upgrades: at.upgrades,
    } as BrigadeUnit,
  ];
}

const mounted: (() => void)[] = [];
afterEach(() => {
  for (const d of mounted.splice(0)) d();
  document.body.innerHTML = '';
});

/** One tab: its own sync loop, flow and Garage, wired as `main.ts` wires them for a signed-in player. */
async function tab(server: Server, o: { sent?: Sent[]; storage?: ReturnType<typeof memStorage>; locks?: LockManager; offlineMode?: boolean; tabId?: string } = {}) {
  const sent = o.sent ?? [];
  const net: Net = { hold: null, lose: null, refuse: false, stateDown: false, online: true };
  const client = clientOf(server, net, sent);
  const storage = o.storage ?? memStorage();
  const sched = makeScheduler();
  // The store is built before the loop and the flow that hear its changes.
  const late: { sync?: import('./sync').SyncHandle; flow?: import('./spend-flow').SpendFlow } = {};
  const store = accountLedgerStore({ storage, cache: cacheOf(server.snapshot()), world, onChange: () => (late.sync?.kick(), late.flow?.notify()), newOpId: opIds(), tabId: o.tabId ?? 'T1' });
  const theFlow = spendFlow({ store, online: () => net.online });
  late.flow = theFlow;
  const sync = startSync({ store, client, storage, locks: o.locks, now: sched.now, schedule: sched.schedule, online: () => net.online, onChange: () => theFlow.notify(), onVictory: (id, a) => theFlow.onVictory(id, a) });
  late.sync = sync;
  theFlow.attach(sync);
  await sync.refresh();

  const now = (): GarageState => {
    const a = accountView(store);
    return { units: roster(), credits: a.balance, owned: a.ownedTiers, earned: store.readAccount().upgrades, picks: a.ownedPicks, legacy: legacyOffers(store.readAccount(), store.readRoar()) };
  };
  const mode = o.offlineMode === true ? ({ mode: 'offline', serverCredits: () => store.serverCredits() } as const) : garageServerMode(store, theFlow);
  const ctl = serverControls<GarageState>(mode, now, {
    guest: () => {
      throw new Error('a member is never a guest');
    },
    flow: () => ({ buy: () => now(), reset: () => now(), redeem: () => ({ state: now(), result: 'failed', credits: 0, coins: 0 }) }),
  });
  const controls = legacyControls<GarageState>(mode, now, () => {
    throw new Error('a member never writes the local account');
  });
  /** The Garage opened afresh, as a player who leaves and comes back gets it. */
  const open = (): HTMLElement => {
    for (const d of mounted.splice(0)) d();
    document.body.innerHTML = '';
    return show();
  };
  const show = (): HTMLElement => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const a0 = accountView(store);
    mounted.push(
      showBrigade(host, {
        ...now(),
        units: roster(),
        ledger: {},
        missionName: () => undefined,
        baseOf: () => at,
        possibleStars: 3,
        credits: a0.balance,
        reducedMotion: () => true,
        ...(ctl.gate !== undefined ? { gate: ctl.gate } : {}),
        ...controls,
        onBuyUpgrade: creditControls<GarageState>(mode, now, { unit: () => now(), tier: () => now() }).tier,
      })
    );
    host.querySelector<HTMLElement>(`[data-unit="${UNIT}"]`)?.click();
    return host;
  };
  let host = show();
  const rung = (): HTMLElement => host.querySelector<HTMLElement>(`.rl-garage__track[data-track="${TRACK}"] .rl-garage__rung[data-tier="3"]`) as HTMLElement;
  const btn = (which: 'return' | 1 | 2): HTMLButtonElement | null =>
    rung().querySelector<HTMLButtonElement>(which === 'return' ? 'button[data-legacy="return"]' : `button[data-legacy="switch"][data-branch="${which}"]`);
  /** The button, then the confirm window's yes, as a player presses them. */
  const press = async (which: 'return' | 1 | 2): Promise<void> => {
    btn(which)?.click();
    host.querySelector<HTMLButtonElement>('.rl-confirm__yes')?.click();
    await settle();
  };
  const line = (): string => rung().querySelector('.rl-garage__fork-legacy-said')?.textContent ?? '';
  const off = (): (boolean | undefined)[] => [btn('return')?.disabled, btn(1)?.disabled, btn(2)?.disabled];
  const reopen = async (): Promise<void> => {
    host = open();
    await settle();
  };
  const buy = (track: string): HTMLButtonElement | null => host.querySelector<HTMLButtonElement>(`[data-focus-key="buy:${track}"]`);
  return { server, net, sent, store, flow: theFlow, sync, controls, rung, btn, press, line, off, reopen, now, buy };
}

const balanceOf = (s: Server): number => (s.credits ?? (s.campaign as CampaignView).brigade).balance;

describe('a signed-in kept owner is offered the same choice as a guest', () => {
  it.each([
    ['the server holds the credits', true],
    ['the credits are local', false],
  ])('%s: both options and Return are drawn', async (_n, open) => {
    const t = await tab(keptServer(open));
    expect([t.btn(1) !== null, t.btn(2) !== null, t.btn('return') !== null, t.line()]).toEqual([true, true, true, '']);
  });

  it('local credits and a stored campaign with no marker (an old member): no offer, no button', async () => {
    const server = keptServer(false);
    const c = server.campaign as CampaignView;
    server.campaign = { ...c, brigade: { ...c.brigade, legacy: {} } };
    const t = await tab(server);
    expect([t.rung().querySelectorAll('[data-legacy]').length, t.line()]).toEqual([0, '']);
  });

  it('Return: the card changes only on the answer; until then it waits, buttons off; then the refund and Tier 2', async () => {
    const t = await tab(keptServer());
    const g = gate();
    t.net.hold = g.promise;
    await t.press('return');
    expect(t.sent).toEqual([{ action: 'return', unitId: UNIT, track: TRACK }]);
    expect([t.store.readAccount().upgrades[UNIT]?.[TRACK], t.store.readAccount().balance, t.line()]).toEqual([3, 100, WAITING]);
    expect(t.off()).toEqual([true, true, true]);
    // The route writes the campaign too: every campaign write is held meanwhile, as for a coupon.
    expect(t.flow.gate.campaignFrozen()).toBe(true);
    g.release();
    await settle();
    expect([t.store.readAccount().upgrades[UNIT]?.[TRACK], t.store.readAccount().balance]).toEqual([2, 100 + PRICE]);
    expect(t.rung().querySelectorAll('[data-legacy]')).toHaveLength(0);
    expect(t.line()).toBe('');
  });

  it('Switch carries the option chosen, and the card shows it only once the server answered', async () => {
    const t = await tab(keptServer());
    const g = gate();
    t.net.hold = g.promise;
    await t.press(2);
    expect([t.sent, t.store.readAccount().picks?.[UNIT]]).toEqual([[{ action: 'switch', unitId: UNIT, track: TRACK, pick: 2 }], undefined]);
    g.release();
    await settle();
    expect([t.store.readAccount().picks?.[UNIT], balanceOf(t.server), t.line()]).toEqual([{ [TRACK]: 2 }, 100, '']);
  });
});

describe('offline, refused and unanswered change nothing on the player side', () => {
  it.each([
    ['the server holds the credits', true],
    ['the credits are local', false],
  ])('offline, %s: the card says so, the buttons stay open and a press sends nothing', async (_n, open) => {
    const t = await tab(keptServer(open));
    t.net.online = false;
    t.flow.notify();
    await settle();
    expect([t.line(), t.off()]).toEqual([UNREACHED, [false, false, false]]);
    await t.press('return');
    expect([t.line(), t.off(), t.sent.length, balanceOf(t.server)]).toEqual([UNREACHED, [false, false, false], 0, 100]);
    // The connection is back and nothing in the app hears that: the same button sends.
    t.net.online = true;
    await t.press('return');
    expect([t.line(), t.sent.length, balanceOf(t.server)]).toEqual(['', 1, 100 + PRICE]);
  });

  // Nothing redraws the Garage when the connection drops or returns, so "Try again in a moment" must be possible where it says so.
  it('offline before anything redraws: a press says so, sends nothing, and the buttons stay open for the next', async () => {
    const t = await tab(keptServer());
    t.net.online = false;
    await t.press('return');
    expect([t.line(), t.off(), t.sent.length, balanceOf(t.server)]).toEqual([UNREACHED, [false, false, false], 0, 100]);
    t.net.online = true;
    await t.press('return');
    expect([t.line(), t.sent.length, balanceOf(t.server)]).toEqual(['', 1, 100 + PRICE]);
  });

  it('a device running from its cache (no flow): the same sentence, open buttons, and no local write', async () => {
    const t = await tab(keptServer(), { offlineMode: true });
    expect([t.line(), t.off()]).toEqual([UNREACHED, [false, false, false]]);
    await t.press('return');
    expect(await t.controls.onLegacy(UNIT, TRACK, 'return')).toMatchObject({ landed: false, fault: 'offline' });
    expect([t.line(), t.off(), t.sent.length, t.store.readAccount().balance]).toEqual([UNREACHED, [false, false, false], 0, 100]);
  });

  it('refused and the offer is gone (another device already chose): no error, only what the server holds', async () => {
    const t = await tab(keptServer());
    // Elsewhere: the same member switched to option 1.
    t.server.credits = { ...(t.server.credits as NonNullable<Server['credits']>), picks: { [UNIT]: { [TRACK]: 1 } }, legacy: {}, revision: 2 };
    await t.press('return');
    expect([t.sent.length, t.line(), balanceOf(t.server)]).toEqual([1, '', 100]);
    expect([t.store.readAccount().picks?.[UNIT], t.rung().querySelectorAll('button[data-legacy]').length]).toEqual([{ [TRACK]: 1 }, 0]);
  });

  it.each([
    ['the server refuses', (n: Net) => void (n.refuse = true)],
    ['the request is lost before the server acts', (n: Net) => void (n.lose = 'dropped')],
  ])('%s and the offer still stands: "did not work", and the buttons are open for the next try', async (_n, broken) => {
    const t = await tab(keptServer());
    broken(t.net);
    await t.press('return');
    expect([t.line(), t.store.readAccount().upgrades[UNIT]?.[TRACK], t.off()]).toEqual([FAILED, 3, [false, false, false]]);
    t.net.refuse = false;
    t.net.lose = null;
    await t.press('return');
    expect([t.line(), t.sent.length, balanceOf(t.server)]).toEqual(['', 2, 100 + PRICE]);
  });

  it('no answer but the server did act: the re-read shows it, no failure line, and there is nothing to press twice', async () => {
    const t = await tab(keptServer());
    t.net.lose = 'applied';
    await t.press('return');
    expect([t.line(), t.store.readAccount().upgrades[UNIT]?.[TRACK], balanceOf(t.server)]).toEqual(['', 2, 100 + PRICE]);
    expect(t.rung().querySelectorAll('[data-legacy]')).toHaveLength(0);
  });

  it('no answer and the account cannot be re-read: the card claims neither, the buttons stay closed and nothing more is sent', async () => {
    const t = await tab(keptServer());
    t.net.lose = 'applied';
    t.net.stateDown = true;
    await t.press('return');
    expect([t.line(), t.off()]).toEqual([NO_ANSWER, [true, true, true]]);
    // The connection coming and going does not reopen them, and does not replace the sentence.
    t.net.online = false;
    t.flow.notify();
    await settle();
    t.net.online = true;
    t.net.lose = null;
    t.flow.notify();
    await settle();
    await t.press('return');
    expect(await t.flow.moveBranch('return', UNIT, TRACK)).toBe('unknown');
    expect([t.line(), t.off(), t.sent.length]).toEqual([NO_ANSWER, [true, true, true], 1]);
    // Opened again while the account still cannot be read: the same.
    await t.reopen();
    expect([t.line(), t.off()]).toEqual([NO_ANSWER, [true, true, true]]);
  });

  it.each([
    ['it went through', 'applied' as const, 2, 100 + PRICE, 0],
    ['it did not', 'dropped' as const, 3, 100, 3],
  ])('opening the Garage again reads the account and shows the true result: %s', async (_n, lose, tier, balance, buttons) => {
    const t = await tab(keptServer());
    t.net.lose = lose;
    t.net.stateDown = true;
    await t.press('return');
    t.net.stateDown = false;
    t.net.lose = null;
    await t.reopen();
    expect([t.store.readAccount().upgrades[UNIT]?.[TRACK], t.store.readAccount().balance, t.line()]).toEqual([tier, balance, '']);
    const drawn = [...t.rung().querySelectorAll<HTMLButtonElement>('button[data-legacy]')];
    expect([drawn.length, drawn.filter((x) => x.disabled).length]).toEqual([buttons, 0]);
  });
});

// The card is taller than the board at 720 lines, so the line under a pressed button can be below the fold (measured: 62% of
// it in view at 900x720). jsdom has no `scrollIntoView`; the spy stands in for the browser's.
describe('what the card says is brought into view', () => {
  let shown: unknown[] = [];
  beforeEach(() => {
    shown = [];
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement, o?: unknown) {
      if (this.className === 'rl-garage__fork-legacy-said') shown.push([this.textContent, o]);
    };
  });
  afterEach(() => {
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  });
  const near = { block: 'nearest' };

  it('while the request is out and when it is answered, and not on a later redraw', async () => {
    const t = await tab(keptServer());
    const g = gate();
    t.net.hold = g.promise;
    t.net.lose = 'dropped';
    await t.press('return');
    expect(shown.at(-1)).toEqual([WAITING, near]);
    g.release();
    await settle();
    expect(shown.at(-1)).toEqual([FAILED, near]);
    // The player scrolls on: a redraw for something else must not pull the board back.
    shown = [];
    t.flow.notify();
    await settle();
    expect(shown).toEqual([]);
  });

  it('a press answered offline', async () => {
    const t = await tab(keptServer());
    t.net.online = false;
    await t.press('return');
    expect(shown.at(-1)).toEqual([UNREACHED, near]);
  });
});

describe('another answer can bring an unconfirmed result in', () => {
  it('a credit Buy on another track shows the move went through, and the sentence goes', async () => {
    const t = await tab(keptServer(true, 500));
    t.net.lose = 'applied';
    t.net.stateDown = true;
    await t.press('return');
    expect(t.line()).toBe(NO_ANSWER);
    t.net.lose = null;
    t.net.stateDown = false;
    t.buy('firepower')?.click();
    await settle();
    expect([t.line(), t.rung().querySelectorAll('[data-legacy]').length]).toEqual(['', 0]);
  });
});

describe('twice and at once', () => {
  it('a second ask while the first is in the air is not sent', async () => {
    const t = await tab(keptServer());
    const g = gate();
    t.net.hold = g.promise;
    const first = t.flow.moveBranch('return', UNIT, TRACK);
    const second = t.flow.moveBranch('return', UNIT, TRACK);
    await settle();
    g.release();
    expect([await first, await second, t.sent.length, balanceOf(t.server)]).toEqual([null, 'syncing', 1, 100 + PRICE]);
  });

  it.each([
    ['with web locks', true],
    ['without web locks', false],
  ])('two tabs %s both press Return: one refund', async (_n, locked) => {
    const server = keptServer();
    const sent: Sent[] = [];
    const storage = memStorage();
    const locks = locked ? sharedLocks() : undefined;
    const a = await tab(server, { sent, storage, locks, tabId: 'A' });
    const b = await tab(server, { sent, storage, locks, tabId: 'B' });
    // The second tab's Garage is drawn first, so both buttons are pressed on the state from before either answer.
    const first = a.flow.moveBranch('return', UNIT, TRACK);
    const second = b.flow.moveBranch('return', UNIT, TRACK);
    const faults = await Promise.all([first, second]);
    await settle();
    expect([sent.length, balanceOf(server)]).toEqual([2, 100 + PRICE]);
    expect([a.store.readAccount().balance, b.store.readAccount().balance]).toEqual([100 + PRICE, 100 + PRICE]);
    // The loser is refused, reads again, finds the offer gone and says nothing.
    expect(faults.map((f) => f ?? 'done')).toEqual(['done', 'done']);
  });

  it('a screen redraw while the request is in the air keeps the buttons off and sends once', async () => {
    const t = await tab(keptServer());
    const g = gate();
    t.net.hold = g.promise;
    await t.press('return');
    t.flow.notify();
    await settle();
    await t.press('return');
    expect([t.sent.length, t.btn('return')?.disabled]).toEqual([1, true]);
    g.release();
    await settle();
  });
});

it('main.ts hands the Garage the member’s controls, with the guest write as the guest’s only', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const main = readFileSync(resolve(__dirname, '../main.ts'), 'utf8');
  expect(main).toMatch(/\.\.\.\(ledgerStore\.available\n\s+\? legacyControls<GarageState>\(garageMode, now, \(unitId, track, action, pick\) => \{\n\s+const out = legacyOnStore\(/);
  expect(main).not.toMatch(/garageMode\.mode === 'guest'\n\s+\? \(unitId, track, action, pick\)/);
});
