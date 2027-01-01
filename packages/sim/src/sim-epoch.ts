/**
 * The sim epoch (GH-1393, decision D-S1 of the mid-mission save design; the lead's ruling: a save keeps working across non-sim updates and
 * is refused only when the sim or the format version changes).
 *
 * A save records the epoch it was made under, and a resume refuses a save from another one. `SNAPSHOT_FORMAT` and the schema digests already
 * refuse a changed STATE TABLE; what they cannot see is a change to sim CODE or TUNING that leaves every column where it was and changes
 * the outcome. That is what the epoch is for: bump `epoch` BY HAND in the commit that deliberately changes sim behaviour, i.e. in the commit that
 * moves a golden pin (`determinism.test.ts`'s pins). A commit that moves the snapshot schema digest, by adding or removing rows that
 * every world encodes (not rows behind a `when`), bumps the epoch too, pin or no pin, as E1 (PR 1609) and E6 (PR 1652) do.
 *
 * `fingerprint` is a hash of those pins AND of every value `tuning.ts` exports (slice 2 of GH-1393: a tuning edit changes what a match does, and
 * a constant no pin world exercises would otherwise move nothing), and `tools/src/sim_epoch.test.ts` recomputes it from the test file's own text: a pin that moves
 * without this record moving is a red test. The fingerprint and the epoch are one literal on purpose, so that editing the fingerprint
 * alone to make the test pass is a visible half-edit in review. Changing a pin and the fingerprint but not the epoch is the mistake this
 * guard exists to make loud, not one it can prevent.
 *
 * DATA TOO (GH-2208). The fingerprint also folds the shipped content the sim plays a mission from (units, structures, maps, missions minus
 * their text, formations, the versus files, postures, challenges, computer levels, start layouts: `SIM_CONTENT_DIRS` in the test), by value. So a data-only
 * change turns the test red exactly as a moved pin does, and the fix is the same edit: write the new fingerprint, and bump the epoch if the
 * change alters play (a save made before it must be refused, as PR 1968's one medic field does), or keep it if it does not.
 *
 * EVERY RECORD HAS A HISTORY LINE. The test also requires the LAST `Epoch N, fingerprint F` written in a comment below to be this record, so a
 * fingerprint edited to make the test pass, with no line saying why and whether the epoch moved, is red too.
 *
 * A constant and a number: no column, no hash, no tuning. The golden hashes do not move.
 */
