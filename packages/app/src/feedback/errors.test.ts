// GH-2371: the error ring a bug report carries. One line per error (the message and the first stack frame), cut to
// 300 characters, the last five kept oldest first, fed by window's error and unhandledrejection events.
//
// The 300 and the 5 are written here as literals, never read from context.ts; the window is a fake that records its
// listeners, so the events are plain objects and no DOM is needed.
import { beforeEach, describe, expect, it } from 'vitest';
import { clearErrorsForTest, errorLine, installErrorRing, pushError, recentErrors } from './errors';

beforeEach(() => clearErrorsForTest());

/** An Error with a hand-written stack, so the frame the line keeps is a literal. */
function withStack(err: Error, stack: string): Error {
  err.stack = stack;
  return err;
}

describe('errorLine (GH-2371)', () => {
  it('is the name, the message and the first stack frame', () => {
    const e = withStack(new TypeError('boom'), 'TypeError: boom\n    at f (a.js:1:2)\n    at g (b.js:3:4)');
    expect(errorLine(e)).toBe('TypeError: boom at f (a.js:1:2)');
  });

  it('takes a Firefox-style frame (name@file) when there is no "at " frame', () => {
    const e = withStack(new RangeError('too far'), 'f@a.js:1:2\ng@b.js:3:4');
    expect(errorLine(e)).toBe('RangeError: too far f@a.js:1:2');
  });

  it('is the name and message alone when the stack has no frame', () => {
    expect(errorLine(withStack(new Error('lost'), 'Error: lost'))).toBe('Error: lost');
  });

  it('returns a string reason as is', () => {
    expect(errorLine('the sync loop gave up')).toBe('the sync loop gave up');
  });

  it('stringifies any other reason', () => {
    expect(errorLine(42)).toBe('42');
    expect(errorLine(null)).toBe('null');
  });

  it('collapses runs of whitespace to single spaces', () => {
    expect(errorLine('one  \n\t two\n\nthree')).toBe('one two three');
    const e = withStack(new Error('a\n  b'), 'Error: a\n  b\n      at   f (a.js:1:2)');
    expect(errorLine(e)).toBe('Error: a b at f (a.js:1:2)');
  });

  it('cuts a reason longer than 300 characters to exactly 300, and keeps one of 300 whole', () => {
    const long = 'x'.repeat(301);
    expect(errorLine(long)).toBe('x'.repeat(300));
    expect(errorLine(long).length).toBe(300);
    expect(errorLine('y'.repeat(300))).toBe('y'.repeat(300));
    expect(errorLine('z'.repeat(299))).toBe('z'.repeat(299));
  });
});

describe('the ring (GH-2371)', () => {
  it('after seven pushes keeps the last five, oldest first', () => {
    for (const r of ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7']) pushError(r);
    expect(recentErrors()).toEqual(['e3', 'e4', 'e5', 'e6', 'e7']);
  });

  it('holds fewer than five as they came, and exactly five at five', () => {
    pushError('a');
    pushError('b');
    expect(recentErrors()).toEqual(['a', 'b']);
    for (const r of ['c', 'd', 'e']) pushError(r);
    expect(recentErrors()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('stores the cut line, not the raw reason', () => {
    pushError('q'.repeat(301));
    expect(recentErrors()).toEqual(['q'.repeat(300)]);
  });

  it('mutating the returned array does not change the ring', () => {
    pushError('kept');
    const got = recentErrors();
    got.push('injected');
    got[0] = 'overwritten';
    expect(recentErrors()).toEqual(['kept']);
  });
});

describe('installErrorRing (GH-2371)', () => {
  /** A window that records listeners, and fires them by hand. */
  function fakeWindow() {
    const listeners = new Map<string, ((e: Event) => void)[]>();
    const win = {
      addEventListener(type: string, fn: (e: Event) => void): void {
        listeners.set(type, [...(listeners.get(type) ?? []), fn]);
      },
    } as unknown as Pick<Window, 'addEventListener'>;
    const fire = (type: string, e: object): void => {
      for (const fn of listeners.get(type) ?? []) fn(e as Event);
    };
    const counts = (): Record<string, number> => Object.fromEntries([...listeners].map(([type, fns]) => [type, fns.length]));
    return { win, fire, counts };
  }

  it('listens for error and unhandledrejection, once each', () => {
    const w = fakeWindow();
    installErrorRing(w.win);
    expect(w.counts()).toEqual({ error: 1, unhandledrejection: 1 });
  });

  it("records an error event's error", () => {
    const w = fakeWindow();
    installErrorRing(w.win);
    w.fire('error', { error: withStack(new TypeError('boom'), 'TypeError: boom\n    at f (a.js:1:2)'), message: 'Uncaught TypeError: boom' });
    expect(recentErrors()).toEqual(['TypeError: boom at f (a.js:1:2)']);
  });

  it('falls back to the message when the error is null', () => {
    const w = fakeWindow();
    installErrorRing(w.win);
    w.fire('error', { error: null, message: 'Script error.' });
    expect(recentErrors()).toEqual(['Script error.']);
  });

  it("records an unhandledrejection's reason", () => {
    const w = fakeWindow();
    installErrorRing(w.win);
    w.fire('unhandledrejection', { reason: 'fetch refused' });
    w.fire('unhandledrejection', { reason: withStack(new Error('gone'), 'Error: gone\n    at h (c.js:5:6)') });
    expect(recentErrors()).toEqual(['fetch refused', 'Error: gone at h (c.js:5:6)']);
  });
});
