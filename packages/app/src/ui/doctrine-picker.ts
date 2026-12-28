// The doctrine cards of the match lobby (GH-3305; layout and words ruled on GH-3268, 28 Dec 2026). It draws what
// `doctrine-card.ts` read from the data and reports a pick; the room decides what a pick means. Built once and updated in
// place, so a repaint never moves the focus.
//
// The radio is each card's HEADER, not the card: a `radio` flattens its content for a screen reader, and the lists below it
// are read as lists. A click anywhere on the card picks it.
import type { DoctrineCard } from '../doctrine-card';
import { t } from '../i18n/t';
import { unitName } from '../unit-text';
import { unitIcon } from './portrait';

export interface DoctrinePickerView {
  /** This seat's pick, or null. */
  readonly picked: string | null;
  /** Ready pressed, or the room no longer takes a pick. */
  readonly locked: boolean;
  /** The other seat: nobody yet, a friend (only whether they have picked is ever shown), or the computer. */
  readonly other: null | { readonly kind: 'friend'; readonly name: string; readonly picked: boolean } | { readonly kind: 'computer' };
}

export interface DoctrinePicker {
  readonly el: HTMLElement;
  update(view: DoctrinePickerView): void;
}

let serial = 0;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/** A sign that only repeats what the words beside it say. */
function sign(text: string): HTMLSpanElement {
  const s = node('span', 'rl-doctrine__sign', text);
  s.setAttribute('aria-hidden', 'true');
  return s;
}

function unitRow(unit: string, mark: string, price?: number): HTMLLIElement {
  const li = node('li', 'rl-doctrine__unit');
  li.appendChild(sign(mark));
  const icon = unitIcon(unit, 'chip');
  if (icon !== null) {
    const img = node('img', 'rl-doctrine__icon');
    img.src = icon.url;
    img.alt = '';
    li.appendChild(img);
  }
  li.appendChild(node('span', 'rl-doctrine__unit-name', unitName(unit)));
  if (price !== undefined) li.append(' ', node('span', 'rl-doctrine__price', String(price)));
  return li;
}

/** "was 906 → 860 costs less": the old number, the new one and a word, so nothing rests on colour or an arrow alone. */
function change(was: number | null, now: number | null, more: string, less: string): HTMLSpanElement {
  const box = node('span', 'rl-doctrine__change');
  if (was === now) {
    box.append(node('b', 'rl-doctrine__now', String(now)), ' ', node('span', 'rl-doctrine__word', t('versus.room.doctrine.same')));
    return box;
  }
  const up = (now ?? 0) > (was ?? 0);
  box.append(
    node('span', 'rl-sr-only', `${t('versus.room.doctrine.was')} `),
    node('span', 'rl-doctrine__was', String(was)),
    sign(' → '),
    node('span', 'rl-sr-only', ', '),
    node('b', 'rl-doctrine__now', String(now)),
    ' ',
    node('span', 'rl-doctrine__word', up ? more : less),
  );
  return box;
}

function part(className: string, heading: string, ...rows: HTMLElement[]): HTMLElement {
  const box = node('div', `rl-doctrine__part ${className}`);
  box.append(node('h3', 'rl-doctrine__part-title', heading), ...rows);
  return box;
}

