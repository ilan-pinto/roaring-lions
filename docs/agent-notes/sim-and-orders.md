# Sim-side rules: garrisons, orders, production, wounds, economy

Moved verbatim from `CLAUDE.md` (origin/main `f946bb16`, 2026-10-25) when that file was slimmed to its rules.
The rules distilled from these passages stay in `CLAUDE.md`; this file keeps the measurements, history,
reasoning and superseded statements behind them, unedited. Nothing here has been pruned yet.

<!-- CLAUDE.md lines 301-321, section "Dev instruments" -->

- **Garrisons (GH-280, GH-34; lead rulings 2026-10-14).** A garrisoned unit fights with
  `garrison_cover` (structure JSON, default 3) against suppression and detection, not the tile's cover.
  Range, sight and the line of fire start at the window -- `eyePoint`, the footprint tile centre nearest
  the target -- while position stays the centroid (where it is drawn, where a near miss is measured to).
  `floors` (`data/structures.json`) lifts that eye one elevation level per floor above the first
  (`floors - 1`, `eyeLift`; a one-floor building adds nothing). **Not everything measures from the
  window:** tunnel and route spotting (`trailStrengthFor`, `markerSeeingRoute`, `seesTile`), the
  breach-target reach in `stepCombat` (`selectBreachTarget`'s `structDistSq`/`reachSq` read) and the
  ambush spring (`checkAmbushSpring`) still measure from the centroid at ground level, with no floor
  lift; and a garrisoned unit can still lay smoke, because `smoke` is an ability and not its weapon.
  `fires_from_building` is a weapon flag, default true; `validate_data` requires `false` on a mortar or
  rocket weapon of a unit that can garrison (`mortar_team` carries it; `mortar_crew` and `rocket_battery`
  have no `garrison` ability and carry no flag), and it is not required elsewhere
  (`tools/validate_garrison.mjs`, which also refuses a garrison stance on a
  unit without the `garrison` ability -- the runtime would silently skip it). `GARRISON_RANGE_BONUS`
  (`tuning.ts`, +1 tile) lengthens max and effective range from inside, not sight and not min range; **since
  GH-34 (lead ruling 11 Nov 2026) a structure type's own `garrison_range_bonus` (tiles, `structure.schema.json`)
  replaces it for units inside that building** (`Sim.garrisonBonus`, read by `reachSq`/`effSq`/`effRange`), so an
  apartment block (3 floors) reaches 2 tiles further and every other type keeps the one tile; an unauthored type takes
  the precomputed `WeaponStats.garrison*` fields, which is why a world with no edited JSON is byte-identical. The shipped
  table is pinned in `tools/src/garrison_range_bonus.test.ts` (`apartment: 2`); `garrison-probes.ts --reach` prints the
  reach per building. A field work's `aura.garrison.range_bonus` still adds on top. The `fire` breakdown has no garrison
  term and the range ring still draws the open-ground envelope (GH-34 acceptance 2 and 3, the next slice).
  **Corrected 30 Dec 2026 (GH-3334): both shipped on 12 Nov 2026.** The roll feed names the building's extra tiles
  (`garrisonRangeTerm`, `packages/render/src/overlay.ts`, PR 1293; the `fire` event itself still carries no garrison
  term), and a selected garrisoned unit's ring draws the longer reach (`envelopeRangesTiles`,
  `units/overlay-geometry.ts`, PR 1299). Neither includes a field work's aura bonus. A
  dead or removed occupant frees its slot; an overflow unit waits at the door, stopped, and fights.
  **The §5.7 urban target builds no structures, so `pnpm balance` is blind to all of this** --
  `tools/src/backtest/garrison-probes.ts` is the report-only instrument that can see it (the #280 raid
  and the garrisoned town; no passing band yet, L-4). Run
  `pnpm --filter @lions/tools exec tsx src/backtest/garrison-probes.ts`.

- **A big selection spreads across houses and carriers (GH-972, lead 3 Nov).** The assignment lives in the SIM, opted
  into by the player's command, not in the app: `garrison` gains `spread?: boolean`, `load` gains `carriers?: number[]`.
  Absent, the order is today's bit for bit (scripted garrison stances, AI, every shipped mission). The app sets them
  (`dispatch` in `input/intents.ts`): `spread` for two or more units, `carriers` when two or more carriers were selected.
  Why not the app splitting per-unit commands: it only sees the click's state, so a house that fills WHILE squads walk
  is lost, and it would duplicate occupancy/capacity rules the sim owns. Why it cannot desync in versus: the wire still
  carries ONE command per click, ownership-checked as before (`carriers` too), and both machines re-derive the plan
  from identical state. **`cleanCommand` (`packages/net/src/protocol.ts`) must carry the new fields or the room drops
  them silently: the sender would run a spread order and the receiver a plain one.** `snapshot.ts`'s `COMMAND_FIELDS` too.
  - **Garrison plan (`garrisonSpread`).** The named house first, then open houses within `SPREAD_REACH_SQ` (10 tiles,
    centroid to centroid, nearest first, ties by structure id), only as many as the group needs. Round-robin: each house
    in turn takes the unit nearest to it (ties by entity id), so 6 squads and two 4-seat houses are 3 and 3, not 4 and 2.
    A group that fits the named house all goes there. Seats are `garrison_slots - occupants - units already walking there`.
    Not a target: a dead or unfinished house, one owned by the other side, one held by any other side's men, a protected
    site that the player did not name.
  - **Mid-walk fill (`redirectSpread`, in `stepGarrison`).** A unit with `spreadGoal` set whose building is full (`occupants >=
    slots`, walking or at the door) looks once in eight ticks (staggered by id) for the nearest open house in reach of that
    building, counting the others bound for each, and turns to it. `spreadGoal` is written by BOTH garrison paths so a
    scripted or plain order never inherits it. It is hashed and snapshotted behind the `spreadLive` latch (the `airLive`
    shape), so no pin moved except the snapshot FORMAT pin (two new schema rows).
  - **Load plan (`loadSpread`).** Only the ground carriers of the list (an air carrier or a single ground carrier is the
    plain order). Seats are `transport_slots - passengers - riders already walking there`. Round-robin, nearest carrier to any
    rider first, each taking the rider nearest it that `seatEligible` allows (the role/wounded rule of `canSeat` without the seat
    count); each rider walks to its OWN carrier. **A carrier that fills mid-walk is NOT redirected**: the rider keeps closing
    on it and waits beside it, today's behaviour (only the garrison has a runtime redirect).
  - **A unit that fits nowhere in reach keeps today's order**: it walks to the named house (or carrier) and waits at the
    door, stopped, order kept; flagged for garrison, it moves on if a seat opens within reach.
  - Tests: `group-spread.test.ts` (sim), `net/group-spread-wire.test.ts` (JSON round trip + two machines), protocol/ownership
    tests, `intents.test.ts` / `resolve.test.ts`.

<!-- CLAUDE.md lines 339-367, section "Dev instruments" -->

- **A right-click on an identified enemy is an `attack` order, not an attack-move**
  (GH-420; `Command` `attack`, hashed `focusTarget`/`focusLost` columns). A slot
  fires on the focus whenever it is in range, in sight (or indirect) and can hurt
  it (`engageable` + `weaponHurts`); otherwise it picks as before. The unit closes
  to the effective range of ANY slot that can fire, holds across a half-tile band
  there (`FOCUS_REACH_SLACK`), and kneels if it `haltsToFire`. A target the side
  stops identifying is walked to at its last-seen tile; the order ends after
  `FOCUS_LOST_TICKS` (100) consecutive ticks below identified (re-identification
  resets the count), at once if there is no last-seen point, and when the target
  dies, garrisons, boards or goes underground. The unit is then an ARRIVED
  attack-mover that holds (`sweepOrder` 0), so `stepSweep`, the closing rule, does
  not sweep it on. Any other order naming it, or a rout, releases the focus; a
  refused `attack` changes nothing. Not every enemy click is the order: Shift
  keeps the appended attack-move, armed Move moves, and in a mixed selection the
  units that cannot hurt or aim at it attack-move to its tile -- a loitering
  munition always, since `canFocus` refuses kamikaze shooters (R-25:
  `stepKamikaze` steers them). If someone can focus it and nobody can hurt it, the
  click is refused (`intent.cantPenetrate`, the deny cue). The ROE tier is read at
  the target. The order picks the enemy by `Renderer.unitAtScreen`'s body segment
  at `ORDER_PICK_RADIUS_TILES` (0.5, R-23); the 1.2-tile default is the left-click's,
  so ground a tile from an enemy is still an attack-move. A picked enemy does not
  switch off PA-14's wall rule (R-24): only a focus beats the building. A
  garrisoned unit keeps its post on an enemy click (R-20), but a click that
  resolves to a building or tunnel tile, a wall pixel included, can still send it
  an attack-move that walks it out (R-21). `__lions.cursorKey()` reads `attack-*`
  when some selected unit can hurt the target, `advance-*` when nobody can focus
  it, and `blocked` when nobody can penetrate it. The sim's public `canFocus` and
  `focusHurts` are the app's only filter; do not re-derive "can it hurt that" in
  `intents.ts`.

<!-- CLAUDE.md lines 480-505, section "Dev instruments" -->

- **The brigade account is a second save, not a ledger key.** `lions.brigade.account`
  (`packages/app/src/brigade-account.ts`, the only reader and writer) holds credits and
  what they bought, and it SURVIVES `?fresh` on purpose (spec 2026-09-15 §4.1): a second
  campaign starts with the brigade you built. Reset it from the brigade screen, twice.
  A victory pays `creditsFor` (`packages/sim/src/credits.ts`, integer-only, never called
  by the sim) only for improvement over what that mission paid before IN THIS CAMPAIGN;
  since GH-330 (PR #378) the improvement record is per campaign, cleared by "New
  campaign", so a fresh campaign pays again (the whole catalogue is reachable by play in
  ~12 campaigns), while a replay inside one campaign still pays only improvement. Only an
  OPEN mission pays, so booting a locked mission by URL earns nothing. `pnpm playtest`
  pins the optimal ladder's total (`LADDER_CREDITS`) beside the star gates, and checks
  that campaign 2 pays it again. The tutorial
  pays nothing: it produces no ledger keys, so `main.ts` gates the payout on
  `mission.ledger.produces` rather than a name list. Buying an unlock deducts and records
  `unlocks`; it writes no grant. A KDF unit's `upgrades` tracks (spec §4.3) are applied by
  `@lions/data`'s `applyUpgrades` before `addUnitType` — in the app, the playtest harness and
  the balance backtest alike — so the sim never learns a tier exists. `pnpm playtest` replays
  every plain victory at max tier and requires the outcome class to hold; `pnpm balance` and
  `validate_balance.py --max-tier` run the §5.7 targets and the cost curve at max tier too.
