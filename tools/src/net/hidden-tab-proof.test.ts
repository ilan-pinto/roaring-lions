// GH-2958: the pure parts of `pnpm net:hidden-tab`. The browser run itself never runs in CI. Oracles are literals.
import { describe, expect, it } from 'vitest';
import { ackGaps, failures, parseArgs, stalledMs, type EngineRow } from './hidden-tab-proof';

function row(over: Partial<EngineRow>): EngineRow {
  return {
    engine: 'chromium', hiddenBy: 'cdp-minimize', hideTries: [],
    visible: { acks: 60, longestMs: 600, overStall: 0 },
    hidden: { acks: 840, longestMs: 1100, overStall: 0 },
    rafWhileHidden: 0, stalledHiddenMs: 0,
    atReturn: { seat0: 9000, page: 8998, status: { kind: 'live', behind: 2 } },
    heapMiB: null, consoleErrors: [], skipped: null,
    ...over,
  };
}

describe('parseArgs', () => {
  it('defaults: all three engines, 7 minutes hidden, headless, this checkout', () => {
    expect(parseArgs([])).toEqual({ engines: ['chromium', 'firefox', 'webkit'], hiddenMs: 420_000, appRepo: null, headed: false, out: null });
  });
  it('reads engines, minutes, headed and an app checkout; refuses what it does not know', () => {
    const a = parseArgs(['--', '--engines=webkit,chromium', '--hidden-min=6.5', '--headed', '--app-repo=/x/y', '--port=5300']);
    expect(a).toEqual({ engines: ['webkit', 'chromium'], hiddenMs: 390_000, appRepo: '/x/y', headed: true, out: null });
    expect(parseArgs(['--engines=edge'])).toEqual({ error: 'unknown engine "edge": chromium, firefox, webkit' });
    expect(parseArgs(['--hidden-min=0.5'])).toEqual({ error: '--hidden-min is 1-20 minutes' });
    expect(parseArgs(['--engines=webkit,webkit'])).toEqual({ error: '--engines entries must be distinct' });
    expect('error' in parseArgs(['--loud'])).toBe(true);
  });
});

describe('ackGaps', () => {
  it('counts the acks inside the window and the longest gap, the window edges included', () => {
    expect(ackGaps([500, 1000, 1500, 2000], 1000, 3000)).toEqual({ acks: 3, longestMs: 1000, overStall: 0 });
  });
  it('a gap over 2 s is a stall the room raised; exactly 2 s is not', () => {
    expect(ackGaps([0, 2000, 4500, 5000], 0, 5000)).toEqual({ acks: 4, longestMs: 2500, overStall: 1 });
  });
  it('a window with no ack is one gap its whole length', () => {
    expect(ackGaps([100, 9000], 1000, 8000)).toEqual({ acks: 0, longestMs: 7000, overStall: 1 });
  });
  it('a silent tail after the last ack counts', () => {
    expect(ackGaps([1000, 1500], 1000, 6000)).toEqual({ acks: 2, longestMs: 4500, overStall: 1 });
  });
});

describe('stalledMs', () => {
  it('sums the time seat 0 saw the room behind-stalled on seat 1, clipped to the window', () => {
    const s = [
      { t: 0, behindOnSeat1: true },
      { t: 100, behindOnSeat1: false },
      { t: 200, behindOnSeat1: true },
      { t: 450, behindOnSeat1: true },
      { t: 500, behindOnSeat1: false },
    ];
    expect(stalledMs(s, 50, 1000)).toBe(50 + 300);
    expect(stalledMs(s, 0, 300)).toBe(100 + 100);
  });
  it('the last sample holds to the window end', () => {
    expect(stalledMs([{ t: 0, behindOnSeat1: false }, { t: 400, behindOnSeat1: true }], 0, 1000)).toBe(600);
  });
});

describe('failures', () => {
  it('a seat that kept up has none', () => {
    expect(failures(row({}))).toEqual([]);
  });
  it('never passes a page that was not hidden, or a skipped row', () => {
    expect(failures(row({ hiddenBy: null }))).toEqual(['the page never reported hidden with its rAF stopped']);
    expect(failures(row({ skipped: 'boom' }))).toEqual(['boom']);
  });
  it('names a gap over the stall threshold, no acks at all, stalled time and a page left behind at the return', () => {
    expect(failures(row({ hidden: { acks: 12, longestMs: 61_000, overStall: 7 } }))).toEqual(['7 ack gap(s) over 2000 ms while hidden (longest 61000 ms)']);
    expect(failures(row({ hidden: { acks: 0, longestMs: 420_000, overStall: 1 } }))).toEqual(['no ack was sent while hidden']);
    expect(failures(row({ stalledHiddenMs: 2050 }))).toEqual(['seat 0 saw 2050 ms behind-stalled on seat 1 while hidden']);
    expect(failures(row({ atReturn: { seat0: 9000, page: 8989, status: null } }))).toEqual(['at the return the page was at tick 8989, seat 0 at 9000']);
    expect(failures(row({ atReturn: { seat0: 9000, page: 8990, status: null } }))).toEqual([]);
  });
});
