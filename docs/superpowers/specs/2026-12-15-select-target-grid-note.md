# Can `selectTarget` read its candidates from the detection grid exactly? (GH-2276, part of GH-24)

Status: design note and measurement. No change under `packages/sim`; the golden hash is untouched.
Written 15 Dec 2026 against origin/dev `ab0fb0bfb`.

## Answer

**Yes, it can be exact, under three rules:**
1. Ties go to the lowest id.
2. Garrisoned, carried and off-map targets go on the overflow list.
3. Ids spawned after the grid was built are scanned as a tail.

**I recommend building it.** Two lines of evidence:
- **Exactness.** A scratch prototype that applied the three rules agreed with today's scan on all 7.8 million calls it was compared on. With the grid doing the selecting, the golden hash held (`pnpm test:determinism`, 186 tests). Without rule 1 the same run turned the pinned hash red.
- **Speed.** At the 300 and 400 checkpoints, `selectTarget` is 49-60% of the tick on both maps, and the unoptimised prototype took about half of it off (the table in "Measurement").

## What `selectTarget` does (sim.ts ~8577)

`selectTarget(shooter, w)` runs once per living shooter, per weapon slot (at most two), on every tick, inside `stepCombat`'s ascending-id shooter loop.
- **The focus.** An ordered focus wins if `engageable` and `weaponHurts` both pass for it.
- **The main scan.** Otherwise it scans `t = 0 .. this.count - 1` and keeps the lexicographic minimum of `(!hurts, rank)`. `rank` is the squared distance, scaled by `ANTI_ARMOR_SOFT_RANK_SQ` for an anti-armour weapon looking at a soft target.
  - **Ties go to the first id met.** The comparison is a strict `<`, and the scan runs in ascending id.
  - **Firepower-killed hulls.** One is skipped when `selectStructureTarget(..., true)` finds an owned hostile structure in reach. That query is asked lazily, at most once, and its answer does not depend on the order.
- **The second scan.** For a `fires_on_civilians` shooter with nothing else in reach, a second scan does the same over side 2.

The per-candidate filter is `engageable` (~8531). In order, it checks:
1. alive, other side, a fighting side;
2. not hors de combat;
3. not garrisoned, carried or underground;
4. side contact at `IDENTIFIED_AT` or above;
5. a domain this weapon can target;
6. `distSqFx(target - eyePoint) <= reachSq(shooter, w)`, and not inside minimum range;
7. LOS (direct fire only), and the beam's smoke test.

Only check 6 depends on where the target stands. A grid that drops targets too far away to pass check 6 changes which candidates are looked at, never what a look decides, which is the same argument as `detection-grid.ts`.

## The three hazards scaling-debts.md names

### 1. Weapon reach past sight

**Exact, if the box is sized by reach rather than sight.** The candidate set is bounded by the weapon's reach, not by sight. A mortar or rocket reaches far past what its crew can see; its targets come from the side's shared contacts. So the box must be `reachTiles(range)`, using the same `range + garrisonBonus + auraRangeBonus` that `reachSq` squares (sim.ts ~7290). The box is the shooter's tile, or its building's tile bounding box for a garrisoned shooter, because `eyePoint` stands the eye on any of the building's tiles. The `+ 1` in `reachTiles` absorbs `distSqFx`'s 1/256-tile rounding, as it does for detection.

**The two edge cases are the same as detection's:**
- a shooter outside the map scans everything;
- on a map where `gridFits` is false (w² + h² ≥ 32768, 128 x 128 first), every shooter scans everything.

**Cost:** measured reach runs to 19-21 tiles (`reachTiles` of the longest weapon in the 300/400 worlds and the versus rosters). On a 48 x 48 map the box of such a weapon covers most of the map. The grid still visits only 38-50% of the candidates the full scan does (table below), because most shooters carry shorter weapons.

The saving comes from the cheap early-outs, not from line of sight. A target the grid skips would have failed check 6 before `losRay` ever ran.

### 2. The engage scratch values left for later readers

**No hazard.** `engageable` writes `engageDSq`, `engageOX` and `engageOY` when it returns true. Every read of them in sim.ts comes straight after that same call:
- lines ~8585 (focus), ~8599 and ~8603 (the main scan), ~8644 and ~8646 (the civilian scan);
- `stepFocus`'s reach test at ~13417.

`selectTarget`'s caller in `stepCombat` (~9099) does not read them: it recomputes `eyePoint` and `dSq` for the chosen target itself. `eyeX` and `eyeY`, also written inside `engageable`, are recomputed the same way. So the set and order of candidates a scan visits cannot leak into anything read after it.

**The order hazard that does exist is ties.** Equal `(hurts, rank)` pairs are common: units on tile centres at equal distances. Today's scan breaks them by ascending id. A grid visits cells in spatial order, so it must break them explicitly: replace `rank < bestDistSq` with `rank < bestDistSq || (rank === bestDistSq && t < best)`, and the same in the civilian scan. That makes the result independent of visiting order, with no sort.

