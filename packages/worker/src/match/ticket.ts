/** A seat ticket (spec §3.5): `b64url(json payload).b64url(HMAC-SHA256)` under
 *  TICKET_SECRET -- the same Web Crypto pattern as `../auth.ts`'s stats cookie,
 *  NEVER the same secret (rotating STATS_PASSWORD is how dashboard sessions
 *  are revoked). Sent in the first WebSocket message, never the URL. */
import { ADVISOR_SCOPES, type AdvisorScope, type Seat } from '@lions/net';

/** `role` absent means `seat` (every ticket minted before N4). An `advisor`
 *  ticket names the seat it advises and carries a `scope`; an advisor is never
 *  a seat, and the room treats the two differently (N4a). A `watch` ticket
 *  (GH-954 W1) is a spectator's: seat 0 and player `watch` by convention, no
 *  scope, and the room gives it no seat, no advisor slot and no voice. */
export interface Ticket { matchId: string; seat: Seat; player: string; exp: number; role?: 'seat' | 'advisor' | 'watch'; scope?: AdvisorScope; inst?: string }

/** GH-1797: the room INSTANCE a ticket was minted for. `matchId` is the room code (the sim, the snapshot header and
 *  the client all name a match by it), and a code can be live in two namespaces at once while the split's rollback lever
 *  is thrown, or be reminted after a purge inside a ticket's 6 hours. The instance id is random, minted by the Worker at
 *  `/create`, kept in the room's meta, and signed into every ticket for that room; the room refuses a ticket whose id is
 *  not its own. A room made before this field has none and takes only tickets with none (`''` equals `''`). */
export const INST_BYTES = 16;
export const isInst = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);
export function mintInst(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(INST_BYTES)), (b) => b.toString(16).padStart(2, '0')).join('');
}
/** Whether a verified ticket names THIS room: the code AND the instance. */
export const ticketNamesRoom = (t: Pick<Ticket, 'matchId' | 'inst'>, room: { matchId: string; inst?: string | undefined }): boolean =>
  t.matchId === room.matchId && (t.inst ?? '') === (room.inst ?? '');

function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function key(secret: string): Promise<CryptoKey> {
  if (secret === '') throw new Error('TICKET_SECRET is empty');
  return crypto.subtle.importKey('raw', new TextEncoder().encode(`ticket:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signTicket(secret: string, t: Ticket): Promise<string> {
  const payload = b64url(new TextEncoder().encode(JSON.stringify(t)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), new TextEncoder().encode(payload)));
  return `${payload}.${b64url(sig)}`;
}

export async function verifyTicket(secret: string, raw: string, now: number): Promise<Ticket | null> {
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;
  const payload = raw.slice(0, dot);
  let sig: Uint8Array<ArrayBuffer>;
  let t: unknown;
  try {
    sig = fromB64url(raw.slice(dot + 1));
    t = JSON.parse(new TextDecoder().decode(fromB64url(payload)));
  } catch {
    return null;
  }
  if (secret === '') return null;
  const ok = await crypto.subtle.verify('HMAC', await key(secret), sig, new TextEncoder().encode(payload));
  if (!ok || typeof t !== 'object' || t === null) return null;
  const v = t as Record<string, unknown>;
  if (typeof v.matchId !== 'string' || (v.seat !== 0 && v.seat !== 1) || typeof v.player !== 'string' || typeof v.exp !== 'number') return null;
  if (v.exp <= now) return null;
  // A signed `inst` that is not a valid id cannot come from this Worker: refuse it rather than read it as absent.
  if (v.inst !== undefined && !isInst(v.inst)) return null;
  const base: Omit<Ticket, 'role' | 'scope'> = { matchId: v.matchId, seat: v.seat, player: v.player, exp: v.exp, ...(v.inst === undefined ? {} : { inst: v.inst }) };
  // Absent role is a seat (a ticket from before N4); a seat's stray scope is dropped.
  if (v.role === undefined || v.role === 'seat') return { ...base, role: 'seat' };
  // An advisor without a valid scope is nothing: never guessed at `advise`.
  if (v.role === 'advisor' && (ADVISOR_SCOPES as readonly unknown[]).includes(v.scope)) return { ...base, role: 'advisor', scope: v.scope as AdvisorScope };
  // A spectator carries no scope: a stray one is dropped, as a seat's is.
  if (v.role === 'watch') return { ...base, role: 'watch' };
  return null;
}
