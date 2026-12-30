# Can `selectTarget` read its candidates from the detection grid exactly? (GH-2276, part of GH-24)

Status: design note and measurement. No change under `packages/sim`; the golden hash is untouched.
Written 15 Dec 2026 against origin/dev `ab0fb0bfb`.

## Answer

**Yes, it can be exact, under three rules** (the last two are defensive today: hazard 3):
1. Ties go to the lowest id.
2. Garrisoned, carried and off-map targets go on the overflow list.
3. Ids spawned after the grid was built are scanned as a tail.

**I recommend building it.** Two lines of evidence:
- **Exactness.** A scratch prototype that applied the three rules agreed with today's scan on all 7.8 million calls it was compared on. With the grid doing the selecting, the golden hash held (`pnpm test:determinism`, 186 tests). Without rule 1 the same run turned the pinned hash red.
- **Speed.** At the 300 and 400 checkpoints, `selectTarget` is 49-60% of the tick on both maps, and the unoptimised prototype took about half of it off (the table in "Measurement").

## What `selectTarget` does (sim.ts ~8577)

`selectTarget(shooter, w)` runs once per weapon slot (at most two), on every tick, for each living shooter that `stepCombat`'s ascending-id loop does not skip first. That loop skips pinned, tunnelled, still-setting-up, kamikaze, ambush-cold and firepower-killed shooters.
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

Check 6 is a necessary condition, and it depends only on the shooter's eye and the target's position. Check 7 and a garrisoned shooter's `eyePoint` also read the target's position, but a target that fails check 6 never gets that far. So a grid that drops only targets too far away to pass check 6 changes which candidates are looked at, never what a look decides. This is the same argument as `detection-grid.ts`.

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

`selectTarget`'s caller in `stepCombat` (~9099) does not read them: it recomputes `eyePoint` and `dSq` for the chosen target itself. `eyeX` and `eyeY`, also written inside `engageable`, are recomputed the same way. There is one more scratch value on this path: `weaponHurts` calls `presentedArmor`, which writes `presentedArc` (~8463-8486). Its only reader (~9859, `resolveHit`) comes straight after its own `presentedArmor` call. So the set and order of candidates a scan visits cannot leak into anything read after it.

**The order hazard that does exist is ties.** Equal `(hurts, rank)` pairs are common: units on tile centres at equal distances. Today's scan breaks them by ascending id. A grid visits cells in spatial order, so it must break them explicitly: replace `rank < bestDistSq` with `rank < bestDistSq || (rank === bestDistSq && t < best)`, and the same in the civilian scan. That makes the result independent of visiting order, with no sort.

Measured over the 7.8 M compared calls:
- **10,947 ties were met.**
- **Grid order alone disagrees with today's scan on 767 calls.**
- **With the id tie-break, it disagrees on 0.**

### 3. The world changing between shooters inside `stepCombat`

**Exact with overflow and a spawned tail, both defensive today.** A grid built at the top of `stepCombat` is a snapshot of positions, and the scan reads it for each shooter while earlier shooters' fire changes things.
- **Deaths and state changes are harmless.** A killed target stays in its bucket and fails `engageable`'s alive check. Wounds, containment, contact and airborne state are all read live.
- **A unit dead at the build never comes back.** `spawn` always takes `count++` and never reuses an id.
- **What could break it** is a target whose position, cell or containment changes mid-combat, or a new id.

**Direct fire moves nothing inside `stepCombat`.** `fireAt` only puts a round in the air. Its damage, any structure collapse and any carrier kill happen later, in `stepProjectiles`. The swarm's dive (`swarmDive`) destroys only the swarm itself (`'spent'`), and its round also lands in `stepProjectiles`.

**The beam is the only way in.** A call-graph walk over sim.ts (68 methods reachable from `stepCombat`), checked by sim-guard, finds that every write to a position, a containment field or `count` comes from `stepBeam -> beamStrike -> applyDamage`:
- **The target is a loaded carrier.** `applyDamage(carrier) -> destroy -> disembark` sets riders down at the carrier's tile plus at most half a tile (`snapOpenTile` if that tile is blocked). From a ground carrier, a bail-out can go on through `applyDamage -> woundCrossings -> fallMan -> spawn`.
- **The target is a wounded-capable team.** `woundCrossings -> fallMan -> spawn` spawns a wounded-role body.
- **`destroy` clears dead units' slots, tunnels and seats** (`releaseSlot`, `releaseTunnel`, `releaseSeat`). This changes only units that are already dead or dying, so it is harmless.

**Two paths are unreachable:**
- `fmCasualty -> beginRescue -> leaveStructure` cannot fire: `fmCasualty` skips a garrisoned medic (~6550).
- No path brings a tunnelled unit up inside `stepCombat`. So "alive and not underground at the build" holds for the whole of `stepCombat`.

**With shipped data, none of these fires inside `stepCombat`:**
- The only beam, `aa_remetz`, targets air alone.
- An airborne air carrier it kills takes its riders with it (`takesAll`, no disembark).
- No air type carries wounds.

So the prototype's zero (no unit changed cell, no containment flip, no spawn in 381,840 `stepCombat` calls) is a structural fact, not luck. The rules still cover these paths, because content is data and a ground beam would open them.

