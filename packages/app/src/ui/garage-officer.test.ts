// @vitest-environment jsdom
// GH-2847 (officers S11): the Garage's "Officers" section.
import { describe, expect, it } from 'vitest';
import { units as DATA } from '@lions/data';
import type { UnlockGate } from '@lions/sim';
import type { CampaignLedger } from '../ledger-store';
import { garageOfficer } from '../officer-record';
import { showBrigade, type BrigadeOptions, type BrigadeUnit, type GarageState } from './brigade';

const raw = (id: string) => Object.values(DATA).find((u) => u.id === id) as unknown as { id: string; name: string; role: string };
const LEDGER: CampaignLedger = {
  'roster.officers': [
    { id: 'officer_infantry', missions: 4, out: 0 },
    { id: 'officer_engineer', missions: 6, out: 1, wounded_in: 'qarn_hadid_2' },
  ],
};
const unit = (id: string, unlock?: UnlockGate): BrigadeUnit => ({
  id, name: raw(id).name, role: raw(id).role, unlock, isKamikaze: false, transportSlots: 0, isSoft: true, canCarry: null, canEmbark: false, officer: garageOfficer(raw(id), LEDGER),
});
const SQUAD = unit('inf_squad');
const LOCKED_TEAM = unit('breach_team', { starsMin: 12 });
const MAYA = unit('officer_infantry', { afterMission: 'x', price: 1200, bought: true });
const EARNED = unit('officer_infantry');
const SAGI = unit('officer_fires', { starsMin: 20, price: 1500 });
const DALIA = unit('officer_engineer', { starsMin: 30, price: 1800, bought: true });

function mount(units: BrigadeUnit[], over: Partial<BrigadeOptions> = {}): HTMLElement {
  const host = document.createElement('div');
  showBrigade(host, { units, ledger: LEDGER, possibleStars: 90, credits: 2000, missionName: (id: string) => (id === 'qarn_hadid_2' ? 'Qarn Hadid II' : undefined), baseOf: raw, onBuy: () => undefined, ...over } as unknown as BrigadeOptions);
  return host;
}
const cards = (h: HTMLElement): HTMLElement[] => [...h.querySelectorAll<HTMLElement>('.rl-garage__card')];
const chip = (h: HTMLElement, id: string): string => h.querySelector(`[data-unit="${id}"] .rl-garage__card-chip`)?.textContent ?? '';
const open = (h: HTMLElement, id: string): string[] => {
  h.querySelector<HTMLElement>(`[data-unit="${id}"]`)?.click();
  return [...h.querySelectorAll('.rl-garage__officer p')].map((p) => p.textContent ?? '');
};

describe('the Garage\'s officers', () => {
  it('stand after every unit, open or locked, under a heading of their own', () => {
    const h = mount([MAYA, SAGI, LOCKED_TEAM, SQUAD]);
    expect(cards(h).map((c) => c.dataset.unit)).toEqual(['inf_squad', 'breach_team', 'officer_infantry', 'officer_fires']);
    const head = h.querySelector('.rl-garage__cards-head');
    expect(head?.textContent).toBe('Officers');
    expect(head?.nextElementSibling).toBe(cards(h)[2]);
  });
  it('the Garage opens on a unit, never on an officer, whatever order the data lists them in', () => {
    expect(mount([MAYA, SQUAD]).querySelector('.rl-garage__name')?.textContent).toBe('Rifle Squad');
  });
  it('have their own tab, and stand under no other', () => {
    const h = mount([SQUAD, MAYA]);
    const shown = (tab: string): (string | undefined)[] => {
      h.querySelector<HTMLElement>(`.rl-garage__tab[data-bucket="${tab}"]`)?.click();
      return cards(h).filter((c) => !c.hidden).map((c) => c.dataset.unit);
    };
    expect(shown('officers')).toEqual(['officer_infantry']);
    expect(h.querySelector<HTMLElement>('.rl-garage__cards-head')?.hidden).toBe(false);
    expect(shown('soft')).toEqual(['inf_squad']);
    expect(h.querySelector<HTMLElement>('.rl-garage__cards-head')?.hidden).toBe(true);
    expect(shown('all')).toEqual(['inf_squad', 'officer_infantry']);
  });
  it('without one there is no heading and no tab', () => {
    const h = mount([SQUAD, LOCKED_TEAM]);
    expect(h.querySelector('.rl-garage__cards-head, .rl-garage__tab[data-bucket="officers"]')).toBeNull();
  });
  it('a card says how he stands: bought, earned, locked or wounded', () => {
    const h = mount([SQUAD, MAYA, SAGI, DALIA]);
    expect([chip(h, 'officer_infantry'), chip(h, 'officer_engineer')]).toEqual(['Bought', 'Wounded']);
    expect(chip(h, 'officer_fires')).toMatch(/^Locked · /);
    expect(chip(mount([SQUAD, EARNED]), 'officer_infantry')).toBe('Earned');
  });
  it('who he commands, his service, and what comes next', () => {
    const h = mount([SQUAD, MAYA]);
    expect(open(h, 'officer_infantry')).toEqual(['4 missions', 'Next at 6 missions: one more Rally', 'Bought once, open in every campaign from the first mission.']);
    expect(h.querySelector('.rl-garage__role')?.textContent).toBe('Infantry company commander');
  });
  it('a wounded one says where and for how long, and with the last step behind her nothing more to earn', () => {
    expect(open(mount([SQUAD, DALIA]), 'officer_engineer')).toEqual([
      'Wounded at Qarn Hadid II. Sits out the next won mission.', '6 missions', 'Nothing more to earn', 'Bought once, open in every campaign from the first mission.',
    ]);
  });
  it('earned: no Buy, and why not', () => {
    const h = mount([SQUAD, EARNED]);
    expect(open(h, 'officer_infantry').at(-1)).toBe('Earned in this campaign. In a new one, earn or buy again.');
    expect(h.querySelector('.rl-garage__buy')).toBeNull();
  });
  it('locked: the gate\'s own sentence and the unit Buy, at his price', () => {
    const asked: unknown[] = [];
    const h = mount([SQUAD, SAGI], { onBuy: (id: string, price: number) => void asked.push([id, price]) as unknown as GarageState });
    expect(open(h, 'officer_fires')).toEqual(['0 missions', 'Bought once, open in every campaign from the first mission.']);
    expect(h.querySelector('.rl-garage__gate')?.textContent).toBe('Needs 20 stars (you have 0)');
    h.querySelector<HTMLElement>('.rl-garage__buy')?.click();
    expect(asked).toEqual([['officer_fires', 1500]]);
  });
});
