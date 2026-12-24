import type { TelemetryEvent } from '@lions/data/telemetry';

export interface Transport {
  /** Fire-and-forget POST. Must not throw and must not be awaited by the caller. */
  post(body: string): void;
  /** `navigator.sendBeacon`; false when the browser refused to queue it. */
  beacon(body: string): boolean;
}

/** The Worker's own body cap (R-7). A batch never builds a body past this many
 *  bytes -- an event bigger than the cap on its own still goes, alone, rather
 *  than being silently dropped. */
export const SENDER_MAX_BYTES = 48 * 1024;

/**
 * GH-3129: the events that carry no news of their own. A heartbeat says "still playing" and a `perf_sample` closes a two-minute window;
 * neither is worth a request by itself. They WAIT in the queue and leave with the next send whatever causes it (an event of any other
 * type at the next interval flush, the mission's end, a crash, the page hiding), or by themselves once the oldest has waited `HOLD_MS`.
 * Every event carries its own time `t`, and the server counts play time by the heartbeats in a request however many arrive together
 * (`ingest.ts` `upsertPlayer`), so nothing is counted differently: it is only sent in fewer requests.
 */
export const WAITING_TYPES: ReadonlySet<TelemetryEvent['type']> = new Set<TelemetryEvent['type']>(['heartbeat', 'perf_sample']);
/** GH-3129: how long a waiting event sits before the interval flush sends it anyway (at the first interval past it, so up to 30 s more).
 *  That is also the most play time a page that dies with no `pagehide` and no `visibilitychange` (a browser crash, a power cut) can fail
 *  to report: six heartbeats at worst, where it was one. A closed or hidden tab reports all of it. */
export const HOLD_MS = 300_000;

/** An in-memory queue flushed in batches. A failed batch is dropped, never
 *  retried in a loop: telemetry must never cost the game anything (spec §2). */
export class Sender {
  private queue: TelemetryEvent[] = [];

  constructor(
    private readonly transport: Transport,
    private readonly maxBatch = 50,
    private readonly maxQueue = 500,
    private readonly maxBytes = SENDER_MAX_BYTES,
    private readonly now: () => number = () => Date.now(),
    /** 0 sends every event at the next interval flush, as before GH-3129 (the test that counts requests reads both). */
    private readonly holdMs = HOLD_MS
  ) {}

  /** When the oldest event now queued was pushed; null with nothing queued. */
  private oldestAt: number | null = null;
  /** How many queued events are of a type that does not wait. */
  private news = 0;

  get pending(): number {
    return this.queue.length;
  }

  /** Drops everything queued (an opt-out arriving mid-session: nothing already waiting may leave). */
  clear(): void {
    this.queue.length = 0;
    this.oldestAt = null;
    this.news = 0;
  }

  push(e: TelemetryEvent): void {
    // Stamped when there is no stamp, not when the queue is empty: `flush` and `clear` take the stamp away, and a queue that somehow
    // kept events without one would otherwise never be due again.
    if (this.oldestAt === null) this.oldestAt = this.now();
    this.queue.push(e);
    if (!WAITING_TYPES.has(e.type)) this.news++;
    if (this.queue.length > this.maxQueue) {
      const dropped = this.queue.splice(0, this.queue.length - this.maxQueue);
      for (const d of dropped) if (!WAITING_TYPES.has(d.type)) this.news--;
    }
  }

  /**
   * GH-3129: whether the INTERVAL flush has something to send now: an event that does not wait, or a waiting one that has waited `holdMs`.
   * Every other flush (the mission's end, a crash, the page hiding or unloading) does not ask: it sends whatever is queued.
   */
  due(): boolean {
    if (this.queue.length === 0 || this.oldestAt === null) return false;
    const age = this.now() - this.oldestAt;
    // A negative age is a clock that was set back: send, or what waits would sit for the set-back on top of the hold.
    return this.news > 0 || age < 0 || age >= this.holdMs;
  }

  flush(useBeacon = false): void {
    // Everything queued leaves (or is dropped) below, so the next push starts a new wait.
    this.oldestAt = null;
    this.news = 0;
    while (this.queue.length > 0) {
      const batch: TelemetryEvent[] = [];
      let bytes = '{"events":[]}'.length;
      for (const next of this.queue) {
        const size = JSON.stringify(next).length + (batch.length > 0 ? 1 : 0);
        if (batch.length === this.maxBatch) break;
        // Never close an EMPTY batch: an event bigger than the cap goes alone.
        if (batch.length > 0 && bytes + size > this.maxBytes) break;
        batch.push(next);
        bytes += size;
      }
      // Defensive: a batch that took nothing would spin this loop forever,
      // synchronously, where no test timeout can reach it. Drop the rest
      // instead -- the class comment already allows losing telemetry.
      if (batch.length === 0) {
        this.queue.length = 0;
        break;
      }
      this.queue.splice(0, batch.length);
      const body = JSON.stringify({ events: batch });
      try {
        // A beacon that THROWS (a browser with no `sendBeacon`) falls back to a fetch, as one that answers false does. The page now
        // also beacons each time it is hidden (GH-3129), so without this such a browser would lose its queue at every tab switch.
        let sent = false;
        if (useBeacon) {
          try {
            sent = this.transport.beacon(body);
          } catch {
            sent = false;
          }
        }
        if (!sent) this.transport.post(body);
      } catch {
        /* dropped: see the class comment */
      }
    }
  }
}

/**
 * `heed` (GH-3129) is given the `retry-after` header of every answer a `fetch` gets, null when there is none (`send-rest.ts`). Nothing
 * else of the answer is read, and nothing waits on it. A beacon has no answer to read.
 */
export function browserTransport(url: string, heed?: (retryAfter: string | null) => void): Transport {
  return {
    post: (body) => {
      void fetch(url, { method: 'POST', body, keepalive: true, headers: { 'content-type': 'application/json' } })
        .then((res) => heed?.(res.headers.get('retry-after')))
        .catch(() => undefined);
    },
    // `text/plain`, not `application/json`: a non-simple content-type on a
    // beacon triggers a CORS preflight, which sendBeacon cannot wait for and
    // the browser instead just drops. The Worker reads the body with
    // `req.text()` and parses it itself either way (ingest.ts).
    // False where the browser has no `sendBeacon` (it can be switched off): `Sender.flush` then sends by fetch.
    beacon: (body) => typeof navigator.sendBeacon === 'function' && navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' })),
  };
}
