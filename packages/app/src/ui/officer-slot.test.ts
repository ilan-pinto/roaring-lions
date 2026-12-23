// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCatalogue } from '../i18n/t';
import en from '../i18n/en.json';
import { officerCard, type OfficerFacts } from './officer-card';
import { createOfficerSlot, type OfficerSlot } from './officer-slot';

// GH-2845: the card on the page.
const facts = (left: number): OfficerFacts => ({
  name: 'Maya', branch: 'infantry', down: false, pinned: false, inside: false, helped: 3,
  orders: [
    { id: 'rally', uses: { left, max: 2 }, waitTicks: left === 2 ? 0 : 600, intel: null, hulls: null },
    { id: 'assault_order', uses: { left: 1, max: 1 }, waitTicks: 0, intel: null, hulls: null },
  ],
});
let slot: OfficerSlot;
let did: string[];
beforeEach(() => {
  did = [];
  slot = createOfficerSlot({
    portrait: () => null,
    keyCap: (a) => ({ officerSelect: 'E', officerOrder1: 'J', officerOrder2: 'K' })[a],
    tip: () => '',
    select: (centre) => did.push(centre ? 'centre' : 'select'),
    order: (id) => did.push(id),
    tipHost: document.body,
  });
  document.body.append(slot.el, slot.row);
});
afterEach(() => { slot.dispose(); document.body.replaceChildren(); setCatalogue('en', en); });
const draw = (f: OfficerFacts, over: { refused?: 'rally'; selected?: boolean } = {}): void => slot.render({ view: officerCard(f), typeId: 'officer_infantry', down: f.down, refused: over.refused ?? null, selected: over.selected ?? false });

describe('the commander card', () => {
  it('draws nothing at all without an officer', () => {
    slot.render(null);
    expect([slot.el.style.display, slot.el.childElementCount]).toEqual(['none', 0]);
  });
  it('shows his name, state, orders, uses and keys', () => {
    draw(facts(1));
    expect(slot.el.querySelector('.rl-officer__status')?.textContent).toBe('Commanding · 3 under command');
    expect([...slot.el.querySelectorAll('.rl-officer__order')].map((b) => b.textContent)).toEqual(['Rally30 sJ', 'Assault on my markK']);
    expect(slot.el.querySelectorAll('[data-officer-order="rally"] [data-spent]').length).toBe(1);
    expect(slot.el.querySelector<HTMLElement>('[data-officer-order="rally"]')?.dataset.inert).toBe('1');
  });
  it('a repaint keeps the button under the finger, so a press across it still lands', () => {
    draw(facts(2));
    const before = slot.el.querySelector<HTMLElement>('[data-officer-order="rally"]');
    draw(facts(1), { refused: 'rally' });
    const after = slot.el.querySelector<HTMLElement>('[data-officer-order="rally"]');
    expect(after).toBe(before);
    expect(after?.dataset.refused).toBe('1');
    after?.click();
    slot.el.querySelector<HTMLElement>('.rl-officer__frame')?.click();
    slot.el.querySelector<HTMLElement>('.rl-officer__frame')?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(did).toEqual(['rally', 'select', 'centre']);
  });
  it('his orders join the order row while he is selected, and work from there', () => {
    draw(facts(2));
    expect(slot.row.childElementCount).toBe(0);
    draw(facts(1), { selected: true, refused: 'rally' });
    const orders = [...slot.row.querySelectorAll<HTMLElement>('.rl-order')];
    expect(orders.map((b) => [b.dataset.officerOrder, b.dataset.inert, b.dataset.refused])).toEqual([['rally', '1', '1'], ['assault_order', '0', '0']]);
    orders[1].click();
    expect(did).toEqual(['assault_order']);
    // The card keeps them too, and with no officer the row is empty again.
    expect(slot.el.querySelectorAll('.rl-officer__order').length).toBe(2);
    slot.render(null);
    expect(slot.row.childElementCount).toBe(0);
  });
  it('every word goes through the catalogue', () => {
    setCatalogue('en', en, (s) => `[${s}]`);
    draw(facts(1));
    // His name is data (the unit JSON); everything else a player reads is bracketed.
    const bare = [...slot.el.querySelectorAll('.rl-officer__branch, .rl-officer__status, .rl-officer__order > span:not(:empty):not(.rl-officer__pips)')].filter((n) => !(n.textContent ?? '').startsWith('['));
    expect(bare.map((n) => n.textContent)).toEqual([]);
  });
});
