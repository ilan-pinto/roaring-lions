// @vitest-environment jsdom
// GH-3305: the doctrine cards as a player meets them. The words are the lead's (GH-3268, 28 Dec 2026), typed here.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { doctrineCards } from '../doctrine-card';
import { missingKeys } from '../i18n/t';
import { createDoctrinePicker, type DoctrinePickerView } from './doctrine-picker';

const VIEW: DoctrinePickerView = { picked: null, locked: false, other: null };

function mount(faction: 'kdf' | 'sarim' = 'kdf', cards = doctrineCards(faction)) {
  const onPick = vi.fn();
  const picker = createDoctrinePicker({ cards, onPick });
  document.body.appendChild(picker.el);
  picker.update(VIEW);
  const radios = () => [...picker.el.querySelectorAll<HTMLElement>('[role="radio"]')];
  const card = (id: string) => picker.el.querySelector<HTMLElement>(`.rl-doctrine__card[data-doctrine="${id}"]`)!;
  const key = (el: HTMLElement, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  return { picker, onPick, radios, card, key };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('the doctrine cards', () => {
  it('stand as one radio group under "Your doctrine", with the line that says why', () => {
    const { picker, radios } = mount();
    expect(picker.el.querySelector('h2')!.textContent).toBe('Your doctrine');
    expect(picker.el.textContent).toContain('Pick one before you get ready. It changes what your camp can build.');
    const group = picker.el.querySelector('[role="radiogroup"]')!;
    expect(group.getAttribute('aria-labelledby')).toBe(picker.el.querySelector('h2')!.id);
    expect(radios().map((r) => r.textContent)).toEqual(['Armour', 'Airmobile', 'Urban']);
    expect(radios().map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false']);
  });

  it('a card names what it gives up, what it gets, the prices and the unit limit', () => {
    const { card } = mount();
    const text = card('kdf_armour').textContent!.replace(/\s+/g, ' ');
    for (const s of [
      'Tanks and carriers lead, and the Kipod joins the line.',
      'You give up', 'No Peten, no Shoded Jeep and no Yahalom Engineers.', 'Yahalom Engineers',
      'You get', 'Kipod Screen Carrier', '562',
      'Prices', 'Spike AT Team', 'was 236', '245', 'costs more', 'was 630', '605', 'costs less',
      'Unit limit', 'was 40', '42', 'more',
    ]) expect(text).toContain(s);
    expect(card('kdf_urban').textContent).toContain('fewer');
    expect(text).not.toContain('Signature');
  });

  it('an unchanged unit limit reads "same"', () => {
    const { card } = mount('sarim');
    const limit = card('sarim_standoff').querySelector('.rl-doctrine__limit')!.textContent!;
    expect(limit).toContain('56');
    expect(limit).toContain('same');
    expect(limit).not.toContain('was');
  });

  it('a card that adds nothing has no "You get" heading', () => {
    const [first, ...rest] = doctrineCards('sarim');
    const { card } = mount('sarim', [{ ...first, gets: [] }, ...rest]);
    expect(card(first.id).textContent).not.toContain('You get');
    expect(card(rest[0].id).textContent).toContain('You get');
  });

  it('is one Tab stop: the first card, then whichever is picked', () => {
    const { picker, radios } = mount();
    expect(radios().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    picker.update({ ...VIEW, picked: 'kdf_urban' });
    expect(radios().map((r) => r.tabIndex)).toEqual([-1, -1, 0]);
  });

  it('shows the whole card a key moved the focus to, and leaves a click alone', () => {
    const { card } = mount();
    const shown = vi.fn();
    const urban = card('kdf_urban');
    urban.scrollIntoView = shown;
    const up = (k: string) => urban.querySelector('[role="radio"]')!.dispatchEvent(new KeyboardEvent('keyup', { key: k, bubbles: true }));
    urban.click();
    up(' ');
    up('Enter');
    expect(shown).not.toHaveBeenCalled();
    up('Tab');
    up('ArrowLeft');
    expect(shown.mock.calls).toEqual([[{ block: 'nearest' }], [{ block: 'nearest' }]]);
  });

  it('arrows move without picking, and Space picks', () => {
    const { radios, key, onPick } = mount();
    radios()[0].focus();
    key(radios()[0], 'ArrowRight');
    expect(document.activeElement).toBe(radios()[1]);
    expect(radios().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    key(radios()[1], 'ArrowDown');
    key(radios()[2], 'ArrowRight');
    expect(document.activeElement).toBe(radios()[0]);
    key(radios()[0], 'ArrowLeft');
    expect(document.activeElement).toBe(radios()[2]);
    expect(onPick).not.toHaveBeenCalled();
    key(radios()[2], ' ');
    expect(onPick).toHaveBeenCalledWith('kdf_urban');
  });

  it('a click anywhere on a card picks it; a locked picker picks nothing', () => {
    const { picker, card, onPick, radios, key } = mount();
    card('kdf_airmobile').querySelector<HTMLElement>('.rl-doctrine__blurb')!.click();
    expect(onPick).toHaveBeenCalledWith('kdf_airmobile');
    picker.update({ ...VIEW, picked: 'kdf_airmobile', locked: true });
    onPick.mockClear();
    card('kdf_urban').click();
    key(radios()[2], ' ');
    expect(onPick).not.toHaveBeenCalled();
    expect(radios().map((r) => r.getAttribute('aria-disabled'))).toEqual(['true', 'true', 'true']);
  });

  it('the pick reads without colour: checked, and the word "Picked" on that card alone', () => {
    const { picker, radios, card } = mount();
    picker.update({ ...VIEW, picked: 'kdf_armour' });
    expect(radios().map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    const stamp = (id: string) => card(id).querySelector<HTMLElement>('.rl-doctrine__picked')!;
    expect(stamp('kdf_armour').hidden).toBe(false);
    expect(stamp('kdf_armour').textContent).toContain('Picked');
    expect(stamp('kdf_urban').hidden).toBe(true);
  });

  it('keeps the focus where it was across an update', () => {
    const { picker, radios } = mount();
    radios()[1].focus();
    picker.update({ ...VIEW, picked: 'kdf_airmobile' });
    expect(document.activeElement).toBe(radios()[1]);
  });

  it.each([
    [{ kind: 'friend', name: 'Idit', picked: false } as const, "Idit's doctrine", 'Still choosing…'],
    [{ kind: 'friend', name: 'Idit', picked: true } as const, "Idit's doctrine", 'Picked'],
    [{ kind: 'computer' } as const, "Computer's doctrine", 'The computer picks when the match starts.'],
  ])('the other seat: %o', (other, who, what) => {
    const { picker } = mount();
    picker.update({ ...VIEW, other });
    const row = picker.el.querySelector<HTMLElement>('.rl-doctrine__other')!;
    expect(row.hidden).toBe(false);
    expect(row.textContent).toContain(who);
    expect(row.textContent).toContain(what);
  });

  it('with nobody else in the room there is no row for them, and no key is missing', () => {
    const { picker } = mount();
    expect(picker.el.querySelector<HTMLElement>('.rl-doctrine__other')!.hidden).toBe(true);
    mount('sarim');
    expect(missingKeys()).toEqual([]);
  });
});
