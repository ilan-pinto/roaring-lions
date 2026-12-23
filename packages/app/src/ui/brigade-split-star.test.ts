// @vitest-environment jsdom
// GH-1994: the garage rail's icon sign with the branch switch CLOSED (mocked; it ships open since GH-2682): a unit holding a branched last tier and a pick still draws today's
// star, because `kitSummary` reads `BRANCHES_OPEN` and answers no branch. The open case is `brigade-split-star-open.test.ts` (it mocks the switch).
import { describe, expect, it, vi } from 'vitest';
import { showBrigade, type BrigadeOptions, type BrigadeUnit } from './brigade';

// GH-2682: the switch ships OPEN; this file keeps the CLOSED world under test (the world the one-way guard and any rollback
// design would return to), by the same `vi.mock` the open files use. Hoisted above the imports.
vi.mock('../../../data/src/branches-open', () => ({ BRANCHES_OPEN: false }));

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

describe('the rail with branching closed (mocked)', () => {
  it('draws the plain kit-III star on a unit that owns a branch: no data-branch, one whole star', () => {
    const s = sign(rail({ fork_unit: { firepower: 2 } }));
    expect(s?.dataset.kit).toBe('3');
    expect(s?.hasAttribute('data-branch')).toBe(false);
    expect(s?.querySelectorAll('path')).toHaveLength(3);
  });
});
