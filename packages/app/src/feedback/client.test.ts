// The client half of POST /api/feedback (GH-464). The parts and the answers
// are the contract with the Worker (`packages/worker/src/feedback-ingest.ts`).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { feedbackBody, feedbackOpen, resetProbeForTest, sendFeedback, type FeedbackNote } from './client';
import { isClosed, resetClosedForTest } from './gate';
import type { FeedbackMeta } from './meta';

const meta = (o: Partial<FeedbackMeta> = {}): FeedbackMeta => ({
  v: 1,
  t: 1,
  source: 'pause',
  category: 'bug',
  text: 'the squad walked to the wrong wall',
  build: '0.122.0',
  context: { renderer: 'three', viewport: [1920, 1080], dpr: 1, locale: 'en', ua: 'x', route: '/mission/a', settings: { uiScale: 'auto', textSize: 1, motion: 'system', colorVision: 'default' }, errors: [] },
  ...o,
});
const shot = new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46])], { type: 'image/webp' });
const note = (o: Partial<FeedbackNote> = {}): FeedbackNote => ({ meta: meta(), shot, replay: '{"v":1}', ...o });
const answer = (status: number, body?: unknown) => vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status }));
const deps = (fetch: ReturnType<typeof answer>, sends = true) => ({ sends, url: 'https://x.test/api/feedback', fetch });

afterEach(() => {
  resetClosedForTest();
  resetProbeForTest();
});

describe('feedbackBody', () => {
  it('sends meta, the picture and the replay as three parts for a Bug from the pause form', async () => {
    const f = feedbackBody(note());
    expect([...new Set(f.keys())]).toEqual(['meta', 'shot', 'replay']);
    const m = f.get('meta') as Blob;
    expect(JSON.parse(await m.text()).category).toBe('bug');
    expect((f.get('shot') as Blob).type).toBe('image/webp');
    expect((f.get('shot') as File).name).toBe('shot.webp');
  });

  it('attaches the replay to a Bug only', () => {
    for (const category of ['balance', 'confusing', 'idea', 'praise'] as const) {
      const f = feedbackBody(note({ meta: meta({ category }) }));
      expect([category, f.has('replay')]).toEqual([category, false]);
    }
  });

  it('attaches nothing from the menu form, which has no picture or replay to give', () => {
    const f = feedbackBody(note({ meta: meta({ source: 'menu' }) }));
    expect([...new Set(f.keys())]).toEqual(['meta']);
  });
});

