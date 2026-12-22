/**
 * GH-2877 (casual queue design 2026-12-14, section 7 item 3): the key an identity lock is kept under.
 *
 *   lock_key = HMAC-SHA256(QUEUE_LOCK_PEPPER, "qlock:" + provider + ":" + subject), the first 16 bytes, base64url (22 characters)
 *
 * It is the construction `match/pid.ts` uses for the rating's `pid`, under its OWN secret, so a leak of `RATING_PEPPER` or
 * `TICKET_SECRET` does not link the lock table to ratings or tickets, and a copy of the table names no Google account without the
 * pepper. Rotating the pepper drops every lock at once (the stated recovery). `provider` is in the input: the same subject string under
 * another provider is another identity. The deletion tombstones key on `sha256(public_id)`, which a re-sign-in replaces, and so cannot
 * carry a lock; this key comes from the identity (for Google the OIDC `sub`), which survives a deleted and re-made account.
 *
 * With no pepper there is NO key (`null`): nothing falls back to a bare hash or to another secret, and a caller that needs one refuses.
 */
import type { D1Like } from '../d1';

export const LOCK_KEY_BYTES = 16;

/** The identities a lock covers: the sign-ins that can make a member again. A recovery code is a credential of one member, not an identity. */
export const LOCK_PROVIDERS = ['google', 'steam', 'passkey'] as const;
/** At most this many keys a member carries: an entry holds them in its 2 KiB attachment (google and steam sort first, so only a surplus of passkeys is ever cut). */
export const LOCK_KEYS_MAX = 4;

export async function lockKeyOf(pepper: string | undefined, provider: string, subject: string): Promise<string | null> {
  if (pepper === undefined || pepper === '' || provider === '' || subject === '') return null;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`qlock:${provider}:${subject}`)));
  let bin = '';
  for (const b of mac.subarray(0, LOCK_KEY_BYTES)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** ONE statement: the member's lockable identities. */
export const IDENTITIES_SQL = `SELECT provider, subject FROM member_identity
WHERE member_id = ?1 AND state = 'active' AND provider IN ('google', 'steam', 'passkey')
ORDER BY CASE provider WHEN 'google' THEN 0 WHEN 'steam' THEN 1 ELSE 2 END, created_at, id LIMIT ${LOCK_KEYS_MAX}`;

/** The member's lock keys, one HMAC per identity. Empty without a pepper (and then no statement is spent). A failing read THROWS. */
export async function lockKeysOf(db: D1Like, pepper: string | undefined, memberId: string): Promise<string[]> {
  if (pepper === undefined || pepper === '') return [];
  const rows = (await db.prepare(IDENTITIES_SQL).bind(memberId).all<{ provider: string; subject: string }>()).results;
  const keys = await Promise.all(rows.map((r) => lockKeyOf(pepper, r.provider, r.subject)));
  return [...new Set(keys.filter((k): k is string => k !== null))];
}
