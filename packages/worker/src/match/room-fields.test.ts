import { describe, expect, it } from 'vitest';
import { kitClaimRefusal } from './room-fields';

describe('kitClaimRefusal (GH-2045): standard-kit rooms only', () => {
  it('passes a body with no kit, no claim, or the standard shape a build from before this sent', () => {
    for (const body of [{}, { kit: 'matched' }, { tiers: {}, picks: {}, specials: [] }, { kit: 'matched', tiers: {}, specials: [] }, { tiers: null, picks: null, specials: null }, { tiers: 'x', specials: 5 }]) {
      expect(kitClaimRefusal(body), JSON.stringify(body)).toBeNull();
    }
  });
  it('refuses any kit but matched, whatever it is', () => {
    for (const kit of ['brigade', 'Brigade', 'brigade ', '', null, 1, true, {}, ['brigade']]) expect(kitClaimRefusal({ kit }), String(kit)).toBe('kit not offered');
  });
  it('refuses a claim that carries anything: a tier, a pick, a special, in any container', () => {
    for (const body of [{ tiers: { mbt_lavi: { armour: 1 } } }, { tiers: { anything: 0 } }, { picks: { mbt_lavi: { firepower: 2 } } }, { specials: ['demo_tzav'] }, { specials: ['not even a real id'] }, { specials: { 0: 'demo_tzav' } }, { tiers: [1] }, { picks: ['x'] }]) {
      expect(kitClaimRefusal(body), JSON.stringify(body)).toBe('kit claim not offered');
    }
  });
  it('a JSON-parsed __proto__ key is an own entry and is refused, not hidden', () => {
    expect(kitClaimRefusal(JSON.parse('{"tiers":{"__proto__":{"armour":1}}}'))).toBe('kit claim not offered');
    expect(kitClaimRefusal(JSON.parse('{"picks":{"constructor":{"armour":1}}}'))).toBe('kit claim not offered');
  });
  it('reads own data properties only: the prototype chain and a getter decide nothing', () => {
    const inherited = Object.create({ kit: 'brigade', tiers: { mbt_lavi: { armour: 1 } }, specials: ['demo_tzav'] }) as object;
    expect(kitClaimRefusal(inherited)).toBeNull();
    let ran = false;
    const getter = Object.defineProperty({}, 'kit', { enumerable: true, get() { ran = true; return 'brigade'; } });
    expect(kitClaimRefusal(getter)).toBeNull();
    expect(ran).toBe(false);
  });
});
