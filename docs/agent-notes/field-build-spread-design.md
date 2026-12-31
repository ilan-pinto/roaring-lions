# One order's flow-field builds: share or spread (GH-2779 design note)

**Status: proposal, for the manager's choice before any sim code.** Written 20 Dec 2026 against dev b9d8703d8. The numbers
quoted from GH-2766 are in `scaling-debts.md` ("A 64x64 map at 300 units"). The rest were measured for this note with
two scratch probes that were not committed: a count of goal tiles, and a counter of builds per tick.

## The problem, and what the sim does today

At 64x64, a 240-unit box-select move's order tick reads 27.7 ms at quiet load and up to 34 ms under load, against
20 ms on 48x48. It builds 211 fields in that one tick, at 105-111 µs each. The rest of the order tick is about
4.9 ms, and a steady tick after the order is about 3.4 ms.

`applyMove` gives every member a slot (`formation.ts`) and asks `fieldFor(slot tile, domain)` for it, in the command
loop, in one tick. `fieldFor` already caches by **(domain, goal tile)**. So "share a field between slots with the same
goal tile" is what the sim does today:

- The 64x64 group order's 253 movers have 204 distinct goal tiles, and the order builds 211 fields.
- 38 tiles hold two units or more.
- Sharing more needs a coarser key than the slot tile, so option A below is that.

## Option A: share one field per block of slots

**The change.**
- A member whose slot lies in a k x k block of tiles follows ONE field, built toward that block's representative tile.
  The representative is a fixed tile of the block, the first open tile in row order.
- Once on the representative, it walks the last leg straight to its own slot. This is today's `onFinalLeg`, triggered
  on the field's goal tile instead of the unit's.
- A member with no clear straight line from the representative to its slot keeps its own field, so it never ends
  pinned on a wall corner.

**Measured** (distinct fields one order wants, 253 movers, the GH-2766 worlds):

| order | map | today (distinct goal tiles) | 2x2 blocks | 3x3 blocks | 4x4 blocks |
|---|---|---|---|---|---|
| group (one box-select move a side) | 48x48 | 228 | 101 | 52 | 39 |
| group | 64x64 | 204 | 95 | 62 | 42 |
| scatter (a goal a unit, across the map) | 48x48 | 236 | 226 | 179 | 137 |
| scatter | 64x64 | 235 | 204 | 174 | 137 |

**Expected time.** The 64x64 group order tick goes from 27.7 ms to about 4.9 + 62 x 0.108 = 11.6 ms with 3x3 blocks,
and about 15 ms with 2x2. The fallback for members with no clear line adds some builds back, uncounted here.

**Memory.** The pool watermark falls with the fields: about 70% less after a group order.

**Determinism.** Fine: the block and its representative are pure functions of the slot tile and the masks, with no new
state, and the pool is keyed as today.

**Replay impact: large.** Every group order's last tiles change, so every world that issues one moves:
- the determinism golden hash;
- the snapshot-witness rows that see positions;
- `pnpm balance` and `pnpm playtest` numbers;
- the formation checkpoints, whose slots are slots too;
- every recorded replay with a group order.

The arrival geometry changes as well: a slot's approach is a straight line of up to about 2.8 tiles (3x3), not the
field's route.

**What it does not do: bound anything.**
- The saving depends on how tightly the slots pack.
- A scattered order keeps 70-75% of its builds.
- A larger selection still scales.
- Nothing stops a tick from building 200 fields.

## Option B: spread the builds over ticks, under a fixed budget

**The change.**
- **The budget.** A fixed budget of field CELLS built a tick, `FIELD_BUILD_BUDGET_CELLS` (proposed 262,144, which is
  64 fields at 64x64). Every new build in the tick counts against it, from any caller. A cache hit costs nothing.
- **Over the budget.** A group-order member whose slot field would take the tick over the budget is not built. It
  takes the order's **anchor field** instead, the field toward the click tile in its own domain. The click tile is the
  snapped tile `applyMove` already computes. Its field is already built when a formation order walked its route, or a
  member's slot is the click tile. Otherwise it is one build, so an order builds at most one anchor per domain.
- **The queue.** The member is appended to a FIFO queue as (unit, slot tile, domain, anchor index). It walks the
  anchor field at once, so nobody stands idle while waiting.
- **Draining.** At the start of each tick, before `applyCommands` (so older orders are served before new ones), the
  queue drains in order up to the budget. An entry is honoured only if its unit is alive, still `moving`, still
  follows the anchor index it was given, and its goal tile is still the queued slot tile. Otherwise it is dropped,
  because a later order already gave the unit what it needs. An honoured entry builds the slot field and swaps
  `fieldRef`.
- **What is never deferred.** Single-member orders, where the slot is the click tile and there is no cheaper stand-in;
  `exact` orders, which are never player orders; and every other `fieldFor` caller (waypoint activation, formation
  calls, garrison, focus). These keep today's behaviour and only count against the budget.

**Expected time, from the GH-2766 per-build cost** (quiet load; the ratio to the loaded figures held at 1.2-1.4):

| map | budget in fields | 240-unit group order today | with B: order tick | next ticks | ticks to drain |
|---|---|---|---|---|---|
| 48x48 | 113 | 20 ms (235 builds) | about 4.7 + 113 x 0.065 = 12 ms | about 3.2 + 7.3 = 10.5 ms | 3 |
| 64x64 | 64 | 27.7 ms (211 builds) | about 4.9 + 64 x 0.108 = 12 ms | about 3.4 + 6.9 = 10.3 ms | 4 |
| 96x96 (`long_crest`, `milh_flats_l`, `wadi_tarfan_l`) | 28 | not measured | about 7 ms of builds a tick, by the same cells-a-tick bound | - | about 9 |

