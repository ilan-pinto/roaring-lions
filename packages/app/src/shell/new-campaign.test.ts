// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryLedgerStore, newCampaign, type MemoryLedgerStore } from '../ledger-store';
import { askNewCampaign, freshDeclined, freshLanding, freshStays, menuNewCampaign, purgeCampaign, withoutFresh } from './new-campaign';

// Literal hosts (oracles take literals): the deployed game, the desktop build, and a dev server.
const WEB = { prod: true, hostname: 'play.example.com', protocol: 'https:' };
const DESKTOP = { prod: true, hostname: 'roaring-lions.local', protocol: 'app:' };
const DEV = { prod: false, hostname: 'localhost', protocol: 'http:' };
/** The question where none may be put: asking is itself the failure. */
const neverAsked = (): Promise<boolean> => Promise.reject(new Error('asked where the silent form holds'));

// Literal keys (oracles take literals).
const CLAIMING = 'lions.account.claiming';
const LEDGER = 'lions.campaign.ledger';
const TUTORIAL_DONE = 'lions.tutorial.done';
const ACCOUNT = 'lions.brigade.account';

/** A campaign in progress: a ledger, the tutorial done, and an account; the claim marker seeded when `claiming`. */
function inProgress(claiming: boolean): MemoryLedgerStore {
  const store = memoryLedgerStore({
    [LEDGER]: JSON.stringify({ 'campaign.completed_missions': ['a'] }),
    [TUTORIAL_DONE]: '1',
    // A per-campaign pay record the grants log explains (`migrateAccount` bounds it), as ledger-store.test.ts seeds it.
    [ACCOUNT]: JSON.stringify({ version: 2, balance: 310, earned_total: 310, paid: { a: 310 }, campaign_paid: { a: 310 },
      unlocks: [], upgrades: {}, grants: [{ source: 'earned', amount: 310, missionId: 'a', at: 1 }] }),
  });
  if (claiming) store.map.set(CLAIMING, '1');
  return store;
}

afterEach(() => vi.restoreAllMocks());

