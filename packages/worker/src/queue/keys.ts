/**
 * GH-687 slice 1: the keys the queue derives from `TICKET_SECRET`, each under its OWN prefix (never `ticket:`, which signs a
 * seat's ticket, and never each other's): a leak or a test of one says nothing about the others.
 *  - `queue-member:` keys the member hash the object's rows are named by, so its storage never holds a raw member id;
 *  - `queue-requeue:` MACs the requeue token.
 * The address key is NOT here: it is `rate-day.ts`'s `ipKey` over `ipBudgetAddress` (the /64 for IPv6), as the room budget keys it.
 */
import { ipBudgetAddress } from '../account/limits';
import { DAY_MS, ipKey } from '../rate-day';

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function mac(prefix: string, secret: string, msg: string): Promise<Uint8Array> {
  if (secret === '') throw new Error('TICKET_SECRET is empty');
  const k = await crypto.subtle.importKey('raw', enc.encode(`${prefix}${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}

/** The row key of a member: 16 bytes of HMAC-SHA256, base64url. Stable across days (a cooldown outlives a UTC midnight). */
export async function memberHash(secret: string, memberId: string): Promise<string> {
  return b64url((await mac('queue-member:', secret, memberId)).subarray(0, 16));
}

/** The day's keyed hash of the address the entry came from, the /64 for IPv6. A request with no address gets a key of its own
 *  (random), so it equals no other: Cloudflare always sets `cf-connecting-ip`, so only a local run reaches that. */
export async function netKeyOf(secret: string, ip: string | null, now: number): Promise<string> {
  if (ip === null || ip === '') return `x${b64url(crypto.getRandomValues(new Uint8Array(12)))}`;
  return ipKey(secret, ipBudgetAddress(ip), now);
}

/** The same key for YESTERDAY's salt (GH-2234 6b). `netKey` changes at 00:00 UTC, so two entries from one address either side of it would
 *  carry different keys; each entry carries both, and two entries share an address when any of their keys is equal. Held in the
 *  entry while it waits (at most 10 minutes), never stored: no more than the Worker could already compute. */
export async function netKeysOf(secret: string, ip: string | null, now: number): Promise<{ netKey: string; netPrev: string }> {
  const netKey = await netKeyOf(secret, ip, now);
  if (ip === null || ip === '') return { netKey, netPrev: netKey };   // a request with no address matches nothing but itself
  return { netKey, netPrev: await netKeyOf(secret, ip, now - DAY_MS) };
}

export const randomHex = (bytes: number): string => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * The requeue token: `<at>.<exp>.<nonce>.<offerId>.<mac>`. `mac` covers the member id, the enqueue time, the expiry, the nonce and
 * the offer the token was issued for (the object only honours it against THAT room's outcome), and the
 * member id is NOT in the token, so a token names no one and only its own member's join can use it. Valid until `exp` (10
 * minutes from issue); each nonce is spent once (the object's `nonce` table).
 */
export interface RequeueToken { at: number; exp: number; nonce: string; offerId: string }

export async function signRequeue(secret: string, memberId: string, at: number, now: number, ttlMs: number, offerId: string): Promise<string> {
  const exp = now + ttlMs;
  const nonce = randomHex(8);
  const sig = b64url(await mac('queue-requeue:', secret, `${memberId}.${at}.${exp}.${nonce}.${offerId}`));
  return `${at}.${exp}.${nonce}.${offerId}.${sig}`;
}

/** The token's fields when it is this member's, unexpired and unforged; null otherwise. Spending the nonce is the caller's. */
export async function verifyRequeue(secret: string, memberId: string, raw: string, now: number): Promise<RequeueToken | null> {
  const parts = raw.split('.');
  if (parts.length !== 5) return null;
  const [atS, expS, nonce, offerId, sig] = parts as [string, string, string, string, string];
  if (!/^[0-9]{1,15}$/.test(atS) || !/^[0-9]{1,15}$/.test(expS) || !/^[0-9a-f]{16}$/.test(nonce) || !/^[0-9a-f]{32}$/.test(offerId)) return null;
  const at = Number(atS);
  const exp = Number(expS);
  if (exp <= now) return null;
  const want = b64url(await mac('queue-requeue:', secret, `${memberId}.${at}.${exp}.${nonce}.${offerId}`));
  if (want.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0 ? { at, exp, nonce, offerId } : null;
}
