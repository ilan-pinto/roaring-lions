// GH-1406 part 4: a locale file that does not arrive is a warning that names the URL, never a silent fall back to English.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchLocaleJson, resetOverlayWarnings } from './overlay-fetch';

const URL_FR = '/game/locales/fr/missions.json';
const ok = (body: unknown, status = 200): typeof fetch => (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as typeof fetch;

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  resetOverlayWarnings();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('fetchLocaleJson', () => {
  it('returns the parsed file and says nothing', async () => {
    expect(await fetchLocaleJson('fr', URL_FR, 'mission text', ok({ m1: { name: 'X' } }))).toEqual({ m1: { name: 'X' } });
    expect(warn).not.toHaveBeenCalled();
  });

  it('never fetches and never warns for en or either pseudo-locale (they have no file)', async () => {
    const f = vi.fn();
    for (const lang of ['en', 'pseudo', 'pseudo-rtl']) expect(await fetchLocaleJson(lang, URL_FR, 'mission text', f as unknown as typeof fetch)).toBeNull();
    expect(f).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('a 404 is null and a warn naming the URL and the status', async () => {
    expect(await fetchLocaleJson('fr', URL_FR, 'mission text', ok('', 404))).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    const msg = String(warn.mock.calls[0][0]);
    expect(msg).toContain(URL_FR);
    expect(msg).toContain('404');
    expect(msg).toContain('mission text');
    expect(msg).toContain('playing in English');
  });

  it('a 200 whose body is not JSON (the single-page-app fallback page) is null and a warn that says so', async () => {
    expect(await fetchLocaleJson('fr', URL_FR, 'mission text', ok('<!doctype html><title>x</title>'))).toBeNull();
    const msg = String(warn.mock.calls[0][0]);
    expect(msg).toContain(URL_FR);
    expect(msg).toContain('not JSON');
    expect(msg).toContain('single-page-app fallback');
  });

  it('a request that throws is null and a warn with the reason', async () => {
    const boom = (async () => {
      throw new Error('offline');
    }) as typeof fetch;
    expect(await fetchLocaleJson('fr', URL_FR, 'unit text', boom)).toBeNull();
    const msg = String(warn.mock.calls[0][0]);
    expect(msg).toContain(URL_FR);
    expect(msg).toContain('offline');
  });

  it('warns once per URL a session, and again for a different URL', async () => {
    for (let i = 0; i < 3; i++) await fetchLocaleJson('fr', URL_FR, 'mission text', ok('', 404));
    expect(warn).toHaveBeenCalledTimes(1);
    await fetchLocaleJson('fr', '/game/locales/fr/units.json', 'unit text', ok('', 404));
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('is a warn and never an error (`pnpm ui:routes` fails on any console error)', async () => {
    await fetchLocaleJson('fr', URL_FR, 'mission text', ok('', 500));
    await fetchLocaleJson('fr', '/b', 'mission text', ok('nope'));
    await fetchLocaleJson('fr', '/c', 'mission text', (async () => { throw new Error('x'); }) as typeof fetch);
    expect(warn).toHaveBeenCalledTimes(3);
    expect(error).not.toHaveBeenCalled();
  });
});

// GH-2526: a request that never settles used to hold whatever awaited it (the boot, the mission overlay) for ever. It now
// gives up at the deadline: a null and one worded warning, exactly like a request that throws.
describe('fetchLocaleJson, a request that never arrives (GH-2526)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const hung = (): { fetchFn: typeof fetch; signals: (AbortSignal | undefined)[] } => {
    const signals: (AbortSignal | undefined)[] = [];
    const fetchFn = ((_url: string, init?: RequestInit) => {
      signals.push(init?.signal ?? undefined);
      return new Promise<Response>(() => {});
    }) as unknown as typeof fetch;
    return { fetchFn, signals };
  };

  it('resolves null at the 15 s deadline, warns once naming the URL, and aborts the request', async () => {
    vi.useFakeTimers();
    const { fetchFn, signals } = hung();
    let settled: unknown = 'pending';
    void fetchLocaleJson('fr', URL_FR, 'mission text', fetchFn).then((v) => (settled = v));
    await vi.advanceTimersByTimeAsync(14_999);
    expect(settled).toBe('pending');
    expect(warn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    const msg = String(warn.mock.calls[0][0]);
    expect(msg).toContain(URL_FR);
    expect(msg).toContain('mission text');
    expect(msg).toContain('15 s');
    expect(msg).toContain('playing in English');
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);
    expect(error).not.toHaveBeenCalled();
  });

  it('a request that honours the abort (as a real fetch does) is still worded as the timeout, once', async () => {
    vi.useFakeTimers();
    const fetchFn = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(new DOMException('The operation was aborted.', 'AbortError')));
      })) as unknown as typeof fetch;
    let settled: unknown = 'pending';
    void fetchLocaleJson('fr', URL_FR, 'mission text', fetchFn).then((v) => (settled = v));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(settled).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('did not arrive within 15 s');
  });

  it('a second call for the same URL also gives up at the deadline, and does not warn again', async () => {
    vi.useFakeTimers();
    const { fetchFn } = hung();
    const first = fetchLocaleJson('fr', URL_FR, 'mission text', fetchFn);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await first).toBeNull();
    const second = fetchLocaleJson('fr', URL_FR, 'mission text', fetchFn);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await second).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('a body that never finishes reading also gives up at the deadline', async () => {
    vi.useFakeTimers();
    const fetchFn = (async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }) as unknown as Response) as unknown as typeof fetch;
    let settled: unknown = 'pending';
    void fetchLocaleJson('fr', URL_FR, 'mission text', fetchFn).then((v) => (settled = v));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(settled).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('a file that arrives in time is returned, says nothing, and leaves no timer behind', async () => {
    vi.useFakeTimers();
    expect(await fetchLocaleJson('fr', URL_FR, 'mission text', ok({ m1: { name: 'X' } }))).toEqual({ m1: { name: 'X' } });
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(warn).not.toHaveBeenCalled();
  });

  it('en and the pseudo-locales never fetch and set no timer', async () => {
    vi.useFakeTimers();
    const f = vi.fn();
    for (const lang of ['en', 'pseudo', 'pseudo-rtl']) expect(await fetchLocaleJson(lang, URL_FR, 'mission text', f as unknown as typeof fetch)).toBeNull();
    expect(f).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