- With load at 1.4x, the 64x64 order tick is about 17 ms, inside the 25 ms acceptance.
- The last member is on its own field three ticks (150 ms) after the order.
- Until then it walks the anchor field, toward the click, at most about 0.5 tiles at any ground speed shipped. That
  difference is not visible at play zoom.

**Memory.** Unchanged: the same fields are built, three ticks later.

**Determinism.**
- The queue order is fixed: the command order in the tick, then `cmd.ids` order, the same loop as today.
- The budget is a count of cells, never a time.
- The queue is sim STATE:
  - five capacity-sized arrays (unit, slot tile, domain, anchor, plus head and length), appended to the sim
    snapshot schema as `state` rows;
  - that is a snapshot format version bump;
  - and the snapshot witness's census needs a world that fills the budget, so the new columns are seen to move.
- The queue folds into `hash()` only while it is non-empty (the `fmLive` and `woundLive` pattern), so a world that
  never fills the budget hashes exactly as today.

**Replay impact: none, unless an order needs more than the budget in one tick.** Nothing changes in a tick whose new
builds fit the budget. The most built in one tick:

| suite | most new field cells built in one tick | share of the 262,144-cell budget |
|---|---|---|
| `pnpm test:determinism` (golden world, snapshot witnesses) | 20,736 (9 fields, 48x48, tick 10) | 7.9% |
| `pnpm balance` | 27,648 (24 fields, 36x32, tick 0) | 10.5% |
| `pnpm playtest` (every mission's plan ladder) | 55,296 (24 fields, 48x48, tick 40) | 21.1% |

So the golden hash is not expected to move. That is the opposite of what an R4 slice usually does, so it is a
question, below. A recorded replay changes only where it holds an order past the budget: a box-select of more than
about 113 units on 48x48.

**It bounds the tick by construction.** New builds a tick are at most the budget, plus single-member, exact and
non-order callers, which are today's per-unit costs. A bigger selection takes more ticks, not a longer one. The
synthetic scatter scene (253 single-unit `exact` orders in one tick) is not spread: no player can issue it.

## Comparison

| | A: share per block | B: spread under a budget |
|---|---|---|
| 240-unit order tick, 64x64 | about 12-15 ms | about 12 ms |
| bounded? | no: depends on packing and order size | yes: budget cells a tick |
| new sim state | none | a FIFO queue (snapshot rows, format bump) |
| hash and replays | every world with a group order moves | byte-identical below the budget |
| movement change | last leg straight from the block's tile; a wall-corner fallback needed | the last few units walk toward the click for up to 150 ms |
| pool memory | about 70% less after a group order | unchanged |
| risk | arrival geometry on every group order; formations' checkpoint slots | the queue's validity rules; every site that rewrites `fieldRef` must leave the queue harmless (the drain's four checks) |

## Recommendation: B

B meets the acceptance with margin, bounds the tick for any selection size, and leaves every replay below the budget
byte for byte. A's memory saving can follow later as its own slice if the pool's watermark ever matters. It does not
today: 4.3-4.9 MiB.

## How B would be proven (R4)

- **Red first, deterministic.** A sim test issues a 240-member group order on the 64x64 spike map and asserts that no
  tick builds more than the budget's cells of slot fields. With `FIELD_BUILD_BUDGET_CELLS = Infinity` it goes red:
  211 builds in one tick.
- **Red first, timed (the issue's acceptance).** The GH-2766 tool's `group` scene reads its order tick and max tick at
  or under 25 ms on 64x64, with conditions stated. With the spreading off, it reads about 28 ms.
- **Every drain check falsified.** A test for each one (dead, halted, re-ordered, `fieldRef` changed) goes red when
  its check is removed.
- **Before and after, byte-identical below the budget.** `pnpm test:determinism` x3, `pnpm balance`, `pnpm playtest`,
  run before and after. Plus one new determinism pin, a world that fills the budget, so the queue's hash path has a
  golden of its own.
- **Snapshot.** The format bump, the schema rows, and a witness row that a budget-filling world moves.
- **Reviews.** The sim-guard review.

## Questions for the manager

1. A or B. B is recommended.
2. B's golden hash should NOT move: nothing in the shipped suites reaches the budget. Is "byte-identical, with a new
   pin for a budget-filling world" acceptable in place of "the golden hash moved in the same commit"?
3. The budget value: 262,144 cells (64 fields at 64x64, 113 at 48x48). It is a tuning constant in `tuning.ts`.

## As built (GH-2779)

The manager chose B. The as-built record is "The field-build budget" in `sim-and-orders.md`. Two things differ from the
note above:

- **The budget is per side.** The sim-guard review measured the shared budget reached in versus rooms on the four big maps
  (80x80 and 96x96), and the deferred units were always the side whose command applied second, which is seat order in a room.
  The manager's ruling: half of the 262,144 cells per side, keyed by side, with one FIFO per side. So "no shipped world
  reaches the budget" above holds for the scripted worlds (the golden pins, balance, playtest's plans), not for those versus
  rooms, and not for a player who box-selects most of a force on a 48x48 map (more than about 56 slot fields a tick).
- **A march anchors on checkpoint 1**, not on the click: its members' goals are checkpoint 1's slots.
