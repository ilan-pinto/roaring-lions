// GH-2580 (4) and (5): lookups and copies over a client's map read OWN keys only. The inputs are built with JSON.parse, as
// a stored row or a request body arrives, so `__proto__` and `constructor` are own keys of the parsed object.
import { describe, expect, it } from 'vitest';
import { emptyAccount } from './brigade';
import { branchForkOf } from './branches';
import { buildCoinHalf } from './store-input';
import { coinTiers, emptyRoar, type RoarWallet } from './wallet';

const parsed = <T>(text: string): T => JSON.parse(text) as T;

describe('branchForkOf reads a fork on own keys only (GH-2580 (4))', () => {
  const TABLE = parsed<Parameters<typeof branchForkOf>[0]>('{"mbt_lavi":{"firepower":{"1":{"label":"a"},"2":{"label":"b"}}}}');
  it('finds a fork the table has', () => {
    expect(branchForkOf(TABLE, 'mbt_lavi', 'firepower')).toBe(TABLE.mbt_lavi.firepower);
  });
  it('finds nothing for an inherited name, at either level', () => {
    // On a plain lookup `{}.constructor.name` is the string 'Object', and `.toString` the built-in function.
    expect(branchForkOf({}, 'constructor', 'name')).toBeUndefined();
    expect(branchForkOf(TABLE, 'toString', 'length')).toBeUndefined();
    expect(branchForkOf(TABLE, 'mbt_lavi', 'constructor')).toBeUndefined();
    expect(branchForkOf(TABLE, 'mbt_lavi', 'armour')).toBeUndefined();
  });
});

describe('coinTiers and buildCoinHalf copy no inherited-member key (GH-2580 (5))', () => {
  const wallet = (upgrades: string): RoarWallet => ({ ...emptyRoar(), entitlements: { units: {}, upgrades: parsed(upgrades) } });
  it('coinTiers keeps a real unit and track, drops `__proto__` and `constructor`, and keeps a plain prototype', () => {
    const out = coinTiers(wallet('{"__proto__":{"armour":{"tier":3}},"constructor":{"armour":{"tier":2}},"mbt_lavi":{"armour":{"tier":1},"toString":{"tier":2}}}'));
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.keys(out)).toEqual(['mbt_lavi']);
    expect(out.mbt_lavi).toEqual({ armour: 1 });
    expect(Object.hasOwn(out.mbt_lavi, 'toString')).toBe(false);
  });
  it('buildCoinHalf: an account naming `__proto__` does not reset earnedTiers\' prototype, so an unlisted unit reads nothing', () => {
    const account = { ...emptyAccount(), upgrades: parsed<Record<string, Record<string, number>>>('{"__proto__":{"armour":3},"constructor":{"armour":2},"mbt_lavi":{"armour":1}}') };
    const half = buildCoinHalf([{ id: 'mbt_lavi', upgrades: { armour: {} } }], account, emptyRoar());
    expect(Object.getPrototypeOf(half.earnedTiers)).toBe(Object.prototype);
    expect(Object.keys(half.earnedTiers)).toEqual(['mbt_lavi']);
    expect(half.earnedTiers.mbt_lavi).toEqual({ armour: 1 });
    expect((half.earnedTiers as Record<string, unknown>).apc_eitan).toBeUndefined();
  });
});
