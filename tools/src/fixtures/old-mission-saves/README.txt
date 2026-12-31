e12.<mission>.json -- a suspended mission save (`SuspendedMission`, as a store holds it) made at the close of save epoch 12 (the
joined tree; sim epoch 12), with the hashes of the same run carried on unbroken for `after.ticks` more ticks on that build. `runtime_digest_shipped.test.ts` loads each with the current code,
requires it to restore (`restoreMission` ok), and requires the restored world to reach the same hashes: the proof that a
save made before the next change still loads and still plays the same. A save the current code refuses turns it red.

History. 2026-12-31 (epoch-close, epoch 12): an order of one unit is spread over ticks too, and the legs of one patrol pass share their search for a free tile (GH-3484), on dev with GH-2779. Past its side's half of the field-build budget a unit with an order of its own stands until its path is built. No golden pin, snapshot row, tuning value or content file moved, so the fingerprint is unmoved; epoch 12 has not been released (v0.142.1 records 11), so the epoch stays 12. No scripted mission reaches the budget: all 82 mission worlds play as on dev, hash for hash. The pair was retired and re-made as e12.<mission>.json with the build string "epoch-close e12: an order of one unit is spread over ticks too, and the legs of one patrol pass s"; beit_sahwan_2_foothold: hashes identical to the retired file; epoch 12 -> 12; wadi_halam_1_fords: hashes identical to the retired file; epoch 12 -> 12.
Before that: 2026-12-31 (epoch-close, epoch 12): the field-build budget (GH-2779), joined to dev with GH-3341. A side's group orders build at most half of FIELD_BUILD_BUDGET_CELLS (524,288 cells) of slot fields a tick; a member past it walks toward the order's point and gets its own field on a later tick. FIELD_BUDGET_WORLD_PIN and the tuning export are ADDED and no golden pin moved. Nine snapshot rows are appended, so the schema digest refuses a save an earlier build made; epoch 12 has not been released (v0.142.1 records 11), so the epoch stays 12, as it did for GH-2978's rows at 11. No scripted mission reaches the budget: all 82 mission worlds play as on dev, hash for hash. The pair was retired and re-made as e12.<mission>.json with the build string "epoch-close e12: the field-build budget (GH-2779), joined to dev with GH-3341. A side's group ord"; beit_sahwan_2_foothold: hashes identical to the retired file; epoch 12 -> 12; wadi_halam_1_fords: hashes identical to the retired file; epoch 12 -> 12.
Before that: 2026-12-31 (epoch-close, epoch 12): GH-3341: a knocked-out vehicle is a parked one to the units behind it, whatever it was ordered to do. No golden pin, snapshot row or tuning export moved, and no content file changed: the epoch stays 12 and the fingerprint is unmoved The pair was retired and re-made as e12.<mission>.json with the build string "epoch-close e12: GH-3341: a knocked-out vehicle is a parked one to the units behind it, whatever "; beit_sahwan_2_foothold: hashes identical to the retired file; epoch 12 -> 12; wadi_halam_1_fords: hashes identical to the retired file; epoch 12 -> 12.
Before that: 2026-12-31 (epoch-close, epoch 12): GH-3187: the walls of Tel Marum I and III sweep in curves (the lead's ruling of 30 Dec 2026), joined to dev with GH-3293. tel_marum_1.json opens 26 rock tiles and tel_marum_3.json changes 142 tiles between rock, open ground, road and grove, with the heights beside them; no marker, zone, start or placement moved and no sim code changed. A mission on either map plays on other ground, so a save of one made on an earlier build does not fit it. The pair was retired and re-made as e12.<mission>.json with the build string "epoch-close e12: GH-3187: the walls of Tel Marum I and III sweep in curves (the lead's ruling of "; beit_sahwan_2_foothold: hashes identical to the retired file; epoch 12 -> 12; wadi_halam_1_fords: hashes identical to the retired file; epoch 12 -> 12.
Before that: 2026-12-31 (epoch-close, epoch 12): GH-3293: teams on foot have bodies The pair was retired and re-made as e12.<mission>.json with the build string "epoch-close e12: GH-3293: teams on foot have bodies"; beit_sahwan_2_foothold: hashes identical to the retired file; epoch 12 -> 12; wadi_halam_1_fords: hashes identical to the retired file; epoch 12 -> 12.
Before that: 2026-12-30 (epoch-close, epoch 12): GH-3293: teams on foot have bodies The pair was retired and re-made as e12.<mission>.json with the build string "epoch-close e12: GH-3293: teams on foot have bodies"; beit_sahwan_2_foothold: hashes MOVED {"ticks":400,"sim":1955244922,"runtime":868847867} -> {"ticks":400,"sim":2904887087,"runtime":3112026110}; epoch 12 -> 12; wadi_halam_1_fords: hashes MOVED {"ticks":400,"sim":2972113750,"runtime":4259112444} -> {"ticks":400,"sim":1002185617,"runtime":4259112444}; epoch 12 -> 12.
Before that: 2026-12-30 (epoch-close, epoch 12): Save epoch 12, closed once on the joined tree of 30 Dec 2026. Play changes for a save an earlier build made: a repair order holds a demolisher (GH-3290); a Shift move waits behind a defuse, a charge, a demolition or a breach (GH-3289, GH-3306); an order to go inside or aboard ends the old job (GH-3320), and one to a carrier ends the one to a house (GH-3331); a hull sent where a knocked-out hull stands gets past it (GH-3322); an aircraft down on its formation's call is released (GH-2415, GH-3254); First Light has wire outside its wall (GH-3271, data/missions/beit_sahwan_breach.json). Seven snapshot rows are appended, three for the restock (GH-3282) and four for the sortie (GH-3261), and one runtime row, tunnelsSeen (GH-3374), so an older mid-mission save is refused. Three golden pins are ADDED and none moved: WING_WORLD_PIN, the replay with a fixed-wing type in it (GH-3260), SORTIE_WORLD_PIN (GH-3261) and RESTOCK_WORLD_PIN (GH-3282). tuning.ts gains AIR_WANT_EGRESS, AIR_WANT_REARM and AIR_WANT_REARM_ORDERED. No shipped unit flies fixed-wing, has a sortie or restocks yet. The pair was retired and re-made as e12.<mission>.json with the build string "epoch-close e12: Save epoch 12, closed once on the joined tree of 30 Dec 2026. Play changes for a"; beit_sahwan_2_foothold: hashes identical to the retired file; epoch 11 -> 12; wadi_halam_1_fords: hashes identical to the retired file; epoch 11 -> 12.
Before that: 2026-12-26 (epoch-close, epoch 11): GH-2981, Milh Flats (the manager's ruling of 26 Dec 2026: both sizes in one change), joined to the closed epoch-11 tree on 26 Dec 2026. data/maps/milh_flats.json moves its two tell zones off the rock (tell_nw [6,6,10,10] -> [8,8,9,9], tell_se [32,32,10,10] -> [31,31,9,9]) and data/maps/milh_flats_l.json, generated from it, follows ([17,17,10,10] -> [20,20,9,9], [69,69,10,10] -> [67,67,9,9]). Only a versus points room on those two maps reads the zones; no mission plays either map, a versus room keeps no mid-mission save, and no pin, snapshot row or tuning.ts export moved: the epoch stays 11 and the fingerprint follows the two files. The pair was retired and re-made as e11.<mission>.json with the build string "epoch-close e11: GH-2981, Milh Flats (the manager's ruling of 26 Dec 2026: both sizes in one chan"; beit_sahwan_2_foothold: hashes identical to the retired file; epoch 11 -> 11; wadi_halam_1_fords: hashes identical to the retired file; epoch 11 -> 11.
Before that: 2026-12-26 (epoch-close, epoch 11): GH-2978 (a chase to a target with no route, the lead's ruling of 22 Dec 2026), joined to the closed epoch-11 tree on 26 Dec 2026. A unit ordered to attack a target its own ground does not reach drives to the nearest tile it can reach and holds there, where it used to drive at the target and grind on the wall with its leg live. No golden pin, tuning.ts export or content file moved, so the fingerprint stays; a shipped mission plays differently (bir_tarsha_4_clearance: every seed still won, with the same stars, and its times move by seconds) and four scratch snapshot rows move the schema digest, so a save made before it is refused either way and the change belongs inside epoch 11. The pair was retired and re-made as e11.<mission>.json with the build string "epoch-close e11: GH-2978 (a chase to a target with no route, the lead's ruling of 22 Dec 2026), j"; beit_sahwan_2_foothold: hashes identical to the retired file; epoch 11 -> 11; wadi_halam_1_fords: hashes identical to the retired file; epoch 11 -> 11.
Before that: 2026-12-25 (epoch-close, epoch 11): Save epoch 11, closed once on the joined tree (the rehearsal of 25 Dec 2026 on dev a7046a608: GH-3008's landing table with PR 3075, GH-3158, GH-3113 and GH-3126; the officers are not in it). 34 snapshot rows are appended (surrender and prisoners, the passing rule, repair, magazines and resupply, the breach, field works) and the runtime gains the surrender row kind, so an older mission save is refused once. The witness bytes pin, the one old-save pair, the runtime digest and the fingerprint are read here, each once; the credit ladder stands at 11269 (the old sum +42 over dev, GH-3158 -40, GH-3113 +40 on the sum). The pair was retired and re-made as e11.<mission>.json with the build string "epoch-close e11: Save epoch 11, closed once on the joined tree (the rehearsal of 25 Dec 2026 on d"; beit_sahwan_2_foothold: hashes identical to the retired file; epoch 10 -> 11; wadi_halam_1_fords: hashes identical to the retired file; epoch 10 -> 11.
A correction to the line above, after sim-guard's read (25 Dec 2026): the e11 pair's sim hashes are those of ONE of the eight retired pairs,
gh2814 (surrender B2): Beit Sahwan II 1257416312 at the save and 1955244922 after, Wadi Halam I 3694559279 and 2972113750. The other
seven retired pairs, and dev's gh298-gh7 pair, read 1432107847 / 3946593661 and 3751705699 / 4072788484. The runtime hashes are the same
in all of them (868847867 and 4259112444 after). So the sim hash of both missions DOES move against dev, and the move is GH-2814's: a
campaign mission enables surrender, which folds `surrenderLive` into the hash. That commit (04508508a) says no surrender event happens
in either run; this pair does not prove it. `pnpm epoch:close` compared the new pair with the first retired file only.
Before that: GH-3016 (weapon magazines) appended two sim snapshot rows (`storesLeft`, `storesLive`), which move the snapshot schema digest, so
the epoch moved to 11 and every epoch-10 save is refused as `older_version`. The gh298-gh7 pair was retired and re-made here with the build
string `GH-3016, weapon magazines`; both missions' `hashAtSave` and `after` hashes are byte for byte the retired pair's (no shipped weapon
has a magazine). The pair before it: the merge of GH-298 S5 (officers) and GH-7 S4 (devices), both on epoch 10: each branch had re-made the s5b pair with only its own
snapshot rows, so the merged schema refuses both pairs, and one pair replaces them, built `GH-298 S5 on GH-7 S4, officers and devices`. Both
missions' `hashAtSave` and `after` hashes are byte for byte those of BOTH retired pairs, so neither change moves the other in a shipped mission.
The officer pair before it: GH-298 S3 (officers build plan GH-2796, the officer columns) appended sixteen sim snapshot rows, which move the snapshot schema
digest, so the epoch moved to 10 and every epoch-9 save is refused as `older_version` (the lead's D1: one bump for every sim row of the
officer work). The s5b pair was retired and re-made here with the build string `GH-298 S3, officer columns`; both missions' `hashAtSave`
and `after` hashes are byte for byte the retired pair's (no shipped mission fields an officer, and every officer read is behind
`officerLive`).
The device pair before it: GH-7 S3 (the defuse order) appended two sim snapshot rows (`defuseOrder`, `defuseTicks`), which move the snapshot schema
digest, so every save S2's build wrote is refused as `older_version` although the epoch stays 10 (S1 to S3 land in one promotion). The
gh7-s2 pair was retired and re-made here with the build string `GH-7 S3, the defuse order`; both missions' `hashAtSave` and `after`
hashes are byte for byte the retired pair's (no shipped mission places a device), and each snapshot is 2,051 bytes larger raw (the two
capacity-long columns). The pair before it: GH-7 S2 (the device contact ladder) appended two sim snapshot rows (`dvContact`, `dvContactState`), which move the snapshot
schema digest, so every save S1's build wrote is refused as `older_version` although the epoch stays 10 (S1 and S2 land in one promotion). The
gh7-s1 pair was retired and re-made here with the build string `GH-7 S2, device contact ladder`; both missions' `hashAtSave` and `after`
hashes are byte for byte the retired pair's (no shipped mission places a device), and each save is 172 bytes larger raw (the new rows).
The pair before it: GH-7 S1 (explosive devices, the core) appended nine sim snapshot rows (`deviceTypes`, `dvAlive`, `dvX`, `dvY`, `dvType`, `dvOwner`,
`dvCount`, `dvRng`, `devLive`), which move the snapshot schema digest, so the epoch moved to 10 and every epoch-9 save is refused as
`older_version`. The s5b pair was retired and re-made here with the build string `GH-7 S1, explosive devices`; both missions' `hashAtSave` and
`after` hashes are byte for byte the retired pair's (no shipped mission places a device), and each save is 275 bytes larger raw (the new rows). The pair before it: GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2) moved no snapshot row but changes what a recorded plain group order does, so the epoch moved to 9
and every epoch-8 save is refused as `older_version`. The gh2206 pair was retired and re-made here with the build string `GH-1360 S5b,
vehicle-to-infantry gap`; both missions' `hashAtSave` and `after` hashes are byte for byte the retired pair's, because neither mission
issues a mixed vehicle-and-infantry group order in its first 2,800 ticks (the epoch moves for the worlds that do: the golden pins in
determinism.test.ts). The pair before it: GH-2206 (a fleeing civilian is no longer sent to a medic team's stretcher seat, which never takes him) moved no snapshot
row, pin or tuning export, but shipped missions play differently (Jurf Nadi II among them), so the epoch moved to 8 and every
epoch-7 save is refused as `older_version`. The gh1907 pair was retired and re-made here with the build string `GH-2206, civilian
stretcher fix`; both missions' `hashAtSave` and `after` hashes are byte for byte the retired pair's (neither mission puts a
fleeing resident beside a medic team in its first 2,800 ticks). Epoch 8 is shared with GH-1387 (PR 2090), which re-makes this pair
too: whichever lands second keeps the first's files if its own hashes agree, and says so here.
GH-1387 (PR 2090, the Tel Marum III purse trial) landed second on epoch 8. Its own pair (build string `GH-1387, Tel Marum III
purse trial`) matched this pair's `hashAtSave` and `after` hashes byte for byte and differed only in `record.build`, so it kept
these files and dropped its own.
The pair before that: GH-1907 (PR 1937: an enemy that was never ordered no longer cuts the neutral wall beside it, and an aircraft never does)
moved no snapshot row, but eleven playtest missions change outcome, so the epoch moved to 7 and every epoch-6 save is refused as
`older_version`. The gh1946-s1 pair was retired and re-made here with the build string `GH-1907, unordered-enemy breach fix`.
Wadi Halam I's `hashAtSave` and `after` hashes are byte for byte the retired pair's. Beit Sahwan II's SIM hashes moved
(`hashAtSave.sim` 639503800 -> 1432107847, `after.sim` 4081743422 -> 3946593661) while both its runtime digests held (2993030723
and 868847867): the mission's objective state is the same and the sim state is not, which is this fix reaching a unit of that
mission in its first 2,400 ticks. Attributed, not assumed: the same script at PR 1937's pre-merge head (7d6a9b111) reads the new
hashes, and at dev ade6d9998 (GH-1963's pivots included, without GH-1907) it reads the retired pair's, so GH-1907 alone moves them.
The pair before that: GH-1946 slice 1 (the rescue rejoin) moved no snapshot row but changes what a delivery does, so the epoch moved to 6 and every epoch-5
save is refused as `older_version` (a mission saved or paused before the change restarts). The gh1896 pair was retired and re-made here with
the build string `GH-1946 slice 1, rescue rejoin`; both missions' `hashAtSave` and `after` hashes are byte for byte the retired pair's (no
shipped mission delivers a squad man to an evac point in these runs). The pair before that: GH-1896 appended two sim snapshot rows (`airOnlyGrace`, `airOnlySince`), which move the snapshot schema digest, so the epoch moved to
5 and every epoch-4 save is refused as `older_version` (the same ruling as before: a mission saved or paused before the change restarts). The
gh66-s1 pair was retired and re-made here with the build string `GH-1896, aircraft-only end rule`; both missions' `hashAtSave` and `after`
hashes are byte for byte the retired pair's (no shipped mission switches the rule on). The pair before that, gh66-s1.<mission>.json, and the pair before this one, e6-merge.<mission>.json, was made on the E6 merge (PR 1652, sim epoch 3). GH-66 S1 appended
two sim snapshot rows (`barrierWheel`, `barrierLive`), which move the snapshot schema digest, so the epoch moved to 4 with it
and every epoch-3 save is refused as `older_version`: the same ruling the lead made for E1 and E6 (a mission saved or paused
before the change restarts instead of resuming). The pair was retired and re-made here with the build string `GH-66 S1,
barriers`. Both missions' `hashAtSave` and `after` hashes are byte for byte the retired pair's: the slice changes no shipped
mission's play, only the snapshot's size (+2,310 bytes raw: the column, 48 x 48, and the scalar). The first pair, dev-78e6cefbd.<mission>.json, was made at 78e6cefbd (PR 1639, the last dev commit before E8
pacing) under sim epoch 2. E6 bumped the epoch to 3 (its two sim snapshot rows `civFire` and `civFireLive` move the
snapshot schema digest, so the epoch moves with it), which refuses every epoch-2 save as `older_version`: the lead
accepted that on 20 Nov 2026 (a mission saved or paused before E6 restarts instead of resuming). So that pair was retired
in the E6 merge and this pair made in its place, by the script below with the build string `E6 merge, PR 1652`. Both
missions' `hashAtSave` and `after` hashes are byte for byte the retired pair's: E6 changes no shipped mission's play, only
the snapshot's size (+265 bytes raw, the two rows).

Made with this script, run with `npx tsx` from `tools/` of a worktree at the build named, as `<mission> 2400 <out.json> <build>`
(as a `.mts` file when it lives outside `tools/`: the top-level await needs ESM):

  import { writeFileSync } from 'node:fs';
  import { HARNESS_SEED, missionWorld } from './mission-harness';
  import { serializeSuspended, suspendMission } from '../../packages/app/src/mission-save';
  import { shippedContentDigest } from '../../packages/app/src/net/content-digest';
  const [id, ticksArg, out, build] = process.argv.slice(2);
  const AFTER = 400;
  const w = missionWorld(id, {});
  for (let t = 0; t < Number(ticksArg); t++) w.runtime.step(w.sim.tick());
  const r = await suspendMission({ sim: w.sim, runtime: w.runtime, contentDigest: shippedContentDigest(), missionId: id,
    seed: HARNESS_SEED, build, savedAt: 1_795_564_800_000, campaign: { ledger: {} } });
  if (!r.ok) throw new Error(`${r.reason} ${r.detail}`);
  for (let t = 0; t < AFTER; t++) w.runtime.step(w.sim.tick());
  writeFileSync(out, JSON.stringify({ record: JSON.parse(serializeSuspended(r.record)),
    after: { ticks: AFTER, sim: w.sim.hash() >>> 0, runtime: w.runtime.digest() >>> 0 } }) + '\n');

A new sim epoch, snapshot format or state table legitimately refuses these: then the test is red on purpose, and the
fixtures are retired with the change that refuses them, saying so.
