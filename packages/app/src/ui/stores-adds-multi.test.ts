import { describe, expect, it } from 'vitest';
import { unitAdds, type AddsInput, type AddsTag, type UnitJson, type WeakTag } from './stores-adds';

// GH-1385 batch 11: a unit with two weapons, one of which has the trait. "Brings" and "Watch for" read the trait off ANY
// weapon, so one trait weapon among plain ones must show; the single-weapon fixtures in stores-adds.test.ts could not tell
// `some` from `every`. Every fixture is written out here.

const BASE: UnitJson = {
  id: 'fx_base',
  name: 'Fixture',
  role: 'mbt',
  faction: 'kdf',
  hull: { hp: 500, armor: { front: 100, side: 80, rear: 50 } },
  mobility: { speed_tiles_s: 1 },
  sensors: { optics: 1, sight_tiles: 10 },
  weapons: [{ id: 'gun', type: 'small_arms', range_tiles: 8, accuracy: 0.5, penetration: 10, damage: 10, rof_per_min: 60 }],
} as UnitJson;
const PLAIN = BASE.weapons![0] as unknown as Record<string, unknown>;
const twoWeapons = (special: Record<string, unknown>, patch: Record<string, unknown> = {}): UnitJson =>
  ({ ...BASE, ...patch, weapons: [{ ...PLAIN, id: 'plain' }, { ...PLAIN, id: 'special', ...special }] }) as UnitJson;

const inputOf = (u: UnitJson): AddsInput => ({
  unit: u,
  kdf: [u],
  enemies: [],
  open: new Set(),
  ownedTiers: {},
  ownedPicks: {},
  ledger: {},
  missions: [],
  worldMissionIds: [],
  versusMenu: new Set(),
  threats: { [u.id]: [] },
  refusal: () => null,
});
const tagsOf = (u: UnitJson): AddsTag[] => {
  const a = unitAdds(inputOf(u));
  return [...a.brings.shown.map((s) => s.tag), ...a.brings.more];
};
const weakOf = (u: UnitJson): WeakTag[] => {
  const a = unitAdds(inputOf(u));
  return [...a.watch.shown, ...a.watch.more];
};

describe('block B: one weapon with the trait among plain ones is enough', () => {
  const cases: [AddsTag, Record<string, unknown>][] = [
    ['indirect', { type: 'mortar' }],
    ['area', { splash_tiles: 2 }],
    ['coverIgnore', { cover_ignore: 0.5 }],
    ['beam', { type: 'directed_energy', beam: { dwell_s: 2, heat_s: 10, cooldown_s: 10 } }],
    ['structure', { can_target: ['ground', 'structure'] }],
    ['engagesAir', { can_target: ['ground', 'air'] }],
  ];
  for (const [tag, special] of cases) {
    it(`${tag}: shown with one such weapon of two, and not with none`, () => {
      expect(tagsOf(twoWeapons(special))).toContain(tag);
      expect(tagsOf(BASE)).not.toContain(tag);
    });
  }
});

describe('block C: the weapon facts', () => {
  it('conduct: one heavy-collateral weapon of two shows it; a minimum range of 1 tile is named with its number', () => {
    expect(weakOf(twoWeapons({ collateral_risk: 0.5 }))).toContainEqual({ kind: 'conduct' });
    expect(weakOf(twoWeapons({ collateral_risk: 0.49 }))).not.toContainEqual({ kind: 'conduct' });
    expect(weakOf(twoWeapons({ min_range_tiles: 1 }))).toContainEqual({ kind: 'minRange', n: 1 });
    expect(weakOf(BASE).some((w) => w.kind === 'minRange')).toBe(false);
  });

  it('needs a spotter only when it sees less far than it shoots: equal is not', () => {
    const sees = (sight: number): UnitJson => ({ ...BASE, sensors: { optics: 1, sight_tiles: sight } }) as UnitJson; // BASE shoots 8 tiles
    expect(weakOf(sees(8)).some((w) => w.kind === 'needsSpotter')).toBe(false);
    expect(weakOf(sees(7))).toContainEqual({ kind: 'needsSpotter', sight: 7, range: 8 });
    expect(weakOf(sees(9)).some((w) => w.kind === 'needsSpotter')).toBe(false);
  });
});
