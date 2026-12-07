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
