/**
 * GH-2847 (officers S11): the "Officer" row of the deploy screen. One button an officer the campaign has opened, and "None"; the
 * rules are `officer-choice.ts`'s. A wounded officer stays in the row, greyed, and says why he cannot go.
 */
import { t } from '../i18n/t';
import type { OfficerOption, OfficerRowView } from '../officer-choice';
import { officerMissions, woundText } from './officer-text';
import { unitIcon } from './portrait';

export interface OfficerChoice {
  readonly view: OfficerRowView;
  /** A mission's display name, for "Wounded at …". */
  missionName(id: string): string | undefined;
  /** Who goes. Called once as the row is drawn, so what is drawn picked is what is sent, then on every change. */
  onChange(id: string | null): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export function officerRowEl(o: OfficerChoice): HTMLElement {
  const { view } = o;
  let chosen = view.chosen;
  const row = el('div', 'rl-officer-row');
  row.setAttribute('role', 'group');
  const title = el('h3', 'rl-officer-row__title', t('deploy.officer'));
  title.id = 'rl-officer-row-title';
  row.setAttribute('aria-labelledby', title.id);
  row.appendChild(title);

  const buttons = new Map<string | null, HTMLButtonElement>();
  const subs = new Map<string, HTMLElement>();
  const sub = (x: OfficerOption): string => {
    if (x.woundedIn !== null) return woundText('deploy.officer.wounded', x.woundedIn === '' ? null : (o.missionName(x.woundedIn) ?? x.woundedIn));
    if (x.takesPlace && x.id === chosen) return t('deploy.officer.takesPlace');
    return x.missions === 0 ? t('deploy.officer.first') : officerMissions(x.missions);
  };
  const paint = (): void => {
    for (const [id, b] of buttons) b.setAttribute('aria-pressed', String(id === chosen));
    for (const x of view.options) {
      const s = subs.get(x.id);
      if (s) s.textContent = sub(x);
    }
  };
  const add = (id: string | null, name: string, x?: OfficerOption): void => {
    const b = el('button', 'rl-officer-row__opt');
    b.type = 'button';
    if (x !== undefined) {
      b.dataset.officer = x.id;
      const icon = unitIcon(x.id, 'full');
      if (icon) {
        const img = el('img', 'rl-officer-row__pic');
        img.alt = '';
        img.decoding = 'async';
        img.src = icon.url;
        img.addEventListener('error', () => img.remove());
        b.appendChild(img);
      }
    }
    const body = el('span', 'rl-officer-row__body');
    body.appendChild(el('span', 'rl-officer-row__name', name));
    if (x !== undefined) {
      const s = el('span', x.woundedIn === null ? 'rl-officer-row__sub' : 'rl-officer-row__note');
      subs.set(x.id, s);
      if (x.woundedIn === null) body.appendChild(s);
    }
    b.appendChild(body);
    // `aria-disabled`, not `disabled`: a keyboard or a screen reader still reaches him, and reads why.
    const out = x !== undefined && x.woundedIn !== null;
    if (out) b.setAttribute('aria-disabled', 'true');
    b.addEventListener('click', () => {
      if (out || chosen === id) return;
      chosen = id;
      paint();
      o.onChange(chosen);
    });
    buttons.set(id, b);
    const why = out ? subs.get(x.id) : undefined;
    if (why === undefined) {
      row.appendChild(b);
      return;
    }
    // Beside the button, not in it: the button is dimmed, and inside it the one line that says why was too faint to read.
    why.id = `rl-officer-row-why-${x?.id}`;
    b.setAttribute('aria-describedby', why.id);
    const pair = el('div', 'rl-officer-row__out');
    pair.append(b, why);
    row.appendChild(pair);
  };

  if (view.options.some((x) => x.woundedIn === null)) {
    for (const x of view.options) add(x.id, x.name, x);
    add(null, t('deploy.officer.none'));
    paint();
  } else {
    // Nobody to pick: a sentence instead of buttons that cannot be pressed.
    for (const x of view.options) row.appendChild(el('p', 'rl-officer-row__note', t('deploy.officer.noneFit', { name: x.name })));
  }
  for (const name of view.noPlace) row.appendChild(el('p', 'rl-officer-row__note', t('deploy.officer.noPlace', { name })));
  o.onChange(chosen);
  return row;
}
