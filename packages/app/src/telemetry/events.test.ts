import { describe, it, expect } from 'vitest';
import { TELEMETRY_ORDER_VERBS, isTelemetryEvent, type TelemetryEnvelope, type TelemetryOrderVerb } from '@lions/data/telemetry';
import { INTENT_KINDS, type PlayerIntent } from '../input/intents';
import { SUPPORT, SUPPORT_KINDS } from '../ui/support-kinds';
import * as ev from './events';

const env: TelemetryEnvelope = {
  v: 1, player: '0f8fad5b-d9cb-469f-a165-70867728950e', session: '7c9e6679-7425-40de-944b-e07fc1f90ae7', build: '0.78.0', t: 1,
};
const view = (over: Partial<ev.RuntimeView> = {}): ev.RuntimeView => ({
  tick: 6000, result: 'ongoing', defeatCause: undefined, roe: 93.6, fielded: 12, lost: 2,
  objectives: [
    { id: 'hold_gate', type: 'hold_for', primary: true, status: 'complete' },
    { id: 'evac', type: 'evacuate_before', primary: false, status: 'active' },
  ],
  ...over,
});

describe('event builders', () => {
  it('every builder produces an event the contract accepts', () => {
    const all = [
      ev.sessionStart(env, 'menu', 'three', [1440.6, 900.2], false),
      ev.heartbeat(env, 'beit_sahwan_breach', 1200),
      ev.tutorialStep(env, 3, 14, 8123.7),
      ev.missionStart(env, 'beit_sahwan_breach', true),
      ev.objectiveEvent(env, 'beit_sahwan_breach', view(), 'hold_gate', 'complete', 4000),
      ev.missionEnd(env, 'beit_sahwan_breach', view({ result: 'victory' }), false),
      ev.missionEnd(env, 'beit_sahwan_breach', view({ result: 'defeat', defeatCause: { objective: 'evac' } }), false),
      ev.missionEnd(env, 'beit_sahwan_breach', view(), true),
      ev.campaignProgress(env, 'beit_sahwan_breach', 1),
    ];
    for (const e of all) expect(isTelemetryEvent(e), JSON.stringify(e)).toBe(true);
  });

  it('rounds non-integers the contract requires as integers', () => {
    const e = ev.missionEnd(env, 'm', view({ result: 'victory' }), false);
    expect(e).toMatchObject({ roe: 94, objectivesDone: 1, objectivesTotal: 2 });
  });

  it('marks a mission still running at teardown as abandoned, with no cause', () => {
    const e = ev.missionEnd(env, 'm', view(), true);
    expect(e).toMatchObject({ result: 'abandoned' });
    expect('cause' in e).toBe(false);
  });

  it('flattens a defeat cause', () => {
    expect(ev.causeString('force_destroyed')).toBe('force_destroyed');
    expect(ev.causeString('withdrawn')).toBe('withdrawn');
    expect(ev.causeString({ objective: 'evac' })).toBe('objective:evac');
    expect(ev.causeString(undefined)).toBeUndefined();
  });

  it('returns null for an objective the runtime does not list', () => {
    expect(ev.objectiveEvent(env, 'm', view(), 'nope', 'failed', 1)).toBeNull();
  });

  it('classifies screens from the router path', () => {
    const s = (p: string) => ev.screenFor(p, '/', 'beit_sahwan_0_tutorial');
    expect(s('/')).toBe('menu');
    expect(s('/campaign')).toBe('campaign');
    expect(s('/brigade')).toBe('brigade');
    expect(s('/mission/beit_sahwan_breach')).toBe('mission');
    expect(s('/mission/beit_sahwan_0_tutorial')).toBe('tutorial');
    expect(s('/free-play')).toBe('sandbox');
    expect(s('/free-play/tel_marum')).toBe('sandbox');
    expect(s('/settings')).toBe('other');
    expect(ev.screenFor('/roaring-lions/campaign', '/roaring-lions/', 'x')).toBe('campaign');
  });
});

