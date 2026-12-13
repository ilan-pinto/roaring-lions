// @vitest-environment jsdom
// GH-2062: the match-over panel's "Watch replay" button exists exactly when the caller can open one.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { showNetEnd } from './net-end';

afterEach(() => { document.body.replaceChildren(); });

describe('the match-over panel offers the replay', () => {
  it('a recorded match draws Watch replay, between the way out and Play again, and the click opens it', () => {
    const replay = vi.fn();
    const again = vi.fn();
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'annihilation' }, 0, { again, menu: vi.fn(), replay });
    const btn = document.querySelector<HTMLButtonElement>('.rl-net-end [data-act="replay"]');
    expect(btn?.textContent).toBe('Watch replay');
    expect([...document.querySelectorAll('.rl-foot__end [data-act]')].map((b) => (b as HTMLElement).dataset.act)).toEqual(['replay', 'again']);
    btn?.click();
    expect(replay).toHaveBeenCalledTimes(1);
    expect(again).not.toHaveBeenCalled();
  });

  it('a match that was not recorded whole (a rejoin) draws no such button', () => {
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'annihilation' }, 0, { again: vi.fn(), menu: vi.fn() });
    expect(document.querySelector('[data-act="replay"]')).toBeNull();
    expect(document.querySelector('[data-act="again"]')).not.toBeNull();
  });
});
