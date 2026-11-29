// `waitForOutcome` (GH-1830): a defeat screen that never shows is a skipped state with the page's reading, not a thrown timeout.
// Every input is a literal fake page; the page-side reader runs against a literal fake `document` and `window`.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sim } from '@lions/sim';
import { defeatSkipLabel, describeOutcomeState, readOutcomeState, reportIsUp, waitForOutcome, type OutcomePage, type OutcomeState } from './outcome-wait';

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
    expect((await waitForOutcome(page, DEFEAT, '25-outcome-defeat', 20000, onSkip)).seen).toBe(true);
    expect(onSkip).not.toHaveBeenCalled();
    expect(page.waits).toEqual([{ selector: DEFEAT, timeout: 20000 }]);
  });

  it('a screen that never shows is skipped once: it does not throw, and the reason carries the page reading', async () => {
    const onSkip = vi.fn();
    const state: OutcomeState = { moments: [], aar: false, tick: 412, result: 'ongoing' };
    expect((await waitForOutcome(fakePage({ wait: 'never', state }), DEFEAT, '25-outcome-defeat', 20000, onSkip)).seen).toBe(false);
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
    expect((await waitForOutcome(fakePage({ wait: 'never', state: 'throws' }), DEFEAT, '25', 20000, onSkip)).seen).toBe(false);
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

describe('a defeat moment that was missed but whose report is up', () => {
  const up: OutcomeState = { moments: [], aar: true, tick: 600, result: 'defeat' };
  const gone: OutcomeState = { moments: [], aar: false, tick: 600, result: 'ongoing' };

  it('hands back the page reading with the miss, so the caller can still take the debrief', async () => {
    const wait = await waitForOutcome(fakePage({ wait: 'never', state: up }), DEFEAT, () => 'x', 20000, vi.fn());
    expect(wait).toEqual({ seen: false, state: up });
    expect(reportIsUp('state' in wait ? wait.state : null)).toBe(true);
  });

  it('the report is up only when the page says so: absent, or an unreadable page, is not', () => {
    expect(reportIsUp(gone)).toBe(false);
    expect(reportIsUp(null)).toBe(false);
  });

  it('the skip names only the capture that is lost: 25-outcome-defeat when the report is up, both when it is not', async () => {
    const withReport = vi.fn();
    await waitForOutcome(fakePage({ wait: 'never', state: up }), DEFEAT, defeatSkipLabel, 20000, withReport);
    expect(withReport.mock.calls[0][0]).toBe('25-outcome-defeat');
    const without = vi.fn();
    await waitForOutcome(fakePage({ wait: 'never', state: gone }), DEFEAT, defeatSkipLabel, 20000, without);
    expect(without.mock.calls[0][0]).toBe('25-outcome-defeat and 17-debrief');
    const unreadable = vi.fn();
    await waitForOutcome(fakePage({ wait: 'never', state: 'throws' }), DEFEAT, defeatSkipLabel, 20000, unreadable);
    expect(unreadable.mock.calls[0][0]).toBe('25-outcome-defeat and 17-debrief');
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
    install({ moments: ['defeat', null], aar: true, lions: { sim: { tickCount: 77 }, runtime: { result: 'defeat' } } });
    expect(readOutcomeState()).toEqual({ moments: ['defeat', ''], aar: true, tick: 77, result: 'defeat' });
  });

  // GH-1830: the first version read `sim.tick`, which is a METHOD on the sim, so the tick was never recorded and its test, written with the
  // same name, agreed. The sim here is the real one: whatever its tick counter is called, the reader must find it on this very object.
  it('reads the tick off a REAL Sim, by the name the sim itself uses', () => {
    const sim = new Sim({ seed: 3, width: 8, height: 8, capacity: 4 });
    sim.tick();
    sim.tick();
    sim.tick();
    install({ lions: { sim, runtime: { result: 'ongoing' } } });
    const counters = Object.entries(sim).filter(([, v]) => typeof v === 'number' && v === 3).map(([k]) => k);
    expect(counters).toContain('tickCount'); // the sim still names its counter this way; if not, this line is the one to read
    expect(readOutcomeState().tick).toBe(3);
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

  it('a skipped defeat with the report up still takes 17-debrief, and its label comes from defeatSkipLabel', () => {
    expect(src).toContain(`waitForOutcome(page, '.rl-outcome[data-outcome="defeat"]', defeatSkipLabel,`);
    expect(src).toContain('reportIsUp(');
    expect(src).toMatch(/reportIsUp\([^)]*\)[^\n]*\n?[^\n]*shot\(page, dir, '17-debrief'\)/);
  });
});