const acct = {
  balance: 340, earned_total: 900,
  unlocks: ['mbt_lavi', 'apc_eitan', 'mbt_lavi'],
  upgrades: { inf_squad: { sensors: 1, armour: 2, firepower: 0 }, 'Bad Unit': { armour: 1 }, at_team: { 'fire power': 1 } },
};

describe('account snapshot (GH-254)', () => {
  it('flattens tiers, sorts, drops tier 0 and anything that is not an id, and dedupes unlocks', () => {
    expect(ev.accountSnapshot(acct)).toEqual({
      credits: 340, earned: 900, unlocks: ['apc_eitan', 'mbt_lavi'], tiers: ['inf_squad.armour.2', 'inf_squad.sensors.1'],
    });
  });

  describe('branched tiers (GH-1384)', () => {
    const FORK = { fx_tank: { firepower: { tier: 3, price: 950 }, armour: { tier: 3, price: 770 } } };
    const held = { balance: 0, earned_total: 0, unlocks: [], upgrades: { fx_tank: { firepower: 3, armour: 3, sensors: 2 } }, picks: { fx_tank: { firepower: 2 as const, armour: 1 as const } } };

    it('names the branch on a branched tier only: pick 1 is a, pick 2 is b, per track, and an unbranched tier is plain', () => {
      expect(ev.accountSnapshot(held, FORK).tiers).toEqual(['fx_tank.armour.3a', 'fx_tank.firepower.3b', 'fx_tank.sensors.2']);
    });
    it('a tier BELOW the branched one carries no letter, and neither does a branched tier with no pick', () => {
      expect(ev.tierLabel('fx_tank', 'firepower', 2, 2, FORK)).toBe('fx_tank.firepower.2');
      expect(ev.tierLabel('fx_tank', 'firepower', 3, undefined, FORK)).toBe('fx_tank.firepower.3');
      expect(ev.tierLabel('fx_tank', 'firepower', 3, 1, FORK)).toBe('fx_tank.firepower.3a');
    });
    it('closed (the shipped table is empty), the strings are dev\'s whatever the picks say', () => {
      expect(ev.accountSnapshot(held).tiers).toEqual(['fx_tank.armour.3', 'fx_tank.firepower.3', 'fx_tank.sensors.2']);
      expect(ev.tierLabel('mbt_lavi', 'firepower', 3, 2)).toBe('mbt_lavi.firepower.3');
    });
    it('the contract accepts the lettered strings as a tier and as a purchase item, and still refuses a letter that is not a or b', () => {
      const s = ev.accountSnapshot(held, FORK);
      expect(isTelemetryEvent(ev.accountEvent(env, 'purchase', s, { item: 'fx_tank.firepower.3b', price: 950 }))).toBe(true);
      const bad = ev.accountEvent(env, 'purchase', s, { item: 'fx_tank.firepower.3c', price: 950 });
      expect('item' in bad).toBe(false);
      expect(isTelemetryEvent({ ...ev.accountEvent(env, 'reset', s), tiers: ['fx_tank.firepower.3c'] })).toBe(false);
    });
  });

  it('every account builder output passes the contract', () => {
    const s = ev.accountSnapshot(acct);
    const all = [
      ev.accountEvent(env, 'mission_start', s, { mission: 'beit_sahwan_breach' }),
      ev.accountEvent(env, 'payout', s, { mission: 'beit_sahwan_breach', paid: 120.4 }),
      ev.accountEvent(env, 'purchase', s, { item: 'inf_squad.armour.2', price: 175 }),
      ev.accountEvent(env, 'purchase', s, { item: 'mbt_lavi', price: 900 }),
      ev.accountEvent(env, 'reset', ev.accountSnapshot({ balance: 0, earned_total: 0, unlocks: [], upgrades: {} })),
    ];
    for (const e of all) expect(isTelemetryEvent(e), JSON.stringify(e)).toBe(true);
  });

  it('drops an item that is not an id rather than sending text', () => {
    const e = ev.accountEvent(env, 'purchase', ev.accountSnapshot(acct), { item: 'Lavi MBT', price: 900 });
    expect('item' in e).toBe(false);
    expect(isTelemetryEvent(e)).toBe(true);
  });

  it('caps a hand-edited account at the contract limits instead of losing the event', () => {
    const many = Array.from({ length: 80 }, (_, i) => `unit_${i}`);
    const s = ev.accountSnapshot({ balance: 1, earned_total: 1, unlocks: many, upgrades: {} });
    expect(s.unlocks).toHaveLength(64);
    expect(isTelemetryEvent(ev.accountEvent(env, 'reset', s))).toBe(true);
  });
});

