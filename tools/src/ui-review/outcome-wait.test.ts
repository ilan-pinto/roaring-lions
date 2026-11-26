// `waitForOutcome` (GH-1830): a defeat screen that never shows is a skipped state with the page's reading, not a thrown timeout.
// Every input is a literal fake page; the page-side reader runs against a literal fake `document` and `window`.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeOutcomeState, readOutcomeState, waitForOutcome, type OutcomePage, type OutcomeState } from './outcome-wait';

const TIMEOUT = 'page.waitForSelector: Timeout 20000ms exceeded.\nCall log:\n  - waiting for locator(\'.rl-outcome[data-outcome="defeat"]\') to be visible';
const DEFEAT = '.rl-outcome[data-outcome="defeat"]';

const fakePage = (o: { wait: 'seen' | 'never'; state?: OutcomeState | 'throws' }): OutcomePage & { waits: { selector: string; timeout: number }[] } => {
  const waits: { selector: string; timeout: number }[] = [];
  return {
    waits,
    waitForSelector: async (selector, options) => {
      waits.push({ selector, timeout: options.timeout });
      if (o.wait === 'never') throw new Error(TIMEOUT);
    },
    evaluate: (async () => {
      if (o.state === 'throws' || o.state === undefined) throw new Error('page.evaluate: Target page, context or browser has been closed');
      return o.state;
    }) as OutcomePage['evaluate'],
  };
};

describe('waitForOutcome', () => {
  it('a screen that shows is taken, nothing is skipped, and the page is not read', async () => {
    const onSkip = vi.fn();
    const page = fakePage({ wait: 'seen' });
    expect(await waitForOutcome(page, DEFEAT, '25-outcome-defeat', 20000, onSkip)).toBe(true);
    expect(onSkip).not.toHaveBeenCalled();
    expect(page.waits).toEqual([{ selector: DEFEAT, timeout: 20000 }]);
  });

  it('a screen that never shows is skipped once: it does not throw, and the reason carries the page reading', async () => {
    const onSkip = vi.fn();
    const state: OutcomeState = { moments: [], aar: false, tick: 412, result: 'ongoing' };
    await expect(waitForOutcome(fakePage({ wait: 'never', state }), DEFEAT, '25-outcome-defeat', 20000, onSkip)).resolves.toBe(false);
    expect(onSkip).toHaveBeenCalledTimes(1);
    const [label, reason] = onSkip.mock.calls[0] as [string, string];
    expect(label).toBe('25-outcome-defeat');
    expect(reason).toContain('not visible within 20 s');
    expect(reason).toContain('no .rl-outcome');
    expect(reason).toContain('sim tick 412');
    expect(reason).toContain('runtime.result ongoing');
    expect(reason).not.toContain('\n'); // one line: it goes into a log and a Markdown list
  });

  it('tells the two faults apart: a moment of ANOTHER outcome, and an end that was reached then dismissed', async () => {
    const wrong = vi.fn();
    await waitForOutcome(fakePage({ wait: 'never', state: { moments: ['victory'], aar: false, tick: 90, result: 'victory' } }), DEFEAT, 'x', 20000, wrong);
    expect(wrong.mock.calls[0][1]).toContain('.rl-outcome [data-outcome="victory"]');
    expect(wrong.mock.calls[0][1]).toContain('runtime.result victory');
    const dismissed = vi.fn();
    await waitForOutcome(fakePage({ wait: 'never', state: { moments: [], aar: true, tick: 90, result: 'defeat' } }), DEFEAT, 'x', 20000, dismissed);
    expect(dismissed.mock.calls[0][1]).toContain('.rl-aar present');
    expect(dismissed.mock.calls[0][1]).toContain('runtime.result defeat');
  });

  it('a page that cannot be read still skips, and says so', async () => {
    const onSkip = vi.fn();
    expect(await waitForOutcome(fakePage({ wait: 'never', state: 'throws' }), DEFEAT, '25', 20000, onSkip)).toBe(false);
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onSkip.mock.calls[0][1]).toContain('page state unreadable');
  });

  it('the wait is the one asked for, and the reason names its length', async () => {
    const onSkip = vi.fn();
    const page = fakePage({ wait: 'never', state: { moments: [], aar: false, tick: 1, result: 'ongoing' } });
    await waitForOutcome(page, '.rl-aar', '17-debrief', 7000, onSkip);
    expect(page.waits).toEqual([{ selector: '.rl-aar', timeout: 7000 }]);
    expect(onSkip.mock.calls[0][1]).toContain('.rl-aar not visible within 7 s');
  });
});

describe('describeOutcomeState', () => {
  it('names every moment, in order, and an unreadable tick', () => {
    expect(describeOutcomeState({ moments: ['defeat', ''], aar: false, tick: null, result: null })).toBe(
      '.rl-outcome [data-outcome="defeat"] [data-outcome=""]; .rl-aar absent; sim tick unreadable; runtime.result unreadable'
    );
  });
});

describe('readOutcomeState (the function that runs in the page)', () => {
  const g = globalThis as unknown as { window?: unknown; document?: unknown };
  const saved = { window: g.window, document: g.document };
  afterEach(() => {
    g.window = saved.window;
    g.document = saved.document;
  });
  const install = (o: { moments?: (string | null)[]; aar?: boolean; lions?: unknown }): void => {
    g.window = { __lions: o.lions };
    g.document = {
      querySelectorAll: (sel: string) => (sel === '.rl-outcome' ? (o.moments ?? []).map((m) => ({ getAttribute: () => m })) : []),
      querySelector: (sel: string) => (sel === '.rl-aar' && o.aar === true ? {} : null),
    };
  };

  it('reads each moment, the report, the tick and the result off the page', () => {
    install({ moments: ['defeat', null], aar: true, lions: { sim: { tick: 77 }, runtime: { result: 'defeat' } } });
    expect(readOutcomeState()).toEqual({ moments: ['defeat', ''], aar: true, tick: 77, result: 'defeat' });
  });

  it('a page with no __lions reads null, not a throw', () => {
    install({});
    expect(readOutcomeState()).toEqual({ moments: [], aar: false, tick: null, result: null });
  });

  it('is shippable into the page: its text names no helper of this module', () => {
    expect(readOutcomeState.toString()).not.toContain('__name');
  });
});

describe('shoot.ts is wired to it', () => {
  const src = fs.readFileSync(path.join(__dirname, 'shoot.ts'), 'utf8');
  it('the defeat and report waits go through waitForOutcome, never a bare waitForSelector that throws', () => {
    expect(src).toContain(`waitForOutcome(page, '.rl-outcome[data-outcome="defeat"]'`);
    expect(src).toContain(`waitForOutcome(page, '.rl-aar'`);
    expect(src).not.toContain(`page.waitForSelector('.rl-outcome[data-outcome="defeat"]'`);
    expect(src).not.toContain(`page.waitForSelector('.rl-aar'`);
  });
});
