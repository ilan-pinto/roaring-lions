// @vitest-environment jsdom
// GH-1384, the branch switch CLOSED (as shipped): a signed-in member with Tier 3 and a stray marker sees no choice and sends
// nothing. The open half is `branch-flow.test.ts`, which mocks the switch.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { units, type UpgradableUnit } from '@lions/data';
import { emptyAccount, emptyRoar } from '@lions/economy';
import en from '../i18n/en.json';
import { setCatalogue } from '../i18n/t';
import { legacyOffers } from '../garage-legacy';
import { showBrigade, type BrigadeUnit, type GarageState } from '../ui/brigade';
import { legacyControls } from './garage-server';
import type { SpendFlow } from './spend-flow';

beforeAll(() => setCatalogue('en', en));
const mounted: (() => void)[] = [];
afterEach(() => {
  for (const d of mounted.splice(0)) d();
  document.body.innerHTML = '';
});

const at = units.at_team as unknown as UpgradableUnit & { name: string; role: string };
const unit = { id: 'at_team', name: at.name, role: at.role, unlock: undefined, isKamikaze: false, transportSlots: 0, isSoft: true, canCarry: null, canEmbark: false, upgrades: at.upgrades } as BrigadeUnit;

describe('the closed build', () => {
  it('draws no choice, no notice and no line, and asks the server for nothing', async () => {
    const account = { ...emptyAccount(), upgrades: { at_team: { sensors: 3 } }, legacy: { at_team: { sensors: true as const } } };
    let asked = 0;
    const flow = { moveBranch: async () => (asked++, null), unconfirmed: () => new Set<string>(), confirmBranches: async () => void asked++ } as unknown as SpendFlow;
    const now = (): GarageState => ({ units: [unit], credits: 100, owned: { at_team: { sensors: 3 } }, legacy: legacyOffers(account, emptyRoar()) });
    const host = document.createElement('div');
    document.body.appendChild(host);
    mounted.push(
      showBrigade(host, {
        ...now(),
        units: [unit],
        ledger: {},
        missionName: () => undefined,
        baseOf: () => at,
        possibleStars: 3,
        credits: 100,
        ...legacyControls<GarageState>({ mode: 'flow', flow, serverCredits: () => true }, now, () => {
          throw new Error('a member is never a guest');
        }),
      })
    );
    host.querySelector<HTMLElement>('[data-unit="at_team"]')?.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(host.querySelector('.rl-garage__track[data-track="sensors"]')).not.toBeNull();
    for (const sel of ['[data-fork]', '[data-legacy]', '.rl-garage__branch-notice', '.rl-garage__fork-legacy-said']) {
      expect([sel, host.querySelectorAll(sel).length]).toEqual([sel, 0]);
    }
    expect(asked).toBe(0);
  });
});