/** One intent of each kind, so the verb table is pinned against INTENT_KINDS itself. */
function sample(kind: PlayerIntent['kind']): PlayerIntent {
  switch (kind) {
    case 'select': return { kind, ids: [1], via: 'click' };
    case 'order': return { kind, verb: 'attackMove', ids: [1], x: 1, y: 1, append: false };
    case 'attack': return { kind, ids: [1], target: 5 };
    case 'rescue': return { kind, ids: [1], target: 5 };
    case 'tend': return { kind, ids: [1], target: 5 };
    case 'repair': return { kind, ids: [1], target: 5 };
    case 'garrison': return { kind, ids: [1], structure: 2 };
    case 'demolish': return { kind, ids: [1], structure: 2 };
    case 'chargeTunnel': return { kind, ids: [1], tunnel: 0 };
    case 'defuse': return { kind, ids: [1], device: 0 };
    case 'enterTunnel': return { kind, ids: [1], tunnel: 0 };
    case 'vent': return { kind, ids: [1], mode: 'raid' };
    case 'mount': return { kind, riders: [1], carrier: 2 };
    case 'dismount': return { kind, carriers: [2] };
    case 'smoke': return { kind, ids: [1], x: 1, y: 1 };
    case 'halt': return { kind, ids: [1] };
    case 'patrol': return { kind, ids: [1], points: [{ x: 1, y: 1 }, { x: 4, y: 1 }] };
    case 'group': return { kind, slot: 1, action: 'assign' };
    case 'overlay': return { kind, on: true };
    case 'support': return { kind, call: 'air_strike', x: 1, y: 1, accepted: true };
  }
}

describe('order verbs (GH-254, D2: per intent)', () => {
  it('maps every intent kind: commands to their verb, presentation to null', () => {
    expect(Object.fromEntries(INTENT_KINDS.map((k) => [k, ev.orderVerbOf(sample(k))]))).toEqual({
      select: null, order: 'attackMove', attack: 'attack', rescue: null, tend: null, repair: null, garrison: 'garrison', demolish: 'demolish', chargeTunnel: 'chargeTunnel',
      enterTunnel: null, vent: null,
      mount: 'mount', dismount: 'dismount', smoke: 'smoke', halt: 'halt', patrol: null, group: null, overlay: null, support: 'strike',
      defuse: null, // GH-7 S3: not a contract verb yet
    });
  });

  it('a plain move is move, a sweep is sweep, and a refused support call is not an order', () => {
    expect(ev.orderVerbOf({ kind: 'order', verb: 'move', ids: [1], x: 0, y: 0, append: true })).toBe('move');
    expect(ev.orderVerbOf({ kind: 'support', call: 'drone_sweep', x: 0, y: 0, accepted: true })).toBe('sweep');
    expect(ev.orderVerbOf({ kind: 'support', call: 'air_strike', x: 0, y: 0, accepted: false })).toBeNull();
  });

  // GH-3252: the list is written out here, in order. A verb moved, renamed or dropped orphans every count stored under it,
  // and a verb added in the middle is told apart from one appended. A new verb goes at the end, here and there.
  it('the order verbs are these, in this order, with breach where it has been since it was added', () => {
    expect([...TELEMETRY_ORDER_VERBS]).toEqual([
      'move', 'attackMove', 'attack', 'garrison', 'demolish', 'chargeTunnel', 'mount', 'dismount', 'smoke', 'halt',
      'strike', 'sweep', 'barrage', 'smokeScreen', 'breach',
    ]);
  });

  it('maps an accepted support call of each kind to its table verb, a refused one to null (S-F)', () => {
    for (const call of SUPPORT_KINDS) {
      const verb = ev.orderVerbOf({ kind: 'support', call, x: 0, y: 0, accepted: true });
      expect(verb, call).toBe(SUPPORT[call].verb);
      // The table is also pinned by literals: an oracle that reads the table it
      // checks cannot fail when the table is wrong.
      expect(verb, call).toBe(
        { smoke_screen: 'smokeScreen', mortar_barrage: 'barrage', drone_sweep: 'sweep', air_strike: 'strike' }[call]
      );
      expect(TELEMETRY_ORDER_VERBS as readonly string[], call).toContain(verb);
      expect(ev.orderVerbOf({ kind: 'support', call, x: 0, y: 0, accepted: false }), call).toBeNull();
    }
  });

  it('tallyVerb counts, and refuses a key that is not a real order verb', () => {
    const m: Partial<Record<TelemetryOrderVerb, number>> = {};
    ev.tallyVerb(m, 'move');
    ev.tallyVerb(m, 'move');
    ev.tallyVerb(m, 'Lavi MBT');
    expect(m).toEqual({ move: 2 });
  });

  it('tallyVerb refuses a unit-id-shaped key that is not one of the twelve verbs, even though it would pass the unit-id pattern', () => {
    const m: Partial<Record<TelemetryOrderVerb, number>> = {};
    ev.tallyVerb(m, 'mbt_lavi');
    expect(m).toEqual({});
  });
});

