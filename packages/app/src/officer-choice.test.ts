// GH-2847 (officers S11): who the deploy screen offers, and who it opens on.
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import type { UnlockGate } from '@lions/sim';
import { OR_LEDGER, RONEN, officerRuntimeWorld } from '../../sim/src/officer-runtime-world.test-helper';
import type { CampaignLedger, OfficerRecord } from './ledger-store';
import { LAST_OFFICER_KEY, hasPlace, lastOfficer, officerRow, officerSent, rememberOfficer } from './officer-choice';

const MAYA = { id: 'officer_infantry', name: 'Maya Pereg', unlock: { bought: true } as UnlockGate };
const DALIA = { id: 'officer_engineer', name: 'Dalia Charsit', unlock: { bought: true } as UnlockGate };
const RONEN_U = { id: 'officer_armour', name: 'Ronen Heled', unlock: { bought: true } as UnlockGate };
const LOCKED = { id: 'officer_fires', name: 'Sagi Sharav', unlock: { starsMin: 20 } as UnlockGate };
const MISSION = { officer_slots: 1, starting_force: [{ unit: 'inf_squad', count: 2 }, { unit: 'mbt_lavi', count: 1 }] };
const led = (...rows: OfficerRecord[]): CampaignLedger => ({ 'roster.officers': rows });
const out = (id: string): OfficerRecord => ({ id, missions: 2, out: 1, wounded_in: 'qarn_hadid_2' });
const row = (over: Partial<Parameters<typeof officerRow>[0]> = {}) => officerRow({ mission: MISSION, ledger: {}, officers: [MAYA, DALIA], last: null, ...over });

describe('who is offered', () => {
  it('no row on a mission without a slot, and none before an officer is opened', () => {
    expect(row({ mission: { ...MISSION, officer_slots: undefined } })).toBeNull();
    expect(row({ mission: { ...MISSION, officer_slots: 0 } })).toBeNull();
    expect(row({ officers: [LOCKED] })).toBeNull();
    expect(row({ officers: [] })).toBeNull();
  });
  it('the opened ones by first name with their service, and never a locked one', () => {
    const v = row({ officers: [MAYA, LOCKED, DALIA], ledger: led({ id: MAYA.id, missions: 4, out: 0 }) });
    expect(v?.options).toEqual([
      { id: 'officer_infantry', name: 'Maya', missions: 4, woundedIn: null, takesPlace: false },
      { id: 'officer_engineer', name: 'Dalia', missions: 0, woundedIn: null, takesPlace: false },
    ]);
  });
  it('a wounded one stays in the row with where she fell; an old record without it still counts as wounded', () => {
    expect(row({ ledger: led(out(DALIA.id)) })?.options[1]).toMatchObject({ name: 'Dalia', missions: 2, woundedIn: 'qarn_hadid_2' });
    expect(row({ ledger: led({ id: DALIA.id, missions: 2, out: 1 }) })?.options[1].woundedIn).toBe('');
  });
  it('Ronen is offered only where he can take a Lavi\'s place, and the row says so where he cannot', () => {
    expect(row({ officers: [RONEN_U] })).toEqual({ options: [{ id: 'officer_armour', name: 'Ronen', missions: 0, woundedIn: null, takesPlace: true }], noPlace: [], chosen: 'officer_armour' });
    const noTank = { officer_slots: 1, starting_force: [{ unit: 'inf_squad', count: 2 }] };
    expect(row({ officers: [RONEN_U], mission: noTank })).toEqual({ options: [], noPlace: ['Ronen'], chosen: null });
  });
});

