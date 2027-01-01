# Known scaling debts: full record

Moved verbatim from `CLAUDE.md` (origin/main `f946bb16`, 2026-10-25) when that file was slimmed to its rules.
The rules distilled from these passages stay in `CLAUDE.md`; this file keeps the measurements, history,
reasoning and superseded statements behind them, unedited. Nothing here has been pruned yet.

<!-- CLAUDE.md lines 2237-2339, section "Known scaling debts" -->

## Known scaling debts

- **`roster.surviving_units` is CUMULATIVE since the motivation-layer branch, and it
  grows every mission.** `checkEnd` used to rebuild the roster from `playerIds` alone, so
  a pool entry no placement fielded was silently deleted; it now writes the fielded
  survivors and then appends every unfielded pool entry unchanged (spec §4.7). The
  consequence nobody asked for is arithmetic: a mission's survivors include units that
  were never in the pool -- every `starting_force` placement without `from_ledger` spawns
  fresh, and whatever lives writes a NEW entry -- so the pool APPENDS rather than
  replaces, and a replay appended again until roster rule R-2 (below). Measured in
  `pnpm playtest`: the Beit
  Sahwan chain's final roster went **10 -> 23** and Umm Zeitoun's **12 -> 26** (re-measured
  2026-09-11: 23 and 26 stand, with `beit_sahwan_1_recon` already at 17). Nothing in the
  sim scans the roster per tick, so this is not a tick cost -- it is a SAVE that grew
  without bound and a deploy panel that would have named a force three times the size of
  the one on the map. The panel is fixed (`broughtFor` scopes to this mission's own
  `from_ledger` draws and prints the rest as one `N in reserve` line). **The roster is
  capped now, and a replay no longer appends -- both in the APP's victory write
  (`applyRosterCarryover`, `packages/app/src/roster-carryover.ts`), not in `checkEnd`,
  which still only appends the unfielded pool as described above.** `ROSTER_CAP = 150`
  (WP-G-E2, `roster-cap.ts`, about 5x the ladder maximum `pnpm playtest` measures) stands
  the overflow down to `roster.reserve` in a fixed order (veterancy, then `missions`,
  then `kills`, newest place first) and deletes nothing. Roster rule R-2 (the lead, 7 Oct
  2026, GH-417; `isReplayed`): every fresh body is stamped `enlisted` with the mission
  that brought it home, and winning that mission again replaces the earlier bodies it
  enlisted that were not fielded this time and have served nowhere else
  (`missions <= 1`), in the roster and in `roster.reserve`. A veteran who fought in
  another mission stays, as does anything another mission enlisted; a defeat writes
  nothing, so it replaces nothing. A save from before R-2 carries no `enlisted` stamp,
  so its earlier duplicates stay until they fall or the cap stands them down.
- Detection is O(N²) pairs per tick. **The "~150 units" figure this line used to
  carry was a guess and it was wrong by an order of magnitude** — measured
  2026-08-30 (`docs/PERFORMANCE.md`, "Sim tick cost"), the 300-unit GDD target
  runs at **2.08 ms, 4.2% of the 50 ms budget**, and the budget is not crossed
  until ~1,700–2,100 living units. Nothing needs staggering today.
  Two corrections worth carrying when it eventually does. **`selectTarget`
  (`sim.ts:2603`) is a SECOND O(N²) scan** — every living shooter scans every
  entity for every weapon slot, every tick — and together with `stepDetection`
  it owns 85–95% of tick cost at every checkpoint. Those two are the targets,
  not the trail scan below. And **every per-tick scan bounds on `this.count`,
  the LIFETIME spawn count, never decremented** — so a freshly-spawned
  2,100-unit world costs 58 ms where the same `this.count` battle-worn costs
  39 ms. Attrition makes the sim faster, and a long mission with heavy churn
  keeps paying for units that died an hour ago.
