import type { PublicRoomState as PublicPart } from './contract';

/** What the room's `GET /state` answers (§3.5: the room never calls the object, the object polls). `public` is present only
 *  on a public room, and its shape is the room's own declaration (`match/public-room.ts`, through the contract). A 404 means
 *  no such room. */
export interface PublicRoomState {
  status: string;
  seats: number;
  public?: PublicPart;
}

export function publicRoomState(v: unknown): PublicRoomState | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.status !== 'string' || typeof o.seats !== 'number') return null;
  const p = o.public;
  if (p === undefined) return { status: o.status, seats: o.seats };
  if (typeof p !== 'object' || p === null) return null;
  const q = p as Record<string, unknown>;
  if (typeof q.offerId !== 'string' || typeof q.started !== 'boolean' || typeof q.over !== 'boolean' || !Array.isArray(q.missing) || !Array.isArray(q.left)) return null;
  const seats = (a: unknown[]): (0 | 1)[] | null => (a.every((m) => m === 0 || m === 1) ? [...new Set(a as (0 | 1)[])] : null);
  const missing = seats(q.missing);
  const left = seats(q.left);
  if (missing === null || left === null) return null;
  return { status: o.status, seats: o.seats, public: { offerId: q.offerId, started: q.started, over: q.over, missing, left } };
}
