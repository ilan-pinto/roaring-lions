# sim(GH-3405): an order into a building that has just fallen is refused, not an error

Closes GH-3405. Risk: R4. From `dev` 6f887fff4.

## The fault

- A `spawn` or `reinforce` trigger whose unit has a `garrison` stance on a house that had fallen threw `no building at
  (x,y) for <unit> to garrison` in the middle of the mission.
- The player's order, and a late one from an online room, were dropped without a word.

## The change

- `apply` raises a new sim event, `garrisonRefused` (`reason: 'gone'`, with the side and the building), once per order, if
  a unit named could have gone in. Nothing else changes: a unit on its way somewhere keeps that order.
- The mission resolves the stance to the building the author put on that tile. If that one has fallen, the order is still
  given and the sim refuses it, even when a field work has since been raised on the rubble or raised and cancelled. New:
  `Sim.firstStructureOn`.
- A tile that never had a building is still an authoring error and still throws.

**A choice made:** with a field work standing on the rubble, an arriving unit is refused. Before, it walked into the work
if the work was finished.

## Limits

- **The player is told nothing yet.** No feed line reads the event, and a computer seat sees its order as applied. A line
  would be a small app slice; it must filter on the event's `side`.
- A mission orders one body at a time, so a placement of four raises four events.
- `validate:data` checks the stance's tile for `enemy.garrison` only, not for trigger or wave placements. No shipped
  trigger or wave carries a `garrison` stance.
- `demolish` and other orders aimed at a fallen building are not touched.

## Checks

- `fallen-house-order.test.ts` (player order, late order, group, a standing order kept, nothing else changed, `spawn`,
  `reinforce`, rubble built on) and `app/src/net/fallen-house-wire.test.ts` (the room's checks, then the sim).
- Six tests red on `dev`; two more red before the rubble fix. Eleven mutations, each red.
- A sim-guard read found the rubble case, and that a refusal touching the unit would have passed the first tests.

## Saves, hashes, epoch

No column, no save row and no golden pin moves. No shipped mission reaches the new paths, so no epoch bump.

**Join:** merges cleanly with `claude/gh3331-carrier-after-house` (the GH-3289 to GH-3331 stack). There, a unit aboard a
carrier cannot go in, so it raises no refusal either.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01Xbu21c1Azq2z1STEjzGjEk