describe('who is picked when it opens', () => {
  it('the last one sent in, if fit', () => expect(row({ last: DALIA.id })?.chosen).toBe(DALIA.id));
  it('the first fit one when she is wounded, locked, or was never sent', () => {
    expect(row({ last: DALIA.id, ledger: led(out(DALIA.id)) })?.chosen).toBe(MAYA.id);
    expect(row({ last: LOCKED.id, officers: [MAYA, LOCKED] })?.chosen).toBe(MAYA.id);
    expect(row({ last: 'no_such_officer' })?.chosen).toBe(MAYA.id);
    expect(row({ ledger: led(out(MAYA.id)) })?.chosen).toBe(DALIA.id);
  });
  it('nobody when nobody is fit', () => expect(row({ officers: [MAYA], ledger: led(out(MAYA.id)) })?.chosen).toBeNull());
});

describe('what the runtime is handed', () => {
  it('Ronen names the tank he replaces, the others nobody, and None is null', () => {
    expect(officerSent(MAYA.id)).toEqual({ unit: 'officer_infantry' });
    expect(officerSent(RONEN_U.id)).toEqual({ unit: 'officer_armour', replaces: 'mbt_lavi' });
    expect(officerSent(null)).toBeNull();
  });
  it('every armour officer in the data replaces a unit that exists, and nobody else replaces one', () => {
    const officers = Object.values(units).filter((u) => 'officer' in u);
    expect(officers).toHaveLength(4);
    for (const u of officers) {
      const replaces = officerSent(u.id)?.replaces;
      expect(replaces !== undefined, u.id).toBe(u.role === 'mbt');
      if (replaces !== undefined) expect(Object.values(units).some((x) => x.id === replaces)).toBe(true);
    }
  });

  // The row must never offer what `start()` throws on. The two are run side by side on the runtime's own small world.
  const at = [4, 4] as [number, number];
  const tank = (over: object = {}) => ({ unit: 'or_tank', count: 1, at, ...over });
  const squad = { unit: 'or_squad', count: 1, at: [8, 12] as [number, number] };
  const pool = (n: number) => ({ 'roster.surviving_units': Array.from({ length: n }, () => ({ type: 'or_tank', veterancy: 0 })) });
  const CASES: [string, Parameters<typeof hasPlace>[1], Record<string, unknown>, boolean][] = [
    ['a tank and a squad', [tank(), squad], OR_LEDGER, true],
    ['no tank', [squad], OR_LEDGER, false],
    ['the only tank belongs to a tag', [tank({ tag: 'escort' }), squad], OR_LEDGER, false],
    ['a tagged tank, then a free one', [tank({ tag: 'escort' }), tank({ at: [12, 4] })], OR_LEDGER, true],
    ['one tank and nothing else', [tank()], OR_LEDGER, false],
    ['two tanks and nothing else', [tank({ count: 2 })], OR_LEDGER, true],
    ['two asked of a roster that has one', [tank({ count: 2, from_ledger: true })], pool(1), false],
    ['two asked of a roster that has two', [tank({ count: 2, from_ledger: true })], pool(2), true],
    ['two asked of an empty roster', [tank({ count: 2, from_ledger: true })], pool(0), false],
  ];
  it.each(CASES)('%s: the row and the runtime agree', (_, force, ledger, want) => {
    expect(hasPlace('or_tank', force, ledger)).toBe(want);
    const start = (): unknown => officerRuntimeWorld(RONEN, { starting_force: force as never }, ledger);
    if (want) expect(start).not.toThrow();
    else expect(start).toThrow(/replaces/);
  });
});

describe('the officer last sent in is remembered in the browser', () => {
  it('under a key of its own', () => {
    const kept = new Map<string, string>();
    const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    expect(lastOfficer(store)).toBeNull();
    rememberOfficer(store, DALIA.id);
    expect([...kept]).toEqual([[LAST_OFFICER_KEY, DALIA.id]]);
    expect(lastOfficer(store)).toBe(DALIA.id);
  });
  it('and a store that is missing or throws remembers nobody, and never stops a mission', () => {
    const no = (): never => {
      throw new Error('blocked');
    };
    for (const store of [null, { getItem: no, setItem: no, removeItem: no }]) {
      expect(() => rememberOfficer(store, MAYA.id)).not.toThrow();
      expect(lastOfficer(store)).toBeNull();
    }
  });
});
