// @vitest-environment jsdom
import { afterEach, describe, it, expect } from 'vitest';
import type { TelemetryEvent } from '@lions/data/telemetry';
import { Sender, browserTransport, SENDER_MAX_BYTES, HOLD_MS, type Transport } from './sender';

const e = (tick: number): TelemetryEvent => ({
  v: 1, player: '0f8fad5b-d9cb-469f-a165-70867728950e', session: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  build: '0.78.0', t: 1, type: 'heartbeat', mission: 'm', tick,
});
function fake(beaconOk = true) {
  const posts: string[] = [];
  const beacons: string[] = [];
  const t: Transport = { post: (b) => void posts.push(b), beacon: (b) => { beacons.push(b); return beaconOk; } };
  return { t, posts, beacons };
}

describe('Sender', () => {
  it('sends nothing until flushed', () => {
    const f = fake();
    const s = new Sender(f.t);
    s.push(e(1));
    expect(f.posts).toEqual([]);
    expect(s.pending).toBe(1);
  });

  it('flushes in batches of at most maxBatch as {events: [...]}', () => {
    const f = fake();
    const s = new Sender(f.t, 2);
    [1, 2, 3].forEach((n) => s.push(e(n)));
    s.flush();
    expect(f.posts.map((b) => (JSON.parse(b) as { events: unknown[] }).events.length)).toEqual([2, 1]);
    expect(s.pending).toBe(0);
  });

  it('uses the beacon when asked, and falls back to post if the beacon refuses', () => {
    const ok = fake(true);
    const a = new Sender(ok.t);
    a.push(e(1));
    a.flush(true);
    expect(ok.beacons).toHaveLength(1);
    expect(ok.posts).toHaveLength(0);

    const no = fake(false);
    const b = new Sender(no.t);
    b.push(e(1));
    b.flush(true);
    expect(no.posts).toHaveLength(1);
  });

  it('drops the oldest events past maxQueue rather than growing without bound', () => {
    const f = fake();
    const s = new Sender(f.t, 50, 3);
    [1, 2, 3, 4].forEach((n) => s.push(e(n)));
    expect(s.pending).toBe(3);
    s.flush();
    expect((JSON.parse(f.posts[0]) as { events: { tick: number }[] }).events.map((x) => x.tick)).toEqual([2, 3, 4]);
  });

  it('never throws out of flush, even if the transport does', () => {
    const s = new Sender({ post: () => { throw new Error('offline'); }, beacon: () => { throw new Error('x'); } });
    s.push(e(1));
    expect(() => s.flush()).not.toThrow();
    expect(() => s.flush(true)).not.toThrow();
    expect(s.pending).toBe(0); // dropped, never retried in a loop
  });
});

describe('Sender: byte cap (GH-254 R-7)', () => {
  const fat = (n: number): TelemetryEvent => ({
    v: 1, player: '0f8fad5b-d9cb-469f-a165-70867728950e', session: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
    build: '0.78.0', t: n, type: 'account', reason: 'reset', credits: 0, earned: 0,
    unlocks: Array.from({ length: 17 }, (_, i) => `unit_number_${i}`),
    tiers: Array.from({ length: 49 }, (_, i) => `unit_number_${i % 17}.firepower.${(i % 3) + 1}`),
  });

  it('closes a batch before the body passes SENDER_MAX_BYTES, and loses nothing', () => {
    const f = fake();
    const s = new Sender(f.t);
    for (let n = 0; n < 50; n++) s.push(fat(n));
    s.flush();
    expect(f.posts.length).toBeGreaterThan(1);
    for (const b of f.posts) expect(b.length).toBeLessThanOrEqual(SENDER_MAX_BYTES);
    const ts = f.posts.flatMap((b) => (JSON.parse(b) as { events: { t: number }[] }).events.map((e) => e.t));
    expect(ts).toEqual(Array.from({ length: 50 }, (_, n) => n));
  });

  it('still sends a single event larger than the cap on its own, rather than looping', () => {
    const f = fake();
    const s = new Sender(f.t, 50, 500, 100);
    s.push(fat(1));
    s.push(fat(2));
    s.flush();
    expect(f.posts).toHaveLength(2);
    expect(s.pending).toBe(0);
  });
});

