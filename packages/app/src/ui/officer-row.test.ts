// @vitest-environment jsdom
// GH-2847 (officers S11): the deploy screen's officer row.
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import type { OfficerOption, OfficerRowView } from '../officer-choice';
import { forceBar } from './force-bar';
import { officerRowEl } from './officer-row';
import { officerTitle, stepText } from './officer-text';

const opt = (id: string, name: string, over: Partial<OfficerOption> = {}): OfficerOption => ({ id, name, missions: 0, woundedIn: null, takesPlace: false, ...over });
const MAYA = opt('officer_infantry', 'Maya', { missions: 4 });
const DALIA = opt('officer_engineer', 'Dalia', { missions: 2, woundedIn: 'qarn_hadid_2' });
const RONEN = opt('officer_armour', 'Ronen', { takesPlace: true });

function mount(view: Partial<OfficerRowView>) {
  const sent: (string | null)[] = [];
  const row = officerRowEl({ view: { options: [], noPlace: [], chosen: null, ...view }, missionName: (id) => (id === 'qarn_hadid_2' ? 'Qarn Hadid II' : undefined), onChange: (id) => sent.push(id) });
  const read = () => [...row.querySelectorAll<HTMLButtonElement>('button')].map((b) => [b.querySelector('.rl-officer-row__name')?.textContent, (b.querySelector('.rl-officer-row__sub') ?? row.querySelector(`[id="${b.getAttribute('aria-describedby') ?? ''}"]`))?.textContent ?? null, b.getAttribute('aria-pressed')]);
  const press = (name: string): void => [...row.querySelectorAll('button')].find((b) => b.textContent?.startsWith(name))?.click();
  return { row, sent, read, press };
}

describe('the officer row', () => {
  it('names who can go and what they have done, with None last, and sends who is drawn picked', () => {
    const { row, sent, read } = mount({ options: [MAYA, DALIA, RONEN], chosen: 'officer_infantry' });
    expect(row.querySelector('h3')?.textContent).toBe('Officer');
    expect(read()).toEqual([
      ['Maya', '4 missions', 'true'],
      ['Dalia', 'Wounded at Qarn Hadid II. Sits out this mission.', 'false'],
      ['Ronen', 'First mission', 'false'],
      ['None', null, 'false'],
    ]);
    expect(sent).toEqual(['officer_infantry']);
  });
  it('a press picks one, once; Ronen then says whose place he takes', () => {
    const { sent, read, press } = mount({ options: [MAYA, RONEN], chosen: 'officer_infantry' });
    press('Ronen');
    press('Ronen');
    expect(read()).toEqual([['Maya', '4 missions', 'false'], ['Ronen', 'Takes the place of one Lavi.', 'true'], ['None', null, 'false']]);
    press('None');
    expect(read().map((r) => r[2])).toEqual(['false', 'false', 'true']);
    expect(sent).toEqual(['officer_infantry', 'officer_armour', null]);
  });
  it('says why a wounded officer stays outside his dimmed button, where it can be read', () => {
    const { row } = mount({ options: [MAYA, DALIA], chosen: 'officer_infantry' });
    const b = row.querySelector<HTMLElement>('[data-officer="officer_engineer"]');
    const why = b?.nextElementSibling;
    expect([why?.className, why?.id, b?.textContent]).toEqual(['rl-officer-row__note', b?.getAttribute('aria-describedby'), 'Dalia']);
  });
  it('a wounded officer cannot be pressed, and can still be reached and read', () => {
    const { row, sent, press } = mount({ options: [MAYA, DALIA], chosen: 'officer_infantry' });
    press('Dalia');
    expect(sent).toEqual(['officer_infantry']);
    const b = row.querySelector<HTMLButtonElement>('[data-officer="officer_engineer"]');
    expect([b?.getAttribute('aria-disabled'), b?.disabled]).toEqual(['true', false]);
  });
  it('a wound whose mission is not recorded still says what it costs', () => {
    expect(mount({ options: [MAYA, { ...DALIA, woundedIn: '' }], chosen: 'officer_infantry' }).read()[1][1]).toBe('Sits out the next won mission');
  });
  it('nobody fit: a sentence and no buttons, and nobody is sent', () => {
    const { row, sent } = mount({ options: [DALIA], noPlace: ['Ronen'] });
    expect(row.querySelectorAll('button')).toHaveLength(0);
    expect([...row.querySelectorAll('.rl-officer-row__note')].map((p) => p.textContent)).toEqual(['No officer is fit. Dalia sits out this mission.', 'Ronen needs a Lavi to command.']);
    expect(sent).toEqual([null]);
  });
  it('stands over the force on the deploy screen, and is absent without a slot', () => {
    const bar = (officer?: Parameters<typeof officerRowEl>[0]) => forceBar({ view: null, attached: [], deploy: document.createElement('button'), onChange: () => undefined, ...(officer ? { officer } : {}) }).el;
    expect(bar().querySelector('.rl-officer-row')).toBeNull();
    expect(bar({ view: { options: [MAYA], noPlace: [], chosen: null }, missionName: () => undefined, onChange: () => undefined }).firstElementChild?.className).toBe('rl-officer-row');
  });
});

describe('the words for every officer in the data', () => {
  const officers = Object.values(units).filter((u) => 'officer' in u) as unknown as { id: string; officer: { branch: string }; service?: { missions: number; patch: Record<string, number> }[] }[];
  it('each has a title, and each step of service a phrase', () => {
    expect(Object.fromEntries(officers.map((u) => [u.id, [officerTitle(u.officer.branch), ...(u.service ?? []).map(stepText)]]))).toEqual({
      officer_infantry: ['Infantry company commander', 'command radius +1 tile', 'one more Rally'],
      officer_fires: ['Forward observer'],
      officer_armour: ['Armour commander', 'command radius +1 tile'],
      officer_engineer: ['Engineer commander', 'command radius +1 tile', 'one more Dig in'],
    });
  });
  it('a step nobody has written words for is refused, not shown blank', () => {
    expect(() => stepText({ missions: 1, patch: { 'orders.rally.radius': 1 } })).toThrow(/no words/);
  });
});
