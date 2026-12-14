/**
 * GH-687 slice 1 (casual queue design §3.1, §3.4, §3.5, §5.2, §5.3): the one contract between the `Matchmaker` Durable Object
 * (`mm:casual`, game Worker) and the `MatchRoom` it mints a public room in (relay Worker). The queue side imports it from here;
 * the room side imports the same declarations from `match/public-room.ts`, which this module re-exports, so there is one
 * source and the relay's bundle never reaches into `queue/`.
 *
 * Direction (§3.5, the factory manager's ruling of 15 Dec): the object calls the room, never the other way. It POSTs
 * `create-public` to mint, and polls `GET /state` to learn whether a public room started, ended, or lost a seat at the
 * face-off. Neither path is reachable from the internet (handleMatch's path rule never forwards them), and neither takes a
 * client value: every field is written by the object (create) or by the room (state).
 */
export {
  CASUAL_MAPS,
  CREATE_PUBLIC_PATH,
  PUBLIC_FACEOFF_MS,
  PUBLIC_NO_SHOW_MS,
  type CasualMap,
  type CreatePublicBody,
  type PublicRoomState,
  type PublicSeat,
} from '../match/public-room';

/** The name of the one casual queue object (`QUEUE.idFromName`). Ranked later gets `mm:ranked`, the same class. */
export const CASUAL_QUEUE_NAME = 'mm:casual';
