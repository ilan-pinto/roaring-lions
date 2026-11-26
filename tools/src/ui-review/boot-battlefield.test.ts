// `bootBattlefield` (GH-1830): a slow battlefield boot skips its state and the walk goes on. Every input is a literal fake page; nothing here
// reads the helper's own constants except the 60 s default, which is the number 07c has always used.
import { describe, expect, it, vi } from 'vitest';
import { bootBattlefield, LIONS_WAIT_MS, type BootPage } from './boot-battlefield';

const TIMEOUT = 'page.goto: Timeout 30000ms exceeded.\nCall log:\n  - navigating to "http://localhost:5176/free-play/x", waiting until "load"';

const fakePage = (o: { goto: 'ok' | 'timeout'; lions: 'up' | 'never' }): BootPage & { gotoCalls: string[]; waitOptions: { timeout: number }[] } => {
  const gotoCalls: string[] = [];
  const waitOptions: { timeout: number }[] = [];
  return {
    gotoCalls,
    waitOptions,
    goto: async (url) => {
      gotoCalls.push(url);
      if (o.goto === 'timeout') throw new Error(TIMEOUT);
    },
    waitForFunction: async (_fn, _arg, options) => {
      waitOptions.push(options);
      if (o.lions === 'never') throw new Error('page.waitForFunction: Timeout 60000ms exceeded.');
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
    const page = fakePage({ goto: 'timeout', lions: 'up' });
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