describe('New campaign and the ?fresh landing survive a refused storage write (GH-2446)', () => {
  it('precondition: under the claim marker newCampaign throws', () => {
    expect(() => newCampaign(inProgress(true))).toThrow();
  });

  it('refused at the first write: purgeCampaign logs and does not throw, and nothing is removed', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = inProgress(true);
    const before = new Map(store.map);
    expect(() => purgeCampaign(store)).not.toThrow();
    expect(new Map(store.map)).toEqual(before);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('refused at the last write (a quota in startCampaign): the ledger and the flag are already gone, and it does not throw', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = inProgress(false);
    const account = store.raw(ACCOUNT);
    const quota = {
      ...store,
      startCampaign: (): void => {
        throw new DOMException('the quota has been exceeded', 'QuotaExceededError');
      },
    };
    expect(() => purgeCampaign(quota)).not.toThrow();
    expect(store.raw(LEDGER)).toBeNull();
    expect(store.raw(TUTORIAL_DONE)).toBeNull();
    expect(store.raw(ACCOUNT)).toBe(account);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('unrefused, it removes the ledger key and the tutorial flag exactly as today, and logs nothing', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = inProgress(false);
    expect(store.readAccount().campaign_paid).toEqual({ a: 310 });
    purgeCampaign(store);
    expect(store.raw(LEDGER)).toBeNull();
    expect(store.raw(TUTORIAL_DONE)).toBeNull();
    expect(store.readAccount().campaign_paid).toEqual({});
    expect(error).not.toHaveBeenCalled();
  });
});

describe("the shell's two ways into a new campaign, as main.ts wires them (GH-2566, GH-2699 item 5)", () => {
  /** The menu's New campaign with the menu redraw recorded, and the store as the redraw found it. */
  function menu(store: MemoryLedgerStore, frozen: boolean): { ledgerAtRedraw: (string | null)[] } {
    const ledgerAtRedraw: (string | null)[] = [];
    menuNewCampaign(store, () => frozen, () => void ledgerAtRedraw.push(store.raw(LEDGER)));
    return { ledgerAtRedraw };
  }

  it('New campaign purges, then redraws the menu once, on the purged store', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = inProgress(false);
    expect(menu(store, false).ledgerAtRedraw).toEqual([null]);
    expect(store.raw(TUTORIAL_DONE)).toBeNull();
    expect(error).not.toHaveBeenCalled();
  });

  it('refused, New campaign still redraws the menu, logs once, and removes nothing', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = inProgress(true);
    const before = new Map(store.map);
    let redraws: (string | null)[] = [];
    expect(() => (redraws = menu(store, false).ledgerAtRedraw)).not.toThrow();
    expect(redraws).toHaveLength(1);
    expect(new Map(store.map)).toEqual(before);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('while a spend holds the campaign, New campaign does nothing: no purge, no redraw', () => {
    const store = inProgress(false);
    const before = new Map(store.map);
    expect(menu(store, true).ledgerAtRedraw).toEqual([]);
    expect(new Map(store.map)).toEqual(before);
  });

  it('?fresh off a mission purges; on the way into a mission, or without fresh, it does not', async () => {
    const fresh = inProgress(false);
    expect(await freshLanding('?fresh=1', false, fresh, DEV, neverAsked)).toEqual({ purged: true, asked: false });
    expect(fresh.raw(LEDGER)).toBeNull();
    for (const [search, isMission] of [['?fresh=1', true], ['', false], ['?sandbox=qarn_hadid', false]] as const) {
      const store = inProgress(false);
      const before = new Map(store.map);
      expect(await freshLanding(search, isMission, store, DEV, neverAsked)).toEqual({ purged: false, asked: false });
      expect(new Map(store.map)).toEqual(before);
    }
  });

  it('main.ts reaches both through this module, and purges nowhere else (source pin)', () => {
    const main = readFileSync(resolve(__dirname, '../main.ts'), 'utf8');
    expect(main).toContain('const fresh = await freshLanding(landingSearch, landingIsMission, ledgerStore, freshHost, () => askNewCampaign(document.body));');
    expect(main).toMatch(/newCampaign: \(\) =>\s+menuNewCampaign\(\s+ledgerStore,\s+\(\) => spendFlowRef\?\.gate\.campaignFrozen\(\) === true,/);
    expect(main).not.toMatch(/purgeCampaign|newCampaign\(ledgerStore\)/);
  });

  it('refused, the ?fresh landing logs and does not throw out of boot', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = inProgress(true);
    await expect(freshLanding('?fresh', false, store, DEV, neverAsked)).resolves.toEqual({ purged: true, asked: false });
    expect(store.raw(LEDGER)).not.toBeNull();
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe("on a player's host, a link that starts the campaign over asks first", () => {
  /** The question, with its answer and how often it was put. */
  function asking(answer: boolean | Error): { ask: () => Promise<boolean>; times: () => number } {
    let n = 0;
    return {
      ask: () => {
        n++;
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      },
      times: () => n,
    };
  }

  it('with a campaign stored it asks once, and "no" removes nothing', async () => {
    for (const host of [WEB, DESKTOP]) {
      const store = inProgress(false);
      const before = new Map(store.map);
      const q = asking(false);
      expect(await freshLanding('?fresh=1', false, store, host, q.ask)).toEqual({ purged: false, asked: true });
      expect(q.times()).toBe(1);
      expect(new Map(store.map)).toEqual(before);
    }
  });

  it('"yes" starts the campaign over, exactly as the silent form does', async () => {
    const store = inProgress(false);
    const q = asking(true);
    expect(await freshLanding('?fresh=1', false, store, WEB, q.ask)).toEqual({ purged: true, asked: true });
    expect(q.times()).toBe(1);
    expect(store.raw(LEDGER)).toBeNull();
    expect(store.raw(TUTORIAL_DONE)).toBeNull();
    expect(store.readAccount().campaign_paid).toEqual({});
  });

  it('nothing is removed before the answer arrives', async () => {
    const store = inProgress(false);
    const before = new Map(store.map);
    let answerIt: (v: boolean) => void = () => {};
    const landing = freshLanding('?fresh=1', false, store, WEB, () => new Promise<boolean>((r) => (answerIt = r)));
    await Promise.resolve();
    expect(new Map(store.map)).toEqual(before);
    answerIt(true);
    expect(await landing).toEqual({ purged: true, asked: true });
    expect(store.raw(LEDGER)).toBeNull();
  });

  it('a question that fails counts as "no": nothing is removed, and it does not throw out of boot', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = inProgress(false);
    const before = new Map(store.map);
    await expect(freshLanding('?fresh=1', false, store, WEB, asking(new Error('no dialog')).ask)).resolves.toEqual({ purged: false, asked: true });
    expect(new Map(store.map)).toEqual(before);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('each of the three things a new campaign removes is enough to ask', async () => {
    const account = JSON.stringify({ version: 2, balance: 310, earned_total: 310, paid: { a: 310 }, campaign_paid: { a: 310 },
      unlocks: [], upgrades: {}, grants: [{ source: 'earned', amount: 310, missionId: 'a', at: 1 }] });
    const stored: Record<string, string>[] = [
      { [LEDGER]: JSON.stringify({ 'campaign.completed_missions': ['a'] }) },
      { [TUTORIAL_DONE]: '1' },
      { [ACCOUNT]: account },
    ];
    for (const seed of stored) {
      const store = memoryLedgerStore(seed);
      const before = new Map(store.map);
      const q = asking(false);
      expect(await freshLanding('?fresh', false, store, WEB, q.ask)).toEqual({ purged: false, asked: true });
      expect(q.times()).toBe(1);
      expect(new Map(store.map)).toEqual(before);
    }
  });

  it('with nothing a new campaign removes, it neither asks nor writes: every stored byte stays', async () => {
    const brigade = JSON.stringify({ version: 2, balance: 310, earned_total: 310, paid: { a: 310 }, campaign_paid: {},
      unlocks: [], upgrades: {}, grants: [{ source: 'earned', amount: 310, missionId: 'a', at: 1 }] });
    const seeds: Record<string, string>[] = [
      {},
      { 'lions.saves': '[]', 'lions.roar': '{"version":1}' },
      { [ACCOUNT]: brigade },
      // Account text this build would read differently from how it is stored: left as it is, not written back.
      { [ACCOUNT]: JSON.stringify({ version: 2, balance: 900, earned_total: 310, paid: { a: 310 }, campaign_paid: {}, unlocks: [], upgrades: {},
        grants: [{ source: 'earned', amount: 310, missionId: 'a', at: 1 }], later: { kept: true } }) },
      { [ACCOUNT]: '[1,2,3]' },
      { [ACCOUNT]: 'null' },
    ];
    for (const seed of seeds) {
      for (const isMission of [false, true]) {
        const store = memoryLedgerStore(seed);
        const before = new Map(store.map);
        const q = asking(true);
        expect(await freshLanding('?fresh', isMission, store, WEB, q.ask)).toEqual({ purged: false, asked: false });
        expect(q.times()).toBe(0);
        expect(new Map(store.map)).toEqual(before);
      }
    }
  });

  it('precondition for the test above: the silent form does write such an account back', async () => {
    const text = JSON.stringify({ version: 2, balance: 900, earned_total: 310, paid: { a: 310 }, campaign_paid: {}, unlocks: [], upgrades: {},
      grants: [{ source: 'earned', amount: 310, missionId: 'a', at: 1 }], later: { kept: true } });
    const store = memoryLedgerStore({ [ACCOUNT]: text });
    expect(await freshLanding('?fresh', false, store, DEV, neverAsked)).toEqual({ purged: true, asked: false });
    expect(store.raw(ACCOUNT)).not.toBe(text);
  });

  it('a store that cannot be read is asked about, not purged unseen', async () => {
    const store = inProgress(false);
    const before = new Map(store.map);
    const unreadable = {
      ...store,
      snapshotCampaign: (): never => {
        throw new DOMException('the operation is insecure', 'SecurityError');
      },
    };
    const q = asking(false);
    expect(await freshLanding('?fresh', false, unreadable, WEB, q.ask)).toEqual({ purged: false, asked: true });
    expect(q.times()).toBe(1);
    expect(new Map(store.map)).toEqual(before);
  });

  it('on the way into a mission it asks too: "no" removes nothing, "yes" starts over before the mission', async () => {
    const kept = inProgress(false);
    const before = new Map(kept.map);
    const no = asking(false);
    expect(await freshLanding('?fresh=1', true, kept, WEB, no.ask)).toEqual({ purged: false, asked: true });
    expect(no.times()).toBe(1);
    expect(new Map(kept.map)).toEqual(before);

    const over = inProgress(false);
    expect(await freshLanding('?mission=a&fresh', true, over, WEB, asking(true).ask)).toEqual({ purged: true, asked: true });
    expect(over.raw(LEDGER)).toBeNull();
  });

  it('an account that is stored but cannot be read is asked about, alone', async () => {
    for (const text of ['{"version":2,"balance":310', 'not json at all']) {
      const store = memoryLedgerStore({ [ACCOUNT]: text });
      const q = asking(false);
      expect(await freshLanding('?fresh', false, store, WEB, q.ask)).toEqual({ purged: false, asked: true });
      expect(q.times()).toBe(1);
      expect(store.raw(ACCOUNT)).toBe(text);
    }
  });

  it('without the flag it never asks, whatever is stored', async () => {
    for (const isMission of [false, true]) {
      const store = inProgress(false);
      const before = new Map(store.map);
      const q = asking(true);
      expect(await freshLanding('?tester=dana', isMission, store, WEB, q.ask)).toEqual({ purged: false, asked: false });
      expect(q.times()).toBe(0);
      expect(new Map(store.map)).toEqual(before);
    }
  });

  it('off a player\'s host the silent form stays: a dev server, a production build on this machine, a preview', async () => {
    for (const host of [DEV, { prod: true, hostname: 'localhost', protocol: 'http:' }, { prod: true, hostname: '127.0.0.1', protocol: 'http:' },
      { prod: false, hostname: 'play.example.com', protocol: 'https:' }]) {
      const store = inProgress(false);
      const q = asking(false);
      expect(await freshLanding('?fresh=1', false, store, host, q.ask)).toEqual({ purged: true, asked: false });
      expect(q.times()).toBe(0);
      expect(store.raw(LEDGER)).toBeNull();

      const mission = inProgress(false);
      const before = new Map(mission.map);
      expect(await freshLanding('?fresh=1', true, mission, host, q.ask)).toEqual({ purged: false, asked: false });
      expect(q.times()).toBe(0);
      expect(new Map(mission.map)).toEqual(before);
    }
  });

  it('main.ts puts the real question, reloads without the flag after a "no", and sends no boot time for a boot that waited (source pin)', () => {
    const main = readFileSync(resolve(__dirname, '../main.ts'), 'utf8');
    expect(main).toContain(
      [
        '  const fresh = await freshLanding(landingSearch, landingIsMission, ledgerStore, freshHost, () => askNewCampaign(document.body));',
        '  if (freshDeclined(fresh)) {',
        '    window.location.replace(withoutFresh(window.location.href));',
        '    return;',
        '  }',
        '',
      ].join('\n')
    );
    expect(main).toContain('const freshHost = { prod: import.meta.env.PROD, hostname: location.hostname, protocol: location.protocol };');
    expect(main).toContain("await router.start({ drop: freshStays(landingIsMission, freshHost) ? [] : ['fresh'] });");
    expect(main).toContain('if (!fresh.asked) requestAnimationFrame(() => requestAnimationFrame(() => telemetry().boot(performance.now())));');
    // The question's wording lives in one place here, and is the menu's, key for key.
    expect(main).not.toContain('menu.newCampaign.confirm');
    const menu = readFileSync(resolve(__dirname, '../ui/menu.ts'), 'utf8');
    const mine = readFileSync(resolve(__dirname, 'new-campaign.ts'), 'utf8');
    for (const key of ['menu.newCampaign.confirm.title', 'menu.newCampaign.confirm.body', 'menu.newCampaign.confirm.action']) {
      expect(menu).toContain(`t('${key}')`);
      expect(mine).toContain(`t('${key}')`);
    }
  });

  it('a "no" is the one outcome that reloads', () => {
    expect(freshDeclined({ purged: false, asked: true })).toBe(true);
    expect(freshDeclined({ purged: true, asked: true })).toBe(false);
    expect(freshDeclined({ purged: false, asked: false })).toBe(false);
    expect(freshDeclined({ purged: true, asked: false })).toBe(false);
  });

  it('the flag stays on the address only on the way into a mission off a player\'s host', () => {
    expect(freshStays(true, DEV)).toBe(true);
    expect(freshStays(true, { prod: true, hostname: 'localhost', protocol: 'http:' })).toBe(true);
    expect(freshStays(false, DEV)).toBe(false);
    for (const host of [WEB, DESKTOP]) {
      expect(freshStays(true, host)).toBe(false);
      expect(freshStays(false, host)).toBe(false);
    }
  });

  it('withoutFresh takes the flag off an address and leaves the rest', () => {
    expect(withoutFresh('https://play.example.com/?fresh')).toBe('https://play.example.com/');
    expect(withoutFresh('https://play.example.com/?fresh=1&tester=dana#top')).toBe('https://play.example.com/?tester=dana#top');
    expect(withoutFresh('https://play.example.com/mission/a?tester=dana&fresh=1')).toBe('https://play.example.com/mission/a?tester=dana');
    expect(withoutFresh('https://play.example.com/?mission=a&fresh&fresh=2')).toBe('https://play.example.com/?mission=a');
    // However the flag is spelled, what comes back no longer carries it, so a "no" can never ask twice.
    for (const href of ['https://play.example.com/?%66resh=1', 'https://play.example.com/?a=1&fres%68', 'https://play.example.com/versus/ABC234?fresh=&fresh']) {
      expect(new URL(withoutFresh(href)).searchParams.has('fresh')).toBe(false);
    }
    expect(new URL(withoutFresh('https://play.example.com/?a=1&fres%68')).searchParams.get('a')).toBe('1');
  });
});

describe('the question itself, as boot puts it', () => {
  afterEach(() => document.body.replaceChildren());
  const settle = async (): Promise<void> => {
    await Promise.resolve();
    await Promise.resolve();
  };
  /** The landing on the deployed game with a campaign stored, the real dialog on the page, not yet answered. */
  async function landed(): Promise<{ store: MemoryLedgerStore; before: Map<string, string>; outcome: Promise<{ purged: boolean; asked: boolean }> }> {
    const store = inProgress(false);
    const before = new Map(store.map);
    const outcome = freshLanding('?fresh=1', false, store, WEB, () => askNewCampaign(document.body));
    await settle();
    return { store, before, outcome };
  }
  const text = (sel: string): string | null => document.querySelector(sel)?.textContent ?? null;

  it('is the menu\'s dialog, word for word, marked as the kind that cannot be undone', async () => {
    const l = await landed();
    expect(document.querySelectorAll('.rl-confirm')).toHaveLength(1);
    expect(text('.rl-confirm .rl-panel__band')).toBe('Start the campaign over?');
    expect(text('.rl-confirm__body')).toBe(
      'Your campaign progress and tutorial completion start over, and every mission pays credits again. Your brigade \u2014 its credits, unlocks and upgrades \u2014 stays.'
    );
    expect(text('.rl-confirm__yes')).toBe('Start over');
    expect(document.querySelector<HTMLElement>('.rl-confirm__yes')?.dataset.danger).toBe('1');
    expect(new Map(l.store.map)).toEqual(l.before);
    document.querySelector<HTMLElement>('.rl-confirm__no')?.click();
    await l.outcome;
  });

  it('Cancel and Escape remove nothing and take the dialog down', async () => {
    const answers: (() => void)[] = [
      () => document.querySelector<HTMLElement>('.rl-confirm__no')?.click(),
      () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
    ];
    for (const answer of answers) {
      const l = await landed();
      answer();
      expect(await l.outcome).toEqual({ purged: false, asked: true });
      expect(new Map(l.store.map)).toEqual(l.before);
      expect(document.querySelectorAll('.rl-confirm')).toHaveLength(0);
    }
  });

  it('"Start over" starts the campaign over', async () => {
    const l = await landed();
    document.querySelector<HTMLElement>('.rl-confirm__yes')?.click();
    expect(await l.outcome).toEqual({ purged: true, asked: true });
    expect(l.store.raw(LEDGER)).toBeNull();
    expect(l.store.raw(TUTORIAL_DONE)).toBeNull();
    expect(document.querySelectorAll('.rl-confirm')).toHaveLength(0);
  });
});
