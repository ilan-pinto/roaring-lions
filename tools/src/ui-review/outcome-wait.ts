// The ui:shots wait for an outcome screen, without letting a missing one end the walk (GH-1830).
//
// The defeat screen is the last stop of the walk before the victory capture. On PR 1839's head the wait for `.rl-outcome[data-outcome="defeat"]`
// timed out at 20 s (as it had at 15 s twice), `waitForSelector` threw, and every capture after it was lost. A timeout here is one
// of two different faults and a bare TimeoutError cannot say which: the moment never came (the sim never ended, or it ended and the UI
// never showed it) or it came and was dismissed before the wait saw it. So a timeout is turned into a skipped state, and the page is read
// at that moment: every `.rl-outcome` and its `data-outcome`, whether the after-action report is up, the sim tick and `runtime.result`.
// The reading goes into the skip's reason, which shoot.ts writes into the --diag trace. Pure of Playwright: a test hands it a fake page.

export interface OutcomeState {
  /** The `data-outcome` of every `.rl-outcome` element in the document, in order ('' when it has none). Empty: no moment is up. */
  moments: string[];
  /** Is the after-action report (`.rl-aar`) in the document? */
  aar: boolean;
  /** `__lions.sim.tick`, or null when `__lions` is gone. */
  tick: number | null;
  /** `__lions.runtime.result` ('ongoing' | 'victory' | 'defeat'), or null when it cannot be read. */
  result: string | null;
}

export interface OutcomePage {
  waitForSelector(selector: string, options: { timeout: number }): Promise<unknown>;
  evaluate<T>(fn: () => T): Promise<T>;
}

/**
 * Runs IN THE PAGE: it is shipped by `Function.prototype.toString`, so it holds no named inner function (tsx's keepNames would put a
 * `__name` call in its text, and the page has no `__name`) and reads nothing from this module.
 */
export const readOutcomeState = (): OutcomeState => {
  const w = window as unknown as { __lions?: { sim?: { tick?: unknown }; runtime?: { result?: unknown } } };
  const tick = w.__lions?.sim?.tick;
  const result = w.__lions?.runtime?.result;
  return {
    moments: Array.from(document.querySelectorAll('.rl-outcome')).map((e) => e.getAttribute('data-outcome') ?? ''),
    aar: document.querySelector('.rl-aar') !== null,
    tick: typeof tick === 'number' ? tick : null,
    result: typeof result === 'string' ? result : null,
  };
};

/** One line, for a log and a Markdown list: what the page showed when the wait gave up. */
export function describeOutcomeState(s: OutcomeState | null): string {
  if (s === null) return 'page state unreadable';
  const moments = s.moments.length === 0 ? 'no .rl-outcome' : `.rl-outcome ${s.moments.map((m) => `[data-outcome="${m}"]`).join(' ')}`;
  return `${moments}; .rl-aar ${s.aar ? 'present' : 'absent'}; sim tick ${s.tick === null ? 'unreadable' : s.tick}; runtime.result ${s.result === null ? 'unreadable' : s.result}`;
}

const oneLine = (err: unknown): string => String(err instanceof Error ? err.message : err).split('\n')[0].slice(0, 160);

/**
 * Wait up to `timeoutMs` for `selector`. True when it appeared. False, after one `onSkip(label, reason)`, when it did not; the reason names
 * the wait and carries the page state at that moment. Never throws for a missing element.
 */
export async function waitForOutcome(
  page: OutcomePage,
  selector: string,
  label: string,
  timeoutMs: number,
  onSkip: (label: string, reason: string) => void
): Promise<boolean> {
  try {
    await page.waitForSelector(selector, { timeout: timeoutMs });
    return true;
  } catch (err) {
    const state = await page.evaluate(readOutcomeState).catch(() => null);
    onSkip(label, `${selector} not visible within ${timeoutMs / 1000} s (${oneLine(err)}); the page then showed: ${describeOutcomeState(state)}`);
    return false;
  }
}