Measured over the 7.8 M compared calls:
- **10,947 ties were met.**
- **Grid order alone disagrees with today's scan on 767 calls.**
- **With the id tie-break, it disagrees on 0.**

### 3. The world changing between shooters inside `stepCombat`

**Exact with overflow and a spawned tail.** A grid built at the top of `stepCombat` is a snapshot of positions, and the scan reads it for each shooter while earlier shooters' fire changes things.
- **Deaths and state changes are harmless.** A killed target stays in its bucket and fails `engageable`'s alive check. Wounds, containment, contact and airborne state are all read live.
- **What could break it** is a target whose position, cell or containment changes mid-combat, or a new id.

A call-graph walk over sim.ts (every `this.method(` reachable from `stepCombat`) finds only these paths to code that writes a unit's position or containment:
- **`spawn`:** `stepBeam -> beamStrike -> applyDamage -> woundCrossings -> fallMan`. A man felled by the beam is spawned as his own entity.
- **`leaveStructure`:** the same path, then `fmCasualty -> beginRescue`. A medic leaves a building to fetch him.
- **`destroy`, then `disembark`:** `fireAt -> swarmDive -> destroy`. A swarm's dive destroys a carrier, and its passengers disembark at new positions.

All three are E6 paths (the Remetz beam and the drone swarm, GH-274), plus the wound system.

**Every free unit keeps its position through `stepCombat`.** So the rules that keep the grid exact are:
- **Overflow = garrisoned, carried, and off the map.** `DetectionGrid.build` overflows garrisoned and off-map targets but buckets a CARRIED one at its carrier's tile, so the slice needs carried units on the overflow list too. A passenger who disembarks, or a medic who leaves a building, was then on the overflow list at the build and is read by every shooter wherever it lands.
- **Ids spawned since the build are scanned as a tail**, `tBuilt .. this.count - 1`.
- **The grid is built at the top of `stepCombat`, not reused from `stepDetection`.** `stepSurfacing` runs between them and moves surfacing units (`surfaceAt` writes their position).

The walk sees only direct `this.method(` calls. The oracle below is what proves the claim, not the walk.

**The prototype's worlds did not exercise these paths.** Over 381,840 `stepCombat` calls on the worlds in "Prototype" below (none fields a beam or a swarm), it counted no living unit that changed cell, no containment flip and no spawn inside `stepCombat`.

## How a tick-for-tick oracle against today's scan proves it

This follows GH-24's detection precedent (`debugDetectionScan`, `detection-grid.test.ts`).

**The debug switch.** `debugTargetScan('grid' | 'all', cellShift?)` keeps today's loop reachable as `'all'`. The equivalence test runs two sims from one seed, one on each, and asserts after every tick:
- `hash()`;
- `curTarget`, both slots' targets, and the event stream.

It runs at the default cell shift and at shift 0 (one-tile cells), where the grid has no slack to hide a wrong bound.

**The worlds:**
- **Random battles:** the 300/400 scaling worlds and versus economy games.
- **Constructed cases, one per rule:**
  - equal-distance ties between two targets, so ids decide;
  - a mortar engaging past its crew's sight on a teammate's contact;
  - a garrisoned shooter, whose box is the building box, plus the `garrison_range_bonus` and aura reach;
  - a shooter off every edge (full scan);
  - a 128 x 128 map (`gridFits` false);
  - a swarm dive killing a loaded carrier, whose passengers must be targetable by the next shooter the same tick;
  - a beam felling a man (a spawned id, the tail);
  - a medic leaving a building mid-combat;
  - the civilian second scan;
  - an ordered focus;
  - a firepower-killed hull with an owned hostile structure in reach.

**The falsification set (one-line mutations, each must turn the test red):**
- drop the tie-break;
- size the box by sight;
- drop carried units from the overflow list;
- drop the tail;
- reuse `stepDetection`'s grid;
- drop the off-map fallback;
- drop the `gridFits` fallback;
- `reachTiles` without its `+ 1`.

**Already observed:** the prototype without the tie-break turned `determinism.test.ts`'s pinned hash red.

## Measurement

**Conditions:**
- Apple M5 Pro, Node 26.13.1, CPU only.
- `npx tsx tools/src/perf/sim-scaling.ts --checkpoints=300,400 --ticks=200 --warmup=20 --map=<map> --select-target`. The `--select-target` flag is added by this PR.
- Three runs per build and map, alternating dev and prototype.
- **Load average 15.6-16.7 (1 min) and 18.8-19.3 (5 min) throughout:** other sessions were running. Read the figures for their ratios, not their absolute size.
- "dev" is origin/dev `ab0fb0bfb`.
- "grid" is the scratch prototype: dev plus a grid built at the top of `stepCombat` and the three rules above.
- The prototype is unoptimised. It builds a JS array of candidates on every call, so a real slice costs less than its column shows.
- The 400 checkpoint has 309 living units at the read.

