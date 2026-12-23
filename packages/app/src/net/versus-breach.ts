/**
 * The player's breach in rooms (GH-3031 slice 2): CLOSED in every versus room, an offline skirmish against the computer
 * included (it is a versus room), until the lead opens it. The design's section 5 holds the gate here, and slice 1 left the
 * sim refusing a breach in any world built without `SimConfig.breach`.
 *
 * While the gate is closed a versus room never sends a `demolish` that carries `mode: 'breach'` (the sender drop in
 * `roomOrderSink`), never applies one (the receiver gate in `seatWorldFor`, `SeatWorld.breachAllowed`), and its sim is built
 * without `SimConfig.breach` (`buildMatchWorld`), so a breach handed straight to it is refused a third time. In all three
 * places the order is dropped WHOLE. It is never stripped to a plain `demolish`: that would level the building the sender
 * meant to leave standing. An offline skirmish has no room, so no sender belt: the other two hold it.
 *
 * ONE predicate. Its consumers are the three above and the worlds a mission is PLAYED in: `main.ts`, the mission harness
 * and the playtest run in `tools/`, and the mission-replay test world. Probes that build a world of their own and never
 * order a breach (the ladder, pacing, production, saddle and spacing tools) pass no option and stay closed, which is the
 * sim's default; one that starts ordering a breach asks this predicate. Do not re-derive "is the breach open here"
 * anywhere else. The gate is one constant of the build, so two peers of one build answer alike; the day a
 * room can CHOOSE, the choice goes in the match config or its digest (sim-guard's condition for opening).
 */

/** CLOSED: no fairness read has been run for a breach in a room (the design, section 5). Opening it is this one constant,
 *  and the lead's ruling. */
export const VERSUS_BREACH_OPEN = false;

/** Whether the player's breach is open in a room of this mode. A versus room follows the gate; anything else (single player
 *  has no mode, the sandbox room) is open. `versusOpen` is injectable so a test can witness the open path without editing
 *  the constant; production callers leave it at the default. */
export function breachOpenIn(mode: 'versus' | 'sandbox' | undefined | null, versusOpen: boolean = VERSUS_BREACH_OPEN): boolean {
  if (mode !== 'versus') return true;
  return versusOpen;
}
