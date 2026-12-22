// One report per match (GH-2249, GH-2920 part 2): the wait while a send is out, and the sent state.
import { describe, expect, it, vi } from 'vitest';
import { reportOnce } from './report-once';

describe('reportOnce', () => {
  it('starts open; begin makes it busy, a stored settle makes it sent for good', () => {
    const r = reportOnce();
    expect([r.busy(), r.sent()]).toEqual([false, false]);
    expect(r.begin()).toBe(true);
    expect([r.busy(), r.sent()]).toEqual([true, false]);
    r.settle(true);
    expect([r.busy(), r.sent()]).toEqual([true, true]);
    expect(r.begin()).toBe(false);
  });

  it('a second begin while one is on its way is refused: no second report from another entry or a closed dialog', () => {
    const r = reportOnce();
    expect(r.begin()).toBe(true);
    expect(r.begin()).toBe(false);
  });

  it('a send that was not stored (a dry run, closed, refused, failed) leaves it open again', () => {
    const r = reportOnce();
    r.begin();
    r.settle(false);
    expect([r.busy(), r.sent()]).toEqual([false, false]);
    expect(r.begin()).toBe(true);
  });

  it('tells listeners of each change only, and a settle with nothing on its way changes nothing', () => {
    const r = reportOnce();
    const fn = vi.fn();
    r.onChange(fn);
    r.settle(true);
    expect(fn).not.toHaveBeenCalled();
    expect(r.sent()).toBe(false);
    r.begin();
    r.begin();
    r.settle(true);
    r.settle(true);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('a listener that throws stops neither the others nor the caller', () => {
    const r = reportOnce();
    const after = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    r.onChange(() => {
      throw new Error('boom');
    });
    r.onChange(after);
    expect(() => r.begin()).not.toThrow();
    expect(after).toHaveBeenCalledTimes(1);
  });

  it('an unsubscribed listener is not told, and each match has its own', () => {
    const r = reportOnce();
    const a = vi.fn();
    r.onChange(a)();
    r.begin();
    expect(a).not.toHaveBeenCalled();
    expect(reportOnce().busy()).toBe(false);
  });
});
