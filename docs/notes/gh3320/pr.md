# sim(GH-3320): an order to go inside or aboard ends the unit's old job

Part of GH-10. Closes GH-3320. **Stacked on `claude/gh3306-shift-after-charge`.** Risk: R4.

## The fault

`garrison` and `load` kept a demolish or a tunnel-charge order on the unit, and `garrison` also kept the moves queued
behind a job. If the house fell before the team got in, it walked the old moves; unloaded later, it took the old job up
again.

## The change

One method, `dropJob`, used by both orders (`sendToGarrison`, `sendToCarrier`), so a group `garrison` or `load` gets it
too. It ends the job (demolition or breach, tunnel charge, defuse) and, only for a unit that had one, the queued moves.
A unit with no job order plays as before, its queue included.

No order now leaves a unit with a job and queued moves inside a building or bound for one or for a carrier. GH-3306's
`jobFree` keeps its four clauses all the same: a save made on an earlier epoch-11 build can restore that state, and the
epoch does not move (no column, no pin). Without them such a save walks a unit's legs from inside a house.

`player-breach.test.ts`'s guard now counts eleven places that clear a demolition order (was ten): `dropJob` is the new
one, and it releases the breach on the next line like the others.

## Checks

- `job-queue.test.ts`, shipped Yahalom and demolition squad, over tunnel charge, demolish, breach and defuse: the house
  falls before the team gets in; the team boards and is unloaded later. Red first: `garrison` kept the job or the legs in
  all four, `load` kept the charge and the demolition (breach and defuse already ended).
- Mutations, each red: `dropJob` out of either order; the breach ended before the job is read; the breach release
  dropped; the queue clear unconditional or lost; each job not counted; each order kept; each clause of `jobFree` dropped.
- **Two writes no test can see:** `chargeTicks = 0` and `defuseTicks = 0`. The charge and defuse steps zero those clocks
  in the same tick. They are kept, as every other place that clears a job writes them.
- `packages/sim/src` with the release-note spec: 4,121 passed. Determinism three times, no pin moved. Typecheck, lint,
  `validate:data` pass.

## Seen, not changed

- A unit with **no** job keeps moves queued before a `garrison`: if the house falls before it gets in, it walks them.
  Unchanged from `dev`, and the issue asks that such a unit plays byte for byte.
- `demolish` and `chargeTunnel` are accepted by a unit already aboard a carrier (`defuse` refuses it), so such a unit can
  hold a job order aboard. It has no queue: the order empties it and a Shift move is refused aboard.
- `load` does not clear `garrisonGoal` (older than this change): a team sent to a house and then to a carrier enters the
  house if its path passes the door, with its boarding goal still set.
- **GH-3277 and GH-3290** (open): a new job order they add belongs in `dropJob`'s list and in `jobHolds`.