describe('sendFeedback', () => {
  it('is a dry run off a production host: no request leaves the machine', async () => {
    const fetch = answer(201, { ref: 'FB-0001' });
    expect(await sendFeedback(note(), deps(fetch, false))).toEqual({ kind: 'dry-run' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers 201 with the reference', async () => {
    const fetch = answer(201, { ref: 'FB-0042', id: 42 });
    expect(await sendFeedback(note(), deps(fetch))).toEqual({ kind: 'sent', ref: 'FB-0042' });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://x.test/api/feedback');
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
  });

  it('passes on what the Worker stored a note WITHOUT (201 + dropped), and nothing else', async () => {
    expect(await sendFeedback(note(), deps(answer(201, { ref: 'FB-0043', id: 43, dropped: { picture: 'too_large' } })))).toEqual({
      kind: 'sent',
      ref: 'FB-0043',
      dropped: { picture: 'too_large' },
    });
    expect(
      await sendFeedback(note(), deps(answer(201, { ref: 'FB-0044', dropped: { picture: 'storage_full', replay: 'storage_full' } })))
    ).toEqual({ kind: 'sent', ref: 'FB-0044', dropped: { picture: 'storage_full', replay: 'storage_full' } });
    // An unknown reason or attachment is not a drop the form can name.
    expect(await sendFeedback(note(), deps(answer(201, { ref: 'FB-0045', dropped: { picture: 'cosmic_rays', note: 'too_large' } })))).toEqual({
      kind: 'sent',
      ref: 'FB-0045',
    });
  });

  it('reads 410 (the kill switch) and 403 as closed, calmly, for the rest of the session', async () => {
    for (const status of [410, 403]) {
      resetClosedForTest();
      expect(await sendFeedback(note(), deps(answer(status, { error: 'closed' })))).toEqual({ kind: 'closed' });
      expect([status, isClosed()]).toEqual([status, true]);
    }
  });

  it('reads any other failure as failed, and never as closed', async () => {
    for (const status of [400, 413, 500, 503]) {
      expect(await sendFeedback(note(), deps(answer(status, { error: 'x' })))).toEqual({ kind: 'failed', status });
    }
    expect(isClosed()).toBe(false);
  });

  it('passes a rate limit through with its wait, and never retries on its own', async () => {
    const fetch = answer(429, { retryAfter: 42 });
    expect(await sendFeedback(note(), deps(fetch))).toEqual({ kind: 'busy', retryAfter: 42 });
    const down = vi.fn(async () => {
      throw new TypeError('network');
    });
    expect(await sendFeedback(note(), { ...deps(answer(201)), fetch: down })).toEqual({ kind: 'failed', status: null });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(down).toHaveBeenCalledTimes(1);
  });

  it('reports an abort as aborted, not as a failure', async () => {
    const ac = new AbortController();
    ac.abort();
    const fetch = vi.fn(async () => {
      throw new DOMException('aborted', 'AbortError');
    });
    expect(await sendFeedback(note(), { ...deps(answer(201)), fetch, signal: ac.signal })).toEqual({ kind: 'aborted' });
  });
});

describe('feedbackOpen', () => {
  it('asks the switch once a session, and only where a send could happen', async () => {
    const fetch = answer(200, { open: false });
    expect(await feedbackOpen({ ...deps(fetch, false) })).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(await feedbackOpen(deps(fetch))).toBe(false);
    expect(await feedbackOpen(deps(fetch))).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(isClosed()).toBe(true);
  });
});

describe('the send and the probe have a deadline (GH-2518)', () => {
  afterEach(() => { vi.useRealTimers(); });
  /** A request that never answers, as a real fetch does: it rejects only when its signal aborts. */
  const hanging = () => {
    const signals: AbortSignal[] = [];
    const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
      const s = init.signal;
      if (s) {
        signals.push(s);
        if (s.aborted) reject(new DOMException('aborted', 'AbortError'));
        else s.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }
    }));
    return { fetch, signals };
  };
  /** A request that ignores its signal altogether and never settles. */
  const deaf = vi.fn(() => new Promise<Response>(() => {}));
  const settle = <T>(p: Promise<T>) => {
    const out: { done: boolean; value?: T } = { done: false };
    void p.then((v) => { out.done = true; out.value = v; });
    return out;
  };

  it('a send with no answer is failed with no status at 30 s, never aborted, and its request is aborted', async () => {
    vi.useFakeTimers();
    const { fetch, signals } = hanging();
    const r = settle(sendFeedback(note(), { sends: true, url: 'https://x.test/api/feedback', fetch }));
    await vi.advanceTimersByTimeAsync(29_999);
    expect(r.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.value).toEqual({ kind: 'failed', status: null });
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a send whose request ignores its signal is still failed at 30 s', async () => {
    vi.useFakeTimers();
    const r = settle(sendFeedback(note(), { sends: true, url: 'https://x.test/api/feedback', fetch: deaf }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(r.value).toEqual({ kind: 'failed', status: null });
  });

  it('the caller leaving before the deadline is still aborted, not failed', async () => {
    vi.useFakeTimers();
    const ac = new AbortController();
    const r = settle(sendFeedback(note(), { sends: true, url: 'https://x.test/api/feedback', fetch: hanging().fetch, signal: ac.signal }));
    await vi.advanceTimersByTimeAsync(10_000);
    ac.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(r.value).toEqual({ kind: 'aborted' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a caller that left before the send started is aborted at once, not at the deadline', async () => {
    vi.useFakeTimers();
    const ac = new AbortController();
    ac.abort();
    const r = settle(sendFeedback(note(), { sends: true, url: 'https://x.test/api/feedback', fetch: hanging().fetch, signal: ac.signal }));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.value).toEqual({ kind: 'aborted' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a keepalive send (the rating sent on leave) is failed at 30 s but its request is let land, not aborted', async () => {
    vi.useFakeTimers();
    const { fetch, signals } = hanging();
    const r = settle(sendFeedback(note(), { sends: true, url: 'https://x.test/api/feedback', fetch, keepalive: true }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(r.value).toEqual({ kind: 'failed', status: null });
    expect(signals[0].aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a 429 whose body never arrives is busy with the default wait, at 30 s', async () => {
    vi.useFakeTimers();
    const stalled = vi.fn(async () => new Response(new ReadableStream({ start() { /* never enqueues, never closes */ } }), { status: 429 }));
    const r = settle(sendFeedback(note(), { sends: true, url: 'https://x.test/api/feedback', fetch: stalled }));
    await vi.advanceTimersByTimeAsync(29_999);
    expect(r.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.value).toEqual({ kind: 'busy', retryAfter: 60 });
  });

  it('a 201 whose body never arrives is sent (the note was stored) with no reference, at 30 s', async () => {
    vi.useFakeTimers();
    const stalled = vi.fn(async () => new Response(new ReadableStream({ start() { /* never enqueues, never closes */ } }), { status: 201 }));
    const r = settle(sendFeedback(note(), { sends: true, url: 'https://x.test/api/feedback', fetch: stalled }));
    await vi.advanceTimersByTimeAsync(29_999);
    expect(r.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.value).toEqual({ kind: 'sent', ref: '' });
  });

  it('an answer before the deadline leaves no deadline running', async () => {
    vi.useFakeTimers();
    const r = settle(sendFeedback(note(), { sends: true, url: 'https://x.test/api/feedback', fetch: answer(201, { ref: 'FB-1' }) }));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.value).toEqual({ kind: 'sent', ref: 'FB-1' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a probe with no answer is open at 5 s, its request is aborted, and the answer is cached', async () => {
    vi.useFakeTimers();
    const { fetch, signals } = hanging();
    const r = settle(feedbackOpen({ sends: true, url: 'https://x.test/api/feedback', fetch }));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(r.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.value).toBe(true);
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
    expect(isClosed()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    // Cached: asked again, it answers at once without a second request or a second deadline.
    const again = settle(feedbackOpen({ sends: true, url: 'https://x.test/api/feedback', fetch }));
    await vi.advanceTimersByTimeAsync(0);
    expect(again.value).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a probe whose request ignores its signal is still open at 5 s', async () => {
    vi.useFakeTimers();
    const r = settle(feedbackOpen({ sends: true, url: 'https://x.test/api/feedback', fetch: deaf }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.value).toBe(true);
  });

  it('a probe answered before the deadline keeps its answer and leaves no deadline running', async () => {
    vi.useFakeTimers();
    const r = settle(feedbackOpen({ sends: true, url: 'https://x.test/api/feedback', fetch: answer(200, { open: false }) }));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.value).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(isClosed()).toBe(true);
  });
});
