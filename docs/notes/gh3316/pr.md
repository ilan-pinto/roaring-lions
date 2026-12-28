# sim(GH-3316): a side that has lost on the aircraft-only rule stays lost

Part of GH-1896. Closes GH-3316. From `dev`. Risk: R4. It changes how an online match ends.

## The fault

The room reads the outcome on hash ticks only (every 20th). The clock was reset whenever the side held a ground unit or
nothing, so one fielded after the 60 s but before the read cancelled the loss. The window was 60 to 61 s.

## The change

`stepAirOnly` leaves a side's clock alone once `airOnlyLost` is true for it. No new column: the latch is the old clock,
not rewritten. A ground unit fielded on the last tick of the grace still clears it, as before.

## Results that change

All only after a side's 60 s are up and before the next read (at most 19 ticks):

- a ground unit fielded then no longer saves the side (the fix);
- **both sides' clocks run out before the same read and one of them reinforces:** `dev` gave the reinforced side the win,
  now it is a draw, as two clocks in one window already were with no reinforcement. **For the lead to see;**
- in an economy room, a lost side whose last aircraft then dies, with a camp that can still build, is now lost rather
  than playing on.

## Two players on different versions

They cannot be in one match. A room carries one build string (`version+commit`):

- the room refuses any seat or spectator whose build differs (`build_mismatch`);
- the public queue pairs only equal builds;
- a rejoin snapshot and a replay file from another build are refused.

If two builds ever shared a build string (a development matter: a build with no commit stamp, or two local builds with
different uncommitted edits), the old sim would reset the clock and the new one keep it. The clock is in `hash()`, so the two seats' hashes differ at the next hash tick and the
room voids the match. Checked: with a ground unit fielded at tick 1,210, `dev` and this branch hash the same at 1,200
and differ at 1,220. Neither player's result is taken.

A deploy during a match is unchanged: an open tab keeps its old bundle; a reload gets the new one and is refused.

## The sim epoch

Not bumped. A mission never switches the rule on, so no mission save or recording plays differently, and versus has
nothing that crosses builds. No golden pin, versus digest or snapshot row moved.

## Checks

- `air-only-rule.test.ts`: a unit fielded at grace and at grace + 1; on the last tick of the grace; the last aircraft
  falling after the loss; each side on its own clock; a seat rejoined from a snapshot, same verdict and same hash.
- `air-only-end.test.ts`: the whole room loop, the unit fielded at tick 1,210, the computer still wins at 1,220.
- `air-only-end.test.ts` also pins the both-sides case below.
- Eight red on `dev`. Mutations, each red: either side not latched; side 1 latched on side 0’s loss; latched one tick
  early; one tick late.

## Seen, not changed

- If the winner's last armed unit dies after the loss and before the read, the side that lost on the clock still wins
  (at most 19 ticks). That is `outcomeOf`'s existing rule for a side standing alone (GH-1896's review asked for it), not
  the clock. Changing it is the lead's call.
