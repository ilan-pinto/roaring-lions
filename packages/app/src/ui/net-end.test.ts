// @vitest-environment jsdom
//
// The match-over panel (N1b task 10): the result from THIS seat's side, its
// reason, and two ways out. It writes nothing -- no ledger, no account, no
// credits, no save -- which the storage spy below holds.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { showNetEnd, showNoResult } from './net-end';
import { reportOnce } from '../feedback/report-once';
import { t } from '../i18n/t';

afterEach(() => {
  document.body.innerHTML = '';
});

const deps = () => ({ again: vi.fn(), menu: vi.fn() });
const title = (): string => (document.querySelector('.rl-net-end .rl-panel__title')?.textContent ?? '').trim();
const reason = (): string => (document.querySelector('.rl-net-end__reason')?.textContent ?? '').trim();
const button = (act: string): HTMLButtonElement | null => document.querySelector(`.rl-net-end button[data-act="${act}"]`);

describe('showNoResult: a void match on the same panel', () => {
  const acts = (): (string | undefined)[] => [...document.querySelectorAll<HTMLElement>('.rl-net-end button')].map((x) => x.dataset.act);

  it('a desync says when, that nobody wins or loses, and the room; Report the problem is offered only with somewhere to send it', () => {
    const problem = vi.fn();
    showNoResult(document.body, { why: 'desync', tick: 1219 }, 'ABCDEF', { ...deps(), problem });
    expect(title()).toBe('No result');
    expect(reason()).toBe("The two games went out of step at 1:01, so this match doesn't count. Nobody wins or loses. Room ABCDEF.");
    expect(acts()).toEqual(['menu', 'problem', 'again']);
    button('problem')?.click();
    expect(problem).toHaveBeenCalledTimes(1);
    document.body.innerHTML = '';
    showNoResult(document.body, { why: 'desync', tick: 1219 }, 'ABCDEF', deps());
    expect(acts()).toEqual(['menu', 'again']);
  });

  it('a room that stopped the match says so, with no problem to report', () => {
    showNoResult(document.body, { why: 'void' }, 'ABCDEF', { ...deps(), problem: vi.fn() });
    expect([title(), reason()]).toEqual(['No result', "The room had to stop this match, so it doesn't count. Nobody wins or loses."]);
    expect(acts()).toEqual(['menu', 'again']);
  });

  it('a closed room never promises that nobody lost', () => {
    showNoResult(document.body, { why: 'closed' }, 'ABCDEF', deps());
    expect(title()).toBe('Match closed.');
    expect(reason()).toBe('The room has closed, so this match cannot go on. If you were disconnected for more than a minute, it may have counted as a loss.');
    expect(reason()).not.toContain('Nobody');
  });

  it('the ways out work, the main button has the focus, and the disposer takes it down', () => {
    const d = deps();
    const dispose = showNoResult(document.body, { why: 'void' }, 'ABCDEF', d);
    expect(document.activeElement).toBe(button('again'));
    button('again')?.click();
    button('menu')?.click();
    expect([d.again.mock.calls.length, d.menu.mock.calls.length]).toEqual([1, 1]);
    dispose();
    expect(document.querySelector('.rl-net-end')).toBeNull();
  });
});

describe('the main button', () => {
  it('is Find another opponent after a public match, Play again between friends, with or without a result', () => {
    const label = (): string | undefined => button('again')?.textContent ?? undefined;
    const said = (publicMatch: boolean | undefined): (string | undefined)[] => {
      const extra = publicMatch === undefined ? {} : { publicMatch };
      document.body.innerHTML = '';
      showNetEnd(document.body, { kind: 'won', side: 0, by: 'annihilation' }, 0, { ...deps(), ...extra });
      const a = label();
      document.body.innerHTML = '';
      showNoResult(document.body, { why: 'void' }, 'ABCDEF', { ...deps(), ...extra });
      return [a, label()];
    };
    expect(said(true)).toEqual(['Find another opponent', 'Find another opponent']);
    expect(said(false)).toEqual(['Play again', 'Play again']);
    expect(said(undefined)).toEqual(['Play again', 'Play again']);
  });
});