`selectTarget`, ms per tick (share of the tick), three runs each:

| map | living | dev | grid prototype |
|---|---|---|---|
| beit_sahwan_outskirts (48 x 48) | 300 | 1.73 / 1.48 / 1.37 (49.1-49.6%) | 1.07 / 0.79 / 0.95 (39.0-39.8%) |
| beit_sahwan_outskirts | 309 (400 spawned) | 2.04 / 1.61 / 1.54 (52.9%) | 0.90 / 0.74 / 0.86 (38.4-38.7%) |
| long_crest (96 x 96) | 300 | 1.62 / 1.55 / 1.76 (55.1-55.9%) | 0.96 / 0.94 / 1.02 (43.7-43.8%) |
| long_crest | 309 (400 spawned) | 1.95 / 1.74 / 2.05 (59.4-60.5%) | 1.01 / 1.02 / 1.04 (45.0-45.4%) |

- **`selectTarget` is 91-95% of `stepCombat` on dev.**
- **Calls per tick:** 222 and 244 on beit_sahwan_outskirts, 218 and 247 on long_crest. That is 6.2-8.3 µs a call on dev and 3.0-4.8 µs with the grid.
- **Tick average, dev, without the flag:** 2.80 / 3.08 ms (beit_sahwan_outskirts) and 3.03 / 3.43 ms (long_crest). With the flag, the dev runs read 2.79-3.48 and 2.90-3.85 ms, so the wrapper's own cost is inside this load's noise.
- **Tick average, grid prototype, with the flag:** 2.01-2.69 / 1.91-2.34 ms (beit_sahwan_outskirts) and 2.14-2.33 / 2.23-2.30 ms (long_crest).

The detection pair scan that GH-24 bucketed is now the smaller of the two O(N²) scans. `selectTarget` is the larger one, as scaling-debts.md expected.

## Prototype (scratch, not committed)

The prototype lived in a detached scratch tree. Its `selectTarget` had three modes:
- **compare:** run today's scan, the grid in cell order, and the grid with the id tie-break on every call, return today's answer, and count disagreements;
- **gridonly:** return the grid answer;
- **off:** today's scan.

Compare mode ran over:
- the two scaling worlds at 300/400, 200 ticks each;
- 24 versus economy games: `--economy --seeds=6` on its three default maps, both faction cells;
- 24 placed-force games: tel_marum and wadi_tarfan, `--seeds=6`, the three default cells.

| world | calls | grid in cell order disagrees | grid with id tie-break disagrees | ties met | candidates visited, grid / all |
|---|---|---|---|---|---|
| beit_sahwan_outskirts 300/400 | 103,673 | 158 | 0 | 2,949 | 43.8% |
| long_crest 300/400 | 103,339 | 608 | 0 | 3,967 | 42.7% |
| versus economy, 24 games | 5,693,136 | 0 | 0 | 3,881 | 37.5% |
| versus placed, 24 games | 1,905,571 | 1 | 0 | 150 | 49.7% |

In gridonly mode, `pnpm test:determinism` passed (186 tests): the golden hash holds with the grid selecting. With the tie-break removed it failed on `the pinned hash`.

## Proposed build slice (GH-24 part 2: `selectTarget` reads the grid)

1. **A target grid.** Build a `DetectionGrid` (or a sibling with the same `box`/`cell` API) at the top of `stepCombat`, after `stepSurfacing`. Its overflow list holds garrisoned, CARRIED and off-map targets. Record `tBuilt = this.count`.
2. **`selectTarget` reads it**, with the box being the shooter's tile (or its building's tile box) widened by `reachTiles(reach)`. It iterates the box's cells, then the overflow list, then ids `tBuilt .. this.count - 1`. No per-call allocation.
3. **The id tie-break** in both comparisons. It is order-independent, so cells need not be sorted.
4. **The same fallbacks as detection:** a shooter off the map, and `!gridFits`, scan everything.
5. **`debugTargetScan('grid' | 'all', cellShift?)`** and `target-grid.test.ts`, the tick-for-tick oracle described above, with the falsification set in the commit message.
6. **Gates:**
   - `pnpm test:determinism` three times, and the golden hash does not move;
   - the snapshot witness;
   - sim-guard, and the lead's `sim-guard:approved`;
   - `sim-scaling.ts --select-target` before and after, on both maps, with the conditions stated.

**Expected effect:** `selectTarget` roughly halves at 300 to 400 units. That is about 0.5-1.0 ms off a 2.8-3.4 ms tick under this load, against a 50 ms budget that is not in danger.

**The argument for building it** is headroom for the 300-unit target and for the larger maps of GH-913, not a frame that is failing today. The oracle makes the risk small: the prototype's exactness rules held on every call it was compared on, and the hash test catches the one order hazard found.
