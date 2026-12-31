# Mission, tunnel, playtest and Tel Marum findings

Moved verbatim from `CLAUDE.md` (origin/main `f946bb16`, 2026-10-25) when that file was slimmed to its rules.
The rules distilled from these passages stay in `CLAUDE.md`; this file keeps the measurements, history,
reasoning and superseded statements behind them, unedited. Nothing here has been pruned yet.

<!-- CLAUDE.md lines 2476-2485, section "Known scaling debts" -->

- Tunnels are implemented (`feat/tunnel-subsystem`): routes are map data, a digger
  advances one and leaves surface spoil, stocked fighters surface at the vent to fire a
  volley and submerge, and a `yahalom_squad` charge collapses a route. Both content keys
  are wired: a placement's `digs` assigns its body as a route's digger, and a
  `mark_tunnel` unit with a sight line to a route identifies it — spoil or no spoil —
  so an authored mission can dig, find, and collapse a route end to end (the mission
  runtime tests prove the chain from JSON alone). The Beit Sahwan subterranean
  mission (#91) now exists — `data/missions/beit_sahwan_4_subterranean.json`, the
  first content to use the `subterranean` phase. `tunnel_travel` remains unit data
  only.

<!-- CLAUDE.md lines 2493-2749, section "Known scaling debts" -->

- ~~A civilian who boards a transport and whose transport then dies before reaching the refuge is stranded forever~~ — **fixed.** `stepCivilians` latched `civFled` before boarding was attempted and then skipped that civilian on every later tick, so one dropped by a dead carrier had no order and no way back into the loop, and could never satisfy `evacuate_before`. It is now re-ordered to the refuge when it has actually stopped — riding and walking are both left alone as progress, and an evacuated civilian is already `alive = 0`. A civilian standing on the refuge marker and still uncounted means that mission's marker sits outside its own evacuation zone, which is an authoring fault and is deliberately NOT re-ordered (it would queue one dead command per tick). Guard: `mission.test.ts`, "re-orders a civilian whose transport died".
- `starting_force` never consults a unit's `unlock` gate — `spawnPlacement` has no equivalent of the `buildBlockedReason` check `requestBuild` makes — **and that is a feature, decided 4 Oct (lead, G3 Q5): the issued force is the brigade's to lend.** A placement may field a unit whose gate is closed; it is on loan for that mission and returns afterwards (its mark on the unit card, selection chip and Field order card lands with WP-S-F #184). Gates govern what you build and what you upgrade to. Restraint shapes the issued force through `upgrades_to` and `gate_only`. Missions rely on this: Wadi Halam V hands out a `dozer_d9` (Conduct floor 87) and a `demo_squad` (77) unconditionally, and Wadi Halam I–V all field a `recon_drone` (70) or an `ifv_namer` (85) a fresh campaign has not earned (floors read off `data/units/kdf/*.json` `unlock.roe_rating_min`, 15 Oct; the 60 / 50 / 35 / 40 this paragraph carried predated the Conduct re-floor). Resolving it the other way would silently strip Wadi Halam V of both demolishers, so the `seconds` deadline on its `raze` primary is what keeps that a lost mission rather than a stuck one. "On loan" is a predicate, not a field: `loanedPlacements` (`packages/sim/src/unlock.ts`) names the placements whose gate, as resolved for this ledger (a bought unit counts as open), is still closed AFTER `resolveUpgrades`; a `from_ledger` placement, and a `gate_only` placement dropped by a closed gate, are never on loan. The app and the harness pass the answer in as `MissionContext.loaned`, and `MissionRuntime.isOnLoan` remembers it. **L-1: a loaned survivor goes back to the lender** — `checkEnd` skips its `roster.surviving_units` write, so it is never enlisted, slotted, named, counted by `ROSTER_CAP` or memorialised. Measured at landing: `ROSTER_MAX` 33 -> 29 (Tel Marum III's lent bodies stopped carrying into Qarn Hadid and Umm Zeitoun; the drone Wadi Halam I lends stopped carrying into II–V); `LADDER_CREDITS` and `CAMPAIGN_CREDITS` stayed 5940 and no outcome moved. A loaned carrier's authored `passengers` are separate placements and are not on loan with it. **"The brigade does not keep what it was lent" holds for a `reinforce` trigger too (GH-801, the lead's ruling of 25 Oct 2026, closing the F3 final review's C-R12): a gated unit that arrives that way is on loan like a gated `starting_force` placement and goes back to the lender after the mission. `loanedReinforcements` (`packages/sim/src/unlock.ts`) names the `reinforce` placements, by `reinforceKey(triggerIndex, unitIndex)`, that are not `from_ledger` and whose gate is still closed for this ledger (`bought` counts as open); the app and the harness pass it in as `MissionContext.loanedReinforce` beside `loaned`, and `MissionRuntime` records the bodies in the same `onLoan` set, so `isOnLoan`, the HUD mark and the L-1 skip in `checkEnd` need no second path, and the app adds those unit types to `lentTypes` for R-2. Judged as authored: `resolveUpgrades` does not touch triggers. Today's only shipped case is `wadi_halam_5_depot`'s `the_second_engineer_team_comes_up` (75 s timer), a second `demo_squad` behind the same Conduct 77 gate as the loaned starting one -- under 77 both go back, at or above it both are the brigade's own.** The motivation layer's `upgrades_to` is the sanctioned way to shape the issued force: `resolveUpgrades` (`packages/sim/src/unlock.ts`) checks a placement's gate once, before the runtime is built, and upgrades it rather than blocking it, so the spawner itself stays exactly as gate-blind as above and Wadi Halam V's D9 stays on loan. A placement can also set `gate_only: true` beside `upgrades_to`, asking `resolveUpgrades` to DROP it while the gate is closed instead of fielding the base unit — `qarn_hadid_3_clearance`'s `jeep_shoded` only, since a 2026-09-14 ladder measured that closed-gate body as a net negative for a realistic player (naive win rate 66.7% with it vs 90.0% without over 30 seeds; sensible 46.7% vs 66.7%), unlike the other five `upgrades_to` sites. A bought unit (`unlock.price`, brigade account) counts as an open gate for `resolveUpgrades` and for the loan predicate too — `bought` is resolved by `kdfUnlockGate` from the account and is never authored.
- A wave's `from` cannot name a tunnel. `mission.schema.json`'s wave `from` once promised
  "Spawn point or tunnel id. Tunnels keep producing until located and collapsed", but
  the runtime resolves `from` through `markerPos` only (the wave loop in `MissionRuntime.step`), so a tunnel id there is an
  unknown marker. **The schema text is corrected (GH-2277):** it now says `from` is a spawn
  marker and a tunnel source is not supported, and `validate:data` refuses a tunnel id in a
  wave's `from` by name (`tools/validate_wave_from.mjs`, tested in
  `tools/src/validate_wave_from.test.ts`). The feature itself, a wave spawning from a tunnel
  that keeps producing until located and collapsed, is still NOT built; tunnel-sourced
  reinforcement waves do not exist. Beit Sahwan IV works around it with `in_tunnel`
  garrisons that vent, which is the loop the subsystem was built around.
- `intel.marked_positions` cannot pre-reveal a tunnel route, and after the
  subsystem's playtest it should not: it reveals units by tag (`mission.ts:942`),
  exempts buried placements deliberately, and tunnel visibility is live — a route is
  identified only while a `mark_tunnel` carrier holds a sight line, so anything
  revealed at t=0 decays to unknown unwatched. GDD §4's "thorough recon → tunnel
  mouths pre-marked" is therefore not literal, and Beit Sahwan IV honours the
  contract through the surface ambushers instead.
- `tools/src/backtest/playtest.ts` was crashing on `main` from `d46b926` until
  `b604032` and nobody noticed. Its `run()` never registered the map's tunnels with
  the `Sim`, so the moment Beit Sahwan II gained a `digs`/`in_tunnel` placement the
  whole chain died at that mission with `unknown tunnel "bs_tn_west"`, taking every
  mission below it with it. The gate was then a manual `npx tsx` script wired into
  neither `pnpm test` nor CI, which is why "all gates green" could be said truthfully
  about the tunnel subsystem while this one was red. **It is wired now** (`c05de3c`,
  `pnpm playtest` in ci.yml's `gates` job), so that particular silence cannot recur. Two consequences outlived the fix and have
  SINCE BEEN RESOLVED (see below): `beit_sahwan_breach (passive control)` returned
  VICTORY where its own comment demands DEFEAT, and `beit_sahwan_3_clearance` returned
  DEFEAT. Neither was a tunnel-era regression — checking out `066445f` (main before any tunnel code) and
  running the harness there reproduces both failures byte-identically, so the crash
  merely hid `beit_sahwan_3_clearance` for about two days, no more.
  Both are now fixed. The clearance mission lost 55 of
  its 61 points to eleven deductions for firing into the clinic -- 107 rounds of the
  Namers' `cannon_30`, which arms the zone penalty at `collateral_risk >= 0.3` where
  rifles, `coax_mg` and the Eitan's `rws_50` do not; the plan was careless, not the
  floor, and keeping the armour off the zone takes it to ROE 94. First Light's control
  did NOT fail because the mission had gone soft: scaling the waves from 36 attackers
  to 131 walked the passive run's survivors from 9 to 2 and no further while killing
  the scripted plan outright, because `survive_until` completes if anything is alive
  and sitting still is the correct answer to a siege. `3122340` had dropped
  `evac_settlements` -- the only objective requiring anyone to leave the compound --
  while leaving all eleven civilians on the map; restoring it as a primary
  (`checkEnd` reads only primaries, and `evacuate_before` is the one type that can
  reach 'failed') makes passivity lose again. **`playtest.ts` now exits 0, and it is
  wired into CI** — `pnpm playtest` in ci.yml's `gates` job since `c05de3c`. It runs
  in **4.07s** measured (no browser, no GPU, no Blender), which is why it sits on
  every push next to `pnpm balance` rather than behind a schedule the way
  golden-diff does. Not in `pnpm test`: it is a CLI harness that prints a table, not
  a vitest spec, and `pnpm test` (18.65s, 2012 specs) stays the fast inner loop.
  **What it can and cannot fail on, measured 2026-09-01.** Falsified by hand:
  setting `beit_sahwan_3_clearance`'s `take_town` hold from 20s to 1500s pushes the
  run past the harness's own 20-minute ceiling and it goes red —
  `beit_sahwan_3_clearance: FAILED — expected VICTORY, got ONGOING`, exit 1.
  But the same break at 900s took that mission from **2.5 min to 17.2 min — a 7x
  blowout, 3.4x its own `target_minutes` — and the gate stayed GREEN, exit 0.**
  The assertion is `result === expect` and nothing else, so the only duration
  failure it can express is "did not finish inside 20 minutes". A mission can
  degrade several-fold and CI will not notice. Closing that means giving the
  harness a per-mission duration ceiling, which is a design call, not a tidy-up —
  see the next bullet for why tying it to `target_minutes` is the wrong shape.
- **The written record of win times (GH-3335), report only.** `tools/src/backtest/win_times.json`
  keeps each winning plan's fastest, middle and slowest win over the 30 seeds.
  `tools/node_modules/.bin/tsx tools/src/backtest/win-times.ts` runs a fresh sweep and lists what
  moved, largest change first; `pnpm playtest -- --win-times` rewrites the file. Nothing gates on it,
  so a stale file only makes the report compare against an older tree.
- A scripted plan in `playtest.ts` proves a mission WINNABLE; it does not measure how
  long the mission takes. The plans are optimal-play proofs, and tuning enemy volume
  until the scripted clock reaches `target_minutes` would produce missions no real
  player could finish. **Re-measured across all thirteen plans (GH-84, 2026-09-01);
  the "eight of nine, band 0.51–1.00" reading this bullet used to carry is retired.**
  It predated Tel Marum and had silently omitted `beit_sahwan_3_clearance`, and worse,
  it pooled two populations that do not belong in one band. What separates them is
  whether a primary makes the player ENDURE a clock. A `hold_for` or `survive_until`
  `seconds` is a floor on mission length; a `raze`, `collapse` or `evacuate_before`
  `seconds` is the opposite — a deadline, a ceiling on the allowance — so it does not
  set length and does not belong in this split.
  The seven missions with an endure-clock all land **0.70–1.00 of target, and 0.0–2.1
  minutes above their own floor**: `beit_sahwan_breach` 1.00 (floor 5.0, plan +0.0),
  `wadi_halam_3_counterraid` 0.93 (+0.6), `beit_sahwan_2_foothold` 0.87 (+1.1),
  `wadi_halam_5_depot` 0.87 (+2.1, the extra being the raze that precedes the hold),
  `wadi_halam_1_fords` 0.80 (+0.8), `wadi_halam_2_laager` 0.80 (+0.6),
  `tel_marum_2_foothold` 0.70 (+0.2). The plan does not beat these missions quickly —
  it runs the timer out and leaves. That is why the ratio is informative there, and why
  it tracks a real player: it is the same clock for both.
  The other six have no endure-clock and scatter 0.10–0.87 — `wadi_halam_4_village`
  0.87, `tel_marum_3_clearance` 0.50, `beit_sahwan_3_clearance` 0.36,
  `beit_sahwan_4_subterranean` 0.22, `tel_marum_1_recon` 0.13, `beit_sahwan_1_recon`
  0.10 — because each plan *hardcodes the answer the mission is about*. The recon plans
  fly the drone to the six positions by waypoint; IV drives a `mark_tunnel` carrier
  straight at a route it is not supposed to know; the clearance plans go straight to the
  HVT. The plan holds perfect information and the player does not, so its clock is a
  floor with the puzzle removed. **A low ratio on one of these six is not evidence of
  anything and must not be tuned against.** `wadi_halam_4_village` at 0.87 is why the
  scatter is scatter and not a second band: a search mission is not *required* to read
  low, so a high one is not reassurance either.
  What has NOT changed: stepping the real runtime and reading
  `runtime.result` and `objectiveList` is still the only instrument that measures
  duration at all, there is still nothing headless between the optimal-play proof and
  a fully-passive walk, and therefore **no real-player duration has ever been measured
  for any mission** — every `target_minutes` in the tree is design intent that survived
  a floor check, including Beit Sahwan IV's 6.
  One consequence of the 5–7 ceiling worth knowing before authoring: `target_minutes`
  cannot express a sequential-timer worst case. `wadi_halam_5_depot` gates `raze` at
  300s and then holds for 240s *after* it comes down — a 9-minute mechanical ceiling
  behind a declaration of 7, which the optimal plan reaches in 6.1 only because it
  razes fast.
- The elevation milestone (E1–E3) closed with three things left inert, dormant only
  because every shipped map was flat and each first reachable the moment a map
  authored relief. **`raySmoke` is no longer one of them.** A screen is now a column
  `SMOKE_RISE` levels tall standing on its OWN tile's ground, tested with `losRay`'s
  own cross-multiplied comparison, so a line passing above the plume is not obscured
  by it: on Tel Marum an observer on the western shoulder (20,16) now sees the bench
  at (24,26) across five tiles of screen his sight line clears by more than a level,
  while the same screen still stops a line drawn along the basin floor dead. Two
  things about it are load-bearing and neither is obvious. **`SMOKE_RISE` (2) MUST
  stay strictly above `EYE_HEIGHT`**, the mirror of the `EYE_HEIGHT < BLOCK_RISE`
  coupling: on flat ground the sight line sits at exactly `EYE_HEIGHT` above every
  tile, so a shorter plume never reaches it and smoke goes inert on every shipped map
  at once (falsified by hand — at 1, four pre-existing flat-ground smoke tests go
  red). And it equals `BLOCK_RISE` deliberately, so the authoring rule is the terrain
  sentence again: **smoke obscures what a building obscures, from the same places**,
  and high ground that sees over the rooftops sees over the smoke. Taller would make
  smoke a better wall than a wall. The fix is bit-identical on flat ground by
  construction, which is why **no golden hash moved and neither did `pnpm balance` or
  `playtest.ts`** — and that silence is not a blind test: the golden replay lays no
  smoke, and **no shipped mission or playtest plan lays any either**, since `smoke` is
  reachable only from the player's UI. The replay guard for smoke over non-uniform
  relief therefore lives in `smoke.test.ts`, not in `determinism.test.ts`. One clause
  of the old bullet was never reproducible and is retired rather than fixed: “smoke
  sitting on a peak will not blanket the valley below” described nothing the code did
  — the height-blind version was uniformly OVER-permissive, so every behavioural
  change from this fix is smoke ceasing to block, never starting to. `raySmoke` still
  runs before `losRay`'s loop, and that is harmless: a ray terrain blocks returns -1
  either way. Pinned by `packages/sim/src/smoke.test.ts` (`smoke and elevation`) and
  `tools/src/tel_marum_smoke.test.ts`, which also pins the map elevations it argues
  from — (24,26) reads as plain basin by eye and is two levels up.
  **The other two were walked on 2026-09-01 and neither survives.** "VFX are
  not lifted to terrain height" and its wreck/tracer sorting gap were Pixi-only:
  in `three` trails, fx, fx-above and wrecks are all lifted to their own tile's
  ground height, photographed correct at Tel Marum's steepest drop. (The Pixi
  half went with that backend in WP-A3.3.)
  **"Extruded terrain cannot occlude units" is backwards for `three`.** It occludes
  them through the real depth buffer, decisively — up to 85% of an infantryman.
  More usefully: the occluded-unit silhouette (band 6) **already covers terrain,
  unmodified**. It fires on every terrain-occluded tile above its ~10% threshold and
  on none of the 126 unoccluded tiles sampled. There is nothing to extend, and a
  design that set out to extend it would be rebuilding something that works.
  Picking mid-slope was separately measured working. E3's cut scope
  is the only part of that original list still standing, and slope cost has since
  shipped (T1-A).
  **One real defect came out of that walk. It is fixed, and the fix is worth
  knowing about because it could not be one number.** A unit standing in Tel Marum's
  boulder field was 48–79% hidden by the boulder decor and got no silhouette at all
  — infantry taking cover in boulders became genuinely invisible, which is worse
  than the building case the feature was built for. The cause was the depth bias,
  as reported (draw order was tested and falsified). The bias, a constant 0.75
  world units, had been sized for the FILL era's (now retired) billboard
  artefact and never resized: it is larger than the **0.612** of depth a single-axis neighbouring tile
  is worth, so it swallowed every occluder nearer than about a tile and a quarter —
  a boulder sharing a unit's own tile included. Across `tel_marum`'s 1550 open
  tiles, **ten** hid 25–73% of a rifleman and outlined none of it; all ten were in
  the boulder field.
  **The mesh silhouette's bias is `2.5 x silhouetteOutlineWorldWidth(zoom)`,**
  retuned per frame: the artefact it guards is the outline ring, a fixed number
  of SCREEN pixels, so 7x wider in world units at zoom 0.35 than at 2.5; the
  multiple is 2 by derivation (this camera's 30-degree pitch means a ring
  fragment `d` below the feet sits over ground `2d` nearer) plus a measured
  margin. The billboard path kept the 0.75 constant for its ground-clipped
  quad, and drew 75-432 false px along a billboard Lavi's hull base on open
  ground -- a recorded pre-existing defect retired with that path in WP-A3.3,
  not fixed. See `.superpowers/queue/boulder-silhouette-report.md`.
- Tel Marum's narrow saddle is **closed to armour and still the cheaper road on foot**, and
  what priced the armour half was terrain rather than fire. The corridor at x=10-11, y=12-17 is a boulder field (`b`) now, with a
  small scree apron on the valley floor at its mouth (x=9-12, y=18): open ground on foot, a
  wall to anything wheeled or tracked. Measured through the real `FlowField` on the shipped
  map, crossing the wall there costs a rifleman **8 tiles** before and after, and a vehicle
  **8 -> 28**, because the only remaining gap in the wall is the guarded wide saddle. The
  whole flank route start line -> corridor -> battery is **48 tiles on foot** against 38
  through the pass, and **no route at all** for armour. The shortest route to the battery is
  **38 for both domains, unchanged** -- the mission's own axis was deliberately not touched,
  and if that number ever moves the field has leaked onto it. Committing the whole force to
  one route is therefore structurally impossible: the split the design always wanted is
  enforced by the ground instead of hoped for.
  Two figures this bullet used to carry were wrong and are corrected. The flank is **+10
  tiles (38 vs 48)**, not +9 (38 vs 47) -- measured five ways, every waypoint through the
  corridor gives 48; `tel_marum_3_clearance`'s briefing said nine and now says ten. And
  **no sight fact moved**, because `b` is deliberately not sight-blocking: every `sees()`
  assertion in `tools/src/tel_marum_doctrine.test.ts` passed unchanged when the field
  landed. `pnpm balance`, the golden determinism hash and all nineteen `playtest.ts` lines
  are identical before and after -- no shipped plan ever drove a vehicle up the corridor
  (mission I's drone is `domain: air` and flies over boulders), so the field costs the
  optimal-play proofs nothing and closes an exploit they never used.
  The fire-based half was settled once, and group formations unsettled it. Measured over
  ten seeds with the armour's orders held byte-identical in both arms and only the foot's
  route changed (`tools/src/backtest/saddle-price.ts`), **on `fc0fc13e` (2026-09-30):
  through the pass 3.80 losses a run (9/10 wins), up the corridor 3.10 (10/10), on a
  4.6-minute clock.** The corridor's dead are infantry now -- over ten seeds `inf_squad` x20,
  `at_team` x3 and `mortar_team` x1, plus seven `apc_eitan` -- so "the corridor kills nobody
  on foot", which this bullet used to say, is retired. Walked commit by commit from
  `a32f31ad`, where the probe was written and read **1.20 / 0.30 on a 3.54-minute clock**,
  exactly two commits move it. `708690c7` (Tel Marum III's `get_the_block_out` evacuation
  primary) takes the pass to 1.30 and the clock to 4.6 min: the probe escorts nobody, so
  every run now waits on that primary's timer, and the three new civilians shift entity ids.
  **`1ea1094a` (a group order lands in formation) does the rest -- 1.30 -> 3.80 and
  0.30 -> 3.10 -- and nothing since has moved either number.** Putting `exact: true` on every
  order in the probe reads 1.30 / 0.30 on `fc0fc13e`, so the whole move is formation
  slotting and not a unit, tuning or map change.
  What formations changed is the POSTURE, not the fire. The foot's one order to [10,12]
  used to stack all five units on the corridor's north exit row, the one row
  `tm_spotter_narrow` sees: together they shot it off its hill at 57-65 s in seven seeds of
  ten, and the Grad never had a corridor target. A formation order files them down the
  two-tile slot as a column (y 12-15), so only the lead squad on the exit row sees the
  spotter, it loses that duel alone at ~60 s, and the spotter lives to 155-162 s -- long
  enough for the Grad's rounds at t=111 and t=141 to land in the column. Slotting only the
  armour (the foot's orders `exact`) leaves the corridor with no infantry dead at all (0.70
  a run, every one an Eitan, lost to the armour's own slotting). So **the authored answer
  works now** -- let the Grad at `battery_position` charge for the corridor, since it reaches
  it at 17 tiles and `rocket` is in `INDIRECT_MASK` (`sim.ts:244`) so it needs no sight of
  its own, while `selectTarget` (`sim.ts:2887`) gates each shot on **per-side**
  identification -- because a group order now leaves a player's column where the one
  spotter can call rounds onto it. Whether 3.10 against the pass's 3.80 is the price the
  design wanted is a balance call nobody has made. Before formations it did not work, and
  **`selectTarget` was not why.** That was the recorded leading explanation and it was
  disproved: hand the Sarim side contact and the
  battery shells the man in the corridor on its very next reload, three rounds in two
  minutes, every time. Its rule is `hurts` first and then nearest, so a flanker is not
  immune, only LAST IN THE QUEUE -- with a decoy at [24,13] the battery spends three rockets
  killing that and turns west on the fourth. Both halves are pinned as behaviour, not prose,
  in `tel_marum_doctrine.test.ts`.
  The observer geometry still stands, because it is terrain. **Every post that can see the
  corridor stands inside the corridor's own weapons.** The only sightlines into a straight
  slot in a rock wall run along its axis, so distance along that axis IS the standoff: at
  `sarim_rifles`' sight 9 the best standoff for seeing even ONE of the twelve corridor tiles
  is 9.0 and for ten of them 4.0, against an 8-tile rifle and `at_team`'s 9-tile Spike.
  `tm_spotter_narrow` at [12,4] sees **2 of 12** -- the north exit row and nothing below it,
  exactly as its briefing says -- and `manpad_team`, the roster's best standing eye at sight
  12, buys only 9.2 tiles of standoff for half the corridor. What that geometry COSTS has
  inverted. Before formations every observer variant read 0.30 and the conclusion was "do
  not add a spotter". On `fc0fc13e` the probe's own sweep reads: shipped rifleman 3.10;
  moved to the best sight-9 post ([11,8], 10 of 12) **0.70**; `manpad_team` at [8,3] (6 of
  12, 9.2 standoff) **4.90**; `manpad_team` at [10,6] (12 of 12, 6.0) **0.70**. An eye that
  sees MORE of the corridor draws the whole column's fire and dies early; the shipped one
  sees only the exit row, fights one squad at a time, and lives. And the probe's
  `perfect eyes` row is **no longer a ceiling** -- it reads 2.60 up the corridor, BELOW the
  shipped spotter's 3.10 (the pass is unchanged at 3.80) -- so read nothing off it until
  someone works out why more contact now costs the player less.
  **Corrected 30 Dec 2026 (GH-3334): on today's map the row is a ceiling again, but a full one.** The probe was ported
  to the new ground (GH-802), so nothing above compares with it. On `6f887fff4`, 30 seeds, losses a run: the pass 0.00;
  up the defile on a plain move 3.87, and with perfect eyes 3.97; up the defile on an attack-move 1.13. The foot is four
  squads, so both plain-move rows lose nearly everything and perfect eyes has no room to cost more (the ten-seed run
  reads 4.00 against 3.90). There is no perfect-eyes row for the attack-move. So it says nothing about whether a better
  spotter would matter to a column that fights its way up. The pre-formation
  conclusions it supported (the Grad's `rof_per_min: 2` as the binding constraint; a spotter
  as the wrong tool; "closing it needs something that SHOOTS the corridor") are retired with
  it. One part stands: a trigger cannot reveal a unit -- the schema's `do` vocabulary is
  commit/withdraw_to/spawn/reinforce/dismount -- so a scripted reveal would take
  `mission.ts`.
  Two sight facts stand unchanged: **nothing north of the wall can see the hollow** -- 841
  open tiles see [24,29] and not one is at y <= 17, so the hollow is dead ground twice over
  -- and the corridor is **not** watchable from its own mouth at [8,9]. Both were drawn
  wrong by eye first. `tools/src/tel_marum_doctrine.test.ts` pins all of it, the per-domain
  routes included, each one paired against the same map with the boulders turned back into
  '.' so that "the vehicle went round" cannot pass for the wrong reason.
  Three traps for anyone re-running this. Isolating a unit by removing its garrison entry
  corrupts every later unit's RNG stream -- kill it at t=0 with `debugKill` (`applyDamage`
  is private), or mutate the entry in place at the same array index, which leaves entity ids
  and streams untouched. Rerouting only `mbt_lavi` or only `ifv_namer` reproduces the wide
  result exactly, because either wins the pass fight alone. And the earlier "wide 3.5 /
  narrow 5.2 / narrow-with-the-spotter-dead 5.1" reading is retired: those runs held the
  flank at a waypoint until t=130 s, some 90 s later than a direct order puts it in the
  corridor, so they measured the halt and not the route.

<!-- GH-560, 28 Oct 2026: written after the vehicle-health implementation -->

## `wadi_halam_5_depot` (gate open), seed 22, under the HP model (GH-560)

Seed 22 of the gate-open run became a defeat (withdrawn at 840 s: `hold_depot` never started its clock) once HP alone ended a vehicle. Traced tick by tick:

- 21.4 s: a motorcycle RPG penetrates the Eitan's front and rolls `combat_ineffective`, so its rws_50 is firepower-killed for good. On main the same hit was catastrophic: the Eitan died, and that left the Namer to fight.
- 62.3 s: the interior RPG team penetrates the Namer's front and rolls `firepower_kill`: its cannon is gone too (on main this hit was a mobility kill).
- Two ZU-23 trucks stand in the yard and nothing left can hurt them: the Spike team and both rifle squads were run down by technicals at 100-172 s, and the Kipod's remote MG (pen 16) never kills a truck. The Kipod fell to motorcycle RPGs at 243-278 s. A truck alive in the zone keeps `hold_depot` contested to the limit.

The root cause underneath is a plan bug: with the `apc_kipod` gate open the `jeep_shoded` placement resolves to the Kipod, so `ids('jeep_shoded')` was empty and the Kipod got no t=0 order (idle on the start line until the 85 s re-anchor), while the plain run staged its jeep at (32,27). The gate-open run is meant to be the same plan body. Fix (class (a), the plan, `tools/src/backtest/plans/wadi_halam.ts`; no mission data moved): `const jeep = [...ids('jeep_shoded'), ...ids('apc_kipod')]`. Sweeps over 30 seeds (424242, 1..29): before, gate open 29/30 and plain 30/30 (slowest 5.5 min); after, gate open 30/30 (slowest 5.4) and plain 30/30 (byte-identical, it has no Kipod). Seeds 30-89, gate open: 59/60 before (seed 76: `raze_depot` failed, Namer firepower-killed), 60/60 after. `pnpm playtest` 37 of 37, `LADDER_CREDITS` 5961, `ROSTER_MAX` 30. Falsified: restoring `const jeep = ids('jeep_shoded');` turns seed 22 red again.

**Residual fragility, for the mission-author.** Under the HP model the mission is still fragile to a firepower kill on BOTH armoured guns: a firepower kill is permanent without a workshop, and then nothing in the depot force can answer a ZU-23 truck. The plan now keeps the Kipod in the fight, which is why 90 seeds win; a real player who loses both guns to RPGs early has no such answer. Not tuned here.


## The loaned medic team in the campaign (GH-707, 30 Oct 2026)

The lead's ruling: the Nemala Medic Team (`inf_medic_squad`) is free in the campaign, one loaned team in a mission's `starting_force`, as First Light fields it (PR 843). The coordinator's ruling excludes the tutorial `beit_sahwan_0_tutorial`. **That exclusion is recorded in `tools/src/medic_every_mission.test.ts`**, which also pins what every other mission must carry: one placement (not `from_ledger`, so it is a loan), clear ground, and a `wounded_evac` marker on its map (without one a medic that has treated a man holds still carrying him).

The medic is NOT free of cost to a plan. Adding it shifts every later entity id by one, so every later per-entity RNG stream is re-rolled, and a plan tuned on perfect information can lose a seed it used to win. Measured with `pnpm playtest`, 26 missions: PR 905 fielded the team in 19 and left seven out (plan wins 29 of 30 with the medic: Wadi Halam I, Khan Rafid I and II, Tel Marum II; Khan Rafid II also lost at 424242; Umm Zeitoun I credit 240 -> 238, IV 259 -> 249; Tel Marum III through the chain). **All seven were then re-solved (GH-707, the last seven) and `LEFT_OUT` in the test is empty.** What each plan needed, so the next medic-sized change knows where to look:

- Two plans swept "everything of side 0 but ..." to a point, which walks the loaned medic into the fight: Wadi Halam I's re-anchor (lost seed 25) and Umm Zeitoun IV's push for Adhal (the medic died at the crest, 259 -> 249). The medic is kept out of both. A plan that gathers `living(sim, hold)` or filters side 0 by hand should name `inf_medic_squad` in what it leaves behind.
- Four plans lost to a re-rolled enemy stream at a timing that had been tuned on the old one: Khan Rafid I (drone's alley leg 22 s -> 28 s; a plateau of eight seconds), Tel Marum II (the Lavi's stand (36,19) -> (34,22), one tile from a Kornet cell and inside its minimum range), Khan Rafid II (a second carrier for the eastern family, and a jeep whose one move order is lost when it is routed at that moment is re-ordered), Umm Zeitoun I (the drone's missile-team look moved to a stand-off; an ISLAND, one of eighteen variants, not a plateau). Tel Marum III needed no plan change.
- Measure a candidate on the 30 sweep seeds AND on seeds 100-129, which took no part in the choice: the seven plans read 28-30 of 30 there before and 28-30 after, none worse.

A change to a mission shows up in a LATER mission's line through the ledger (Tel Marum III's ledger feeds Umm Zeitoun I, which feeds IV: the drop PR 905 saw at IV was Umm Zeitoun I's drone and IV's own medic, not Tel Marum III), so a regression is only attributable by taking missions out one at a time and re-running the whole `pnpm playtest` (about 5 minutes).

## A scripted beat must fire on a live group (GH-912, 1 Nov 2026)

Three Ein Qasab triggers played their label and `say` over nothing on every winning plan: the group their `do` acts on
was already dead, or not yet spawned, the tick they fired. The shapes, so the next town does not repeat them:

- **`casualties_pct` counts only the start-of-mission enemy, and the group it moves is usually in it.** EQ III's 40%
  fired at 26-43 s with the `ferry` truck among the first four dead, 30/30 seeds of every rung. EQ I's 50% fired on 21/30
  naive seeds, 15 of them before the wave group it moves had spawned.
- **A `timer_s` cannot see a patrol walk into the column.** EQ II's gap rider patrolled into the column's road and died
  at 12-15 s; the 90 s commit then ordered nobody. No later key could have helped: the fix was where the rider waits
  (beyond the gap, in dead ground), not the key.
- **Measure it.** `eq_ladder.ts` prints, per trigger, the fire tick, the living size of the group at that tick, the
  rounds the group fired afterwards and when it died. A row with `group size at fire min 0` is a beat over nothing.
- `group_in_zone { group, zone }` (G5) is the enemy-side twin of `zone_entered` and waits for a wave's group to exist.
  EQ I uses it; the regression test is `plans.test.ts`'s "each re-keyed beat fires, and with its group alive".
- A plan that wins at 156 s sees a 150 s wave for six seconds: a beat on that wave can only fire as it arrives.

## `first_contact` is the two combat sides meeting (8 Nov 2026)

`first_contact` used to be true on ANY `fire` event and ANY identified `contact` event, from anyone to anything. Under a passive plan that
made the trigger fire at tick 1 to 12 in four shipped missions, before the player had met anyone:

- **An enemy identifying a civilian** (side 2): Beit Sahwan I (tick 7), Wadi Halam IV (12), and Beit Sahwan Breach (400, not early but still
  not a meeting).
- **An enemy breaching a wall**: `selectBreachTarget` makes a unit with a goal that is pressed against a wall shoot it, with no notion of who
  owns the wall. At tick 1 to 2 a gun truck cut a NEUTRAL wall (Wadi Halam V) and a militiaman a neutral structure (Khan Rafid III). One Wadi Halam V gun
  truck also shot its own side's weapons workshop. That breach rule is untouched here; it is why the event existed, and the workshop shot looks
  like its own defect (not filed).

The rule now (`MissionRuntime.isEnemyFire` / `isEnemyContact`): side 0 and side 1 only, never the same side, never a neutral unit, and a
structure counts only if the other side owns it. A reveal or a pre-marked spawn (observer -1) still counts: it is the player's side identifying
an enemy. `packages/sim/src/first-contact.test.ts` is the rule; `tools/src/first_contact_start.test.ts` holds the shipped data to it;
`tools/src/backtest/first-contact-probe.ts` prints, per trigger and seed, the tick it fires under the passive plan with the old and the new
reading side by side and the world at that tick.

**Khan Rafid III has a real first contact again (GH-1173, 9 Nov).** GH-1170 left its rocket team (`a_rocket_team_moves_into_the_east_lane`) on an
explicit 0.1 s timer because, on a real first contact, the scripted plan read 1 star on the pinned seed 424242 (ROE 66, 3.4 min, 9 out) instead of
2 (ROE 90, 1.5 min, 10 out), which took the star ladder from 68 to 67 and closed the `scout_shachaf` gate. The trigger is `first_contact` again; it
fires at tick 176 on the pinned seed (the plan's drone at (24, 30) identifies the souk's militia cell at (30, 23)). Finding: the 1-star read was one
seed. On seeds 1..200 the unchanged plan wins 200 of 200 at 2 stars (ROE min 75, mean 89.8), with or without the timer. On 424242 the east-orchard
Eitan stopped at (33, 18) beside the placed lane team at (34, 15), was killed at 82 s, the sixth family came in at 207 s and the longer fight cost a
field clinic (-12) and four danger-close hits (-3 each). The fix is one tile: the placed east-lane rocket team (`kr_lane_east`) moves from (34, 15)
to (35, 14). 424242 then reads 2 stars, ROE 78, 2.5 min, 238 credits (was 90, 1.5 min, 260); seeds 1..200 read 200 of 200 at 2 stars, ROE min 75,
mean 89.7. Many one-tile moves land 424242 on ROE 78 and others on 66: it is a branch point of the run, not a tuned margin, so ROE 78 is 8 over the
70 bar and `LADDER_CREDITS` and `CAMPAIGN_CREDITS` moved 6997 -> 6975 (-22). `pnpm perf:memory` then failed on khan_rafid_3_clearance (decoded ImageBitmaps 168 MiB against 161, main 120). It is not a unit type (the roster is
identical: `missionUnitTypes` walks strings and `first_contact` is not a unit id; no GPU owner changed). In a passive walk the timer-spawned rocket team
razed three lane walls (ticks 13, 912, 1513), so the wall-collapse textures were drawn and released; with `first_contact` the first wall falls at tick
2401 (the store militia's attrition on wall 7), one tick after the walk's last frame at 2400, so three 2048 px textures (16 MiB each) stay decoded and
un-uploaded. The fix is data: the placed lane team (`kr_lane_east`) drops its ambush stance and shoots the lane walls from tick 9, as the spawned team did
(walk: 120 MiB; seeds 1..200 still 200 of 200 at 2 stars, 424242 unchanged at ROE 78). The instrument is fragile to a collapse in its last tick: a final
frame after the last slice would remove it (the lead's call, not made). The star ladder stays 68, so the `scout_shachaf` gate keeps its 30 stars. Full `pnpm playtest` (idle machine, 4 min): exit 0, credit ladder 6975, star ladder 68, Khan Rafid III 30 of 30 wins, slowest 2.5 min.
The passive plan reaches contact late in the other four (Beit Sahwan I 2021, Breach 608, Khan Rafid III 5352 ticks; Wadi Halam IV and V never).

## A side never cuts a structure it owns (8 Nov 2026)

`selectBreachTarget` (a unit stopped against a wall, or standing beside one, cuts it) skipped garrisonable buildings and protected sites but never asked
who OWNS the wall. Two shipped missions had a side-1 unit standing within `BREACH_TILES` of its own side's authored militia work, and shot it down in a
passive run: Wadi Halam V's `militia_weapons_workshop` (a gun truck, destroyed at tick 127 of every seed: it is the eighth `raze` target, so the player
had been getting it free) and Beit Sahwan III's `militia_field_clinic` (an ATGM cell, first shot at tick 405, destroyed at tick 2014). The guard is one
line, `stOwner[s] === side[i]`, the same rule the auto-demolisher scan already carries ("razing your own works is an order"). `tools/src/backtest/
structure-fire-probe.ts` prints, over every mission and seed, each shot at a structure by who owns it: 6 own rows before, 0 after.

Cost: Wadi Halam V pays 200, not 220 (the plan now levels the eighth building itself, in the same five minutes), and the plan's target list swaps its last
two entries so the gate-open run keeps winning seed 22. The ladder pin is 6977 (6987 for this change alone; GH-1170's -10 is already in).

**Not changed, and worth the lead's look**: the same scan lets any side-1 unit that is NOT human-held cut a NEUTRAL wall near it with no order and no goal
(`moving 0`), so an enemy squad parked beside a compound wall starts shooting it in the first seconds of a passive run, and by tick 6000 the wall is destroyed in 14 of the 15 seed-1 rows, in about a dozen missions (45
(mission, seed, shooter, structure) rows over seeds 1-3, up to 4,000 shots: Ein Qasab I-III, Khan Rafid I and III, Umm Zeitoun II-IV, Deir Amun II,
Beit Sahwan III and IV, Wadi Halam V). The function's own comment says a defender holding his compound never fires on his own fence; the code only
gates that on `moving`. It is long-standing and every plan was tuned with it, so it is a design call, not a bug fix made here.

## An escort that holds through the work (GH-1439)

`escort` takes two optional fields: `fail_after_losses` and `until` (design `docs/superpowers/specs/2026-11-15-escort-through-work-design.md`,
the lead's five rulings of 16 Nov at its recommendations). The verdict is still stateless, a function of this tick's bodies and objective
statuses, so there is no new column and no hash word: a mission that uses neither field has the same `sim.hash()` and `digest()` on every tick
it had before (pinned by literals recorded on `main` before the change, `mission.test.ts` "escort through the work").

- **Passes.** `stepObjectives` runs three: everything else in authored order, then each escort that has an `until`, then each `no_collateral_above`
  (`objectivePass`, a function of the definition). An escort that waits on work sees it complete on the tick it completes, whichever order the
  mission authored them in. An escort without an `until` stays in the first pass, so its events keep authored order.
- **Arrival is per tick.** Survivors are what arrive; a unit that leaves the zone before the work ends puts the escort back to waiting. Failure wins a
  tie (the second death and the last piece of work in one step is a defeat).
- **Load checks** (runtime and `tools/validate_objectives.mjs`, same literals): R1 escort-only, R2 whole and at least 1, R3 not above the tagged
  total (the validator counts placements and passengers), R4 a non-empty list of distinct ids of this mission and never itself, R5 each a primary,
  R6 never an escort, a ceiling or a score, R7 the starts-inside fault is for an escort without an `until` only (protect-in-place is legal).
- **A guard nothing can reach.** `present > 0` in the verdict is the design's backstop: with R3 the limit is at most the tagged total, so an escort whose
  every unit has died has already failed, and a mutation removing the guard cannot be seen by any loadable mission.
- **Older gap, closed (GH-1439 follow-up, PR 1495):** the validator's "needs a tag on a starting_force placement" now accepts a tag carried only by a
  `passengers` entry, as the runtime does (`tools/validate_objectives.mjs`, the `tagged` filter). Held by `tools/src/validate_objectives.test.ts`,
  "an escort whose tag only a passenger carries": dropping the passengers clause turns three of its cases red.
- **A deadline (GH-3189).** An escort with an `until` may carry `seconds`, a deadline from mission start: still incomplete on the tick the
  mission clock reaches it (`tick >= seconds x 20`), it fails; one that completes on that very tick completes, as a raze does. It is read
  off `sim.tickCount` each tick, the clock a save restores, so it stores nothing: no column, no hash word, no snapshot row, and a resumed
  mission fails on the same tick (`mission.test.ts`, "an escort with a deadline"). A loss still fails the escort on the tick of the loss.
  The saves say the same: until the deadline a save is byte for byte the save of the mission whose escort has none.
  `objectiveList` gives the row its `ticksLeft`. **The app shows it as a deadline (GH-3257):** there is ONE list of the types with
  a deadline, `DEADLINE_TYPES` in `ui/hud-model.ts`, and it names `escort`; the briefing imports it (its own copy left `escort`
  out, and `hud-model.test.ts` now fails if a second list is written anywhere in the app). So the briefing reads "5:30 limit" and
  lists a primary one under "avoid", the strip gives it the deadline line, and the feed warns at one minute, all in the texts the
  other deadlines use. An escort with no deadline is unchanged, because every reader asks for the clock as well as the type; the
  stall hint asked for the type alone, so it asks for an escort's clock too (`hintTarget`). `escort-deadline.test.ts` reads all
  of it off the real runtime. **The app is done (GH-3258 closed the two gaps GH-3257 found, for every deadline
  type):** the strip stamps the count of the objective it shows (`stripObjectives` gives it as `clock`), so a deadline that is the
  primary in hand keeps its count while an earlier row, a timed secondary say, is still counting; the big centre clock is still the
  first timed row's. The briefing's ground marks read an escort by its `zone` (its `target` is a tag, not ground), so where it has to
  arrive is marked; ground that runs off the map on three sides is drawn as the one side a unit can cross (`crossingEdge`).
  **The first mission also needs
  an epoch decision:** adding `seconds` to a shipped escort changes how an old save of that mission plays (it can fail on resume),
  and only the epoch refuses an old save. Load checks: the runtime and the schema refuse
  `seconds` with no `until` (R8). `validate:data` alone holds the two timing rules: `time_limit_s` clears a PRIMARY escort's deadline by
  60 s (`validate_time_limit.mjs`, the rule every primary clock has: a deadline exactly 60 s short of the limit passes), and the deadline
  is not before a waited objective can finish (`validate_objectives.mjs`: a `survive_until`, `hold_for` or `capture` cannot complete before
  its own clock, authored or default; every other type sets no floor). The three defaults are a copy of the runtime's, pinned by playing
  them (`tools/src/escort_contract.test.ts`). No shipped mission uses the field; Mina Sahil IV is its first user, as a separate change.


## Jurf Nadi I to IV: what authoring the plans measured (GH-1438, 22 Nov 2026)

The level script (`docs/campaign/jurf_nadi/level-script.md`) is the authority for the data; these are the facts the scripted plans and `tools/src/jn_*.test.ts` added.

- **A charge squad hunts what its SIDE has identified, from any distance.** The first identification of anything of ours by any enemy body (a
  cell's 7 tiles, the fence watch's 10) sends every charge squad on the map at the nearest identified unit of ours. The plans keep every soft unit out
  of every enemy's sight until the sniper has taken the belts from beside the road (the AMR outranges the belt's sight by 8 tiles), and a unit the camp
  builds waits at the camp until the belts are down (a belt that sees it sends all three).
- **Identification is a dwell, not a glance.** A stationary sniper or Zikit needs about 15 s on a cell at 12 to 14 tiles; the I plan's Zikit stands 40 s
  at each of two spots (the ring road, then the west edge) and every cell is found on 30 of 30 seeds.
- **A civilian is shepherded on its own.** `stepCivilians` tests each person against the soldier, so a UGV at the pen's edge frees one and a UGV among
  the six frees all six. A jeep or any carrier within four tiles takes civilians aboard (`load`), which is the stranded-transport latch's door: II's plan
  shepherds with rifles on foot and never buys a carrier.
- **A garrisoned house is out of the Lavi's line behind a workshop.** III's crew in the firing position is only in the gun's line from the lane north of
  it (17.5, 5.5): from further east the two workshops stand in the way, and the gun then spends its time on the workshop it can see. It is also the
  squad's decoy: the second push's vests (270 s) run at the nearest thing of ours they can see, and from (10,3) that is the hull.
- **`chargeTunnel` holds its clock at zero below contact level 2**, and an engineer ordered from far off walks to the nearest tile of the route, which
  for a route whose vent sits under a buried cell is the cell. IV's engineers die to the stock on a vent unless the rifles are on it first.
- **IV's yard tube reaches 16 tiles, which is the whole south of the map.** The Sarim mortar crew at (34.5, 21.5) hits the start line, the spoil field and
  the vent of route c, and every engineer that stood on that vent died to it (plus the garrison cell in the house at (29, 21), 5 tiles off). The Lavi
  has line of sight to the tube from (33.5, 27.5) (or (27.5, 27.5), (25.5, 27.5)) and killed it by 34 s on seed 6 (the worst one); from (31.5, 29.5) or the road's end it
  never does (the hesco row at y 23 is in the way), and the AMR from (34.5, 32.5) only wounds it. The plan sends the hull there once d and e are down, and the
  engineers go to c only when the tube is dead or after 90 s. After c the hull goes to (22.5, 20.5) on the west edge of the yard, outside its zone (a unit in the zone wakes
  the lee), and stays: moving it on to the hamlet's front (21.5, 14.5) put the 120 mm into the protected hamlet (Conduct 85, `keep_the_hamlet` lost).
  The camp's squads are sent on to the push every ten seconds, and the engineers wait behind the rifles (25.5, 32.5) rather than on the vent they have just brought down.
  30 of 30 on the sweep seeds (200 to 288 s) and 8 of 8 at Easier, Easier plus relief and Harder after that.
- **III's engineers must not be re-ordered every three seconds.** A fresh `demolish` order with the target list shifting as works fall restarts the walk: the plan now gives each
  engineer one structure and leaves it alone while it stands, and only orders them once they stand on the north lane (a diagonal from the start across the middle meets the south
  lane's rifles). The relief unit of the Easier plus relief reading is a loaned squad and medic that the harness sends across the middle; the plan sends them round by the east
  ground with the camp's units.


## Khan Rafid IV, Second Floor: what the level script did not measure (22 Nov 2026)

The design, the narrative sheet and the level script were written without a sim to run (`level-script-iv.md` §8: nothing was walked). Building the mission
found six things the script could not see. The first changed the mission's data; the rest are in the plan (`plans/khan_rafid_4.ts`) and in
`tools/src/kr4_second_floor.test.ts`.

- **A man in a building cannot be shot at, and the block must stand.** `selectTarget` refuses a garrisoned target ("the building is in the way"), ordnance
  bounces off a garrison (`applyDamage` returns for `garrisonedIn >= 0`), and the block falling costs 14 against a ceiling of 12. So `take_out_the_guards`
  (`eliminate_hvt kr4_guard`, two cells in the apartment) was unreachable as designed: M15 ("the plan kills both cells in cover 3 at 9 tiles") had no
  answer, and a sniper identified both at 92 s and never fired. The fix is one trigger, `kr4_second_floor_comes_down`: `group_fired block` -> `commit block`
  to `yard_gate`, on the same event as `kr4_street_wakes`. The guards fire from the window until the first shot, then walk out into the yard and the lane.
  It is label-only: two `say`s on one step replace each other, and the street trigger keeps Idit's line. The test takes the trigger out and watches the
  guards stay put 60 s after the first shot. **A text delta for the lead:** beat 3 of the briefing says the windows reach nine tiles and that the first shot
  brings the street, and is silent on the guards coming down.
- **Rifles pin the shepherd short of the yard.** Two squads sent to the one tile within four of both people stopped at (24,17) and (25,17), pinned by the
  windows, and died there in every seed tried; a breach team did the same. A jeep is immune (armour 10 against the militia's penetration 8) and is not
  pinned. The plan buys it at 50 s, the first moment the purse allows it (317 against 250 and 80 a minute); the mortar bought first (209) leaves 41 and
  the jeep waits until 207 s.
- **The stranded-person latch is reachable here and the plan avoids it.** A person who boards a jeep that is then destroyed is set down with no order and
  stands for the rest of the mission (seeds 1 and 7 of the first plan). The jeep therefore carries the breach team and the medics, so both seats are full
  and nobody else can board it. This is the authoring-level avoidance `mission-author.md` asks for; the latch itself is untouched.
- **Smoke from the carrier is free.** The breach team and the medics both carry `smoke` (45 s cooldown, range 9, radius 3) and a rider can lay it. Two discs
  on the lane in front of the rocket team's house kept the jeep alive in every seed; bought smoke (100 Intel) did the same but left too little Intel for the
  strike.
- **The jeep is the best gun on the field against the guards once they are down.** A pintle gun (pen 22, 340 a minute) that rifles cannot answer: the plan
  sends it back up the lane under fresh smoke after the people are out, to draw the first shot, and leaves it there until they are dead or it is half gone.
  Every on-foot way of finishing them was worse: an attack-move into range of a house it cannot shoot stops for the rest of the mission, the enemy mortar
  (range 16 from the north lot) covers the lane's top, and a sniper moved onto a nest was killed by the 150 s motorcyclists (a rocket does 340 against 300 hp).
- **One strike kills both guards, if it is aimed at the middle of them and they stand within a tile.** A strike does 600 times (1 - d/2): a man at one tile
  takes 300 of his 360, at half a tile 450. Aimed at one of two guards two tiles apart it killed one and left the other on 16 hp. The aim tile must be
  outside the three flagged zones by more than the 0.3-tile scatter (a strike is billed by the tile it lands on) and 2.4 tiles clear of every house, shed and
  the block (a house under the splash falls at 1040 against 1200).

Measured and reported against the level script: the technical of wave 2 does NOT run past the mortar's lot. From (47.5,2.5) it is at (42,8) after 3 s, (37.4,12.1)
after 5.4 s and (28.1,12.1) after 9 s, so T-KR4f's "one strike at (35,6.5) catches both" misses by 5.6 tiles; a strike on that road after x 35 is in `houses_e`
(5). A player who attack-moves every unit to the yard gate at t=0 and does nothing else wins 4 seeds in 30. Both people board a jeep and are counted out
together when it enters `kr4_extract` (13.3 s from the gate), so a carried arrival counts. The briefing's line "a mortar shells that block by itself while they
stand beside it" is true in its effect and not in its object: a mortar parked at (23,36) shelled the rocket team's house (5 a shot into `houses_w`, three
shots end the mission), because only a building holding an IDENTIFIED enemy is engaged, and the guards are identified only when they fire. The test pins the
effect (the ceiling is crossed by 2.7 min), not the building.
## Mina Sahil, what the playtest found (GH-1438, 22 Nov 2026)

Four missions on one base map (`data/maps/mina_sahil*.json`), plans in `tools/src/backtest/plans/mina_sahil*.ts`, the probe `tools/src/backtest/ms_probe.ts`.

- **A work is a mission structure, never a grid glyph.** `validate:data` refuses `F`, `P` and `X` in a map's rows (they are works); the town's firing positions,
  posts and workshops are `structures[]` entries of the mission. `H`, `g` and `T` stay in the grid.
- **The carry's sign is negative for an unwary route.** III's `last_cell` marks the Kornet team IV fields at (21,27.5). A marked body spawns identified and
  forfeits its ambush, so it is a plain unit that fires at the nearest forward squad in about five seconds and kills it (a Kornet round is 400 against a
  squad's 400). A forward squad sent straight at the middle crossing was lost on 11 of 30 seeds marked and on 0 of 30 unmarked; the shipped plan sends the
  pair north-west out of its sight first and wins 30 of 30 either way. The briefing's "if it was not found it fires first" is true of the unmarked cell and
  understates the marked one.
- **A tracked hull jams in the firing positions' cluster.** III's D9 driving into the south quay's cluster before the east firing position is down stands in
  the gap between the posts and the firing positions with an order on and never moves. The plan works the quay from its east edge, steals a claim held 25 s
  without progress, and sends the Lavi and the squads in once six works are left (the cellar cells run for the coast corner and stand on the last berm).
- **Heavy rounds are billed by where they land, not by what they hit.** II's flagged city south of row 30 bills 5 a near miss every 10 s: the Lavi's gun at
  the customs house (a garrisoned structure is a target even when the man in it is not), the missile team at a ring-road post and the mortar at anything
  near a crowd. The plan keeps the missile team out of reach, restrains the Lavi once Conduct reads under 76, and the sniper takes the south.
- **No hold-fire order.** IV's restraint is a positioning problem: the Lavi stands at x 40.5, where nothing it can fire at is west of the Line; a Lavi at
  x 36 reaches x 24 and lost 12 Conduct (four bills of 3, past the ceiling of 10) on seed 424242.
- **Counts a town moves** (so the next town finds them): LADDER_CREDITS 9242 -> 10212 and LADDER_STARS 92 -> 102 (four open missions), LADDER_MISSIONS
  39 -> 43, the intel pin 54 -> 57, the Roar-coin ceiling 1050 -> 1140 and the worker's 1175 -> 1275, `world.taken` 24 -> 32, the maps' count in six
  tests, and the town's own `NAMED_EXCEPTIONS` entry. A plan that banks its purse is counted by `BANKING_OVER_30_MAX` (15): II and III buy squads.

## Tutorial beats 5 and 6 can starve, and the `field` predicate (GH-1408)

Beat 5 (`read_before_you_fire`) needs four hover readings on live enemies and beat 6 (`identify_then_shoot`) a hover plus a shot at one. Neither carries a clock, on purpose: PA-12 pinned beats 6 and 12 to the lesson, and `lessons.test.ts` still holds a 720 s idle at both. A player who FIGHTS first can still empty the range before the readings are taken (the headless drive, seed 424242: the squad kills all 7 enemies the mission fields by 349 s, beat 5 opened at 40 s and never cleared), and then no input can clear either beat: the mission's 720 s backstop is the only way out. A player who hovers clears beat 5 in about 4 s, so the trap needs the fighter to ignore the panel for minutes.

The fix is a state, not a clock: a `field` predicate (`{ "kind": "field", "enemies": "none", "spawned": 5 }`), true when every enemy fielded is dead AND at least `spawned` were ever fielded (the contact in the field is 1 and the four on the range arrive when the squad enters `z_wall`, so 5 means the range was delivered; without the floor an empty field before the range arrives would skip the lesson). It is one more leaf in an `any_of` beside each leg of beats 5 and 6, never a new top-level gate, so a quiet field with enemies alive still holds both beats for twelve minutes. `fieldCensus` (`runtime.ts`) reads the sim's `side` and `alive` columns and `main.ts` feeds it every tutorial tick, read-only like `productionInputs`. A dead man stays in `spawned` because an entity entry is never removed. Beat 12 (the mortar's billed round) needs a live enemy by the clinic too: it took the same leaf in GH-2650 and reads the clinic alone since GH-1408's follow-up below.

Pinned by `tools/src/tutorial_lessons_world.test.ts` ("cleared first": the fighter, four seeds, with a control on steps that have the field leaf made unsatisfiable, and a source check that `main.ts` feeds the census), `lessons.test.ts` and `runtime.test.ts`.

**Two follow-ups to beat 12's field leaf (GH-2683, from PR 2662).**
- *A wounded man no longer holds a field beat.* A wounded man is DOWN (`sim.isDown`): nothing may fire on him (`sim.ts`, "nor at a wounded man", the `canFocus` filter and `focusStillTargetable`), and he never gets up (`woundState` is reset only at spawn), so beat 12's mortar can never bill a round on him and no lesson that needs a live enemy should wait on him. He CAN still be hovered: the enemy pick (`pointer.ts`, `enemyAt`) has no wound check, so a beat 5 or 6 hover leaf may still be met on him; leaving him out of the census only opens the field leaf sooner. Yet `fieldCensus` counted him alive, so he held the beat until he bled out (up to 60 s), under a 25 s nudge telling the player to hold a mortar that had nothing it might fire at. `fieldCensus` now takes the sim's `isDown` read and leaves a down man out of `alive`; he still counts in `spawned`, so the floors read as before. No nudge text changed: the beat now ends instead. Measured over 20 seeds of the clinic-first drive, dev's census against this one: seed 10 releases at 109.75 s against 49.8 s, seed 9 at 154.8 s against 94.85 s, 424242 at 94.55 s against 75.45 s, every other seed the same. PR 2662's "seed 12: only a wounded man left" is not what holds seed 12: a live digger crew on the range does (49.85 s either way).
- *A field mark is no longer latched.* In an `all_of`, a child's mark latched once seen, so a field leaf matched while the enemy was gone stayed set after a later spawn put one back, and a beat whose other legs came later (beat 12: the order and its 12 s) could release with an enemy alive. Beats 5 and 6 could not misfire this way: every child of theirs carries the field leaf, so one empty census releases them at once. A field census is a state, so `advance` now keeps its matches apart (`TutorialState.fieldSeen`), rewritten by every census and held between censuses; intents, events and the clock still latch in `seen`.

Pinned by `runtime.test.ts` (the census with a down man; a later spawn taking the field mark away; a roe mark still latched), `lessons.test.ts` (beat 12 on the shipped steps, both cases) and `tutorial_lessons_world.test.ts` (seed 12 releases while a wounded man is still down at the clinic; `main.ts` passes the sim's out-of-the-fight read).

**Beat 12 reads the clinic, not the map (GH-1408, 23 Dec).** The whole-field leaf held beat 12 while ANY enemy lived, so a player who emptied the clinic and left a man on the range had nothing to bill a round on, under a nudge telling them to hold the mortar. A bill needs a round landing in `z_clinic`, so only the clinic pair can end the lesson. Measured headlessly, 20 seeds each of two scripted plays (fight through the range first; walk past it), 39 of 40 runs opening the beat:

| | Before | After |
|---|---|---|
| Never released before the mission's 720 s end | 2 (seed 13 clearing, seed 14 leaving) | 0 |
| Nudged with nobody at the clinic | 7 runs, 10 to 528 s | 0 runs |
| Runs ended by the mortar's own bill | 30 | 30, unchanged |

- *The fix is a state, not a clock (PA-12 stands).* A `field` predicate takes an optional `zone`; beat 12 has one more leaf, `{ "kind": "field", "enemies": "none", "zone": "z_clinic", "spawned": 2 }`, beside the bill and the whole-field leaf. The order leg and the twelve seconds are untouched, and so are beats 5 and 6 and every player text.
- *A zone's `spawned` is who is in it now, dead or alive.* An entity entry is never removed and a dead man stays where he fell, so 2 means the pair came; a whole-map floor of 7 never proved that. A man who walked out is not counted, and a zone the census did not count never matches.
- *The zone rule is the sim's own.* `fieldCensus` calls `zoneContains`, the function the Conduct bill uses, so the lesson and the bill cannot disagree by a tile.
- *A misspelt zone is refused by `validate:data`* (`tools/validate_tutorial_refs.mjs`), because it would stall the beat silently.
- *Repeated on 30 Dec with surrender on (GH-3188):* the same 40 runs give the same table. No run took a prisoner, but a player can, and a prisoner is alive and can never be fired on, so `main.ts` now passes `sim.outOfFight` (wounded or prisoner) where it passed `sim.isDown`. This holds for beats 5 and 6 too.
- *Still true:* scripted players only; no tester has been seen in this state. A living man at the clinic still holds the beat, and the nudge then asks for something the mortar can do.

