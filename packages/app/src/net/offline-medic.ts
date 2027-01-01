/**
 * GH-3508 (the lead's ruling of 1 Jan 2027): matches against the computer start with a medic; online matches stay as they are.
 * `offlineConfig` writes `medic` on each KDF seat; this reads it back from the config alone, so a stored config or a replay
 * rebuilds the same world. The second lock behind `@lions/net`'s `offlineMedicAllowed`, for a config that skipped the validator:
 * it THROWS rather than put a medic into a room.
 */
import { offlineMedicAllowed, type MatchConfig } from '@lions/net';

/** Whether each SIDE's placed force has a medic team on top. `[false, false]` in every room. */
export function offlineMedicBySide(config: MatchConfig): readonly [boolean, boolean] {
  const out: [boolean, boolean] = [false, false];
  for (const seat of config.seats) {
    if (seat.medic === undefined) continue;
    if (!offlineMedicAllowed(config, seat)) throw new Error(`offline medic: seat ${seat.seat} may not start with one here`);
    out[seat.side] = true;
  }
  return out;
}
