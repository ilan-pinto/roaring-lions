// @vitest-environment jsdom
//
// GH-3004, server limits: what a member sees at one of their day limits. The server answers 429 `limit` with `retry-after`
// (the seconds to midnight UTC); each screen says so in plain words and everything else on it keeps working. Every case runs
// the real client over a `fetch` that answers as the Worker does, and no screen asks again by itself.
import { afterEach, describe, expect, it } from 'vitest';
import { bootAccount } from '../account/boot';
import { readBinding, writeBinding } from '../account/binding';
import { readCache, writeCache } from '../account/cache';
import { createAccountClient } from '../account/client';
import { cacheOf, confirmedState, memStorage, opIds, world } from '../account/fixtures';
import { isAccountStore } from '../account/account-store';
import { selectLedgerStore, type SelectedStore } from '../account/select-store';
import { makeScheduler, tick } from '../account/sync-kit';
import type { ParsedWorld } from '../campaign';
import { showMenu } from './menu';
import { showProfile } from './profile';

const LOADING = "You've reached today's limit for loading your account. Try again after midnight UTC.";
const PAUSED = "You've reached today's limit for loading your account, so the campaign is paused. Try again after midnight UTC.";
const EXPORT = "You've reached today's limit for downloading your data. Try again after midnight UTC.";
const DELETE = "Your account was not deleted: you've reached today's limit for trying. Try again after midnight UTC.";

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const TODAY = () => json(429, { error: 'limit' }, { 'retry-after': '3600' });
const THIS_MINUTE = () => json(429, { error: 'limit' });

const ME = {
  publicId: 'ABCD2345', displayName: 'Callsign', showRecord: false, avatar: { kind: 'preset', id: 'crest-chevrons', chosen: false }, createdDay: 0, fresh: true,
  identities: [{ id: 'i1', provider: 'google', label: null, createdAt: 1, lastUsedDay: null }],
};
type Answers = Record<string, (body: Record<string, unknown>) => Response | Promise<Response>>;
/** The real client over a Worker that answers `over` on the named routes and well everywhere else. `asked` is every request. */
function realClient(over: Answers) {
  const asked: string[] = [];
  const well: Answers = {
    'GET open': () => json(200, { open: true, providers: ['google'], queue: false }),
    'GET me': () => json(200, ME),
    'GET state': () => json(200, confirmedState()),
    'GET coins': () => json(200, { rows: [], next: null }),
    'GET matches': () => json(200, { matches: [], next: null, record: { won: 0, lost: 0, drawn: 0 } }),
    'GET export': () => json(200, {}),
    'POST delete': () => json(200, { deleted: true }),
    'POST logout': () => json(200, { ok: true }),
  };
  const fetchLike = async (url: string, init: RequestInit): Promise<Response> => {
    const key = `${init.method} ${url.replace('/api/account/', '').split('?')[0]}`;
    asked.push(key);
    const answer = over[key] ?? well[key];
    if (answer === undefined) throw new Error(`no answer for ${key}`);
    return answer(typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {});
  };
  const newOpId = opIds();
  return { asked, client: createAccountClient({ enabled: true, fetch: fetchLike as unknown as typeof fetch, newOpId }) };
}
const times = (asked: string[], key: string): number => asked.filter((a) => a === key).length;

afterEach(() => document.body.replaceChildren());

