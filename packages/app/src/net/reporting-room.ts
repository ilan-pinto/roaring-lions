/**
 * The room a battlefield reports to (N1b task 8; a function of its own since GH-3351, so the guard below has a test).
 *
 * A battlefield has a room only when it is one SEAT of a match on a network transport. Everything that tells a server
 * anything hangs off this value: the result at the end (`reportOver`), a pause, a surrender, the hooks. So a match on any
 * other transport reports nothing, to anyone: an offline match against the computer (`OfflineMatchTransport`), a
 * single-player mission, a replay, a spectated game. That is why a skirmish result feeds no ranking and no recorded
 * result: there is no room to tell (`offline-no-reward.test.ts`).
 */
import { WsTransport, type MatchTransport, type Seat } from '@lions/net';

export function reportingRoom(netSeat: Seat | null, transport: MatchTransport | null | undefined): WsTransport | null {
  return netSeat !== null && transport instanceof WsTransport ? transport : null;
}
