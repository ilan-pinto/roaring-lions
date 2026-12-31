# sim(GH-3306): a move added with Shift behind a tunnel charge, demolish or breach order is walked after it

Part of GH-10. Closes GH-3306. **Stacked on `claude/3289-shift-after-defuse` (`f97046031`)**, which lands first.
Risk: R4 (sim).

## The fault

The same as GH-3289's: the job's step stopped the team at the site and nothing started its queue again. A Shift move to a
team already at work replaced the order. Two more places lost the legs: the placed charge's retreat emptied the queue
(`withdrawFromStructure`), and a breach walked the team into the building with the legs still queued.

## The change (`packages/sim/src/sim.ts`, no new state)

One rule for defuse, tunnel charge, demolish and breach:

- `jobHolds(i)`: within reach of what the order names. Used by the append rule, the group centroid and `finishLeg`.
- `releaseQueue(i)`: called wherever a job order ends on its own (done, or the target gone).
- `jobFree(i)`, inside both: `garrison` and `load` leave a demolish or charge order on a unit, and so does a rout. A unit
  inside a building or a carrier, or bound for one, or routed, is not at its job: it takes nothing and behaves as before.

It replaces GH-3289's `defuseHolds` and `defuseEnds`.

**One behaviour to confirm:** a team with legs queued behind a breach walks them and does **not** walk into the breached
building. The order given by hand wins over the automatic walk-in. With nothing queued it walks in as before.

**Also worth knowing:** `halt` leaves a demolish and a charge order on the unit (on dev). A team halted short of the job
takes a Shift move as a new order, as before; one halted at the job keeps working and queues it. A team that walks legs
after a breach is free to demolish by itself again from the moment it takes the first leg, as after a plain move (the
manager, 30 Dec 2026; the first version kept it held until its next plain order, against GH-3290's rule).

## For the joins: lines of `stepDemolition` changed

Additions only; no line removed, changed or reordered:

1. Above the dead-target clear: `const gone = ordered >= 0 && this.stAlive[ordered] === 0;` (the clear line itself is as
   it was: `player-breach.test.ts` reads it from the source).
2. In `if (breaching && this.demolishOrder[i] < 0)`: `if (gone) this.releaseQueue(i);`.
3. A new block after that one: `if (gone && this.releaseQueue(i)) { demoTicks = 0; demoTarget = -1; continue; }`, so a team
   leaving a finished job takes no automatic charge or blade on that tick.
4. A breach that finds nobody inside: `this.releaseQueue(i)` after `this.endBreachHeld(i)`.
5. A breached wall tile: `this.releaseQueue(i)` after `this.destroyStructure(best, i)`.

Outside it: `fireBreach` (the walk-in condition gains `this.wpCount[j] === 0`, and one `releaseQueue(j)`),
`withdrawFromStructure` (`this.wpCount[i] = 0` removed), `stepTunnelCharge`, `stepDefuse`, `finishLeg`, the move handler.
**No repair code is touched.**

## Joining GH-3277 and GH-3290

Both are open: neither is on `dev` at `1676c8bc8`, and GH-3290's branch (`claude/gh3290-repair-near-building`,
`4f8d50a22`) is not on origin yet, so nothing here was tried against either. The rule to keep: **a job that ends by
itself (done, or its target gone) clears its order and then calls `releaseQueue(i)`**. A player's order that takes a team
off a job deals with the queue itself, so it calls nothing. `defuseHolds` and `defuseEnds` no longer exist (`jobHolds`
and `releaseQueue` replace them). In `stepDemolition`, keep the `gone && this.releaseQueue(i)` block ahead of any
automatic charge or blade.

## Determinism and saves

- No golden hash moves: `pnpm test:determinism` passed three times, 204 tests each, with no pin edited.
- No snapshot column, tuning or content change; `SIM_EPOCH` stays 11.

## Release note

The line is in GH-3289's fragment (`data/release-notes/next.d/GH-3289.json`): one line for GH-3289 and GH-3306 together,
approved by the lead word for word on 30 Dec 2026. This slice adds no fragment of its own.

## Checks

- `pnpm playtest` output is byte-identical to the base (`f97046031`), all 2,044 lines.
- `pnpm typecheck` 0, `pnpm lint` 0, `pnpm validate:data` passes, `packages/sim/src`: 4,113 tests with the release-note spec.
- `job-queue.test.ts`: four shipped teams (Yahalom, D9, Combat Engineers, Shiryonan carrier) through one table of cases.
  Red first: 15 of the first 24 failed on the base.
- A `sim-guard` review found the first version could set a team walking old legs from inside a building, aboard a carrier or
  while routed, broke the source guard in `player-breach.test.ts`, and let a D9 bite a neighbouring house as it left. Each
  now has a test that failed first.
- A second `sim-guard` read closed those and found one more: an ambush set on a team at work survived the Shift move, so
  the legs were walked in ambush. A queued move now ends a held stance, as any order does (two tests, red first).

One-line mutations, each run over `job-queue`, `devices-defuse`, `player-breach`, `breach`, `demolition`,
`placed-charge` and `tunnels`, each red:

| Mutation | Tests red |
|---|---|
| append rule reads `moving` only | 6 |
| group centroid reads `moving` only | 1 |
| no hold in `finishLeg` | 1 |
| `jobHolds` with no `jobFree` / defuse / charge / demolish branch | 2 / 3 / 1 / 3 |
| charge / demolish held without the reach test | 1 / 2 |
| `jobFree` without inside / house goal / aboard / carrier goal / routed | 2 / 1 / 1 / 1 / 1 |
| release: no `jobFree` / no living check / taken while walking / no queued-leg check | 4 / 1 / 1 / 11 |
| charge: no release when the route is gone / when done | 1 / 2 |
| charge: release for a team with no order | 6 |
| demolish: no release when the building is gone / no `continue` after it | 7 / 1 |
| breach: no release when another hand takes the wall / nobody inside / wall breached / stopped team | 2 / 1 / 2 / 2 |
| breach: walks in despite the legs / never walks in | 2 / 5 |
| placed charge: the retreat empties the queue | 2 |
| append: a queued move leaves the stance | 2 |

## Behaviour to know about

- A team waiting at a job that cannot start (a friendly inside the building, a route not yet identified) now queues a Shift
  move behind the job, where before it left. A plain move still frees it. This reads "a team waiting to work holds its
  queue"; say if it should not.

## Seen, not changed (out of scope)

- `garrison` and `load` keep a unit's job order. So if the house falls before the team gets in, or the team is unloaded
  later, `jobFree` is true again and legs queued before are walked (on `dev` the team stands). The fix is for those two
  orders to drop the job.
- A rout or a `garrison` order leaves an old queue.
- No route line is drawn while a team works.
- `demolish` does not clear an older `chargeOrder`. No shipped unit has both abilities.
