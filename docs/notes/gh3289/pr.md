# sim(GH-3289): a move added with Shift behind a defuse order is walked after it

Part of GH-7. Closes GH-3289. Base: dev `1676c8bc8`. Risk: R4 (sim).

## The fault

A team given `defuse` and then a Shift move queued the leg, walked to the device, and was stopped within reach by
`stepDefuse`. When the order ended, nothing started the queue again, so the team stood.

Two related cases, both fixed here:

- A Shift move given while the team was already **working** was not a queued move at all (the append rule read `moving`
  only), so it replaced the order and the device stayed armed.
- A team whose walk ended on the same tick it came within reach (a device on ground it cannot enter) took the first Shift
  leg at once, was stopped by the defuse step, and lost that leg.

## The change (`packages/sim/src/sim.ts`, no new state)

- `defuseHolds(i)`: within reach of the device the order names. The append rule, and the centroid it measures a group's
  ranks from, now take such a team as they take a mover.
- `finishLeg`: a team at its device keeps its queue.
- `defuseEnds(i)`, the one end of the order in `stepDefuse` (done, or the device gone): a living team standing with legs
  queued sets off on the first. One still walking in finishes that walk first.

A plain move still cancels the order and drops the queue. A team that can stop beside a device but never reach it behaves
as before.

## Repair and treat orders, checked for the same fault

**Neither has it.** Any move order, Shift or not, ends a repair (`repairTarget` cleared) and a tend (`medState` idle)
at once. A walking repairer or medic finishes its current walk and then takes the Shift leg; a working one sets off at
once. Nothing is left stranded. The difference from defuse is that Shift does not mean "after the job" for them: the job
is dropped. That is a design choice to make separately, not changed here. No shipped medic can take `tend` today (none has
`rescue.tend_radius_tiles`), so tend was probed with that value set in memory. `rescue` clears the same way (read in the
code, not probed).

## Determinism and saves

- No golden hash moves: `pnpm test:determinism` passed three times, 204 tests each, with no pin edited.
- No snapshot column, `tuning.ts` export or content file changes, so `SIM_EPOCH` is left at 11. This does change what a
  defuse with a queued leg does. If that should refuse older mid-mission saves, the epoch is the reviewer's call.

## Checks

**No shipped mission's result moves:** `pnpm playtest` exits 0 on base and on this branch, and the two outputs are
byte-identical (2,044 lines).

- `pnpm typecheck` 0, `pnpm lint` 0, `pnpm validate:data` pass.
- `devices-defuse.test.ts`: 46 of 46. Red first, with the shipped Yahalom squad.
- sim-guard read: no blocker.

One-line mutations of the fix, each run and each red in `devices-defuse.test.ts`:

| Mutation | Tests red |
|---|---|
| append rule reads `moving` only | 2 |
| group centroid reads `moving` only | 1 |
| no hold in `finishLeg` | 1 |
| hold without the reach test | 2 |
| order ends, no leg taken | 5 |
| leg taken while still walking | 1 |
| no living check | 1 |
| no queued-leg check | 3 |
| device-gone end only clears | 2 |
| completion end only clears | 4 |

## Found on the way, not changed here

1. **Tunnel charge and demolish have the same fault.** Probed: the team does the job and then stands with the leg still
   queued. The Yahalom has the tunnel charge, so players can meet it. Worth its own issue.
2. **A rout leaves a stale queue** (dev too, for any mover). `startRout` ends the order and keeps the queue; a team that
   rallies stands until a new order. Legs given while working can now end up here as well.
3. **`garrison` keeps an older queue** (dev too).
4. **A Shift ambush turns a working team** toward the ambush's resting facing while it is still defusing. Cosmetic: the
   clock is unaffected. A team that was still walking when the order was given already did this on dev.
5. **The route line is not drawn while the team works** (`ThreeRenderer` skips a unit with `moving` 0). The card's
   waypoint count does show. A renderer follow-up.
