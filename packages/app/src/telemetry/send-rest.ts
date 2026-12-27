/**
 * GH-3129: the server may answer a report with `retry-after: <seconds>`, meaning "send no more for that long". Today it says so when it
 * has taken its fill of reports for the day, with the seconds to the next UTC day. While the rest lasts the page sends no report and
 * queues none (a report held until tomorrow would be yesterday's news, sent at tomorrow's expense), and says nothing to the player.
 *
 * Both directions of an old pairing are plain. A server that does not send the header (every build before this one) means "carry on":
 * `restSeconds(null)` is 0. A page that does not read the header (every build before this one) keeps sending, and the server keeps
 * answering as it always has: the answer is still a 204 with no body.
 *
 * Kept in MEMORY only, on purpose: nothing is written to this browser's storage. A reload forgets the rest, sends its first report and
 * is told again; that is one request a page load.
 *
 * A rest belongs to the page, not to what the server counted. It does not end early when the page moves to another network or its
 * report id is replaced, though the server might then have room: the cost is that page's reports until the next UTC day, or a reload.
 */

/** The longest rest an answer can ask for: a day. A larger number is cut to it, so a wrong answer cannot silence a page for longer. */
export const REST_MAX_S = 86_400;

/**
 * The rest an answer asks for, in whole seconds: 0 for a header that is absent or is anything but one to nine digits (the HTTP-date form
 * of `retry-after` included: this route never sends it), else the number, at most `REST_MAX_S`.
 */
export function restSeconds(retryAfter: string | null): number {
  if (retryAfter === null || !/^\d{1,9}$/.test(retryAfter)) return 0;
  return Math.min(Number(retryAfter), REST_MAX_S);
}

export interface SendRest {
  /** Called with the `retry-after` header of every answer the page can read (a `fetch`; a beacon has no answer). */
  heed(retryAfter: string | null): void;
  /** Whether the page is resting now. */
  resting(): boolean;
}

export function createSendRest(now: () => number): SendRest {
  let until = 0;
  return {
    heed: (retryAfter) => {
      const t = now();
      // A rest taken while the clock was far ahead, and the clock since put right: forget it, or it would outrank every later answer.
      if (until - t > REST_MAX_S * 1000) until = 0;
      const s = restSeconds(retryAfter);
      if (s > 0) until = Math.max(until, t + s * 1000);
    },
    // The second half is for a clock that was set back during a rest: a rest that would now last longer than the longest one is over.
    resting: () => now() < until && until - now() <= REST_MAX_S * 1000,
  };
}