describe('GET state at boot', () => {
  const claimed = () => {
    const s = memStorage();
    writeBinding(s, { version: 1, publicId: 'pub1', claimedAt: 5 });
    return s;
  };
  const select = (s: ReturnType<typeof memStorage>, onChange?: () => void): SelectedStore =>
    selectLedgerStore(new URLSearchParams('accounts'), s, (w) => w, { world, onChange, tabId: 'T1', newOpId: opIds() });
  const boot = async (s: ReturnType<typeof memStorage>, over: Answers) => {
    const { asked, client } = realClient(over);
    const sched = makeScheduler();
    let kick: () => void = () => undefined;
    const booted = await bootAccount({ selected: select(s, () => kick()), reselect: () => select(s, () => kick()), client, storage: s, now: sched.now, schedule: sched.schedule });
    kick = () => booted.sync?.kick();
    return { asked, sched, booted };
  };
  const menuFor = (unreachable: Awaited<ReturnType<typeof boot>>['booted']['unreachable']) => {
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    showMenu(stage, { base: '/', version: '0.0.0', world: { name: 'The Sahar Basin' } as unknown as ParsedWorld, tutorial: { id: 'beit_sahwan_0_tutorial', name: 'Tutorial', done: false }, unreachable });
    const items = [...stage.querySelectorAll<HTMLAnchorElement>('nav.rl-menu__nav a.rl-menu__item')];
    const of = (text: string) => items.find((a) => a.textContent === text);
    return { note: stage.querySelector('.rl-menu__unreachable')?.textContent, campaign: of('Campaign'), versus: of('Versus') ?? items.find((a) => a.getAttribute('href')?.endsWith('/versus')) };
  };

  it('with no cache: the menu says the day limit and why the campaign is off, and the rest of the menu works', async () => {
    const s = claimed();
    const { asked, sched, booted } = await boot(s, { 'GET state': TODAY });
    const menu = menuFor(booted.unreachable);
    expect(menu.note).toBe(PAUSED);
    expect([menu.campaign?.getAttribute('aria-disabled'), menu.campaign?.title, menu.campaign?.getAttribute('href')]).toEqual(['true', PAUSED, null]);
    expect(menu.versus?.getAttribute('href')).toBe('/versus');
    // The device keeps its claim, and nothing asks again by itself.
    expect(readBinding(s)?.claimedAt).toBe(5);
    await sched.advance(3_600_000);
    expect(times(asked, 'GET state')).toBe(1);
  });

  it.each<[string, Answers]>([
    ['a network failure', { 'GET state': () => Promise.reject(new Error('offline')) }],
    ['a server error', { 'GET state': () => json(503, { error: 'x' }) }],
    ['the per-minute limit', { 'GET state': THIS_MINUTE }],
  ])('with no cache, %s keeps the wording it had', async (_name, over) => {
    const { booted } = await boot(claimed(), over);
    expect(menuFor(booted.unreachable).note).toBe('Your account could not be reached, so the campaign is paused. Try again when you are online.');
  });

  it('with a cache: the player plays on from it, a campaign write still reaches the server, and state is asked for once', async () => {
    const s = claimed();
    writeCache(s, cacheOf());
    const kept = readCache(s);
    const { asked, sched, booted } = await boot(s, { 'GET state': TODAY, 'GET me': () => json(200, { ...ME, publicId: 'pub1' }), 'PUT campaign': (b) => json(200, { campaign: { ledger: b.ledger, brigade: b.brigade, tutorialDone: b.tutorialDone, revision: Number(b.base) + 1, digest: 'd' } }) });
    expect(booted.unreachable).toBe(false);
    expect(menuFor(booted.unreachable).campaign?.getAttribute('href')).toBe('/campaign');
    await tick();
    expect(readCache(s)?.confirmed).toEqual(kept?.confirmed);
    if (!isAccountStore(booted.selected.store)) throw new Error('premise');
    booted.selected.store.writeLedger({ 'campaign.slots_issued': 1 });
    await sched.advance(2_000);
    await booted.sync?.idle();
    expect(times(asked, 'PUT campaign')).toBe(1);
    expect(booted.selected.store.readLedger()['campaign.slots_issued']).toBe(1);
    booted.sync?.stop();
  });

  it('with a cache and the writes refused too: the write waits in the queue and nothing is lost', async () => {
    const s = claimed();
    writeCache(s, cacheOf());
    const { asked, sched, booted } = await boot(s, { 'GET state': TODAY, 'GET me': () => json(200, { ...ME, publicId: 'pub1' }), 'PUT campaign': THIS_MINUTE });
    await tick();
    if (!isAccountStore(booted.selected.store)) throw new Error('premise');
    booted.selected.store.writeLedger({ 'campaign.slots_issued': 1 });
    await sched.advance(2_000);
    await booted.sync?.idle();
    expect(booted.selected.store.sync.ops()).toHaveLength(1);
    expect(booted.selected.store.readLedger()['campaign.slots_issued']).toBe(1);
    expect(times(asked, 'GET state')).toBe(1);
    booted.sync?.stop();
  });
});

