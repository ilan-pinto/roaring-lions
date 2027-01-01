// @vitest-environment jsdom
//
// GH-2720 (part of GH-1420): the community invite, in the feedback dialog and the pause menu, drawn only once the lead has
// supplied one. Oracles are literals: the shipped value, the test invite, the words and the link's attributes are written out here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCatalogue } from '../i18n/t';
import en from '../i18n/en.json';
import { pseudo } from '../i18n/pseudo';
import { DEFAULT_SETTINGS } from '../settings';
import { LOCALES } from '../i18n/locales';
import { closeOpenDialog } from './confirm';
import { COMMUNITY_URL, communityLink } from './community-link';
import { feedbackDialog } from './feedback-dialog';
import { pauseMenu } from './pause';

const INVITE = 'https://invite.example.test/roaring-lions';

const dialogDeps = (communityUrl?: string) => ({
  who: { anonymous: true },
  build: '0.122.0',
  storage: null,
  send: vi.fn(async () => ({ kind: 'dry-run' as const })),
  ...(communityUrl === undefined ? {} : { communityUrl }),
});
const pauseDeps = (communityUrl?: string) => ({
  objectives: () => [],
  paysCredits: false,
  onResume: vi.fn(),
  onQuit: vi.fn(),
  settings: {
    get: () => DEFAULT_SETTINGS,
    set: vi.fn(),
    fullscreen: null,
    audio: null,
    locales: LOCALES,
    keymap: null,
    build: '0.68.0',
    commit: '',
    onChange: () => () => {},
  },
  build: '0.68.0',
  isPanKey: (): boolean => false,
  ...(communityUrl === undefined ? {} : { communityUrl }),
});

/** Each place: how to open it (returning its panel), and the element the link follows (`before`) and, with the invite empty,
 *  what then stands in the link's place (`after`, null: nothing, the link is last). */
const places: [string, (url?: string) => HTMLElement, string, string | null][] = [
  ['the feedback dialog', (url) => (feedbackDialog(document.body, dialogDeps(url)), document.querySelector<HTMLElement>('.rl-feedback-dialog__panel')!), 'rl-feedback', null],
  ['the pause menu', (url) => (pauseMenu(document.body, pauseDeps(url)), document.querySelector<HTMLElement>('.rl-pause__panel')!), 'rl-pause__actions', 'rl-settings__hint'],
];

beforeEach(() => setCatalogue('en', en));
afterEach(() => {
  closeOpenDialog();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('the shipped invite (GH-2720)', () => {
  it('is empty: the lead supplies it, and nothing guesses one', () => {
    expect(COMMUNITY_URL).toBe('');
  });
  it('empty draws nothing', () => {
    expect(communityLink('')).toBeNull();
    expect(communityLink()).toBeNull();
  });
});

describe.each(places)('in %s', (_where, open, before, after) => {
  it('with the shipped (empty) invite: no link, no element in its place, and no console error', () => {
    const err = vi.spyOn(console, 'error');
    const panel = open();
    expect(panel.querySelector('a.rl-community-link')).toBeNull();
    expect(document.body.textContent).not.toContain('Join the community');
    const without = panel.querySelectorAll('*').length;
    closeOpenDialog();
    document.body.replaceChildren();
    const withLink = open(INVITE).querySelectorAll('*').length;
    expect(withLink - without, 'the invite adds exactly the one link').toBe(1);
    expect(err).not.toHaveBeenCalled();
  });
  it('no gap: with the invite empty, what the link would follow is followed by what follows the link', () => {
    const empty = open().querySelector<HTMLElement>(`.${before}`);
    expect(empty?.nextElementSibling?.className ?? null).toBe(after);
    closeOpenDialog();
    document.body.replaceChildren();
    const link = open(INVITE).querySelector<HTMLElement>('a.rl-community-link');
    expect(link?.previousElementSibling?.classList.contains(before)).toBe(true);
    expect(link?.nextElementSibling?.className ?? null).toBe(after);
  });
  it('is in the focus trap: Shift+Tab from the first focusable wraps to the link', () => {
    const panel = open(INVITE);
    panel.querySelector<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])')!.focus();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    expect(document.activeElement?.classList.contains('rl-community-link')).toBe(true);
  });
  it('with an invite: the link, opening in a new tab with no opener', () => {
    const a = open(INVITE).querySelector<HTMLAnchorElement>('a.rl-community-link');
    expect(a).not.toBeNull();
    expect(a?.getAttribute('href')).toBe('https://invite.example.test/roaring-lions');
    expect(a?.target).toBe('_blank');
    expect(a?.rel).toBe('noopener noreferrer');
    expect(a?.textContent).toBe('Join the community');
  });
  it('under the pseudo-locale its words went through t()', () => {
    setCatalogue('pseudo', en, pseudo);
    const a = open(INVITE).querySelector<HTMLAnchorElement>('a.rl-community-link');
    expect(a?.textContent).toMatch(/^⟦.*⟧$/u);
    expect(a?.textContent).not.toBe('Join the community');
  });
});
