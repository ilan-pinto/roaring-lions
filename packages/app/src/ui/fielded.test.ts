// The rule behind the Stores' enemy lists (GH-2802): a unit no mission and no menu fields is not named to a player.
// Every oracle is a fixture written here, never the shipped data.
import { describe, expect, it } from 'vitest';
import { fieldedIds } from './fielded';

const none = { missions: [], menus: [], picks: [] };

describe('fieldedIds', () => {
  it('reads a unit a mission places anywhere, passengers included', () => {
    const mission = { enemy: { garrison: [{ unit: 'truck', passengers: [{ unit: 'riders' }] }], waves: [{ units: [{ unit: 'wave_men' }] }] } };
    const got = fieldedIds({ ...none, missions: [mission] });
    expect(['truck', 'riders', 'wave_men'].map((id) => got.has(id))).toEqual([true, true, true]);
    expect(got.has('nobody')).toBe(false);
  });

  it('reads a unit on a menu, and one a pick adds', () => {
    const got = fieldedIds({ ...none, menus: [{ menu: ['bought'] }], picks: [{ ops: [{ op: 'menu_add', units: ['added'] }] }] });
    expect([got.has('bought'), got.has('added')]).toEqual([true, true]);
  });

  it('does not count a pick that only prices or removes a unit', () => {
    const ops = [{ op: 'set_price', unit: 'priced' }, { op: 'menu_remove', units: ['removed'] }];
    const got = fieldedIds({ ...none, picks: [{ ops }] });
    expect([got.has('priced'), got.has('removed')]).toEqual([false, false]);
  });
});