describe('browserTransport', () => {
  it('M3: sends the beacon Blob as text/plain, not application/json', () => {
    let seenType: string | undefined;
    navigator.sendBeacon = ((_url: string, data: Blob) => {
      seenType = data.type;
      return true;
    }) as typeof navigator.sendBeacon;
    const transport = browserTransport('https://g.dev/api/events');
    expect(transport.beacon('{"events":[]}')).toBe(true);
    expect(seenType).toBe('text/plain');
  });

  it('GH-3129: a browser with no sendBeacon answers false, so the flush sends by fetch and nothing is lost', async () => {
    const real = navigator.sendBeacon;
    const realFetch = globalThis.fetch;
    const posted: string[] = [];
    // @ts-expect-error the property is taken away, as a browser with beacons switched off has it
    navigator.sendBeacon = undefined;
    globalThis.fetch = (async (_u: string, init: { body: string }) => (posted.push(init.body), new Response(null, { status: 204 }))) as unknown as typeof fetch;
    try {
      const transport = browserTransport('https://g.dev/api/events');
      expect(transport.beacon('{"events":[]}')).toBe(false);
      const s = new Sender(transport);
      s.push(e(1));
      s.flush(true);
      expect(s.pending).toBe(0);
      expect(posted.map((b) => (JSON.parse(b) as { events: { tick: number }[] }).events.map((x) => x.tick))).toEqual([[1]]);
    } finally {
      navigator.sendBeacon = real;
      globalThis.fetch = realFetch;
    }
  });

  describe('the answer to a fetch (GH-3129)', () => {
    const realFetch = globalThis.fetch;
    afterEach(() => {
      globalThis.fetch = realFetch;
    });
    /** Posts once against a `fetch` that answers `answer` (or rejects), and returns what `heed` was called with. */
    async function heard(answer: () => Promise<unknown>): Promise<(string | null)[]> {
      const got: (string | null)[] = [];
      globalThis.fetch = (() => answer()) as unknown as typeof fetch;
      browserTransport('https://g.dev/api/events', (h) => void got.push(h)).post('{"events":[]}');
      await new Promise((r) => setTimeout(r, 0));
      return got;
    }

    it('hands over retry-after from a 204 that carries it', async () => {
      expect(await heard(async () => new Response(null, { status: 204, headers: { 'retry-after': '600' } }))).toEqual(['600']);
    });

    it('hands over null from the answer of an older server: a bare 204', async () => {
      expect(await heard(async () => new Response(null, { status: 204 }))).toEqual([null]);
    });

    it('a request that fails is heard of by nobody, and nothing is thrown', async () => {
      expect(await heard(() => Promise.reject(new TypeError('offline')))).toEqual([]);
    });

    it('an answer with no headers at all (a fake in some other test) is survived', async () => {
      expect(await heard(async () => ({}))).toEqual([]);
    });

    // No assertion of its own: an escape is a rejection nobody handles, which vitest reports and fails the run on (seen red with the
    // transport's `.catch` taken away).
    it('a heed that throws does not escape', async () => {
      globalThis.fetch = (async () => new Response(null, { status: 204 })) as unknown as typeof fetch;
      browserTransport('https://g.dev/api/events', () => {
        throw new Error('boom');
      }).post('{"events":[]}');
      await new Promise((r) => setTimeout(r, 0));
    });
  });
});

describe('Sender.flush with a beacon that throws (GH-3129)', () => {
  it('falls back to post, as for a beacon that answers false', () => {
    const posts: string[] = [];
    const s = new Sender({
      post: (b) => void posts.push(b),
      beacon: () => {
        throw new TypeError('navigator.sendBeacon is not a function');
      },
    });
    s.push(e(1));
    s.push(e(2));
    s.flush(true);
    expect(posts.length).toBe(1);
    expect(s.pending).toBe(0);
  });
});

describe('Sender.due: what the interval flush may send (GH-3129)', () => {
  const news = (tick: number): TelemetryEvent => ({
    v: 1, player: '0f8fad5b-d9cb-469f-a165-70867728950e', session: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
    build: '0.78.0', t: 1, type: 'objective', mission: 'm', objective: 'o', objectiveType: 'hold_for', primary: true, status: 'complete', tick,
  });
  function clocked(holdMs = HOLD_MS, maxQueue = 500) {
    const f = fake();
    let now = 5_000_000;
    const s = new Sender(f.t, 50, maxQueue, SENDER_MAX_BYTES, () => now, holdMs);
    return { ...f, s, wait: (ms: number) => void (now += ms) };
  }

  it('nothing queued is never due', () => {
    const c = clocked();
    expect(c.s.due()).toBe(false);
    c.wait(HOLD_MS * 3);
    expect(c.s.due()).toBe(false);
  });

  it('a heartbeat waits the hold, to the millisecond; an event of another type is due at once', () => {
    const c = clocked();
    c.s.push(e(1));
    expect(c.s.due()).toBe(false);
    c.wait(HOLD_MS - 1);
    expect(c.s.due()).toBe(false);
    c.wait(1);
    expect(c.s.due()).toBe(true);
    const d = clocked();
    d.s.push(news(1));
    expect(d.s.due()).toBe(true);
  });

  it('the hold runs from the OLDEST waiting event, not the newest', () => {
    const c = clocked();
    c.s.push(e(1));
    c.wait(HOLD_MS - 1000);
    c.s.push(e(2));
    c.wait(1000);
    expect(c.s.due()).toBe(true);
  });

  it('a flush, by the interval or not, starts a new wait; so does clear', () => {
    const c = clocked();
    c.s.push(e(1));
    c.wait(HOLD_MS);
    c.s.flush();
    expect(c.s.due()).toBe(false);
    c.s.push(e(2));
    expect(c.s.due()).toBe(false);
    c.s.push(news(3));
    expect(c.s.due()).toBe(true);
    // A full hold passes before the clear: an event pushed after it starts its own wait, and does not inherit that one.
    c.wait(HOLD_MS);
    c.s.clear();
    expect(c.s.due()).toBe(false);
    c.s.push(e(4));
    expect(c.s.due()).toBe(false);
    c.wait(HOLD_MS);
    expect(c.s.due()).toBe(true);
  });

  it('a clock set back while something waits makes it due, not later', () => {
    const c = clocked();
    c.s.push(e(1));
    c.wait(-60_000);
    expect(c.s.due()).toBe(true);
  });

  it('news pushed out of a full queue no longer makes it due', () => {
    const c = clocked(HOLD_MS, 3);
    c.s.push(news(1));
    for (let i = 2; i <= 4; i++) c.s.push(e(i)); // four in a queue of three: the news is the one dropped
    expect(c.s.pending).toBe(3);
    expect(c.s.due()).toBe(false);
  });

  it('holdMs 0 is the rule before: anything queued is due', () => {
    const c = clocked(0);
    c.s.push(e(1));
    expect(c.s.due()).toBe(true);
  });
});