describe('the account page', () => {
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) await tick();
  };
  const open = async (over: Answers, unread = false) => {
    const { asked, client } = realClient(over);
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    let reloads = 0;
    const dispose = showProfile(stage, {
      client, store: memStorage(), query: new URLSearchParams(), telemetryPlayer: () => null, rotateTelemetry: () => undefined, pauseTelemetry: () => () => undefined,
      navigate: () => undefined, reload: () => void reloads++,
      coins: { read: () => ({ version: 1, coins: { free: 0, paid: 0 }, entitlements: { units: {}, upgrades: {} }, earn: { welcomed: false, campaignDone: false, backfilled: false, missions: {} }, receipts: [] }), onAccount: !unread, available: !unread, unread, coinSrc: () => '' },
    });
    await settle();
    const button = (label: string): HTMLButtonElement => {
      const b = [...document.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.textContent === label);
      if (b === undefined) throw new Error(`no button ${label}`);
      return b;
    };
    return { asked, stage, dispose, button, reloads: () => reloads, status: () => stage.querySelector('.rl-profile__status')?.textContent };
  };
  /** Export, delete (up to its question) and sign out all still answer their click. */
  const restWorks = async (p: Awaited<ReturnType<typeof open>>): Promise<void> => {
    const create = URL.createObjectURL;
    const revoke = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:x';
    URL.revokeObjectURL = () => undefined;
    try {
      p.button('Download my data').click();
      await settle();
      expect(times(p.asked, 'GET export')).toBe(1);
    } finally {
      URL.createObjectURL = create;
      URL.revokeObjectURL = revoke;
    }
    expect([...p.stage.querySelectorAll<HTMLButtonElement>('.rl-profile__delete')].map((b) => b.disabled)).toEqual([false]);
    p.stage.querySelector<HTMLButtonElement>('.rl-profile__delete')?.click();
    expect(document.querySelector('[role="alertdialog"], [role="dialog"]')).not.toBeNull();
    document.querySelector<HTMLButtonElement>('[role="alertdialog"] button, [role="dialog"] button')?.click();
    await settle();
    p.button('Sign out').click();
    await settle();
    expect([times(p.asked, 'POST logout'), p.reloads()]).toEqual([1, 1]);
  };

  it('coins refused: the history says the day limit, is asked for once, and the rest of the page works', async () => {
    const p = await open({ 'GET coins': TODAY });
    expect(p.stage.querySelector('.rl-profile__coin-status')?.textContent).toBe(LOADING);
    expect(times(p.asked, 'GET coins')).toBe(1);
    await restWorks(p);
    p.dispose();
  });

  it('a campaign the boot could not read: the coins card shows no balance and says where the coins are', async () => {
    const card = (p: Awaited<ReturnType<typeof open>>) => p.stage.querySelector('.rl-profile__card--coins');
    const p = await open({ 'GET coins': TODAY }, true);
    expect(card(p)?.querySelector('.rl-profile__coins-balance')).toBeNull();
    expect(card(p)?.querySelector('.rl-profile__coins-note')?.textContent).toBe('Your coins are on your account. The balance shows again once your account loads.');
    expect(card(p)?.textContent).not.toContain('This browser cannot keep');
    expect(p.stage.querySelector('.rl-profile__coin-status')?.textContent).toBe(LOADING);
    p.dispose();
    const read = await open({});
    expect(card(read)?.querySelector('.rl-profile__coins-n')?.textContent).toBe('0');
    expect(card(read)?.querySelector('.rl-profile__coins-note')).toBeNull();
    read.dispose();
  });

  it('matches refused: the versus history says the day limit, is asked for once, and the rest of the page works', async () => {
    const p = await open({ 'GET matches': TODAY });
    expect(p.stage.querySelector('.rl-profile__card--history')?.textContent).toContain(LOADING);
    expect(times(p.asked, 'GET matches')).toBe(1);
    await restWorks(p);
    p.dispose();
  });

  it('a history refused for the minute, or by a network failure, keeps the wording it had', async () => {
    const p = await open({ 'GET coins': THIS_MINUTE, 'GET matches': () => Promise.reject(new Error('offline')) });
    expect(p.stage.querySelector('.rl-profile__coin-status')?.textContent).toBe('Too many requests from here. Try again in a minute.');
    expect(p.status()).toBe('That did not work. Try again in a minute.');
    expect(p.stage.textContent).not.toContain('midnight');
    p.dispose();
  });

  it('export refused: the page says the day limit for a download, and signing out still works', async () => {
    const p = await open({ 'GET export': TODAY });
    p.button('Download my data').click();
    await settle();
    expect(p.status()).toBe(EXPORT);
    expect(p.button('Download my data').disabled).toBe(false);
    p.button('Sign out').click();
    await settle();
    expect(p.reloads()).toBe(1);
    p.dispose();
  });

  it('delete refused: the page says the account is still there and when to try again', async () => {
    const p = await open({ 'POST delete': TODAY });
    p.stage.querySelector<HTMLButtonElement>('.rl-profile__delete')?.click();
    [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button, [role="dialog"] button')].at(-1)?.click();
    await settle();
    expect(times(p.asked, 'POST delete')).toBe(1);
    expect(p.status()).toBe(DELETE);
    expect(p.reloads()).toBe(0);
    p.dispose();
  });
});