describe('showNetEnd', () => {
  // GH-2911: the end panel's Report, drawn only when the caller passes `report` (a PUBLIC match only).
  it('draws Report player only with a report hook, beside Main menu, and hands the click to the caller', () => {
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'annihilation' }, 0, deps());
    expect(button('report')).toBeNull();
    document.body.innerHTML = '';
    const report = vi.fn();
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'annihilation' }, 0, { ...deps(), report });
    const b = button('report');
    expect(b?.textContent).toBe('Report player');
    expect([...document.querySelectorAll<HTMLElement>('.rl-net-end button')].map((x) => x.dataset.act)).toEqual(['menu', 'report', 'again']);
    b?.click();
    expect(report).toHaveBeenCalledTimes(1);
  });

  // GH-2249 (GH-2920 part 2): one report per match, from every entry; the panel repaints live and lets go on dispose.
  it('Report is disabled while a report is on its way and says sent once stored, live; dispose releases the listener', () => {
    const state = reportOnce();
    const report = vi.fn();
    const unwatch = vi.fn();
    const real = state.onChange.bind(state);
    vi.spyOn(state, 'onChange').mockImplementation((fn) => {
      const off = real(fn);
      return () => {
        unwatch();
        off();
      };
    });
    const dispose = showNetEnd(document.body, { kind: 'won', side: 0, by: 'annihilation' }, 0, { ...deps(), report, reportState: state });
    expect(button('report')?.disabled).toBe(false);
    state.begin();
    expect([button('report')?.disabled, button('report')?.textContent]).toEqual([true, t('report.open')]);
    state.settle(true);
    expect([button('report')?.disabled, button('report')?.textContent]).toEqual([true, t('report.done')]);
    button('report')?.dispatchEvent(new MouseEvent('click'));
    expect(report).not.toHaveBeenCalled();
    dispose();
    expect(unwatch).toHaveBeenCalledTimes(1);
  });

  it('a panel shown after the report was sent (from the pause menu) draws Report sent at once', () => {
    const state = reportOnce();
    state.begin();
    state.settle(true);
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'annihilation' }, 0, { ...deps(), report: vi.fn(), reportState: state });
    expect([button('report')?.disabled, button('report')?.textContent]).toEqual([true, t('report.done')]);
  });

  it('viewer 0 with side 0 winning reads Victory, with the reason', () => {
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'annihilation' }, 0, deps());
    expect(title()).toBe('Victory');
    expect(reason()).toBe('Their force is destroyed');
  });

  it('viewer 1 on the same result reads Defeat', () => {
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'annihilation' }, 1, deps());
    expect(title()).toBe('Defeat');
    expect(reason()).toBe('Your force is destroyed');
  });

  it('names a surrender and a leave from the winner\'s side', () => {
    showNetEnd(document.body, { kind: 'won', side: 1, by: 'surrender' }, 1, deps());
    expect([title(), reason()]).toEqual(['Victory', 'They surrendered']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'won', side: 1, by: 'surrender' }, 0, deps());
    expect([title(), reason()]).toEqual(['Defeat', 'You surrendered']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'left' }, 0, deps());
    expect([title(), reason()]).toEqual(['Victory', 'They left the match']);
  });

  it('a forfeit names the reason on the winner\'s panel, and the dropper reads its own side of it', () => {
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'forfeit' }, 0, deps());
    expect([title(), reason()]).toEqual(['Victory', 'They disconnected']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'forfeit' }, 1, deps());
    expect([title(), reason()]).toEqual(['Defeat', 'You disconnected']);
  });

  it('GH-2958 part 2: a forfeit for holding the match says so, never "disconnected", on both panels', () => {
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'forfeit', cause: 'held' }, 0, deps());
    expect([title(), reason()]).toEqual(['Victory', 'They kept the match waiting for more than two minutes in total']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'forfeit', cause: 'held' }, 1, deps());
    expect([title(), reason()]).toEqual(['Defeat', 'You kept the match waiting for more than two minutes in total']);
  });

  it('GH-976: a win mode names its goal, from the winner\'s side and from the loser\'s', () => {
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'objective', mode: 'camp' }, 0, deps());
    expect([title(), reason()]).toEqual(['Victory', 'The enemy camp is destroyed']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'objective', mode: 'camp' }, 1, deps());
    expect([title(), reason()]).toEqual(['Defeat', 'Your camp is destroyed']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'won', side: 1, by: 'objective', mode: 'points' }, 1, deps());
    expect([title(), reason()]).toEqual(['Victory', 'Won on points: you reached the target first']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'won', side: 1, by: 'objective', mode: 'points' }, 0, deps());
    expect([title(), reason()]).toEqual(['Defeat', 'Lost on points: they reached the target first']);
  });

  it('GH-976 P3: capture the flag names the flag, from the captor\'s side and from the loser\'s', () => {
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'objective', mode: 'flag' }, 0, deps());
    expect([title(), reason()]).toEqual(['Victory', 'You captured their flag']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'objective', mode: 'flag' }, 1, deps());
    expect([title(), reason()]).toEqual(['Defeat', 'They captured your flag']);
  });

  it('GH-976 P3: a draw in a win-mode room does NOT read "Both forces destroyed": it names the goal both sides finished together', () => {
    showNetEnd(document.body, { kind: 'draw', by: 'mutual', mode: 'flag' }, 0, deps());
    expect([title(), reason()]).toEqual(['Draw', 'Both flags were captured together']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'draw', by: 'mutual', mode: 'points' }, 1, deps());
    expect([title(), reason()]).toEqual(['Draw', 'Level on points: you both reached the target together']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'draw', by: 'mutual', mode: 'camp' }, 1, deps());
    expect([title(), reason()]).toEqual(['Draw', 'Both camps fell together']);
    document.body.innerHTML = '';
    // Both sides wiped, in any room, is still what it was.
    showNetEnd(document.body, { kind: 'draw', by: 'mutual' }, 1, deps());
    expect(reason()).toBe('Both forces destroyed');
  });

  it('GH-976 P3: the time limit of a points room says it was decided on points, this seat\'s first', () => {
    showNetEnd(document.body, { kind: 'won', side: 1, by: 'time', forces: [3100, 800], points: [212, 355] }, 1, deps());
    expect([title(), reason()]).toEqual(['Victory', 'Time — won on points (355 vs 212)']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'won', side: 1, by: 'time', forces: [3100, 800], points: [212, 355] }, 0, deps());
    expect([title(), reason()]).toEqual(['Defeat', 'Time — lost on points (212 vs 355)']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'draw', by: 'time', forces: [3100, 800], points: [300, 300] }, 0, deps());
    expect([title(), reason()]).toEqual(['Draw', 'Time — level on points (300 vs 300)']);
    document.body.innerHTML = '';
    // With no points on the result it is the surviving-value line, as before.
    showNetEnd(document.body, { kind: 'won', side: 1, by: 'time', forces: [800, 3100] }, 1, deps());
    expect(reason()).toBe('Time — won on remaining forces (3,100 vs 800)');
  });

  it('a draw reads Draw, mutual or on equal forces at the time limit, for either viewer', () => {
    showNetEnd(document.body, { kind: 'draw', by: 'mutual' }, 1, deps());
    expect([title(), reason()]).toEqual(['Draw', 'Both forces destroyed']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'draw', by: 'time', forces: [1900, 1900] }, 0, deps());
    expect([title(), reason()]).toEqual(['Draw', 'Time — equal forces (1,900 vs 1,900)']);
  });

  it('a result on surviving value names the cause and both totals, this seat\'s first (2026-10-13)', () => {
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'stalemate', forces: [2450, 1900] }, 0, deps());
    expect([title(), reason()]).toEqual(['Victory', 'Stalemate — won on remaining forces (2,450 vs 1,900)']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'won', side: 0, by: 'stalemate', forces: [2450, 1900] }, 1, deps());
    expect([title(), reason()]).toEqual(['Defeat', 'Stalemate — lost on remaining forces (1,900 vs 2,450)']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'won', side: 1, by: 'time', forces: [800, 3100] }, 1, deps());
    expect([title(), reason()]).toEqual(['Victory', 'Time — won on remaining forces (3,100 vs 800)']);
    document.body.innerHTML = '';
    showNetEnd(document.body, { kind: 'draw', by: 'stalemate', forces: [600, 600] }, 1, deps());
    expect([title(), reason()]).toEqual(['Draw', 'Stalemate — equal forces (600 vs 600)']);
  });

  it('"Play again" calls again, "Main menu" calls menu, and Play again has focus', () => {
    const d = deps();
    showNetEnd(document.body, { kind: 'draw', by: 'time', forces: [1, 1] }, 0, d);
    const again = button('again');
    const menu = button('menu');
    expect(again?.textContent?.trim()).toBe('Play again');
    expect(menu?.textContent?.trim()).toBe('Main menu');
    expect(document.activeElement).toBe(again);
    again?.click();
    expect(d.again).toHaveBeenCalledTimes(1);
    expect(d.menu).not.toHaveBeenCalled();
    menu?.click();
    expect(d.menu).toHaveBeenCalledTimes(1);
  });

  it('its disposer removes everything it mounted', () => {
    const before = document.body.childElementCount;
    const dispose = showNetEnd(document.body, { kind: 'draw', by: 'time', forces: [1, 1] }, 0, deps());
    expect(document.body.childElementCount).toBeGreaterThan(before);
    dispose();
    expect(document.body.childElementCount).toBe(before);
    expect(document.querySelector('.rl-net-end')).toBeNull();
  });

  it('writes nothing to storage: no ledger, account, credits or save', () => {
    // jsdom's own localStorage is a bare {} on some Node versions and a real
    // Storage on others, so the test installs the shape it counts on: a
    // store per area that records every write.
    const writes: string[] = [];
    const store = (area: string): Storage => {
      const m = new Map<string, string>();
      return {
        get length() { return m.size; },
        key: (i: number) => [...m.keys()][i] ?? null,
        getItem: (k: string) => m.get(k) ?? null,
        setItem: (k: string, v: string) => { writes.push(`${area}.setItem ${k}`); m.set(k, v); },
        removeItem: (k: string) => { writes.push(`${area}.removeItem ${k}`); m.delete(k); },
        clear: () => { writes.push(`${area}.clear`); m.clear(); },
      };
    };
    const saved = { local: Object.getOwnPropertyDescriptor(window, 'localStorage'), session: Object.getOwnPropertyDescriptor(window, 'sessionStorage') };
    Object.defineProperty(window, 'localStorage', { value: store('local'), configurable: true });
    Object.defineProperty(window, 'sessionStorage', { value: store('session'), configurable: true });
    try {
      const d = deps();
      const dispose = showNetEnd(document.body, { kind: 'won', side: 0, by: 'surrender' }, 0, d);
      button('again')?.click();
      button('menu')?.click();
      dispose();
      expect(writes).toEqual([]);
    } finally {
      // jsdom keeps both on the prototype: an own property here only shadows it.
      if (saved.local) Object.defineProperty(window, 'localStorage', saved.local);
      else Reflect.deleteProperty(window, 'localStorage');
      if (saved.session) Object.defineProperty(window, 'sessionStorage', saved.session);
      else Reflect.deleteProperty(window, 'sessionStorage');
    }
  });
});
