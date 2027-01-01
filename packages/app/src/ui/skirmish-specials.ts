// packages/app/src/ui/skirmish-specials.ts
/**
 * GH-3350 (slice S2 of GH-3345): the tick list of the Store specials a player owns, for a match against the computer. One
 * component behind both doors, the Skirmish screen and the versus screen's "Play a computer commander", so both say and send the
 * same thing. What it offers is `skirmish-specials-model.ts`; what a match fields is decided by `offlineConfig`, never here.
 *
 * Each row is a native checkbox inside its label: a mouse, a finger and the keyboard (Tab to it, Space to tick) all work, and a
 * screen reader reads the unit and what it replaces as the box's name. Every row starts ticked. A tick is remembered for as long
 * as the screen is up, so a change of side or goal and back does not lose it.
 */
import type { Matchup, WinMode } from '@lions/net';
import { t } from '../i18n/t';
import { unitName } from '../unit-text';
import { fieldedSpecials, specialsOffer, type SpecialsOffer } from './skirmish-specials-model';

export interface SpecialsPicker {
  /** The list and its lines. The host gives it a group and a name (a fieldset and its legend). */
  el: HTMLElement;
  /** Draws the offer for this pairing and goal (`winMode` null is annihilation). Ticks are kept. */
  show(matchup: Matchup, winMode: WinMode | null): void;
  /** The specials the match about to start fields: the rows left ticked, for the pairing and goal last shown. */
  fielded(): string[];
}

const line = (className: string): HTMLParagraphElement => {
  const p = document.createElement('p');
  p.className = `rl-specials__line ${className}`;
  p.hidden = true;
  return p;
};
const say = (p: HTMLElement, text: string | null): void => {
  p.textContent = text ?? '';
  p.hidden = text === null;
};
/** A short list in the catalogue's own separator (`skirmish.setup.list`), as the Skirmish screen joins its own. */
const joinNames = (ids: readonly string[]): string => ids.map(unitName).reduce((a, b) => (a === '' ? b : t('skirmish.setup.list', { a, b })), '');

/** The tick list for `owned` (the account's bought units). */
export function specialsPicker(owned: Iterable<string>): SpecialsPicker {
  const mine = [...owned];
  /** What the player unticked. Kept across `show`, so a row that comes back comes back as it was left. */
  const unticked = new Set<string>();
  let offer: SpecialsOffer = specialsOffer('sarim', null, []);

  const el = document.createElement('div');
  el.className = 'rl-specials';
  const lead = line('rl-specials__lead');
  const list = document.createElement('ul');
  list.className = 'rl-specials__list';
  const home = line('rl-specials__home');
  const computer = line('rl-specials__computer');
  const easier = line('rl-specials__easier');
  el.append(lead, list, home, computer, easier);

  /** The line that depends on the ticks: an advantage only while something is fielded. */
  const syncEasier = (): void => say(easier, offer.easier && fieldedSpecials(offer, unticked).length > 0 ? t('skirmish.field.easier') : null);

  function show(matchup: Matchup, winMode: WinMode | null): void {
    offer = specialsOffer(matchup, winMode, mine);
    el.dataset.way = offer.way;
    list.replaceChildren(...offer.rows.map((row) => {
      const item = document.createElement('li');
      const label = document.createElement('label');
      label.className = 'rl-specials__row';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'rl-specials__box';
      box.dataset.special = row.id;
      box.checked = !unticked.has(row.id);
      box.addEventListener('change', () => {
        if (box.checked) unticked.delete(row.id);
        else unticked.add(row.id);
        syncEasier();
      });
      const name = document.createElement('span');
      name.className = 'rl-specials__name';
      name.textContent = unitName(row.id);
      const note = document.createElement('span');
      note.className = 'rl-specials__note';
      note.textContent = row.base === null ? t('skirmish.field.menu') : t('skirmish.field.replaces', { base: unitName(row.base) });
      label.append(box, name, note);
      item.appendChild(label);
      return item;
    }));
    list.hidden = offer.rows.length === 0;
    // As Sarim there is nothing to field, and the screen says so plainly; on KDF with nothing owned that this match takes, it says that.
    say(lead, offer.way === 'standard' ? t('skirmish.field.sarim') : offer.rows.length === 0 && offer.home.length === 0 ? t('skirmish.field.none') : null);
    say(home, offer.home.length === 0 ? null : t('skirmish.field.home', { names: joinNames(offer.home) }));
    // What the computer fields: Sarim its standard kit, always said; KDF the player's swaps, said where there is one to make.
    say(computer, offer.way === 'standard' ? null : offer.computer === 'standard' ? t('skirmish.field.computer.sarim') : offer.rows.length > 0 ? t('skirmish.field.computer.same') : null);
    syncEasier();
  }

  return { el, show, fielded: () => fieldedSpecials(offer, unticked) };
}
