// @vitest-environment jsdom
/**
 * GH-2062: `pickJsonFile` always settles. It used to `void file.text().then(resolve)`, so a read that rejected left the promise
 * pending for ever, and the replay viewer's `picking` flag stayed true with its Open button dead.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pickJsonFile } from './pick-file';

/** Drives the hidden input: whatever `files` the test sets is what the `change` event sees. */
function pick(files: unknown[], accept?: string, maxBytes?: number): Promise<string | null> {
  let input: HTMLInputElement | null = null;
  const real = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    const el = real(tag);
    if (tag === 'input') {
      input = el as HTMLInputElement;
      Object.defineProperty(el, 'files', { value: files });
      (el as HTMLInputElement).click = (): void => { queueMicrotask(() => el.dispatchEvent(new Event('change'))); };
    }
    return el;
  });
  const p = pickJsonFile(accept, maxBytes);
  expect(input).not.toBeNull();
  return p;
}
const file = (text: () => Promise<string>, size = 10): unknown => ({ size, text });

afterEach(() => { vi.restoreAllMocks(); });

describe('pickJsonFile settles on every path', () => {
  it('resolves the text of the chosen file', async () => {
    await expect(pick([file(async () => 'abc')])).resolves.toBe('abc');
  });
  it('resolves null on a cancelled picker', async () => {
    await expect(pick([])).resolves.toBeNull();
  });
  it('REJECTS when the file cannot be read (it used to stay pending for ever)', async () => {
    await expect(pick([file(() => Promise.reject(new Error('read failed')))])).rejects.toThrow('read failed');
  });
  it('rejects with a RangeError, without reading the text, for a file over the cap', async () => {
    const text = vi.fn(async () => 'never');
    await expect(pick([file(text, 1001)], '.json', 1000)).rejects.toBeInstanceOf(RangeError);
    expect(text).not.toHaveBeenCalled();
  });
  it('reads a file exactly at the cap', async () => {
    await expect(pick([file(async () => 'ok', 1000)], '.json', 1000)).resolves.toBe('ok');
  });
});

describe('GH-2491: a dismissed dialog settles the pick', () => {
  /** A hidden input whose click() opens nothing: the test fires what the browser would. */
  function silentInput(): { input: () => HTMLInputElement } {
    let el: HTMLInputElement | null = null;
    const real = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const made = real(tag);
      if (tag === 'input') {
        el = made as HTMLInputElement;
        (made as HTMLInputElement).click = (): void => undefined;
      }
      return made;
    });
    return {
      input: () => {
        if (el === null) throw new Error('no input was made');
        return el;
      },
    };
  }
  /** Settles `p`, or 'never settled' once a second of fake time has passed. */
  async function within(p: Promise<string | null>): Promise<string | null> {
    const race = Promise.race([p, new Promise<string>((res) => setTimeout(() => res('never settled'), 1000))]);
    await vi.advanceTimersByTimeAsync(1000);
    return race;
  }
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves null on the input\'s cancel event (current browsers fire cancel, not change, on a dismissed dialog)', async () => {
    vi.useFakeTimers();
    const s = silentInput();
    const p = pickJsonFile();
    s.input().dispatchEvent(new Event('cancel'));
    await expect(within(p)).resolves.toBeNull();
  });

  it('with neither cancel nor change, it is still pending (the bound above can see a hang)', async () => {
    vi.useFakeTimers();
    silentInput();
    await expect(within(pickJsonFile())).resolves.toBe('never settled');
  });

  it('a change after a cancel does not read the file: the pick already settled null', async () => {
    vi.useFakeTimers();
    const s = silentInput();
    const text = vi.fn(async () => 'late');
    const p = pickJsonFile();
    s.input().dispatchEvent(new Event('cancel'));
    Object.defineProperty(s.input(), 'files', { value: [{ size: 4, text }] });
    s.input().dispatchEvent(new Event('change'));
    await expect(within(p)).resolves.toBeNull();
    expect(text).not.toHaveBeenCalled();
  });

  it('a cancel after a change with a file does not turn the read into null', async () => {
    vi.useFakeTimers();
    const s = silentInput();
    let finish: (t: string) => void = () => undefined;
    const p = pickJsonFile();
    Object.defineProperty(s.input(), 'files', { value: [{ size: 4, text: () => new Promise<string>((res) => { finish = res; }) }] });
    s.input().dispatchEvent(new Event('change'));
    s.input().dispatchEvent(new Event('cancel')); // while the text is still being read
    finish('read');
    await expect(within(p)).resolves.toBe('read');
  });
});