- **GH-24 (8 Dec 2026): detection's pair scan is bucketed.** `stepDetection` reads
  its targets from a uniform grid over tiles (`packages/sim/src/detection-grid.ts`,
  4-tile cells), so an observer looks only at targets within `ceil(sight) + 1`
  tiles of any tile its eye can stand on. It is EXACT, not a rotating subset: the
  observer loop stays outermost in ascending id (contact accrual rounds per step
  and `bestObserver` keeps the first highest p), garrisoned and off-map targets go
  on an overflow list every observer reads, a garrisoned observer's box is its
  building's tile box, an observer off the map keeps the full scan, and so does
  every observer on a map where `w^2 + h^2 >= 32768` (`gridFits`; 128 x 128 is the
  first square one): `distSqFx` floors `dx >> 8`, and two units a 256th of a tile
  inside opposite corners of a 128 map wrap it to -2^31, which the old loop reads
  as point-blank (found in the sim-guard review; latent, no shipped map is that
  big, but the grid must not change it). The golden hash did not move.
  `detection-grid.test.ts` runs the grid against `debugDetectionScan('all')`, the
  old loop, tick for tick, on random battles and on constructed sight-boundary
  pairs (window eyes, the outpost sight bonus, the `distSqFx` rounding sliver, the
  128 corner wrap, units off every edge, an observer 200 tiles off the map);
  thirteen one-line mutations of the partition each turn it red. Measured with
  `npx tsx tools/src/perf/sim-scaling.ts --checkpoints=300,400 --ticks=200
  --warmup=20` (Apple M5 Pro, Node 26.13.1, CPU only, load average ~7, three runs
  each, before = origin/dev 46e90e267): on `beit_sahwan_outskirts` the detection
  pair scan went 0.97-1.01 -> 0.45 ms at 300 living and 1.12-1.15 -> 0.40-0.46 ms
  at 400 spawned (309 living at the read), and the whole tick 2.10-2.17 -> 1.58-1.60 ms
  and 2.42-2.52 -> 1.67-1.85 ms; `long_crest` (96x96) reads the same shape. About
  0.15 ms of each detection saving is the hoisted per-observer terms and the
  dropped per-pair result object, the rest is the grid. **`selectTarget` is NOT
  bucketed**: its candidates are identified contacts at weapon reach (mortars
  reach far past sight), it leaves `engageDSq`/`engageOX`/`engageOY` scratch
  behind for later readers, and stepCombat changes the world between one
  shooter's scan and the next (kills, dives), so a grid built once a tick is not
  obviously exact for it; that needs its own slice and its own oracle. It is now the
  larger of the two O(N²) scans. **GH-2276 (15 Dec 2026) answered it**:
  `docs/superpowers/specs/2026-12-15-select-target-grid-note.md`. A grid built at the top of `stepCombat` is exact
  under three rules: ties to the lowest id (grid order alone disagreed on 767 of 7.8 M compared calls), carried targets
  on the overflow list with garrisoned and off-map ones, and ids spawned since the build scanned as a tail (only the
  beam's `applyDamage` can spawn or move a unit inside `stepCombat`, and with shipped data it never does: the last two
  rules are defensive). `selectTarget` is 49-60%
  of the tick at 300/400 (`sim-scaling.ts --select-target`, M5 Pro, load ~16), and the prototype roughly halved it.
  The note proposes the build slice and its oracle.
