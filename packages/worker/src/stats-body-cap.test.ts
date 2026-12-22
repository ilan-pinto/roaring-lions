/**
 * GH-2416: the public /stats login and the blank action read their bodies under their caps (4 KiB and 1 KiB), so a
 * streamed body with no content-length is refused with 413 having pulled at most the cap plus one byte, never buffered
 * whole first. The streams below hand out ONE byte a pull and count the pulls; the caps are literals here.
 */
import { describe, expect, it } from 'vitest';
import { openTestD1 } from './test-d1';
import * as stats from './stats';
import { signSession, SESSION_COOKIE } from './auth';
import type { Env } from './d1';

const ORIGIN = 'https://g.dev';
const NOW = 1_800_000_000_000;
const PASSWORD = 'correct horse battery staple';
const LOGIN_CAP = 4096;
const BLANK_CAP = 1024;

/** A body of `bytes`, one byte a pull, with no content-length; `pulled()` is how many bytes the reader took. */
function trickle(bytes: Uint8Array): { body: ReadableStream<Uint8Array>; pulled: () => number } {
  let at = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(c) {
        if (at >= bytes.length) c.close();
        else c.enqueue(bytes.subarray(at, ++at));
      },
    },
    { highWaterMark: 0 }
  );
  return { body, pulled: () => at };
}
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
/** `prefix` padded with `fill` to exactly `n` bytes. */
const padded = (prefix: string, n: number, fill = 'x'): string => prefix + fill.repeat(n - utf8(prefix).length);

function streamed(path: string, bytes: Uint8Array, headers: Record<string, string>): { req: Request; pulled: () => number } {
  const t = trickle(bytes);
  const req = new Request(ORIGIN + path, { method: 'POST', headers, body: t.body, duplex: 'half' } as RequestInit);
  return { req, pulled: t.pulled };
}
const env = (): Env => ({ DB: openTestD1(), ASSETS: { fetch: async () => new Response('') }, STATS_PASSWORD: PASSWORD });
const FORM = { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' };
const session = async (): Promise<Record<string, string>> => ({
  origin: ORIGIN,
  'content-type': 'application/json',
  cookie: `${SESSION_COOKIE}=${await signSession(PASSWORD, NOW + 3_600_000)}`,
});

describe('POST /stats/login reads its body under 4 KiB', () => {
  it('the trickle stream really has no content-length and pulls one byte at a time', async () => {
    const { req, pulled } = streamed('/stats/login', utf8('abc'), FORM);
    expect(req.headers.get('content-length')).toBeNull();
    expect(pulled()).toBe(0);
    expect(await req.text()).toBe('abc');
    expect(pulled()).toBe(3);
  });

  it('a 64 KiB streamed body is refused with 413, no cookie, after at most 4097 bytes', async () => {
    const { req, pulled } = streamed('/stats/login', utf8(padded('password=' + encodeURIComponent(PASSWORD) + '&pad=', 65_536)), FORM);
    const res = await stats.handleStats(req, env(), NOW);
    expect(res.status).toBe(413);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(pulled()).toBeLessThanOrEqual(LOGIN_CAP + 1);
    expect(pulled()).toBeGreaterThan(LOGIN_CAP); // it did read up to the cap: the 413 is the reader's, not a guess
  });

  it('a streamed body of exactly 4096 bytes is read: the right password signs in', async () => {
    const { req } = streamed('/stats/login', utf8(padded('password=' + encodeURIComponent(PASSWORD) + '&pad=', LOGIN_CAP)), FORM);
    const res = await stats.handleStats(req, env(), NOW);
    expect(res.status).toBe(303);
    expect(res.headers.get('set-cookie')).not.toBeNull();
  });

  it('4097 bytes is one too many', async () => {
    const { req } = streamed('/stats/login', utf8(padded('password=' + encodeURIComponent(PASSWORD) + '&pad=', LOGIN_CAP + 1)), FORM);
    expect((await stats.handleStats(req, env(), NOW)).status).toBe(413);
  });

  it('the body decodes as UTF-8, as req.text() did: a multi-byte password sent raw signs in', async () => {
    const e: Env = { ...env(), STATS_PASSWORD: 'pässwörd-ünïcode' };
    const { req } = streamed('/stats/login', utf8('password=pässwörd-ünïcode'), FORM);
    expect((await stats.handleStats(req, e, NOW)).status).toBe(303);
  });
});

describe('POST /stats/api/{members,bots}/blank reads its body under 1 KiB', () => {
  for (const [path, field] of [['/stats/api/members/blank', 'publicId'], ['/stats/api/bots/blank', 'name']] as const) {
    it(`${path}: a 64 KiB streamed body is refused with 413 after at most 1025 bytes`, async () => {
      const { req, pulled } = streamed(path, utf8(padded(`{"${field}":"AAAAAAAA","pad":"`, 65_536)), await session());
      const res = await stats.handleStats(req, env(), NOW);
      expect(res.status).toBe(413);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(pulled()).toBeLessThanOrEqual(BLANK_CAP + 1);
      expect(pulled()).toBeGreaterThan(BLANK_CAP);
    });

    it(`${path}: exactly 1024 streamed bytes are read and parsed (503: no accounts database bound), 1025 are 413`, async () => {
      const within = padded(`{"${field}":"AAAAAAAA","pad":"`, BLANK_CAP - 2) + '"}';
      expect(utf8(within).length).toBe(BLANK_CAP);
      expect((await stats.handleStats(streamed(path, utf8(within), await session()).req, env(), NOW)).status).toBe(503);
      const over = padded(`{"${field}":"AAAAAAAA","pad":"`, BLANK_CAP - 1) + '"}';
      expect((await stats.handleStats(streamed(path, utf8(over), await session()).req, env(), NOW)).status).toBe(413);
    });
  }
});