export function createDoctrinePicker(opts: { readonly cards: readonly DoctrineCard[]; readonly onPick: (id: string) => void }): DoctrinePicker {
  const n = ++serial;
  const el = node('section', 'rl-doctrine');
  const title = node('h2', 'rl-doctrine__title', t('versus.room.doctrine.heading'));
  title.id = `rl-doctrine-title-${n}`;
  el.setAttribute('aria-labelledby', title.id);
  const lead = node('p', 'rl-doctrine__lead', t('versus.room.doctrine.lead'));
  lead.id = `rl-doctrine-lead-${n}`;
  const grid = node('div', 'rl-doctrine__cards');
  grid.setAttribute('role', 'radiogroup');
  grid.setAttribute('aria-labelledby', title.id);
  grid.setAttribute('aria-describedby', lead.id);

  let view: DoctrinePickerView = { picked: null, locked: false, other: null };
  const radios: HTMLElement[] = [];
  const cardEls: { id: string; card: HTMLElement; radio: HTMLElement; stamp: HTMLElement }[] = [];
  const pick = (id: string): void => {
    if (!view.locked && view.picked !== id) opts.onPick(id);
  };
  /** The group's one Tab stop: the card last focused, else the pick, else the first. */
  const stopAt = (index: number): void => radios.forEach((r, i) => { r.tabIndex = i === index ? 0 : -1; });

  opts.cards.forEach((c, i) => {
    const card = node('div', 'rl-doctrine__card');
    card.dataset.doctrine = c.id;
    const head = node('div', 'rl-doctrine__head');
    const radio = node('div', 'rl-doctrine__radio');
    radio.setAttribute('role', 'radio');
    radio.tabIndex = -1;
    const dot = node('span', 'rl-doctrine__dot');
    dot.setAttribute('aria-hidden', 'true');
    radio.append(dot, t(c.labelKey));
    const stamp = node('span', 'rl-doctrine__picked');
    stamp.append(sign('✓ '), node('span', '', t('versus.room.doctrine.picked')));
    head.append(radio, stamp);

    const body = node('div', 'rl-doctrine__body');
    body.id = `rl-doctrine-body-${n}-${i}`;
    radio.setAttribute('aria-describedby', body.id);
    body.appendChild(node('p', 'rl-doctrine__blurb', t(c.blurbKey)));
    const lost = node('ul', 'rl-doctrine__units');
    lost.append(...c.givesUp.map((u) => unitRow(u, '✕')));
    body.appendChild(part('rl-doctrine__gives', t('versus.room.doctrine.givesUp'), node('p', 'rl-doctrine__sentence', t(c.givesUpKey)), lost));
    // Nothing added, no heading (the Sarim cards once every unit is on the camp menu, GH-3051).
    if (c.gets.length > 0) {
      const got = node('ul', 'rl-doctrine__units');
      got.append(...c.gets.map((g) => unitRow(g.unit, '+', g.logistics)));
      body.appendChild(part('rl-doctrine__gets', t('versus.room.doctrine.gets'), got));
    }
    if (c.prices.length > 0) {
      const list = node('ul', 'rl-doctrine__prices');
      for (const p of c.prices) {
        const li = node('li', 'rl-doctrine__row');
        li.append(node('span', 'rl-doctrine__unit-name', unitName(p.unit)), ' ', change(p.was, p.now, t('versus.room.doctrine.costsMore'), t('versus.room.doctrine.costsLess')));
        list.appendChild(li);
      }
      body.appendChild(part('rl-doctrine__changes', t('versus.room.doctrine.prices'), list));
    }
    const limit = node('p', 'rl-doctrine__row rl-doctrine__limit');
    limit.append(node('span', 'rl-doctrine__unit-name', t('versus.room.doctrine.limit')), ' ', change(c.limit.was, c.limit.now, t('versus.room.doctrine.more'), t('versus.room.doctrine.fewer')));
    body.appendChild(limit);

    card.append(head, body);
    card.addEventListener('click', () => {
      radio.focus({ preventScroll: true });
      pick(c.id);
    });
    radio.addEventListener('focus', () => stopAt(i));
    // A key that brought the focus here shows the whole card, not only its name: the focus alone scrolls no further, and a
    // short window has Ready's row over the foot of it. A click is left where the pointer is.
    card.addEventListener('keyup', (ev) => {
      if (ev.key === 'Tab' || ev.key.startsWith('Arrow')) card.scrollIntoView?.({ block: 'nearest' });
    });
    radio.addEventListener('keydown', (ev) => {
      const step = ev.key === 'ArrowRight' || ev.key === 'ArrowDown' ? 1 : ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 0;
      if (step !== 0) {
        ev.preventDefault();
        const next = (i + step + radios.length) % radios.length;
        stopAt(next);
        radios[next].focus();
      } else if (ev.key === ' ' || ev.key === 'Enter') {
        ev.preventDefault();
        pick(c.id);
      }
    });
    radios.push(radio);
    cardEls.push({ id: c.id, card, radio, stamp });
    grid.appendChild(card);
  });

  const other = node('p', 'rl-doctrine__other');
  const otherWho = node('span', 'rl-doctrine__other-who');
  const otherWhat = node('span', 'rl-doctrine__other-what');
  other.append(otherWho, ' ', otherWhat);
  el.append(title, lead, grid, other);

  return {
    el,
    update(next) {
      view = next;
      const chosen = cardEls.findIndex((c) => c.id === next.picked);
      cardEls.forEach((c) => {
        const on = c.id === next.picked;
        c.radio.setAttribute('aria-checked', on ? 'true' : 'false');
        c.radio.setAttribute('aria-disabled', next.locked ? 'true' : 'false');
        c.card.toggleAttribute('data-picked', on);
        c.card.toggleAttribute('data-locked', next.locked);
        c.stamp.hidden = !on;
      });
      if (!el.contains(document.activeElement)) stopAt(chosen === -1 ? 0 : chosen);
      const o = next.other;
      other.hidden = o === null;
      if (o === null) return;
      otherWho.textContent = o.kind === 'computer' ? t('versus.room.doctrine.computer') : t('versus.room.doctrine.friend', { name: o.name });
      otherWhat.textContent = o.kind === 'computer' ? t('versus.room.doctrine.computerPicks') : t(o.picked ? 'versus.room.doctrine.picked' : 'versus.room.doctrine.choosing');
    },
  };
}
