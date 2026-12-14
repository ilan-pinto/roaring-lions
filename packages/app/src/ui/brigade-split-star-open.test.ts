// @vitest-environment jsdom
// GH-1994: the garage rail's icon sign with the branch switch OPEN (mocked: the lead's 27 Dec flip is the only thing that ships it): the corner star is split
// for the owned branch, and the copy stays aria-hidden (the rail's pips already name the level).
import { describe, expect, it, vi } from 'vitest';
import { showBrigade, type BrigadeOptions, type BrigadeUnit } from './brigade';

vi.mock('@lions/data', async (orig) => ({ ...(await orig<typeof import('@lions/data')>()), BRANCHES_OPEN: true }));

const BASE_JSON = { id: 'fork_unit', hull: { hp: 100, armor: { front: 10, side: 10, rear: 10 } }, sensors: { optics: 1, sight_tiles: 7 }, weapons: [] };
const unit: BrigadeUnit = {
  id: 'fork_unit',
  name: 'Fork Unit',
  role: 'tank',
  isKamikaze: false,
  transportSlots: 0,
  isSoft: false,
  canCarry: null,
  canEmbark: false,
  upgrades: {
    firepower: {
      tiers: [
        { price: 100, patch: { 'hull.hp': 10 } },
        { price: 200, patch: { 'hull.hp': 20 } },
        {
          price: 300,
          branches: [
            { id: 'one', label: 'garage.branch.mbt_lavi.fire_control', patch: { 'hull.hp': 30 } },
            { id: 'two', label: 'garage.branch.mbt_lavi.long_rod', patch: { 'hull.hp': 31 } },
          ],
        },
      ],
    },
  },
} as BrigadeUnit;

function rail(picks: Record<string, Record<string, 1 | 2>>): HTMLElement {
  const host = document.createElement('div');
  showBrigade(host, {
    missionName: () => '',
    baseOf: () => BASE_JSON,
    units: [unit],
    ledger: {},
    possibleStars: 78,
    portrait: (id: string) => `/ui/icons/units/${id}.png`,
    owned: { fork_unit: { firepower: 3 } },
    picks,
  } as unknown as BrigadeOptions);
  return host;
}
const sign = (host: HTMLElement): HTMLElement | null => host.querySelector('.rl-garage__card[data-unit="fork_unit"] .rl-kit-icon');

describe('the rail with branching open', () => {
  it('splits the corner star for the owned branch, left solid for branch 1 and right solid for branch 2', () => {
    for (const pick of [1, 2] as const) {
      const s = sign(rail({ fork_unit: { firepower: pick } }));
      expect(s?.dataset.kit).toBe('3');
      expect(s?.dataset.branch).toBe(String(pick));
      expect(s?.querySelectorAll('path')).toHaveLength(4);
      expect(s?.getAttribute('aria-hidden')).toBe('true');
      expect(s?.hasAttribute('role')).toBe(false);
    }
  });
  it('draws today\'s star for a unit that owns the last tier but has not picked', () => {
    expect(sign(rail({}))?.hasAttribute('data-branch')).toBe(false);
  });
});
