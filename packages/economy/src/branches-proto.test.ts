// GH-2557: a parsed body whose picks, legacy or upgrades name a member every object inherits (`__proto__`,
// `constructor`, ...) migrates without writing onto Object.prototype or a built-in. A new file: branches.test.ts is
// being edited by an open PR. Every probe name below is unique to this file and is removed again after each test.
import { afterEach, describe, expect, it } from 'vitest';
import { migrateAccount } from './brigade';
import { migrateLegacy, migratePicks } from './branches';

const PROBES = ['rl_probe_pick', 'rl_probe_legacy', 'rl_probe_upgrade', 'rl_probe_ctor', 'rl_probe_member'] as const;

/** What a fresh object, the Object function, the prototype and two of its inherited methods read for a probe: all
 *  must be undefined. */
function leaked(probe: string): unknown[] {
  return [
    Reflect.get({}, probe),
    Reflect.get(Object, probe),
    Reflect.get(Object.prototype, probe),
    Reflect.get(Object.prototype.toString, probe),
    Reflect.get(Object.prototype.hasOwnProperty, probe),
  ];
}
const CLEAN = [undefined, undefined, undefined, undefined, undefined];

afterEach(() => {
  for (const p of PROBES) {
    for (const o of [Object.prototype, Object, Object.prototype.toString, Object.prototype.hasOwnProperty]) Reflect.deleteProperty(o, p);
  }
});

describe('migratePicks and migrateLegacy never write onto a shared object (GH-2557)', () => {
  it('a picks body keyed __proto__ leaves a fresh object without the probe, and keeps nothing', () => {
    const out = migratePicks(JSON.parse('{"__proto__":{"rl_probe_pick":2}}'));
    expect(leaked('rl_probe_pick')).toEqual(CLEAN);
    expect(Object.keys(out)).toEqual([]);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
  });

  it('a legacy body keyed __proto__ leaves a fresh object without the probe, and keeps nothing', () => {
    const out = migrateLegacy(JSON.parse('{"__proto__":{"rl_probe_legacy":true}}'));
    expect(leaked('rl_probe_legacy')).toEqual(CLEAN);
    expect(Object.keys(out)).toEqual([]);
  });

  it('a unit keyed constructor writes nothing onto the Object function', () => {
    expect(migratePicks(JSON.parse('{"constructor":{"rl_probe_ctor":1}}'))).toEqual({});
    expect(migrateLegacy(JSON.parse('{"constructor":{"rl_probe_ctor":true}}'))).toEqual({});
    expect(leaked('rl_probe_ctor')).toEqual(CLEAN);
  });

  it('constructor.prototype is dropped rather than thrown on (the prototype is not writable)', () => {
    let picks: unknown;
    let legacy: unknown;
    expect(() => (picks = migratePicks(JSON.parse('{"constructor":{"prototype":1}}')))).not.toThrow();
    expect(() => (legacy = migrateLegacy(JSON.parse('{"constructor":{"prototype":true}}')))).not.toThrow();
    expect([picks, legacy]).toEqual([{}, {}]);
  });

  it('any inherited method name is dropped as a unit or a track, not only __proto__ and constructor', () => {
    expect(migratePicks(JSON.parse('{"toString":{"rl_probe_member":1},"hasOwnProperty":{"rl_probe_member":2}}'))).toEqual({});
    expect(migrateLegacy(JSON.parse('{"toString":{"rl_probe_member":true},"valueOf":{"rl_probe_member":true}}'))).toEqual({});
    expect(leaked('rl_probe_member')).toEqual(CLEAN);
    expect(migratePicks(JSON.parse('{"mbt_lavi":{"toString":1,"hasOwnProperty":2,"armour":1}}'))).toEqual({ mbt_lavi: { armour: 1 } });
    expect(migrateLegacy(JSON.parse('{"mbt_lavi":{"valueOf":true,"armour":true}}'))).toEqual({ mbt_lavi: { armour: true } });
    const a = migrateAccount(JSON.parse('{"upgrades":{"toString":{"armour":1},"mbt_lavi":{"hasOwnProperty":2,"armour":1}}}'));
    expect(a.upgrades).toEqual({ mbt_lavi: { armour: 1 } });
  });

  it('a track keyed __proto__ is dropped, and its unit keeps its other tracks', () => {
    const out = migratePicks(JSON.parse('{"mbt_lavi":{"__proto__":2,"armour":1}}'));
    expect(out).toEqual({ mbt_lavi: { armour: 1 } });
    expect(Object.keys(out.mbt_lavi ?? {})).toEqual(['armour']);
  });

  it('a track keyed constructor is dropped too: kept, a later `??=` over it reads the Object function', () => {
    expect(migratePicks(JSON.parse('{"mbt_lavi":{"constructor":1,"armour":1}}'))).toEqual({ mbt_lavi: { armour: 1 } });
    expect(migrateLegacy(JSON.parse('{"mbt_lavi":{"constructor":true,"armour":true}}'))).toEqual({ mbt_lavi: { armour: true } });
    expect(migrateAccount(JSON.parse('{"upgrades":{"mbt_lavi":{"constructor":2,"armour":1}}}')).upgrades).toEqual({ mbt_lavi: { armour: 1 } });
  });

  it('a unit or track named prototype is ordinary data (it is not inherited) and is kept', () => {
    expect(migratePicks(JSON.parse('{"prototype":{"prototype":2}}'))).toEqual({ prototype: { prototype: 2 } });
  });

  it('a body without such a key migrates exactly as today', () => {
    expect(migratePicks({ mbt_lavi: { armour: 1, gun: 2, smoke: 3 }, apc_eitan: 'x', ifv_namer: { armour: 2 } })).toEqual({
      mbt_lavi: { armour: 1, gun: 2 },
      ifv_namer: { armour: 2 },
    });
    expect(migrateLegacy({ mbt_lavi: { armour: true, gun: 1 }, apc_eitan: null })).toEqual({ mbt_lavi: { armour: true } });
  });
});

describe('migrateAccount reads a poisoned body without writing onto a shared object (GH-2557)', () => {
  it('picks, legacy and upgrades keyed __proto__: the probes stay unset and upgrades keeps the plain prototype', () => {
    const body = JSON.parse(
      '{"version":2,"balance":0,"earned_total":0,"paid":{},"campaign_paid":{},"unlocks":[],"grants":[],"coupons":[],' +
        '"upgrades":{"__proto__":{"rl_probe_upgrade":3},"mbt_lavi":{"armour":1}},' +
        '"picks":{"__proto__":{"rl_probe_pick":2}},"legacy":{"__proto__":{"rl_probe_legacy":true}}}'
    );
    const a = migrateAccount(body);
    for (const p of PROBES) expect(leaked(p)).toEqual(CLEAN);
    expect(Object.getPrototypeOf(a.upgrades)).toBe(Object.prototype);
    expect(a.upgrades).toEqual({ mbt_lavi: { armour: 1 } });
  });

  it('upgrades keyed constructor writes nothing onto the Object function, and is dropped', () => {
    const a = migrateAccount(JSON.parse('{"upgrades":{"constructor":{"rl_probe_ctor":2},"mbt_lavi":{"armour":1}}}'));
    expect(leaked('rl_probe_ctor')).toEqual(CLEAN);
    expect(a.upgrades).toEqual({ mbt_lavi: { armour: 1 } });
  });
});
