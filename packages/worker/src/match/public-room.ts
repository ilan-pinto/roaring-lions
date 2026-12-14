/**
 * GH-687 slice 1 (casual queue design §3.1, §5.2, §5.3): what the public room needs at RUNTIME, kept in the relay's own
 * `match/` directory so the room never imports from `queue/` (the relay's bundle closure stays the room's). The queue object
 * (`queue/contract.ts`) re-exports these, so there is one source. The room never calls the object: the object asks the room
 * (`GET /state`, `PublicRoomState`).
 */
import type { Matchup } from '@lions/net';
import type { SeatMemberInfo } from '../account/seat-member';

/** The internal path the object POSTs to on the room's stub: `https://room/create-public`. */
export const CREATE_PUBLIC_PATH = '/create-public';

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

/** What a PUBLIC room's `GET https://room/state` adds, under `public` (a friend room's answer has no such key):
 *  - `offerId`: the offer the room was minted for;
 *  - `started`: the match reached tick 0 (the face-off ended and `start` went out);
 *  - `over`: the room has ended, for any reason (expired, a face-off `bye`, a result, a forfeit);
 *  - `missing`: the seats that have never said `hello`; `[]` once both have;
 *  - `left`: the seats that sent `bye` in the face-off, before `started`; `[]` otherwise. */
export interface PublicRoomState { offerId: string; started: boolean; over: boolean; missing: (0 | 1)[]; left: (0 | 1)[] }
