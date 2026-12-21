/**
 * GH-687 slice 1: what the game Worker hands the object with an upgrade (design section 3.1): the member's id, the address key
 * and the entry data read from ACCOUNTS ONCE. It travels in ONE header of a request the Worker builds from FRESH headers
 * (`upgrade.ts`), never in a copy of the client's, and the object rebuilds it field by field (`decodeHead`). Unreachable from the
 * internet: the object is bound only in the Workers that hold the binding.
 */
import { seatMemberShape, type SeatMemberInfo } from '../account/seat-member';
import { LOCK_KEYS_MAX } from './lock-key';

export const HEAD_HEADER = 'x-queue-entry';
const NAME_MAX = 40;

export interface QueueHead {
  memberId: string;
  /** The day's keyed hash of the address (the /64 for IPv6): held in the entry while it waits; the object never stores it. A public mint
   *  counts it in D1's `rate_day` (`queue-ip`, GH-2910), alone, as every per-address day count is. */
  netKey: string;
  /** The same address's key for the day before (`keys.ts`, `netKeysOf`): the same-address rule compares both days (GH-2234). */
  netPrev?: string;
  /** The service record's band, 0 to 4; a soft preference in the first 30 s. */
  band: number;
  /** Fewer than 5 agreed versus games and fewer than 3 agreed wins (the object also counts its own started matches). */
  newcomer: boolean;
  member: SeatMemberInfo;
  /** GH-2877: the member's identity-lock keys (`lock-key.ts`), for the mint's re-check. Held in the entry's attachment while it waits, NEVER in the
   *  object's SQLite, and gone with the entry. Absent when no `QUEUE_LOCK_PEPPER` is bound (no lock can be read then). */
  lockKeys?: string[];
}
const LOCK_KEY = /^[A-Za-z0-9_-]{22}$/;

function b64urlJson(v: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(v));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function encodeHead(h: QueueHead): string {
  return b64urlJson({ ...h, member: { ...h.member, name: h.member.name.slice(0, NAME_MAX) } });
}

export function decodeHead(raw: string | null): QueueHead | null {
  if (raw === null || raw.length > 1500) return null;
  let v: unknown;
  try {
    const pad = raw.length % 4 === 0 ? '' : '='.repeat(4 - (raw.length % 4));
    const bin = atob(raw.replace(/-/g, '+').replace(/_/g, '/') + pad);
    v = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const member = seatMemberShape(o.member);
  if (member === null || typeof o.memberId !== 'string' || o.memberId === '' || typeof o.netKey !== 'string' || o.netKey === '') return null;
  if (member.memberId !== o.memberId) return null;
  if (o.netPrev !== undefined && (typeof o.netPrev !== 'string' || o.netPrev === '')) return null;
  let lockKeys: string[] | undefined;
  if (o.lockKeys !== undefined) {
    if (!Array.isArray(o.lockKeys) || o.lockKeys.length > LOCK_KEYS_MAX || !o.lockKeys.every((k) => typeof k === 'string' && LOCK_KEY.test(k))) return null;
    lockKeys = o.lockKeys as string[];
  }
  if (typeof o.band !== 'number' || !Number.isInteger(o.band) || o.band < 0 || o.band > 4 || typeof o.newcomer !== 'boolean') return null;
  return { memberId: o.memberId, netKey: o.netKey, ...(o.netPrev === undefined ? {} : { netPrev: o.netPrev }), band: o.band, newcomer: o.newcomer, ...(lockKeys === undefined ? {} : { lockKeys }), member: { ...member, name: member.name.slice(0, NAME_MAX) } };
}