**The rules that keep the grid exact:**
- **Overflow = garrisoned, carried, and off the map.** `DetectionGrid.build` overflows garrisoned and off-map targets but buckets a CARRIED one at its carrier's tile. A rider set down by a beam kill was on the overflow list at the build, so every later shooter reads it wherever it lands. A plain set-down moves it at most half a tile, which `reachTiles`' `+ 1` already absorbs. Only a `snapOpenTile` displacement of more than about a tile toward a later shooter at the edge of its reach could miss it otherwise.
- **Ids spawned since the build are scanned as a tail**, `tBuilt .. this.count - 1`. **The tail is defensive and has no red case today.** The only spawn source is `fallMan`, which spawns a wounded-role body, and `horsDeCombat` rejects that in both scans. The slice must pin that fact ("every id spawned inside `stepCombat` is hors de combat") as a test, and either keep the tail as a declared survivor or drop it.
- **The grid is built at the top of `stepCombat`, after `stepSurfacing` and `stepFormationContact`, not reused from `stepDetection`.** `stepSurfacing` brings tunnelled units up, and detection's grid left them out.
- **The shooter's box is computed on every call from its live state.** A rider set down earlier in the loop uses its new position. A carried shooter uses its own `posX`, which `stepTransport` keeps equal to its carrier's.

## How a tick-for-tick oracle against today's scan proves it

This follows GH-24's detection precedent (`debugDetectionScan`, `detection-grid.test.ts`).

**Two oracles, because one is not enough:**
- **Tick for tick.** `debugTargetScan('grid' | 'all', cellShift?)` keeps today's loop reachable as `'all'`. Two sims from one seed, one on each, must agree after every tick on `hash()`, `curTarget` and the event stream. It runs at the default cell shift and at shift 0 (one-tile cells), where the grid has no slack to hide a wrong bound.
- **Per call.** This is the prototype's compare mode as a test-only switch. Every `selectTarget` call runs both scans and asserts they return the same answer. The tick-for-tick check alone is weaker than it looks: no field stores slot 1's choice, and a wrong choice on a slot that is cooling down leaves no trace in the hash.

**Both switches stay off the instance**, in a module WeakMap like `DET_SCAN`. A new Sim field would move the snapshot schema digest every save carries.

**The worlds:**
- **Random battles:** the 300/400 scaling worlds and versus economy games.
- **Constructed cases, one per rule:**
  - equal-distance ties between two targets, so ids decide;
  - a mortar engaging past its crew's sight on a teammate's contact;
  - a garrisoned shooter, whose box is the building box, plus the `garrison_range_bonus` and aura reach;
  - the civilian second scan;
  - an ordered focus;
  - a firepower-killed hull with an owned hostile structure in reach;
  - a unit surfacing in `stepSurfacing` with identified contact (this is what catches reusing detection's grid).

**The falsification set (one-line mutations, each with the case that turns it red):**
- **Drop the tie-break:** the tie case. It is also already red on the pinned hash (observed on the prototype).
- **Size the box by sight:** the mortar case.
- **Reuse `stepDetection`'s grid:** the surfacing case.
- **Drop carried from the overflow list.** This goes red only under one geometry, at cell shift 0:
  - a test-registered beam with `can_target: ["ground"]` kills a loaded ground carrier;
  - the carrier's +half-tile is blocked, so `snapOpenTile` moves the rider more than a tile toward a later-id shooter;
  - that shooter has the rider identified and sits at the edge of its reach.
- **Drop the off-map fallback:** a shooter about 200 tiles off the map, where `distSqFx` wraps (as `detection-grid.test.ts` does). It must carry an indirect weapon with no minimum range, or the negative wrapped distance trips `minRangeBlocks` first.
- **Drop the `gridFits` fallback:** a 128 x 128 map, with the same minimum-range catch.
- **`reachTiles` without its `+ 1`:** a target at the exact reach boundary, at shift 0.
- **Drop the tail:** **no red case exists** (see hazard 3). It is disclosed as a survivor, and the fact it rests on is pinned instead.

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

1. **A target grid.** Build a sibling of `DetectionGrid`, or the same class with a flag, at the top of `stepCombat`. Changing the shared `build` to overflow carried units would keep detection exact but slow it a little. Its overflow list holds garrisoned, CARRIED and off-map targets. Record `tBuilt = this.count`. Keep the grid off the Sim instance (a WeakMap, like `DET_SCAN`), or classify it in `snapshot-schema.ts`.
2. **`selectTarget` reads it**, with the box being the shooter's LIVE tile (or its building's tile box) widened by `reachTiles(reach)`. It iterates the box's cells, then the overflow list, then ids `tBuilt .. this.count - 1`. No per-call allocation: the prototype's per-call array must not ship.
3. **The id tie-break** in both comparisons. It is order-independent, so cells need not be sorted.
4. **The same fallbacks as detection:** a shooter off the map, and `!gridFits`, scan everything.
5. **`debugTargetScan('grid' | 'all', cellShift?)`, the per-call compare switch, and `target-grid.test.ts`:** both oracles described above, with the falsification set and its one disclosed survivor (the tail) in the commit message.
6. **Gates:**
   - `pnpm test:determinism` three times, and the golden hash does not move;
   - the snapshot witness;
   - sim-guard, and the lead's `sim-guard:approved`;
   - `sim-scaling.ts --select-target` before and after, on both maps, with the conditions stated.

**Expected effect:** `selectTarget` roughly halves at 300 to 400 units. That is about 0.5-1.0 ms off a 2.8-3.4 ms tick under this load, against a 50 ms budget that is not in danger.

**The argument for building it** is headroom for the 300-unit target and for the larger maps of GH-913, not a frame that is failing today. The oracle makes the risk small: the prototype's exactness rules held on every call it was compared on, and the hash test catches the one order hazard found.

**Sim-guard read this note** (review only, 15 Dec 2026). It agreed, with corrections, all made above:
- the path list in hazard 3: the swarm does not kill a carrier inside `stepCombat`, and the medic path is unreachable;
- the tail and carried overflow are defensive, with their red cases or their survivor stated;
- the per-call oracle;
- keeping the grid off the instance;
- `presentedArc`.
