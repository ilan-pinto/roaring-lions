// `bootBattlefield` (GH-1830): a slow battlefield boot skips its state and the walk goes on. Every input is a literal fake page; nothing here
// reads the helper's own constants except the 60 s default, which is the number 07c has always used.
import { describe, expect, it, vi } from 'vitest';
import { bootBattlefield, LIONS_WAIT_MS, makeSkipState, type BootPage } from './boot-battlefield';

const TIMEOUT = 'page.goto: Timeout 30000ms exceeded.\nCall log:\n  - navigating to "http://localhost:5176/free-play/x", waiting until "load"';

// A fake browser page that keeps a `window` per DOCUMENT: a goto that commits replaces it with a fresh one, as a navigation does; a goto that
// times out before committing leaves the old document (and its `__lions`) in place. `fn` runs against that window, so the helper's real
// predicate is what is tested.
type FakeWindow = { __lions?: object; __rlBootMark?: string };
const fakePage = (o: {
  goto: 'ok' | 'timeout';
  lions: 'up' | 'never';
  /** `timeout` only: did the new document commit before the load gave up? */
  committed?: boolean;
  /** The document the walk was on before this goto. */
  before?: FakeWindow;
}): BootPage & { gotoCalls: string[]; waitOptions: { timeout: number }[]; window: FakeWindow } => {
  const gotoCalls: string[] = [];
  const waitOptions: { timeout: number }[] = [];
  const self = { window: o.before ?? ({} as FakeWindow) };
  const runIn = <T>(fn: () => T): T => {
    const g = globalThis as unknown as { window?: FakeWindow };
    const saved = g.window;
    g.window = self.window;
    try {
      return fn();
    } finally {
      g.window = saved;
    }
  };
  return {
    gotoCalls,
    waitOptions,
    get window() {
      return self.window;
    },
    goto: async (url) => {
      gotoCalls.push(url);
      if (o.goto === 'ok' || o.committed === true) self.window = o.lions === 'up' ? { __lions: {} } : {};
      if (o.goto === 'timeout') throw new Error(TIMEOUT);
    },
    evaluate: async (fn, arg) => {
      runIn(() => fn(arg));
    },
    waitForFunction: async (fn, arg, options) => {
      waitOptions.push(options);
      if (!runIn(() => fn(arg))) throw new Error('page.waitForFunction: Timeout 60000ms exceeded.');
    },
  };
};

describe('bootBattlefield', () => {
  it('a battlefield that boots is taken, and nothing is skipped', async () => {
    const onSkip = vi.fn();
    const page = fakePage({ goto: 'ok', lions: 'up' });
    expect(await bootBattlefield(page, 'http://x/a', '07c', onSkip)).toBe(true);
    expect(onSkip).not.toHaveBeenCalled();
    expect(page.gotoCalls).toEqual(['http://x/a']);
  });

  it('a goto that times out is NOT fatal: the state is still taken if __lions comes up inside the wait', async () => {
    const onSkip = vi.fn();
    const page = fakePage({ goto: 'timeout', lions: 'up', committed: true });
    await expect(bootBattlefield(page, 'http://x/a', '07d', onSkip)).resolves.toBe(true);
    expect(onSkip).not.toHaveBeenCalled();
    expect(page.waitOptions).toEqual([{ timeout: LIONS_WAIT_MS }]);
  });

  it('a __lions that never appears skips the state, once, naming it and the wait', async () => {
    const onSkip = vi.fn();
    expect(await bootBattlefield(fakePage({ goto: 'ok', lions: 'never' }), 'http://x/a', '27-cursor-sheet', onSkip)).toBe(false);
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onSkip).toHaveBeenCalledWith('27-cursor-sheet', 'window.__lions did not appear within 60 s');
  });

  it('a goto that timed out AND a __lions that never came: skipped, and the reason names the goto', async () => {
    const onSkip = vi.fn();
    await expect(bootBattlefield(fakePage({ goto: 'timeout', lions: 'never' }), 'http://x/a', '07d', onSkip)).resolves.toBe(false);
    expect(onSkip).toHaveBeenCalledTimes(1);
    const [label, reason] = onSkip.mock.calls[0] as [string, string];
    expect(label).toBe('07d');
    expect(reason).toContain('window.__lions did not appear within 60 s');
    expect(reason).toContain('page.goto: page.goto: Timeout 30000ms exceeded.');
    expect(reason).not.toContain('\n'); // one line: it goes into a log and a Markdown list
  });

  it('the wait is the one asked for, and its length is what the reason says', async () => {
    const onSkip = vi.fn();
    const page = fakePage({ goto: 'ok', lions: 'never' });
    await bootBattlefield(page, 'http://x/a', '28', onSkip, 5000);
    expect(page.waitOptions).toEqual([{ timeout: 5000 }]);
    expect(onSkip).toHaveBeenCalledWith('28', 'window.__lions did not appear within 5 s');
  });

  it('the default wait is the 60 s the walk has always given __lions', () => {
    expect(LIONS_WAIT_MS).toBe(60000);
  });
});

describe('bootBattlefield: an old battlefield must not satisfy the wait', () => {
  it('a goto that times out BEFORE the new document commits leaves the previous mission up: that __lions does not count, the state is skipped', async () => {
    const onSkip = vi.fn();
    const page = fakePage({ goto: 'timeout', lions: 'up', committed: false, before: { __lions: {} } });
    expect(await bootBattlefield(page, 'http://x/a', '07d', onSkip)).toBe(false);
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it('the same goto that DOES commit its new document is taken, though the old one also had __lions', async () => {
    const onSkip = vi.fn();
    const page = fakePage({ goto: 'timeout', lions: 'up', committed: true, before: { __lions: {} } });
    expect(await bootBattlefield(page, 'http://x/a', '27', onSkip)).toBe(true);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('a clean goto over an old battlefield is taken on the new document', async () => {
    const page = fakePage({ goto: 'ok', lions: 'up', before: { __lions: {} } });
    expect(await bootBattlefield(page, 'http://x/a', '28', vi.fn())).toBe(true);
  });

  it('two boots on one page do not share a mark: the second does not mistake the first one for its own old document', async () => {
    const marks: string[] = [];
    const page = fakePage({ goto: 'ok', lions: 'up' });
    const evaluate = page.evaluate.bind(page);
    page.evaluate = async (fn, arg) => {
      marks.push(arg);
      await evaluate(fn, arg);
    };
    await bootBattlefield(page, 'http://x/a', 'a', vi.fn());
    await bootBattlefield(page, 'http://x/b', 'b', vi.fn());
    expect(new Set(marks).size).toBe(2);
  });
});

describe('makeSkipState', () => {
  it('logs one line naming the state and the reason', () => {
    const lines: string[] = [];
    makeSkipState(() => null, (l) => lines.push(l))('27-cursor-sheet', 'no __lions');
    expect(lines).toEqual(['  27-cursor-sheet skipped: no __lions']);
  });

  it('writes the skip into the diag recording, and the sink is looked up at the skip, not at creation (shoot.ts starts the recording later)', () => {
    let sink: { skip: (n: string, r: string) => void } | null = null;
    const skip = makeSkipState(() => sink, () => undefined);
    const seen: string[][] = [];
    skip('before-recording', 'r0'); // no recording yet: must not throw, and is only logged
    sink = { skip: (n, r) => seen.push([n, r]) };
    skip('07d', 'r1');
    expect(seen).toEqual([['07d', 'r1']]);
  });
});
