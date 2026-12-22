# GH-2962: drive round a parked hull, without ever driving into it

**Promise (the lead, 22 Dec):** driving round a parked hull never adds an overlap with it. Out of scope: heavies that
cannot swing round, passes to a goal clear of the hull (they may clip, as before), and overlaps from halt, firing
stops, unloading or turning on the spot.

## Why the first version (`bc04b6571`) fails

Going round was a verdict asked afresh each tick, while the valve count `sepWait` climbed past `SEP_VALVE_TICKS`. Any
later tick with another answer found the valve open: (1) a queued order, on drawing level (the valve goes first when
`wpCount > 0`); (2) the cover test used the mover's **current** facing, so it flipped as the hull turned; (3) another
parked hull returned first by `sepBlockedBy`, one that does not cover the goal.

## The state: derived, no new column

A vehicle is **held off** a hull `j` when all of these hold. Every input is state the sim already stores and hashes.

- `j` is a vehicle that is not moving (`sepMoves(j)` false: parked, or a hulk).
- The mover's leg is not a range leg (demolish, focus, garrison, board, charge).
- `j` **covers the goal radially**: the mover's hull, placed at its goal and pointed along the line from `j`'s centre to
  the goal, overlaps `j`. This depends on the goal, `j` and the two types only. It does not turn with the mover.
  Radial is the orientation that reaches furthest back toward `j`, so it errs toward "covered".

Because nothing in it depends on the mover's position or facing, it starts when `j` parks over the goal (or the order
is given), and ends only when `j` moves or dies, or the goal changes. Nothing has to be set, cleared or saved.

## What the valve may do

- **It never opens onto a hull the mover is held off.** Before a ghost step, every non-moving vehicle that the step
  would go deeper into is checked (not only the one `sepBlockedBy` returned). If the mover is held off any of them, the
  step is not taken.
- **Going round** (`SEP_GO_ROUND`): the goal is beyond `j`, `j` covers it radially, and the goal point is outside `j`.
  The mover steers or stands, and does not ghost.
- **Ending:** a held mover whose count reaches `SEP_PASS_TICKS` ends the leg where it stands (clear of `j`, since
  nothing took it in). Today's B+ stop for a goal short of `j`, or inside it, is unchanged: at once, on the last leg.

So the three cases: (1) the queued leg is refused the ghost and ends at contact, then takes its next waypoint; (2) the
verdict for a goal beyond `j` no longer reads the mover's facing; (3) the scan finds the covering hull behind the one
returned first.

For a goal **not** beyond `j`, the B+ test keeps today's current-facing form, so near-side stops do not change.

## Something simpler than a flag?

This is it. A hashed `passing` flag was the other design. It needs a column, clearing at every order, halt, death and
spawn, a snapshot and save-epoch change and new pins, and it still needs the facing-free cover test.

- Hash, snapshot, save epoch: no new field. The golden hash is expected not to move (checked, not assumed). Outcomes
  change, so an old command log can replay differently; that was already true of the first version.
- Cost: nothing for a free vehicle. A blocked one with a parked blocker adds one `atan2` and one capsule test. The scan
  runs only on a tick that would otherwise ghost.

## GH-2978 (a chase that waits at the nearest reachable spot)

A chase is a range leg (`focusTarget >= 0`), so it is never held off and never goes round by this rule: it steers,
waits and ghosts as today. Once it waits (`moving` 0) it is a parked hull to others, and this rule applies to them.
The two touch no common state.

## Risks

- A queued waypoint under a parked hull used to be reached by ghosting; now that leg ends at contact and the next
  begins. Intended by the promise, and a change from GH-1360's "valve first on a leg with more to come".
- A held mover that alternates free and blocked ticks pays off its count only after two free ticks in a row, as now.
  A walled lane must still end (pinned).

## Tests, red first

Queued second order; a mover whose cover answer used to flip (a Lavi to a clear goal must still arrive, and a covered
goal must never be entered while turning); two parked hulls side by side, the non-covering one found first; and the
existing pins (walled lane, valve open on arrival, goal inside, destroyed hull, goal clear).