// History. Epoch 1, fingerprint 1875494945. Epoch 2, fingerprint 3342987182: the compound gate (GH-1438 E1, PR 1609) ADDED
// `GATE_WORLD_PIN` and appended four sim snapshot rows, so the snapshot schema digest already refused every older save and the
// epoch moved with it. Epoch 2, fingerprint 773375667: versus field works (the lead's ruling, 18 Nov 2026, PR 1587) ADDED a pin
// (`VERSUS_WORKS_WORLD_PIN`, a new works-only world) on top of epoch 2 and moved none (every pin above it reads as on dev), and
// its four side-1 runtime rows are `when: 'worksOnly'`, so no other runtime's digest moves: every world a save can be made in
// plays byte for byte as before, so the epoch stays 2 and only the fingerprint follows the pin list. A moved pin would bump the
// epoch as well. Epoch 3, fingerprint 4288273075: fires on civilians (GH-1438 E6) ADDED `CIV_FIRE_WORLD_PIN` and appended
// two sim snapshot rows (`civFire`, `civFireLive`), so, as at epoch 2, the snapshot schema digest already refuses every older
// save and the epoch moves with it; no existing pin moved. Epoch 4, fingerprint 4288273075 (unchanged): barriers (GH-66 S1)
// appended two sim snapshot rows (`barrierWheel`, `barrierLive`), so, as at epochs 2 and 3, the snapshot schema digest already refuses
// every older save and the epoch moves with it. No pin moved and none was added (the fold is behind `barrierLive`, which no shipped
// world sets), so the fingerprint stays: the two shipped mission saves in tools/src/fixtures/old-mission-saves were re-made at this build
// and read the SAME hashes as the epoch-3 pair, which is the proof that the slice changes no shipped mission's play.
// Epoch 5, fingerprint 4212545073: the aircraft-only end rule (GH-1896) ADDED `AIR_ONLY_WORLD_PIN` and appended two sim snapshot rows
// (`airOnlyGrace`, `airOnlySince`), so the snapshot schema digest refuses every older save and the epoch moves with it; and a versus
// annihilation room now folds the rule's block into its hash, so every versus-world digest moved (a mid-mission save is a mission's, and no
// mission switches the rule on: the golden pins and every mission replay did not move).
// Epoch 6, fingerprint 3492878112: the rescue rejoin (GH-1946 slice 1) ADDED two `tuning.ts` exports, `EVAC_REJOIN_TICKS` (200: a rescued squad man rejoins his squad 20 s
// after a field delivery) and `ADMITTED_AT_FIELD`. It moved no golden pin and no snapshot row, but it changes what a world does (a man delivered to an evac point
// is held and rejoined rather than removed), so a mission save made mid-delivery on an older build would resume into different play: the epoch moves with
// it, on sim-guard's reading of this file's rule (the lead's call, flagged in the PR).
// Epoch 7, fingerprint 3492878112 (unchanged): the unordered-enemy breach fix (GH-1907, PR 1937). An enemy that was never ordered no longer
// cuts the neutral wall beside it (and an aircraft never does); a unit that should cut walls on purpose carries `stance: { kind: "breach" }`
// (Bir Tarsha III's two atgm cells). No golden pin, `tuning.ts` export or snapshot row moved, so the fingerprint stays; but eleven playtest
// missions change outcome, so a mission save made mid-mission on an older build would resume into different play, and the epoch moves with
// it, as at epoch 6 (the lead's call, flagged in the PR).
// Epoch 7, fingerprint 2957470791: the idle-wall pin world (GH-2008, test only) ADDED `IDLE_WALL_WORLD_PIN` and moved none, and no
// snapshot row or `tuning.ts` export changed: every world plays byte for byte as before, so, as with `VERSUS_WORKS_WORLD_PIN` at epoch 2,
// the epoch stays 7 and only the fingerprint follows the pin list.
// Epoch 7, fingerprint 151106129: the medic TEND job (GH-1946 slice 2a) ADDED `tuning.ts` exports (MED_TENDING, MED_TENDING_ORDERED, TEND_*) and the `tend`
// command kind, and moved no pin and no snapshot row (a command row is queue state, encoded only when queued), with the job's data OFF: no shipped medic
// declares `rescue.tend_radius_tiles`, so no world runs it and no save restores differently. The fingerprint is a hash of the golden pins and of every
// non-function export of `tuning.ts` by value, so six new exports move it (2957470791 -> 151106129, after dev's idle-wall pin world GH-2008 and PR 2024); the epoch stays at dev's 7.
// Epoch 7, fingerprint 186452421: the content gate (GH-2208) folds the shipped sim content into the fingerprint (`contentPin` in
// tools/src/sim_epoch.test.ts) and changes no data, no pin and no tuning: every world plays byte for byte as before, so the epoch stays 7
// and only the fingerprint follows the new pin (151106129 -> 186452421). From here on a data-only PR moves the fingerprint and must write a line here.
// Epoch 8, fingerprint 186452421 (unchanged): a fleeing civilian never takes a medic team's stretcher seat (GH-2206, ruled by the lead 14 Dec:
// fix it in the sim). `CivilianFlight` now chooses a ride by the seating rule itself (`Sim.wouldSeat`), so a resident beside a medic team
// (one seat, `can_carry: ["wounded"]`) heads for the refuge, or for a carrier that would seat him, instead of detouring to the medic. No
// golden pin, `tuning.ts` export, snapshot row or data moved, so the fingerprint stays; but shipped missions play differently (Jurf Nadi II
// ROE 79 -> 85, the credit ladder 11168 -> 11174), so a mission save made mid-mission on an older build would resume into other play, and
// the epoch moves, as at epoch 7. It shares epoch 8 with GH-1387 (PR 2090): one bump per promotion (the lead, 14 Dec).
// Epoch 8, fingerprint 1578195692: the opening's text (GH-2076 ruling 6, option b1, copy approved by the lead 14 Dec). Two player-text fields the content
// pin reads, because `dispatch` and `aftermath` are not among its stripped text keys: `beit_sahwan_breach`'s `dispatch` and `wadi_halam_5_depot`'s
// `aftermath` are reworded, along with briefing, `say` and section text the pin already strips. No wave, trigger, count, timer or other play field moved, and
// no pin, `tuning.ts` export or snapshot row: every world plays byte for byte as before, so the fingerprint follows the content (186452421 -> 1578195692)
// and the epoch stays at 8 (one bump per promotion, the lead, 14 Dec).
// Epoch 8, fingerprint 2793779568: tel_marum closes formations in placed rooms (GH-2226, the lead's ruling "B2", 14 Dec).
// `data/versus/tel_marum.json`'s `formations_closed_in` goes from ["economy"] to ["economy", "placed"], data only: no pin, `tuning.ts`
// export or snapshot row moved, and no mission reads a versus rules file, so no mission save resumes differently; the fingerprint
// follows the content (1578195692 -> 2793779568, on top of the opening text above) and the epoch stays at 8 (one bump per promotion, the lead, 14 Dec).
// Epoch 8, fingerprint 2506141809: the turret pin world (GH-1889 T2, test only) ADDED `TURRET_WORLD_PIN` and moved none, and no snapshot
// row, `tuning.ts` export or data changed: every world plays byte for byte as before, so, as with `IDLE_WALL_WORLD_PIN` at epoch 7, the
// epoch stays 8 and only the fingerprint follows the pin list (2793779568 -> 2506141809, after dev's GH-2076 text, PR 2137, and the Tel Marum closure, PR 2229). T3, the traverse itself, moves this pin and takes its own epoch.
// Epoch 8, fingerprint 3898997058: the content pin strips a mission's display-only lines (GH-2236): `dispatch`, `aftermath`, `hostages_place`
// and `briefing_video` join `MISSION_TEXT_KEYS` in tools/src/sim_epoch.test.ts, so a copy-only rewrite of one no longer moves the record. No
// code in packages/sim reads any of the four, and no data, pin, `tuning.ts` export or snapshot row changed: every world plays byte for byte as
// before, so only the fingerprint follows the narrower pin (2506141809 -> 3898997058, on top of the turret pin above) and the epoch stays at 8 (one bump per promotion, the lead, 14 Dec).
// Epoch 9, fingerprint 1549154604: GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2, the lead's accepted drift). A plain group order that mixes vehicles and infantry seats its first
// infantry rank two rows behind the last vehicle rank, not one. It moved the golden pins whose world issues such an order: the flat hash (1258746094 to 1814294766), the relief hash
// (1483138559 to 1991697919), SETUP_WORLD_PIN (3355883270 to 1879947014) and the snapshot witness's tick-500 read (636250187 to 2028762725); ECONOMY_PIN and FORMATION_WORLD_PIN did not
// move, and no `tuning.ts` export, snapshot row or data file moved. A deliberate change to what a recorded order does, so a save made under epoch 8 would resume into a different game:
// the epoch moves, as at epoch 7. It takes the epoch after the one the last promotion shipped (8); if another sim change lands on 9 first, whichever lands second recomputes
// the fingerprint under 9 with a line here, and does not bump again.
// Epoch 9, fingerprint 2328121301: this PR merged dev's `TURRET_WORLD_PIN` (GH-1889 T2) into its pin list. The pin did not move under the gap of 2 (no turret world seats a mixed group), so the epoch stays 9
// and only the fingerprint follows the pin list (1549154604 -> 2328121301, 16 Dec).
// Epoch 9, fingerprint 3782599610: this PR merged dev's narrower content pin (GH-2236, the display-only mission lines) into its record. Neither moved a world, so the epoch stays 9
// and only the fingerprint follows (2328121301 -> 3782599610, 16 Dec).
// Epoch 10, fingerprint 2695671726: mission-declared explosive devices (GH-7 S1) ADDED `DEVICE_WORLD_PIN` and appended nine sim snapshot rows (`deviceTypes`, config;
// `dvAlive`, `dvX`, `dvY`, `dvType`, `dvOwner`, `dvCount`, `dvRng` and `devLive`, state), so, as at epochs 2 to 5, the snapshot schema digest already refuses every
// older save and the epoch moves with it. No existing pin moved (the device block of hash() folds only once a device is placed, and the component roll's new
// draw-source parameter is byte-identical for its three callers: the golden pins are the proof), and no `tuning.ts` export or data file changed. Epoch 9 is the
// one v0.139.0 shipped, so this takes 10.
// Epoch 10, fingerprint 3246690068: the device contact ladder (GH-7 S2) added five `tuning.ts` exports (`K_DEVICE`, `DEVICE_EYE_RANGE`, `DEVICE_EYE_RANGE_SQ`,
// `DEVICE_SEARCH_RANGE_SQ`, `DEVICE_HALT_RANGE_SQ`), appended two sim snapshot rows (`dvContact`, `dvContactState`) and moved `DEVICE_WORLD_PIN` (the contact
// columns folded, and the world's searcher) and the snapshot witness's tick-500 read (the rows). No golden pin moved. It lands in the same promotion as S1, which
// already took epoch 10, so the epoch stays 10 and only the fingerprint follows (one bump per promotion).
// Epoch 10, fingerprint 3429183290: the defuse order (GH-7 S3) added two `tuning.ts` exports (`DEFUSE_SECONDS`, `DEFUSE_RANGE_SQ`), a `Command` kind, appended
// two sim snapshot rows (`defuseOrder`, `defuseTicks`) and moved `DEVICE_WORLD_PIN` (the defuse columns folded, and the world's third device defused) and the
// snapshot witness's tick-500 read (the rows). No golden pin moved. Same promotion as S1 and S2, so the epoch stays 10 and only the fingerprint follows.
// Epoch 10, fingerprint 4031895790: device data (GH-7 S4) added `data/devices.json` (one type, `roadside_charge`) to the content the fingerprint folds
// (`SIM_CONTENT_DIRS`), so a device-tuning edit cannot pass this gate silently, and gave `yahalom_squad` the `defuse` ability (the lead's D1). That
// edit changes play only where a device is placed (`canDefuse` is read by the device search and the defuse order alone, both behind `devLive`), and
// no shipped mission places one yet; no pin, `tuning.ts` export or snapshot row moved. The epoch still moves for it, as the design asks, but epoch 10
// is S1's and has not shipped (main is on 9), so this lands inside that bump: one bump per promotion. If a promotion ships 10 before this merges,
// this takes 11 instead, with a line here.
// Epoch 10, fingerprint 760696021 on its own branch, before the device rows above were merged in: the officer columns (GH-298, officers build plan GH-2796 S3; the lead's D1: one bump, here, for every
// sim row of the officer work). Sixteen sim snapshot rows are appended at once (fourteen per-unit state columns, the `officerLive` latch and
// S4's `firstEngager` scratch), so the snapshot schema digest refuses every older save, as at epochs 2 to 5, and the epoch moves with it
// (main shipped 9 in v0.139.0). It ADDED `OFFICER_WORLD_PIN` and one `tuning.ts` export (`SUPP_DECAY_LAMBDA_TICK`, 492), and moved no
// existing pin: every officer read and the hash fold are behind `officerLive`, which no shipped world sets, so every golden pin and every
// mission replay reads as on dev. The two old-mission-save fixtures were re-made at this build. S4 to S7 add no sim row and take no epoch of
// their own; if another sim change lands on 10 first, whichever lands second recomputes the fingerprint under 10 with a line here.
// Epoch 10, fingerprint 3010710323: Ronen's fire distribution (GH-298 S4, GH-2836). `OFFICER_WORLD_PIN` moved (634873218 -> 1539966452):
// its world gains two gun tanks under Ronen and two enemy hulks, and the higher-id tank now leaves the nearer hulk to the lower id. No
// snapshot row (S3 declared `firstEngager`), `tuning.ts` export or data file moved, and every new read is behind `officerLive`, which no
// shipped world sets, so every golden pin and every mission save resumes as before: the epoch stays 10 and only the fingerprint follows the pin.
// Epoch 10, fingerprint 3579877553: Maya's and Dalia's orders (GH-298 S5, GH-2837). `OFFICER_WORLD_PIN` moved (1539966452 -> 1406790861):
// its Maya and Dalia carry their staged orders and the run gives a rally, an assault and a dig-in. Three new command kinds, each refused in
// every versus room, and an `orderRefused` event; no snapshot row (S3 declared every column the orders write), no `tuning.ts` export and
// no data file moved, the snapshot format pin held, and every new read is behind `officerLive`: the epoch stays 10, the fingerprint follows.
// Epoch 10, fingerprint 2873372013: the officers (GH-298 S3 to S5) merged onto the explosive devices (GH-7 S1 to S4). The fingerprint folds both
// new pins, every `tuning.ts` export and `data/devices.json`; neither side's number holds alone. The officer rows follow the device rows, so the
// snapshot witness's tick-500 read moved and the two old-mission saves were re-made. No pin moved: `OFFICER_WORLD_PIN` and `DEVICE_WORLD_PIN` read
// as on their own branches, so neither block reaches the other's world. Same promotion, so the epoch stays 10.
// Epoch 10, fingerprint 2737678948: the officer runtime world (GH-298, officers S7) ADDED `OFFICER_RUNTIME_DIGEST_PIN` and moved none, and no sim snapshot
// row, `tuning.ts` export or data changed: every world plays byte for byte as before, so, as with `TURRET_WORLD_PIN` at epoch 8, the epoch stays 10
// and only the fingerprint follows the pin list (2873372013 -> 2737678948; 2104126534 on its own branch, before S4, S5 and the devices). The runtime's new row, `officerIds`, belongs to a runtime with an officer in its slot, which no saved mission has.
// Epoch 10, fingerprint 1608482226: observed indirect fire and the priority call (GH-298 S6, GH-2840). `OFFICER_WORLD_PIN` moved (1406790861 ->
// 1920941908): its world gains the fires officer, a mortar and its target, and one call lands. `tuning.ts` gains `FS_PRIORITY_CALL`, its row in
// `FIRE_SUPPORT` and the call's cooldown and free count; no existing value moved. No sim snapshot row: the two runtime rows belong to a runtime
// with an officer in its slot, which no saved mission has. The observer read is behind `officerLive`: the epoch stays 10.
// Epoch 10, fingerprint 1014928180: S6 on S7 as S7 landed, with the explosive devices in the tree (GH-7 S1 to S4). `OFFICER_WORLD_PIN` as S6 left it and
// `DEVICE_WORLD_PIN` as GH-7 left it: nothing moved, and the number is only the larger pin list.
// Epoch 10, fingerprint 2748736289: the pilot (GH-7 S6, GH-2829), on the officers and devices above. `beit_sahwan_4_subterranean` places three
// `roadside_charge` devices on the east haul road (two tagged with tags Beit Sahwan I marks, so a thorough recon pre-reveals them; one untagged at
// the pit gate), so the mission plays differently and a save made before it would resume into other play: the epoch moves for it, as the design asks
// (§8). Epoch 10 has not shipped (main is on 9), so this lands inside that bump (one bump per promotion); if a promotion ships 10
// before this merges, this takes 11 instead, with a line here. The fingerprint follows the content (2485597119 on its own branch, before the officer
// work; 1897836148 before officers S6 and S7; 1014928180 -> 2748736289 on the merged tree).
// Epoch 10, fingerprint 3096665166: a new pin, SPLASH_WOUNDED_PIN (GH-2973), the replay where a round's splash lands on men who can be
// wounded, which no golden reached. A pin ADDED, none moved, and no sim code, `tuning.ts` export or data file changed: every world plays
// as before, so the epoch stays 10 and only the fingerprint follows the pin list.
// Epoch 10, fingerprint 3193936976: GH-2973 (SPLASH_WOUNDED_PIN, 3096665166 on its own branch) merged onto dev 586b5549c, with the officer runtime and the priority call: only the pin list is larger.
// Epoch 9, fingerprint 3179052858: GH-10 S1 adds the `repair` block (`component_s` 30, `hp_per_s` 0.01, `hp_cap` 0.85) to `demo_squad` and `dozer_d9`,
// data only. The sim reads none of it until S2 (the repair order), so no world plays differently, and no pin, `tuning.ts` export or snapshot row moved;
// the fingerprint follows the content (3782599610 -> 3179052858, 20 Dec) and the epoch stays 9.
// Epoch 10, fingerprint 2257251285: the ordered repair (GH-10 S2) ADDED `REPAIR_WORLD_PIN`, nine `tuning.ts` exports (`REPAIR_GAP`,
// `REPAIR_FLANK_CLEAR`, `REPAIR_FIELD_FIX_RATE` and the five `REPAIR_STEP_*`) and the `repair` command kind, and appended five sim snapshot rows
// (`repairTarget`, `repairBy`, `repairStep`, `repairTicks`, `repairLive`), so, as at epochs 2 to 5, the snapshot schema digest refuses every older
// save and the epoch moves with it. No existing pin moved: the fold is behind `repairLive`, set only by an accepted `repair` order, which no shipped
// mission, plan or versus room sends (the wire refuses the kind until a versus probe). It takes the epoch after the one the last promotion shipped (9).
// Epoch 10, fingerprint 809223678: GH-2951 (the lead's ruling, 22 Dec) gives the repair reach a clear tile line and puts the GH-706 crew
// assist under the same line, so an engineer no longer speeds a stuck hull's field fix through a wall. A repairer in place, and one given
// a repair order, now has its goal where it stands, which moved `REPAIR_WORLD_PIN` (534926874 -> 3211165037); no other pin, tuning export,
// content value or snapshot row moved, so the fingerprint follows that one pin (2257251285 -> 809223678). The assist change is shipped
// play, but main ships epoch 9 and S2's bump to 10 is unshipped: every save from before this change is already refused, so the epoch stays
// 10 (one bump per promotion, the lead, 14 Dec).
// Epoch 10, fingerprint 2128906349: GH-10 (the ordered repair, S1 to S4) merged onto the GH-7 devices, the GH-298 officers and SPLASH_WOUNDED_PIN: the pin list is larger, and the repair rows follow the officer rows in the snapshot schema.
// Epoch 11, fingerprint 3708371372: weapon magazines (GH-3016, GH-57 S2) ADDED `MAGAZINE_WORLD_PIN` and appended two sim snapshot rows
// (`storesLeft`, `storesLive`), so, as at epochs 2 to 5 and 10, the snapshot schema digest refuses every older save and the epoch moves with it.
// No existing pin, `tuning.ts` export or data value moved: the fold is behind `storesLive`, which no shipped type sets, so every golden pin and
// both old-mission saves' hashes read as before. It takes 11 because it lands after the promotion that ships 10 (one bump per promotion);
// if it ever lands before that promotion, it belongs to 10 instead. (2325563367 before GH-2829's devices in Beit Sahwan IV; 2748736289 is dev's.)
// Epoch 10, fingerprint 3193936976: a new pin, SPLASH_WOUNDED_PIN (GH-2973), the replay where a round's splash lands on men who can be
// wounded, which no golden reached. A pin ADDED, none moved, and no sim code, `tuning.ts` export or data file changed: every world plays
// as before, so the epoch stays 10 and only the fingerprint follows the pin list (2748736289 -> 3193936976).
// Epoch 11, fingerprint 625019099: men a round wounds survive that same round (GH-2946, the lead's ruling of 22 Dec: the device rule of GH-2935 applies to
// every round). A direct hit's splash, a kamikaze's and a whole salvo of bomblets (one salvo is one round) read `count` before the direct damage
// or the first bomblet, so the bodies they drop are no longer inside their own blast. That changes what a mission plays out to, so a save made at
// epoch 10 is refused. It MOVED `SPLASH_WOUNDED_PIN` (653253902 -> 1730017319) and no other pin; the snapshot rows are unchanged.
// Epoch 11, fingerprint 625019099 (unchanged): a civilian a blast puts down IN PLACE survives the rest of that same blast (GH-2975, the lead's ruling of
// 22 Dec, as the GH-2946 rule for men dropped as new bodies). A man downed in place keeps his id, which GH-2946's count bound cannot spare, so a kamikaze's,
// a device's, a called strike's, a bomblet salvo's and an ordinary shell's later splash passes now skip whoever a `woundedDown` event of that round names (a
// bare splash, `debugSplash` and a placed charge, skip whoever its own pass puts down): a rider the bail-out of the carrier the round destroyed put down, or a
// civilian an earlier bomblet did. No golden pin, `tuning.ts` export, snapshot row or data file moved (the new
// reads use no state of their own), and THIS GATE CANNOT SEE THE CHANGE: the fingerprint folds the golden pins, `tuning.ts` and the shipped content, none of
// which read `sim.ts`, so a green epoch test says nothing about it. It changes what a mission with civilians plays out to, so it shares epoch 11 with GH-2946
// (one bump per promotion, the lead).
// Epoch 11, fingerprint 2748736289 (unchanged): refuse entry to a held house (GH-3057, the lead's ruling of 22 Dec 2026, design GH-3032 rule A). A man at the
// door of a house in which a living man of the other side is seated no longer walks in: `stepGarrison` drops his goal (or sends a spread order's man to the
// nearest open house in reach). No golden pin, `tuning.ts` export, data file or snapshot row moved, so the fingerprint stays; but an old save with a man
// walking to an enemy-held house would resume into different play, so the epoch moves, as at epoch 7. THE EPOCH 11 CHANGE IS ONE (one bump per
// promotion): where this merges with PR 3042, PR 3030, GH-2978 or GH-2990, keep a single `epoch: 11`, keep the fingerprint of whichever merged tree this lands on,
// and keep every history line above this one (epochs 1 to 10).
// Epoch 11, fingerprint 3177059086: the player's breach (GH-3031 S1) ADDED `BREACH_WORLD_PIN` and one `tuning.ts` export (`BREACH_SECONDS`), and appended three
// sim snapshot rows (`demoMode` and `breachLive`, state; `breachOpen`, config). The state rows are encoded on every world, so the snapshot schema digest moves and
// refuses every epoch-10 save as `older_version`, and epoch 10 ships with the promotion before this lands: the epoch moves to 11. No existing pin moved: a world
// takes the order only when built with the `breach` option, which no shipped world, room or other golden world sets, and every new read is behind `breachLive`.
// The two old mission saves were re-made and read the epoch-10 pair's hashes.
// Epoch 10, fingerprint 22373566: surrender and prisoners B1 (GH-2813, part of GH-18; the engine, switched off). It ADDED five `tuning.ts` exports
// (SURRENDER_REACH_SQ, SURRENDER_RALLY_REACH_SQ, SURRENDER_QUIET_TICKS, PRISONER_GUARD_REACH_SQ, PRISONER_PROCESS_TICKS) and appended seven sim snapshot
// rows (prisoner, rearSent, prisonerBy, prisonerGuard, lastHostileTick, surrenderExempt, surrenderLive), so, as at epochs 2 to 5, the snapshot schema
// digest already refuses every older save and the epoch moves with it. No golden pin moved and none was added: the fold is behind `surrenderLive`, which
// only `Sim.enableSurrender()` sets and nothing calls yet, so every world plays byte for byte as before. It takes the epoch after the one the last
// promotion shipped (9); B2, which switches surrender on in the campaign, shares it if it lands before the next promotion.
// Epoch 10, fingerprint 543853538: surrender and prisoners B2 (GH-2814, part of GH-18) switches surrender on in the campaign. Every campaign
// mission starts with `MissionContext.surrender` (its runtime calls `enableSurrender()`); versus, free play's works runtime and the perf
// tools never set it. It ADDED two `tuning.ts` exports (CONDUCT_GAIN_PRISONER, CONDUCT_KILL_PRISONER), appended `prisoners.taken` to every
// campaign mission's `ledger.produces` but the tutorial's (empty, so it pays nothing), and gave the runtime one `when: 'surrender'` row
// (`aimedAtPrisoner`), carried only by a surrender runtime. No golden pin moved (no pin world sets the flag). Shipped missions play
// differently (a broken enemy now gives himself up), so a save made before it must be refused: it is, by B1's epoch 10, which this slice
// shares because the two promote together (the manager, 21 Dec); B1's never-shipped old-save pair is re-made at B2. The fingerprint
// follows the new exports and the content (22373566 -> 543853538).
// Epoch 10, fingerprint 1932534815: runs and the anchor seal (GH-73 B1, sited fortification). It appended seven sim snapshot `state` rows (the run
// columns `siteDir`, `siteLen`, `siteCursor`, the `runLive` flag, the seal anchors `sealAnchorTile` and their two counts) and three scratch rows, encoded by
// every world, so the snapshot schema digest refuses every older save and the epoch moves with it, as at epochs 2 to 5; epoch 9 shipped in the last
// promotion. Two `tuning.ts` exports were added (`MAX_RUN_TILES` 12, `MAX_SEAL_ANCHORS` 64), so the fingerprint follows (3782599610 -> 1932534815). No golden
// pin moved: the run block folds behind `runLive`, which no shipped world sets (no mission lists a run type until B3).
// Epoch 10, fingerprint 2449547802: the first barrier works (GH-73 B3). `data/structures.json` gives `sandbag_wall`, `hesco` and `t_wall` a
// run `buildable` and a `barrier.resist` (sandbags small_arms 0; HESCO small_arms 0, hmg 0, he 0.5; T-wall small_arms 0, hmg 0) and
// `sandbag_post` a single-work `buildable`, and eight missions offer them in `field_works`. The resist changes what fire does to every
// authored H, T and g tile, so a save under epoch 9 would resume into a different game; epoch 10 (B1) has not shipped and already refuses
// it, so the epoch stays 10 and only the fingerprint follows (1932534815 -> 2449547802). If a promotion ships epoch 10 before this merges,
// this takes 11 instead. No golden pin moved (no pinned world fires on a barrier tile or lists a barrier work). The same slice refuses a new
// work with a tile inside a zone the mission's ROE flags (`protected_zone`), footprint works included, in every mission that offers works,
// and names the anchor kind a seal would cut; neither adds state. The eight opted-in missions register three more structure types, so a
// save made in one of them on an earlier epoch-10 build is refused as `world_mismatch`.
// Epoch 10, fingerprint 2352496159: GH-73 B4 merges B0 (GH-66 S2: four structure types appended to data/structures.json, the concertina wire,
// the earth berm, the rubble barricade and the Jersey barrier, after every shipped type so no type index moves; on its own B0 kept
// epoch 9 and moved only the fingerprint, 3782599610 -> 3741799877). Epoch 10 is unshipped, no mission registers the four yet,
// and no golden pin moved, so the epoch stays 10 and the fingerprint follows (2449547802 -> 2352496159).
// Epoch 10, fingerprint 4237957118: the later barrier works (GH-73 B4). `data/structures.json` gives `concertina_wire`, `earth_berm` and
// `jersey_barrier` a run `buildable` (the berm `blade_only`: a blade unit alone takes the order or joins the site), and the eight B3 missions
// offer wire and Jersey in `field_works`; the berm is offered nowhere. Epoch 10 is unshipped, no snapshot row or `tuning.ts` export moved
// and no golden pin moved (no pinned world lists a run type), so the epoch stays 10 and the fingerprint follows (2352496159 -> 4237957118).
// The eight missions register two more structure types, so a save made in one of them on an earlier epoch-10 build is refused as
// `world_mismatch`, as at B3.
// Epoch 10, fingerprint 2581363831: the foot cost (GH-73 B5, GH-66 S4). `data/structures.json` makes `concertina_wire` a wheeled barrier
// with `foot_cost` 30 (it was `blocks: "all"`) and gives `earth_berm` `foot_cost` 10; the sim gains the per-tile column, the foot fields'
// cost term and corner rule, and the matched slowdown, and appends two snapshot rows (`footCost`, `footCostLive`). Epoch 10 is unshipped
// (dev and main are at 9), no `tuning.ts` export and no golden pin moved (no pinned world stakes a costed barrier, and the column folds
// only behind `footCostLive`), so the epoch stays 10 and the fingerprint follows (4237957118 -> 2581363831). The new rows refuse a save
// made on an earlier epoch-10 build as `older_version`; the old-mission-saves pair is re-made with identical hashes.
// Epoch 10, fingerprint 725966775: the concertina wire rework (GH-2854, the lead's ruling of 22 Dec). `data/structures.json` gives
// `concertina_wire` the presentation key `wall_tone` (`gunmetal.0`); the fingerprint folds the whole file, so it moves. No snapshot row,
// `tuning.ts` export or golden pin moved and the sim reads nothing new, so the epoch stays 10 and the fingerprint follows
// (2581363831 -> 725966775).
// Epoch 11, fingerprint 1507442234: a vehicle drives round a parked hull that covers its goal and never ghosts into it (GH-2962).
// `tuning.ts` gains `SEP_PASS_TICKS` and the snapshot schema one scratch row (`sepGoalCap`); no golden pin moved, but a recorded move order near a parked hull now plays
// differently, so an epoch-10 save is refused (as for GH-1360 S5b).
// Epoch 11, fingerprint 255267487: a vehicle inside a standing hull may not begin a stop of the sim's own making until it is clear (GH-2990,
// the pass-through rule), merged onto GH-2962's drive-round. `tuning.ts` gains `SEP_INSIDE_MIN` and the five `SEP_THRU_*` values, and four
// snapshot `state` rows are appended (`sepThru`, `sepThruLive`, `sepThruX`, `sepThruY`): the snapshot witness's tick-500 read moved and the two
// old-mission saves were re-made. No golden pin moved (the columns join the hash only once a stop has been refused, which no pinned world
// does), but a recorded order that ends or halts inside a standing hull now plays differently. Same promotion as GH-2962, so the epoch stays 11.
// Epoch 11, fingerprint 2771666666: Save epoch 11, closed once on the joined tree (the rehearsal of 25 Dec 2026 on dev a7046a608: GH-3008's landing table with PR 3075, GH-3158, GH-3113 and GH-3126; the officers are not in it). 34 snapshot rows are appended (surrender and prisoners, the passing rule, repair, magazines and resupply, the breach, field works) and the runtime gains the surrender row kind, so an older mission save is refused once. The witness bytes pin, the one old-save pair, the runtime digest and the fingerprint are read here, each once; the credit ladder stands at 11269 (the old sum +42 over dev, GH-3158 -40, GH-3113 +40 on the sum).
// Epoch 11, fingerprint 327607096: Beit Sahwan's points race (GH-2981, the lead's ruling of 26 Dec 2026), joined to the closed epoch-11 tree.
// `data/versus/modes/beit_sahwan_outskirts.json` moves its two declared west grounds (west_a (12,14) -> (12,16), west_b (12,28) -> (12,29)). Only a
// versus points room on that map reads them; no mission does, a versus room keeps no mid-mission save, and no pin, snapshot row or `tuning.ts`
// export moved: the epoch stays 11 and the fingerprint follows the file (2771666666 -> 327607096; on dev a7046a608 alone the same move read
// 2748736289 -> 1873924556).
// Epoch 11, fingerprint 327607096: GH-2978 (a chase to a target with no route, the lead's ruling of 22 Dec 2026), joined to the closed epoch-11 tree on 26 Dec 2026. A unit ordered to attack a target its own ground does not reach drives to the nearest tile it can reach and holds there, where it used to drive at the target and grind on the wall with its leg live. No golden pin, tuning.ts export or content file moved, so the fingerprint stays; a shipped mission plays differently (bir_tarsha_4_clearance: every seed still won, with the same stars, and its times move by seconds) and four scratch snapshot rows move the schema digest, so a save made before it is refused either way and the change belongs inside epoch 11.
// Epoch 11, fingerprint 2813741104: GH-2981, Milh Flats (the manager's ruling of 26 Dec 2026: both sizes in one change), joined to the closed epoch-11 tree on 26 Dec 2026. data/maps/milh_flats.json moves its two tell zones off the rock (tell_nw [6,6,10,10] -> [8,8,9,9], tell_se [32,32,10,10] -> [31,31,9,9]) and data/maps/milh_flats_l.json, generated from it, follows ([17,17,10,10] -> [20,20,9,9], [69,69,10,10] -> [67,67,9,9]). Only a versus points room on those two maps reads the zones; no mission plays either map, a versus room keeps no mid-mission save, and no pin, snapshot row or tuning.ts export moved: the epoch stays 11 and the fingerprint follows the two files.
// Epoch 11, fingerprint 747294806: the player's breach, slices 1 to 4 (GH-3031), joined to the epoch-11 tree with GH-2978 and GH-2981's Milh Flats in it. One content line moves the
// fingerprint: the demo squad's breach clock is 7 seconds (the lead's ruling of 23 Dec 2026), authored as `breach_time_s` in
// `data/units/kdf/demo_squad.json`; the Breach Team authors none and keeps `BREACH_SECONDS`, 5. No golden pin, snapshot row or `tuning.ts` export moved
// (the witness bytes pin and the old-save pair read as before the join), and the field is read only by a unit on a breach (`breachLive`), which no
// shipped mission or room can order: no world plays differently, so the epoch stays 11 and the fingerprint follows the data (2813741104 -> 747294806;
// 327607096 -> 2449376548 on the same tree before Milh Flats joined, and 2823845051 on the breach's own branch, before the epoch-11 joins).
// Epoch 11, fingerprint 1930957537: the skirmish swap table (GH-3349, slice S1 of GH-3345). One content file joins the fingerprint:
// `data/computer/swaps.json`, the eight pairs in which a Store special takes a standard unit's place in an offline match against the
// computer that has no camp. No golden pin, snapshot row or `tuning.ts` export moved, and no sim code changed. The table is read by the
// app alone (`offline-swaps.ts`), and only for a config whose seat carries `swaps`, which `validateConfig` refuses in every room and which
// no shipped caller writes yet; a mission never reads it. No world a save can be made in plays differently, so the epoch stays 11 and
// the fingerprint follows the data (747294806 -> 1930957537, the same figure on the slice's own branch and on dev of 30 Dec 2026).
// Epoch 12, fingerprint 3835211000: Save epoch 12, closed once on the joined tree of 30 Dec 2026. Play changes for a save an earlier build made: a repair order holds a demolisher (GH-3290); a Shift move waits behind a defuse, a charge, a demolition or a breach (GH-3289, GH-3306); an order to go inside or aboard ends the old job (GH-3320), and one to a carrier ends the one to a house (GH-3331); a hull sent where a knocked-out hull stands gets past it (GH-3322); an aircraft down on its formation's call is released (GH-2415, GH-3254); First Light has wire outside its wall (GH-3271, data/missions/beit_sahwan_breach.json). Seven snapshot rows are appended, three for the restock (GH-3282) and four for the sortie (GH-3261), and one runtime row, tunnelsSeen (GH-3374), so an older mid-mission save is refused. Three golden pins are ADDED and none moved: WING_WORLD_PIN, the replay with a fixed-wing type in it (GH-3260), SORTIE_WORLD_PIN (GH-3261) and RESTOCK_WORLD_PIN (GH-3282). tuning.ts gains AIR_WANT_EGRESS, AIR_WANT_REARM and AIR_WANT_REARM_ORDERED. No shipped unit flies fixed-wing, has a sortie or restocks yet.
// Epoch 12, fingerprint 204590865: all twelve Sarim units on the versus camp menu (GH-3051, the lead's ruling of 22 Dec 2026). The Sarim camp menu file
// gains six ids at its end and the three Sarim pick files are redrawn on it. A versus room, the offline skirmish and the store's list read those
// files; no mission does, and a changed data digest refuses no save. No golden pin, snapshot row or `tuning.ts` export moved: the epoch stays 12
// and the fingerprint follows the data (3835211000 -> 204590865).
// Epoch 12, fingerprint 647792280: GH-3293: teams on foot have bodies
// Epoch 12, fingerprint 738239267: GH-3187: the walls of Tel Marum I and III sweep in curves (the lead's ruling of 30 Dec 2026), joined to dev with GH-3293. tel_marum_1.json opens 26 rock tiles and tel_marum_3.json changes 142 tiles between rock, open ground, road and grove, with the heights beside them; no marker, zone, start or placement moved and no sim code changed. A mission on either map plays on other ground, so a save of one made on an earlier build does not fit it.
// Epoch 12, fingerprint 738239267: GH-3341: a knocked-out vehicle is a parked one to the units behind it, whatever it was ordered to do. No golden pin, snapshot row or tuning export moved, and no content file changed: the epoch stays 12 and the fingerprint is unmoved
// Epoch 12, fingerprint 1267915231: the field-build budget (GH-2779), joined to dev with GH-3341. A side's group orders build at most half of FIELD_BUILD_BUDGET_CELLS (524,288 cells) of slot fields a tick; a member past it walks toward the order's point and gets its own field on a later tick. FIELD_BUDGET_WORLD_PIN and the tuning export are ADDED and no golden pin moved. Nine snapshot rows are appended, so the schema digest refuses a save an earlier build made; epoch 12 has not been released (v0.142.1 records 11), so the epoch stays 12, as it did for GH-2978's rows at 11. No scripted mission reaches the budget: all 82 mission worlds play as on dev, hash for hash.
// Epoch 12, fingerprint 1267915231: an order of one unit is spread over ticks too, and the legs of one patrol pass share their search for a free tile (GH-3484), on dev with GH-2779. Past its side's half of the field-build budget a unit with an order of its own stands until its path is built. No golden pin, snapshot row, tuning value or content file moved, so the fingerprint is unmoved; epoch 12 has not been released (v0.142.1 records 11), so the epoch stays 12. No scripted mission reaches the budget: all 82 mission worlds play as on dev, hash for hash.
// Epoch 12, fingerprint 1267915231: an engineer team on foot sent to the ground beside a wall is not stopped short by a vehicle on the spot, and goes on until it is in reach of that building (GH-3494), on dev with GH-3484. A squad there still stops it. No golden pin, snapshot row, tuning export or content file moved, so the fingerprint is unmoved; epoch 12 has not been released (v0.142.1 records 11), so the epoch stays 12. Small readings move in the scripted plans of Qarn Hadid II and III, Wadi Halam V, Jurf Nadi IV and Mina Sahil I; every win and all credits hold. Qarn Hadid II's plan drops the second order GH-3293 had added.
// Epoch 13, fingerprint 3128467354: the campaign story's mission text (GH-2176 step 3, the lead's copy of 15 Dec) and the fifteen corrected lines (GH-2230, the lead's copy of 23 Dec). In the four Mina Sahil missions 45 lines change speaker to gal, 6 radio lines are new, and jurf_nadi_1_recon's trigger jn1_gather_north fires at 10 s, not 2 s, so the north families start walking 8 s later. Epoch 12 shipped with v0.144.0 and the timer is play, so a save made before it is refused: epoch 13. No golden pin, tuning export or snapshot row moved.
// Epoch 13, fingerprint 1426649470: the tutorial's first contact is on a timer (GH-1408). `beit_sahwan_0_tutorial`'s trigger `contact_east` fires at
// `timer_s` 15, not when a unit enters `z_field`, so a first order in another direction no longer strands step 4. One play field, in the tutorial
// alone; no golden pin, `tuning.ts` export or snapshot row moved (3128467354 -> 1426649470). Epoch 13 opened after the last release, with the
// mission text above, so the epoch stays 13 and only the fingerprint follows (one bump per promotion).
// Epoch 13, fingerprint 3476033720: medic teams (GH-3508). The medics of `mina_sahil_4_clearance` and `umm_zeitoun_1_recon` start beside their
// squads (the `at` of one placement each), and one ridge tile comes off `jebel_matar` (25,47), beside Ein Qasab II's start. Data only for a
// mission; the extra medic of a match against the computer is set up by the app and no mission reads it. No golden pin, `tuning.ts` export or
// snapshot row moved (1426649470 -> 3476033720), and epoch 13 has not been released, so the epoch stays 13.
// Epoch 13, fingerprint 3476033720: a unit built at a camp takes the exit if nobody stands there, else the nearest clear place beside it (GH-3294), where every build used to appear on the one exit tile. Missions with a camp play differently. No golden pin, snapshot row, tuning export or content file moved, so the fingerprint is unmoved; epoch 13 has not been released, so the epoch stays.
// Epoch 13, fingerprint 466367768: a unit that stops on its way drops the tile it was going to, so the next unit sent there no longer stops far behind it as if behind the head of a queue (GH-3451). REPAIR_WORLD_PIN moves 3211165037 -> 4033117549: the stuck vehicle its crew puts right has its goal where it stands. No snapshot row, tuning export or content file moved; epoch 13 has not been released, so the epoch stays.
// Epoch 13, fingerprint 466367768: squads leaving a vehicle, an aircraft on the ground or a building each take the spot they used to take if nobody stands there, else the nearest clear place beside it (GH-3295), by the rule GH-3294 uses at a camp. Units coming up a tunnel still share one spot. No golden pin, snapshot row, tuning export or content file moved, so the fingerprint is unmoved; epoch 13 has not been released, so the epoch stays.
// Epoch 13, fingerprint 3913832263: a side that has lost on the aircraft-only rule stays lost (GH-3316). Only an online match switches that rule on and no match crosses
// builds, so no mission save or recording plays differently and the epoch stays 13. The fingerprint moves (466367768 -> 3913832263) for a new golden pin alone,
// LONE_ORDER_WORLD_PIN 1426103233 (GH-3484's waiting lists, tests only). No old pin, snapshot row, tuning export or content file moved.
// Epoch 13, fingerprint 3515029774: guided missiles fly at 6 tiles a second (4 before), shoulder-fired rockets at 8 (6) and battery rockets at 7 (5), on both sides (GH-3507). A round in flight is saved with the ticks it has left and every mission with missiles plays differently. Bir Tarsha II may run 930 s (900 before). Three golden pins move for the speeds alone; epoch 13 has not been released, so the epoch stays.
export const SIM_EPOCH_RECORD = { epoch: 13, fingerprint: 3515029774 } as const;

export const SIM_EPOCH: number = SIM_EPOCH_RECORD.epoch;
