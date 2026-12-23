import { describe, expect, it } from 'vitest';
import en from '../i18n/en.json';
import { t } from '../i18n/t';
import { OFFICER_ORDER_IDS, officerCard, officerChips, officerSeconds, refusalLine, type OfficerFacts, type OfficerRefusal } from './officer-card';

// GH-2845. Every expected value is a literal, and every line is read through the real catalogue.
const MAYA: OfficerFacts = {
  name: 'Maya', branch: 'infantry', down: false, pinned: false, inside: false, helped: 3,
  orders: [
    { id: 'rally', uses: { left: 2, max: 2 }, waitTicks: 0, intel: null, hulls: null },
    { id: 'assault_order', uses: { left: 1, max: 1 }, waitTicks: 0, intel: null, hulls: null },
  ],
};
const sagi = (cost: number, have: number, waitTicks = 0): OfficerFacts => ({
  ...MAYA, name: 'Sagi', branch: 'fires', helped: 1, orders: [{ id: 'call_strike', uses: null, waitTicks, intel: { cost, have }, hulls: null }],
});
const says = (f: OfficerFacts): string => { const s = officerCard(f).status; return t(s.key, s.params); };

describe('officerCard', () => {
  it('a fresh Maya shows 2 of 2 rallies and one assault, both ready', () => {
    const c = officerCard(MAYA);
    expect(c.orders.map((o) => [o.id, o.pips, o.wait, o.inert])).toEqual([['rally', { left: 2, max: 2 }, 0, false], ['assault_order', { left: 1, max: 1 }, 0, false]]);
    expect(t(c.branch)).toBe('Officer · Infantry');
  });
  it('the status line, state by state, the worst first', () => {
    expect(says(MAYA)).toBe('Commanding · 3 under command');
    expect(says({ ...MAYA, helped: 0 })).toBe('Commanding · no one in range');
    expect(says({ ...MAYA, pinned: true })).toBe('Pinned · not commanding');
    expect(says({ ...MAYA, pinned: true, inside: true })).toBe('Inside · not commanding');
    expect(says({ ...MAYA, pinned: true, inside: true, down: true })).toBe('Down · orders off');
    expect(says(sagi(0, 0))).toBe('Observing · 1 mortar or gun helped');
    expect(says({ ...sagi(0, 0), helped: 0 })).toBe('Observing · 0 mortars or guns helped');
  });
  it('an order that would change nothing is dim: spent, cooling, unaffordable, no smoke, or its officer silent', () => {
    const inert = (f: OfficerFacts): boolean => officerCard(f).orders[0].inert;
    const rally = MAYA.orders[0];
    expect(inert({ ...MAYA, orders: [{ ...rally, uses: { left: 0, max: 2 } }] })).toBe(true);
    expect(inert({ ...MAYA, orders: [{ ...rally, waitTicks: 1 }] })).toBe(true);
    expect(inert(sagi(250, 249))).toBe(true);
    expect(inert(sagi(250, 250))).toBe(false);
    expect(inert({ ...MAYA, orders: [{ ...rally, id: 'smoke_and_bound', uses: null, hulls: 0 }] })).toBe(true);
    expect(inert({ ...MAYA, orders: [{ ...rally, id: 'smoke_and_bound', uses: null, hulls: 1 }] })).toBe(false);
    for (const k of ['down', 'pinned', 'inside'] as const) expect(inert({ ...MAYA, [k]: true }), k).toBe(true);
  });
  it('the small line: the next call, free and then its price; a fallen officer sits out', () => {
    const sub = (f: OfficerFacts): string | null => { const s = officerCard(f).sub; return s && t(s.key, s.params); };
    expect(sub(sagi(0, 0))).toBe('Next call: free');
    expect(sub(sagi(250, 0))).toBe('Next call: 250 intel');
    expect(sub({ ...sagi(250, 0), down: true })).toBe('Sits out the next won mission');
    expect(sub(MAYA)).toBeNull();
  });
  it('a wait is rounded up, so it never reads 0 while it holds', () => {
    expect([0, 1, 20, 21, 600].map(officerSeconds)).toEqual([0, 1, 1, 2, 30]);
  });
});

describe('officerChips', () => {
  const none = { under: null, recovering: false, working: false, spottedBy: null, digTicks: 0, dugIn: false };
  const read = (over: object): string[] => officerChips({ ...none, ...over }).map((c) => t(c.key, c.params));
  it('says what he is doing for the unit, and nothing for one he does not help', () => {
    expect(read({})).toEqual([]);
    expect(read({ under: 'Maya', recovering: true })).toEqual(['Under command: Maya', 'Recovering faster']);
    expect(read({ under: 'Dalia', working: true, digTicks: 240 })).toEqual(['Under command: Dalia', 'Working faster', 'Digging in · 12 s']);
    expect(read({ digTicks: 0, dugIn: true })).toEqual(['Dug in · light cover']);
    expect(read({ spottedBy: 'Sagi' })).toEqual(['Sagi sees the target']);
  });
});

describe('the catalogue', () => {
  const cat = en as Record<string, string>;
  it('words every refusal the sim and the app can raise', () => {
    const say = (order: Parameters<typeof refusalLine>[0], why: OfficerRefusal, wait = 0): string => { const l = refusalLine(order, why, 'Maya', wait); return t(l.key, l.params); };
    expect(say('rally', 'pinned')).toBe('Maya is pinned');
    expect(say('rally', 'no_charges')).toBe('none left this mission');
    expect(say('rally', 'cooling', 241)).toBe('ready in 13 s');
    expect(say('rally', 'buried')).toBe('Maya is underground');
    expect(say('rally', 'carried')).toBe('Maya is aboard a vehicle');
    expect(say('rally', 'garrisoned')).toBe('Maya is in a building');
    expect(say('rally', 'no_one')).toBe('no pinned infantry near Maya');
    expect(say('assault_order', 'no_one')).toBe('select infantry near Maya first');
    expect(say('dig_in', 'no_one')).toBe('no infantry standing still near Maya');
    expect(say('call_strike', 'no_sight')).toBe('Maya cannot see that point');
    expect(say('call_strike', 'no_intel')).toBe('not enough intel');
    expect(say('smoke_and_bound', 'no_smoke')).toBe('no vehicle near Maya has smoke ready');
  });
  it('names and explains every order, and holds no placeholder', () => {
    for (const id of OFFICER_ORDER_IDS) for (const k of [`hud.officer.order.${id}`, `hud.officer.tip.${id}`]) expect(cat[k], k).toBeTruthy();
    expect(Object.entries(cat).filter(([, v]) => v.includes('[[')).map(([k]) => k)).toEqual([]);
  });
});