describe('tallyUnit', () => {
  it('counts a unit id, and refuses anything that fails the unit-id pattern', () => {
    const m: Record<string, number> = {};
    ev.tallyUnit(m, 'mbt_lavi');
    ev.tallyUnit(m, 'mbt_lavi');
    ev.tallyUnit(m, 'Lavi MBT');
    expect(m).toEqual({ mbt_lavi: 2 });
  });
});

describe('the loadout and the counts ride on start and end (R-1)', () => {
  it('mission_start carries deployed and fromRoster, and passes the contract', () => {
    const e = ev.missionStart(env, 'beit_sahwan_breach', false, { deployed: { inf_squad: 3 }, fromRoster: { inf_squad: 2 } });
    expect(e).toMatchObject({ deployed: { inf_squad: 3 }, fromRoster: { inf_squad: 2 } });
    expect(isTelemetryEvent(e)).toBe(true);
  });

  it('mission_start without a loadout is the old shape exactly', () => {
    const e = ev.missionStart(env, 'm', false);
    expect('deployed' in e || 'fromRoster' in e).toBe(false);
  });

  it('mission_end carries the counts with zero entries dropped, even when both maps end up empty', () => {
    const e = ev.missionEnd(env, 'm', view({ result: 'victory' }), false, { bought: { inf_squad: 0, mbt_lavi: 1 }, orders: { move: 3, halt: 0 } });
    const body = e as unknown as { bought: unknown; orders: unknown };
    expect(body.bought).toEqual({ mbt_lavi: 1 });
    expect(body.orders).toEqual({ move: 3 });
    const empty = ev.missionEnd(env, 'm', view(), true, { bought: {}, orders: {} });
    const emptyBody = empty as unknown as { bought: unknown; orders: unknown };
    expect(emptyBody.bought).toEqual({});
    expect(emptyBody.orders).toEqual({});
    expect(isTelemetryEvent(e) && isTelemetryEvent(empty)).toBe(true);
  });
});

