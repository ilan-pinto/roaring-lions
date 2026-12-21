/**
 * Who a Report names (GH-2911): the other seat of a PUBLIC match, by its member public id, or nobody. The one predicate for whether a
 * Report is offered at all: the battlefield's pause menu and its end panel draw the control only when this is not null.
 *
 * "Public" is this tab's record of how it got the seat (the ticket store's `public`, written only by the casual queue's hand-over,
 * `openRoom`'s `ticket` kind, GH-2250); the room itself never says so, and nothing here reads a map id, a mode or a name. A friend room,
 * a hosted or placed room, a match against the computer (an offline slot, no stored seat) and the campaign (no room) are never public,
 * so they name nobody. A public room whose other seat is not a member with a well-formed public id names nobody either: the server
 * takes a report keyed on a public id and nothing else.
 */
import type { Seat } from '@lions/net';
import { isPublicId } from '../feedback/report';

export function reportTargetOf(isPublic: boolean, seat: Seat, publicIds: readonly [string | undefined, string | undefined]): string | null {
  if (!isPublic) return null;
  const id = publicIds[seat === 0 ? 1 : 0];
  return isPublicId(id) ? id : null;
}