- **Branched tiers (GH-1384 slice 1; design `docs/superpowers/specs/2026-11-17-branched-upgrade-tiers-design.md`).**
  A track's LAST tier may carry exactly two `branches` sharing its price (`tools/validate_branches.mjs`: B1-B7 per
  branched track, the hand-written `BRANCH_CEILING`, the C1 cap of one branched track per unit). Thirteen KDF
  units branch one track, every number a shipped tier-2 or tier-3 one. `applyUpgrades(unit, tiers, picks)` takes
  the pick per TRACK as a REQUIRED third argument and stops below a branched tier with no pick, so an unpicked
  tier 3 is never free stats and never both; every max-tier pass runs a uniform branch vector (`maxPicks(u, 1|2)`:
  the cost curve's `--branch=1|2`, `pnpm balance`'s two max-tier tables plus each target's mixed vectors, and the
  playtest's `(max tier)` and `branch 2 (max tier)` replays). The stores hold the pick keyed by (unit, track): the
  account's `picks` and `legacy` (`ACCOUNT_VERSION` 3), the wallet entitlement's `branch` and `legacy`
  (`ROAR_VERSION` 2). The migration gives a store's old linear tier 3 branch 1 and a legacy marker with no number,
  which offers ONE free Switch or a full Return (`branch-legacy.ts`; a Return refunds only the LEGACY stores, the
  lead's R12). The guard is `packages/economy/src/branch-exclusive.test.ts`. Until the Garage draws the fork, its
  one Buy buys branch 1 (`GARAGE_BRANCH`), and a room seat's branched tier 3 fields branch 1 (`seatKitPicks`).
- Two ROE facts a visual check needs: **three maps carry `m` civic-hall tiles (`hall`, the O10 replacement; the type was `mosque` until 2026-09-06) — `beit_sahwan_outskirts` (9),
  `marj_perimeter` (4) and `wadi_halam_basin` (9), counted 2026-09-03 from the
  map rows; this line said "only `wadi_halam_basin`" until then** — so the
  protected-target X (keyed on the STRUCTURE's `roe_penalty`, `input/intents.ts`
  `isProtected`) is reachable on those three and nowhere else unless a mission
  declares `roe.flagged_zones` or `&roe` supplies one. Tel Marum's town buildings are `#`
  (`concrete`, penalty 3), so they read as the *costly* tier, not protected.

<!-- CLAUDE.md lines 598-600, section "Dev instruments" -->

- `pnpm balance` runs the §5.7 backtest; `tools/src/backtest/urban-only.ts` is the fast urban-ratio calibration loop.
- The determinism golden hash lives in `packages/sim/src/determinism.test.ts`. It changes only when sim code or tuning changes deliberately — update it in the same commit and say why.
- Combat tuning lives in `packages/sim/src/tuning.ts`. §5.7 targets outrank §5 formula text.

<!-- CLAUDE.md lines 627-631, section "Dev instruments" -->

- **Production is a serial line per camp, keyed by side (F4, GH-183; closes GH-136; G3 Q3).** A `camp` structure (and, for side 0 only, `player_start` when the mission has none) is one `ProductionLine` (`packages/sim/src/production.ts`): one item in progress for its `build_time_s`, the rest waiting (at most `MAX_LINE_QUEUE` 16, at most `MAX_PRODUCTION_LINES` 4 lines a side), the price paid at queue time and refunded in full on a cancel. The clock pauses while a living, surface, ground enemy stands within `CONTEST_RADIUS_SQ` of the exit (aircraft do not contest). A rally point is a per-line no-sweep `attackMove` (D5). A dead camp keeps its line's index and loses its queue. `requestBuild`/`canBuild`/`cancelBuild`/`setRally`/`clearRally` take `(…, line?, side = 0)` and travel as `Command`s (`build.line?`, `cancelBuild`, `setRally`, `clearRally`); `applyQueued` asks `isHumanHeld(c.side)` and passes the side (N3, GH-741; it skipped `side !== 0` before), and `validateCommand` admits `build`/`cancelBuild`/`setRally`/`clearRally` in an economy room (KDF v Sarim; each seat its own side, a forged side dropped) while fire support stays dropped in every versus room (it acts for side 0), and so do field works, except in a field-works room: the host's `fieldWorks` option, annihilation and KDF v KDF only (the lead's ruling, 18 Nov 2026), where a works-only runtime (`MissionContext.worksOnly`) prices each seat's `raiseWorks`/`cancelWorks` for its own side from a 1,000-logistics purse with no income. A versus economy room boots a `MissionRuntime` from `data/versus/<map>.json` through `buildMatchWorld`, ticked only by `matchTick`; a runtime with no objectives never ends by itself. `built` carries `side` and the app filters to the viewer's side (`isOwnSide`; the announcer takes viewer 0, the tutorial `!== 0`). An enemy side buys through `enemy.production` (`spendDown`, D8, the same `requestBuild(unit, line, 1)`), but **no shipped mission gives side 1 a camp (D7), and `validate:data` refuses `enemy.production` on one while D7 stands** (the shipped `unitInfo` answers KDF only); `pnpm --filter @lions/tools enemy-production:probe` is the report-only witness. `economyHash` folds every line, so the four economy/digest pins moved once (`e0c39d39`); the sim pins did not. Numbers and the D-list: `docs/campaign/economy/production-numbers.md`.
- **Which `pnpm versus:probe` invocation is the bar.** A plain `pnpm versus:probe` runs 48 seeds on all `VERSUS_FAIR_MAPS` (four when this was written, seven today) in all three pairings, so it prints cells nobody is offered (Beit and Milh faction cells; only the mirror is offered there) and 48-seed readings inside sampling noise (Tel Marum Sarim-friendly read KDF 68.8% at 48 seeds and 55.2% at 96, the same seeds extended). The bar is 96 seeds, on offered cells only: the mirror on the four fair maps (`--maps=beit_sahwan_outskirts,tel_marum,wadi_tarfan,milh_flats --seeds=96`), and KDF v Sarim on `FACTION_MATCHUP_MAPS` (Tel Marum, Wadi Tarfan) as placed force, `--economy --seeds=96` and `--tunnels --seeds=96` cell 3. An OUTSIDE on Beit or Milh KDF v Sarim, or on any cell at 48 seeds alone, is not a failure of the bar. The 26 Oct reading on main (GH-816's rebalance) matches at 96 seeds cell for cell. **3 Nov 2026:** the KDF seat's economy plan now includes a rescue plan (`--rescue-buy`, default `opening`: the medic team is bought first, in the first round, and walks to a station behind its line; `reserve`, `before`, `save`, `after`, `off` are the other readings, `after` and `off` byte-identical to main). The readings are in `docs/campaign/economy/production-numbers.md` section 6: `opening` puts Economy / Tel Marum / Sarim friendly at 67.7% (96) and 63.0% (192) against main's 60.4% and 59.9%, and main already reads that cell on the line at today's head.
- **The weekly versus drift read (GH-2950, `pnpm versus:drift`, `.github/workflows/versus-drift.yml`).** Report only. Wednesday night
  on dev it plays every room a lobby can open, read from `@lions/net`'s own lists (32 on 22 Dec 2026), both ends attack-moving on a
  fixed seed block, and warns when the 95% range of the leader's share lies wholly above 60%. **Silence is not proof of balance**: a room
  truly at 62% warns only about one time in four, at 65% about nine in ten. The first read warned on none of the 32, and 2,400 fresh
  seeds then put the Milh Flats camp mirror at 62.9% west (61.0 to 64.8) and the Beit Sahwan points mirror at 61.3% east (59.3 to
  63.2). So re-read a room near the bar on fresh seeds before calling it fair. A red run means a room could not be read, not that one
  drifted. The seed block (`SEED_FROM`, 300000 to 300959) is for judging: a seat or force tuned on it moves the block. A flag row the flag decided in under 70% of its games is named a **plain fight** (GH-3286): the attack-move script rarely carries a flag home, so such a row says nothing about flag play.
- **APS stock (GH-884, lead ruling 5 Nov 2026, option B).** `hull.aps.reserve` (integer, rounds beyond the ready magazine) and `rearm_s` are optional; a type without `reserve` keeps the unlimited 8 s reload byte for byte (`apsReserve` -1). A reload draws `min(magazine, reserve)` from the reserve, and a Lavi with both empty skips the intercept block with no rng draw. One round returns per `rearm_s` of quiet (`stepApsRearm`): REGEN_DELAY_TICKS since the last threatening hit (`lastDamagedTick`) AND since the last APS engagement (`apsLastTick`, because an intercepted round never writes `lastDamagedTick`); it goes to the reserve first, then tops up a part-spent magazine. An owned repair aura refills magazine and reserve on the tick `stepUpkeep` mends the components. `apsReserveLeft` and `apsRearmClock` fold into `hash()` behind `apsStockLive`, set when a type with `reserve` registers and NEVER keyed on `hasAps` (the golden d_tank has an APS; `aps-stock.test.ts` goes red if it is). So the golden flat/relief/orders, economy and runtime pins held until `mbt_lavi` took `reserve` 9 / `rearm_s` 30; every room that registers the KDF roster then folds the block (the versus and match-world pins moved, with the fold disabled the old values read back). The unit card and chip read "APS 3/3 +9" (`selection.chip.apsReserve`); the bot observation lists no APS. `APS_STOCK_WORLD_PIN` (determinism.test.ts) is the replay that sees the block. The versus readings after the Lavi edit are in the PR body for GH-884.
- **The officer slot (GH-298, officers S7).** A mission offers a slot (`officer_slots`, 0 or 1, absent 0; `officer_at`, a marker); `MissionContext.officer` (`{ unit, replaces? }`) fills it. No shipped mission offers one and no deploy screen passes one yet, so nothing shipped moves. `start()` spawns him LAST, after the `startingIds` snapshot (credits never price him) and before `noteSpawnRises`, at `officer_at` or the first `starting_force` placement, or on the nearest ground clear of every body (`clearSpotFor`, not `Sim.freeSpotNear`, to which a foot unit is no body at all). He is in `playerIds` (commanded, seen) and in `officerIds`, which keeps him out of `isLost` (so `lostByType`, the ledger's `lost`), the wipe (`forceWiped`: an officer alone has lost) `fieldedCount`, and the `checkEnd` roster and survivors; `officerOutcome()` is what the app writes his record from. `replaces` is N-2: the first placement of that unit with no `tag` and no `group` fields one body fewer than it would have (a thin roster counted) and its ledger draw stays in the pool; with no such placement `start()` refuses him, so on `mina_sahil_4_clearance`, whose one Lavi is an escorted unit, he cannot be sent with `replaces`. Nor may he take the place of the only body the force fields (an officer alone has lost, so nothing could lose that mission): `start()` throws, after the force is placed, so a deploy screen must not offer `replaces` there. Pass the unit id AFTER `resolveUpgrades`, or `start()` refuses it. The runtime row `officerIds` is `when: 'officer'` and the `digest()` fold is gated the same way, both on the CONTEXT and never on `officer_slots`: keyed on the mission, the first slot a shipped mission got would refuse its old saves. The officer is a start input (`StartInputs.officer`), so a save and a replay carry him. A fallen man of his team (D2) is a `wounded` entity that never joins `playerIds`, so he cannot reach the roster or the losses; `bornOfOfficer` is there for whoever changes that. Pins: `OFFICER_RUNTIME_DIGEST_PIN` and the officer schema digest in `officer-slot.test.ts`.
- **Observed fire and the priority call (GH-298, officers S6).** Both are the fires officer's, and both ask `Sim.canObserve(id, x, y)`: alive, above ground, not pinned, not wounded, the point on the map, inside his sight and in line from his eye (a window's lift included; a man riding in a carrier can). **Observed fire:** when a side-0 indirect round (`INDIRECT_MASK`) misses, its scatter radius is multiplied by the smallest `observerScatter` of the side-0 observers who see the target; it never stacks. The hit roll and the two draws are untouched, so with no observer in the world (`officerLive`) no byte moves. **The call:** `priorityCall { side, x, y }` is a runtime command, refused in every versus room and in setup. `requestPriorityCall` charges it and queues a `callStrike` of profile `FS_PRIORITY_CALL` (an air strike at half the scatter) with the officer as caller. The first is free, later ones cost an air strike's 250 intel, 1200 ticks apart (`tuning.ts`; the type loader refuses a unit file that says otherwise). A refusal changes nothing; an accepted call is spent even if he falls before the sim applies it. `priorityCalls` and `priorityReadyTick` are `when: 'officer'` rows, folded into `digest()` only once a call was made. The witness world is `PRIORITY_WORLD`.
- **Officers, four edges (GH-298).** (0) An order (`rally`, `assaultOrder`, `digIn`) from an officer who is carried or garrisoned is refused (`carried`, `garrisoned`), as his aura is off there: command has to stand where it can be shot (Q4). The fires officer's priority call is not one of these and still works from a window or a hull (`canObserve`). (1) A restore refuses an officer column that is set while `officerLive` is false, a `dugIn` above 3 (it indexes the cover tables), a negative `digSettle` and a `bornOfOfficer` that is no unit (`snapshot.ts`, `OFFICER_COLUMNS_AT_REST`): a new officer column joins that table. (2) A world holds ONE type with an `assault_order`, because an assaulted unit keeps only its window's end ticks and reads the numbers off that type; `addUnitType` throws on a second. So an officer's service record patches his own type before it is registered, and never registers a patched copy beside it. (3) A work rate that comes or goes mid-job moves the bar: progress is ticks done over ticks needed NOW (`workTicks`), so a demolition or a tunnel charge jumps on by 10/7 when Dalia arrives and back when she leaves, and no work done is lost. That is the spec's formula, left as it is.
- **Wounds and rescue (GH-707).** A squad with `hull.wounds` sheds a one-man `wounded` entity at each figure-share crossing; he bleeds, crawls to cover, and is treated, carried (`can_carry`) and admitted at an `aid` structure, then rejoins his squad weaker (`scars`). 21 shipped unit types carry `hull.wounds` (civilians; Sarim `atgm_cell`, `charge_squad`, `digger_crew`, `manpad_team`, `militia_cell`, `mortar_crew`, `recoilless_team`, `rpg_team`, `sarim_rifles`; KDF `at_nlos_team`, `at_team`, `breach_team`, `demo_squad`, `inf_grenadier`, `inf_medic_squad`, `inf_squad`, `mortar_team`, `recon_zikit`, `sniper_team`, `yahalom_squad`) and every shipped mission fields at least one (no `data/versus` file does, but the KDF and Sarim doctrines field wound-carrying infantry). The medic call (`rescue` ability) is reachable in shipped play through `inf_medic_squad` (the Nemala medic team), loaned in every campaign mission's starting force but the tutorial (PR 905 / PR 908; before them it was placed once, in `beit_sahwan_breach`); `veh_ambulance` and `air_medevac_heli` are placed nowhere. Every wound column -- and `removed`, which evacuation and admission now write -- folds into `hash()` only once a wound-related type is registered (`woundLive`, the `airLive`/`fwLive` deferred fold), so no pin moved; `WOUNDED_WORLD_PIN` in `determinism.test.ts` is the replay that sees the block. Rules: `sim.ts` `stepWounded`/`stepMedics`/`stepAidPosts` (and `applyDamage`'s share crossing), pure helpers in `wounds.ts`, numbers in `tuning.ts`. Conduct: `mission.ts` `stepRoe` pays +2 per enemy and +3 per civilian wounded the player admits or evacuates (once per man, +10 a mission, never past 100; `roeGain` event, folded into `digest()` only when non-zero), charges 3 for player fire killing a down enemy (not a bleed-out), and a downed civilian's 8 at his death, never the hit. A rescued man is not lost (`isLost`), and since the lead's ruling of 20 Nov 2026 (GH-1380) neither is any side-0 body a mission script removed (a `remove` trigger; an abduction takes side-2 civilians only, so it never reaches these counts): `isLost` is a death alone, read by `lostByType`, `startingHome` and the ledger's `mission_results.lost`. The all-lost wipe reads `outOfTheFight` instead, the pre-ruling predicate, so a removed body still counts as gone for the wipe and an ADMITTED or GONE wounded man still holds it off. The lead's roster ruling of the same day: such a body comes BACK onto `roster.surviving_units` as a survivor (`checkEnd`; a loaned one still goes to the lender, L-1), and so does a unit downed in place and rescued (ADMITTED or GONE at the end; before it, every body off the board was skipped). A man an abduction took is MISSING (`isTaken`, a derived read: removed, not rescued, in a fired `abduct` trigger's `captives`): `checkEnd` appends him to the app-side key `roster.missing` beside `roster.surviving_units` (written only when non-empty), he gets no memorial and his slot is no vacancy. No shipped path reaches it: `start()` refuses a non-civilian captive and `stepAbductions` takes side 2 alone. A map marker `wounded_evac` is side 0's evac point. **Versus (the lead, 30 Oct and 3 Nov 2026):** the Nemala medic team was opened to the KDF versus menu on 30 Oct and held out again the same day (PR 907: the probe's ruled buy rule delivered 0.0 medics a game, and `--rescue-buy=opening` left 60/40 on Tel Marum Sarim friendly while returning almost no one). On 3 Nov the lead ruled it ON, in its own PR with a fairness check: `inf_medic_squad` is the last tile of `data/doctrines/kdf.json`, out of `VERSUS_HELD_UNITS`, at its own 295 / 18 s / population 1; `veh_ambulance` and `air_medevac_heli` stay held and on no menu; Sarim has no rescue unit. In a versus economy room the camp is the drop-off: `standMapStructures(sim, map, true)` gives the `camp` type its `versus_aid` block as `aid`, and `Sim.aidSideOf` lets a NEUTRAL aid structure work for the side it produces for (no owner, so no field-works fold and not a target). A mission's camp admits nobody. In a room `rescue` targets only the seat's own side's wounded (`validateCommand`), and a rescue unit keeps no side alive (`armedStanding`). The probe's rescue arm (`pnpm versus:probe -- --economy [--rescue-buy=opening|reserve|...]`) and its readings are in section 6 of the production-numbers note. The model's `order` verb `rescue` takes an id from `observe`'s `casualties.mine` (a wounded man is not a unit, so it used to be refused as "not a contact"), and `tools/src/net/arena-prompt.md` names it. A bot or model buys one with the `build` verb (GH-954, PR 986). Numbers: `docs/campaign/economy/production-numbers.md` section 6. Spec `docs/superpowers/specs/2026-10-22-wounded-rescue-design.md` (§0 rulings win), plan `docs/superpowers/plans/2026-10-22-wounded-rescue.md`.
- **The drag (GH-3158, lead, 24 Dec 2026: "build the medic").** A medic who comes within his 2 tiles of a DOWN man in view walks right up to him (the lead, "Yes, walk up": `DRAG_HOLD_REACH_SQ`, 0.35 tile; straight at him with no flow field, so only when every tile of the rectangle between them is open to him, else he is taken from the 2 tiles: a route round a wall or a ridge leaves the reach and the man bleeds; at most `DRAG_WALK_UP_TICKS`, 5 s), takes him aboard, kneels `DRAG_KNEEL_TICKS` (8, 0.4 s; a pin or an order ends it at once) and then pulls him (`MED_DRAGGING`, `drag_speed_mult`) to `dragTile`: the nearest open tile within `DRAG_RADIUS_TILES` (2) that no IDENTIFIED enemy's direct-fire weapon can see into, else the nearest with cover `DRAG_COVER_MIN` (2), else no drag. The pull is a short straight walk: a tile also has to be within 2 of the tile he takes hold from, with every tile of the rectangle between open, so a tile behind a wall is never reached the long way round (sim-guard review, 25 Dec: up to 10 tiles of it before). A man aboard does not bleed. He is put down at the medic's feet and treated. A pinned medic does not drag and lets go of one; `DRAG_MAX_TICKS` (20 s) ends one that cannot arrive; a medic who stops to treat or take hold drops `attackMove`, `sweepOrder` and `engaging` (without it `stepSweep` takes him for an arrived sweeper and walks him at the enemy, man aboard); any order, rout or delivery ends it through `medState`, and `stepMedics` re-reads a loaded medic's speed. A drag cut short by an order or a rout leaves the man ABOARD and still DOWN, as any medic's passenger is carried however he got there: he is delivered untreated, and with no drop-off the medic treats him where he holds, still aboard, over the usual `treat_s` (`treatAboard`). Indirect fire and enemies not identified are not counted, on purpose, so a "safe" tile can still be shot into. The drag ends at the tile's centre. When the medic already stands there it is the kneel and one tick. The bleed is already paused on the walk up for his own side's men and civilians (`woundTended` is by distance); an enemy's man on a `rescue` order bleeds until he is treated. Design and measurements: `docs/superpowers/specs/2026-12-24-medic-pull-first-design.md`. **Not under fire from more than a tile off** (the lead, 25 Dec): a medic with any suppression left on him and more than 1 tile (`DRAG_FIRE_REACH_SQ`) from the man neither walks up nor pulls; he treats from where he is, ordered or not. It is decided on the way in, so a medic already treating does not get up to pull when the fire stops. Anything that starts the job afresh asks again: a repeated `rescue` order on the same man, a new order that sends him away and back, a rout.
- **The nearer medic (GH-3158).** A free medic takes a fallen man from one of his own side still walking to him of his own accord when his walk is shorter by `MEDIC_TAKEOVER_COST` (30 flow-field cost units, 3 open tiles); the margin stops two trading him, and measuring the walk, not the straight line, stops a medic behind a wall taking him. A pinned medic takes nobody over. One treating, dragging or carrying keeps him, and so does one the player sent (`rescue`: its walk is `medState` `MED_TO_WOUNDED_ORDERED`, a state and not a new column, so earlier saves still load; a formation's casualty call is the sim's own choice and can be taken).
- **The far man (GH-3158).** Past 8 tiles (`MEDIC_FAR_SQ`) a medic picks a fallen man only when `tileWatched` says no identified enemy can see his tile and there is a route to him, and looks once a second (`MEDIC_FAR_PICK_EVERY`, staggered by id), not every tick. Once on his way he does not turn back. A `rescue` order is not filtered. A tending medic takes the man it leaves the squad for in the same tick: a far one the next idle pick would not see, and a near one it would defer. While a far man of better priority (own before civilian, D2) waits for his tick, the medic picks no worse one.

---

- **Vehicle health (GH-560; the lead's four rulings, 27 Oct, GH-858 comments).** HP alone ends a vehicle. A penetration of a hard hull costs `penetrationHpCost(maxHp, damage, shift)` (`packages/sim/src/vehicle-health.ts`): `max(damage, floor(maxHp x PEN_HP_FLOOR) x (PEN_HP_OVERMATCH_DIV + shift) / PEN_HP_OVERMATCH_DIV x min(damage, R) / R)`, `PEN_HP_FLOOR` 0.34 (22282), `PEN_HP_OVERMATCH_DIV` 60, `shift` the 0-30 overmatch shift (`overmatchShift`), `R` = `PEN_HP_REF_DAMAGE` 85.0 (5570560; GH-868). So 3 hits, or 2 at shift 29 or 30 (0.51 at 30; two hits pass the bar from shift 29), for a round of 85 damage or more. **Below R the floor is scaled by `damage / R`** (integer, `((floor * damage) / R) | 0`, exact in a double): a flat 34% made a technical's DShK (damage 40) kill a Peten in 3 hits (199/200 in 8.3 s against main's 110/200 in 13.7 s) and kill a Remetz in 2.7 s (main 9.6 s). At R = 85 those read 173/200 in 18.9 s and 6.5 s, and every row the design table pins (ZU-23 v Peten = 3 hits, 30 mm, chain gun, the 380 loiter warhead) is unchanged. R = 85 is the largest R that leaves them alone: R = 100 moves a versus cell to 60.4%, R = 125 the ZU-23 to 4 hits. A penetrating weapon of damage 0 would cost 0; none ships (`spg_cluster`'s submunition carrier bursts before the penetration path). The witness is `sf2` in `vehicle-health-probe.ts` and its two gates in `vehicle-health-probe.test.ts`: nothing else, not balance, playtest, the versus arms or a pin, sees this change (measured byte-identical). The MANPAD half of GH-868 (one MANPAD cost 300 of a Peten's 640 and fires one missile per window: 0/200 against main's 43/200) was NOT a floor effect: the lead's 28 Oct ruling raised `manpad_team`'s warhead to 420 (data only; two hits kill a Peten or a Yanshuf; the same Peten hover reads 49/200 destroyed, 125/200 destroyed-or-grounded). A hit that rolls a mobility kill lands the aircraft and the air-only MANPAD cannot engage it, so read `destroyed` together with `destroyed-or-grounded` and `intact`: `pnpm vehicle-health:probe -- --only=s6`, gated by `vehicle-health-probe.test.ts`. Any unit-JSON edit re-rolls the sign of `snapshot-rejoin.test.ts`'s mirror digest (it folds in `shippedContentDigest()`), so its premise seed was re-picked. It applies on EVERY penetration path: the gun/missile tail of `resolveHit`, the kamikaze terminal strike (`stepKamikaze`) and `beamStrike`. Leaving the loiter drone at its weapon damage (17%) was the first draft and was a silent nerf (1-3 drones killed a Lavi 0 of 200): ruling S-1. `rollComponent` keeps its ONE draw on the shooter's stream (so every later draw is where it was) over weights that total `92 - shift`; `'catastrophic'` and `COMP_CATASTROPHIC` are deleted. **Never remove the draw**: it would shift every stream. A hard hull is any unit whose front plate is 30 mm or more (16 at the base commit; `tools/src/vehicle_health_bounds.test.ts` census). Ruling 3 has two side effects, both pinned in `vehicle-health.test.ts`: a bounce that `threatens` (`splash > 0 || penetration >= armorSide`) writes `lastDamagedTick`, restarting the 10 s regen delay, and `stepFieldFix` (a stuck hull's crew fix) and the workshop's component repair read the same field, so a threatening bounce postpones both. A round that could never hurt (a rifle on an MBT) does not. The cannot-penetrate fallback is kept (ruling 4). `hull.hp` is bounded by `"maximum": 32767` in `unit.schema.json` (`fx.from` wraps above it; `vehicle_health_bounds.test.ts` also asserts `hp * 65536 < 2^31` at base and top tier). No new column, no new per-tick work. Two public reads serve the card (GH-560 follow-ups, card/DOM only, nothing hashed): `Sim.penetrationsToKill(shooter, target, weaponId?)` is `ceil(hp / penetrationHpCost(...))` over the plate `presentedArmor` shows that shooter, null for a soft or swarm target or a weapon `weaponHurts` refuses (so it tracks `focusHurts`/`canFocus`); the fire panel prints the fewest across the selection and the Engaging line prints the unit's own (`hud.fire.hitsToKill`, "~3 penetrating hits to kill"). `Sim.ticksSinceDamaged(id)` is the age of the hit that zeroes `fieldFixTicks`; the card adds "repair reset — under fire" beside "Repairing m:ss" for `REPAIR_RESET_CUE_TICKS` (40, `ui/combat-state.ts`) after it. The hit count follows the face shown NOW, so it moves as the hull turns (Spike on a Lavi: 3 on the front plate, 2 on the side or rear).
- **The ordered repair (GH-10 S2; design `docs/superpowers/specs/2026-12-20-repair-resupply-design.md`, the lead's D1 to D14).** `{kind: 'repair', ids, target}` sends a unit whose type carries BOTH the `repair` ability and a `repair` block (`demo_squad`, `dozer_d9`) onto a living, damaged, own-side ground vehicle on the surface (`repairGate`; the public `canRepairHull` is the app's one filter, as `canFocus` is for `attack`). A refused id changes nothing (GH-420), so `repair` joins the woundLive, fmLive and focus dispatch exemptions; any later order to the repairer drops the job, an order to the hull does not, and when the job ends the repairer holds. `stepRepairers` (after `stepMedics`, before `stepFormationMarch` and `stepMovement`) walks each to the nearer open flank point (footprint centre + side normal x (hull half-width + repairer half-width + `REPAIR_FLANK_CLEAR`)); a D9 is a separation body, so it prefers a flank no other ground vehicle stands on (`repairFlankTaken`: without it a parked tank on the nearer flank held a D9 short of reach for good); it stops it once within `REPAIR_GAP` (0.5 tile) of the hull's capsule, capsule to capsule for a D9. The clock belongs to the HULL (`repairStep`, `repairTicks`, `repairBy`), worked by the lowest-id repairer in place (`assignRepairers`, in `stepUpkeep`): rates never add, and a stand-by takes over with the clock where it was. STUCK is the crew field fix at `REPAIR_FIELD_FIX_RATE` 3 (30 s); GEAR and GUN are `component_s` (30 s) each, counted in `stepRepairJob` after `stepFieldFix`; HP runs at `hp_per_s` to `hp_cap` in the regen branch (the max with the aura, not through `stepAuras`). A move by the hull, no repairer left in place, a hit on the hull, or a hit on ANY repairer ordered onto it and adjacent this tick, moving or not (`repairCrewHit`, §2.5) zeroes the step clock; a repairer hit also pauses the hp rate for the regen delay. A workshop clears the states, which the step re-read then zeroes. A stuck repairer takes only a hull it is already beside, and one stuck on the way gives the job up (it could never arrive). Events: `repaired` with step `gear`, `gun` or `done`, the `done` once a hull, from its worker (`repairBy`) only; `repairJobOf(hull)` is the card's read (its `rate` is 0 while the hull moves and the clock is held). Everything folds into `hash()` behind `repairLive`, set by the first accepted order, so no older world moved; `REPAIR_WORLD_PIN` (`repair-world.test-helper.ts`) is the replay that sees it, and the snapshot witness's `ordered repair` world moves its five rows. Since S3 the wire carries it (`cleanCommand` rebuilds `ids` and `target`; `validateCommand` takes own repairers onto an own-side hull) and every versus room closes it twice, as `tend` (D9): the receiver drops it when `world.versus`, and `versusRoster` registers the engineer and the D9 through `withoutRepair`, without the block, so the sim refuses it there too; the `repair` ability, and with it the passive field-fix assist, stays. Only those two types change, every other one is the shipped object by reference, so no versus pin moved. Opening it is a versus probe away; the MCP verb stays withheld. The UI order is S4. **`pnpm balance` is blind to repair** (no target issues the order); `pnpm repair:probe` (`tools/src/backtest/repair-probes.ts`, S5) is the report-only instrument, 60 seeds a row: (a0) the stuck, gun-out Lavi at 30% left alone, (a) the same with a demo squad ordered on, (b) the hull and (c) the repairer hit every 8 s by an in-memory harasser whose round bounces off the Lavi but threatens it, (b2) and (c2) the same on a hull that starts slowed rather than stuck (a stuck hull under fire only ever runs the crew fix's clock, so only these two see `stepRepairJob`'s own hit checks), and (d) the §5.7 urban 2:1 with a hurt Lavi (slowed, gun-out, 40%) going in with the second wave at 120 s, unrepaired and repaired, a win counted on the rifle squads alone. Row (d) cannot read D4 (the 0.85 ceiling): the town cannot hurt a Lavi, so an 85% hull and a whole one fight the same there. No band; its test asks only whether the instrument sees a rate, lands its hits and builds its arms. **Row (e), the ceiling (D4; 28 Dec).** Row (d) cannot read the 0.85 ceiling, so row (e) does: open ground, a Lavi at 40% repaired for 120 s to 0.70 (no order: the field regen's own cap), 0.85 (shipped) or 1.00, then sent onto four `atgm_cell`s. Read at 60 seeds: 35, 37 and 37 won; the Lavi dies on 2.75, 3.23 and 3.64 rounds through it. A step of the ceiling buys about half a penetration and two fights in sixty, and 1.00 buys no fight over 0.85. Four cells is the instrument's choice (two read 53 won at every ceiling, six 9 to 12); one fight and one enemy type, so a reading and not a law. **A repair order holds a demolisher (GH-3290; the manager's ruling of 28 Dec 2026).** Both shipped repairers are demolishers, and a repairer in place stands still, which is all `stepDemolition`'s automatic search asks: on dev the house beside the hull came down (any building the search does not spare, a neutral one as an enemy's, with a tile centre within 2 tiles: 100 ticks for the engineers, 40 for the D9's blade) while the repair ran on to its end. Now an accepted `repair` puts a demolisher in the breach's own held mode (`repairHolds`: `demoMode` 2, `DEMO_MODE_BREACHED`), worker and stand-by alike, so it sets no charge through the job AND after it, until an order sends it somewhere (`breachOrderEnds`) or a `demolish` designates a building, which works at once. A queued move releases it when its leg is TAKEN (`advanceLeg`), not when it is clicked: a queue can still be lost to a halt or a refused door, and then nothing has sent the team anywhere. So one walk after a breach or a repair ends one way, plain or Shift (the manager, 30 Dec 2026, applying the same ruling to queued orders). The click leaves a breach under way and a demolition designation standing. `halt`, a held stance and a fire order take it off the job and keep the hold, exactly as after a breach. A squad on a breach that is ordered to repair ends the breach with no charge and is held; one already held since a breach stays held (the repair order used to release it). A repairer that cannot demolish is untouched. **The latch:** `repairHolds` sets `breachLive`, which now means "the `demoMode` column is in use", so the hold is hashed and saved with no new column; `restoreSim` therefore refuses a unit ON a breach (mode 1) in a world built without the breach option, not the latch itself, since any world can now hold mode 2. A world where a demolisher has taken a repair order folds `demoMode` into its hash from that tick; no pin world, playtest plan or backtest has one (`REPAIR_WORLD_PIN`'s engineers cannot demolish), so no hash moved. Tests: `repair-demolition.test.ts`.
  - **Pins that moved** (each in its own commit, "Was <n>."): relief `1070599391` -> `1483138559` (both sites in `determinism.test.ts`); the ground-carrier jeep digest in `carriers.test.ts` `1417887594` -> `224131754` (S-1: the scenario's munition penetrates the tank); arena rush-over-passive seed `48514` -> `56433` (GH-816's method, seeds 0-11); the air-assault LANDING witness re-pointed to arm E (ZU-23) seed 0; the versus-probe table witness re-read (room 5420 -> 4440 ticks). Flat, orders, `ECONOMY_PIN`, both `RUNTIME_DIGEST_PIN`, `WOUNDED_WORLD_PIN`, fire-support `HASH` and the snapshot format pin did not move. The versus re-price moved the Beit seat table entry, the Beit mirror hashes (`versus-force` / `versus-breach` / `match-world`), `VERSUS_ECONOMY_PINS` tel_marum and the GH-681 wadi_tarfan route capacities. `LADDER_CREDITS` 5961 and `ROSTER_MAX` 30 are unmoved.
  - **Measured (200 seeds, `pnpm vehicle-health:probe`).** The Lavi duel: 99% of kills were catastrophic rolls and 73% of deaths came at a bar of 0.7 or more; now the luck share is 0%, the median bar at death is 0.07 and the time to kill is 17.5 s -> 37.5 s. Spike x3 v Lavi: median bar at death 0.87 -> 0.36, ttk 2.6 s -> 42.6 s. The probe's "luck" column is an upper bound (a destroyed hard hull whose bar was at least 0.5 the tick before, with a penetrating impact on the fatal tick): a salvo or a heavy warhead can read non-zero without a roll; the gate is the Lavi duel only. Vehicle deaths are no longer a function of one roll, so a lone loitering munition or MANPAD cannot kill a Lavi or a Yanshuf (one penetration is 38-39% of the bar). Target choice still reads P(pen), never HP: there is no "finish the damaged hull" preference, the obvious next doctrine lever.
  - **A loitering munition delivers its warhead once (GH-867).** `stepKamikaze`'s terminal strike is the only delivery: `stepCombat` skips every `isKamikaze` unit (clearing `engaging` and `curStructure`, leaving `curTarget` to `stepKamikaze`). Before, a drone whose weapon range exceeds `KAMIKAZE_STRIKE_SQ` (`loiter_drone`: 1.3 tiles against 1.22) also fired the warhead as an ordinary round, was destroyed by the strike, and the round landed two ticks later from a dead shooter: two penetrations from one munition, which under the GH-560 floor was the ONLY way a lone drone killed a hard hull. It also shelled a building holding an identified enemy for as long as it hovered there. A fixture whose range is under 1.22 tiles never leaked, so a test of this needs the shipped range. Witness: `packages/sim/src/kamikaze-single-warhead.test.ts`.
  - **Standoff (Sarim)** is gated in its SECTION form (GH-865 ruling 2, `standoff()` in `tools/src/backtest/targets.ts`, a row in both `pnpm balance` tables): three `atgm_cell`s in cover 2 at 8.5 tiles v an APS Lavi, exchange > 0 AND destroyed-or-disabled >= 60%, 200 seeds. Read base +271 / 74.5%, max tier +137 / 68.5%. The single-cell form is retired as a target (a Kornet costs 39% of the bar, so three penetrations are needed and the Trophy stops each: 0.1% destroyed over 1,000 seeds, 3.5% with the Trophy off). The probe's one-, two- and three-cell open-ground rows stay report-only. `tools/src/backtest/standoff-gate.test.ts` runs the red arms (no cover, 2 cells, cover 1 at max tier, Trophy pk 0.9 at max tier) and a parity check against the probe row. The gate and `apsIntercept` now bound the Trophy's `base_pk` from both sides. No unit data, tuning or sim change, so no pin moved. Measurement: `docs/superpowers/specs/2026-10-29-standoff-doctrine.md`. Original ruling-4 specs `docs/superpowers/specs/2026-10-27-vehicle-health-design.md`, plan `docs/superpowers/plans/2026-10-28-vehicle-health.md`.
- **Group-scoped evacuation (E3, GH-1438; the civilian drama design §10.2, §11.3, N32).** An `evacuate_before` may carry `group` (one civilian group name or a list; legal on that type alone, schema, `validate_objectives.mjs` and the constructor). Scoped, it counts only those people (`CivilianFlight.evacuatedCountIn` over `groups.get(name)`, summed: a placement carries one name, so groups never overlap) and its zone COLLECTS only them, and only while it is active (`stepObjectivePass` skips the rest), so a late arrival of a completed objective's group stands in the yard uncounted while another evacuation still counts. `start()` refuses a name no `civilians.groups` placement declares; a soldier sharing a civilian group's name is never collected (`collect` takes side 2 only). `civ.settlements_evacuated` counts the primary evacuations' groups when every primary evacuation is scoped, else the whole tally. No new state: `evacuatedSet` was already digested and snapshotted, no hash word moved, and an unscoped mission (every shipped one) is byte-identical. The app's HUD tally (`evacuation.ts`, `withEvacuationProgress`) still counts every `evacuated` event, so a scoped objective's "(n/count)" is the shared count until the app is taught the scope (no shipped mission scopes one). The design's §10.2 line "keep `collect` running after the last objective resolves (V6)" is NOT done: it contradicts N32 and would move every shipped evacuation.
- **A rescued civilian counts as saved (E12, GH-1438; PR 1651, then the lead's ruling of 20 Nov 2026).** `counts_rescued: true` on an `evacuate_before` (legal on that type alone) counts a side-2 civilian of its people, rescued by side 0, into the arrivals' latch (`CivilianFlight.countRescued`, one `evacuated` event, once) on his `woundEvacuated` with side 0 ONLY: a carrier on its evac point, an air carrier's lift, or an aid post's discharge (`carrier` -1). `woundAdmitted` counts nothing: a patient whose post falls (`woundLost`) is never counted, and one discharged after the objective resolved is not a late save (`rescueCounts` reads active objectives only). Dormant: no shipped mission sets it, so no pin moved; the tests are `mission.test.ts`, "E12: counts_rescued".


---

## The plain group order seats by need (GH-929)

`assignFormation` (`packages/sim/src/formation.ts`) is the plain group order's grid: vehicles and aircraft spaced in the front ranks, infantry one per tile behind. Its ranks used to stop at `SEARCH_RADIUS` 8, so a force that needed more rows lost its last units to `overflowPlace`, which parks them at the click. Sarim's 26-unit versus force (8 wheeled behind 18 foot) seated 14 of its 18 infantry and put the highest-id `atgm_cell`s and `manpad_team`s among the gun trucks (found by the GH-859 P1e shape report).

- **The rule.** The grid runs at `SEARCH_RADIUS`. While it leaves a unit unseated, the radius doubles (8, 16, 32 ... `MAX_SEARCH_RADIUS` 256, the protocol's `MAX_CMD_IDS`), each attempt walking its own `radius + MAX_LATERAL` deep. It stops when everyone is seated, when the larger walk reached no more ground than the smaller (the ground is full), or at the cap. `overflowPlace` is the last resort for a pocket with fewer free tiles than units. An order the first pass seats is byte-identical to before.
- **Not a bigger fixed radius.** A fixed 12 seats Sarim's 26 and fails again at about 50 units (the 60 and 256 cases go red under it). `formation-overflow.test.ts` seats 18, 30, 60 and 256 on open ground and in 2-wide and 1-wide streets.
- **What moved.** No `test:determinism` pin (no pinned world has an overflowing order). The `versus-probe.test.ts` wadi_tarfan table pin moved (seedOf(17) to seedOf(1)). `pnpm balance` is byte-identical; `pnpm playtest` wins 30/30 everywhere and a few slowest-win times moved (khan_rafid_3 1.8 to 3.1 min).
- **Reading the versus base.** Radius 12 WITHOUT escalation reads Sarim 58.3 / 62.5 on the placed wadi base (P1e's number, reproduced on this tree). The shipped fix reads 53.1 / 54.2 (set A), because the orders that need more than 12 ranks now take them instead of parking at the click. The base before the fix was 49.0 / 54.2.


## The field-build budget (GH-2779)

A plain group order (a box-select and a right-click) gives every member a slot (`assignFormation`), and every slot wants a flow
field toward its own tile. On a 64x64 map a 240-unit order built 211 fields in its order tick: 27.7 ms at quiet load, and up to
34 ms under load (GH-2766). The design note is `field-build-spread-design.md`. The manager chose option B, spread, over A,
share one field per block of slots: A moves every group order's arrival geometry and every replay, and B moves none below the
budget. The manager then split the budget per side, after the sim-guard found the seat bias below.

- **The budget.** `FIELD_BUILD_BUDGET_CELLS` (524,288, `tuning.ts`) a tick, split evenly between the sides (`fbSide`). Each side's
  group orders may build half of it a tick: 64 fields at 64x64, 113 at 48x48, 40 at 80x80, 28 at 96x96, 17 at 124x124. The key is side 0, side 1,
  or any other side, by `fpSideOf`, never the order commands apply in.
  - Only the fields of move orders and a group's anchors are charged (`chargedField`, read as a difference of `fbCells`), and only
    they are deferred.
  - A formation's checkpoint field, a garrison walk, recovery and every other caller build as before, uncharged. A map change's repairs and recomputes (`recomputeFields`) are outside the count as well.
  - A cached field costs nothing.
  - **Why this much (doubled from 262,144 on 31 Dec 2026, the manager's ruling).** Equal shares are not equal waits, because one army is
    twice as large. In a placed KDF against Sarim room the KDF orders 13 ground units and Sarim 26 or 27. At 14 fields a side a tick
    about 12 of Sarim's started each big order a tick (0.05 s) late, and at most one of the KDF's did. At 28 nobody waits.
  - **What it does not fix.** A side that orders more than 28 ground units at once on a 96x96 map still waits a tick or two, and the
    larger army waits longer. The largest side seen in 24 economy games was 44.
- **Deferring.** In `applyMove`, a member whose slot field is not cached and would take its side past its half walks the order's
  ANCHOR field instead, in its own domain, and is queued (`deferSlotField`). The anchor is the snapped click tile (foot
  `(fgx, fgy)`, vehicle `(vgx, vgy)`), or checkpoint 1's tile on a formation march, whose goal is checkpoint 1's slot. It is
  built (and charged) by the first member that needs it.
  - A side's first build of a tick is always affordable, so a map whose single field is over the half still makes progress,
    a field a tick.
  - So a side's orders cost at most its half plus one anchor per domain per order.
- **An order a unit (31 Dec 2026).** An order of one unit, a patrol's leg (the sim gives each patroller its own) and an exact
  order have no click but their own goal, so past the half there is no anchor (`fpAnchor` -1, `fieldRef` -1): the unit keeps its order
  (`moving` 1) and STANDS until the drain builds its field, then walks exactly the route it always did. `stepMovement` holds it only while
  the entry is this order's (tile and goal agree), so a rule that sends it straight at another point is not held.
  - **Why it stands.** A mover with no field walks straight at its goal, into a wall or wire or the wrong side of a house for up to 2 tiles.
  - **The lone order.** Each side's first one in a tick may go one field past the half (`fieldBudgetSpent`'s `lone`), so a unit picked out
    while a big order is still being served sets off at once. So a side builds at most its half, its anchors and one more. Not in
    the big order's own tick when that order built an anchor past the half: the lone unit then waits its turn.
  - **To other bodies it is standing.** `fpStands` is the one test, read by `stepMovement` and by `sepMoves`, so nobody waits behind it
    as if it were about to move, and it starts no crossing course of its own. An attack order's "was it under way" (GH-2990, site C) asks
    `sepOnItsWay` instead: it is about the tick before the order, and a hull caught inside another must still clear it. Fire and
    detection read `moving`, so to them it moves, as a member held at a formation checkpoint does.
  - **Measured** (300 units, an order each in one tick, main-thread CPU ms, busy M5 Pro): 129 to 34 ms on `long_crest`, 223 to 35 on a
    124x124 map, the last unit served after 3 and 6 ticks. At 48x48 nobody waits and the cost stays as it was (35 ms on `tel_marum`).
  - **A patrol searches its waypoint once (GH-3484).** Each patroller is an order of its own, so each walked the ground round the same
    waypoint for a free tile, wider as the near tiles filled: about 80 ms of 111 on `long_crest`. `stepPatrolStance` hands a memo of those
    walks from leg to leg (`sharedWalk` in `formation.ts`, keyed on the mask's identity, the origin and the depth, at most 64). It lives
    for one pass, in which no mask can change, so it is no state. Longest tick, 300 units: 165 to 42 ms on `long_crest`, 282 to 37 at
    124x124, 50 to 29 on `tel_marum`. Every slot is the one it was: 300 patrollers on five maps, 900 ticks, the same hash each tick.
- **The lists.** One FIFO per side key, an intrusive list: `fpFirst`, `fpLast` and `fpCount` per key, `fpNext` per unit (-1 at the
  end and for a unit not queued). Per unit, three columns: the slot tile (`fpTile`, -1 when not queued, so a unit is in a list at
  most once), its domain (`fpDomain`), and the anchor index it walks (`fpAnchor`). A unit re-ordered while still queued keeps its
  place and takes the new tile. Only `spawn` writes `side`, so a unit never changes list.
  - **Why one list a side.** With one shared FIFO, an older entry of a spent side would block the other side's entries behind it.
- **The drain.** `drainSlotFields` runs at the top of the tick, after `stepRecovery` and before `applyCommands`. Each side's list
  drains oldest first against that side's half, so an older order is served before a newer one, and what is left is what the
  commands may spend.
  - **When an entry is honoured.** Only while the unit is alive, still `moving`, still follows the anchor it was queued with, and
    still has the queued tile as its goal tile (a unit that stands: still has no field and that goal tile).
  - **When it is dropped.** Anything else means something already decided where the unit goes: a death, `removeFromPlay`, an
    arrival, a halt, a newer order, a call, or any rule that rewrote `fieldRef`.
    One exception: a landed aircraft waiting to lift (`stepAirCarriers`) has `moving` 0 with its goal kept, so its entry is
    dropped and it never gets its own field. It flies the anchor's field to the click, then straight to its slot (with no anchor, straight to its goal).
    A helicopter given an order while it is armed on its pad (`stepRearm`, GH-3261) is the same case.
  - **Bodies on foot (GH-3293).** A queued member that waits for, steers round or passes through another team keeps its goal,
    `moving` and `fieldRef`, so its entry stands and it gets its own field on time. Until then its crossing course (`sepSetCourse`) and a
    hull's look for a gate ahead (`sepGateAhead`) read the anchor, the field it does walk that tick. `field-budget.test.ts` holds it (150 teams sent through 50 that stand among them; all 150 end on their slots, as
    with the spreading off).
  - **When a side stops.** The first entry the side cannot afford stops that side's drain. A field another order built
    meanwhile costs nothing.
- **`splitVehicleMask`** (the first boulder or wheeled barrier) re-keys every vehicle's field, including the anchor a queued
  truck walks. The entry's `fpAnchor` follows it, or the drain would drop the truck as re-routed.
- **Determinism.** The lists are state (seven appended snapshot rows), and `fbCells` and `fbSide` are scratch. `hash()` folds the
  lists only while one is non-empty (marker `0x46423237`), so a world that never fills a side's half hashes exactly as before.
  - **No scripted world comes near a half.** The most one tick builds is 55,296 cells (playtest's plans, 24 fields at 48x48),
    27,648 in `pnpm balance` and 20,736 in `test:determinism`. Every golden pin, `pnpm balance` and `pnpm playtest` read byte
    for byte as before (compared; determinism three runs).
  - **A player's big group order DOES reach it.** On a 48x48 mission map that is more than 113 uncached slot fields in
    one tick. The rest of the members walk toward the click for a few ticks, so a played
    mission can differ from the same commands on the build before (deterministically; the fingerprint moved).
  - **The placed armies of the versus rooms do not reach it**, on the four big maps included (`wadi_tarfan_l`, `milh_flats_l`,
    `long_crest` at 96x96, `rujm_sawda` at 80x80). An economy room whose side has grown past 28 ground units (40 at 80x80) can.
- **The witness.** `FIELD_BUDGET_WORLD_PIN` is the replay that fills the lists (`field-budget-world.test-helper.ts`): 128x64, side 0
  sends 150 men and 10 trucks east and side 1 sends 40 men west in the same tick, with side 1's order applied second. A newer
  order and a halt arrive mid-queue at tick 11, and a second round of orders at 300.
  - The snapshot witness census registers that world: the only census world in which the list rows move.
  - The restore checks the lists' shape (`slotQueueFault`) after the pool their anchors index.
  - `field-budget.test.ts` swaps which order applies first and requires each side to be charged its own half either way. Which
    fields a side finds already built can still change with the order, which is reuse, not budget: the two sides' slot
    tiles can overlap (slot assignment does not keep them apart), and the side applied second, or drained second, gets the
    shared fields free. It lasts a few ticks and needs both sides ordering onto the same ground in one tick.
- **A latent limit: the breach check.** While a member is deferred, `fieldRef` is the anchor but its goal is the slot, so the
  breach check's detour test (cost to the anchor against the distance to the slot) can read a deferred member as detouring,
  and a member on the anchor's goal tile falls through to the wall scan. Only a side no person holds breaches, and no AI side
  reaches its half today, so it is unreachable in shipped play; it becomes live if an AI side ever defers.
- **What it is not.** A garrison or demolish walk's scratch field (`snapReachableTile`) is not spread. Share (option A) would also cut the pool's watermark. It is its own slice if
  memory ever matters (4.3-4.9 MiB at 300 units on 64x64).
- **Measured at 524,288 cells** (31 Dec 2026, a very busy M5 Pro; main-thread CPU ms, the lowest of 9 identical worlds a tick, dev the
  lowest of 5 to 7; 300 units, both sides ordered in one tick). The order's longest tick, dev to here: `milh_flats_l` 120 to 45,
  `wadi_tarfan_l` 105 to 43, `long_crest` 114 to 37, `rujm_sawda` 80 to 43, a 124x124 trial map 204 to 35. The last unit is on its own
  path after 3 ticks at 96x96 and 6 at 124x124.
  - **Who waits at today's army sizes** (one game each): in 31 computer-seat rooms nobody (at the first budget somebody in 11, up to 13
    units for a tick); in 24 economy games one unit for one tick, in 2 of them (at the first budget 9 games, up to 15 units in up to 7
    ticks); in every mission's winning plan nobody.
  - **These readings are about twice a quieter machine's.** The 64x64 spike's `group` order tick on dev read 62.3 CPU ms the same day and
    28.06 ms on 20 Dec; with the budget it read 43.6 (133 builds against 211).
  - **GH-2779's bound, 25 ms at 64x64, is missed by 0.67 ms on RL Old Mac** (quiet, load 5 to 6): the spike's `group` order tick read 25.67 ms
    with 133 builds, dev 36.71 with 211. The manager accepted it: the placed rooms play as on dev (2,304 games identical, 31 Dec 2026).
  - **The 48x48 maps cost what they cost on dev** (25 to 48 ms): the budget hardly acts there.
  - **The margin at 96x96 is thin.** With 3 worlds at a load of about 100, `milh_flats_l` read 50.6; every other shipped map read under 50.
- **Measured at the first budget, 262,144 cells.** `tools/src/perf/map64-spike.ts` (GH-2766), 300 units, the median of three worlds. Run on an M5 Pro, Node
  v26.13.1, CPU only, 20 Dec 2026, with the load average falling from about 37 to 30 (an 18-core machine).
  - **64x64 `group` scene** (both sides' group orders in one tick): the order tick was 12.53 ms, with 66 builds (each side's
    32, plus two anchors). The worst later tick was 11.79 ms, against the 25 ms acceptance bound.
  - **The same with the spreading off** (budget raised to 2^30 - 1): 28.06 ms and 211 builds, the GH-2766 figure. This is the
    red half.
  - **48x48:** 13.27 ms (112 builds) against 20.14 ms (235).
  - **300 units on 96x96 in a versus room** (both sides ordered in one tick, about 290 uncached fields, 23 Dec 2026, a busy
    machine, three seeds): 32 builds in the order tick instead of about 290, the rest over the next 10 ticks. The order tick on
    `long_crest` fell from 138 to 30 ms, with 41 ms in the worst tick after it.
  - **On the join with dev 09be7051d** (31 Dec 2026, a busy M5 Pro; main-thread CPU ms, the lowest of 7 identical worlds a tick; 300
    units, both sides ordered in one tick). The order's longest tick: `long_crest` 114 to 34 ms, `milh_flats_l` 123 to 29,
    `rujm_sawda` 80 to 32, `tel_marum` 33 to 22.
  - **The `scatter` scene** (a goal and a command for each unit) read 32.12 ms and 244 builds at 64x64 before an order a unit was queued as well.

---

## Formations (GH-859 P1a)

As built on `feat/formations-p1a` (plan `docs/superpowers/plans/2026-10-28-formations-p1a.md`, design
`docs/superpowers/specs/2026-10-28-combat-formations-design.md`). Three shipped formations in
`data/formations/` (`column`, `attack`, `ambush`), the Attack and Column ones templates of ranks and files, the
Ambush one a ring. P1a places units and sets a rest facing and an arrival stance; it has no march, dress, pace or
calls (those are P1b, in the "Formations P1b" section below). The sources of every number below are the ledger `_coord/formations-p1a-progress.md`, the S4
diagnosis `_coord/formations-p1a/t6/s4-diagnosis.md` and its `t6/*.txt` tables.

- **The order.** `move` and `attackMove` carry an optional `formation` (a string of at most 32 characters,
  `^[a-z][a-z0-9_]{0,31}$`, mirrored in the schema and pinned by `tools/src/formation-id-pattern.test.ts`).
  `applyMove` reads it only through `templateFor`. Everything else in the table below is a plain order, exactly
  today's code path.
- **The state.** One group table (`fg*` columns, `fmGroup`, `fmArrive`, `restFacing`), `MAX_FORMATION_GROUPS_PER_SIDE`
  16, `FORMATION_ROWS` 32 (side `s` owns rows `s * 16 ..`). Every column folds into `hash()` and the snapshot only
  once `fmLive` is set, by the first template order (the `airLive`/`woundLive` pattern). Registering a formation
  does not set it. Pins: `FORMATION_WORLD_PIN` is a new replay (2129900778 at P1a's writing, re-pinned once by the
  spring-before-combat fix; P1b moved it five times, below); the snapshot format pin moved 2452666963 -> 3512584427 with the new rows.
- **The exit funnel.** `fmForget(id)` is the ONE way out of a group: it clears `restFacing` and `fmArrive`, drops
  membership, and frees the row (every column to zero) when the last member leaves. Every caller is
  `if (this.fmLive) this.fmForget(..)`. Call sites, by symbol in `sim.ts`:
  - `applyCommands`' per-id pre-pass: every id of every command kind except `attack` and `rescue`. It also clears
    an ambush stance the formation gave (`stance` 1 on a group member), so a member ordered away does not stay armed
    to spring alone; a `setStance` of its own, later in the same command, is honoured;
  - the `attack` and `rescue` branches, for the ids they ACCEPT (a refused order changes nothing, GH-420);
  - `destroy` (death), `removeFromPlay`, `stepUpkeep`'s rout, `seat` (boarding), `enterStructure` (garrisoning),
    `putInTunnel` (below ground);
  - `downInPlace`, `evacuateAboard`, `admitAboard`: defensive. With shipped content they are unreachable (a
    civilian is class none, `seat` is the only writer of `carriedBy` and already forgets), so a test cannot fail
    them and they are not listed as tested exits. Each carries a comment saying so.
  - The writes were grepped: `carriedBy[..] = car` only in `seat`, `garrisonedIn[..] = s` only in
    `enterStructure`, `tunnelIn[..] = route` only in `putInTunnel`, `routed[..] = 1` only at the one rout site.
    A new way to take a unit out of play must call `fmForget`, or its row never frees.
- **The degraded table.** `fmJoin` takes the lowest free row of the side. With all 16 taken the order is
  DEGRADED, never refused: members still get the slots, the rest facing and the arrival stance, but no group, so
  there is no shared spring (an ambush ring then springs member by member). The spec's card line for it is
  "In formation (no march)". Order-time only, deterministic.
- **The plain-order fallbacks** (the template branch is not entered, nothing is written, today's slots are used):
  - no `formation`, an id this world does not register, or `exact: true` (the sim shepherding civilians);
  - a verb mismatch (an `attackMove` naming a `move` formation, or the reverse; `either` accepts both);
  - fewer placeable members than the formation's `min_members` (placeable = alive, not routed, not carried, not
    landing, class not none, side 0 or 1). One unit, or a selection whose rest is aboard, is a plain order;
  - and inside a template order, an id with no slot (class none, side 2, a passenger) simply ignores it.
- **Classes a formation leaves out** (`exclude`, lead 1 Nov, GH-859; the Attack leaves `aircraft` out, so they fly free).
  A unit of an excluded class is NOT a member of the template order, and the order treats it as a separate plain order
  to the same click would (the lead's Q2-ALT, written as one command): it is not counted toward `min_members`, is left out of
  the template centroid and of the march route's lead domain, takes the plain grid (`assignFormation` over the excluded units
  alone, their own centroid, the tiles of everyone outside the order plus the template's final slots reserved), joins no group
  (`fmJoin` never sees it), queues no checkpoint, and has no rest facing or stance. `fmExcludes(tpl, cls)` is the one test, and
  `sortMembers` applies it too, so `templateOffsets` and the HUD schematic seat nobody of the class. `compileFormation` and
  `validate_formations.mjs` refuse a class named by both `exclude` and an element. An Attack with only aircraft and one tank is
  therefore a plain order (one placeable member). The Attack no longer has a contact call: every witness built on its aircraft
  sortie is a Column witness now. The HUD mirrors it (`formationLeavesOut`): the row does not count a left-out class toward `min_members`, and the legend lists none.
  Deliberate divergences from "two commands" (sim-guard round 1, all deterministic; `formation-exclude.test.ts` pins the first):
  fewer placeable members than `min_members` is ONE plain grid over everyone, excluded units included (the formation did not form);
  an excluded unit's own tile is not reserved against the template (it is in the order, as every template member is); a
  duplicate id is seated once; a side-2 unit of an excluded class is ignored (as the template ignores side 2); and the
  formed group may reuse a row an excluded unit used to hold, so `fmGroup` can differ from the two-command run.
  The app mirrors the too-few case: it keeps the formation's own verb (Attack with one unit sends a plain
  `attackMove`) and plays the deny cue with a feed line.
- **Why the faction check is versus-only.** The sim does not check factions: it knows sides, not factions, and
  the three shipped files all list `["kdf", "sarim"]`. The faction rule is `validateCommand`'s, through
  `seatWorldFor(...).formationAllowed` (`packages/app/src/net/frame-step.ts`, `formationFielded` is exported so
  the clause is testable with a faction-gated table). It runs on a room's frame path, on both machines, so a
  forged id vanishes before the queue. Single-player never passes through it (and is always the KDF seat). A
  faction-gated formation (P2/P3) needs sim side-to-faction data first.
- **Rest facing.** `restFacing` is where a hull comes to rest (`stepFormationFacing`, right after `stepCombat`):
  a unit that is stopped, alive, has no target, no structure target, a working drive, and is not garrisoned,
  carried or below ground turns toward it. A target always wins, so does anything that holds the hull. Inward and
  outward are measured from the member's own track anchor.
- **The spring.** An ambush ring springs as one (D8). `fmPend` (a member springs, or is fired on) marks the group
  and pushes `formationSprung`; `stepFormationContact` runs BEFORE `stepCombat` and clears the ring's stances, so
  the ring opens fire one tick after it was found (an in-tick test pins that). If every member is ordered away
  between the mark and the spring, the row frees with the event already pushed and no spring follows (accepted).
  Aircraft never take a stance; medics in an Ambush order take none; only ring-element members do.
- **Placement.** `formation-template.ts` (`assignTemplate`, `templateOffsets`) is pure and shared with the HUD
  schematic. `FORMATION_WALK_CAP` 24; a 24-hull Column is 36 deep, so a `files` element spills its leftover hulls
  BEHIND its own rear row (S3 ruling), on a lazily built full-map walk; `overflow` is empty for every shipped
  (formation, mix, N). `tools/src/formations_place.test.ts` is the gate (N = 2..24, every class mix, no tile
  twice, vehicle spacing outside the ring).

### Versus: formations OPENED 1 Nov on the maps S4 covered (GH-859)

**Current state.** S4 passed clean (0 TRIP of 27 cells, tunnels A+B pooled, 192 seeds paired with each cell's own baseline) with the Attack leaving
aircraft out and `legs: false`, on Beit Sahwan, Tel Marum and Milh Flats, so `VERSUS_FORMATIONS_OPEN` is `true`. Wadi Tarfan was closed until its Sarim lean was
settled and opened by GH-945 (re-seated at its own markers (10,10)/(37,37), every tunnel route at capacity 3; S4 0 TRIP of 21 cells on seeds the choice never saw;
the formation amplifies a base lean about 2.5 to 5 times, so a map needs a LEVEL base, not one merely inside 60/40). **3 Nov (GH-913): the same S4 on the three
large maps, seeds 30000-30383 that no choice had seen** (shipped Attack, A+B pooled where a RERUN or the tunnels cell asks): Rujm Sawda (mirror, 0 TRIP of 3) and
Milh Flats (large) (mirror, 0 TRIP of 3) OPENED; Wadi Tarfan (large) (21 cells) tripped one, placed Attack-on-both-ends Sarim friendly (the KDF end 60.4% pooled
against a 56.5% base, bar 60), and was closed through `VERSUS_FORMATIONS_CLOSED_MAPS` until the 6 Nov re-run (0 TRIP of 21) and the lead's ruling of 7 Nov (GH-859): the list is empty since, and only Tel Marum's economy and placed rooms are closed (data; placed since GH-2226, below). The tests that witness the CLOSED path inject the gate
(`seatWorldFor(cfg, sim, false)`, `roomOrderSink(..., false)`) or use the closed room (`mcp-tools.test.ts` runs its refusal on a tel_marum economy room once PR 1106 lands). The text below is the
history of the closed gate; its mechanism is unchanged.

**5 Nov (the lead's ruling, GH-859): open, except `tel_marum` economy rooms.** The gate was already open on every map but `wadi_tarfan_l`; what the ruling adds is one
EXCLUSION, and it is data. `data/versus/<map>.json` takes an optional `formations_closed_in` (a unique list of `mirror`, `placed`, `economy`; schema
`versus_rules.schema.json`, folded into the content digest like the rest of the file), and `formationsOpenIn(mode, open, map, kind)` reads it with the room's kind from
`roomKindOf(config)` (`economy` is `economyRoom(config)`, `placed` a KDF-v-Sarim win-mode room, `mirror` a same-faction room). Only `tel_marum.json` declares one
(`["economy"]`), pinned in `versus-formations.test.ts`. Every consumer passes the kind: the sender strip (`roomOrderSink`), the receiver gate (`seatWorldFor`) and the
HUD (`main.ts`'s `formationsOpen`); `room-pause.test.ts` reads `main.ts` to pin that all four call sites do. Nothing in the sim moved (the sim registers the formations in every
room as before): no sim pin, snapshot pin or witness row moved, `shippedContentDigest()` did (694647666 to -647773803), and the snapshot-rejoin premise still holds on its seed.
**Fresh-seed S4 for the ruling** (`pnpm versus:probe --per-seed`, then `pnpm s4:gate`; seeds 29000-29191 as set A and 29192-29383 as set B, used by no earlier run; main `484e166`;
the 16 cells of the 5 Nov re-run, base and the three arms): **1 TRIP of 48**, `wadi_tarfan` KDF-friendly tunnels cell 3, arm (b): 66.1% for the Sarim end against a 57.8% base at set A
(S above 65 goes straight to the baseline clause, so set B is not asked; pooled A+B it reads 63.0% against a 60.4% base, +2.6). `tel_marum` KDF-friendly ECONOMY, the cell the 5 Nov
re-run tripped on seeds 0-383 (64.6% against 51.3%), was a RERUN at set A (60.4%) and PASSES pooled here (58.9% against 56.0%, p 0.45): the exclusion is the lead's call and stays, and
the cell goes on the watch list. The other tunnels cells at the bar: `wadi_tarfan` KDF-friendly (c) hostile 62.8 pooled, `tel_marum` KDF-friendly (b) 62.0 pooled with a 60.4 base.

**14 Dec (the lead's ruling "B2" on GH-2226): Tel Marum's PLACED rooms close too** (`formations_closed_in: ["economy", "placed"]`).
- **Why.** Fresh-seed S4 (b), dev f7df96a1e, set A 31000-31191, set B 31192-31383: both Tel Marum placed cells TRIP.
  - Sarim friendly: 43.2 → 87.5%, flips 92/7.
  - KDF friendly, pooled: 52.1 → 66.4%, flips 104/49.
- **The cause is a slot-assignment defect** (`assignTemplate` seats a rank by entity id, not by where a hull stands).
  - From the north seat the KDF armour crosses the rank, jams, and is pinned by the ZU-23 screen.
  - It is its own design slice. The obvious fix, seating by lateral order, read 4 TRIP on set A, so it is not a patch.
- **Beit Sahwan outskirts and Milh Flats (large) need no closure:** their KDF-v-Sarim cells are probe-only. Only `FACTION_MATCHUP_MAPS` offers that pairing, and neither map has a rules file.
- **What it costs.** The open set is now the mirror on every fair map, plus the faction rooms on the two Wadi Tarfans.
  - Every cell of it this run read passes: 12 cells, 8 mirror and 4 Wadi Tarfan placed. The economy and tunnel cells were not re-read.
  - `shippedContentDigest()` moves (-1336373087 to -1803610488); no sim pin moves.

### (History) Versus: formations were OFF (lead's ruling, 29 Oct, GH-859; still off after P1b, S4 failed)

Formations ship in single player. In a versus room they are off. The mechanism is ONE predicate,
`packages/app/src/net/versus-formations.ts`: `VERSUS_FORMATIONS_OPEN = false` and `formationsOpenIn(mode, versusOpen)`
(a versus room follows the constant; single-player and the sandbox room are open). Three consumers:
- the SENDER strip, `roomOrderSink` (`room-pause.ts`, `mode` a required fourth argument so a missed caller fails
  `tsc`): a `move` or `attackMove` goes out through `withoutFormation`, a new object with the key deleted, so a
  plain order is delivered, never a refusal (the pause behaviour is unchanged);
- the RECEIVER gate, `seatWorldFor(...).formationAllowed`, false in a versus room, so a forged or stale client's
  formation order drops on both machines (the protocol still carries the field);
- the HUD row: drawn, every button inert, reason `hud.formation.inert.versus` ("Formations are not in versus rooms
  yet"), which outranks `needsMin` and `ambushNoGround`; R/T/Y arm nothing.

The sim still registers the shipped formations in every room (`match-world.ts`) and the content digest still folds
them (as an ARRAY in `formations` order, so the digest covers registration order). The no-formation versus probe is
byte-identical to baseline (Beit mirror, `kdf/kdf`, 96 seeds: `47 49 0`, `96/0/0/0`, 2.9 min, east 51%).

**To open versus:** P1b's S4 failed ("Formations P1b" below), so this has not happened and what remains is the march (a frame mirrored between the ends, an engine change). Set `VERSUS_FORMATIONS_OPEN = true` only after an S4 read passes. These closed-gate tests
go red, and each is re-aimed to the open path rather than deleted (the open-path twins already exist, driven by
the injectable `versusOpen` argument): `versus-formations.test.ts` ("the gate ships closed", and the predicate
table); `room-pause.test.ts` W1 (three cases: the strip bites, the caller's object is not mutated, a paused
room); `frame-step.test.ts` W3 (no formation for any shipped id, either seat); `tools/src/net/two-client.test.ts`
"GATE CLOSED (the shipped guard)"; and the first two cases of `tools/src/net/mcp-tools.test.ts`' "order: the
formation field" (a Column move and an Attack attackMove refused as invalid in `twoSeats`). Task 6V's mutation
M-6Vd (the constant set to true) turned 6 red at once: the gate pin, the predicate, W1 twice, W3 and two-client
GATE CLOSED. `formation-model.test.ts`' "formationRow: versus rooms" passes `formationsOpen: false` itself and
does not move. Nothing else changes: no pin, no digest.

### Measured at Task 6 (head `318148e2`, report-only except S4; outputs `_coord/formations-p1a/t6/`)

- **6.1 byte identity.** With the formations registered and none named, `pnpm balance`, `pnpm playtest` and the
  four versus arms (mirror, placed, economy, tunnels, 96 seeds) normalise to the baseline exactly. The literal
  "absent formation means column" mutation (M-4a) CANNOT move the versus probe, because the probe sends
  attack-moves and Column is a `move` formation; the registered-twin hash test in `formation-group.test.ts` and
  the "move naming an attackMove formation" test catch it. The verb-matched variant does move the probe (Beit
  mirror 12 seeds 9/3/0 -> 6/5/1).
- **S2 PASSED.** The urban Attack formation against the plain arm: 0 of 240 seeds read differently, both tiers.
  Base 1:1 = 0, 2:1 = 30, 3:1 = 100, 4:1 = 100 (plain identical); max tier 0/42/100/100 (plain identical); 15.0
  attackers per run grouped. Trajectories are tick-for-tick identical; only the hash differs (group state), so
  this arm cannot show anything the group changes beyond the infantry rank giving the legacy line's goals.
- **S3 (Ambush, report-only; 60 seeds, 3 geometries; arms A group spring, B per-unit stance, C travel facing).**
  - Fire within 1 s of the ring's first shot / of members with a target in reach: head A 75.0% / 100%, B 16.7% /
    22.2%, C 16.7% / 22.2%; cross A 100% / 100%, B 16.7%, C 16.7%; through A 89.2% / 100% (all alive within 1 s in
    21 of 60), B 25.0% / 33.3%, C 25.0% / 33.3%.
  - Friendly splash: head 0.0 all arms; cross A 1.4 hp per game (5 of 60 games, 0.1% of the ring's damage), B and C
    0; through 0.0 all arms.
  - First-hit arc on the ring's Lavi (front/side/rear): head A 10/4/46, B 2/2/58, C 60/0/0; cross A 60/0/0, B
    0/27/43, C 0/60/0; through A 1/7/42, B 30/15/49, C 59/32/3.
  - Penetrating hits on the Lavi (A/B/C): head 2/6/0, cross 0/111/0, through 2/2/0.
  - Ring win/column win/open: head A 30/0/30 B 8/0/52 C 9/0/51; cross A 2/0/58 B 0/0/60 C 0/0/60; through A
    59/0/1 B 27/0/33 C 29/0/31.
  Instrument: `pnpm formations:probe` (`tools/src/backtest/formation-probes.ts`).
- **S4 TRIPPED.** `pnpm versus:probe -- --formation=attack [--formation-end=friendly|hostile]`, 96 seeds per cell
  (SE about 5.1 pp). (b) both ends in Attack outside 60/40: placed wadi_tarfan, Sarim friendly: Sarim 74.0%
  (base 59.4%); placed wadi_tarfan, KDF friendly: Sarim 60.4% (base 53.1%, one game over); economy wadi_tarfan,
  Sarim friendly: Sarim 74.0% (base level 48/48); tunnels cell 3, tel_marum, KDF friendly: KDF 74.0% (base KDF 49
  / Sarim 47). The four mirror cells stayed inside (max 56.2%). (c) the formation end above 65%: Beit mirror
  friendly-only 69.8% (base 49.0%; hostile-only 39.6%); placed wadi_tarfan Sarim friendly, friendly-only 69.8%;
  tunnels cell 3 tel_marum KDF friendly, friendly-only 72.9%.

### What S4 meant (the diagnosis; P1b's inputs)

- **Mechanism: slot geometry only.** Rest facing does nothing (`arrival.face: none` replays game for game), and no
  drill acts on Attack in P1a.
- **wadi_tarfan is a real, stable shift to Sarim, not noise.** Repeated on fresh seeds: placed Sarim friendly 59.4 /
  49.0 / 57.3 (base, three seed sets) against 74.0 / 69.8 / 68.8 (Attack); the 288-seed mean 55.2 -> 70.9 (+15.6);
  tunnels cell 3 47.4 -> 70.3 over 192 seeds. Paired flips base -> Attack: 21 to Sarim, 7 to KDF (sign test p
  about 0.01). Most of it is Sarim's own layout: KDF-side changes do not move the Sarim-friendly cell (68.8 to
  77.1 across five variants), Sarim-side ones do. The Namers die sooner and trade worse (Namer kills of Kornet
  teams 1.86 -> 0.69 per game, first Namer death 39.7 s -> 32.8 s); the Lavi exchange barely moves.
- **Beit mirror is a knife-edge, not strength.** One-end arms swing 20 to 40 pp on small layout details in either
  direction, and a near-legacy "control" template spreads at least as wide (sd 10.2 against 8.1 for shipped
  Attack over the 16 one-end readings; mean +4.4 pp shipped, -0.2 pp control). The shipped Attack has a modest real
  edge of about +3 to +4 pp. Mirror games are short (2.4 to 3.5 min) and decided by the Lavi tank duel.
- **The bar is ill-conditioned near itself.** Baseline placed wadi_tarfan Sarim friendly reads 59.4 / 49.0 / 57.3
  on three seed sets (288-seed mean 55.2), so a 96-seed read lands above 60% about 15% of the time with no change.
  Baseline tunnels cell 2 on tel_marum is already outside (67.7).

**P1b items, each with its evidence:**
1. The Sarim gun-truck line width: the 6 ZU-23 trucks as one 14-tile-wide rank on the click, where the legacy grid
   had two ranks of three. Trucks 3 wide recovers about half of the wadi_tarfan shift (placed, Sarim friendly: 66.7
   against 74.0 shipped and 59.4 base).
2. The 13-tile KDF aircraft standoff: worth 9 to 10 pp in either direction (placed wadi_tarfan KDF friendly 39.6 ->
   49.0 with the aircraft in the hull rank; tunnels cell 3 KDF-only 72.9 -> 62.5).
3. S4 must be read PER CELL against its own no-formation baseline at 192 or more seeds, with a paired sign test on
   the flips, and any cell within 5 pp of the bar re-run on a second seed set before it can trip (96-seed cells
   sit near 60/40 with no change at all; SE about 5 pp).
4. Do NOT put hulls behind the infantry: measured 90.6% Sarim on placed wadi_tarfan SK (78.1% on KS).
5. Do NOT widen the 60/40 or 65% caps: clearing the shipped Attack would take about 75/25 and 73%.

Rejected options on the numbers: hulls second (item 4); foot-only formations (re-deals the trips onto tel_marum:
P-tm-KS Sarim 76.0%); a data-only template tune (still fails 3 cells: P-wt-SK 62.5, E-wt-SK 60.4, T3-tm-KS 62.5).

**Open findings carried to P1b/P2:**
- A 24-tank Column is 36 deep and spills past the 24 cap; ruled (S3) to spill behind the rear row, which holds
  spacing but makes a very long column.
- Ambush with many hulls puts hulls on adjacent ring tiles (lateral 1). The D7 friendly-damage fallback (U and L
  shapes) is P2; the Task 6 splash reading (0.0 hp, 1.4 hp in 5 of 60 cross games) says it is not needed yet.
- The Task 6 disclosed survivor, forcing the urban arm's grouped-attacker counter to 15, was not caught by a unit
  test. CLOSED in `b4577b5d`: the counter is read per ratio against the literals 6, 12, 18, 24 (both mutations
  red). Not open; recorded because the shape (a pinned mean over a forced constant) repeats.

### The UI as built (Task 7 and 8; the one Metal browser check)

- **Surface.** A formation row above the order row for a selection of two or more free own units (tag
  "Formation", Column R, Attack T, Ambush Y, rebindable, `data-family` manoeuvre/offensive/control), a tooltip
  per button with an SVG schematic from the sim's own `templateOffsets` and a legend with counts, an armed state
  (`input/formation-arming.ts`: click spends it, right-click and Escape disarm, arming another order disarms it,
  the minimap click spends it), three cursors, a card line ("In attack formation", "Ambush set - springs
  together", "Ring radius N"), a chip status, and the `alert.ambushSprung` feed line (own side only, one line per
  tick). The class a unit has is `sim.unitTypes[idx].fmClass`; "set" is `ambushRadiusSqOf(id) > 0`; sprung is the
  number 4, copied because `FM_SPRUNG` is not exported (a test reads the sim's 4 and the card together).
- **Browser check** (one full walk plus three targeted re-runs of steps 5 to 8; ANGLE Metal, Apple M3 Pro, port
  5183, music off, `?sandbox=beit_sahwan_outskirts`, 14 mixed units). Passed: clean boot (0 console errors); the
  row, tooltips for all three, arming (T arms Attack, Esc disarms without opening pause, R then T leaves only
  Attack armed, right-click disarms keeping the selection); an Attack click queues exactly one `attackMove` with
  `formation:"attack"` and all 14 join a group (drone and heli stand off behind); Ambush rings the spot, faces
  inward, a militia cell inside the ring springs it (card "Ambush sprung", one feed line) and one 7 tiles out does
  not; Column forms two files 2 tiles apart facing the march; with nothing armed Escape opens pause and R/T/Y arm
  nothing; 60.4 fps, worst frame 16.8 ms over 3 s.
- **Not driven** (no relay, or not in the sandbox force): a versus room (the inert row is covered by jsdom only), the
  garrisoned pair ("Needs 2 free units"), a medic or ambulance in the selection (the CCP mark has no witness),
  the enemy-side sprung alert (raises nothing; jsdom only), per-unit "everyone fires" on the spring (inferred from
  the alert and the kills), and the row at the other two resolutions (`ui:shots`, CI).
- **Cursor badge caveat.** The glyph rides the sight's bottom-right quadrant inside the 32 px canvas, about 15 by 7
  px. Colour (green/red/yellow by family) carries the reading, not the shape; Column and Ambush share the Move
  sight. Clean at 4x. Shipped as built; the alternative, a 32x46 canvas for the three keys, would touch the sight
  assertions that pin `viewBox 0 0 24 24` and 32x32. A question for the lead.
- **Lavi chip precedence.** `chipStatus` ranks APS and the combat states above formation, so a Lavi MBT chip reads
  "APS 6/6" and never a formation. As designed.
- **Nit, closed (GH-859 P1b, PR 910).** The arm note ("attack formation - click the objective (Esc cancels)") no
  longer outlives its promise: `putDown()` in `packages/app/src/input/formation-arming.ts` retires it through the
  HUD's `retireNote` on a spend, a disarm, a drag and when another formation replaces it. Held by
  `packages/app/src/ui/formation-march-hud.test.ts`, "the arm note is taken back on a spend, on a disarm, on a
  drag and when another formation replaces it": dropping the `deps.retire` call turns it red.
- **Unreproduced.** In run 1 one Column click after an ambush queued nothing; two clean re-runs worked every time
  (suspected partial box-select, not proved).

## Formations P1b (GH-859)

As built on `feat/formations-p1b` (plan `docs/superpowers/plans/2026-10-30-formations-p1b.md`, Rulings 1-18;
design `docs/superpowers/specs/2026-10-28-combat-formations-design.md`). P1b adds the march, the dress, the pace,
the contact drills and the calls to P1a's shapes. **Versus stays closed: S4 failed** (last subsection). The sources
of every number are the ledger `_coord/formations-p1b-progress.md` and the reports under
`_coord/formations-p1b/t8/` and `t9/`.

### The march, the dress and the pace

- **Checkpoints.** A formation order walks the route field once, at order time (`checkpointsOf`, pure, in
  `formation-template.ts`): the lead domain is the vehicle domain when any template member is a ground vehicle, else
  foot; the walk follows `dirs` from the members' centroid to the snapped click and gives up (no march: one
  checkpoint, the click) unless it reaches the goal. With L route steps and `leg_tiles` T the spacing is
  `max(T, ceil(L / 9))` (nine = `MAX_WAYPOINTS` plus the goal); the last checkpoint is always the click. A
  shift-appended formation order gets no march (Q5), `march.legs: false` (the shipped Ambush) compiles to one
  checkpoint, and pace still applies to both. Checkpoint k's slots come from `assignTemplate` with `from` =
  checkpoint k-1; intermediate checkpoints reserve nothing, the final one uses `reservedTilesFor`, which now
  reserves a formation member's LAST queued tile. `tCount` counts distinct ids, so `[a, a]` no longer meets
  `min_members` 2 (template branch only). Shipped route facts: a six-unit Column (24,44) to (24,14) on an open map
  is 30 steps, spacing 8, checkpoints y = 36, 28, 20, 14, four legs.
- **The hold.** `fmLeg[i]` is the checkpoint member i is heading to. `finishLeg` calls `fmMarchHold` on an arrival
  with checkpoints still queued. It holds only a row in `FM_MARCH` (a member that arrives after a drill ran passes
  straight through), only at `fmLeg > fgRelease` and `fmLeg < fgLegs`: it sets `fmDuty = FM_DUTY_WAIT`, adds one to
  `fgAtCp` and returns with `moving` still 1 and the goal unchanged, so the member re-arrives each tick at one
  compare and every system that acts on `moving === 0` (`stepSweep`, `stepMedics`' idle pick, the rest facing) leaves
  it alone. At a released checkpoint it goes straight on through `advanceLeg` (the `queued > 0` branch of
  `finishLeg`, extracted unchanged).
- **The release, in ticks.** `stepFormationMarch` runs BEFORE `stepMovement` (after `stepMedics`), which is what makes
  a release "the next tick's" (Ruling 7): with every member present the release is the last arrival's tick + 1, and
  on the clock it is the first arrival's tick + `dress_s` x 20 (60 ticks at the shipped 3 s). A release is
  `fgAtCp + fgAway >= fgMembers` (waiting, or away on a call) or `fgDress >= dressTicks` (the clock counts only
  while `fgAtCp > 0`). On release: `fgRelease++`, `fgDress = fgAtCp = 0`, one O(count) scan advances every WAIT
  member and re-reads `fgPace`, one `formationReleased` event. The same function counts the quiet clock (below).
- **The facing gate.** `stepFormationFacing` acts on a grouped member only when `fmLeg >= fgLegs` (the final
  checkpoint) or its row is in `FM_CONTACT`; `>=`, not `===`, because a shift-appended order keeps `fmLeg` 1 of
  `fgLegs` 1 while the member finishes its old goal, which advances `fmLeg` to 2. It skips a member on duty OUT or
  RETURN. `travel` now means the march direction (`eighthToward(click - checkpoint n-1)`, eight-way).
- **The pace.** `fgPace` is the minimum over living ground members not on a call of `baseStep(i)` (the expression
  `stepMovement` always used, extracted byte-identical) with `mobilityDamaged`'s percent applied. In
  `stepMovement`, after the mobility percent and before the rout and pin shifts, a grouped ground member not on
  duty OUT/RETURN has `step = min(step, fgPace)`. `march.pace: none` gives 0 (no cap). Aircraft and a member on a
  call are exempt. It is read at order time and at every release; the setter is not state
  (`formationPaceSetterOf` recomputes it: argmin step, lowest id).

### The drills and the calls

- **Contact.** `fmPend(id, x, y)` is the one hook. It restarts the quiet clock (`fgQuiet = 0`) on every call. A
  `FM_MARCH` row not yet pending takes `fgPending = FM_PEND_DRILL` and stores the point in `fgCallX/Y`; a CONTACT or
  SPRUNG row with `fgCalled === 0` takes `FM_PEND_CALL`. `FM_PEND_*` are bits (1 drill, 2 call), so a spring with no
  call writes what P1a wrote. The mark also pushes `formationContact` (`formationSprung` for a `spring` group). The
  call bit is set only when the formation has a `contact` call element AND the point is within `call_radius_tiles`
  of the member that REPORTED it (`fmCallReaches`, Ruling 10, the lead's Q3): measured from the aircraft, Attack's
  aircraft 13 tiles back could never answer a 12-tile radius.
- **The fire sites** (the ledger's grep of `kind: 'fire'` finds two pushes; five sites in all): `fireAt` (the
  target's position), `fireAtStructure` (the aim point), `stepBeam` (after `lastFired`, the target's position:
  the beam pushes `kind: 'beam'` and never goes through `fireAt`), `applySuppression`'s hostile branch (the
  source origin) and `stepCombat`'s spring (the member's own position). Nothing else pushes a fire event.
- **The drills** run in `stepFormationContact` (P1a's spring step, renamed, same place: before
  `stepCombat`). `halt` and `press` set `FM_CONTACT` (3); `spring` is P1a's, state `FM_SPRUNG`. `spring` and `press`
  end the dress through `fmEndDress` (`fgRelease = fgLegs - 1`, every WAIT member advanced, `fgAtCp`/`fgDress` zero).
  - `spring`: P1a, plus the dress end. Ring stances clear, one tick before `stepCombat`.
  - `halt`: `haltUnit` on every ground member and on every aircraft that will not be called (`stay`, or the call
    bit is clear); an aircraft the call will sortie is skipped. It clears every member's WAIT duty first (a waiting
    aircraft that was left WAITing was a defect), zeroes `fgAtCp`/`fgDress`, and sets a vehicle's `restFacing` to
    `eighthToward(call point - own position)`. A RETURN member is halted and freed (duty NONE, `fgAway--`); an OUT
    member keeps its duty but loses its queue like any ground member. An answering aircraft in a halt row has
    `wpCount` zeroed, so it flies to the call, comes home to `fmHome` and stops.
  - `press`: pace stays (for a formation that has one; the shipped Attack has none since P1c), the dress ends, the WAIT members go on. Neither press nor spring touches OUT/RETURN members.
- **`fgCalled`** is a `Uint8Array`: 0 nobody out and a call may be raised, 1 at least one aircraft is out on the
  row's call (the quiet clock runs and `fmRecall` is armed), 2 nobody could ever answer (no live member passes
  `fmCanBeCalled`: air, not `stay`, an element on call for `contact`), so `fmPend`'s `fgCalled === 0` gate stops
  the re-mark and the per-exchange scan. The value hashes and snapshots as is; `fmForget` zeroes a freed row.
- **Aircraft call class** (Ruling 12, `aircraftCallOf(json)` once into `UnitType.fmCall`): a weapon that can target
  `ground`, no `kamikaze`, no `swarm` block, no seats is `strike`; no ground weapon is `spot`; seats (`hull.transport_slots`),
  `kamikaze` or `swarm` is `stay`. Census of the nine shipped air units: `heli_peten` and `heli_peten_gunship` and
  `paramotor` strike, `recon_drone` spot, `heli_yanshuf`, `attack_drone`, `loiter_drone`, `drone_swarm` and
  `air_medevac_heli` (the unlisted ninth, seats 4) stay. `fmCallAircraft` sends every strike/spot aircraft member
  that is free (duty below OUT, not LANDING, in an element on call for `contact`), at any distance (it is the group's
  own): `fmHome` = its goal if moving, else its position; goal = the call point's tile centre on the air field;
  `attackMove` 1 for strike, 0 for spot, `sweepOrder` 0; `fmDuty = OUT`, `fgAway++`, `fgCalled = 1`, one
  `formationCall` event. Its queue is left intact (`finishLeg` on an OUT member stops it and never advances the
  queue) except in a halt row (above).
- **The return.** `stepFormationMarch` counts `fgQuiet` up for a CONTACT or SPRUNG row. At `quiet_s` x 20 ticks with
  `fgCalled === 1`, `fmRecall` sends every OUT aircraft home (`fmReturnHome`: goal = `fmHome`, `attackMove` 0, duty
  RETURN, since a gunship flying home as an attack-mover would stop at every target) and sets `fgCalled = 0`. An
  aircraft that is mobility-killed while away on a call, OUT or RETURN, LEAVES its group on the next tick (GH-2415,
  GH-3254; one line in `stepAirCarriers`, whatever the air state, through `fmForget`): no duty, `fgAway--`, one member
  fewer, no event, and a row it was the last of is freed. It can never come home to be counted back, and while it was
  a member every round landing beside it was the group's contact (`fmPend` asks only for a group), so the quiet clock
  started again and the group's other aircraft stayed out: in the test world the drone was recalled on tick 699, not
  317. Out of the group it is not called again and its fire and the fire on it are nobody's contact. It lies
  where it came down for good: nothing mends an aircraft (M-5 below). The air step runs before the march step in a
  tick, so one brought down on the tick before the recall has left before the recall looks (a test pins that order).
  One brought down on the march, or waiting at a checkpoint, stays a member (M-5, GH-2297): only a call takes it out.
  Epoch: no snapshot row and no pin moves, so the epoch gate cannot see this rule, but a save holding an aircraft down
  on a call resumes into different play (it leaves its group on the first tick).
  `finishLeg` on a RETURN member sets duty NONE, `fgAway--` and `attackMove` = the formation's verb, then runs the
  ordinary march logic. A medic is not recalled: he comes home through `medicIdle` (rescue done, not routed, nobody
  carried) or from `stepMedics`' idle pick. Residual: a contact while the only aircraft are RETURN raises the bit on
  each exchange and is answered only after landing (Ruling 12 skips a RETURN aircraft); the probes count those ticks.
- **The medic call** (Ruling 14). In `fallMan`, when the wounded is spawned and `fmLive`, `woundCrossings` has
  captured `fmGroup[target]` BEFORE `destroy` forgets it (so a squad's last man is called for too, though his own
  group is -1). `fmCasualty` picks the nearest group member with a `rescue` block by `distSqFx`, ties by id: on foot,
  free (`fmDuty < OUT`, `medState` IDLE, no passenger, not garrisoned, not downed or routed), within
  `call_radius_tiles` of the wounded, in an element on call for `casualty`. He gets `beginRescue(m, w, keepQueue = true)`
  (the `rescue` branch's writes after its `fmForget`, extracted; the `rescue` command is `beginRescue(id, w, false)`,
  byte-identical, so `WOUNDED_WORLD_PIN` did not move), then `fmHome`, `fmDuty = OUT`, `fgAway++`. Keeping his queue
  needs `medicGoTo`/`medicTend` not to zero `wpCount` while he is OUT (`fmOnCall`, behind `fmLive`). The ambulance
  and the medevac never answer: they are the CCP. A medic out of reach does not answer.
- **The counters and the exit funnel.** The row columns are `fgLegs`, `fgRelease`, `fgDress`, `fgQuiet`, `fgAtCp`,
  `fgAway`, `fgCalled`, `fgPace`, `fgCallX`, `fgCallY`; the unit columns `fmLeg`, `fmDuty` (NONE 0, WAIT 1, OUT 2,
  RETURN 3), `fmHomeX`, `fmHomeY`; all state, appended after `fgMembers` behind a second marker word `0x464d0002`.
  `fmForget` is still the one way out and now also unwinds: WAIT -> `fgAtCp--` (and the dress clock when it falls
  to zero), OUT/RETURN -> `fgAway--`, then clears `fmDuty`, `fmLeg`, `fmHome`; a freed row zeroes all fourteen. A
  player order to a member on a sortie is the manual override: it takes him out of the group.
- **Pins, in order** (each in its own commit, "Was <n>."): snapshot format 3512584427 -> 128788725 (the 14 rows);
  `FORMATION_WORLD_PIN` 2129900778 -> 16150840 (the new marker word and 14 zero columns fold into any `fmLive`
  world; the plan's "unchanged in T2" was wrong) -> 332225713 (march) -> 39544183 (contact) -> 3138870583 (calls) ->
  762031029 (fgCalled 2). The golden flat 1258746094 / relief 1483138559 / orders 2559269335, the economy and
  runtime-digest pins, `WOUNDED_WORLD_PIN` 3748305113, fire-support HASH, versus pins, `LADDER_CREDITS` (unchanged by this branch: 6279,
  main's value, which the GH-707 loaned medic teams moved from 5973) and `ROSTER_MAX` 30 did not move.
- **UI** (Task 10). The card reads the march and the call: "checkpoint n of m", the pace and its setter, "On call",
  "Answering a call", the contact column or attack, "degraded" (`Sim.formationDegradedOf`); the chip reads "6 in
  column - cp 2/4"; own-side alerts, one per event; the tooltip composes the halt, pace and call clauses from the
  compiled file. `tools/validate_formations.mjs` requires `hud.formation.pace` and `hud.formation.call.<on_call>`.
  The inert reason is `needsMin` ("Needs {n} free units"; the key `hud.formation.inert.needsMin`). Pace is shown to one
  decimal, not for an aircraft, a member on a call or a halted Column.

### Measured (head `2a80a3bbd`, Tasks 8 and 9; outputs `_coord/formations-p1b/t8/` and `t9/`)

- **S1 byte identity.** `test:determinism` and the full suite green with only the two planned pins moved, `pnpm
  playtest` byte-identical to the pre-flight baseline, `pnpm balance` identical but for the two Attack-formation
  rows, and the NO-formation `versus:probe` on all 16 offered cells (set A, 192 seeds, 3072 games a side) against
  `d203f0237`: 0 per-seed mismatches in winner, `by` and ticks, stdout identical.
- **S2 (urban Attack).** Base tier 0/25/95/100 at 1:1/2:1/3:1/4:1 (plain 0/30/100/100, 24 of 240 seeds differ); max
  tier 0/30/92/100 (plain 0/42/100/100, 34 of 240 differ). Both inside the band, the 2:1 row 70 and 62 points below
  3:1. **M7a: the Attack arm no longer equals the plain arm seed for seed (P1a's 0 of 240), so the urban gate can now
  fail through pace and dress** and must be read after any change to the march.
- **S3 probes** (`pnpm formations:probe -- --probe=medic|air|ashwar|ambush`, 60 seeds, report-only):
  - Medic: treatment delay median 1.1 s Attack and 1.3 s Column formed against 9.4 s and 6.8 s plain. Attack formed
    loses 1.11 medic squads per engaged game (plain 0.98) and has no medic in reach 8.3% of the time (plain 1.6%);
    bleed-outs 111 of 180 (plain 165 of 246). Column formed: 40 casualties, 0 bled out, 0 medics lost (plain 509,
    416, 1.07).
  - Air: a called gunship first fires 1.0 s after contact against 0.4 s in the hull rank; survival 100% in both,
    MANPAD killed 100% in both; RETURN-only contact ticks 0.
  - Ashwar (the Column against an unfired team; 60 seeds are 12 geometries x 5, the sim draws nothing there, so read
    per cover): the Column gets the volley first 0% at cover 0, 0% at 1, 66.7% at 2, 100% at 3 (pooled 41.7%),
    against 100% everywhere for a plain move; the Column loses no hull and kills the team 100%, the plain move at
    cover 3 loses a hull and kills it 6.7%.
  - Ambush: fire together within 1 s of the ring's first shot 75.0 / 100.0 / 89.2% (head / cross / through) against
    16.7-25% in the per-unit and travel-facing arms; fratricide 0.0 / 0.1 / 0.0% (the D7 P2 trigger is not
    flagged). With a gunship and drone in the group: 2 sorties a game, 54, 58 and 60 of 120 alive at the end,
    RETURN-only contact ticks 5 / 13 / 0.
  - Overlap (`vehicle-overlap:probe -- --formation=column`): transit pair-ticks 5488 -> 5310 and at-rest 10 -> 0,
    but deep pair-ticks 2109 -> 3107 (+47%), worse in 3 of 6 scenarios on transit.
  - Perf (`pnpm perf:formations`, three invocations of three runs): median tick delta 0.810 / 0.971 / 0.904 ms (bar
    1 ms; 0.97 is close), worst checkpoint-activation excess 3.462 / 3.034 / 2.652 ms (bar 5), `flowFieldCount`
    peak 294 formed against 300 plain.
  - Playtest variants (`pnpm formations:playtest`, 30 seeds): Beit Sahwan IV and Tel Marum II win 30/30 in every
    variant (Beit Sahwan IV Column 4.7 min against 2.7, ROE 94 against 100). **Qarn Hadid III with Attack is 0/30,
    every loss `withdrawn`.** Diagnosis: the shipped plan is open loop; its t=75 west leg is cut off by the t=110
    redirect at the paced speed, and `kill_the_relay` never completes. A scratch counterfactual with one extra west
    attack-move at t=300 wins 30/30 at median 6.27 min (limit 14). It is not a case of pace making the deadline
    unreachable, and nothing was retuned.

### The S4 gate, and why versus stays closed

- **The tool.** `pnpm s4:gate -- --end=<both|friendly|hostile> --base-a=.. --arm-a=.. [--base-b=.. --arm-b=..]`
  reads per-seed files written by `pnpm versus:probe -- ... --per-seed=<file>` (schema `versus-per-seed/1`,
  `tools/src/backtest/per-seed.ts`), with `--seed-from=<n>` (set A is `--seed-from=0 --seeds=192`, set B `--seed-from=192
  --seeds=192`) and `--tunnel-cell=<off|noAnswer|answer|turtle>` (one tunnel cell, no twin). Each flag takes a comma
  list of files merged by cell key; exit 0 all pass, 1 any TRIP, 3 a RERUN still unplayed, 2 the gate refused (a
  pairing fault: seeds, cells, seat table or cap differ, an arm that is not Attack, set B overlapping set A).
- **The build arm (GH-1889 T0).** `pnpm s4:gate -- --arm=build --base-a=<old> --arm-a=<new> [--base-b .. --arm-b ..]`
  judges two BUILDS of the sim on the same seeds, no formation in either file, with the same bars read per cell on the
  leading end (decision D11). Every probe file now carries `build`, the commit id of the sim that played it
  (`build-stamp.ts`; `<sha>+dirty` when `packages`, `data` or `tools/src/backtest` have uncommitted changes; `PROBE_BUILD`
  overrides; the probe throws rather than guess). The arm refuses a file with no stamp (played before T0), two files of
  one build, a side of more than one build, a set B of other builds than set A's, a formation, and `--end`.
- **The verdict rule** (the lead's Q1, exact; integers only, a share is wins over ALL seeds, a draw is no one's):
  - (b) both ends in Attack, per cell, S = the arm's leading-end share (the end with more wins, end 0 on a tie), B =
    the same end's base share on the same seeds. S <= 55 PASS; 55 < S <= 65 at set A is RERUN (play set B, judge the
    pooled seeds: pooled S <= 60 PASS, above it the baseline clause); S > 65 is the baseline clause.
  - (c) one end only, S = the formed end's share. S <= 60 PASS; 60 < S <= 70 RERUN (pooled judged against 65); S > 70
    the baseline clause against 65.
  - The baseline clause: TRIP, unless B is itself above the bar (60 for (b), 65 for (c)) and the paired sign test
    shows no shift toward that end (two-sided exact binomial p >= 0.05, or more flips away than toward): PASS
    (baseline outside, not worse). Flips: toward = the end wins in the arm and not in the base, away = the reverse.
    "p < 0.05" is decided in integers, never on the printed float.
- **S4 failed at the shipped layout L0** (Task 8.4, set A 192 seeds, set B 192..383 for every RERUN; mirror, placed
  and economy groups, all three arms on every cell): of 36 cell-arm verdicts, **13 TRIP and 23 PASS**.
  - (b), 8 TRIP: mirror Beit (east 78.6%, base 49.5, flips 75/19), mirror wadi_tarfan (pooled 64.1, base 53.4,
    115/74), placed tel_marum KDF-friendly (Sarim 66.1), placed wadi_tarfan KDF-friendly (KDF 88.0) and Sarim-friendly
    (KDF 95.3, flips 98/3), economy tel_marum KDF-friendly (Sarim 70.8), economy wadi_tarfan KDF-friendly (KDF 81.8)
    and Sarim-friendly (KDF 91.1).
  - (c) friendly, 3 TRIP: mirror Beit 71.4, mirror wadi_tarfan 70.8, economy wadi_tarfan Sarim-friendly 70.3 (135 of
    192, one game over the bar). (c) hostile, 2 TRIP: mirror Beit 90.6, mirror wadi_tarfan pooled 66.9.
  - The tunnels group was not played at L0 (L0 already fails).
- **The lever screen** (Task 9; L1 the light-vehicle rank 2 wide instead of 6, L2 the aircraft standoff 13 -> 7 and
  13 -> 0, and the combined arms), run on the Beit mirror (b) at set A, the cheapest and most severe cell: **all
  five arms TRIP** (S 78.6-80.2 against base 49.5, flips 75/19 to 79/20, p 0.0000). L1 is byte-identical to L0 on
  Beit (the Beit KDF force holds one wheeled light vehicle, so the width is the same one tile); L2 re-deals 188 of 192
  games and L2 at 7 equals L2 at 0. A clean arm needs no TRIP on any cell, so one TRIP kills an arm and the screen
  stopped there. Task 9 steps 3 and 4 and Task 11 (the layout edit and the open gate) were not done;
  `data/formations/attack.json` is unchanged.
- **The mechanism** (a monkeypatched `Sim.tick` trace of `play()`, 96 seeds): with both ends formed the joint march
  delays first contact from 5 s to 15 s and the dressed formation leaves one end nearer at the first shot. On
  wadi_tarfan placed KDF-friendly KDF wins 45 -> 84 of 96: Namer kills of Kornet teams 1.70 -> 5.93 a game, Kornet
  kills of Lavi 1.20 -> 0.22, first Kornet death 45.5 -> 29.7 s, and at the first shot the Sarim Kornet and rifle
  teams are nearer the enemy than their own gun trucks (11.1 and 10.1 against 12.1 tiles). This is the reverse of
  P1a (Namers dying sooner, Sarim winning), and one-end arms do not do it (KDF-formed alone 58.3). On the Beit mirror
  the dressed march leaves the east end nearer (Lavi 11.4 against 15.0 tiles), the east Lavi loses 0.30 a game
  against 0.69, so the formation shifts the Lavi duel by end. The levers only move slots; this is the march.
- **Versus stays closed, because S4 failed** (the coordinator's Q6: P1b ships single-player with versus off). The
  gate is unchanged: `VERSUS_FORMATIONS_OPEN` is false, the sender strip, the receiver gate and the inert HUD row are
  as P1a left them.
- **To open versus** needs a clean S4 read, and the only lever class left is the march itself: for example
  mirroring the formation's frame between the two ends so neither is nearer at the first shot. That is an engine
  change, so it is P2/P3 design work, not a data edit. When a march change passes S4 per cell at 192+ seeds,
  the closed-gate tests re-aim as the "To open versus" paragraph above lists, and an unfielded shape then wants its own refusal text (`mcp-tools.ts` names
  `formations-closed-in-versus` for any formation field that passes precheck without it).

### Post-merge corrections (final whole-branch review, 30 Oct; head `522c89ab5` plus the review-fix commit)

- **The Task 8/9 measurements predate the merge of origin/main.** Every number in "Measured" above was read before
  main's loaned `inf_medic_squad` (one in every campaign mission but the tutorial, GH-707) joined the branch. S1 byte
  identity, S2, S3 and the playtest variants are pre-merge readings. The playtest variants were RE-RUN on the merged
  head (`pnpm formations:playtest`, report-only, 30 seeds, 90 s; output `_coord/formations-p1b/t13b/playtest.txt`):

  | mission | variant | wins/defeats | win min median / slowest | ROE median / lowest | events contact/sprung/released/call |
  |---|---|---|---|---|---|
  | beit_sahwan_4_subterranean | none | 30/0 | 2.6 / 6.0 | 100 / 94 | 0/0/0/0 |
  | beit_sahwan_4_subterranean | attack | 30/0 | 2.6 / 7.0 | 100 / 94 | 169/0/0/3 |
  | beit_sahwan_4_subterranean | column | **27/3** (lost 3: objective `get_them_out`) | 4.7 / 6.3 | 94 / 94 | 171/0/0/0 |
  | beit_sahwan_4_subterranean | ambush | 30/0 | 2.7 / 3.2 | 100 / 100 | 0/122/0/0 |
  | tel_marum_2_foothold | none / attack / column / ambush | 30/0 each | 4.2 / 4.6, 4.2 / 4.6, 4.2 / 4.2, 4.2 / 4.2 | 98 / 98 each | attack 71/0/6/0, column 24/0/60/0, ambush 0/38/0/0 |
  | qarn_hadid_3_clearance | none | 30/0 | 3.4 / 4.4 | 94 / 91 | 0/0/0/0 |
  | qarn_hadid_3_clearance | attack | **0/30** (every loss `withdrawn`) | n/a | n/a | 196/0/110/0 |
  | qarn_hadid_3_clearance | column / ambush | 30/0 each | 3.4 / 4.4 | 94 / 91 | none carried |

  Against the pre-merge table (every variant of Beit and Tel Marum 30/30; Beit Column 4.7 min, ROE 94): Tel Marum II,
  Beit Attack and Beit Ambush are unchanged, and Qarn Hadid III is unchanged (Attack 0/30 withdrawn, the open-loop
  plan). **New: Beit Sahwan IV Column loses 3 of 30 seeds on `get_them_out`** (it won 30/30 before). The review-fix
  commit is behaviour-neutral (no pin moved), the `none` variant is unchanged, so the loss comes from the merge,
  most likely the loaned medic joining the Column's march; it was not investigated then (it now has been: see "Beit Sahwan IV
  Column, traced" just below). Read it before the P1b PR: it is a report-only
  variant, nothing was retuned, and the lead decides whether a Column that loses 10% of a campaign mission is a P1b
  blocker or a P2 note.
- **Beit Sahwan IV Column, traced (GH-2330, dev `ab0fb0bfb`, 15 Dec 2026; report only, nothing retuned).** The 3-of-30
  loss above became 6 of 30 at P1c and is now **20 of 30**. The 20 are all on `get_them_out` (the four-minute clock on
  nine people out), and every one of those seeds wins with no formation. None, Attack and Ambush read 30/30, 30/30 and
  29/30; Ambush's one loss is `force_destroyed`. The cause, traced on seed 2 against the same seed with no formation:
  - The plan's first infantry order (t = 0, the three rifle squads up the yard's lane) carries the Column.
  - The group reports contact inside the start yard: tick 7 on seed 2, and between tick 4 and tick 34 on every seed.
  - The Column's `halt` drill then holds all three still under the souk garrison's fire until the t = 8 s attack-move
    takes them out of the group.
  - The souk shepherd (`inf.slice(2)`) is pinned and routed there in every Column run and in no run with no formation.
    On seed 2 it falls back to (26, 38.5) with 106 of 400 hp.
  - So the souk's three residents are never walked out, in any Column run, wins included. A Column run wins only when
    9 of the other 12 still get out. The losses end with 6 to 8 out.
  - The jump from 6 to 20 is most likely `0f81bbf57` (GH-1438, PR 1610). It moved the civilians onto musters that only
    a nearby ground soldier walks out, so losing the shepherd now costs its muster. This is not bisected.
  - Whether a Column should halt on contact in its own start yard is P2 design. The numbers and the seed-2 trace are
    on GH-859.
- **`s4:gate` was not re-run after the merge**, although `packages/sim` moved. S4 already failed at L0 and versus stays
  closed, so there is no verdict to protect; the versus pins are unchanged on the merged tree (`test:determinism` and
  the full suite are green).
- **Formations are also open in the two-human sandbox room (mode `sandbox`), as in P1a** (`formationsOpenIn`). The
  march, the dress and the calls run in lockstep there, so both clients simulate them; nothing in this branch tested
  the sandbox room beyond the jsdom closed-gate tests.
- **The levers were measured only on the Beit mirror (b).** L1's possible gain on wadi_tarfan (where the KDF force
  holds more wheeled light vehicles) was never tested. It cannot change the verdict: one TRIP kills an arm and every
  arm TRIPs on Beit.
- **A waiting member keeps `moving` 1**, so `isEffectivelyMoving` treats it as moving for the detection signature, the
  target-motion test and the shooter stance for up to `dress_s` (3 s) per checkpoint. That matches the sim's existing
  short-halt pricing (a unit that has just stopped is still priced as moving for a short while).
- **Follow-ups** (marked DONE as each lands):
  - M-3 (DONE, GH-2323): the halt drill re-stamps `fmHome` to where each OUT member stands. An aircraft that answers
    the halt's own call is stamped there too (`fmCallAircraft(..., halted)`), not at the march slot it was bound for.
    A halted row's called member now comes home to where the halt stopped the row. The golden hash and every witness
    row are unchanged. `pnpm formations:probe -- --probe=medic` (60 seeds) prints byte-identical output on dev and
    the branch: no medic in it gets home within the 220 s game. Two `formation-calls.test.ts` cases that pinned
    the old home were re-pinned.
  - M-5 (DONE, GH-2297): `fmCanBeCalled` leaves a mobility-killed aircraft out, so it is neither `could` nor an
    answerer. An air hull's mobility kill is permanent (the field fix and every aura skip air), so the row latches
    `fgCalled` 2. Before, a downed strike helicopter in a Column was SENT on the sortie (`fgCalled` 1, duty OUT, a
    `formationCall` event) that it could never fly. Pinned in `formation-calls.test.ts`; no golden or witness row moved.
  - M-6 (DONE, GH-2294): the per-seed files did not record `--rescue-buy`, `--start`, `--pop-cap` or `--rate-scale`. A
    file now carries `overrides` (all four, null for a flag not given), and `pairingFaults` refuses, in both arms, files
    whose overrides differ and a pre-GH-2294 file beside one that records an override.
  - M-8: pressing the armed formation's own button after it went inert leaves it armed. Resolved by GH-2291: by
    button or key it still says why, and now also puts the formation down and retires its arm note; any other inert
    button still leaves it armed.
  - The march-frame work for versus: mirror the formation frame between the ends. Scratch-arm the Beit mirror first.
  - Deep vehicle overlap +47% (GH-421).
  - Qarn Hadid III's open-loop playtest plan (the t=75 west leg is cut off by the t=110 redirect at the paced speed). Resolved by P1c: the Attack has no pace, `formations:playtest` Qarn Hadid III Attack is 30/30 (3.7 min).

## Formations P1c (GH-859)

Why S4 failed and what P1c changed. The source is the report-only diagnosis `_coord/formations-p1c/march-frame-diagnosis.md`
(scripts, raw tables and S4 outputs beside it). Versus stays closed; this section is only the two changes P1c made to the formation
model. The S4 re-run and the decision to open versus are written up separately.

- **The template centroid is summed in Fx (a sim defect).** The template branch of `applyMove` summed `fx.toInt(fromX)`, the floor of
  each member's tile, then floored the mean again. On a point-symmetric map both ends round toward low x and y, so the end that
  marches toward the origin (east on wadi_tarfan) started a tile further forward, and every checkpoint after it was a tile nearer the
  enemy. It now sums raw Fx (`tSumX += fromX`) and floors once: `cenX = fx.toInt((tSumX - (tSumX % tCount)) / tCount)`, the same
  divide idiom on a JS-number sum (exact far below 2^53). The first Attack order is then rotation-equivariant: the witness is every
  member's goal and waypoints equal to its rotated twin's, first Attack order on wadi_tarfan and milh_flats, both ends, three seeds
  (15 of 15 differed before, 0 after). No determinism pin moved (the formation world is blind to it); the literals that read it in
  `formation-calls.test.ts` and `formation-march.test.ts` were re-derived in the same change. Alone it turns the wadi mirror (b) from 64.1% TRIP to
  50.5% PASS at 384 seeds, and is not enough on Beit. The P0 plain-order centroid was still floored then (a base-game chirality, believed to move every pin, so not P1c);
  GH-1807 fixed it later; the golden hash did not move, but several test literals and scenario seeds did (see "The plain group-order origin" below).
- **The Attack has no march pace (lead ruling Q1, `data/formations/attack.json` `pace: none`).** Checkpoints (`legs`, `leg_tiles` 8)
  and the 3 s dress stay. Column and Ambush keep `slowest_ground`. In S4's probe every unit is in the one Attack order, so KDF marched
  at the D9's 0.6 t/s (mortar 0.65) and Sarim at the Grad battery's 0.5 t/s, and D4 held that pace through contact: first ground
  contact moved from 5 to 19 s and from 7 to 17 tiles and opened as a mortar exchange. The pace was the dominant term: with the Attack
  unpaced (and the centroid fixed) 10 of L0's 13 S4 trips passed (6 TRIP of 36 cell-arm verdicts; placed wadi 88.0 / 95.3% -> 54.2 /
  51.6%). Any walking-pace cap does it, whoever sets it (0.5-0.7 t/s) and whether or not it holds through contact; capping KDF's armour
  alone still gave KDF 73-79%. The Attack's members now walk at their own speeds between the 8-tile checkpoints, so contact and
  arrival ticks move earlier, the card and the legend tooltip no longer carry a pace clause for an Attack (the clause is composed from
  the compiled file), and a pressing Attack has nothing to hold.
- **What moved, and what did not.** `FORMATION_WORLD_PIN` 762031029 -> 2297075074 (its own commit); that world's first Attack contact
  is the second tank at 451 (was the helicopter at 510), the aircraft sortie at 452 (was 511) and are sent home at 945 (was 910), and
  they are still flying home at tick 1000 (`awayAtEnd` `0,2,0,0 2`, was `0,0,0,0 0`). The fork witness's 560 cut, the HUD and legend
  tests, `formation-calls.test.ts` (contact 117, calls 118, return 317) and the snapshot-rejoin sign premise (the digest folds in the
  shipped formation files: the mirror seed went 2 -> 1) were re-derived. The golden canaries (flat, relief, orders), the economy,
  runtime-digest and wounded pins and `LADDER_CREDITS` did not move. `pnpm balance` on this branch (HEAD `acc51a850`, `_coord/formations-p1c/gates/balance.txt`): only the two "Attack formation buys no ratio step"
  rows move (base 3:1 93% / 2:1 28%, max tier 100% / 12%), and both pass. `pnpm formations:playtest` (30 seeds): Qarn Hadid III Attack 0/30 -> 30/30 (3.7 min);
  **Beit Sahwan IV Column 27/30 -> 24/30** (6 lost on `get_them_out`, the centroid moved the Column's checkpoints; traced later, at 20 of 30, in "Beit Sahwan IV Column, traced" above); Tel Marum II unchanged.
- **S4 after P1c (192 seeds paired, set B for the RERUN cells, all four groups including tunnels cell 3; HEAD `acc51a850`).**
  The no-formation mirror replay is byte-identical to T8's. **11 of 48 cell-arm verdicts TRIP** (L0: 13 of 36, tunnels unplayed), so
  versus stays CLOSED (`VERSUS_FORMATIONS_OPEN` false). Tel Marum's six: (b) mirror 60.7% for end 0 (the south start), placed and economy Sarim-friendly
  70.3 / 69.8%, tunnels Sarim-friendly 62.2%, and (c) hostile tunnels both seats (67.7 / 76.0%). Five are not Tel Marum: (c) mirror
  Beit friendly 66.9 and hostile 75.5%, mirror wadi_tarfan hostile 70.8%, tunnels wadi_tarfan (b) Sarim-friendly 65.6% and (c) friendly
  KDF-friendly 80.7% (base 47.9%, flips 75/12). All of placed and economy (c), and every (b) cell outside tel_marum and the tunnels
  wadi seat, pass. Files: `_coord/formations-p1c/s4run/`.
- **The (c) comparator (lead Q2, applied literally).** The probe's loose end of a one-end arm orders its aircraft with a separate
  attack-move (`versus-probe.ts` `order()`; the per-seed file records `formation.looseAir: 'separate'` and the gate refuses an older
  one-end file). It does not close the trips: at 96 seeds Beit friendly 78.1 -> 72.9, Beit hostile 64.6 -> 76.0, wadi identical
  (the loose aircraft land in the same place either way). The reading the diagnosis measured is the other one: the FORMED end's
  aircraft ordered plainly beside the formation (scratch, not committed). Under it the (c) mirror friendly and tunnels friendly cells
  all pass and wadi hostile passes (49.5%), but Beit hostile (66.4% pooled) and the Tel Marum hostile cells (65.4 mirror, 67.7 / 71.4
  tunnels) still TRIP. Whatever the comparator, versus does not open on this layout.
- **What P1c leaves open.**
  - tel_marum's end 0 (south start, north saddle) is map and seat content, re-seated after P1c (lead Q3, `mission-author`). It covers the
    three Tel Marum cells that favour end 0: mirror (b), placed (b) Sarim-friendly and economy (b) Sarim-friendly.
  - **The tunnels group is its own failure family** (5 of the 11 trips: (b) tel_marum Sarim-friendly 62.2 and wadi_tarfan Sarim-friendly 65.6,
    (c) friendly wadi_tarfan KDF-friendly 80.7, (c) hostile tel_marum both seats 67.7 / 76.0). It was never played at L0. On tel_marum it favours
    end 1, the opposite end from the seat asymmetry, so the Q3 re-seat is unlikely to clear it: diagnose it before re-seating.
  - The (c) comparator (the lead's call, above). Note the pairing confound in every (c) delta and flip count: the base arm's loose ends keep
    their aircraft inside one order, the (c) arm's loose end orders them apart.
  - The P0 plain-order floored centroid (base-game chirality, moves every pin); the alternative comparator above was the diagnosis's `ZZ_AIR_PLAIN`
    hunk (`_coord/formations-p1c/scripts/zz-air-plain-alt.patch`, on top of `acc51a850`).


## The plain group-order origin (GH-1807)

A plain group order (and the loose units of a formation order) is framed from an ORIGIN tile: `assignFormation` reads
`dx = click - from`, quantises the approach by `adx >= ady`, and lays the slot grid on that frame. The origin used to be the mean
of each member's FLOORED tile, divided with truncation (`(sum - sum % n) / n`), which rounds toward low x and y in both ends of a
point-symmetric map: the half-turned group was framed a tile off the exact image, and on a near-diagonal approach its axis flipped.
It is now `tileOfMean(sumOfRawFx, n, extent)` in `sim.ts`: the tile that holds the mean raw position (floor of the mean), with a tie
rule that is also end-symmetric. A mean that is exactly a whole number sits on the edge between two tiles and plain `floor` takes the
higher one in both worlds (one tile off in the turned world); there the tile nearer the map centre wins (`2 * q > extent ? q - 1 : q`).
A mean exactly at the map centre has no symmetric answer (the half-turn maps the group onto itself) and takes the higher tile. This
extends GH-859 P1c, which fixed the same rounding for the template centroid (`tSumX`, summed in raw Fx and floored once), without that
branch's own tie.

- **The witness is `packages/sim/src/group-origin-equivariance.test.ts`**: B's goal tiles are the half-turn image of A's, as SETS (which id
  takes which slot mirrors laterally by design), on a square and on a 30 x 20 map (so a swapped x/y extent is seen), for the plain
  branch, for a mean on a tile edge and for the loose units. 9 of its 10 cases were red on `dev` before the fix (the loose-units tie case read green there).
- **The golden hash did not move.** The replay has no plain group order whose origin the change touches. Other pins did (GH-2164 corrects
  the earlier "one literal"):
  - `tools/src/backtest/versus-probe.test.ts`, the wadi_tarfan game the two rule tables decide differently: the room's table still plays
    the same game at `seedOf(0)` (side 1 by annihilation, 3240 ticks) and the single-player table's game went from 2920 to 2980 ticks;
  - `FLAG_V1_GAME_PIN` in `versus-modes.test.ts`: the tick-1000 state hash on wadi_tarfan and rujm_sawda (and rujm_sawda's digest);
    both games' results are unchanged;
  - the scenario seeds: the flag bell test (`seedOf(2)` to `seedOf(7)`) and, in `commander-scenarios.test.ts`, the defend switch
    (seeds 4 and 6 to 4 and 14) and the guard (seed 6 to 4);
  - one campaign of pay, `CAMPAIGN_CREDITS`, from 11,128 to 11,148 (Wadi Halam I and II +10 each on seed 424242), and the literals that
    quote it;
  - the bought-unit playtest (`playtest.ts`), whose cost and rounds pins now read from a separate sample run, and the Bir Tarsha III
    plan's stand-off (`plans/bir_tarsha_3.ts`, 6.5 to 7.6 tiles).
- **What it does on the lean (GH-1807, Market Town, villages `(15,14)` and `(80,81)`, armour left, 192 fresh seeds):** the splitter at the
  west seat 80.2% and at the east seat 42.2% (gap +38.0) before, 84.9% and 74.5% (+10.4) after; spawned second, +31.3 before and -3.7 after.
  The Long Crest armour-left cell is unmoved (65.1 / 77.1 before, 66.1 / 77.6 after, about -11.5), so that east lean has another cause.
  Rujm Sawda read a 0.0 gap before and -3.2 after at 96 seeds (noise at that size).
- **`pnpm versus:twin` cannot show this fix.** Its first divergence does not move (Market Town tick 1 at `--tol=256`, tick 12 at 16384, tick
  347 at 32768; Rujm tick 188), because other asymmetries diverge first (the `fx.mul` floor, a unit's turn and path), long before an
  origin could matter. Use the equivariance test above for the origin, and `versus:factor` for the lean.
- **Left as it was:** `mission.ts` `fxMean` (scripted missions; already raw-then-floor) and `start-layout.ts` use the same idiom for
  other purposes and are not group-order origins. **Two group-order sites still lean low,** both out of scope here: the template
  centroid (`cenX`, floor of the raw mean with no tie rule, GH-859 P1c: a whole-number mean takes the higher tile in both worlds) and
  `airLoadOrder`'s landing tile for an air carrier's `load` (~11686, the truncating mean of floored tiles). Moving the first touches
  formation-order frames only, so it could move the "golden formations" census row and the literals in `formation-calls.test.ts` and
  `formation-march.test.ts` and needs an `s4:gate` re-read; neither move was run. `assignFormation`'s `dx < 0 ? -1 : 1` sends a
  group already at its click forward in both worlds (it should mirror), a measure-zero case left alone.


## Versus win modes (GH-976 P1)

A versus room may play a WIN MODE beside annihilation: `MatchConfig.winMode` (`'camp'` | `'points'` | `'flag'`, absent is
annihilation and every room that has ever been played). Phase 1 was the engine and the instrument; **phase 2 (below) opens
`points` in the lobby, the bot harness and the scoring**. `camp` was offered nowhere (it failed the passive-seat bar on both
maps); since GH-976 camp-mode it is offered on `milh_flats`, `wadi_tarfan` and `wadi_tarfan_l` (`WIN_MODE_FAIR_MAPS.camp`; the last two since PR 1066, below) and reachable elsewhere from a test and `pnpm versus:probe -- --mode=camp`.

- **Data.** `data/versus/modes/<map>.json` against `versus_mode.schema.json`, registered in `@lions/data`'s
  `versusModes` (`index.test.ts`-style pin: `tools/src/validate_versus_modes.test.ts`). It carries the map's camps by END
  (the `camp` mode; a mirror room has no rules file, so the file brings its own) and the points race's numbers. The
  loader `versusModeMissionOf` turns a mode into one primary objective per SIDE, in side order, so a mode is symmetric by
  construction. `validate:data` sweeps `data/versus/` for rules files with `modes/` skipped, and `modes/` on its own.
- **The runtime is goals-only.** `buildMatchWorld` builds a `MissionRuntime` with `ctx.goalsOnly` in a mode room, a mirror
  too (`economyRoom` is false for it, whoever the factions are). `step()` returns into `stepGoals` before anything else:
  no income, production, ROE, trigger, wave, patrol or high ground, no production line, and **`checkEnd` never ends it**
  (`outcome.ts` decides, as for an economy room). A completed objective pays no intel and earns no stripe there.
- **`side` on an objective.** Optional, 0 or 1, absent is 0 (a pin: `win-modes.test.ts` compares `digest()` and `hash()`
  every tick for an explicit `side: 0` and none). `capture` and `hold_for` count that side's units; `score` credits it;
  `raze` only names who the razing wins for; any other type refuses it at construction. `contestedIn` is NOT told the
  side: "a living unit of each side stands in the zone within the contest radius" is the same fact from either seat, so
  the side-0 form answers a side-1 objective (a mutation of the side argument was green; it was deleted, not kept).
- **`score`: the points race.** `{zones:[{zone, per_min}], per_value_destroyed, target}`, `goalsOnly` rooms only (it throws
  elsewhere). The state is the objective's own `holdTicks`, in 1/1200ths of a point (a minute of ticks), so a zone's
  `per_min` is that many units a tick, exactly, and a kill is `value x per_value_destroyed x 12` (`per_value_destroyed` is
  points per 100 value). Integers all the way; `scoreOf(side)` floors. Its zones are registered as rate-0 income zones, so
  the holder is the `zoneStates` rule income uses (alone in the zone holds it, both is contested and pays nobody).
  At P1 **nothing was added to `MissionRuntime`'s own properties**; P2 adds one `ObjectiveState` field, `completeTick`
  (below). A mode room snapshots and rejoins through the `ObjectiveState` rows (`validate_versus_modes.test.ts` restores a
  real room mid-race and plays it on to the same hash).
- **The camp.** `raze` on the camp's footprint (a zone the loader derives, `camp_yard_<end>`), the camp raised owned by the
  side at that end (`owner`, which sets `fwLive` and makes it a target once seen; a plain camp is not one). There is **no
  `seconds`**: a primary `raze` in a MISSION must declare one (an unwinnable-and-unlosable trap), but a room has the
  match cap and annihilation, and `validate_versus_modes.mjs` refuses a `seconds` in a mode file.
- **`outcome.ts`.** `won by: 'objective'` with `mode`; `goalsOf(world)` is undefined for every annihilation and economy
  room, and the goal is asked FIRST (a side that razed the camp as its last unit fell has won). Both goals complete inside one
  20-tick hash window: **the first to finish wins** (P2, `completeTickOf`), the same tick falls to the score and then to a mutual
  draw. Annihilation, the stalemate and the cap still apply behind it.
- **Measured at P1**, and the open question it leaves: `_coord/win-modes/report.md`.

### Phase 2 (GH-976 P2): the lobby, the harness and the scoring

- **`ObjectiveState.completeTick`** is the sim tick an objective became `complete` on (-1 before), written beside `status` in
  `stepObjectives` and `completeObjective`. It is a **snapshot row** (runtime state rows 95 -> 96, the one pin that moved) and is
  folded into `MissionRuntime.digest()` **only when `ctx.goalsOnly`**, so no mission and no annihilation room moves a byte
  (`win-modes.test.ts` pokes the field and watches a mission digest not move; set the flag always-on and `test:determinism` goes red).
  P1 compared frozen scores, so the larger overshoot could beat the side that reached the target FIRST.
- **`versusModes` is in the content digest** (`content-digest.ts`): a mode file that differs between two clients is a desync on the
  first hash tick, not later through a camp or a score.
- **Capture the flag is back in the lobby (GH-976, 12 Nov).** `WIN_MODE_FAIR_MAPS.flag` and `FLAG_SETUP_MAPS` list the same maps, mirror only, set-up rules on; change the two together. The relist was five maps (`wadi_tarfan`, `milh_flats`, `rujm_sawda`, `wadi_tarfan_l`, `milh_flats_l`); PR 1307 took `milh_flats` off both on 13 Nov (GH-976), so today it is four: `wadi_tarfan`, `rujm_sawda`, `wadi_tarfan_l`, `milh_flats_l`. Evidence: the "Flag-mode fairness audit" comment on GH-976 (base e8da511); the v1 raid rows in `config.ts` are not it. KDF v Sarim stays unlisted.
- **The lobby offers what was read fair.** `winModesOffered(map, matchup)` (`@lions/net`) lists the modes `WIN_MODE_FAIR_MAPS`
  names for the map, **in the mirror only** (the probe read every mode KDF v KDF; a faction pairing plays its economy and is offered
  none). The host's form has a "How to win" group, Annihilation by default, drawn only when something is offered; a pick the next
  map does not offer is dropped. `POST /api/match` and the room's `/create` both ask `winModeRequest` and answer 400 (`unknown win
  mode`, `win mode not offered on this map`, `win mode is for the mirror matchup`, `win mode is for versus rooms`); the room stores
  `meta.winMode`, mints it into the config and names it in the lobby message to both seats (`lobby.winMode`).
- **Nothing that treats a runtime as an economy may see a mode room's.** `main.ts` uses `economyRt` (null in a mode room) for the
  dock, the strip's purse, rally and the arrivals voice; the harness uses `hasEconomy(world)` (`economy-view.ts`).
- **The points HUD** (`ui/net-points.ts`, from `net/points-view.ts`) shows both sides' points, the target, what each side's zones pay a
  minute and the ground count; the end panel says "Won on points" / "Lost on points" and both totals. **Scores and zone holders are
  public by design** (read from the runtime, not from the seat's fog): a seat sees an enemy's bank and a zone go contested while the unit
  that contests it is still hidden. `observe` carries the same board, `mode`, and `by` (status too); contacts stay fog-limited.
- **Bot harness.** `pnpm bot --mode=points` and `pnpm arena --mode=points` swap lines 6-7 of `arena-prompt.md` for the mode's rule and
  add what to defend (`win-rule.ts`: exact-text swap, throws if the prompt no longer holds the lines); the harness is started with
  `--mode` and **refuses a room that plays another mode** than the prompt told the model. The arena asks the Worker for the mode
  (so it refuses what the lobby would not offer, exit 2), trusts a game only if the room's config confirms it, and the cap is goal-aware
  (`capOutcome`: a goal completed by the cap is `objective`, not `cap`).
- **Scoring (GH-973).** The report's games table has `mode` and `decided by`; the referee's stats add `mode`, `target` and, per seat,
  `points` by source (`fromZones`, `fromKills`, `byZone`), and a timeline of points. Zones are read from the holders and the file's rates,
  kills are the exact residual of the runtime's own score, so the two always add to it.
- **Not done in P2** (P3 below does the first and the third): the arena setup screen had no mode control (the CLI has); `camp` stays
  unoffered; at the cap a mode room was decided on surviving value, not points (lead decision, P1 item 3).

### Phase 3 (GH-976 P3): capture the flag (a raid), the arena's mode control, points decided at the cap

- **`flag`: a raid, no carried flag.** `data/versus/modes/<map>.json` gains `flags` (a rectangle per END, `flag_friendly` and
  `flag_hostile` once the loader adds them to the runtime's zones; the map's own zones are untouched) and `modes.flag.hold_s` (30).
  `versusModeMissionOf` gives each side ONE primary `capture` (`raid_flag_<side>`) on the OTHER end's flag zone with `seconds: hold_s`.
  **No sim code moved**: `capture` already held a zone alone and reset on contact (`holdTicks = 0` whenever the ground is not held),
  `side` and the completion tick came with P1/P2. The rule, read from the engine: a unit of the raiding side inside the zone, **no
  enemy unit inside it** within the 6-tile contest radius of one of them, for `hold_s` seconds in one go. Fire from OUTSIDE the zone
  contests nothing, so a flag is held by the ground and a defender has to be on it. Two raids that finish on one tick are a draw
  (exact mirror raids do, in the probe: 1-4% of games), and the draw now names its mode.
- **Validator** (`tools/validate_versus_modes.mjs`): `flags` exactly when the `flag` mode is; every flag tile in the map and open
  ground; neither anchor inside a flag (a seat spawned on its flag contests it from tick 0); the two flags and a flag and a camp
  disjoint; no map zone already called `flag_<end>`. `tools/src/validate_versus_modes.test.ts` also pins the flags a half turn apart
  and clear of every spawned unit.
- **The probe** (`pnpm versus:probe -- --mode=flag`, `tools/src/backtest/versus-modes.ts`): the first two infantry units in placement
  order (latched, never re-picked) `attackMove` onto the enemy end's flag; **the rest of the force is the base probe's blob**
  (attack-move on the other side's living centroid). A `move` raid was tried and dropped: with no one stopping to fight, 95 of 96
  mirror games finished on the same tick (a draw), which measures nothing. Passive seat: no orders at all. The self-check's cut end
  also issues no raid (its lone survivor is the first squad, and a one-man race against a raid is no control).
- **Fitting (seeds 0-191 only).** The flag zone is the one free number. A sweep of 5x5 open windows (24 seeds each, then 96, then 192
  for the survivors) found the result **brittle in position**: on milh_flats the goal share was 70-79% for flags at y 11-13 on the west
  edge and 29% one tile lower (y >= 14), because below that line the raiders cross the middle where the blobs meet; on wadi_tarfan
  neighbouring windows swung the leader from 52% to 66%. Shipped: wadi_tarfan `[6,30,5,5]` / `[37,13,5,5]`, milh_flats `[4,11,5,5]` /
  `[39,32,5,5]`. Read on 4000-4287 (288), see `WIN_MODE_FAIR_MAPS`'s comment in `@lions/net` for the numbers. The probe cannot say the
  mode is good to play: it says the ground is fair for a raid and a passive seat cannot hold out.
- **The cap of a points room** is decided on the points (`outcome.ts` `byPoints`): the higher score wins, a level score draws, compared
  on the exact 1/1200ths. The result is `{ by: 'time', forces, points }` (`points` present exactly then, whole points by side), and the
  end panel says "Time - won on points (355 vs 212)". A camp room, a flag room, a stalemate and every annihilation room read surviving
  value exactly as before (`outcome.test.ts` pins the keys of the result). The probe's points games never reach the cap (mean 11-12
  minutes against 25), so the 576 held-out games re-read identically. A forced read (`--target=5000 --passive=off`, 48 seeds from
  4000, every game ending on the cap) decides on the points and reads wadi_tarfan west 21 / east 27, milh_flats west 28 / east 20, no draws.
- **End wording.** A draw in a mode room carries `mode` (`{ kind: 'draw', by: 'mutual', mode }`): "Both flags were captured together" /
  "Level on points: ..." / "Both camps fell together". `mode` absent (both sides wiped) is still "Both forces destroyed".
- **The arena's setup screen** (`ui/arena-setup.ts`, DEV only) has a "How to win" control that lists `winModesOffered(map, matchup)`
  and nothing else, hidden where nothing is offered, locked while a run goes; the cap follows the mode (the map's own) until typed in.
  `arena-control.ts` accepts `mode` (`annihilation` adds no argv) and refuses, as `bad_mode`, whatever `refusalOf` would.
- **The flag on screen and in `observe`.** `net/flag-view.ts` (import-free, one function for both) gives `{ holdSeconds, mine, theirs }`
  with `state` open / raiding / contested / captured and the seconds held; the browser draws two zone outlines (`flagMarksOf`: yours
  solid until they hold it, theirs dashed until you do) and the `NetFlags` panel in the points panel's corner. Both flags' state is
  public by design, like the score of a race; no unit is named. The bot prompt (`win-rule.ts`) swaps in the raid rule and what to
  defend, and its points fallback now says the cap goes to the higher score.

### Phase 4 (GH-976 P4): the five other open maps, and KDF against Sarim

- **What moved.** No sim source, no snapshot row, no pin: `data/versus/modes/<map>.json` for `tel_marum`, `beit_sahwan_outskirts`,
  `rujm_sawda`, `wadi_tarfan_l` and `milh_flats_l`, the probe, and the Worker's allow-list. Both `points` and `flag` were then offered in the
  mirror on all seven open maps (`WIN_MODE_FAIR_MAPS`); `camp` was still nowhere (see "GH-976 camp-mode" below). **Today:** `points` is still on
  those seven (`beit_sahwan_outskirts` and `rujm_sawda` were delisted and relisted on 12 Nov with re-fitted targets, PRs 1287 and 1296, with the finite
  APS of PR 1050 as the cause); `flag` is on four (`wadi_tarfan`, `rujm_sawda`, `wadi_tarfan_l`, `milh_flats_l`) after GH-1139 pulled it
  on 8 Nov (PR 1141), PR 1286 relisted it on five maps and PR 1307 took `milh_flats` off on 13 Nov, as the "Capture the flag is back in the lobby" entry above says.
- **The probe reads a KDF-v-Sarim cell.** `pnpm versus:probe -- --mode=flag --maps=<id> --arr=kdf/sarim,sarim/kdf` (the factions by END,
  friendly first; the default is the mirror). A faction mode room is the two PLACED forces with no production and no tunnels, because
  `economyRoom` is false for any mode room, so the arm plays it with the orders it plays a mirror. The verdict line reads the leader twice:
  over all seeds and over the DECISIVE games only (a same-tick double capture is a draw and no one's win), and a cell nobody won fails the
  second instead of passing on zero over zero. `--flags=<x,y,w,h/x,y,w,h>` and `--hold=<s>` move the flag grounds in memory for fitting,
  as `--zones`, `--kill` and `--target` do for the race; `--zones=name:rate@x.y.w.h` declares a ground.
- **A ground the mode declares.** A `points` zone may carry `at` and `size` (both or neither): the loader adds it to the runtime's zones as it
  does a flag's, and the map JSON is untouched (tel_marum and beit_sahwan_outskirts are campaign maps whose own zones sit unevenly between
  the seats). The validator wants a name the map lacks, every tile inside the map, half of them open, and neither anchor inside.
  `tools/src/validate_versus_modes.test.ts` also checks that **no scoring ground and no flag has a spawned unit on it at tick 0** (a seat that
  stands in a zone holds it and is paid for standing still); it found `tel_marum`'s `approach`, `pass` and `valley_s` each under one unit, and
  the file now declares grounds the forces do not reach.
- **The method.** Zones, flag grounds, rates and targets fitted on seeds 0-191 (a coarse screen of 24-32 seeds, then 96, then the pooled 192),
  one read on 4000-4287 (288 seeds), no lever pulled on those. Rule for a choice between candidates, fixed before the read: the one whose
  smallest margin to a bar (60/40 over all games, 60/40 over the decisive games, 70% by the goal) is largest on the pooled 192.
  Where a file was read on 4000-4287 and failed (tel_marum points at kill weight 9; wadi_tarfan_l flag at (48,56)) the failing read is in
  the PR table, and the file shipped is the other candidate, read once.
- **The flag is a race, and the surface is jagged.** With the probe's play (two squads attack-move on the flag, the rest of the force is the
  blob) the outcome is decided by who reaches the other's flag first, so a flag position is either a 100/0 or a draw (the two raids finish on
  one tick) unless the raiders and the blobs meet on the way. Fair positions are isolated: on tel_marum the leader went 53% to 97% moving a
  flag one tile. They are fair for this probe's play. Read the table as "not shown unfair", not "balanced".
- **KDF against Sarim: no cell was offered after the P4 review** (until GH-1381, next bullet but one). One cell of 12 passed on 4000-4287, the points race on `wadi_tarfan_l` in both seat orders, but only
  at **10 points per 100 value and a target of 400**, and the PR 1020 review measured why: about 80% of its points came from kills (held ground
  20%, against 87-91% on `milh_flats_l`, `tel_marum` and `wadi_tarfan`), a two-minute kill race, and at the real race (1 per 100, target 600)
  the faction cells read Sarim 63.2% and 64.2% on 9000-9287. A cell tuned to pass is not a cell read fair, so it was removed and the
  `wadi_tarfan_l` mirror file went back to 1 per 100 and 600 (read on a third range, 12000-12287: 135 / 153 / 0, 96.2% by the goal, passive
  288 / 288). The flag never passes in a faction cell: the two raids are equal infantry on equal legs, and what decides them is the blob fight
  near the flag, which is not level between a Kornet wall and an armoured column (KDF 100% on `wadi_tarfan_l` at the mirror-fair flag, Sarim
  100% on `wadi_tarfan`, 89-100% on `tel_marum`; the one `wadi_tarfan_l` flag level for both orders on 0-95, (48,56), read Sarim 60.8% on
  4000-4287 and its mirror is 90% east). `tools/src/validate_versus_modes.test.ts` pins the three grounds a Sarim `atgm_cell` stands on at tick 0
  in a faction room (the `tel_marum` friendly flag, a `wadi_tarfan` bluff in each order). The raw reads: `docs/agent-notes/win-modes-p4-reads.txt`.
- **The allow-list.** `WIN_MODE_FAIR_FACTION_CELLS` (`@lions/net`) is per mode, per map, the HOSTS that passed: `winModeAllowed(mode, map,
  matchup)`, `winModesOffered(map, matchup)` and `winModeRequest` read it, so the route and the room still ask one question. A cell not in it
  is a 400 `win mode not offered on this map for this matchup` (38 of 42 today); `config.test.ts` walks every cell, `routes.test.ts` and `match-room.test.ts` pin the cells that were read, and the tests that need an offered cell add one to the table for the length of the test.
  The lobby says "Both forces start on the field; nothing is built or bought" instead of the economy line while a mode is picked on a
  faction pairing.
- **GH-1381 (16 Nov, under the lead's ruling GH-1378 Q11: the probe runs report-only; an opening that passes the existing bar may proceed, no
  tuning): `camp` KDF v Sarim on `wadi_tarfan` and `wadi_tarfan_l`, both hosts, the first faction cells offered.** Read once on 4000-4287 (288
  a cell, the shipped forward camps and `wipe: after_camp`, `--mode=camp --arr=kdf/sarim,sarim/kdf --seed-from=4000 --seeds=288`): leader
  55.2% / 50.0% (wadi_tarfan, host KDF / Sarim) and 51.7% / 53.8% (wadi_tarfan_l), 100% by the goal, the passive seat lost 288 / 288 from each
  end, G4 holds 0-7 of 288 a side, G5 mean raze 23 s of 120 and 55 s of 240, no game wiped and unrazed. The table is in `config.ts`. Not
  offered on the same reads: `points` on wadi_tarfan (Sarim 89-94%, 13-16% by the goal) and wadi_tarfan_l (Sarim 70.5% / 68.4%), and on 48-seed
  screens `points` on tel_marum and `flag` on both Wadi Tarfans (0-19% by the goal). `validate_versus_modes.test.ts` now also reads the camp
  tiles against the Sarim placed force in each offered faction cell (the mirror test reads the KDF force alone). The annihilation (economy) pairing on the
  four mirror-only maps did not pass (96 seeds, placed and economy): rujm_sawda KDF 72-87%, milh_flats_l Sarim 61-76%; beit_sahwan_outskirts and
  milh_flats have no rules file, so no economy room can be built on them (placed force only, report: milh_flats 56.3% / 53.1%, beit 60.4% / 57.3%).

## Production works: the forward camp (GH-277 follow-on, 4 Nov 2026)

Design: `_coord/producing-buildings/design.md`; the lead's rulings are the last three comments on GH-277 and win where they differ.
`kdf_forward_camp` is a field work (owner 0, buildable) with a `production` block. Placeholders until G-NUM: 350 logistics, 40 s,
300 hp a tile, 2x2, count 1. It sets neither optional field (`roles`, `build_time_mult`), so it builds the whole camp menu at the
camp's speed; it carries the medic station's heal (radius 4, past the 70% cap) and the workshop's vehicle repair (radius 4, 30 s of
component repair), the two existing aura blocks. Art: it draws `buildings/camp.glb` until the lead approves a new Meshy model.

- **The line is the tail.** `stepWorks` on `structureComplete` of a type with `production` calls `appendLine`, which pushes onto the END of
  `lines[0]`: no index a command carries ever shifts, and a destroyed work's line keeps its index and its slot (so does its count: not
  returned). `lineAlive` is `alive && progress === ONE`, so a stake never has a live line. The first item can advance the tick after.
- **State.** `appendedAnchors` (structure rows, in the order opened; snapshot `state`) and `authoredLines0` (where the tail begins;
  `config`, set at the end of `buildLines`). The tail folds into `economyHash` AFTER everything else (`'FWL1'` marker, count, then each
  anchor's structure type index) and only when `appendedAnchors.length > 0`; nothing else moves in a world that never completes such a
  work, which is why ECONOMY_PIN, RUNTIME_DIGEST_PIN and the versus pins did not move. `FORWARD_LINE_PIN` (determinism.test.ts) is the
  replay that sees it.
- **The menu.** `production.roles` (a subset of unit roles) makes a per-line filter: `lineTakes` in `firstRefusal`, after the camp check and
  BEFORE the population cap, so a tile pinned to a line that cannot build the unit reads `NOT_ON_LINE` (`'not_on_line'`, a code the dock
  words) and not "population full". An unnamed build only ever goes to a line that takes the unit; `shortestLine(side, byRole, role)`.
  `unitInfo` may carry a `role` (the app's does); a unit with none is not on a restricted line. `buildBlockedReasonOn(unit, line)` is the
  named-line walk (a separate method: `buildBlockedReason`'s second parameter is the SIDE). `build_time_mult` (1.0..2.0) makes an item
  `ceil(base x mult)` ticks on that line (`lineBuildTicks`; 1.0 returns `base` untouched).
- **The cap.** `worksReason` returns `no_line_slot` (after `none_left`) when authored lines + lines opened + production works charged or
  under construction would pass `MAX_PRODUCTION_LINES`; a join of a live site is never refused for it. `validate:data` counts the listed
  production works toward the same bound (`validate_production.mjs`) and refuses a `production` type that is unbuildable, not owner 0,
  carries `produces_for` (it would be the convoy rear), names a role no KDF unit has, or is placed by a mission's `structures[]`.
- **What it is not.** Never the rear (`produces_for` stays camp-only, so `productionAnchor`, `syncRear`, demolition and the AI are
  untouched), pays no income, is captured by nobody, is not on the enemy's line table (`lines[1]`, `enemyLast` do not grow: D7), and is
  off in versus (`raiseWorks`/`cancelWorks` are dropped for every versus room in `packages/net/src/ownership.ts`, and `applyQueued` refuses them from any side but 0). A field-works room (the host's `fieldWorks` option, annihilation KDF v KDF, the lead's ruling of 18 Nov 2026) opens the other works but still holds the forward camp out of its offer (`versusFieldWorks`: its line would build nothing, for the room runs no production; HOLD FOR LEAD). There ownership passes `raiseWorks`/`cancelWorks` for the seat's own side, and the works-only runtime (`ctx.worksOnly`) keeps side 1's offers, charges, sites and appended lines in their own rows (`worksOfferList1`, `worksPending1`, `worksSites1`, `appendedAnchors1`), folded into `economyHash` and carried by the snapshot only under the flag. The sim's per-side appended line works in such a runtime (tested in `versus-works.test.ts`). Two sides never hold one key pending at once (the second is refused at the click as an `overlap`, uncharged), because `constructRefused` names no side. Fog: an owned structure is a target once the enemy has seen it.
- **Snapshot.** `restoreAppendedLines` makes the tail in the restore's apply step, before the line records merge in place; the plan decodes
  against placeholders and `checkAppended` refuses an anchor that is not a complete production work, a repeat, or too many. The witness
  world is `runtime-forward-world.test-helper.ts` (a TEST work with `roles` and `build_time_mult` set, so both paths run); it is the only
  world in which a field work is raised, so the sim-structure and works rows left `SNAPSHOT_COVERAGE_EXEMPT`.
- **UI.** The works tile and glyph; the dock row is "Forward {n}" (n counts forward lines only, camps keep "Camp {index+1}"), and a lone
  forward line always has a row; a tile pinned to a line is judged against THAT line's menu (`tileState(..., onLine)`). Placing shows the
  footprint pad and two dashed rings (aura 4, contest 6; `worksShapeOf().contest`); selecting the camp shows the same rings. No world mark.
  The field-works sandbox (every KDF Free play since 18 Nov 2026; `&works` before, an alias now) lists the camp like any `kdf_` work and now has a unit menu (the KDF units it loads models for) so a unit can be
  built from the line. Check: `tools/src/perf/forward-camp-check.ts` (port 5195, music off, one Metal browser).
- **Cost.** A busy forward line adds one contest scan a tick, the same as any second authored camp: about 0.004 ms/tick at 303 units; an
  idle one about 0.00001 ms.

### GH-976 camp-mode: why "destroy the camp" failed the passive-seat bar, and the one map it passes on

- **Diagnosis (96 seeds, 0-95, both maps, the camps of P1).** Two causes, neither is the camp's hp. (1) *The passive bar*: the camp sat inside the
  defender's reach, so the all-in attacker met a force standing in cover on the way to it. wadi_tarfan passive west lost 17 / 96 (attacker wiped 5,
  or left with 2-4 units that never razed the camp and the game went to the cap and the surviving value: 12), milh_flats 10 and 8. Camp size was
  screened (1x1 = 300 hp, 2x1, 1x2, 2x2): smaller camps made it WORSE (milh_flats passive wins 17 and 32 of 96 at 1x1). (2) *The goal share*: two
  blobs that attack-move on each other's camp meet, and the wipe ends the game before a camp falls: 3% (wadi_tarfan) and 56% (milh_flats) decided by
  the camp. `--wipe=off` takes the goal share to 100% (annihilation is the cause) and leaves the passive wins (8-44 of 288), so (1) is defender advantage
  and not an annihilation artefact.
- **The data lever.** The `camps` of a mode file (any open 2x2, within `MODE_CAMP_REACH` 10 of the seat's anchor (`tools/validate_versus_modes.mjs`; the ECONOMY camps keep `CAMP_REACH` 6), point-symmetric where the map is). Moving the
  camps forward, toward the enemy, takes the passive seat out of its own cover: the attacker razes before it fights. Passive lost 48 of 48 in every
  forward cell of wadi_tarfan and milh_flats. The goal share is the second lever, and only milh_flats moves it: (15,39) / (31,7) reads 96% by the goal.
- **Shipped: `camp` on `milh_flats` only, camps (15,39) and (31,7).** Fitted on 0-191 (92 / 100, 52.1%, 96.4% by the goal, passive 192 / 192 from each
  end), read once on 4000-4287: west 137 / east 151 / draw 0, 52.4% over all and decisive games, 96.5% by the goal, passive lost 288 / 288 from
  each end. It is a RACE (mean 95 s), read as "not unfair for this probe's play" like the flag. (The raid took 32 s on the east camp and 82 s on
  the west one, and a defender that stood on its camp held it 55 / 96 in the west and 8 / 96 in the east. That gap was the EXIT CORNER, not the
  terrain: see "The exit corner" below. The numbers in this bullet are the pre-fix reading.)
- **`camp` on `wadi_tarfan` and `wadi_tarfan_l` (GH-976, 5 Nov; the lead's ruling).** Forward camps with `wipe: after_camp`: wadi_tarfan (13,18) exit (12,17) and
  (33,28) exit (35,30), reach 8; wadi_tarfan_l (26,30) exit (25,29) and (68,64) exit (70,66), reach 10; all point mirrors. The screen that found them
  (stride-2 grid, reach 7-12, 6-seed passive screen then 24-seed all-arm, finals at 25000) read wadi_tarfan at (12,18) / (34,28); that pair puts a PLACED-force
  unit on a camp tile ((12,18) and (35,29) at spawn) and `validate_versus_modes.test.ts` "no camp tile is a tile the placed force spawns on" refuses it, so it was
  moved one tile east, which keeps the reach and the mirror. Fresh seeds 28000-28191 (192 per arm, mirror): wadi_tarfan west 101 / east 91 (52.6%), 100% by the goal,
  passive lost 192 / 192 from each end (0 wipes), holds 8 / 17, active mean raze 61 s of 120; wadi_tarfan_l 100 / 92 (52.1%), 100% by the goal, passive lost 192 / 192 from
  each end, holds 14 / 13, active mean raze 88 s of 240; no wiped-but-unrazed game in any arm. The **passive-arm failure of the old camps was placement, not structure**:
  a passive seat loses every game once the camp stands forward of its anchor (relative to the enemy). milh_flats_l, rujm_sawda and tel_marum stay out: no placement
  passed every gate (rujm_sawda fails G5 on one unrazed game or G4; tel_marum's east end wins 70% and its camps cannot be true mirrors on a map that is not
  point-symmetric; milh_flats_l passed but 15% of its defend games end on the cap). The long defend games on milh_flats_l are why it is not listed.
- **The exit corner (GH-976, 5 Nov).** `structureExit` answered `exitTile`, the first open tile of a ROW-MAJOR scan from the NW corner of the ring. That
  is not point-symmetric: the west camp's exit was (14.5,38.5) on its back side, the east camp's (30.5,6.5) facing the attack, where the mirror of the
  west exit is (33.5,9.5). The raiders aim at the enemy camp's exit and the defender stands on its own, so one end raided in 32 s and the other in 84 s
  and a standing defender held 55 / 96 west against 8 / 96 east. Mirroring the exit alone moved the east end from 88 / 8 to 51 / 45. The fix is data
  and a setup-only override: a camp in a mode file may carry `exit: [x, y]` (a tile index, an open ring tile of the footprint), milh_flats
  west (14,38) and east (33,9); `Sim.setStructureExit` (setup-only, refused after tick 0 and on a blocked tile) is written by `modeRuntime`, and
  `structureExit` returns it, else the scan. `exitTile` and garrison spill are unchanged, so no shipped mission moves. The override is two
  `state` snapshot columns (`stExitX`, `stExitY`) and OUT of `hash()`, like `stProducesFor`. `validate:data` holds it: the exit is an open ring tile,
  and on a point-symmetric map (0 differing tiles under (x,y) -> (W-1-x,H-1-y) in rows and elevation) the two exits, authored or derived by the scan,
  are point mirrors (wadi_tarfan's mode file carries (6,6) / (41,41) for it; its camp mode is not offered). The same bias sits in the ECONOMY rooms
  of milh_flats_l, rujm_sawda, wadi_tarfan and wadi_tarfan_l (the hostile exit and production delivery are on the NW corner); that is the economy
  rules files' to fix, a separate change that moves their replays. Re-read after the fix: see the PR for the 9000-9191 numbers.
- **The economy rules files carry the exit too (GH-976, 5 Nov).** `ends.<end>.camp.exit` in `data/versus/<map>.json` (`versus_rules.schema.json`),
  an open ring tile, written by `economyRuntime` through `Sim.setStructureExit` after `runtime.start()`. milh_flats_l (13,74) / (82,21), rujm_sawda
  (7,7) / (72,72), wadi_tarfan (6,6) / (41,41), wadi_tarfan_l (16,16) / (79,79): the friendly exit is what the scan answered, the hostile one its point
  mirror (it was 3 tiles per axis nearer the centre). `validate_versus_rules.mjs` holds the same mirror rule as the modes validator (`scanExit` and
  `pointSymmetric` live there now). The generators (`tools/maps/*/build.mjs` and the three `_redo` twins) emit the exits. Only wadi_tarfan and
  wadi_tarfan_l are economy rooms in play (`FACTION_MATCHUP_MAPS`); milh_flats_l and rujm_sawda are mirror-only, so their exit changes no shipped room.
  The 200-tick `VERSUS_ECONOMY_PINS` did NOT move: no unit is produced or delivered in 200 ticks of an idle room, and the override is out of `hash()`.
- **Not offered, and why.** Screened over the camp ground the reach allows (24-48 seeds a cell, 0-47): wadi_tarfan best goal share 22%
  (16,15), rujm_sawda 33%, wadi_tarfan_l 25%, milh_flats_l 25%, tel_marum 33%, beit_sahwan_outskirts 0% (and 75-83% for one end). The passive bar passes
  at the forward cells, the goal share does not: the blobs meet. That is an engine rule (annihilation off in a camp room, or a wipe that does not end a
  game while the other camp stands), not data. `--wipe=off` on the shipped milh_flats camps was not needed (96.5% already).

- **Camp mode `wipe: after_camp` (GH-976, 5 Nov, the lead's rule A: "wipe, then raze").** `modes.camp.wipe` is `"ends"` (default) or `"after_camp"`
  (`versus_mode.schema.json`; typed `string` in `VersusModeFileJson`, so JSON-module call sites typecheck). `MatchWorld.campWipe` carries it,
  `goalsOf` hands it to `outcomeOf` (app only; no sim change, no hash change). With `after_camp` and exactly one side armed, `outcomeOf` returns
  ongoing: the wiped side's camp stands until razed, and the razer's `goalOutcome` is the win. At a stalemate or the cap that lone armed side wins
  (`armedWins`, `by` stays `stalemate` / `time`), because `byForces` counts unarmed value and could hand the cap to the wiped side. A mutual wipe is
  still a draw; surrender and forfeit are room endings and untouched; `ends` is byte-identical. milh_flats, wadi_tarfan and wadi_tarfan_l ship `after_camp`.
  Probe gates (`tools/src/backtest/versus-modes.ts`): G5 (after a wipe no capped game, mean wipe-to-goal at most 120 s on 48x48, 240 s above), G4 (the
  `--defend` arm), the report-only G1b contested share, and `passiveLost` now reads `cleanWins` (goal or wipe only; it counted cap wins before).
  `--camps=rules --camp-wipe=after_camp` screens a map with no camp block with its economy-rules camps, in memory. A survivor that cannot hurt a
  camp (one mortar team left, seed 18175 of milh_flats, defend east) runs to the cap: G5's "never razed" count is what sees it.

- **wadi_tarfan camp, passive west: 8% of games run to the cap (GH-2376, part of GH-1626; report only, 16 Dec 2026, dev ab0fb0bfb).**
  `pnpm versus:probe -- --mode=camp --maps=wadi_tarfan --seeds=N --seed-from=F`: KDF mirror, passive west, cap 30,000 ticks, shipped camps, `after_camp`. Block
  3000..3029 (GH-1626's) reproduces 4 of 30. Fresh: 41000..41029 0 of 30 (east 1); 42000..42191 **16 of 192** west, 14 of 192 east, every one a passive win. 5 Nov read 0 of 192
  (28000..28191): a rate change, far outside sampling noise. Camp data and map are unchanged since 7e0c922cc; 53 commits touched `packages/sim/src` since (GH-1963's pivot
  rate is one candidate); not bisected, so what moved it is unknown. The probe's own G5 line sees it ("17 wipes, 1 razed, 16 never razed"), and so does the `after_camp` bullet above.
  **Mechanism, seed index 42005:** the attacker is wiped and nobody razes. Light units run in (drone 245, infantry 779, IFV 794) while the Lavis stop to fight at gun standoff
  (in reach only at 1176, 1196); the defenders kill them piecemeal, the camp loses 262 of 1,200 hp, and at tick 4520 the last three hulls are `firepowerKilled`, so
  `armedStanding` (`outcome.ts:166`) reads a wipe. Units fire on a structure only with no unit target (`sim.ts:9129`). Under `after_camp` a wipe ends nothing (`razeOn`,
  `outcome.ts:321`), the passive seat gives no order (`versus-modes.ts:188`), and the cap goes to it (`armedWins`, `outcome.ts:325`) 25,480 ticks later, camp at 938 hp. All 16 cap
  games share it (wipe at 3160 to 10140, camp at 162 to 1,200 hp). Cap games lost more attackers by tick 2000 (9.8 against 6.7); who wins the opening exchange differs per game.
  **Directions (none tried):** (a) read it as the gate's finding; (b1) the probe's passive arm scores an attacker wipe as a loss (probe only, a measurement change); (b2) `outcome.ts` ends the
  match at a wipe (reverses the lead's 5 Nov rule A, "wipe, then raze"); (c) the passive seat attack-moves on the camp after the wipe, as the G4 defender does; (d) camps further forward;
  (e) bisect. Tracer: `cd tools && npx tsx src/backtest/camp-cap-trace.ts --scan=42000:192` or `--seed=42005`.

- **The set-up phase (GH-976, WP2 of capture-the-flag v2).** `Sim.beginSetup({ untilTick, region })` before tick 0, once; it latches `setupLive`
  and every other piece hangs off it (`hash()` folds `'SU'`, `setupUntil`, `readyMask` and the region only behind it, so no other pin moved; the new pin is
  `SETUP_WORLD_PIN`). `setupActive` is `tickCount < setupUntil`; `setupReady` (the command) sets a side's bit, and with both set `setupUntil =
  min(setupUntil, tickCount + SETUP_BELL_DELAY_TICKS)`. The `setupBell` event is pushed by the tick whose count IS `setupUntil`, before `applyCommands`.
  While active: (1) `SETUP_REFUSED_KINDS` (11 kinds) is the first statement of `applyCommands`' loop; (2) weapons tight: `stepCombat` takes the
  pinned-branch writes for every unit, `stepKamikaze` returns, `stepDemolition` zeroes; detection still runs, so fire starts on the bell tick itself
  if the forces already know each other; (3) the region clamp, a CLOSED boundary for sides 0 and 1 (never above): the wall-clip slide, the
  post-separation revert, `disembark` (the `+HALF` spot, else the hull's own spot, else REFUSED and the rider stays aboard; a dead carrier never refuses),
  `unloadAir`'s `spreadTiles`, and the `stepAirCarriers` landing snap; (4) `garrison` is refused per unit for a building whose centroid tile or `exitTile`
  is outside its region (`spread` runs as the plain order). Facts worth knowing: the clamp holds an aircraft too, a clamped unit keeps `moving` 1 (so
  `setupHeldAtLine` is the HUD read), and the landing-snap guard is reachable only by a carrier already outside its region (a goal tile is a tile centre,
  so a carrier in an own tile is never within half a tile of a band LZ). `support` is a runtime kind: `queueCommand` never hands it to `applyCommands`, so its
  `SETUP_REFUSED_KINDS` entry has no observable effect to read and its test row is held only by the key-set comparison. The region helper lives in
  `@lions/data` (WP1); sim tests and `tools/src/setup-weapons-tight.test.ts` build theirs inline.

- **The set-up kit, `ground_only` and the bell wait (GH-976, WP3).** `Sim.setSetupKit(kit, bans)` after `beginSetup`, before tick 0, once: `kit[i]` is slot i of
  `@lions/data`'s `SETUP_KIT_PIECES` (hesco, sandbag_post, t_wall), `bans` are `[x, y, w, h]` rects (the flags' ground). `fortify {side, kit, x, y}` and `unfortify
  {side, x, y}` are commands; `fortifyReason(side, kit, x, y)` is the pure refusal, in this order: `not_setup`, `no_kit` (bad slot or side, or allowance 0),
  `placements_spent` (`SETUP_PLACEMENTS_PER_SIDE` 36 lifetime accepted, never refunded: structure ids are never reused, R0.10), `outside_region` (also off the map),
  `banned`, `occupied` (a living, surface, non-airborne, un-garrisoned, un-carried body on the tile, ANY side), then `footprintRefusal(x, y, 1, 1)` (the rules of
  `placementReason`, extracted: `placementReason` calls it with the buildable's footprint, so field works are byte-identical), then `no_structure_slot`. An accepted
  piece is `addStructure(.., { owner: side })` (so `fwLive` and the owned-structure latch turn on, R0.12) with `stKit[s] = slot`; `unfortify` refuses a garrisoned post
  (`occupied`, R0.11: `removeStructure` would throw) and refunds the allowance, not the placement. New state: `kitLeft` (side x 3 + slot), `kitPlaced`, `stKit`; new
  config: `kitStructType`, `kitBans` (both hashed). All of it folds into `hash()` inside the `setupLive` block after the marker `0x53550977`. Aircraft: `Sim.isAircraft(id)`
  is the TYPE flag (landed or not). `ObjectiveJson.ground_only` (TS type only, never in `mission.schema.json`) makes a `capture` skip aircraft and anyone an aircraft
  carries (landed or hovering) in `livingIn`/`contestedIn`/`enemyNear`; a unit in a GROUND vehicle keeps today's rule. `stepGoals` returns before `stepObjectives` while
  `setupActive`, so a flag's hold clock starts at the bell. 36 placements in one tick on wadi_tarfan_l with 30 live fields cost about 6.6 ms
  (`tools/src/perf/setup-kit-timing.ts`, printed, not a gate).

- **The flag backstop (GH-976, WP6a, lead ruling 9 Nov 2026).** In a flag SET-UP room (`flagSetupRoom(config)`), a match nobody has won 12 minutes after the
  bell is decided on standing-force value: the higher `forcesOf` wins, a level value draws, `by: 'time'` (the panel's existing "Time — won on remaining
  forces" line; no new string). `FLAG_BACKSTOP_MINUTES` (12, `@lions/data`, a ruling pinned in `versus.test.ts`) counts from the BELL (`sim.setupBellTick`, which
  an early Ready moves earlier), not from tick 0, so the set-up never eats into it. It is NOT sim code: `hashTickOutcome` passes `outcomeOf` a cap of
  `min(room cap, flagBackstopTick(config, sim))`, so the goal still wins first (a completed hold at the stop tick beats the value rule), annihilation and a
  stalemate still end it first, and the decision lands on the first hash tick at or after the stop. `flagBackstopTick` is null before the bell
  (`setupActive` true or absent), in a world with no set-up (`setupBellTick` -1) and in every other room, so v1 flag, camp, points and economy rooms keep
  their caps and the sim's golden hash did not move. Measured as WP5e (GH-976, seeds 53000..53095, three maps, a scripted attacker): it decides 59-68% of games
  and picks the side that went on to win in 93-94% of the games play would have decided later. `tools/src/net/cap.ts`'s `capOutcome` is unchanged and still reads
  the room's own cap: a harness that settles a set-up room on the cap tick instead of through `hashTickOutcome` does not see the backstop.

- **Save and resume mid-mission, the library (GH-1393 slice 1; design `docs/superpowers/specs/2026-11-15-mid-mission-save-design.md`).** `packages/app/src/mission-save.ts` turns a running mission into one JSON record (`suspendMission`, `serializeSuspended`) and a record back into a restored world (`parseSuspended`, `prepareResume`, `restoreMission`). It is `encodeSim`/`restoreSim` plus a shell: no second serialiser, no UI, no storage, nothing imports it yet. **The version rule is the lead's: a save survives every update that did not change the sim, so the BUILD string is recorded and never compared.** It is refused (`older_version`) when the record version, `SIM_EPOCH`, `SNAPSHOT_FORMAT` or a schema digest differs. Changed shipped data (`shippedContentDigest()`) is NOT a refusal: `prepareResume` reports `contentChanged`, and nothing reads it. **Since GH-2208 the epoch's fingerprint folds the shipped sim content** (units, structures, maps, missions minus their text, formations, the versus files, postures, challenges, computer levels, start layouts; `contentPin` in `tools/src/sim_epoch.test.ts`), so a data-only PR turns that test red until it writes the new fingerprint AND a `// Epoch N, fingerprint F: why` history line in `sim-epoch.ts`, bumping the epoch when the data changes play. A world restored onto must be built from the record's frozen inputs and is proven before its first tick: sim hash and runtime digest equal `hashAtSave`, else `damaged`. A refusal leaves the world half-written; build another and keep the record. `SIM_EPOCH` (`packages/sim/src/sim-epoch.ts`) is bumped by hand with its fingerprint in ONE literal; `tools/src/sim_epoch.test.ts` hashes the pin constants in `determinism.test.ts` and goes red when a pin moves without the record. Moving a golden pin is therefore also the moment to bump the epoch. Measured (S0, economy room at tick 900, `wadi_tarfan`): 234 KB raw, 6.2 KB gzipped, 8.8 KB as stored text; the 128 KiB cap is provisional until a campaign mission at capacity 256 is measured. Not yet built: extracting `buildMissionWorld` from `bootBattlefield` (S2), the storage key and its single reader/writer, the UI, and the three-mission parity witness.

## The match recorder (GH-1398, slice 1)

`packages/app/src/net/match-recorder.ts` keeps what a versus or skirmish match ran, as the arena's frames file (`replay-file.ts`, v1: one format, not two). `MatchRecorder.record` has the shape of `FrameStep.beforeFrame`, so a client wires `beforeFrame: recorder.record`; `finish({ digest: { tick: sim.tickCount, hash: sim.hash() }, outcome, by })` closes it. `tools/src/net/replay-verify.ts`'s `verifyRecording(text, { build })` parses (refusing another build or version first), runs `replayToEnd` and compares the tick and hash: `ok`, `refused` or `desync`. No UI yet.
- **Everything that changes the sim must come through a frame.** The recorder sees frames, not calls: an order a test makes straight on the runtime (`rt.requestBuild(...)` between ticks, as one block of `two-client.test.ts` does) is NOT in the log, and the replay will not reproduce it. The economy stream (`economy-stream.test-helper.ts`) sends every order as a frame, which is why it is the recorder's oracle.
- **The log is the pre-ownership frame.** It is recorded before `applyFrame` drops anything, so a forged order is in the file and the replay drops it the same way (`match-recorder.test.ts` holds it).
- **No person or room in the file.** `scrubbedConfig` replaces `matchId`, `code`, each seat's `player` and `callsign` (none reaches the sim); the labels are the factions. A tampered command, drop, move to another tick, seed or end hash is a `desync` in the same test.
- **What the hash covers.** `sim.hash()` only, as the arena's `end` line does. The room's out-of-sim runtime digest is not a column in the file; its effects reach the sim hash through production, and the economy-room test shows a build order moves it.
- **Save and resume mid-mission, slice 2 (GH-1393; PR 1457 is slice 1).** *Save and quit* is in the pause menu (`ui/pause.ts` `onSave`; offered for a running campaign mission only: not the tutorial, a sandbox, a match or a spectated game), *Resume* is a row on the campaign board's footer (`ui/resume-row.ts`, in `showCampaign`). **One reader and writer:** `mission-save-store.ts` alone names the key; a write is read back and compared and a failure puts the previous record back (`writeSuspended`), a refusal is a line in the menu and the mission keeps running. **The boot resumes by reading the same live stores a new mission reads, after proving they are the ones it was started from:** `loadResume` (`mission-resume.ts`) refuses a save whose campaign (ledger, bought units, bought tiers) has moved (`moved`), so no frozen copy can clobber later progress; only the deploy pick is preset. The restore is written onto the world `startMission` built, proved before the first tick (`restoreMission`), the renderer re-seeded (`reseed`, `settleDead`), the shell record put back (`mission-shell.ts`: mission log, deductions, the fallen, narrated ROE reasons, evacuated count, deadline warnings; the stall hint restarts and the Bug note's replay log is not begun), and the mission lands paused. The save is dropped when its mission ends, and when a resumed mission is left or restarted on purpose. **Refusals are worded** (`ui/resume-copy.ts`), and the codes are pinned: `OLDER_VERSION_REASON` is held against the real sim's three table-version reasons (and the structural ones are held NOT to match). **`missionId` is cross-checked against the shipped missions on load** (`mission_unknown`). **The challenge amendment ids ride in the record** as an optional `amendments` array, ABSENT today (the lead's ruling on PR 1459, D10 pending); the field is validated if present and never written when not given. **The epoch fingerprint now includes `tuning.ts` by value** (`tools/src/sim_epoch.test.ts`): a tuning edit changes what a match does, and a constant no pin world exercises would otherwise move nothing; the price is that every tuning edit touches `sim-epoch.ts` too. **Size, re-measured on three campaign missions at capacity 256, 90 s in, an idle player so the enemy script is what moves:** 218-220 KB raw, 4.2-7.5 KB gzipped, 6.0-10.3 KB stored; the 128 KiB cap stands with more than 15x to spare. **Not proved headlessly:** `bootBattlefield`'s own build of the world (briefing, deploy choice, loaned force, dock) resuming through a real browser; the campaign round trip (`tools/src/mission_save_campaign.test.ts`) uses the playtest harness's builder. Hand-play one save and one resume before trusting it.
- **Save and resume, follow-ups from the slice 2 browser check (GH-1393).** (1) **A save survives Quit and Restart.** Leaving a RESUMED mission by the pause menu's Quit (the HUD's own leave never touched it) or Restart no longer deletes its save: a quit costs the progress since the resume and never the saved game, which only a finished mission (`dropSavedMission` on `missionEnd`), Discard on the board, or a Save over it removes. This is the safer of the two readings: a confirm that had to say "your saved game goes too" would still leave one mis-click between a player and the only copy, and the cost of keeping it is a Resume row they may not want, which Discard clears. Both confirms say so (`leaveCopy(freePlay, resumed)`, `hud.leave.confirm.body.resumed`; Restart's `pause.restart.confirm.body.resumed`). (2) **Save asks before it replaces another mission's save.** The slot holds one save; `savedMissionOtherThan` (in `mission-save-store.ts`, the one reader) names the stored mission when it is not the one being saved, `saveAndQuit` asks BEFORE it cuts or writes, and a "no" resolves `{ declined: true }` (a plain line in the menu, not a failure). The same mission's re-save, an empty slot and a save that cannot load do not ask. (3) **A resumed mission records no Bug-note replay, on purpose.** A replay is the start inputs plus every player order from tick 0 (`feedback/replay.ts`, "whole or nothing"); the save holds the world, not the orders that made it, so a log begun at the saved tick would reproduce a different battle under this one's name. `main.ts` does not `begin` the recorder when `resumed`, `replayLog.available` is false and the Bug form's replay row is disabled (`feedback/replay.test.ts`). Making it real means putting the pre-save log in the shell record (a format change, within the 64 KiB cap), which nobody has asked for. (4) **The "campaign moved" line names what moved.** `whatMoved` returns `ledger` (some key of the campaign ledger differs; a completed mission is the usual cause, but the digest proves no more, so the words are "your campaign progress has changed"), `units` (a unit was bought) and `upgrades` (an upgrade was bought); `campaignMoved` is exactly "not empty"; the board says "Since you saved: your campaign progress has changed, a unit was bought." The ids are internal and never reach the screen.
- **The verifier and format version 2 (GH-1398 slice 2).** `pnpm replay:verify -- <file.frames.jsonl> [--build <id>] [--json]` (`tools/src/net/replay-verify-cli.ts`) re-sims a recording and exits 0 (every checkpoint and the end match), 1 (desync) or 2 (refused, unreadable, bad arguments). The frames file is now **v2**: `REPLAY_FILE_VERSION` 2 is what the recorder writes, `REPLAY_FILE_MIN_VERSION` 1 is still read (the arena writes v1 and its files have no checks). A v2 `end` line may carry `checks: { every, hashes }`: `sim.hash()` after each multiple of `every` ticks strictly before the end (`checkCount`), 20 by default (`CHECK_EVERY_TICKS`), 59 numbers for a 1,200-tick match. The recorder takes them from `afterFrame` (the `FrameStep.afterFrame` shape), which must be called on EVERY frame in order or it throws, and given no `sim` it writes none. The verifier replays one tick a step (it overrides a caller's `perFrame`) and reports the first checkpoint that differs and the window `(afterTick, atTick]`; when every checkpoint matches and the end does not, the window is the last one (`atEnd`). It locates a divergence to within 20 ticks, not to the tick. A recording of another build is refused as `build_mismatch` naming both builds; another format version as `bad_file` with "format version N, this build reads 1 to 2"; both before any frame is read. **A recording is stamped with the build, which changes every commit, so no recording can be committed as a fixture: the tests record fresh.** Nothing under `packages/sim` changed in either slice.
- **The replay viewer (GH-2062).** `/replay` (`routes.replay()`, `ui/replay-viewer.ts`) plays a finished VERSUS match back from its command log. The live battlefield records every versus match it plays from tick 0 (`net/live-recording.ts`'s `LiveRecording`, wired as `beforeFrame` in `bootBattlefield`, loaded with the versus kit) and closes the recording in `showMatchEnd` on `sim.tickCount` and `sim.hash()`; the file is held in memory (`net/replay-store.ts`, one slot, never stored) and the end panel's "Watch replay" opens it. A recording that cannot be whole (a rejoin from a snapshot starts past tick 0, a frame out of order, past `REPLAY_MAX_TICKS`) is dropped whole, the match plays on, and no button is drawn. The viewer boots the SAME spectated battlefield the arena's replay page does (`spectate`, so no order reaches the sim), through `ReplayTransport`: pause is no frames released, speed 0.5x/1x/2x/4x is how many per animation frame, the camera is the battlefield's own. It reads its own `sim.hash()` against `end.referee` at the end and says so in words. A file saved from the viewer (or the arena's, v1 or v2) can be opened on the same screen; another build's is refused with both builds named. A single-player mission is covered since GH-2104 (next entry). The same-hash and dropped-command tests: `tools/src/net/live-recording.test.ts` (a real scripted match from `net/replay-game.test-helper.ts`), `ui/replay-viewer.test.ts` (the digest line from a real replay).
- **A finished mission replays in the same viewer (GH-2104).** A campaign mission records its own frames from tick 0 (`net/mission-recording.ts`'s `MissionRecording`, in the save kit chunk; `beforeFrame` is `LocalTransport`'s frame, before the ownership check, so a replay drops the same orders), and the `missionEnd` event marks it ended INSIDE the deciding frame; it closes in that frame's `afterFrame` on `sim.tickCount` and `sim.hash()` and is held in the same one slot (`replay-store.ts`). The file is the versus file with a v3 header, `{kind, v: 3, build, mission: {id, seed, start}}`, read by `parseAnyReplay` only (`parseReplay` still refuses it, so no versus tool can mistake one); `start` is `mission-resume.ts`'s `startInputsJson` (ledger, kit tiers, branch picks, bought units, deploy pick, amendments), capped at `MISSION_START_MAX_CHARS`. The viewer's `bootMission` runs `bootBattlefield` with `BattlefieldRequest.replay` (`net/mission-replay.ts`'s `MissionReplayRun`): the one boot, with every start input read from `replay.inputs` and not from the stores, the frames from the viewer's `ReplayTransport`, the watcher's HUD, a sink that drops every order, and no mission-end write, telemetry, save, dock, tutorial, hint mark, deploy screen or server nonce (`!replaying` / `watching` at each site; `mission-replay-wiring.test.ts` holds them by their text, since `main.ts` cannot be booted by a spec). It is a replay of the START plus every ORDER, which is why a resumed mission (the save holds the world, not the orders) and the tutorial (its steps complete objectives from the camera and clicks) are never recorded, and no button is drawn for them.
  - **Start inputs the sim reads that are not commands, and where each is captured:** the build (the unit/structure/map/mission JSON, tuning, formations: `header.build`, refused on another build); the mission id and the sim's seed (`header.mission.id`, `.seed`, `SIM_SEED`); the campaign ledger (roster pool with veterancy and names, the posture, mission results; `start.ledger`, which `campaignMission` reads the posture from); the amendments (`start.amendments`); the bought units that gate the loan and the dock (`start.unlocks`); the kit tiers and, once `BRANCHES_OPEN`, the branch picks (`start.tiers`, `start.picks`); the deploy pick (`start.deploy`). Not captured, because nothing the sim reads: the locale overlay (mission text), `time_of_day`, quality, audio. The seat is always 0 on side 0. Anything else added to `bootBattlefield` before `startMission` that reads a store, the URL or a setting must be added to `StartInputs` and to the `replay` overrides, or the replay is another mission under this one's name.
  - **The twin.** `net/mission-game.test-helper.ts` is the headless twin of the boot (the same functions in the same order, from `MissionReplayInputs`); its same-hash, dropped-command and descriptor tests are `net/mission-recording.test.ts`; the viewer's are in `ui/replay-viewer.test.ts`. Nothing under `packages/sim` changed. Not closed: the replay boot has no browser witness (there is no `ui:routes` replay step); a mission that reads the wall clock or `Math.random` outside the sim would replay differently, and none is known.

## Compound gates (GH-1438 E1)

The design is `docs/campaign/civilian-drama.md` section 2. A structure type with a `gate` block
(`structure.schema.json`; compiled to integers in `structures.ts` `gateFromJson`) is raised shut and
blocked like any structure. `stepGates` runs directly after `applyCommands`, before digging, detection and
movement, so passability is fixed for the whole tick. Per living gate, in ascending id: near (a living
side-0 unit, on the surface, not carried, not garrisoned, not an aircraft by type, not down, within
`((dx >> 8)^2 + (dy >> 8)^2) <= R*R*65536` of the centroid), the hold (reset while near, counted down
otherwise), then CLOSED -> OPENING -> OPEN -> CLOSING -> CLOSED. OPENING always completes; CLOSING goes back
to OPEN when someone is near again and holds while anything (any side, a man down included; not buried,
carried, garrisoned or airborne) stands on a gate tile. The tiles are blocked in CLOSED and OPENING only;
each flip goes through `beginFlips`/`noteFlip`/`recomputeFields`, the exact repair. `structureOfTile` keeps
naming an open gate (it can still be shot and destroyed; a destroyed gate is skipped and stays open).

- Every reader of `structureOfTile` that cares about blocking tests `blocked[t]` first (`losRay`,
  `rayCrossesLowStructure`, the breach scan, `parapetCover`), so an open gate reads as open ground there.
  The others (the kit's unfortify, the site overlap, a vent under a work, `structureAt`) are about the
  structure, not the tile, and an open gate is still one. `gate.test.ts` pins the sight-line reader.
- Hash: the three columns fold behind `gateLive` (marker 'GT'), set by `addStructure` for a gate type, never
  by registering the type. `GATE_WORLD_PIN` (`determinism.test.ts`) is the one replay that sees the block;
  its world is `gate-world.test-helper.ts`, which the snapshot census also runs (`compound gate (1400)`).
- Events `gateOpened` and `gateClosed` (`{ tick, structure }`); the read-only view carries `gate` and
  `gateTimer` for the renderer's swing. There is no `Command`, so the wire is untouched.
- `validate_gate.mjs`: a gate is not `per_tile`, is 2x1 or 1x2 (grid run or `structures[].size`), and is
  never on a map with a `data/versus/<map>.json`.
- Not shipped yet: the `compound_gate` row in `data/structures.json` waits on the lead (Q8, a yellow palette
  key; Q10, the GLB and its `_wreck`, which `mesh_roster.test.ts` requires of every structure type).

## Fires on civilians (GH-1438 E6)

The lead's ruling D18 (Option A, adults only, 18 Nov 2026): enemy troops may fire toward running civilians, who
fall and lie still. Data: `fires_on_civilians: true` on an ENEMY placement (`$defs/placement`: a garrison, a
`spawn` trigger's units; and a wave unit, passed through by `stepWaves`). `spawnPlacement` calls
`sim.setCivFire(id)` for each body; `start()` and `validate_civ_fire.mjs` refuse it on the starting force, the
crowd and a `reinforce` trigger, and `setCivFire` refuses anything not a living side-1 entity.

- The rule lives in `selectTarget`, after the normal scan: only when that scan found NOTHING (`best === -1`),
  the shooter's `civFire` is 1 and `civFireLive` is set, a second ascending scan takes the nearest side-2
  entity `engageable` passes with its `civilians` argument (side 2 instead of the enemy; every other filter
  unchanged: identified, in reach, line of fire, not hors de combat). So the fighting sides always come first,
  a civilian who is down is never shot again, and a civilian nobody of side 1 has identified is safe.
- Conduct needs nothing: `stepRoe` charges a civilian's death to side 0's fire only (`destroyed.by`, also on a
  bleed-out). `isEnemyFire` already ignores a side-2 target, so the shots are not `first_contact`. A shot at a
  civilian is not formation contact either (`fireAt`'s `fmPend` call tests the target's side).
- Hash: `civFire` folds behind `civFireLive` (marker 'CF'). `CIV_FIRE_WORLD_PIN` is the one replay that sees it
  (`civ-fire-world.test-helper.ts`, also the census world `fires on civilians (600)`). Two snapshot rows
  appended; `restoreSim` refuses a flag outside 0..1 and a set flag with the fold off. Epoch 3.

## A rescued man rejoins his squad without an aid post (GH-1946 slice 1, the lead, 1 Dec 2026)

Design `docs/superpowers/specs/2026-12-01-medic-heal-design.md` section 10 (D13 to D20 ruled as recommended). `evacuateAboard` (a ground carrier on an evac point; an air carrier lifting off or unloading) used to remove every wounded it carried (GONE, `woundEvacuated`). Now a man of the carrier's own side with `woundParent >= 0` (never an enemy, a civilian or a last man) is HELD at the field for `EVAC_REJOIN_TICKS` (200, 20 s): alive 0, removed 1, `woundState` ADMITTED, `admittedAt` `ADMITTED_AT_FIELD` (-2), `woundTimer` the delay. `stepRecovery` (FIRST in the tick, so no path counts on its hand-off tick: the rejoin is exactly 200 ticks later on the ground and in the air) counts it down and `settleWounded` (the old `dischargePatient` body, shared with the aid post) rejoins him: his parent if alive and short, else the nearest same-type same-side squad below full measured from where he was delivered (his own position: nothing moves an off-board man), else `woundEvacuated` with carrier -1. `rejoinSquad` is unchanged, so scars apply. No new column: `woundState`, `woundTimer` and `admittedAt` are already in the `woundLive` fold, and a world with no wound content never reaches the branch.
- `stepAidPosts` skips `admittedAt < 0`; anything else that indexes a structure with `admittedAt` must do the same.
- Staged: `evac-rejoin.test.ts` mocks the constant to 200 and `evac-rejoin-off.test.ts` to 0 (today's behaviour), so both mean the same on either side of the switch-on. No versus map declares `wounded_evac` (`tools/src/evac_point_versus.test.ts`), and a room's camp is already an aid post, so no room changes. A `&works` Free-play sandbox on a campaign map that declares the marker does get an evac point (its runtime is handed the map's markers), so a medic there rejoins men too.
- The sim epoch stayed 3 (no pin, no schema row moved); only the fingerprint follows the tuning exports. sim-guard's reading is that it should be 4 (a save made mid-delivery resumes into different behaviour); the lead's call.

## Doctrine picks: the pre-pass (GH-1383 slice 2)

Design `docs/superpowers/specs/2026-11-17-doctrines-design.md`. A room's menu, cap, purse and prices come from `MatchWorld.doctrineBySide`, built once by `packages/app/src/doctrine-prepass.ts` (`doctrinePrepass`, beside `upgrade-prepass.ts`) from `@lions/data`'s pure `resolveDoctrine`/`applyDoctrine`. **Read it there; never from the base `doctrines` record.** `tools/src/doctrine_one_reader.test.ts` (T7) counts the files that import that record (any code mention, eight files each with a reason; tools/*.mjs included) and refuses a seventh, aliases and casts included. `doctrine-prepass.ts` is the first half of `fielded(u) = applyUpgrades(applyDoctrine(u, doctrine), tiers)`: doctrine first, kit second.
- `MatchWorld.catalogueBySide` is the roster as each SIDE fields it (its doctrine's `cost.logistics`); `matchUnitInfo(w)` is the one `versusUnitInfo` over it, read by the runtime, the computer's view and the refusal reason alike. `registered` (both doctrines applied) is what the sim registers. A unit no op names is the roster's own object; with no pick `registered` and both catalogues ARE the roster, and the menus are the base's own arrays (T2).
- The sim never learns a doctrine exists: `tools/src/doctrine_sim_blind.test.ts` (T1a) finds no `doctrine` token in `packages/sim/src` outside the three comment lines there are, and `doctrine-prepass.test.ts` (T1b) shows a picked world and a hand-edited literal-JSON world hash and digest equal over 600 ticks of purchases. `cost.logistics` is read by the runtime, never by `hash()`.
- UNREACHABLE: no config carries a pick (`SeatConfig.doctrine` is slice 3's) and `DOCTRINES_OPEN` does not exist yet, so `buildMatchWorld(config, picks = NO_PICKS)`'s second argument is the tests' seam. A pick outside a KDF-v-Sarim economy room throws.
- Known blind spots, disclosed: the tick-0 `sim.hash()` equality (T2d) cannot see a `cost.population` write (the hash does not read it; T1b and the catalogue test do); `unitCost` in `outcome.ts` (a unit's VALUE in the score) still reads the unit's own JSON, a doctrine price only moves what a side can AFFORD (`productionOf`'s `priceOf`); the dock's tile prices in `main.ts` now read the viewer side's `catalogueBySide` (`roomBook`) but that inline list has no test of its own (slice 4's UI work should give it one); `roomDockMenu` lists every id on the resolved menu while `versusUnitInfo` answers null for an id outside `versusRoster()` (`economyView` skips it, the dock does not), so a pick that `menu_add`s a held unit would draw a tile the runtime refuses (P-rules in `validate:data` should refuse that pick in slice 3).

## Barriers (GH-66 S1, 28 Nov 2026)

The design is `docs/design/barriers.md` (PR 1860) and the lead's ruling of 28 Nov on GH-66 (every recommendation accepted).
S1 is the sim groundwork: the `barrier` block, the vehicle-only column, the Jersey barrier as a structure. Nothing else of
GH-66 is built (wire, berm and rubble art, `buildable`, the foot cost: S2 to S5).

- **The block.** `barrier: { blocks: "all" | "wheeled", resist: { <weapon class>: 0..2 } }` on a structure type
  (`structure.schema.json`, parsed by `barrierFromJson` in `structures.ts`). Refused by name: a barrier that is not `per_tile`
  or is a gate, a `wheeled` barrier that is not `low_profile`, a `resist` class that is not a weapon class, a multiplier
  outside 0..2. `WEAPON_CLASS_NAMES` (structures.ts) is the sim's `WEAPON_CLASS` in index order; a test pins the two together.
- **`barrierWheel`** (a `Uint8Array`, one per tile) is set while a live `blocks: "wheeled"` structure stands and cleared by
  `destroyStructure` and `removeStructure`. It is NEVER written into `blocked`, so the foot mask and every foot field stay
  untouched, and the vehicle mask is `blocked | boulder | barrierWheel` (`syncVehicleTile`). It is state, not authored
  terrain like `boulder`: a collapse flips it.
- **Hash.** Folded behind `barrierLive` (marker `0x42520066`, 'BR'), set by the first wheeled `addStructure`. No world that
  raises none folds a word, so no golden, versus, net or economy pin moves. Two snapshot rows appended (`barrierWheel`,
  `barrierLive`), so the snapshot witness's byte pin moved (the schema digest covers every row; 303144036 to 3851689548, read
  off a run with the rows cut) and `snapshot.test.ts`'s last-column walk lands on `barrierWheel` now. The golden HASHES in
  `determinism.test.ts` are unchanged.
- **The vehicle-domain switch.** `hasBoulders` now means "the vehicle mask is its own array". `splitVehicleMask` (the first
  boulder, or the first wheeled barrier) does the work once. Mid-mission it also moves every living vehicle that follows a
  field onto the vehicle field of the same goal, in ascending entity id, BEFORE the tiles are written, so the exact incremental
  repair that follows brings that field to the new mask. A vehicle left on the foot field it set off on drives straight at the
  wall instead of routing round it (the test leaves one gap to see it). The snapshot header carries `hasBoulders` and a target
  built to another answer refuses: **a first wheeled barrier staked mid-mission (S3) makes the source 1 and a rebuilt target 0,
  so S3 must settle how a rejoin sets the target up**. Authored barriers (S1) are raised in set-up, on both sides.
- **Readers of "a structure tile".** Several read `blocked[t] !== 0` before `structureOfTile`. `losRay` (a sight line across a
  wheeled tile costs the same concealment step a fence does, and never occludes) and `parapetCover` (directional cover) now
  also read `barrierWheel` behind `barrierLive`. `selectBreachTarget` and `rayCrossesLowStructure` (the AI breach scan and
  its "is the target walled off" ray) read it too since GH-73 B6, for a unit whose `moveDomain` is vehicle ONLY: foot crosses
  a wheeled barrier, so nothing on foot breaches it, and for a man on foot a target beyond one is in reach. Deliberately NOT
  changed: `footprintSeals` (foot mask only) and the called-strike splash (no weapon class to scale).
- **`resist`** multiplies at one place, the projectile hit on a structure (`resolveProjectile`), after `STRUCT_DAMAGE`. Null
  for a type that names none, so the line a shipped type runs is the line it ran. A class at 0 still LETS a unit pick the
  structure as a target (the two `STRUCT_DAMAGE[w.cls] === 0` filters read the table, not the type): wasted fire, not a bug,
  and left for the slice that gives a barrier something to be shot at.
- **Four barrier types ship (GH-66 S2, GH-73 B0, 20 Dec).** `concertina_wire` (`x`, 40 hp, standing cover 0: the lead's Q1
  shipped it as a cheap wall, `blocks: all`, until the foot cost landed; since GH-73 B5 it is wheeled with `foot_cost` 30, see
  "The foot cost" below), `earth_berm` (`B`, wheeled, 800 hp), `rubble_barricade` (`u`,
  wheeled, 250 hp) and `jersey_barrier` (`j`, wheeled, 300 hp; it was staged in `docs/design/barriers-staged/` until its art
  came). `tools/src/barrier_types.test.ts` pins their symbol, hp, blocks, foot cost, resist and standing cover, not their art.
  **The wire was reworked on 22 Dec (GH-2854, the lead's ruling)** because it was as dark as the fence and the scrub:
  three coils of 0.80 m, 1.42 m high by 1.60 m deep, 4 turns a coil on each tile, 10 segments a turn, `wall_tone`
  `gunmetal.0`, two 80 x 60 mm pickets of 1.50 m; a cut tile has a 1.50 m bare gap. The strand is a 90 x 45 mm ribbon,
  about 3.7 times real razor tape, on purpose (the fallback, not built, is 70 x 35 mm); 984 / 536 triangles.
  `tools/src/concertina_seam.test.ts` pins two art facts, that the strands meet across a tile seam and that no wide face
  folds past 20 degrees; the other numbers are the exporter's.
  Adding a structure type needs, in the same commit, its `buildings/` GLB and wreck with their `.blend` source, a
  `BUILDING_MESHES` entry, a `PER_TILE_FACING` entry, a wall role and its English name: `mesh_roster`,
  `per_tile_instanceable`, `building-mesh-role`, `run-direction` and `locales_en` all fail without them.
  One shipped mission places one of the four at its start: First Light (`beit_sahwan_breach`, GH-3271) stands 30 tiles of
  concertina wire outside its compound, so `barrierWheel`, `barrierLive` and `footCostLive` are live there from tick 0. In the
  eight missions whose `field_works` offer wire they move only once the player builds it; the runs and wire census worlds
  and tests that author their own type cover the rest. `parseMap`'s legend (`structureLegend`) already reads a wheeled symbol as unblocked, because `applyTerrain` only ever
  sets `blocked` true and never takes it back: a blocked legend would be a foot wall that outlives the collapse. The versus-modes
  validator's `FOOT_OPEN` reads wheeled symbols from the catalogue for the same reason (`wheeledBarrierSymbols`).
- **Epoch 4.** The two rows moved the snapshot schema digest, so `SIM_EPOCH` is 4 (the rule in `sim-epoch.ts`, as E1 and E6):
  every mission save made before this build is refused as `older_version`, a mission saved or paused earlier restarts. The
  two shipped fixtures in `tools/src/fixtures/old-mission-saves/` were re-made at this build and read byte for byte the same
  `hashAtSave` and `after` hashes as the epoch-3 pair: the evidence that no shipped mission's play moved.
- **Known gaps, found by the sim-guard read (none reachable while no shipped type is wheeled).** GH-73 B1 closed 2, 3 and 4
  (see "Runs and the anchor seal" below) and B6 closed 1. (The sited-fortification design, section 2.6, numbers these three
  gaps differently: its gap 3 is gap 1 here.)
  1. The AI breach rule cannot see a wheeled barrier (`selectBreachTarget` and `rayCrossesLowStructure` read `blocked`), so a
     vehicle stopped by a line of `j` tiles with no gap never cuts it. The fix is per domain: count `barrierWheel` tiles only when
     the unit's domain is vehicle, or infantry would cut barriers they can walk over. Design section 2.1 expects the breach scan to
     find the barrier, so this is owed before a map places one (S5 at the latest). **Closed in GH-73 B6**: both read
     `barrierWheel` behind `barrierLive && moveDomain === DOMAIN_VEHICLE`. An AI vehicle with a long detour cuts the line; one
     whose gap is inside the slack drives round; one never cuts its own side's line (the `stOwner` check). An AI vehicle that
     has finished an attack-move and has a target beyond a wheeled line cuts the line while it fights, gap or no gap (that
     path skips the detour test), exactly as a man on foot does at a fence. The tests are `barrier.test.ts`, "GH-73 B6".
  2. `resist` is not read where a weapon is judged able to hurt a structure (`STRUCT_DAMAGE[w.cls] === 0` in the breach fire loop
     and the two target filters): a barrier with `resist: { small_arms: 0 }` and a unit with only small arms stuck at it fires
     zero-damage rounds for ever. Test the product of the table and the type's `resist`. **Closed in B1** (`hurtsStructure`,
     `canCut`).
  3. A first wheeled barrier staked mid-mission makes a snapshot unrestorable on a target set up fresh ("boulders differ"): the
     restore path must perform the split itself (S3). **Closed in B1**: the restore splits, and only when the stream's own
     `barrierLive` says a barrier stood.
  4. `exitTile` takes the first tile with `blocked === 0`, so a camp ringed by wheeled barriers can place a vehicle on a tile
     vehicles cannot enter. Boulders already do this. **Closed in B1** for barriers, behind `barrierLive`; boulders unchanged.
  `restoreSim` refuses a `barrierWheel` value above 1 and a set tile with `barrierLive` false (the `civFire` precedent). The JSON
  schema cannot state `per_tile`-required, no-gate and `low_profile`-when-wheeled: only `structureTypeFromJson` refuses them, at
  registration.
- **Not in S1:** the per-map structure count (Q9, refuse over 200), the foot cost, wire/berm/rubble, `buildable` and the
  line drag, the `demolish` relabel, `blade_s`.

## Runs and the anchor seal (GH-73 B1, 20 Dec 2026)

The design is `docs/superpowers/specs/2026-12-20-sited-fortification-design.md` (PR 2809), §2.1 to §2.4 and §3; B1 is its sim
slice. No shipped type is a run and no mission lists one (B3), so no shipped world reaches any of it.

- **A run** is a `buildable.run` type (`per_tile`, footprint [1, 1], refused otherwise by `structureTypeFromJson` and by
  `validate_works.mjs` rule 1, which also lets a per-tile buildable be neutral) laid as one site: `construct` carries `dir`
  (0 E, 1 S, 2 W, 3 N) and `len` (1..`MAX_RUN_TILES`, 12). The site row gains `siteDir`, `siteLen` and `siteCursor`. The first
  builder to arrive stakes the CURSOR tile alone; at progress ONE the sim says `constructTileComplete` (with the cursor just
  done), moves the cursor on and walks the builders to the next tile, and at `len` it says `runEnded` `complete`. A footprint
  work is a run of 1 at cursor 0 in every helper (`siteCurX`/`siteCurY`), so its bytes are unchanged. Tiles ahead of the cursor
  are open ground until staked; `pendingSiteAt` holds them for the overlap check and the seal for the run's whole life.
- **`runEnded`** carries `reason` (`complete`, `cancelled`, `wrecked`, `sealed`), `cursor`, `len`, `unstaked` (tiles never staked),
  and for a cancel the taken-down cursor tile and its progress. The runtime refunds `per-tile x unstaked`, plus the cursor tile's
  unbuilt fraction on a cancel (design §4); a `sealed` end is a `works` `refused` with reason `seals_passage`, a `wrecked` one is
  silent (the tile's `destroyed` has spoken). `WorksCharge` keeps no shape: the per-tile price is the charge over the event's
  `len`, so the runtime snapshot table and every shipped mission's runtime schema digest are unchanged.
- **Structure ids.** `structureSlotsFree` holds one id for every unstaked tile of a live site (`len - cursor`, less the cursor
  tile once staked); a run that cannot have them all is refused whole (`no_structure_slot`).
- **The anchor seal.** The runtime's `start()` registers the mission's anchors once (`setSealAnchors`, set-up only): `player_start`,
  each wave entry's `from` marker, `supply_entry`, each objective zone's centre and each production line's exit, one per tile; a
  forward camp's line adds its own (`addSealAnchor`). Each is snapped to the nearest open tile of the foot mask and of the vehicle
  mask (`sealAnchorTile`, two per anchor; one closed on both masks is dropped and counted in `sealAnchorSkipped`). A run is refused
  `seals_passage` when it, with every live run's unstaked tiles and every unstaked footprint work, would cut two anchors apart that are joined now: on the vehicle
  mask always, and on the foot mask too for a type that stops men. Runs skip the local foot seal, which is wrong for a line. The
  stake re-asks it of the live runs (a second run may close the last road the first left), and a failure ends the run `sealed`.
  Once a run is accepted (`runLive`), a footprint work is asked the vehicle anchor check too (GH-66 Q8). Fewer than two anchors
  never seal: of the 49 shipped missions the most anchors any registers is 10 and one (`beit_sahwan_1_recon`) has 1, so B3
  must not list a run type there without another rule. Anchors are STATE snapshot rows, so a restore needs no replay of them
  (the design said replay; rows are simpler and the witness covers them). A restore refuses a run off the map, a free row with a
  run shape, and a run charge that does not divide by its length. Versus rooms register none (B3 keeps run types out).
- **Own units (GH-2957, 22 Dec 2026).** The anchors know no units, so until then a line could close a dead end on the player's
  own vehicle for good: `shutsIn` refuses it, `seals_passage` again. The ground beside the line falls into pieces once the
  line (and every pending site) is barred (`cutPieces`, one flood each); an own living unit on the surface in a piece that is
  SHUT IN refuses it. Shut in: where two or more anchors stood on that ground, a piece with none; with fewer
  (`beit_sahwan_1_recon`, a sandbox, a room), a piece smaller than half of it, the line's own tiles counted, so an even split
  shuts both halves in; ground left in one piece shuts nobody in. Each unit is asked on the mask it moves on, so men are never
  shut in by a wheels-only line; a unit standing ON the line does not count at placement (it is put out as its tile stakes,
  and is asked for again at every earlier stake); men in a house count by its exit tile (`exitTileIndex`, the line barred);
  aircraft, men aboard and men below ground never count. **No other side's unit is read, so a refusal tells nobody of one.**
  The stake asks again of the ONE tile going up, so a line is laid up to the tile that would close it, then ends `sealed`: the
  laid tiles stand, the rest is refunded, and the feed says "would seal the passage". A 2x2 under `runLive` is asked at
  placement too, on wheels, but not again at its stake.
- **Where a run's builder stands (GH-2957).** `runSide`: the nearest tile sharing an edge with the cursor tile, on ground the
  line does not shut off, and never one the line has still to lay unless there is no other. A unit standing on the cursor tile
  is put out by the same rule, so a hull on the mouth of a lane goes out into the open and not along the line. `runSpot` sends
  him there only if he can walk there; else to the nearest tile in build range (2 tiles, so also across a one-tile wall) that he
  can. The run's own builders are sent as each tile is finished; and once at the end of a tick in which a side staked a run tile,
  since that closes ground, `resendRunBuilders` asks every run builder OF THAT SIDE who is out of range or whose way is cut
  (never the other side's: a line ending would tell of a work nobody has seen). When no builder can go on, `endStuckRun` ends
  the run `sealed` with the rest refunded and a cursor tile already begun taken down, as on a cancel. It runs after the site
  loop, so a tile shot down that tick has already ended its run `wrecked`. A broken or carried builder holds the run open. Before that the nearest tile was taken as the crow flies: he could wall himself
  in, or walk for ever to a place his line had just closed off. Known: a hull that stops against another out of build range (the
  GH-421 contact stop) is not sent on until a stake or a finished tile asks again, so a lone one waits for the player.
  With no majority piece (three or more parts, each under half) every part is shut, so a unit on the line may still end in a small one.
- **Every seal question starts with `clearSeal` (GH-2957).** `sealBar` and `sealStamp` are scratch rows: a snapshot does not carry
  them, so a check may read nothing an earlier one left, and stamps count from 1 in each. The witness's `runs` and `wire` worlds
  fill both with garbage after a restore; they went red in 28 forks when a flood trusted what it found.
- **A wall over a vehicle's body does not hold it.** `stepMovement` reads only the tile under a unit's centre. The first theory of
  GH-2957 was the opposite; about 20,000 cases did not show it, and a test pins it. Do not add a body check to placement: a D9 is
  1.46 tiles wide and always overlaps the tile it is building.
- **Hash.** `runLive` turns on with the first accepted run and gates a fold (`0x52554e73`, 'RUNs') of `siteDir`, `siteLen`,
  `siteCursor` and one digest word of the anchor table. No world that accepts no run folds a word: the golden hashes, and
  `FORWARD_LINE_PIN` with them, do not move (setting `runLive` in the forward-camp world moves that pin, watched).
- **Snapshot and epoch.** Seven `state` rows and three `scratch` rows appended: the witness byte pin moved 2028762725 to
  840261824 (read with the rows cut: back to 2028762725), the epoch moved to 10, and the old-save pair was re-made with the same
  hashes (`tools/src/fixtures/old-mission-saves/README.txt`).
- **Cost.** A 1x1 stake is cheaper than the 2x2 the forward camp makes, and the anchor labelling of an accepted 12-tile run at
  80x80 is 0.17 ms with 10 or 64 anchors (`docs/PERFORMANCE.md`, "Runs and the anchor seal").

## Blade work (GH-73 B4, 21 Dec 2026)

The design's Q6: a type whose `buildable.blade_only` is set (`StructureBuildable.bladeOnly`; today only `earth_berm`) is built by a
blade unit (`demolition_method: "blade"`, the D9) and by nobody else.

- **Sim.** `canTakeConstruct(id, structType)` passes over every other builder, both where `applyConstruct` picks the lead builder and
  where it assigns the rest; joining an open site goes through the same call, so an engineer cannot join a dozer's berm. An order
  with no blade unit in it is `constructRefused` `no_builder`. `assignBuilder` is the one writer of `buildSite`, so there is no
  other path. No state, hash word or RNG draw is added.
- **Runtime.** `canBuildWith(id, side, structType)` applies the same rule in `chooseBuilders`, and `worksReason` says `needs_blade`
  (the dock's "bulldozer" lock word, "needs a bulldozer" at a tile) instead of `needs_engineers` for a blade type. As with
  engineers, the fallback takes only an IDLE builder: a D9 that is driving or on another site reads `needs_blade` until it is
  selected (named) for the order.
- **Validator.** `validate_works.mjs` rule 10: a mission that offers blade work fields a blade builder (`construct` and
  `demolition_method: "blade"`) in `starting_force`; without one it fails, or warns when the mission has `resources`.
- **Where it is offered.** Nowhere yet: the lead's Q8 puts Build-ups later, and `mina_sahil_1_buildup` (field works and a D9) is the
  berm's first home when they open. Before that mission offers it, probe a berm placed where the D9 cannot drive (boulders, a
  ditch): the charge is taken and the site waits for a builder that never arrives.
- **Tests.** `packages/sim/src/blade-work.test.ts` (sim and runtime), `tools/src/validate_works.test.ts` (rule 10).

## The foot cost (GH-73 B5, GH-66 S4, 21 Dec 2026)

The design is `docs/design/barriers.md` section 2.2. A barrier type may carry `barrier.foot_cost` (an integer 0..60, on a
`blocks: "wheeled"` barrier only: a wall's tile is never entered on foot, so `structures.ts` refuses a cost there by name).
Wire carries 30 (a quarter of walking speed) and the berm 10 (half); the rubble barricade's 20 in the design table is not
switched on (the issue named wire and the berm only).

- **The column.** `footCost` (a `Uint8Array`, one per tile) holds the live costed barrier's cost; `addStructure` writes it and
  `destroyStructure` / `removeStructure` clear it, in the same flip window as `barrierWheel`. `footCostLive` turns on with the
  first costed structure, BEFORE its first tile is written. It is its own flag, not `barrierLive`: a world of Jersey barriers
  (wheeled, no cost) folds nothing new.
- **The field.** `FlowField.compute(blocked, elevation, gx, gy, foot)`: a foot field is handed the column (`fieldFootCost`,
  only once `footCostLive`), vehicle and air fields never are, and null adds nothing, so every field without a cost is the
  one it was to the byte. The cost is paid on ENTERING a tile (the step `n -> tile` pays `foot[tile]`): crossing a one-tile
  run pays it once. **And no corner cutting past a costed tile**, exactly as past a wall: a unit follows the field from
  wherever it stands, not from tile centres, so a diagonal that grazed a wire tile's corner dropped the unit inside, slowed,
  on a route the field had priced as never entering it (found by the timing test: +66 ticks where +60 was charged, on a
  lone tile walked round). The bucket ring's `MAX_EDGE` grows by `MAX_FOOT_COST` (255, the column's range).
- **The repair.** `FlowField.repair(..., foot, costOnly)`. Cost down is the opening repair (re-seed the tile and its eight
  neighbours, relax). Cost up is the closing repair without forcing the changed tiles into the affected set: a tile's own
  cost never depends on its own foot cost, only the steps INTO it move. `recomputeFields` feeds a foot field the cost flips
  (`flipCost`, `noteFlip`'s fourth argument); one structure op flips a mask or a cost, never both, and if both ever were
  non-empty the field is recomputed whole.
- **The matched slowdown.** In `stepMovement`, a FOOT-domain unit (`pathDomain`, so not a vehicle and not an aircraft) standing
  in a costed tile keeps `COST_ORTH / (COST_ORTH + cost)` of its step (`FOOT_SLOW`, made once at module load by `footSlowFor`;
  the type's own `footSlow` is the same number). Crossing one tile orthogonally then takes exactly `cost` field units longer:
  measured +60 ticks at 30 and +20 at 10 for a 1 tile/s walker (20 ticks a tile). A diagonal crossing, the goal tile itself
  and a partial tile are not exact (the field charges per tile entered, the walker pays per distance inside it).
- **Hash and snapshot.** `footCost` folds behind `footCostLive` (marker `0x46430066`), the deferred fold: a world
  moves only once a costed barrier is staked in it, so the golden, every replay and every versus pin are unchanged. First Light
  (GH-3271) is the one shipped mission that places a costed barrier; in eight others the player can build one; no map file authors one. Two `state` rows appended to `snapshot-schema.ts`; `restoreSim` refuses a cost above 60, one set
  with `footCostLive` false, one on a tile with no wheeled barrier, and the flag on a world whose vehicle mask never split.
- **Known and left (sim-guard's review).** `selectBreachTarget` calls a route a detour when `costAt` passes the straight line by
  `BREACH_DETOUR_SLACK` (100), and foot cost now counts in `costAt`: an AI foot unit whose route crosses four wire tiles (or two
  and a short walk round) trips the breach scan, which skips wire for foot units and may start cutting a blocks-all structure
  within 2.5 tiles instead. A line drag lays one row, so it needs a belt three or more rows deep; no playtest plan builds one.
  Accepted by the lead, 22 Dec 2026 (PR 2927): the detour test stays as it is. A wounded man's crawl
  (`crawlWounded`) does not take the slowdown.
- **Versus.** Unchanged: `versusFieldWorks()` leaves out every `per_tile` type, so no room can build wire or a berm
  (`field-works-room.test.ts`), and no versus map authors one.
- **Tests.** `packages/sim/src/foot-cost.test.ts` (the route pair across wire or round it, swapping at cost 56 on its grid; the
  corner rule; the timing; the hash fold; the snapshot), `tools/src/flowfield_repair.test.ts` (cost rises and falls against the
  frozen heap oracle, which takes the column as its one deliberate change; wire, berm and Jersey runs staked, cut and cancelled
  over 80x80 followed fields), `tools/src/flowfield_exact.test.ts` (compute with costs against the oracle).

## The aircraft-only end rule (GH-1896)

The lead's ruling of 30 Nov 2026: in a versus annihilation room (and so every computer-seat match) a side whose every living unit is an aircraft loses
after a 60 s grace (1,200 ticks), unless it fields a ground unit again inside the window. Why: a computer force with nothing that can shoot an aircraft
never ends a match against a lone `heli_peten`; the cap was the only way out (milh_flats seeds 1001 and 1007 on the GH-1360 S5b branch).

- **The clock is the sim's, the check is the app's.** `Sim.setAirOnlyRule(1200)` (a room's config, set before the first tick by `buildMatchWorld` when
  `config.winMode === undefined`; never by a mission) turns on `stepAirOnly`, the last step of a tick: per side, `airOnlySince` is the tick its living units
  first were all aircraft (`UnitType.isAir`, the authored `mobility.domain`; at least one alive), -1 while it holds a ground unit or nothing (and frozen once the side has lost, GH-3316). `airOnlyLost(side)`
  is `tick - since >= grace`. `outcomeOf` (`packages/app/src/net/outcome.ts`) reads it: a lost side is not standing, so the other wins `by: 'annihilation'`
  with an app-only `cause: 'air_only'` (the wire, the room and the A3 record keep `annihilation`; a new `by` would need a lock-step deploy). Both sides lost on one
  tick is the mutual draw.
- **Why the sim owns the clock.** A pure `outcomeOf` has no history, and an app-side tracker would restart on a snapshot rejoin, so the rejoining seat would
  decide up to 60 s after the other and the match would void. The clock is state (`airOnlySince`, a snapshot-schema row, appended) and is folded into `hash()`
  only while the rule is on (`airOnlyGrace > 0`), the deferred fold. **Every versus room therefore hashes differently from before**: the pinned versus-world
  digests in `match-world.test.ts`, `room-capacity.test.ts` and `versus-specials.test.ts` moved, and only for that fold (with it disabled the old values read back).
  The golden hash, every mission replay and every single-player pin did not move: no mission calls `setAirOnlyRule`, and `air-only-end.test.ts` pins that.
- **Win-mode rooms** (flag, camp, points) never switch it on: a side with only aircraft can still play for the goal.
- **Witnesses:** `air-only-rule.test.ts` (the clock), `AIR_ONLY_WORLD_PIN` in `determinism.test.ts`, the snapshot witness world `aircraft-only end rule`
  (the one world in which `airOnlySince` moves), and `air-only-end.test.ts` (the check, the constructed stall, campaigns unchanged).
- **Reviewed (sim-guard, Opus), and what it left open.** (a) The grace is 1,200 ticks and the loss is latched (GH-3316): `outcomeOf` reads it only on hash ticks, so once `airOnlyLost` is true `stepAirOnly` leaves that side's clock alone, and nothing fielded or lost afterwards clears it. No new column: the latch is the old clock, not rewritten. (b) Passengers inside a carrier aircraft count as ground units, and so does a wounded man on the field (finite: `bleed_s`); the air carriers are held out of versus (`VERSUS_HELD_UNITS`), so revisit when one opens. (c) **The rule removes a side even if its production could field a ground unit** (`production.canField`): an economy room where the enemy parks on the camp exit pauses the production clock, so a paid squad never spawns and the side loses at 1,200 ticks. That is the ruling's literal "fields a ground unit"; it is the lead's to rule on if it should count a queued build. (d) **The placed-force probe plays the rule on request** (GH-2298, 15 Dec 2026): `pnpm versus:probe -- --air-only` calls `setAirOnlyRule(AIR_ONLY_GRACE_TICKS)` in the placed-force world, and a game the rule ends is its own finish, `airOnly` (the table's `air` column, the per-seed file's `by`, and the file's `airOnly: true` mark, which the S4 gate will not pair with an unmarked file). Without the flag that world is unchanged and a stall still ends at the cap. The economy and tunnel arms are a room's own world (`buildMatchWorld`) and always played the rule; they now name its finish too, after the line, instead of counting it as annihilation. The field-works arm (`versus-works.ts`) is a room's world too and plays the rule, but still counts its finish as annihilation; `playCamps` (`versus-breach.ts`) and the other placed-force helper worlds never call it; a win-mode room (`versus-modes.ts`) never plays it, as in a real room. (e) `restoreSim` refuses a clock that is below -1, after the match's tick, or set with the rule off in the target (a different non-zero grace cannot be seen: config rows are not encoded, only the hash fold of the grace catches it).

## A repair order and giving up end a defuse order (GH-3277, 28 Dec 2026)

One designation at a time (the device design, section 6.1). An accepted `repair` ends a defuse order and zeroes its clock
(`beginRepair`), as every accepted order that gives the team other work does; a shift-appended move, smoke and dig-in
leave a defuse standing. Before this a type with both abilities cleared the device beside it while it repaired. A refused
repair leaves the defuse running, and an accepted `defuse` takes a repairer off its job through the general release.
`trySurrender` ends a defuse order too; the rout before every surrender had ended it already, so that half changes
nothing a unit can reach. No shipped type has both `defuse` and a `repair` block, and the one type that defuses
(`yahalom_squad`) is on side 1 only in Sarim free play, which never turns surrender on, so no shipped outcome, pin or
replay moved.

## The medic's TEND job (GH-1946 slice 2, medic heal design D3 to D8, D11)

An idle medic with `rescue.tend_radius_tiles` (8 on `inf_medic_squad`; absent = no job) and no wounded in reach looks every `TEND_PICK_EVERY` (10) ticks, staggered by id, for a damaged friendly FOOT squad (`pickTend`): within the radius, quiet for `TEND_QUIET_TICKS` (3 s), lowest `hp / ceiling` first (`fx.div`, the ceiling `tendCeiling` is the standing men's share, the same ceiling the regen and the aura stop at), then nearest, then lowest id, not another medic's tend job, and never a formation member (D8). He walks there by `medicGoTo` and stands within `TEND_STAND_SQ` (1.5 tiles), so his existing STATIONARY aura (2%/s, 2.5 tiles) heals it: **the heal is the aura; the job only brings the medic and keeps him still**. `MED_TENDING` (5) is automatic and gives up after `TEND_WALK_GIVE_UP_TICKS` (30 s of walking, remembered in `medTarget` while idle so an unreachable patient is not re-picked every 10 ticks, cleared once that squad is healed or gone), when the patient is hit, and the moment a wounded man is pickable (rescue wins). `MED_TENDING_ORDERED` (6) is the player's `tend` Command (right-click a damaged own squad with a medic selected): no give-up, ignores a recent hit, follows a squad that walks.
- **No new column and no `tendLive` flag**, unlike the design's section 7.5: the job reuses `medState`/`medTarget`/`medTimer`, which the `woundLive` fold already hashes, and the data (`tend_radius_tiles`) is the switch. The unit loader refuses a tend job whose type has no foot aura that heals to `heal_cap` 1.0 (it would stand beside its patient for ever). The patient order uses `fx.div` of `hp / ceiling` rather than the design's integer cross product (ratios closer than 1/65536 tie to distance).
- **Closed in versus rooms (D11)**: `validateCommand` refuses `tend` whole in a room, and `versusRoster()`/`appendedSpecials` register the medic through `withoutTend` (no `tend_radius_tiles`), so a room never runs the job. Open it by data when the 54-cell read rules.
- Presentation: a tending medic does not play the `treat` kneel (the renderer's rescue pose keys on TREATING/CARRYING/DELIVERING only): a follow-up if the lead wants it. The card line is `hud.card.medic.*` (`ui/medic-card.ts`).
- Known and left: a second medic still walks to a squad a first medic is merely standing beside (it is only excluded when it is that medic's tend JOB); heals take the max over medics and never stack, so the walk is wasted, not harmful.

## Weapon magazines (GH-3016, GH-57 slice S2)

- **The rule.** `weapons[].magazine` (whole, 1 to 10,000) is the rounds a unit spawns with in that slot. `fireAt` and `fireAtStructure` each
  cost one (`spendRound`); at 0 the slot is silent (`dry`). Absent is -1 in `WeaponStats.magazine`, the unlimited stock. No shipped unit has one.
- **One refill.** A `restock_s` effect of a supply point hands rounds back (GH-3282, the next section); no shipped data has one. Nothing else
  reloads a weapon in the field: not `reload_s`, the regen or an APS aura. The loader and `tools/validate_sortie.mjs` (R8) REFUSE `reload_s`
  beside a magazine, and a magazine on a beam or a kamikaze (neither fires a round) or on a third weapon (only two slots fire).
- **State.** `storesLeft` (`[id * 2 + slot]`) and the `storesLive` latch, set when a type with a magazine is registered. Both are snapshot rows
  every world encodes, so older saves are refused; hash() folds the column only behind the latch, so no pin moved.
  `MAGAZINE_WORLD_PIN` is the replay that sees it. The app reads `sim.state.storesLeft` for its card ("Rounds left" in `shell-and-ui.md`).
- **What a dry unit does** (each has a test in `magazine.test.ts`):
  - A dry slot 0 hands the lead to slot 1 (`leadSlot`): `curTarget`, the hull's facing and the wall rule follow the weapon that can fire.
  - With nothing left that could be aimed at the target (`outOfRoundsFor`: a dry missile beside a gun that cannot elevate, too): it takes no
    attack order on it, and stops where it stands under one it already has, as a firepower-killed hull does.
  - With every weapon dry (`allDry`): it does not sweep; its ambush does not spring; it does not surface; a raider goes back below when its window
    ends although its volley is unfinished; a `strike` aircraft does not answer a formation call.
- **Type-level reads do not know.** `versus` outcome rules, the computer's composition and the formation class ask whether the TYPE has weapons, so
  a dry unit still counts as armed there. Decide that before a versus roster unit gets a magazine.

## Missile resupply: restock, the saved rounds, the stop (GH-3282, design GH-3190 slice S2)

The engine half of the resupply design the lead accepted on 28 Dec 2026. **No shipped data uses it** (S5 is the data slice, S4 the card and
feed, S3 the versus strip). Tests: `restock.test.ts`; the replay is `RESTOCK_WORLD_PIN` (`restock-world.test-helper.ts`).

- **Data.** `restock_s` (0.05 to 600) on an aura `area` effect of a unit or a structure: seconds for one round. On a unit the effect must be
  `stationary: true` (the loader and `validate_sortie.mjs` R10 refuse otherwise), and `affects: passengers` covers its riders. `hold_last`
  (1 to its `magazine`) on a weapon: the rounds it keeps (R9). **`hold_last` is for a unit with ONE weapon** (the loader and R9 refuse it
  beside a second): `leadSlot` knows an empty first weapon and not a saving one, so the hull would not turn to what the second weapon shoots
  and the building and wall fallbacks would run in the middle of a fight.
- **Who is covered.** `stepAuras` writes `auraRestock` (ticks a round, the SHORTEST over covering effects, 0 for none) every
  `AURA_CADENCE_TICKS`, for a type with a magazine only (`UnitType.stocked`), under the aura pass's own filters: same side, surface, not
  inside a building, never air. An owned structure restocks its owner; **a structure with no owner restocks the side it produces for**
  (`aidSideOf`), which is how the plain camp works without becoming a target. This part of the pass runs with `fwLive` off, and the field-works
  columns are then untouched.
- **The clock** (`stepRestock`, after `stepAuras`). `restockClock` counts a tick while the unit is covered, has a slot below its load, is not
  displacing (`isEffectivelyMoving`: an attack-mover halted by the stop rule stands), and has neither fired nor been hit within
  `REGEN_DELAY_TICKS` (200). Anything else zeroes it: the round in hand is lost, a round already handed over never is. On the `auraRestock`-th
  count the first slot below its load gets one round (`restocked` event), never above `magazine`. So a never-fired unit covered from tick 0
  is handed a 15 s round on ticks 299, 599, 899, and after a shot on tick F the next comes on F + 499. A prisoner or a team that is down
  counts nothing. One clock a unit. The last round fired pushes `storesEmpty`, in a world with magazines and no supply point too (an event,
  not hashed state). `restock_s` truncates to whole ticks, as `repair_components_s` does (15 s is exactly 300).
- **The saved rounds** (`hold_last`, `saving`). With that many or fewer left the unit's OWN target scan passes over everything but a ground
  vehicle or an aircraft (`savedFor`), takes no civilian, shells no building and cuts no wall. An ordered `attack` is not its own choice and
  fires them. A unit in ambush that is saving still springs for men and then holds its fire (left as found; say so if S5 gives an ambusher
  `hold_last`).
- **The stop** (design rule 7). A ground unit ON AN ATTACK-MOVE, not inside a building, with EVERY weapon empty or saving (`allHeld`), which
  would have had a target or a held building inside EFFECTIVE range, sets `engaging` exactly as a unit that fires does, with no target and
  no shot (`stockHeld`). A unit with one weapon left to fight with (an empty gun beside a coax) is not stopped: it closes to that weapon's
  range, as GH-3016 set. The target counted is the one a full weapon would have picked, so a unit marked to fire on civilians stops by a
  civilian. It stays while that enemy is in range and walks on along the same order when it leaves or dies. A `move`, a `halt` or a `load`
  order frees it at once; **another attack-move does not while that enemy is still in range**, exactly as a unit with rounds stops to fire. This REPLACED GH-3016's "a dry crew on an attack-move walks on"
  (the test in `magazine.test.ts` was rewritten). Not for an aircraft (GH-57 has its own rearm), and not off an attack-move, so
  `MAGAZINE_WORLD_PIN` did not move.
- **State and the fold.** Three rows appended to the snapshot schema: `auraRestock`, `restockClock` and the `restockLive` latch (set when a
  type with a `restock_s` effect is registered). hash() folds the two columns behind `storesLive && restockLive`, so no existing pin moved,
  the magazine world's included (it has magazines and no supply point: the reason the latch exists, where the design asked for `storesLive`
  alone). `restoreSim` refuses a clock at or above its cover, a cover on a unit with no magazine, and a latch that disagrees with the types.
  Rows every world encodes: the save epoch goes up by one.
- **For the app.** `sim.emptyFor(shooter, target)`: an empty weapon is the ONE thing that refuses the fire order (`canFocus` false, and true
  with every magazine full). `resolvePointer`'s hostile rung asks it (`IntentWorld.outOfRounds`): such a unit gets a `halt` and is never
  attack-moved onto the enemy; the rest of the selection resolves as if it were not selected; `Resolution.outOfRounds` is `'all'` (deny cue,
  `blocked` cursor) or `'some'`. The note that says so is `intent.attack.noRounds` (GH-3284). `sim.restockState(id)` (a `RESTOCK_*` code) and
  `sim.restockTicksLeft(id)` are the card's reads and are the clock's own rule.
- **Left open.** An unowned structure that produces for nobody restocks nobody, so the enemy workshop needs an owner or `produces_for` in S5.
  The type-level reads of the section above still do not know a unit is empty.
- **Closed in every room (S3, GH-3283), until a fairness read.** Missiles stay without limit online and in an offline match against the
  computer. `versusRoster()` hands out each team through `withoutMissileStock` (`magazine` and `hold_last` go) and each carrier through
  `withoutSupply` (`restock_s` goes, and the effect and the `aura` with it when nothing else is left, so no ring is drawn); `standMapStructures`
  takes `withoutSupply` for the buildings of a room; a bought special of an offline match (`at_nlos_team`) is cut in `withSpecials`,
  from the camp menu and as a stand-in where there is no camp (GH-3349). A unit with
  a `sortie` block keeps its stores. `versus-missile-stock.test.ts` puts the switch-on's data in itself and holds the mirror, placed, economy and
  works-only rooms to today's types, hashes and events. When S5's data lands, the literal list in `versus-roster.test.ts` ("the room changes
  exactly the two repairers' shipped types") grows by the teams and the carriers.
- **The setting travels.** `MatchConfig.missileStock` is `true` or absent, and absent is no limit; `missileStockRoom(config)` is its one
  reader. No room mints it and `/create` does not read it: a probe or a test sets it. The day a room may, the choice goes from the room's
  stored meta into `mintConfig`, beside `fieldWorks`, and both pages, a rejoin, a spectator and a replay read it from the same config.
- **Two pages on different versions.** A page's build is its version AND commit, so every deploy is a new one. The room refuses a hello, and the
  queue a pairing, on any other build (`build_mismatch`), so an old page never gets a config whose setting it does not know. Behind that, each
  page folds the digest of its own content into the hash it reports, and a room with the setting on hashes apart from one with it off before the
  first tick, so two pages that did meet would be caught at the first compare.

## Fixed-wing flight (GH-3260, GH-57 E2)

- **The rule.** `mobility.flight: "fixed_wing"` (air only) flies by `Sim.flyWing`, in place of the whole of `stepMovement`: turn toward the goal by
  at most `turnPerTick`, then a full step along `facing`. No halt for a target, no pivot (`turnToward` returns at once for it, so aiming and a
  formation's rest facing do nothing), no reverse, no pin or rout slowdown, no flow field. No shipped unit has it.
- **It saves nothing.** The turn is chosen afresh each tick from position, heading and goal (`wing.ts`), so there is no column, no snapshot row and
  no latch in hash(): the type is the latch. `WING_WORLD_PIN` is the replay that sees it.
- **Why it cannot circle for ever.** A goal inside one turning circle is outside the other, so `wingTurnWay` turns the other way. The leg ends when
  the goal is no longer ahead and within the turning circle plus a step (`wingReachSq`), or, that near, when flying on would leave no room to turn.
- **The edge.** It aims half a turning circle in from the edges. An edge holds it as it holds a rotor (`clampX`), so put down nose to one it slows
  there until its nose is round. Do not make it slide along the edge at full speed: the ground that covers undoes the choice of turn, and it
  looped for ever; a rule that then chose by the nose alone passed the grid tests and still looped, once in 37,000 random flights. Repeat
  that search before changing `wing.ts`: it is `wing.test.ts`'s "random search", 4,000 flights a run, circles of 1 to 11.4 tiles, maps of 48 to 128.
- **The turning circle is bounded**, four ticks' flight to 12 tiles in radius (`WING_RADIUS_MAX`; the loader and the validator's R2b). A radius
  of more than half the map has no room to come about, and some of its legs never end.
- **Nothing but a halt, a held stance or the end of its own leg stops it.** Code that ends an order writes `moving = 0`, which is right for every
  unit that can stand and wrong for this one, so each such place that can reach an aircraft asks `isWing` first: an `attack` order (pinned or
  not), any order that takes a fire order away, a target that surrenders, a rout and its rally, a formation's halt drill. A NEW one must ask too. The jobs done
  standing still (garrison, demolish, repair, rescue and the rest) are refused on a wing by the loader and the validator (`WING_ABILITIES`),
  and so is anything of a man on foot (`rescue`, `hull.wounds`, `hull.can_embark`, a foot role).
- **A fire order** ends none of its legs: it flies over the target, comes about and flies over again. When the target dies, is lost or gives
  itself up, or its own weapons are gone or empty, the order goes and the run it is on is its last.
- **What a player will notice.** A goal within its turning circle and already behind it counts as reached at once, so a click just behind it
  does nothing. At the end of a leg (a move, a halt, a formation call) it stands in the air, unless it has a `sortie` (below). Held at a
  formation checkpoint it circles there. It fires in any direction, behind it too: no rule ties a wing's weapon to its nose.

## Sorties: home, down, armed again (GH-3261, GH-57 E3)

- **The rule.** A type with a `sortie` block (`{ rearm_s, egress_tiles }`, any aircraft, with a weapon `magazine`) goes home by itself: when every
  magazine it has is empty, or when it is in the air with nothing to do. There is no recall order: a `halt` leaves it with nothing to do, and so does
  the end of its orders. A jet that is not broken therefore never stands in the air; a helicopter does while it is shooting at the target it was
  ordered to, or at one its sweep came to (`hoversToFire`: `moving` is 0 there and its order is not over). `Sim.stepSortie`, called from `stepAirCarriers`, after every
  setter of the tick.
- **Waiting is not an order.** An ambush stance, or a formation that stands and waits (the Ambush ring), leaves it with nowhere to go, so it goes home.
- **The phases are `airWant` values**, no column: EGRESS (straight on for `egress_tiles`, less at the map's edge), REARM (bound for its pad, coming
  down, or on it while `airTimer` counts `rearm_s`), REARM_ORDERED (the same with an order waiting). Then NONE, landed, until it is ordered.
- **What it saves:** `sortieHome` (a structure, -1 none), `sortieHomeX`, `sortieHomeY` and the `sortieLive` latch, set by registering such a type (which
  also sets `airLive`). `SORTIE_WORLD_PIN` is the replay that sees the fold.
- **Home** is the camp whose line built it (`setSortieHome`, from the production delivery): the exit it has now. One no camp built goes to where it
  spawned. With its camp gone: the living camp of its side nearest to it when it turns for home, else where the exit stood. A camp is what the map
  gives the side (`produces_for`) or a finished production work it owns (the forward camp, GH-277): ask `isCampOf`, never `stProducesFor` alone. A side that has
  had a camp and has none left arms nobody (`campOf`): the clock stands until one is up; a side that never had one arms them where they spawned.
- **It always lands.** `findPad`: the clear pad nearest home, else nearest itself, else the nearest open tile. The pad is re-read when it is
  about to start down: no longer clear, it goes to the clear one nearest that, else nearest itself. With none, a helicopter goes to the open tile nearest itself; a wing comes
  down where it was going, or on the open tile nearest that if a wall stands there now. It never waits in the air for one, so it cannot circle.
- **A wing comes in nose first** (the manager's ruling on GH-3261, after the physics review: it used to pass over its pad, stop dead and turn round on
  it). `wingLandWay` steers its leg home onto a straight run to the pad: turning at full rate, the straight it is left with once its nose is on is the tangent from
  the pad to its turning circle, and that length does not change on the way round, so it is asked before the turn. The short way if it leaves the
  glide's length, else the long way, else straight on, over the pad and away, until one does. `runIn` starts it down with its nose on the pad and the
  glide's length to go (`glideReach`: 20.5 steps, 5.6 tiles at 5.5 a second, 12 at most), slowing evenly over `AIR_LAND_TICKS`.
- **A helicopter** ends its leg over its pad and comes down there. Either way its position is not its pad all the way down, so who holds a pad is asked
  through `padTile`; do not read `posX` for it.
- **Orders.** In the air with nothing left to drop it takes none (`sortieDeaf`): each would start its way home again, and clicks could keep it up
  for ever. Recalled with bombs left it obeys. Coming down it ignores them, as any aircraft. On the ground a move is held until it is armed: one
  appended joins it (`underWay`), a halt or a held stance calls it off, and a chase goes with its attack order (`sortieUnhold`): that order lapses like any
  other when its target is out of sight for `FOCUS_LOST_TICKS`, so one given on the pad is flown only if somebody watches the target meanwhile. A formation order
  is not held (nobody waits 40 s for it), and an attack order on a named target is dropped while it is dry (`canFocus`).
- **Formations.** Turning for home it leaves its group (`fmForget`), which is what brings `fgAway` back to zero, on a call or not.
- **On the ground** it is a ground target like a landed carrier. A fixed-wing one fires nothing there; a helicopter may, and one that empties itself
  so is armed after its next flight. Knocked down in the field (a mobility kill) it lies there and nobody arms it.
- **Broken** on the ground it stays, its held order dropped. In the air it flees and waits there until it rallies, as any aircraft does (a jet
  too), and then goes home.

## A goal just past a parked hull: drive round (GH-2962)

The B+ rule of vehicle separation (GH-421, `sepAtContact`) ends a blocked leg where the hull stands when a stationary
hull would overlap it at its goal. A goal a little way past a parked hull therefore stopped the order on the near side.

A vehicle beside a parked hull that covers its goal (the goal is outside that hull, but the vehicle there could touch
it at some facing) is now **held off**: the valve does not open onto any parked vehicle. If the goal is past that hull
it goes round, `sepLast` holds a mark of the goal's tile, and it stays held off every parked vehicle to the leg's end; the count, never paid off,
ends the leg at `SEP_PASS_TICKS` (`sepHeld`, `sepGoalHull`, `sepGoalCover`). No new saved state.
Two releases, built on the pass-through rule (GH-2990): a parked hull the mover already overlaps does not hold it
(`sepParked`), and a pass whose count is full drives through (the fallback, below).
Design and known limits: `docs/superpowers/specs/2026-12-22-gh2962-drive-round-design.md`.

**The fallback.** When a pass's count is full (`SEP_PASS_TICKS`, 80) going round has failed, and the vehicle may drive
through the parked one. It may do so only where the pass-through rule (GH-2990) can still put the end of the leg off:
the last leg, of a kind `sepEndGuarded` covers, with no stop refused within 5 tiles before (`sepMayRefuse`). Any other
leg ends at contact, and a queued one then takes its next leg. While it is inside on a full count, B+ does not end the
leg halfway through; it goes on to its goal, where the end is refused until it is clear. Off a pass the count never
passes 41, so a count of 80 is always a pass's.
- **It is not a promise that nothing stops inside.** Measured on plain moves (sim-guard's tenth read, 1,969
  drive-throughs in random worlds of 1 to 5 parked hulls): 116 ended over 0.1 tile inside a parked hull, against 371
  when it is only held off and 1,323 on dev; with one parked hull, 0 of 146 against 46 on dev.
- **Known limit 1, a target met on the way through.** An attack-mover's halt to fire is refused for 2 s or 1.5 tiles
  only, and it can then halt inside; if the target goes, it can also end its leg inside, because one stop has already
  been refused there. "No fallback for an attack-mover" was measured and not taken (the manager, 23 Dec): it left 77
  stops over a tile short on the versus probe against 28 (dev 23), and 388 against 311 in missions (dev 505).
- **Known limit 2, a pocket between parked hulls.** A goal where the vehicle does not fit: it drives in, the end is
  refused, the clearing finds no step that is no deeper, and it stops inside where holding off and dev both stopped
  clear and short. 26 of the 1,969, 25 of them with three or more parked hulls round the goal.
- Sim-guard's ninth read found three ways the first version left a hull inside (the contact stop ending the leg
  halfway through; a queued attack-move; a stop already refused nearby). Each has its literal world in
  `contact-stop.test.ts`.

**A build leg gives way (23 Dec).** A builder's leg ends at its work, on the approach tile beside the site
(`assignBuilder`), and nowhere else is any use: held off a stuck hull that covers that tile, a D9 was ended two tiles
short with nothing built (6 of 600 random worlds that build on dev). So for a hull with a `buildSite` the hold gives
way: it still goes round where it can, but where it cannot, or once the pass's count is full, it is not held (the
valve and B+ as before GH-2962, and the pass mark is dropped); and once it is inside a hull on a full count, B+ does
not end its leg halfway through, as it does not end a guarded mover's. Its end is never refused (`sepEndGuarded`
leaves a build leg out), so nothing clears a builder out of a hull: it can build from inside one.
- Measured, 600 random worlds (one D9, a 1 x 1 work, 1 to 3 stuck Lavis within 2.5 tiles), works finished: 408 on
  dev, 415 held off only, 430 with this; none lost against either. Ends over 0.1 tile inside: 23 / 14 / 23, and 10 of
  the 23 have built from there (4 on dev). Sim-guard, 18,000 worlds: 124 end over 0.1 tile deeper than both.
- **The plain exemption ("a build leg is never held off") was measured and not taken:** it reads 408, row for row
  dev's, so the 13 worlds that going round gains are lost again.
- A builder's count can now read 80 or 81 off a pass (its pass has just given way), where any other hull's never
  passes 41. `assignBuilder` carries that count into a re-ordered leg; measured neutral.
- **A sweep leg is NOT given the same rule.** `stepSweep` re-sends a sweeper held more than `SWEEP_ARRIVE_SQ` from a
  last-seen place for the rest of the game (3 of 600 random worlds that search it on dev; 23 gained). The build rule
  on a sweep leg brings the 3 back but ends inside a parked hull in 25 worlds against 5, and seven tests of
  `contact-stop.test.ts` pin a sweep leg as never driven into one. Spec: `work-leg-hold-off.test.ts`.

**What it does not do.** A long hull cannot swing round from contact, so a Lavi, Namer or D9 ordered 1 to 1.5 tiles past
a parked Lavi ends off the lane, about 2.4 tiles short (the jeep reaches the spot). A goal clear of the parked hull is as
before and heavy hulls still clip its corner. Pinned by `packages/sim/src/contact-stop.test.ts`;
`pnpm contact-stop:probe` prints the case and counts it in play.

## A vehicle may not stop inside a standing vehicle (GH-2990, the pass-through rule)

The lead's ruling of 22 Dec 2026: a vehicle passing through another on the separation valve may not stop, or halt to
fire, until it is clear. Design and measurements: the GH-2990 issue. Spec: `packages/sim/src/pass-through.test.ts`.

**The principle: a stop may be refused, never revoked.** A hull at rest, or halted on its target, is never put under
way by this rule. A player's halt is always obeyed. Only a stop of the sim's own making is refused, and only for a
hull (a separation participant longer than wide) whose body is more than `SEP_INSIDE_MIN` (0.1 tile) inside a hull
that goes nowhere this tick (`sepInside`, its own walk of the hull grid, called only from `stepMovement`).

**Three stops are refused:**
- **The end of a leg** (`sepEndRefused`, at the tail of `stepMovement`). The hull then clears: `sepClearStep` takes,
  each tick, the first step the ground allows that goes no deeper into anything (straight on, then 45 and 90 degrees
  to each side). While it clears its goal is its own position, so a goal anywhere else is one it has since been
  given, and the clearing gives way to it. A building job is the one order whose goal can be the tile the builder
  stands on, so `assignBuilder` ends a clearing itself. Not refused: a queued leg, a formation member, a pinned
  unit, a kamikaze, a sweeper, and a leg that ends at its work (demolish, focus, garrison, board, charge, defuse, a
  build site).
- **An attack-mover's halt to fire** (`sepHaltRefused`). It drives on as any mover (and has the moving stance)
  until it is clear, `SEP_THRU_HALT_TICKS` (40, 2 s) have gone, it is `SEP_THRU_HALT_TILES_SQ` (1.5 tiles) from
  where the halt was first refused or a one-tile passage lies ahead of it (below), whichever comes first; then the
  halt is accepted where it stands.
  - **Why the halt's limits are shorter than the leg's** (the manager's ruling, 23 Dec). A halt to fire is the one
    refused stop that carries a hull on towards what it is shooting at. With the limits it had first (120 ticks, 5 tiles)
    a refused gun truck on `long_crest` ended 0.9 tile nearer its enemy and lived 49 s in place of 87; the KDF,
    whose hulls can afford the step, won 78.5% of 192 fresh KDF-friendly games against 46.4% without the rule (the
    mirror 55.7% for west, Sarim-friendly 66.1% KDF). With the short limits: 54.2%, 47.9% and 54.2%, all inside
    60/40, and no plan lost on 20 seeds.
  - **What it costs.** A hull more than about 1.5 tiles deep (a 2-tile hull end to end, or two abreast under 0.75
    tile apart) is no longer driven clear by its halt: it stops 1.5 tiles on, still inside. Time two standing hulls
    spend over 0.3 tile inside each other, versus and missions on 20 seeds: 18.2 pair-hours without the rule, 6.5
    with the first limits, 10.8 with the short ones (63% of the cut kept); pairs in versus that never part 44, 7, 30.
  - **It can end deeper than it began** (the eighth sim-guard read, 3,000 random two-hull worlds a row). A hull
    refused near the edge of another on its way in is stopped 1.5 tiles on, nearer the middle: of 1,968 refusals
    placed inside, 1,502 ended clear and 160 (8%) ended deeper than the halt was first wanted, 85 of them by over
    0.3 tile, the worst by 0.88; of 218 that drove in from outside, 56 ended clear and 39 (18%) deeper. With the
    first limits: 5 of 1,968 and none of 218. Mean overlap still falls (0.50 to 0.18 tile, and 0.68 to 0.45).
  - **A halt that ran out uses up the clearing at the end of that leg.** Once in a place: the halt was refused
    here, so the end of a leg within 5 tiles of it is accepted where it falls, inside the hull, and the vehicle
    parks there with no enemy left. Measured: a hull parked at x 20.5, a gunner from 19.5 at 0.5 tile/s, goals at
    21.3, 21.6 and 22.0 end 1.00, 0.90 and 0.48 tile inside, where the first limits ended clear at 22.42. No
    worse than before the rule. If some of the cut is wanted back, letting a leg's end be refused after a halt that
    ran out is the place to look; it needs its own measurement and a bound against orders sent again and again.
  - **Measured and not taken** (scratch only; do not measure again). Pulling aside in place of driving on (a step
    to a side that brings the hull no nearer its target): 49.0 / 68.8 / 67.2 (mirror, KDF-friendly, Sarim-friendly).
    Aside, then backing up (no vehicle reverses in the sim today): 45.8 / 65.6 / 58.9. That plus a halt taken at
    half clear (0.3 tile): 52.1 / 64.1 / 57.3. Those three keep 95 to 104% of the cut and leave the KDF-friendly
    cell outside 60/40, so most of the shift is what unstacking is worth on that map and not the direction of the
    step. Aside and back with the short limits: 46.4 / 60.9 / 49.5, 74% kept. That with the half-clear halt: 50.0 /
    56.8 / 50.0, 70% kept; it would need vehicles that back up and two more saved values a unit, for 7 points of
    the cut.
- **The hold of an attack order.** `stepFocus`, and the attack order itself when the prey is already in reach,
  only PROPOSE the stop of a hull that was under way (`SEP_THRU_HOLD`, which never outlives the tick);
  `stepMovement` settles it on this tick's grid, and inside a standing hull the hull clears first. `stepFocus`
  leaves a clearing hull alone, and the order's end waits for it. Two things keep this from moving a hull that
  stands. The order reads "under way" as `sepMoves` (the predicate the hull grid uses for every other body) AND
  either `displaced` (it really moved on the last tick) or `sepOwes` (a stop of its is being refused), taken before
  the order forgets what says so. Each half was found missing by a sim-guard read: `moving` alone is also a hull
  halted on its target, held at a formation checkpoint, or given a move earlier in the same tick; `displaced` alone
  is not a hull whose step was refused for one tick in the middle of a refused halt, which was stopped deeper than
  the rule had found it. What is left over on purpose: a plain mover whose step is refused on the very tick of the
  order stops where it is, as it does without the rule. And one staged tick is left open: a hull that took the last
  step of a leg on the tick before, given a move and then an attack order in the same tick, has `displaced` 1 and
  `moving` 1 without having stepped on this leg, and is driven clear (the fifth read: 1 such arrival in 7,200
  random worlds, and that one was not driven). And the proposal is the order's: `sepHoldRefused` refuses nothing once the focus is gone, so a halt, a stance or smoke
  given after the attack order in the same tick is obeyed where the hull stands.

**A stop is not carried into a one-tile passage** (`sepGateAhead`, `sepPassageAhead`). A stop the rule puts off is
taken up again on the first clear ground, and beyond a hull parked before a gate that ground is the gate.
`qasr_liwan_4_clearance` was lost on 18 of 20 seeds that way: three vehicles made for the clinic's one-tile south
gate, the IFV's halt was refused inside the APC, and it fought from the gate tile for 25 s with the forecourt's
people shut in behind it. So:
- **A halt to fire** is accepted where the hull stands, as before the rule, when a one-tile passage lies ahead of
  the hull's centre ON ITS WAY (`sepGateAhead`): the tiles its next steps lead to, as `stepMovement` will take
  them. That is the flow field's own next tiles from the tile the hull stands on, two for a hull two tiles long
  and three for the longest (`ceil(sepBound + 1)`). Where its tile has no direction of the field's it makes
  straight for its goal (movement's final leg) and the look goes along that line; on its goal's own tile it is
  not leaving the tile, and nothing is looked for. NOT along the facing: a hull follows its field at once and
  turns at its turn rate, so one that has just come round onto a gate's row can point most of a right angle off
  the way it is going, and the first cut, which looked along the facing, still drove it into the gate (the sixth
  sim-guard read: 15 of 746 far approaches, 51 of 1,899 close ones). A gate the hull is pointing at but not
  making for is none of its business. This is a fourth way a refused halt ends, beside clear, out of time and
  too far.
- **A clearing step** is not taken towards a passage (`sepPassageAhead` along the step, a quarter tile at a time
  as far as a tile beyond the nose), nor into a passage tile from outside one (a step is shorter than that look's
  first sample and can cut a gate's corner). The look along the step is what keeps a clearing hull out of a
  gate's mouth: of 7,102 random clearings beside a gate, 1,289 came to rest in the mouth with it and 1,462 with
  the tile check alone; none ended in the gate either way. The cost: a hull with no other step ends where it
  stands, which can be inside the other hull, as before the rule (558 of those 7,102).
- **A hull whose CENTRE is in a passage is not held back**: on is its way out. A nose in the gate is not being in
  it (the one seed the first cut still lost). If such a hull comes clear while its centre is still in the passage,
  it halts there: the rule stops carrying a stop INTO a passage, it does not empty one. Likewise a hull inside a
  corridor one tile wide and several long drives on and may halt further along it.
- A hull that wanted to halt with its body already across a gate, its centre short of it, halts there, as it did
  before the rule.
- **Known residuals** (the seventh sim-guard read, by running; none has code):
  - A refused halt whose target drops out of reach runs on in the "target gone for now" branch, which does not
    ask about a gate; the hull regains its target once it is in the gate and halts there (2 of 3,008 random close
    approaches, traced).
  - On the straight-line leg the look is along the line, and the wall slide can turn a step into the gate beside
    it. Only a goal on a closed tile gives a moving hull that leg (a sweeper's contact): 20 of 3,590 random close
    sweeps to a closed tile. The read's cure, not taken: ask the tile the step really lands on, in movement's
    slide order.
  - Separation can steer a refused hull off its route into a passage beside it: 4 of 1,215 on random terrain were
    carried into a passage tile that way, and 1 halted there.
  - The straight-line look is not cut off at the goal: a gate up to a tile beyond the nose past the goal also
    answers yes, and the halt is the one the hull had before the rule.
  - The attack-order hold (`sepHoldRefused`) does not ask about a gate. Its refusal only starts a clearing, which
    does; but the chase then resumes, and a second hold within 5 tiles is accepted where it falls (3 of 834).
- **The cost in overlap.** A halt taken on a gate's account is one the hull would otherwise have carried clear:
  22 of 746 far approaches to a gate, 220 of 1,899 close ones and 169 of 3,008 at random facings ended inside
  another hull where the rule without the passage test ended clear. On the shipped maps the question answers yes
  for 1.0% of tile and goal pairs.
A passage is an open tile with a wall, or the map's edge, on both sides of it, west and east or north and south, on
the mask that is a wall to that hull (`blockedVehicleMask` for a vehicle); terrain and the hull's own field only,
no new state. A gate two tiles wide is not one. The look along a line (a clearing step, a final leg) does not
stop at a wall, so a passage behind a one-tile wall is seen through it; the cost is the stop the hull would have
had before the rule. Passages are 490 of the 147,400 open vehicle tiles on the shipped maps. Measured on every
plan at 30 seeds: see the GH-2990 issue.

**Every refusal ends, and a stop is refused once in a place** (`sepMayRefuse`). When a refusal is over (clear, out of
time, a passage ahead, pinned, no way out, or given somewhere else to go) no stop of that hull is refused again
until it is 5 tiles from where one last was (`sepThruX`, `sepThruY`; `SEP_THRU_TILES_SQ`, how near the same place is, not the halt's 1.5). Nothing forgets the place but distance: no order does. One refusal
may run on from a halt into the end of that leg or into a hold. Without this an order given again and again started
a fresh refusal each time, and a hull sent twice a second to a goal inside a parked hull never stood. Do not add a
reset on an order.

**State.** `sepThru` (one byte: 0 nothing owed; 1 to 120 a halt refused; 127 a hold proposed; 129 to 248 clearing;
255 a stop accepted, forgotten at the first step that leaves the hull clear) and the place. All three are snapshot
rows and fold into `hash()` only after the first refusal (`sepThruLive`), so a world that never refuses hashes as
before. A body at rest owes nothing: the count is zeroed in the one skip every resting body takes, not at the forty
places that stop a unit.

**A known cost of the hold:** a hull at rest on an attack order owes nothing, so nothing remembers that hold. If
its prey steps a tile out of reach and back, the hull chases, and the stop that ends the chase is a new one: inside a
hull that has since parked in it, it is refused and the hull clears (1.8 tiles in the sim-guard read's world, where
without the rule it moved 0.45). Once in a place, like every refusal. An attack-mover in the same spot stays, because
its accepted halt is marked. "An accepted stop is never re-opened" is said of a hull that stands: one whose target
was lost for a tick has stepped off, and an attack order given on that step finds a hull under way.

**Not covered, on purpose:** the attack order's other stops (prey dead or lost with the hull at rest, guns gone),
turning on the spot, and a sweeper that ARRIVES at a remembered place under a parked hull (the contact stop ends its
leg more than the tile and a half it searches from: an older stall, with or without this rule).

## A chase to a target with no route waits on its own ground (GH-2978, the lead's ruling of 22 Dec 2026)

A focus chase (`attack`, `stepFocus`) walks to where the side last saw its target, snapped by `snapOpenTile` to a tile the
chaser's mask leaves **open**. Open is not **reachable**: a target behind a T-wall no vehicle passes, or inside a ring
of boulders, stands on open ground with no route to it. The field for that goal is all `DIR_NONE`, and
`stepMovement`'s last-leg fallback then drove the unit straight at the goal to grind on the wall with its leg live
(`bir_tarsha_4_clearance`, seed 1: a Lavi and a Namer pressed on the east T-wall for about 47 s). `demolish`, `garrison`
and the tunnel charge each guarded that trap; the chase did not.

The ruling: it drives to the nearest spot it can reach, holds there, and fires if the target comes in range.

- **Ground labels.** `reachLabelsFor(domain)` gives one label per tile for the foot mask and one set for the vehicle mask
  (0 is blocked). Two tiles share a label exactly when a flow field leads from one to the other: the flood steps as
  `flowfield.ts` does, eight ways, a diagonal only between two open companions. Heights are not read (a climb costs,
  it never closes a way). The labels are rebuilt lazily after any mask change (`recomputeFields` marks them stale; so
  does `restoreFieldPool`, because a restore writes the terrain under the sim).
- **The stand-in.** When the chaser's label and the goal's differ, the goal becomes the tile of the chaser's own label
  nearest the TARGET's tile in a straight line (`nearestOwnGround`). The search starts at the target's own tile, not
  the snapped one: for a target standing on a tile the chaser's mask blocks, `snapOpenTile` answers the first open tile
  in its scan order, which can be the wrong side of the wall. Among equally near tiles: the goal it already holds, then
  the one nearest the chaser, then the first found. It is worked out again every tick from state that is already
  hashed, so the chase keeps no memory of its own, and T-D6 holds (a field per goal TILE: the stand-in moves only when
  the target changes tile or the ground changes).
- **Holding.** It holds at the stand-in tile's CENTRE (an ordinary chase stops on entering the goal tile; here that
  gave away up to a tile of reach). The centre is still up to half a tile farther from the target than the wall
  face a hull used to press on, so a target in that last half tile of range is no longer hit: a Namer outside a
  ring of radius 9, the target 0.95 into its tile, fired 188 shots in 80 s pressing on the wall at 9.99 tiles and
  fires none holding at 10.45 (a target at its tile's centre loses nothing, radius 6 to 14). "Nearest" is measured
  tile to tile, so a sub-tile goal is not taken: it would start the leg again each time the target shifted.
  `focusInReach` and combat are untouched, so it stops short if the target is already
  in reach on the way, and engages a target that comes inside its reach while it holds.
- **Nothing else changes (the lead's second ruling, 22 Dec 2026).** The goal is swapped and that is all. The chase
  is still a range leg to the separation code (`rangeGoal`): the goal being taken does not end it, and the valve
  lets a hull through in the end. So a GROUP sent at one target shares the stand-in and closes up on it exactly as a
  group attack closes up on a target it can reach, stacking included: three Namers at a target 8 tiles inside the
  wall fire 295 / 283 / 272 shots in 120 s and rest up to 1.38 tile inside one another, against 295 / 284 / 276 and
  1.38 on the sim before this change (which also left hulls pressing on the wall). Spreading a group out is GH-2990's
  question, for every group attack at once.
- **What was tried and dropped.** A first version took a stand-in leg out of `rangeGoal` and queued the group nose to
  tail behind the hull holding the tile (a `focusStandIn` flag, a deferred retry in `stepMovement`, a clause in
  `sepAtContact`). It rested clear of overlap, and only the first hull ever fired (295 / 0 / 0); three sim-guard reads
  each found a further fault in it. The lead chose the goal swap alone. Do not bring the queue back for this case
  on its own: the rule for where a group stops belongs to GH-2990.
- **Not covered.**
  - A unit standing on a tile its own mask blocks has label 0 and takes no stand-in: it did not move before and
    does not now (pinned).
  - Aircraft are never snapped and never stand in. The hull does not turn to face the target while it holds.
  - A target standing on a tile the chaser's mask blocks (a man in a boulder field) gets a stand-in only when the
    tile `snapOpenTile` answers is off the chaser's ground. When it is on it, the chase is as it was before this
    change: a range leg to that tile, first in scan order and not the nearest (a lone hull rested 3.6 tiles from a
    man with its own ground 3 tiles off). Bringing that case under the rule would change every vehicle chase into
    boulders, on 29 of the 41 maps; it is put to the lead as a follow-up and not done here.
  - A group of mixed gun ranges, or one with a hull halted or disabled on the way, can rest overlapped: as any
    group attack can (GH-2990).
  - A side no person holds: `selectBreachTarget` wants `moving` 1 or an attack-move, so a chaser that used to grind
    on a breachable wall and cut it now rests at the stand-in and does not. No shipped code issues `attack` for such
    a side.
- **State.** Nothing new is hashed or encoded. The four new properties (the two label grids and their two "fresh"
  flags) are `scratch` rows, which still move the snapshot
  schema digest (it folds every row's name), so the tick-500 format pin moved and the old-save pair was re-made; the epoch
  moved to 11 because a shipped mission plays differently.

Tests: `focus.test.ts` ("a chase whose target stands where the chaser cannot go") and `separation.test.ts` ("hulls
chasing a target none of them can reach": every hull reaches the stand-in and rests, and with the target in reach of
it every hull of the group fires, which is the guard against the queue coming back). Twenty-six one-line
mutations of the change were run against them, all red (the commit that dropped the queue says 27: a miscount).

**On the joined epoch-11 tree (read 26 Dec 2026).** The slice was built before the passing rule (GH-2990), the field
works (GH-73) and the player's breach (GH-3031) were in the tree, and joined to them afterwards.
- **A structure raised, removed or destroyed under a chase.** These take the repair path of `recomputeFields`
  (`'closed'` / `'opened'`), not the full one the hand-set masks of the tests above take. The labels are marked stale
  at the top of `recomputeFields`, before the paths part, so both are covered, and
  `packages/sim/src/focus-ground-labels.test.ts` holds it: a buggy held at a wall drives in when its segment is
  removed or destroyed, and one under way stops at the wall when the gap is closed, for a wall that stops wheels
  only and for one that stops everything. Five one-line mutations, all red; marking the labels stale on a full
  recompute only, which left every earlier test green, turns all six red.
- **The passing rule leaves a chase alone.** `sepEndGuarded` answers false while `focusTarget` is set, so "Spreading
  a group out is GH-2990's question" above has its answer for now: GH-2990 landed and does not spread a group on a
  stand-in. The group closes up on it as described.
- **The two "fresh" flags are read before they are written**, so each is fresh at ONE number (`REACH_FRESH`, 1)
  and stale at every other value. In a real restore `restoreFieldPool` clears them and the labels are rebuilt on
  first use. The poisoned fork witness (`forkWitness` with `poison: true`) fills every scratch row with rubbish after
  the restore; while the flags were booleans the rubbish was `true`, the restored world took rubbish labels for
  fresh ones and left the first world on the tick after the cut (tick 61 of a 60-tick cut; no shipped witness world
  held such a chase, so nothing saw it). A number costs nothing in the save: the schema digest folds a row's name,
  class and kind, a scalar's kind is `scalar` whatever its type, and a scratch row is not encoded, so the witness
  bytes pin and the old-save pair did not move. Pinned by the fork tests in `focus-ground-labels.test.ts`, with and
  without poison, for both label sets; the same file holds a man on foot and a buggy reading their own set.
- **Gates.** A shut compound gate is a wall to the labels, so a chase to a target whose only way in is a gate the
  chaser's side would open holds at the nearest ground outside, which need not be within the gate's opening
  radius. Gates stand in the sandbox only (`&gate`); a mission that places one has to settle this first.

## A prisoner does no work (GH-3255, part of GH-18)

A prisoner holds still, and one job in the sim needs nothing more than that: `stepDemolition`'s automatic branch sets a charge for any
demolisher holding still within 2 tiles of a house, with no order. The step did not ask whether the man was a prisoner, so a sapper who
gave up beside a house levelled it as soon as he was no longer pinned. It now skips a prisoner and throws away any count on him. A
second job needs only presence: a unit that can repair, standing still within 2 tiles of a stuck hull of its side, doubles the crew's
field fix (`fieldFixRate`'s assist). A prisoner no longer counts there either. No
shipped content could show either fault (only side 1 surrenders, surrender is off in versus rooms, and no side-1 unit can demolish); it has
to be right before one can.

What was checked, and what holds each (`packages/sim/src/prisoner-work.test.ts` plays the first five):

| Work | Why a prisoner does none | Held by |
|---|---|---|
| Automatic demolition | the prisoner skip in `stepDemolition` (this change) | played, red without it |
| An ordered demolition or breach | the surrender clears the designation (a plain one outlives the rout); two gates refuse a new one, either enough: the filter that takes a prisoner out of every order (`applyCommands`), and the demolish order's own test. A breach under way has already ended at the rout (`startRout`), and the surrender takes its hold off | played; red with the clear out, and with both gates out |
| Repair | the job ends when the repairer breaks (`repairerFit` refuses a routed unit), a man must break before he can give up, nothing picks a job on its own, and the order filter refuses him. `repairerFit` itself does not ask about a prisoner: the order filter is the only gate there | played; red with either out |
| The field-fix assist | the prisoner test in `fieldFixRate` (this change) | played, red without it |
| Field works | the surrender clears `buildSite`; `canTakeConstruct` refuses a prisoner | played; red with the clear out |
| Defusing | the order ends at the rout (`startRout`), and the order filter refuses him | read; `devices-defuse.test.ts`, "a rout ends it" |
| A tunnel charge | the surrender clears `chargeOrder`; the order has its own prisoner test | read |
| Digging | `stepDigging` skips a prisoner | `surrender.test.ts`, "a digger who surrenders digs no further" |
| A medic's rescue | the surrender ends it (`medicIdle`); `stepMedics` drops a prisoner | read |
| Opening a gate, spotting, a kamikaze run | each has its own prisoner test | read |

**Left as they are, each by presence alone and none reachable in shipped content** (no unit that can surrender has the ability):
- a unit's aura: `stepUnitAuras` has no prisoner test, so a prisoner whose type carries an `aura` or a `hostile_area` still projects it;
- a medic's presence: a prisoner medic within reach still stops a wounded man of his side bleeding (`woundTended`);
- finding things: a prisoner still finds devices (`deviceEye`) and senses tunnel routes (`trailStrengthFor`, `markerSeeingRoute`).
  "A prisoner spots nothing for his side" holds for unit contacts only.
Whether a captured medic should go on treating his own wounded is a design question, not a bug.

## Foot jobs when foot teams have bodies (GH-3322, 28 Dec 2026)

Slice S5c of the unit-spacing design (GH-3293) gives every foot type a circle in `mobility.footprint`, so foot teams take part
in GH-421's separation. These are the rules that needed first; with no foot body in shipped data they are dead in play.
Design: §3.3 of `docs/superpowers/specs/2026-11-15-unit-spacing-design.md`, "As built (GH-3322)".

- **A job whose reach is inside contact needs a rule of its own, or it never finishes.** B+ ends a leg whose goal a body
  covers; a job that sends its walk again every tick then restarts the valve's count for good. Three kinds of answer exist,
  and a new foot job must take one:
  1. a **pair exemption** (`sepExempt`) where the two must meet: boarder and carrier, medic and casualty, a kamikaze team
     and its target (`kamDivesOn`);
  2. a **range leg** (`footJobLeg`, read with `rangeGoal` in `stepMovement`) where the job must get within a reach of a
     place: the leg waits at contact and the valve lets it through. A medic's walks, a defuse, an ordered repair, a tunnel
     mouth, a kamikaze's run-in, a builder not yet in reach of his site (`siteInReach`: any tile of the footprint).
     Circles only, with ONE hull case: a D9 on its way to a work, out of reach and blocked by a foot team
     (`hullBuilderAtFoot`). Its walk is sent once, so B+ left it standing for good with its order set. Against another
     hull nothing changes, so a hull-only world never reads it; and in mid-pass round a parked hull (`sepLast` >= 2)
     it is not a range leg (that drops the pass's count on every step and the D9 never stops): the team only does not
     end the walk there (`footInWay` in `bplus`). **A civilian with a body is
     always one** (`side` 2), and an order to one under way does not close his valve again: his walks are a rule's, sent
     again from OUTSIDE the sim (`CivilianFlight` on every stop, the abduct follow every ten ticks). **Any new rule
     that re-sends a walk to a foot unit needs the same thought**: a fresh order zeroes `sepWait`, so a rule that
     re-orders faster than `SEP_VALVE_TICKS` (40) holds its unit behind any parked body for good;
  3. **the job accepts being held off**: a sweep counts a last-seen spot searched when a standing body covers it
     (`sepGoalCovered` in `stepSweep`). A sweep must NOT be a range leg: every sweeper of a side has the same spot, and
     six of them ended on one point.
- **Repair** treats a foot repairer with a circle as a body (`repairBody`, `repairPoint`'s `own`, `repairFlankTaken`,
  `repairHeldByOther`): its point is its radius further out, and a flank a foot team stands on ranks as taken. With a
  circle a Demo Squad comes into reach about 10 ticks sooner on a clear hull (reach is from its body, not its centre). A
  D9 with a foot team on both flanks waits with its order, as it does behind another vehicle (GH-2951).
- **What still rests overlapped**: workers of one job at its reach line (medics after a hand-over, a second repairer, a
  third builder), each less than with no bodies and none growing. The probes behind every number are in
  `tools/src/foot_jobs.test.ts` (shipped types given their circle in the test, with dev's tick as a literal in each row).
- **Walks probed and found sound** (feet off against on, the sim-guard read of 28 Dec): capture of a zone with a body
  on it (same tick), boarding a landed or a called Yanshuf (1 / 4 / 6 squads: 205 / 228 / 260 against 205 / 218 / 237),
  a Namer and a garrison door with a body beside them (up to 54 ticks more), a prisoner's taking (the captor's walk
  only; a Namer between costs 42), a wave and a commit onto a held point (first shot 3 to 30 ticks later). **Not probed**:
  an officer's order, resupply and workshop auras, formation checkpoints, `escort` objectives. A group sent to the
  centre of a small hold zone mostly stands OUTSIDE it with bodies on (2 of 6 inside a 3 x 3); one inside still counts.
- **To a unit that has to get past it, a knocked-out hull is a parked hull, whatever goal or order it still carries**
  (GH-3322, closed by GH-3341; the one rule here that is NOT dead without foot bodies). B+ ends a blocked leg behind a stopped body bound for the same goal
  tile and nearer to it: the queue at a goal. A hull knocked out on its way keeps its goal and never gets there, so
  whatever was sent to that tile next stopped behind it for good. Found in Bir Tarsha III's plan once squads had bodies
  (its Namer is knocked out 5 tiles short of its tile; 4 of 30 seeds lost), and a hull behind a hull could meet it too.
  Three places asked the wrong question, and all three now ask `mobilityKilled`:
  1. the queue test in `sepAtContact` (GH-3322): a knocked-out body heads no queue;
  2. the branch above it (GH-3341): an order to a knocked-out hull sets its `moving` and takes it nowhere (`applyMove`
     has no guard), which sent it down the MOVER's half, where the cover test is skipped. The follower stopped beside it
     two tiles short of a shared tile, or drove into one that lay on its goal. It is now read as stopped;
  3. the queue exception in `sepGoesRound` (GH-3341): the follower goes round it as round any parked hull (GH-2962).
  The proof is one table in `separation.test.ts` (a hull follows) and one in `foot-separation.test.ts` (a team follows):
  the hull carries a stale goal, a new order to the same tile, or one to another, and the follower ends bit for bit where
  it ends past a hull parked there. One that lies on or against the goal still ends the leg at contact.
  **This is about the way past it (separation), and two other places still read a knocked-out hull as one that can go**
  (GH-3468; found by the review of GH-3341, both older than it): `reservedTilesFor` reserves the goal of one that was
  given an order and not the tile it lies on, so a plain order to that tile stops against it instead of taking the tile
  beside; and one knocked out on a march stays in its formation, so `groupPace` keeps its speed and every checkpoint
  waits the whole dress (a column of three: 58 s against 19 s when the same hull is destroyed).
- **A unit stopped short of a place heads no queue there** (GH-3451; the third of a family after the halt, GH-3293, and the
  knocked-out hull, GH-3341, and like that one it holds for hulls too). A unit with an order to fire chases to the enemy's
  tile and stops where its gun reaches, up to 14 tiles off, with that tile still its goal. The next unit sent there stopped
  behind it with its order done. One right-click with a mixed selection does exactly that (those that can hurt him fire, the
  rest are sent to his tile): 322 of 400 such clicks left one squad or Namer up to 12 tiles behind. Two rules:
  1. `stopShort` is the one stop that is not an arrival. It drops the goal of a unit with a body, and every order that ends
     on the way goes through it: a halt, a fire order that is over (the target dead, lost or given up, or another order in
     its place), a team in reach of the house it demolishes or the tunnel it charges, the teams a breach stops on their way,
     a rider whose lift left, and a stuck hull put right by its crew or a workshop. **A new stop on the way belongs there.**
  2. while the fire order stands, the goal must stay (a stop refused in mid-pass, `SEP_THRU_HOLD`, needs it), so
     `sepAtContact` and `sepGoesRound` ask `focusTarget` as they ask `mobilityKilled`.
  Left as they are, because the unit stands at the place or nobody else is sent to it: a team at a device (one tile), one
  waiting at a full house's door, a medic beside his man, a repairer whose job ended on the way, a squad that rallies on
  its flight. The proofs are `short-stop.test.ts` (each stop, squad and tank) and `tools/src/right_click_group.test.ts` (30
  right-clicks on shipped units). **No playtest, balance run or versus table can see this**: the plans and the computer never
  give an order to fire.
- **Cost** (the sim-guard read, 28 Dec): with foot bodies, 400 squads on the march take `stepMovement` from 0.17 to 3.4 ms
  a tick, and the foot-grid walk in `sepBlockedBy` is quadratic in a heap (400 squads on 3x3 tiles: a 210 ms tick). S6
  (camp exits) is where heaps are made, so it should know.

## Foot teams have bodies (GH-3293, GH-1360 slice S5c, 28 Dec 2026)

Every foot type declares `mobility.footprint` as a CIRCLE (`half_length_tiles == half_width_tiles`), so foot teams take part
in GH-421's separation as vehicles do: no push, stop at contact, the valve. The job rules above (GH-3322) are live from here.

- **The radius is the lead's RULE (D3), not a table**: the measured idle half-diagonal (`unitFootprintTable()`), rounded up
  to 0.05 tile, held to 0.25-0.45. `tools/src/foot_footprint.test.ts` keeps each team's measurement and radius as literals.
  **A re-exported foot mesh turns it red on purpose**; its message says what to write. `validate:data`
  (`tools/validate_footprint.mjs`) requires a body on every ground type, a circle on every foot type, and r <= 0.5
  (`INFANTRY_SPACING` / 2: above it, neighbouring formation slots would be in contact and no formation would dress).
- **One more pair exemption**: a medic delivering a casualty and the same-side carrier he hands it to (`medDeliversTo`), so
  the hand-over at a carrier's tail needs no valve.
- `pnpm spacing:census` reads a foot body from the unit's JSON since this slice; its own `FOOT_RADIUS` table is the body of a
  type that declares none (a tree from before it), where `at_team` and `yahalom_squad` are still the design's first 0.45.

### Engineers sent to the ground beside a wall (GH-3494, 31 Dec 2026)

A team on foot that brings buildings down by itself (`canDemolish`, not `placed`), on its last leg to ground within reach of
a building it would charge from there, is not ended by a VEHICLE on the spot, parked or rolling to it, until it is in reach
(`demoLeg`, asked in `stepMovement` of a blocked step only): the valve lets the team past, as it does for a team ordered onto
the wall itself. **It passes no team on foot, of either side**: there it waits, goes round or stops as any walk does, and
since `sepBlockedBy` returns a parked vehicle first, the step is asked again of the foot bodies alone (`footOnly`). Without
that second look two teams sent to one vehicle ended on top of each other inside it; with the rule in `footJobLeg`, as first
written, the team walked into any squad standing there. Passing only a STOPPED vehicle left 98 of 1,000 random layouts of a
team and a vehicle sent to one spot idle: the walk ended at a vehicle about to stop there.
**Nor is such a walk ever held off the vehicle (`held`), in reach or out**: a detour begun beside another team, or in reach
of the wall, was dropped with its count by the next step out of reach that only the vehicle blocked, and the team shuffled
on the spot, for up to 8 minutes. So a team already in reach that is sent along the wall past a vehicle stops at it and
sets its charge there, where any other team goes round. "In reach" is of the building the clicked spot picks: measured to any
building, a team between two houses brought down the one it started beside. A search of random layouts found both; the first draft of the search used a generator
with a short loop, so check that the layouts differ before trusting a count. The valve still opens after its 40 ticks at a
vehicle with a squad in it, as on any walk, so a team can end inside a squad there (about as often as without the rule).
`demoPick` is the one search for "which building", for the leg and for the charge, so a hall, a fence or the side's own camp
never makes one. Every other team, and a dozer, still ends at contact, and so does an engineer team that is searching,
fleeing or held after a breach. **The walk ends on the first tick in reach, which can be inside the vehicle's outline, and
the team stays there for the charge and until its next order** (276 of 2,000 random layouts), as it does on an order onto the wall. Why not "go on to the nearest free place": measured,
and it failed. At Qarn Hadid II the parked Lavi and Namer close the pocket in front of the wall, so there is often no free
place in reach and no way to one (25 of 30 seeds still idle, against 30 of 30).

### Two teams on crossing courses walk through each other (GH-3293, 30 Dec 2026)

The rule and its limits are in the spacing spec, §3.3 "Crossing courses". What to know before touching it:

- **It is the one place two bodies are let inside each other on purpose.** Two foot circles of one side, both
  walking (`sepMoves`), courses more than 45 degrees apart, goals further apart than the bodies touch. Never two
  sides (enemies; a squad and civilians). Everything else is
  held off as before: a standing, halted, kneeling, pinned or routed team, any vehicle (a round one included), any
  hull, two teams walking the same way, two teams bound for one point.
- **Course is the road, not the facing**: the flow field's direction on the team's tile, or the line to the goal on
  the last stretch (`sepSetCourse`, read once a tick in `buildSepGrid` into the scratch rows `sepCrsX/Y` and
  `sepDstX/Y`). `sepCrossing` reads only those, so the answer is the same for both teams whichever is stepped first.
  It draws no random number. Exactly 45 degrees is NOT crossing (two field directions one compass step apart).
- **`sepThru` on a circle is the pass**: 0, or 1 to 120 (ticks since the pass began, plus one), or 255 (ran out). A
  hull's states in the same column are gated by `sepIsHull`; no circle is ever given one. While 1 to 120 the team
  does not kneel (`stepBrace`) and does not halt to fire (`sepHaltRefused`). `sepAgePasses` runs once a tick before
  anything moves: clear of every round body ends the pass; time pinned does not count. **When it ends or runs
  out a pass there it reads the team's course again**: the grid read it while the pass was still owed, and a team
  that halts this tick must be a standing team for all of it, or id order decides whether it walks.
- **The limit is six seconds (`SEP_THRU_TICKS`), not a hull halt's two.** With two, the urban smoke row left about
  one pair a run down inside each other (25 pair-seconds a run; 2 with six) and no row moved.
- **The snapshot bytes pin moved once** (194989695 to 94221712, read on the tree with save epoch 12): four scratch rows change the schema digest, so
  a save from before is refused by digest. No golden hash moved (no pinned world has two foot bodies crossing).

The §5.7 urban rows, 2:1, base roster. Sixty gate seeds (62000 to 62059) and 240 fresh ones (62300 to 62539), with
exact 95% ranges:

| | plain, gate seeds | smoke, gate seeds | plain, 240 fresh | smoke, 240 fresh |
|---|---|---|---|---|
| dev (no foot bodies) | 30% (19 to 43) | 100% (94 to 100) | 28.8% (23.1 to 34.9) | 98.8% (96.4 to 99.7) |
| foot bodies, no crossing rule | 83% (72 to 92) | 68% MISS (55 to 80) | 73.8% (67.7 to 79.2) | 73.8% (67.7 to 79.2) |
| foot bodies with the crossing rule | 38% (26 to 52) | 98% (91 to 100) | 44.2% (37.8 to 50.7) | 98.8% (96.4 to 99.7) |

**The plain row is easier than on dev with the rule: 8 points on the gate seeds, 15 on the fresh ones, and the
fresh ranges do not overlap.** Both are inside the band (at most 85%, and 15 points under 3:1's 100%). At max tier
the gate seeds read 45% and 100% (dev 42% and 93%).

What still rests overlapped in those rows (squad-pair seconds a run, both standing): dev 710, bodies with no
crossing rule 173, with the rule 309 plain and 76 with smoke. Nearly all of it is GH-421's valve (a team that
walks into a STANDING team, waits two seconds and goes through, then halts to fire inside it), which the rule
makes more of in the plain row because more squads reach the fight. The rule's own residue, pairs that came out of
a pass both stopped: 1.8 pair-seconds a run plain, 2.1 with smoke.

**A halted body drops its goal (`haltUnit`).** `sepAtContact` ends a leg behind a stopped body bound for the same tile
and nearer to it: the head of a queue. A unit halted on the way kept that goal, so the next one sent to the tile
stopped behind it with its order done, 28 tiles short in one case. Tanks did it before teams had bodies. `haltUnit` now
writes the unit's own position as its goal, for a ground unit with a footprint only, so no golden hash moved. One
mission felt it: in Jurf Nadi II two patrol cells share a beat, and the fault used to turn the second one back from a
halted first; it now walks round and joins the fight.

Not closed, each constructed or seen: a player's stop order to both teams in mid-pass (obeyed at once); a pass
that runs out (orders changed in mid-pass to the same way, or both held up for six seconds); two teams that rout
from inside each other (they run and stop side by side). A "step aside" for a pair found resting overlapped
would close all three and the valve's residue with them; it is not built.

## Where a unit appears in play (GH-3294 and GH-3295, GH-1360 slice S6, 31 Dec 2026)

One rule, `Sim.freeSpotNear(..., out)`: the place asked for if the unit's body is clear of everybody there, else the nearest
that is, within `SOFT_FREE_SPOT_REACH` (6 tiles) and not across a wall (the walk there is at most a tile longer than the straight
way), fanning out to both sides of the heading `out`. When nothing is clear the
place asked for comes back: never a refusal, never a throw. **A caller that must treat both ends of a versus map alike passes
`out`**: without it the rings are walked from north, which the other end of the map sees upside down.

- **A camp** (`MissionRuntime.deploySpot`): from the exit, out of the door (`structureExitHeading`). A line with no camp does the
  same round `player_start`. An exit the unit cannot stand on is first moved as before (GH-3309), so a hull is never put in a
  pocket it cannot drive out of. An aircraft keeps the exit: its pad.
- **Out of a carrier** (`disembark`): from the hull's own middle, away from its front, so the first man is behind the ramp. An
  aircraft on the ground is no body, so its riders start from their old tiles (`unloadAir`) and move only if one is taken. A
  medic on foot still puts his man down at his feet. A set-up's refusal is decided first, and as before.
- **Out of a building** (`leaveStructure`): from the exit tile. The first man out of an empty doorway stands ON it, which is
  what `tools/validate_devices.mjs` relies on when it refuses a device there. `tools/src/house_exits.test.ts` lets squads out of every shipped
  building and counts the walk.
- **Up a tunnel's vent: not yet.** Teams still come up on the one spot. Spread out they are no longer pinned together, so a raid
  fights harder, and that is a ruling of its own.
- A test that builds a unit where somebody already stands no longer gets the exit tile. Clear the ground first if the tile is
  the subject (`tools/src/deploy_blocked_ground.test.ts`).
- Witnesses: `emergence.test.ts` (60 random worlds against their twins, among others) and `packages/app/src/net/camp-exits.test.ts`
  (ten shipped units from every camp a Kingdom against Sarim room opens on).

## Explosive devices (GH-7; the design is GH-2791, accepted 20 Dec 2026)

A device is a hidden hazard on a tile, not a unit. It has its own table (`packages/sim/src/devices.ts`, `MAX_DEVICES` 16) and
its own random stream (`dvRng`, salted with `DEVICE_RNG_SALT` so device `k` does not replay unit `k`). Its columns fold into
`hash()` only once a device exists. `MissionRuntime.start()` places them after the mission's structures and before any force,
owned by side 1, so a device's index is its place in `mission.devices`. `roadside_charge`: trigger 0.75 tiles, splash 1.6,
damage 420, penetration 120, suppression 90, signature 0.15. Authoring rules: `docs/campaign/README.md`.

**Spotting** (`stepDeviceContact`, at the end of `stepDetection`). No random draw.
- A looker is a living ground unit of the side, on the surface and not down wounded.
- A `defuse` team, unpinned, within 4 tiles with a clear line identifies at once.
- Otherwise eyes within 3 tiles with a clear line accrue (optics × signature × linear falloff, `K_DEVICE`); the tunnel
  ladder's thresholds move the state to suspected, then identified. An optics-1 squad at 2 tiles: suspected at tick 51,
  identified at tick 216. An unidentified contact decays.
- Identified latches.

**Stop on find.** The tick a side identifies a device, each of its surface units moving within 5 tiles halts, before
`stepMovement`. The halt drops more than the design said it would: queued waypoints, attack-move, stance, garrison or board
goal, ordered target, formation, a medic's or repairer's job and a defuse of another device. A demolish or tunnel-charge
order stays. The team ordered to defuse this device walks on. It happens once per side and device.

**Going off** (`stepDevices`, directly after `stepMovement`; devices in index order, the lowest-id eligible unit).
- Not the owner's side, civilians, aircraft, units below ground, garrisoned or carried, or a wounded man down. A ground
  carrier is a unit itself and does set one off, whoever is aboard.
- The trigger reports contact to its formation first (`fmPend`), so a dead lead unit still halts the group.
- A soft unit takes the damage whole. A hull rolls against the lowest of its three arcs, on the device's stream, and the
  component roll is on that stream too; a bounce restarts the regen delay and suppresses.
- Then `splashDirect`, with no side filter: soft units of either side are hurt and hulls are only suppressed. Men this blast
  wounds survive this blast (GH-2935, GH-2975).
- The event is `deviceDetonated`, with the hull roll, never an `impact`. Nobody is credited.

**Defuse.** `{ kind: 'defuse', ids, device }`; only `defuse` types, never aircraft, a carried or a buried team; a garrisoned
one leaves the building. It is refused during set-up and dropped in a versus room (no mission, so no device).
- A team within 1 tile is not walked. Any other goes to the device's own tile, or the first open neighbour.
- `stepDefuse` runs after `stepTunnelCharge`. The clock counts only while the side has identified the device and the team is
  within 1 tile, not pinned and not displaced; anything else puts it back to 0. 15 s unless the type authors `defuse_time_s`.
- Done: `deviceDefused`, no blast.
- The order ends with death, a rout, giving up, `move` or `attackMove`, `halt`, `setStance`, `attack`, `demolish`,
  `chargeTunnel`, `construct`, `tend`, `rescue`, `garrison`, `load`, going below ground, a find of another device, or the
  device being gone.
- An accepted `repair` order ends it too (GH-3277); a refused one does not. No shipped type has both `defuse` and `repair`.
- A Shift-appended move does not end it, whether the team is still walking or at work within reach of the device: the
  move queues behind, and the team walks it once the device is cleared or gone (GH-3289). A plain move ends the order.

**The ledger.** Side 0 identifying a tagged device adds the tag to `intel.marked_positions`; a device whose tag is already
there starts identified for side 0. A `locate` objective counts units, not devices.

**The app.** A suspected device draws a suspicion marker, a found one a marker with its trigger ring. With a `defuse` team selected, a right-click on a found device orders it; on a suspected one the click keeps its
usual meaning and says to find it first. The defuse shows a progress ring, and both outcomes reach the feed. Not built: a
Defuse button on the order row (GH-2884), a device cause in the loss feed, the device's hull roll in the debug roll
overlay, shooting a found device until it goes off and a dozer clearing one by driving through (design 6.3), and the
buried-charge blast art (GH-2887, held). A device does not damage structures.

**Tests.** `devices.test.ts`, `devices-spotting.test.ts`, `devices-defuse.test.ts`, `devices-wounded.test.ts`,
`officer-device.test.ts`; `DEVICE_WORLD_PIN` in `determinism.test.ts`. The device world's resume witness runs in
`pnpm snapshot:witness`, not in `test:determinism`.
