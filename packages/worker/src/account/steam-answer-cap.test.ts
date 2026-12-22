/**
 * GH-2417: Steam's check_authentication answer is read under a byte cap, as Google's token and JWKS answers are
 * (`readCappedText`). The real answer is two short key:value lines; one over the cap refuses as 'steam' with the
 * existing warn line, having pulled at most the cap plus one byte. The cap is a literal here, never read back.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STEAM_OP } from './config';
import { verifyOpenId } from './steam';

const CAP = 1024;
const S1 = '76561197960287930';
const RETURN_TO = 'https://g.example/api/account/steam/return?c=AAAA';
const CLAIMED = `https://steamcommunity.com/openid/id/${S1}`;
const params = (): URLSearchParams =>
  new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'id_res',
    'openid.op_endpoint': STEAM_OP,
    'openid.claimed_id': CLAIMED,
    'openid.identity': CLAIMED,
    'openid.return_to': RETURN_TO,
    'openid.response_nonce': '2026-11-08T00:00:00ZabcDEF',
    'openid.assoc_handle': '1234567890',
    'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
    'openid.sig': 'c2ln',
  });
/** Steam's real answer to a good check: two lines. */
const VALID = 'ns:http://specs.openid.net/auth/2.0\nis_valid:true\n';

/** A 200 whose body is `text`, one byte a pull; `pulled()` is how many bytes the reader took. */
function trickled(text: string): { res: Response; pulled: () => number } {
  const bytes = new TextEncoder().encode(text);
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
  return { res: new Response(body, { status: 200, headers: { 'content-type': 'text/plain' } }), pulled: () => at };
}
/** `VALID` padded with a third line to exactly `n` bytes: still a valid answer, only longer. */
const validOf = (n: number): string => VALID + 'x'.repeat(n - VALID.length - 1) + '\n';
const verify = (res: Response) => verifyOpenId(params(), { returnTo: RETURN_TO }, async () => res);

afterEach(() => vi.restoreAllMocks());

describe("Steam's check answer is read under 1 KiB (GH-2417)", () => {
  it('the real two-line answer verifies', async () => {
    expect(await verify(new Response(VALID, { status: 200 }))).toEqual({ steamId: S1 });
  });

  it('a valid answer of exactly 1024 bytes verifies; 1025 bytes refuses as steam', async () => {
    expect(validOf(CAP).length).toBe(CAP);
    expect(await verify(trickled(validOf(CAP)).res)).toEqual({ steamId: S1 });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await verify(trickled(validOf(CAP + 1)).res)).toEqual({ refused: 'steam' });
  });

  it('an answer that fails mid-read refuses as steam through the existing catch, warning the error name only', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          if (sent++ < 8) c.enqueue(new TextEncoder().encode('i'));
          else c.error(new TypeError('connection reset'));
        },
      },
      { highWaterMark: 0 }
    );
    expect(await verify(new Response(body, { status: 200 }))).toEqual({ refused: 'steam' });
    expect(warn.mock.calls.length).toBe(1);
    const f = warn.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(f.error).toBe('TypeError');
    expect(JSON.stringify(f)).not.toContain('connection reset');
  });

  it('a 64 KiB answer that says is_valid:true refuses as steam, after at most 1025 bytes, with one warn line and no body in it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const t = trickled(validOf(65_536));
    expect(await verify(t.res)).toEqual({ refused: 'steam' });
    expect(t.pulled()).toBeLessThanOrEqual(CAP + 1);
    expect(t.pulled()).toBeGreaterThan(CAP); // it did read up to the cap: the refusal is the reader's
    expect(warn.mock.calls.length).toBe(1);
    expect(warn.mock.calls[0]?.[0]).toBe('account: steam verify failed');
    const f = warn.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(f.status).toBe(200);
    expect(f.error).toBe('too_large');
    expect(typeof f.ms).toBe('number');
    const dump = JSON.stringify(f);
    for (const v of ['is_valid', 'xxxx', 'openid', S1]) expect(dump).not.toContain(v);
  });
});
