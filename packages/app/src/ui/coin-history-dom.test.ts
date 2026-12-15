// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { CoinRowView, CoinsView } from '@lions/economy';
import type { CallResult } from '../account/client';
import { t } from '../i18n/t';
import { coinAmountText, coinHistory, coinRowElement, coinWhatText, type CoinNames } from './coin-history';

// GH-1385 batch 10: the History block's parts one at a time: the sign and class of an amount, the wording of a team row at 0, and
// the busy, hidden and disabled state of the table, the More button and the Retry button across a page, a failure and a 429.

afterEach(() => document.body.replaceChildren());

const names: CoinNames = { mission: () => undefined, unit: () => undefined };
const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
const okPage = (rows: CoinRowView[], next: string | null): CallResult<CoinsView> => ({ ok: true, status: 200, body: { rows, next } });
const bad = (status: number): CallResult<CoinsView> => ({ ok: false, status, body: { error: 'x' } } as unknown as CallResult<CoinsView>);
const earn = (delta: number): CoinRowView => ({ at: 1_700_000_000_000, delta, what: { kind: 'earn', source: 'star' } });
const q = <E extends Element>(root: Element, sel: string): E => root.querySelector(sel) as E;

describe('the amount of a row', () => {
  it('+1, -1 and 0 read as such, and a row of 0 or more is the "in" class, a loss the "out" class', () => {
    expect(coinAmountText(1)).toBe(t('profile.coins.plus', { n: 1 }));
    expect(coinAmountText(-1)).toBe(t('profile.coins.minus', { n: 1 }));
    expect(coinAmountText(0)).toBe(t('profile.coins.zero'));
    const cls = (d: number) => q<HTMLElement>(coinRowElement(earn(d), names), '.rl-profile__coin-amount').className;
    expect(cls(1)).toContain('--in');
    expect(cls(0)).toContain('--in');
    expect(cls(-1)).toContain('--out');
  });

  it('a team row words a correction only when it took coins away: 0 and 1 read as "from the team"', () => {
    expect(coinWhatText({ kind: 'team' }, 0, names)).toBe(t('profile.coins.row.team.plus'));
    expect(coinWhatText({ kind: 'team' }, 1, names)).toBe(t('profile.coins.row.team.plus'));
    expect(coinWhatText({ kind: 'team' }, -1, names)).toBe(t('profile.coins.row.team.minus'));
  });
});

describe('the History block across a page, a failure and a 429', () => {
  const mount = (script: Array<CallResult<CoinsView> | Promise<CallResult<CoinsView>>>) => {
    const asked: Array<string | undefined> = [];
    const box = coinHistory({
      load: (before) => {
        asked.push(before);
        return Promise.resolve(script.shift() ?? okPage([], null));
      },
      names,
      isDisposed: () => false,
    });
    document.body.appendChild(box);
    return { box, asked };
  };
  const parts = (box: HTMLElement) => ({
    table: q<HTMLTableElement>(box, '.rl-profile__coin-table'),
    more: q<HTMLButtonElement>(box, '.rl-profile__more'),
    retry: q<HTMLButtonElement>(box, '.rl-profile__coin-retry'),
    status: q<HTMLElement>(box, '.rl-profile__coin-status'),
  });

  it('before the first page lands: the table, More and Retry are hidden and the buttons are disabled', async () => {
    let release!: (r: CallResult<CoinsView>) => void;
    const { box } = mount([new Promise<CallResult<CoinsView>>((r) => (release = r))]);
    const p = parts(box);
    expect([p.table.hidden, p.more.hidden, p.retry.hidden]).toEqual([true, true, true]);
    expect([p.more.disabled, p.retry.disabled]).toEqual([true, true]);
    release(okPage([earn(5)], 'c1'));
    await flush();
    expect([p.table.hidden, p.more.hidden, p.more.disabled]).toEqual([false, false, false]);
  });

  it('a click on More while a page is loading asks for nothing more, and the next page asks with the cursor', async () => {
    let release!: (r: CallResult<CoinsView>) => void;
    const { box, asked } = mount([okPage([earn(5)], 'c1'), new Promise<CallResult<CoinsView>>((r) => (release = r))]);
    await flush();
    const p = parts(box);
    p.more.click();
    p.more.click();
    p.more.click();
    expect(asked).toEqual([undefined, 'c1']);
    release(okPage([earn(6)], null));
    await flush();
    expect(p.more.hidden).toBe(true);
    expect(p.table.querySelectorAll('.rl-profile__coin-row')).toHaveLength(2);
  });

  it('a failure shows the connection line and Retry; a 429 shows the limit line; a good page after clears both', async () => {
    const { box } = mount([bad(500), bad(429), okPage([earn(5)], null)]);
    await flush();
    const p = parts(box);
    expect([p.status.textContent, p.retry.hidden, p.table.hidden]).toEqual([t('profile.coins.needsConnection'), false, true]);
    p.retry.click();
    await flush();
    expect(p.status.textContent).toBe(t('profile.coins.limit'));
    p.retry.click();
    await flush();
    expect([p.status.textContent, p.retry.hidden, p.table.hidden]).toEqual(['', true, false]);
  });

  it('an empty last page says so only when nothing is shown; a last page with rows does not', async () => {
    const empty = mount([okPage([], null)]);
    await flush();
    expect(parts(empty.box).status.textContent).toBe(t('profile.coins.empty'));
    document.body.replaceChildren();
    const some = mount([okPage([earn(5)], null)]);
    await flush();
    expect(parts(some.box).status.textContent).toBe('');
  });
});
