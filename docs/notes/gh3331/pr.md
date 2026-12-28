# sim(GH-3331): a team sent to a house and then to a carrier goes to the carrier

Part of GH-34. Closes GH-3331. **Stacked on `claude/gh3320-entry-ends-job`** (which is stacked on
`claude/gh3306-shift-after-charge`). Risk: R4.

## The fault

`load` did not clear the house a team had been sent to. A team whose way to the carrier passed that house's door went
into the house, still bound for the carrier; with the carrier beside the door it ended **inside the house and aboard at
once**. The same state came from the other side too: a team already aboard accepted `garrison`, and entered the house
when its carrier drove past the door.

## The change

- `load` drops the house (`sendToCarrier`: single, group and air carriers). `sendToGarrison` already dropped a pending
  `load`. The house also stops holding a seat for that team.
- **A team aboard refuses `garrison`** (`canGarrisonOrder`): it is held by its carrier until unloaded, and it takes no
  seat in a group's share-out. **A choice for the lead:** the other rule would be "get out and walk in".
- The arrival step drops a house goal on a team that is aboard, or at the door and bound for a carrier, and a group
  order no longer moves a team bound for a carrier on to another house. No order makes those states now; a save made
  before this can.

`garrison` and `load` have no Shift form. The Shift orders that meet them are moves, covered on both sides.

## Checks

- `carrier-after-house.test.ts` (shipped rifle squad, Namer, Yanshuf, house): both directions, single and group, with a
  Shift move, a refused load, a team already inside, a team aboard, a seat freed, and four saves in the old states.
- Eleven red on the GH-3320 head. Nine mutations, each red: each of the five code parts taken out, `garrison` keeping the
  carrier, and the house dropped in the wrong place (two ways).
- Typecheck, lint, `validate:data`; determinism three times; 6,112 tests (sim, net, release notes, epoch); playtest
  output identical to GH-3320's.

## Saves and the epoch

A save in either old state loads, hashes the same, and then ends aboard, never inside as well. No column is added and no
golden pin moves. The epoch is not bumped: it is already one ahead of what `main` ships (one bump per promotion). No
history line was added to `sim-epoch.ts`.

## For whoever lands second: GH-3277 and GH-3290

A new job order either of them adds belongs in two lists in `packages/sim/src/sim.ts`: `dropJob` (so `garrison` and
`load` end it) and `jobHolds` (so moves added with Shift wait behind it). A new order that sends a unit into a building
or a carrier must also drop the other goal, as these two do, and say what it does with a unit aboard.
