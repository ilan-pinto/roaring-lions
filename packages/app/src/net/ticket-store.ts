/**
 * A seat's ticket, kept for the tab that holds the seat (N1b, R-B6), so a
 * reload of the battlefield rejoins its own seat instead of asking the room
 * for a new one -- which a full room answers 409. The caller passes
 * `sessionStorage`: a ticket is a seat in ONE tab's match, and a second tab
 * opening the same link must join as the other seat, not take this one.
 * (A DUPLICATED tab copies sessionStorage, so it does take this seat; the
 * room replaces the first socket, which is its existing path for two
 * sockets on one ticket.)
 *
 * `StorageLike` has no `removeItem`, so forgetting writes ''.
 */
import type { Seat } from '@lions/net';
import { isPublicId } from '../feedback/report';
import type { StorageLike } from '../telemetry/identity';

/** `public` (GH-2250): the seat is in a PUBLIC room the casual queue made, so a reload draws the read-only face-off, not a
 *  friend lobby. The room's own `lobby` does not say so; this tab's record of how it got the seat is the one source.
 *
 *  `peer` (GH-2919): the OTHER seat's member public id, as the lobby named it at the hand-over, so a reload of a running public match
 *  (which the room tells no lobby) can still offer Report for that player. Only ever beside `public`, only a well-formed public id,
 *  and never anything of this seat's own: nothing here names the reporter. It lives in this tab's `sessionStorage` with the ticket and
 *  goes when the ticket goes (`forgetSeat`, or the tab closing). */
export interface StoredSeat { ticket: string; seat: Seat; public?: true; peer?: string }

/** Room codes are upper case; a code typed in lower case is the same room. */
const keyFor = (code: string): string => `lions.versus.seat.${code.toUpperCase()}`;

/** A `peer` is kept only in a public seat, and only a well-formed public id: a friend room never carries one. */
const peerOf = (pub: unknown, peer: unknown): { peer: string } | Record<string, never> => (pub === true && isPublicId(peer) ? { peer } : {});

export function saveSeat(store: StorageLike | null, code: string, s: StoredSeat): void {
  store?.setItem(keyFor(code), JSON.stringify({ ticket: s.ticket, seat: s.seat, ...(s.public === true ? { public: true } : {}), ...peerOf(s.public, s.peer) }));
}

/** The stored seat for `code`, or null: none stored, forgotten, or a value
 *  that is not one this module wrote. */
export function loadSeat(store: StorageLike | null, code: string): StoredSeat | null {
  const raw = store?.getItem(keyFor(code));
  if (!raw) return null;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return null; }
  if (typeof v !== 'object' || v === null) return null;
  const { ticket, seat, public: pub, peer } = v as { ticket?: unknown; seat?: unknown; public?: unknown; peer?: unknown };
  if (typeof ticket !== 'string' || ticket === '' || (seat !== 0 && seat !== 1)) return null;
  return { ticket, seat, ...(pub === true ? { public: true as const } : {}), ...peerOf(pub, peer) };
}

export function forgetSeat(store: StorageLike | null, code: string): void {
  store?.setItem(keyFor(code), '');
}
