/**
 * GH-687 slice 1 (casual queue design §3.1, §3.4, §5.2, §5.3): the one contract between the `Matchmaker` Durable Object
 * (`mm:casual`, game Worker) and the `MatchRoom` it mints a public room in (relay Worker). Both sides import these types
 * and constants from here and nowhere else, so neither can drift from the other without the compiler saying so.
 *
 * Nothing here is reachable from the internet: `create-public` is an internal path on the room's stub (handleMatch's
 * path rule never forwards it), and `room-event` is an internal path on the object's stub. Neither path takes a client
 * value: every field is written by the object (create) or by the room (event).
 */
import type { Matchup } from '@lions/net';
import type { SeatMemberInfo } from '../account/seat-member';

/** The name of the one casual queue object (`QUEUE.idFromName`). Ranked later gets `mm:ranked`, the same class. */
export const CASUAL_QUEUE_NAME = 'mm:casual';

/** The internal path the object POSTs to on the room's stub: `https://room/create-public`. */
export const CREATE_PUBLIC_PATH = '/create-public';
/** The internal path the room POSTs to on the object's stub: `https://mm/room-event`. */
export const ROOM_EVENT_PATH = '/room-event';

/** The casual pool on Workers Free (§5.2): the four 25-minute versus maps. The large maps join on Paid (Q6). */
export const CASUAL_MAPS = ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats'] as const;
export type CasualMap = (typeof CASUAL_MAPS)[number];

/** A face-off seat that has not said `hello` this long after the room was made ends the room `expired` (§5.3). */
export const PUBLIC_NO_SHOW_MS = 30_000;
/** The face-off: read-only lobby, no Ready step, then the match (§5.3). */
export const PUBLIC_FACEOFF_MS = 10_000;

/** One pre-assigned seat. `player` is a fresh random value per match (the ticket's `player`), NEVER the member id. */
export interface PublicSeat {
  player: string;
  member: SeatMemberInfo;
}

/**
 * `POST https://room/create-public`, object → room. The room answers:
 * - 201: made.
 * - 409 with `{ offerId }`: the code is taken. The SAME `offerId` means this offer's room already exists (a retried mint
 *   after a lost answer) and is success; any other `offerId` (or none) means another room holds the code: mint a new code.
 * - 400: the body failed the room's own checks (map, matchup, seats); never retried.
 * A public room is standard kit, `pace: 'realtime'`, quick chat only, `mode: 'versus'`, both seats `kind: 'human'`.
 */
export interface CreatePublicBody {
  code: string;
  matchId: string;
  inst: string;
  offerId: string;
  map: CasualMap;
  /** Seat 0's faction, as a friend room's host: `mirror` is KDF v KDF (never Sarim v Sarim), `kdf` or `sarim` only on
   *  `FACTION_MATCHUP_MAPS`. The object draws the seats at random, so seat 0 is not a host in any other sense. */
  matchup: Matchup;
  build: string;
  seats: [PublicSeat, PublicSeat];
}

/** What the room tells the object, best effort, when the object is bound in the room's Worker (`QUEUE`; a cross-script
 *  binding in the relay is a production step for the lead). Unbound, the room says nothing and plays on.
 *  - `started`: both seats said `hello` and the match reached tick 0 (the newcomer pool's started count, §2.2).
 *  - `noshow`: the room ended `expired` at the face-off; `missing` names the seat(s) that never said `hello`.
 *  - `ended`: the room ended after `started` (any reason), so `busy` is cleared. */
export type RoomEvent =
  | { offerId: string; code: string; event: 'started' }
  | { offerId: string; code: string; event: 'noshow'; missing: (0 | 1)[] }
  | { offerId: string; code: string; event: 'ended' };