describe('accountEvent enforces reason-specific fields (GH-254 T2 fix round 2, item 1)', () => {
  it('throws on a purchase missing item or price -- a purchase with neither is a caller bug, not an event to send half-built', () => {
    const s = ev.accountSnapshot(acct);
    expect(() => ev.accountEvent(env, 'purchase', s, { price: 100 })).toThrow();
    expect(() => ev.accountEvent(env, 'purchase', s, { item: 'mbt_lavi' })).toThrow();
    expect(() => ev.accountEvent(env, 'purchase', s, {})).toThrow();
  });

  it('throws on a payout missing paid', () => {
    const s = ev.accountSnapshot(acct);
    expect(() => ev.accountEvent(env, 'payout', s, { mission: 'beit_sahwan_breach' })).toThrow();
    expect(() => ev.accountEvent(env, 'payout', s, {})).toThrow();
  });

  it('does not throw on a well-formed purchase or payout', () => {
    const s = ev.accountSnapshot(acct);
    expect(() => ev.accountEvent(env, 'purchase', s, { item: 'mbt_lavi', price: 900 })).not.toThrow();
    expect(() => ev.accountEvent(env, 'payout', s, { paid: 50 })).not.toThrow();
  });

  it('a reset carries none of item, price or paid, even when the caller supplies them', () => {
    const s = ev.accountSnapshot(acct);
    const e = ev.accountEvent(env, 'reset', s, { item: 'mbt_lavi', price: 900, paid: 50 });
    expect('item' in e).toBe(false);
    expect('price' in e).toBe(false);
    expect('paid' in e).toBe(false);
    expect(isTelemetryEvent(e)).toBe(true);
  });

  it('a purchase drops a supplied paid, and a payout drops a supplied item and price', () => {
    const s = ev.accountSnapshot(acct);
    const purchase = ev.accountEvent(env, 'purchase', s, { item: 'mbt_lavi', price: 900, paid: 50 });
    expect('paid' in purchase).toBe(false);
    const payout = ev.accountEvent(env, 'payout', s, { paid: 50, item: 'mbt_lavi', price: 900 });
    expect('item' in payout).toBe(false);
    expect('price' in payout).toBe(false);
    expect(isTelemetryEvent(purchase) && isTelemetryEvent(payout)).toBe(true);
  });
});

describe('tallyVerb refuses anything that is not a real order verb (GH-254 T2 fix round 2, item 3)', () => {
  it('a junk key that used to pass a bare-alpha check never reaches the map', () => {
    const m: Partial<Record<TelemetryOrderVerb, number>> = {};
    ev.tallyVerb(m, 'Sweep'); // capitalised -- not the verb 'sweep', and uppercase fails the unit-id pattern too
    ev.tallyVerb(m, 'NotAVerb');
    ev.tallyVerb(m, 'sweep');
    expect(m).toEqual({ sweep: 1 });
  });

  it('accepts every real order verb, mixed case included', () => {
    const m: Partial<Record<TelemetryOrderVerb, number>> = {};
    ev.tallyVerb(m, 'attackMove');
    ev.tallyVerb(m, 'chargeTunnel');
    expect(m).toEqual({ attackMove: 1, chargeTunnel: 1 });
  });
});

describe('account snapshot caps and clamps (GH-254 T2 fix round 2, item 4)', () => {
  it('caps tiers at MAX_TIERS (256) instead of dropping the account event', () => {
    const upgrades: Record<string, Record<string, number>> = {};
    for (let i = 0; i < 300; i++) upgrades[`unit_${i}`] = { armour: 1 };
    const s = ev.accountSnapshot({ balance: 1, earned_total: 1, unlocks: [], upgrades });
    expect(s.tiers).toHaveLength(256);
    expect(isTelemetryEvent(ev.accountEvent(env, 'reset', s))).toBe(true);
  });

  it('clamps credits, earned, price and paid at COUNT_MAX (100000) rather than rejecting the event', () => {
    const s = ev.accountSnapshot({ balance: 500_000, earned_total: 500_000, unlocks: [], upgrades: {} });
    const reset = ev.accountEvent(env, 'reset', s) as unknown as { credits: number; earned: number };
    expect(reset.credits).toBe(100_000);
    expect(reset.earned).toBe(100_000);
    const purchase = ev.accountEvent(env, 'purchase', s, { item: 'mbt_lavi', price: 999_999 }) as unknown as { price: number };
    expect(purchase.price).toBe(100_000);
    const payout = ev.accountEvent(env, 'payout', s, { paid: 999_999 }) as unknown as { paid: number };
    expect(payout.paid).toBe(100_000);
    expect(isTelemetryEvent(reset) && isTelemetryEvent(purchase) && isTelemetryEvent(payout)).toBe(true);
  });
});