- Rigged mesh units cap out around **420-460** of the same infantry type, measured
  against a real export on a real `WebGLRenderer` with hardware acceleration
  confirmed, across repeated runs. That ceiling is FIGURES of one type on a bare
  renderer, not the game's frame: the shipped roster at 300 units, lit chain,
  `high`, reads 21.8-23.2 ms submit p95 and 33.4-35.8 ms synced on the M3 Pro
  (`docs/PERFORMANCE.md`, R1, 2026-11-19), over the 16.7 ms frame. The bottleneck is **draw-call submission**
  (74-84% of `renderer.render()`), NOT `AnimationMixer` update and NOT
  bone-matrix computation — which matters, because it means vertex count is
  comparatively cheap (the rifle went 144 → 612 verts for zero new draw calls)
  and the remedy is fewer submissions rather than simpler geometry. `SkinnedMesh`
  does **not** instance in three.js: `InstancedMesh` and skinning do not compose,
  so N units is N × (meshes per team) draw calls. The known remedy for pushing
  past the ceiling is a vertex animation texture — bake clips into a texture,
  drop runtime skinning, use `InstancedMesh` with a per-instance time offset;
  VRAM cost is small (~22-130 MB against the existing 584 MB sprite budget).
  **Unresolved before VAT could ship:** R0's "no band crawl" result was measured
  against continuous real-time skinning, not against VAT's baked-and-lerped
  normals, and the toon ramp is indexed BY NORMAL — so that finding needs
  re-verifying, not assuming. Harness: `tools/src/perf/three-units.ts`.
  **Re-measured 2026-08-30 against this branch's HEAD** (three.js now the
  default renderer; vehicle/building meshes, rigged infantry, and continuous
  vehicle dust/exhaust FX all draw) — see `docs/PERFORMANCE.md`, which is now
  the durable home for this evidence (the prior report lived only in a
  gitignored `.superpowers/` file, unreachable outside the session that
  produced it — `docs/superpowers/specs/2026-08-29-phase-d-todo.md` item #11).
  Same stand-in harness, real hardware GPU confirmed via
  `WEBGL_debug_renderer_info` (headless Chromium defaults to software
  SwiftShader rendering and must be launched with explicit ANGLE/Metal args to
  avoid it — a confound that cost one full mismeasurement while producing this
  note, recorded in the doc as a worked example of "state capture conditions
  with every number"), reproduced across two runs: the render budget is
  crossed around **~1,150 figures**, not lower than 420-460 — the original
  figure holds, with more margin than previously recorded, not less. (That
  run's billboard-vs-mesh comparison -- a quarter of a mixed roster swapped to
  meshes, +~1 ms p95 at 320 -- is history: since WP-A3.3 the harness loads
  every roster type's GLB, and that all-mesh curve read render p95 30.0 ms at
  266 living / 39.7 ms at 320 on ANGLE/Metal M3 Pro on 4 Oct, and 21.8-23.2 /
  27.2-29.6 ms at 267 / 324 when re-read on 19 Nov (R1, `docs/PERFORMANCE.md`).
  CI now gates the 300-unit draw-call census, 12.35 calls a living unit on
  `high` (`pnpm perf:census`, `tools/src/perf/draw-census.ts`): submissions,
  the measured bottleneck, counted identically on SwiftShader and Metal.)
- **The flow-field pool is bounded, since 2026-09-15** (group formations,
  `MAX_FLOW_FIELDS = 128`, `sim.ts`): `fieldFor` reuses the least-recently-issued
  field no living unit still follows once the pool is full, with a same-tick
  guard (`evictableField`) so a field created earlier in the current tick can
  never be evicted out from under the order that just created it — without it,
  a mixed-domain order (air before ground in one command) could recompute the
  ground unit's own just-issued field for the air goal before it was stamped
  into anyone's `fieldRef`. `fields` never shrinks, so a same-tick spike that
  pushes the pool past the cap is a permanent watermark, not a transient one.
  The compute heap is shared module-wide rather than per-field: on a 48×48 map
  (2304 cells) a `FlowField` instance fell from 158,976 B (dirs + cost + its
  own 8×4 B/cell heap arrays) to 11,520 B (dirs + cost only), with the 147,456 B
  scratch heap allocated once and reused by every field's `compute` call — so
  the pool at its cap costs ~1.41 MiB (128 × 11,520 B) plus that one-time
  ~144 KiB — arithmetically, 128 × the OLD 158,976 B per-field size (each
  carrying its own heap) would have been ~19.4 MiB for the same 128 distinct
  goals, unbounded and still growing.
  A group order costs at most one field per unit ordered — measured on
  `tel_marum_2_foothold`'s 9-unit force ordered into the open basin,
  `sim.flowFieldCount` went 0 → 9 (`tools/src/formation_walk.test.ts`). The 128
  cap is a FLOOR, not a hard ceiling: `packages/sim/src/sim.test.ts`'s
  `flow-field cache` tests pin that the pool may still exceed it when every
  field is live, or when the only unreferenced fields were issued this tick.
  **Measured (GH-2378, 15 Dec 2026), a measurement, not a rule: two shipped missions reach the cap, and
  none goes past it.**
  - **The tool.** `npx tsx src/backtest/flowfield-peak.ts --seed=<n>` (run in `tools/`) runs `playtest.ts`
    as a plan-sweep seed child, with a per-tick tap on `sim.flowFieldCount`: the winning plans down
    their chained ledgers at the standard posture, 69 runs a seed, covering 48 of the 49 shipped
    missions. The tutorial has no winning plan there.
  - **What it read, on seeds 424242, 1 and 2:**

  | mission | peak (of 128) | plan | seed | first tick |
  |---|---|---|---|---|
  | `bir_tarsha_4_clearance` | 128 on all three seeds | the plan | 424242 | 2741 (137 s); 3001 and 2901 on seeds 1 and 2 |
  | `wadi_halam_2_laager` | 128 on 424242; 125 and 124 | the plan | 424242 | 7201 (360 s) |
  | `bir_tarsha_3_clearance` | 93 | the plan | 1 | 6401 (320 s) |
  | `umm_zeitoun_4_clearance` | 89 | forward camp | 1 | 6001 (300 s) |
  | `jurf_nadi_4_subterranean` | 84 | the plan | 1 | 4001 (200 s) |
  | `wadi_halam_5_depot` | 83 | bought | 2 | 6201 (310 s) |
  | `beit_sahwan_4_subterranean` | 83 | bought | 1 | 3201 (160 s) |

  - **The rest.** Every other mission peaks at 78 or below; the lowest is `qasr_liwan_1_recon`, at 9.
  - **What a 128 means.** Because `fields` never shrinks, the peak is also the last tick's count, and a
    growth past the cap, even inside one tick, would show in that tick's sample. A run at exactly 128
    filled the pool and never grew past it: any later miss was served by reuse (`evictableField`).
  - **Unmeasured.** None of these were run (the postures are read below, GH-2432):
    - the passive controls;
    - the max-tier and bought-track replays;
    - the relief-join runs and the challenge plans (a seed child at its defaults skips them);
    - a human player's orders, which a scripted plan does not bound.
  **What a full pool does (GH-2432, 16 Dec 2026), a measurement, not a rule: at the cap, no keyed goal was
  evicted.**
  - **The tool.** The same tool, with `--posture=easier|standard|harder` and
    `--evictions=bir_tarsha_4_clearance,wadi_halam_2_laager` (both off by default; without them the output
    is byte for byte 2419's). It wraps the private `evictableField` and `fieldFor` on `Sim.prototype` from
    outside (`flowfield-pool-watch.ts`, restored after the run). A slot `evictableField` hands back either
    still held a goal (an EVICTION) or had been unkeyed by `recomputeFields` after a terrain change (an
    UNKEYED REUSE, nothing lost). `evictableField` never takes a field a living unit follows, so an
    eviction drops a KEYED goal: a cached field nothing follows, recomputed if it is asked for again. A
    later request for an evicted goal is a REBUILD.
  - **The two missions,** on all three postures and seeds 424242, 1 and 2 (18 runs):

  | mission | posture | peak | ticks at the cap (over it) | evictions | unkeyed reuses |
  |---|---|---|---|---|---|
  | `bir_tarsha_4_clearance` | easier | 128 on all three seeds | 712-864 (0) | 0 | 23-37 |
  | `bir_tarsha_4_clearance` | standard | 128 on all three seeds | 660-796 (0) | 0 | 22-37 |
  | `bir_tarsha_4_clearance` | harder | 128 on all three seeds | 712-1385 (0) | 0 | 36-57 |
  | `wadi_halam_2_laager` | easier | 128 (424242); 122, 127 | 1356 on 424242, 0 on the others (0) | 0 | 0-8 |
  | `wadi_halam_2_laager` | standard | 128 (424242); 125, 124 | 1466 on 424242, 0 on the others (0) | 0 | 0-1 |
  | `wadi_halam_2_laager` | harder | 128 (424242); 125, 124 | 1466 on 424242, 0 on the others (0) | 0 | 0-1 |

  - **What it shows.** A full pool sat at the cap for up to 1,466 ticks (73 s) and never went over it, on
    any posture. Every slot it took had already lost its goal to a terrain change (`recomputeFields`: a
    structure added, removed or collapsed; which one here was not read). `evictableField` picks the
    least-recently-issued unfollowed slot, and an unkeyed slot keeps the issue tick it had. Nothing
    guarantees that slot is the oldest: a field still followed at the terrain change stays keyed, and once
    its unit takes a new order it can be older than every unkeyed slot, and is evicted first. In these runs
    every reuse found an unkeyed slot older than any unfollowed keyed one. No keyed goal was evicted, so
    nothing was rebuilt, and there is no rebuild delay to read. The counter was watched red on a constructed world
    (`flowfield-pool-watch.test.ts`): one jeep ordered to a new tile a tick evicts 12 goals past 128, and
    re-ordering the first is a rebuild 12 ticks on.
  - **No other mission can evict.** Eviction needs a full pool. On every posture and seed read, no other
    mission reached 120 (every row of 120 or more is one of these two).
  - **"A floor, not a ceiling" still holds as the code's rule, untouched.** The pool may still pass 128
    when every field is live, or when the only unreferenced fields were issued this tick
    (`sim.test.ts`'s `flow-field cache` tests). In shipped play, on these readings, it never did: no
    tick over the cap in any run. The cap is unchanged.
  - **Still unmeasured:** a full pool with no unkeyed slots left (the first real eviction, and its
    rebuild), the replays and challenge plans above, and a human player's orders.
- **A flow field is cheaper to make and to keep right, since GH-913 (L1, L2).** Both are EXACT: no pin moved.
  - **L1, the compute.** `FlowField.compute` runs on a bucket ring (Dial's algorithm) instead of a binary heap.
    The old heap broke cost ties by tile index and `dirs` kept the first parent to reach a tile's final cost,
    so the bucket version states that tie where it happens (`compute`, the `nc === cn` branch).
    `tools/src/flowfield_exact.test.ts` holds the live code to a frozen copy of the heap
    (`tools/src/flowfield_oracle.ts`, never edit it) on every shipped map, 80x80 stretches and random
    terrain. `pnpm perf:flowfield` reads 2.2x to 3.1x at 80x80.
  - **L2, the upkeep.** `addStructure`, `removeStructure` and a collapse no longer recompute every followed
    field: `FlowField.repair` fixes only what the flipped tiles changed (a closing re-seeds the tiles whose
    every route ran through it, an opening relaxes outward while costs fall) and re-derives `dirs` from the
    finished costs. It gives up and calls `compute` when the goal is involved or more than a quarter of the
    map would be touched. `tools/src/flowfield_repair.test.ts` compares every cached field with the oracle
    after every op. `setBlocked`, `setBoulder` and `setElevation` still recompute in full (map load, no
    fields yet). The rules a change will get wrong: `dirs` is a function of the finished costs
    (lowest-cost, then lowest-index parent), so a repair has to re-derive it for every neighbour of a
    changed cost; an op that begins inside another op falls back to a full recompute (`flipClash`);
    and the repair's scratch (about 30 bytes a cell) is allocated on the first repair, not at boot.

<!-- CLAUDE.md lines 2486-2492, section "Known scaling debts" -->

- The trail-detection scan is O(routes × living units × sight²) per tick
  (`trailStrengthFor`), on top of detection's existing O(N²) — and `markerSeeingRoute`
  is the same shape again for `mark_tunnel` carriers, though it stops scanning a
  route once identified. At the largest authored
  mission (65 units) that is ~10⁵ extra array probes a tick.
  `drawTrail` was O(width × height × routes) at 5 Hz until GH-3329 (28 Dec 2026): a redraw now walks only the tiles the routes run
  under, listed once a battlefield (`trailTilesOf`; figures in `docs/PERFORMANCE.md`, "The tunnel spoil marks").
  **Measured (GH-2377, 15 Dec 2026), a measurement, not a rule.** `npx tsx src/perf/tunnel-scan-cost.ts`
  (run in `tools/`) wraps both scans on the Sim instance from outside, with no sim edit.
  - **The world.** `three-units.ts`'s: `beit_sahwan_outskirts` with its 4 authored routes, the sandbox
    roster (`recon_drone` carries `mark_tunnel`) and seed 20260827. Each run is 20 warmup plus 200
    timed ticks, over 3 replicates; the wrapped and bare runs end on the same hash.
  - **Two worlds, because the trail scan has two costs.**
    - **none** is the map as shipped. Three routes are `pre_dug` and nothing digs the fourth, so the
      trail grid is empty and every call takes the no-spoil skip: the window probe alone.
    - **spoil** is a fixture and the upper bound on spoil, not on placement (the force is parked in rings; a spread force puts other route tiles in its windows). Every tile under every route (44 tiles) is written to
      `TRAIL_MAX` before each tick, as if every route had just been dug its whole length. Each unit then
      pays a Set lookup and a line-of-sight ray per route tile in its window.
  - **The machine.** An Apple M5 Pro (18 cores), Node 26, CPU only, at load average 4.5-9.3 (1 min).
    Quote the shares, not the microseconds.

  | world | living at start | tick mean | trail scan mean / p95 | trail share | marker scan mean / p95 | marker share |
  |---|---|---|---|---|---|---|
  | none | 65 | 0.15-0.16 ms | 57-64 / 64-84 µs | 37-41% | 14-17 / 22-39 µs | 9-10% |
  | none | 152 | 0.51-0.55 ms | 106-117 / 135-167 µs | 20-23% | 15-22 / 22-43 µs | 3-4% |
  | none | 299 | 1.60-1.73 ms | 205-212 / 258-280 µs | 12-13% | 25-34 / 38-48 µs | 1.5-2.0% |
  | spoil | 65 | 0.25-0.44 ms | 170-244 / 201-328 µs | 65-66% | 13-29 / 17-47 µs | 5-8% |
  | spoil | 152 | 0.74-0.95 ms | 350-408 / 475-602 µs | 46-47% | 21-30 / 34-48 µs | 3% |
  | spoil | 299 | 2.11-2.31 ms | 725-811 / 960-1083 µs | 34% | 33-41 / 41-59 µs | 1.6-1.7% |

  - **Against the budget.** At 300 the trail scan is about 0.4% of the 50 ms budget with no spoil, and
    about 1.5-1.6% with every route fresh. The marker scan is under 0.1%.
  - **Against the tick.** The trail scan grows about linearly with the force, one sight-square window
    per living unit of the side per route reaching it. Its share of the tick falls as the force grows,
    because detection's O(N²) grows faster. With spoil it is still a third of the tick at 300.
  - **One side only.** The split is by side, every tick: KDF's `recon_drone` sees all 4 routes, so KDF
    never reaches the trail scan, and Sarim trail-scans all 4. That is the "4 calls a tick" in the
    output. A mission where neither side holds a carrier near a route about doubles the trail cost.
  - **Unmeasured:** more routes (cost is linear in routes; `sim-scaling.ts --stress-routes` pads to 16),
    and a force spread over the map rather than parked in rings.

<!-- GH-2766 (19 Dec 2026), the bigger-maps spike (GH-161) -->

- **A 64x64 map at 300 units: the sim and the draw calls, measured (GH-2766, 19-20 Dec 2026), a measurement, not a
  rule.**
  - **Go or no-go, for the lead: GO for the sim at 64x64, on one condition.** The steady tick grows by 0-11%.
    Building a flow field grows by 1.6-1.7x, against 1.78x the tiles. That shows in the tick after a big group
    order. A 240-unit box-select move's order tick read 20 ms on 48x48 and 28 ms on 64x64 at quiet load, and up to
    25 and 34 ms under load.
    - A goal for every unit is the upper bound: 20 and 31 ms quiet, and up to 43 ms at 64x64 across six runs. That
      is 87% of the 50 ms budget, in one tick, on an M5 Pro.
    - The same order already costs half the budget at 48x48, so this is today's debt made about 1.4x larger, not a
      new one.
    - **The condition:** before 300-unit 64x64 missions ship, one order's field builds want spreading over ticks,
      or sharing between the slots of one order. **Met by GH-2779 (spread):** a group order's slot fields are built
      under `FIELD_BUILD_BUDGET_CELLS` a tick, half to each side, and the rest are queued. See "The field-build
      budget" in `sim-and-orders.md` (the spike's 64x64 group order: 12.53 ms at the first budget, since doubled, against 28.06 ms
      with the spreading off). Many single orders in one
      tick (the spike's `scatter` scene) are spread the same way since 31 Dec 2026: the unit stands until its field is built.
      **Two player orders are one order a unit inside the sim (read 23 Dec 2026, 7aca68e7f, when the budget saw neither; since 31 Dec
      a patrol's fields are spread and its legs share their slot searches, GH-3484: 300 units read 42 ms on 96x96):** a patrol (`stepPatrolStance` gives each member its own single move in one tick: a field a unit and a one-unit slot
      search) and a garrison or demolish walk (`snapReachableTile` builds a scratch field from each unit's own tile, never cached).
      On a 96x96 map a patrol order crosses 20 ms at about 50 units (40 units: 17.9 ms, 51: 21.1 ms) and a garrison at about 40
      infantry (19: 9.5 ms; 40: 22.2 ms); on 48x48 a 54-unit patrol is 8.1 ms. No game played for the read reached that: the
      largest side was 40 units in 24 economy rooms and 25 in 70 mission runs. Nobody outside the sim sends an order a unit: the app
      sends one command with all the ids, the computer player group orders, and missions at most 11 uncharged builds a tick. A busy
      M5 Pro, medians of five worlds. If armies grow toward 300 the garrison and demolish walks are what is left.
    - **The renderer is not the obstacle.** The empty scene draws 26 more calls (131 -> 157): 12 because the ground
      and scatter chunk above 48x48, and 14 for the props the mirror added. A unit costs no more than it did. One
      frame at 300 units read 1,048 and 1,058 calls. A 64x64 map in the CI census would need its own empty-scene
      ceiling (145 today).
  - **The map.** It is never shipped. `tools/src/perf/map64-spike-map.ts` builds it in memory from `three-units.ts`'s
    `MAP_ID` (`beit_sahwan_outskirts`) by mirror extension.
    - The base stands whole at (0,0), and the 16 new rows and columns are its last 16 reflected about its edge.
    - The terrain mix holds: 96 of 2,304 tiles blocked (4.2%), against 165 of 4,096 (4.0%).
    - It has 7 -> 14 structures; a house cut by the seam reflects into one wider house.
    - It keeps the base's 4 tunnel routes, unmoved.
    - Both forces spawn around the centre, at the same offsets on both maps (`computeAnchors`). On 64x64 that is
      inside the base's own quarter.
    - Nothing in `data/maps/` changed.
  - **The tool.** `npx tsx src/perf/map64-spike.ts --target=300 --runs=5 --ticks=100 --warmup=5`, run in `tools/`.
    - It uses `three-units.ts`'s roster, spawner, anchors and seed on both maps, with the map's tunnels registered as
      `sim-scaling.ts` does.
    - Every world is fresh: spawn 300, 5 warmup ticks, the orders, one order tick, then 100 timed ticks.
    - It runs one discarded warm world per row, then the two maps' 5 runs interleaved ABBA. The table gives medians.
    - It prints the capture conditions first. It then refuses, with exit 1 and no table, unless the spike world
      parses to 64x64 and the base world to 48x48. This is the red-first acceptance, falsified in the commits by
      shrinking `SPIKE_SIZE` to 48 and running it.
  - **The scenes.**
    - **parked**: no orders.
    - **converge**: every ground unit to one point, `exact`. That is a field a domain.
    - **group**: each side's ground units, one plain move each: KDF to 80% of the width, Sarim to 20%. Slots give
      each unit a goal of its own, so it is about a field a unit. This is a box-select and a right-click.
    - **scatter**: a goal a unit, spread over the open tiles. It is the order tick's upper bound.
  - **The machine.** Apple M5 Pro (18 cores), Node 26.13.1, CPU only.
    - The code is commit f67ac2c44; the only uncommitted change was this note.
    - Load average was 2.9-3.1 at 1 min, from other sessions on the same machine.
    - Two runs; where they differ, a cell gives both. "Builds" counts `FlowField.compute` calls, in the order tick
      alone, and over the order tick plus the 100 ticks after.

  | scene | map | living | order tick ms | builds in it | its build ms | tick avg / p95 / max ms | builds, all ticks | µs a build | pool (fields) | pool KiB |
  |---|---|---|---|---|---|---|---|---|---|---|
  | parked | 48x48 | 302 | 2.16 | 0 | 0 | 1.83-1.84 / 2.21-2.22 / 2.34 | 5 | 64-65 | 19 | 214 |
  | parked | 64x64 | 300 | 2.15 | 2 | 0.21 | 1.96-1.97 / 2.18-2.19 / 2.68-2.71 | 2 | 105-106 | 15 | 300 |
  | converge | 48x48 | 302 | 4.16 | 1 | 0.07 | 2.86 / 4.06-4.11 / 4.18-4.23 | 8 | 62-63 | 22 | 248 |
  | converge | 64x64 | 300 | 4.12-4.15 | 3 | 0.33 | 2.64-2.66 / 3.07-3.15 / 3.88-3.91 | 5 | 106-107 | 18 | 360 |
  | group | 48x48 | 302 | 19.9-20.2 | 235 | 15.2-15.4 | 3.16-3.17 / 4.37-4.39 / 4.50 | 251 | 65 | 242 | 2,723 |
  | group | 64x64 | 300 | 27.7 | 211 | 22.8-22.9 | 3.40-3.41 / 4.44-4.47 / 8.99-9.11 | 227 | 108-109 | 219 | 4,380 |
  | scatter | 48x48 | 302 | 20.3-20.4 | 243 | 15.7 | 2.91-2.94 / 4.31-4.38 / 4.57-4.60 | 253 | 64-65 | 251 | 2,824 |
  | scatter | 64x64 | 300 | 31.1-31.3 | 244 | 26.9-27.1 | 3.01 / 4.19-4.20 / 14.39-14.42 | 253 | 110-111 | 250 | 5,000 |

  - **The steady tick grows a little.** The force spawns in the same place on both maps, so this measures the map's
    size and not a spread force.
    - Parked goes 1.83 -> 1.97 ms (+7%), and after a group move 3.16 -> 3.41 ms (+8%).
    - Converging it reads 2.86 -> 2.65 ms, lower; why was not looked into.
    - Four earlier runs at load 8.6-10.5 read the same shape: +6-11% parked and after a group move.
  - **A field build grows with the tiles.** It costs 62-65 µs on 48x48 and 105-111 µs on 64x64, so 1.6-1.7x for
    1.78x the tiles (`FlowField.compute` is Dial's algorithm over every tile, GH-913 L1).
    - A field holds 5 bytes a tile: 11.25 KiB at 48x48 and 20 KiB at 64x64.
  - **The order tick is where it shows.** In the order tick, a 240-unit group order builds 211-235 fields and a goal
    a unit builds 243-244, and the builds are three quarters or more of that tick.
    - Four earlier runs on this machine, at load 8.6-10.5 (commits d71e9a586 and f8695170f, the same sim), read:
      - scatter, all four: 24-27 ms on 48x48 and 37.5-43.3 ms on 64x64;
      - group, the two that had the scene: 23.4-24.9 ms and 33.4-34.4 ms.
    - The run-to-run spread is wider than load alone explains. The slowest scatter readings were not taken at the
      highest load, so quote the range.
    - The ratio between the maps holds at 1.4-1.6 in every run.
  - **The pool passes the 128 cap and stays there.** A field issued this tick is never evicted, so one big order
    pushes the pool to 219-251 fields.
    - `fields` never shrinks, so that is the permanent watermark: about 2.7 MiB on 48x48 and 4.3-4.9 MiB on 64x64.
    - That is memory, not time: a later order reuses those fields.
  - **The 64x64 max ticks (9-11 ms after a group move, 14-17 ms after a scatter) are not in the builds columns.**
    - A diagnostic run of the scatter scene (not committed) put its max at the 14th tick after the order:
      `recomputeFields` took 17.7 ms inside `stepDemolition`. A structure changed while 250 fields were live, and
      the followed fields were REPAIRED (`FlowField.repair`, GH-913 L2), not built. The 64x64 scatter's build count
      equals 48x48's.
    - The 48x48 world had no tick over 8 ms after the order tick in the same diagnostic.
    - Whether the group scene's max has the same cause was not checked. Neither was the like-for-like size scaling
      of a repair. (The sizes were compared since: GH-3327, next.)
  - **A building falling, on both sizes (GH-3327, 30 Dec 2026), a measurement, not a rule.**
    - **No fix slice is worth filing yet:** the worst step read was 26 ms of the 50 ms budget, and 64x64 was no worse
      than 48x48.
    - **The scene.** `npx tsx src/perf/collapse-stall.ts --runs=9`, in `tools/`. The spike's two maps, roster and
      orders at 300 units: 5 warmup ticks, the order, 10 ticks. The timed step is then `debugDestroyStructure` on one
      standing structure plus one tick, for each structure in turn (7 on 48x48, 14 on 64x64). The quiet step is the
      same tick with nothing removed. Each cell below spans two runs of 9 passes.

| map | order | routes held | quiet step ms | step ms, median structure | step ms, worst structure | routes repaired | full rebuilds, worst | repair ms, worst | tiles flipped, max |
|---|---|---|---|---|---|---|---|---|---|
| 48x48 | scatter | 251 | 9.8-10.8 | 16.4-17.8 | 20.5-24.1 | 225 | 3 | 10.2-10.7 | 20 |
| 48x48 | group | 242 | 10.1-10.3 | 15.9-17.6 | 25.3-26.4 | 216 | 19 | 14.4-14.9 | 20 |
| 64x64 | scatter | 250 | 9.7-10.0 | 15.3-16.9 | 23.5-25.6 | 228 | 2 | 15.1-15.4 | 20 |
| 64x64 | group | 219 | 9.5-11.2 | 14.1-17.8 | 18.7-25.9 | 196 | 2 | 8.9-11.3 | 20 |

    - A fall added up to about 16 ms to the step. Every followed route that the change touches is repaired in that one
      step.
    - The building's size matters more than the map's. The three 64x64 buildings that opened 3-4 tiles cost about a
      quiet step, with under 1.2 ms of repair.
    - The counts were the same in both runs, and the bare and wrapped readings ended on the same state hash.
    - **Not measured:** two buildings falling in one step (each fall runs its own repair, so the repair part should
      add up); a slower machine (at half this one's speed the worst step would be about the whole budget); drawing.
    - A step over 16.7 ms is longer than one frame at 60 fps: 26 of the 42 falls (7 and 14 buildings, two orders)
      were in one run, and 12 in the other.
    - **The machine.** A cloud container: Intel Xeon at 2.60 GHz, 4 cores, Node 22.23.5, CPU only. Load average at
      1 min was 0.7 at the start of each run and 1.0 at the end. Commit de8869d81 (`dev` 6f887fff4 plus the tool).
      GH-2779 was still open, so field building and repair are as `dev` has them.
    - **Read again on `dev` eacd35119 (31 Dec 2026)**, on an Apple M5 Pro with 3 passes: the routes held, routes repaired,
      full rebuilds and tiles flipped are the same in all four rows. The worst step was 21.0 ms and the quiet step 9.2-10.3 ms.
      The machine was busy (load 25 to 21 on 18 cores), so read those times as rough. The spike's 17.7 ms above was one
      reading on the same model.
  - **The draw-call census on both maps.** These are calls counted, not frame time.
    - **Commands**, run in `tools/`:
      - `npx tsx src/perf/backend-curve-gate.ts --only=census --gpu=swiftshader --repeat=2`;
      - 48x48 adds `--gate --no-moving`: CI's gate without the moving page, exit 0, PASS;
      - 64x64 adds `--map64`: report-only, exit 0.
    - **Conditions:** commit 3278cb002, SwiftShader (ANGLE, Vulkan), 1280x720 CSS px at DPR 1, preset `high`, the
      same M5 Pro.
    - Load average (1 min) was 1.95 at the 48x48 run's start, 10.9 at the 64x64 run's start and 14.3 at its end. A
      count does not move with load: both runs reproduced to the call across 2 pages and read no page errors.

    | reading | 48x48 | 64x64 |
    |---|---|---|
    | empty scene: calls / shadow calls / triangles | 131 / 31 / 0.53 M | 157 / 35 / 1.09 M |
    | 65 checkpoint: living, tick 45, calls | 65, 408 | 65, 391 |
    | 150 checkpoint: living, tick 90, calls | 146, 659-661 | 149, 651 |
    | 300 checkpoint: living, tick 135, calls / shadow calls / triangles | 267, 1,048-1,050 / 238 / 16.9 M | 277, 1,058 / 239 / 19.0 M |
    | per living unit, (calls - empty) / living | 3.434 (the pin) | 3.253 |
    | shadow per living unit | 0.775 (the pin) | 0.736 |
    | shadow pass zoomed out (zoom 0.5): calls, per unit | 112, 0.303 (the pin) | 133, 0.354 |

    - **The empty scene: +26 calls, all the map's own meshes, read off its draw list.**
      - Above `CHUNKED_ABOVE_TILES` (48x48) the ground and the scatter draw as 4 chunks each, not 1 each. That is +6
        meshes in the colour pass and +6 in the normal pre-pass.
      - The structure and prop meshes go from 31 to 35-36. Most now draw 2 instances each, because the mirror
        doubled them. That is +4 shadow, +5 colour and +5 normal calls.
      - Triangles double (2.04x for 1.78x the tiles).
      - 157 is over the 48x48 budget's 145 ceiling. That ceiling is the shipped map's, so a 64x64 map in the census
        wants its own.
    - **The 64x64 verdict lines read UNDER and OVER, and neither is a change in what a unit costs.**
      - Per unit, 3.253 is under the band. The two worlds are not like for like by tick 135: 277 living against 267,
        a different mix (71 vehicle shadow calls against 79), and a structure already demolished (debris in the
        draw list from tick 45).
      - The unit meshes' own calls (team, vehicle, charge, metal and debris, both passes) read 850 against 875, with
        10 more living. A unit costs no more on 64x64, and that is all this says. It is not a saving to pin.
      - Zoomed out, the shadow pass is OVER (133 against 112), but no foot figure is in it (team meshes 0 on both).
        Vehicles read 80 against 79. Of the +21, 17 are the map's static casters (31 -> 48): at zoom 0.5 more of
        the bigger map is in the frustum.
      - The far figure subtracts the play-zoom empty shadow count (35), so a bigger map's props read as units. A
        64x64 pin for it would want a zoomed-out empty-scene reading.
  - **Unmeasured:** frame time on hardware (no Metal run was made for this spike); a real mission's layout at 64x64
    (the scratch map is the base reflected); a force spread over the whole map; and a human player's order rate.
