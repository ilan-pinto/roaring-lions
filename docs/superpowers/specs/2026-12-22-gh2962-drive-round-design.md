# GH-2962: drive round a parked hull, without ever driving into it

**Promise (the lead, 22 Dec):** driving round a parked hull never adds an overlap with it. Out of scope: heavies that
cannot swing round, passes to a goal clear of the hull (they may clip, as before), and overlaps from halt, firing
stops, unloading or turning on the spot.

**Changed on 23 Dec (the manager's build, with the pass-through rule of GH-2990):** where going round fails, the
vehicle now drives through, as it did before this change, on a last leg where the pass-through rule can still refuse
the stop until it is clear. That is not a promise that it never stops inside: an attack-mover that meets a target on
the way through can halt inside when its 2 s or 1.5 tiles run out, and a goal in a pocket between parked hulls can
leave it inside (the numbers are in `docs/agent-notes/sim-and-orders.md`, "The fallback"). The promise above holds
only for the attempt to go round, and for legs the fallback does not drive through.

## Why the first version (`bc04b6571`) fails

Going round was a verdict asked afresh each tick, while the valve count `sepWait` climbed past `SEP_VALVE_TICKS`. Any
later tick with another answer found the valve open: (1) a queued order, on drawing level (the valve goes first when
`wpCount > 0`); (2) the cover test used the mover's **current** facing, so it flipped as the hull turned; (3) another
parked hull returned first by `sepBlockedBy`, one that does not cover the goal.

## The state: derived, no new column (as built, after the sim-guard attack)

A vehicle is **held off** a hull `j` when all of these hold. Every input is state the sim already stores and hashes.

- `j` is a vehicle that is not moving (parked, or a hulk).
- The mover's leg is not a range leg (demolish, focus, garrison, board, charge).
- **The goal point is outside `j`'s body**, and nearer to `j`'s axis than `j`'s half width plus the mover's bounding
  radius (`sepBound`): some facing of the mover there could touch `j`. A goal inside `j` is a taken spot, handled as
  before (GH-1360 lets a queued waypoint there be ghosted through, and still does).

The first draft judged cover with the mover pointed radially away from `j`. The sim-guard read showed that is not the
furthest reach for a long hull off its end quarter, so the test is now free of orientation altogether.

## What the valve may do

- **It never opens onto a parked vehicle the mover is held off.** Every non-moving vehicle the step would go deeper
  into is asked, not only the one `sepBlockedBy` returned first.
- **Held** means: the mover is within reach of a parked hull that covers its goal, and the step would go deeper into
  any parked vehicle.
- **Going round:** the goal is past that hull (and the mover is not queued behind it for the same goal tile). The
  mover's `sepLast` takes a pass mark made from its goal's tile (2 or more), and from then to the leg's end it is held off every parked vehicle, wherever it is. It
  steers or stands, never ghosts into one, and the count, which a mark never pays off, runs out at
  `SEP_PASS_TICKS`: the leg ends where it stands.
- **Otherwise** B+ is as before, and where the valve would have opened the leg ends instead.
- **Going round has failed** when a pass's count reaches `SEP_PASS_TICKS`. On a leg the pass-through rule guards
  (`sepEndGuarded`) the valve then opens as it did before this change and the hull drives through; the rule keeps it
  from stopping inside. On any other leg (formation, sweep, build, defuse, kamikaze) it ends where it stands. The
  count stays full to the leg's end, so a later parked hull on the same leg is driven through without a new attempt.
- **A parked hull the mover already overlaps does not hold it** (`sepParked` leaves that pair out, per pair, at any
  depth). Held off the hull it is inside, a mover whose every way out goes deeper first could never leave: builder-f
  found two such worlds, and a Namer and an Eitan that turned on the spot into each other made a third.
- A leg's end, a new goal from any source (the mark no longer matches) and a range leg's first block all start again
  from zero. The third sim-guard read found a building order, a released checkpoint and a rout inheriting the pass.

The mark lives in a byte the sim already stores and hashes. Three sim-guard reads shaped it: the cover test turning
with the mover, a second parked hull, and a second hull reached only by going round, out of the first one's reach.

## Known limits

- A vehicle that halts to fire or is braced counts as moving between halts, so the hold lapses then.
- A goal where a parallel hull would fit beside `j` (line abreast) counts as covered. A mover that would have ghosted
  its last bit into such a slot now ends at the slot mouth.
- In tight rows, a mover beside the covering hull stops at another parked one where the valve would have opened.
- Once going round, a MOVING vehicle in the way is ghosted through without the one-second wait.
- A formation member held at a checkpoint past a parked hull starts its pass again each tick and shuffles until
  released (no overlap added).
- A mover that turns into `j` while going round it, however slightly, is no longer held off `j`, and after the
  valve's wait may drive through it.
- The pass mark is one byte made from the goal's tile, so two goals 13 tiles east and 9 south of each other (among
  other offsets) share it. A building job, a released checkpoint or queued leg, a rout and every finished leg drop the
  pass themselves; another writer of a goal to such a tile would keep it and could end short.

## Something simpler than a flag?

This is it. A hashed `passing` flag was the other design. It needs a column, clearing at every order, halt, death and
spawn, a snapshot and save-epoch change and new pins, and it still needs the facing-free cover test.

- Hash, snapshot, save epoch: no new field. The golden hash is expected not to move (checked, not assumed). Outcomes
  change, so an old command log can replay differently; that was already true of the first version.
- Cost: nothing for a free vehicle. A vehicle blocked by a parked one scans its neighbours once more and runs one
  point-to-capsule test per hull it would go deeper into. No `atan2`, no RNG.

## GH-2978 (a chase that waits at the nearest reachable spot)

A chase is a range leg (`focusTarget >= 0`), so it is never held off and never goes round by this rule: it steers,
waits and ghosts as today. Once it waits (`moving` 0) it is a parked hull to others, and this rule applies to them.
The two touch no common state.

## Tests

`contact-stop.test.ts`: the three cases (red on `dev`, 0.89 to 1.0 tiles deep), the queue for a shared goal, walled
lane, valve open on arrival, goal inside, destroyed hull, goal clear, the two wedge worlds, and the fallback. Real hulls in `contact-stop-probe.test.ts`.
