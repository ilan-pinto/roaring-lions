gh73-b5.<mission>.json -- a suspended mission save (`SuspendedMission`, as a store holds it) made at GH-73 B5 (the foot cost; sim
epoch 10, unshipped), with the hashes of the same run carried on unbroken for `after.ticks` more ticks on that build.
`runtime_digest_shipped.test.ts` loads each with the current code, requires it to restore (`restoreMission` ok), and requires the
restored world to reach the same hashes: the proof that a save made before the next change still loads and still plays the same. A
save the current code refuses turns it red.

GH-73 B5 appended two sim snapshot `state` rows (`footCost`, `footCostLive`), which move the snapshot schema digest, so every save made
on an earlier epoch-10 build (B1 to B4) is refused as `older_version`. Epoch 10 has not shipped (dev and main are at epoch 9, which B1
already refuses), so the epoch stays 10 and no player save is newly refused. The gh73-b1 Wadi Halam I save and the gh73-b4 Beit Sahwan
II save were retired and re-made here with the build string `GH-73 B5, the foot cost`: both missions' `hashAtSave` and `after` hashes
are byte for byte the retired files' (Wadi Halam I sim 3751705699 / runtime 2189127896, after 4072788484 / 4259112444; Beit Sahwan II
sim 1432107847 / runtime 2993030723, after 3946593661 / 868847867): no wire or berm is built in their first 2,800 ticks, and the column
folds only behind `footCostLive`.

The pair before it. gh73-b1.<mission>.json and gh73-b4.<mission>.json were a suspended mission save (`SuspendedMission`, as a store holds it) made at GH-73 B1 (runs and the
anchor seal; sim epoch 10), with the hashes of the same run carried on unbroken for
`after.ticks` more ticks on that build. `runtime_digest_shipped.test.ts` loads each with the current code, requires it to
restore (`restoreMission` ok), and requires the restored world to reach the same hashes: the proof that a save made before
the next change still loads and still plays the same. A save the current code refuses turns it red.

gh73-b3.beit_sahwan_2_foothold.json is the same save made at GH-73 B3 (the first barrier works, still sim epoch 10). B3 opts the seven
Foothold missions and the Wadi Halam laager into the barrier runs, so their worlds register three more structure types, and a save
made in one of those eight missions on an earlier build is refused as `world_mismatch` (a mission saved or paused there before B3
restarts). The gh73-b1 Beit Sahwan II save was retired and re-made here with the build string `GH-73 B3, the first barrier works`:
its `hashAtSave` and `after` hashes are byte for byte the retired file's (no barrier is built in its first 2,800 ticks), and it is
43 bytes larger raw (the three registered types). gh73-b1.wadi_halam_1_fords.json is not an opted-in mission and still loads.

gh73-b4.beit_sahwan_2_foothold.json replaces the B3 save, made at GH-73 B4 (the later barrier works, still sim epoch 10). B4 offers wire
and the Jersey barrier in the same eight missions, so their worlds register two more structure types, and the B3 save is refused as
`world_mismatch` (a mission saved or paused there before B4 restarts). It was retired and re-made here with the build string
`GH-73 B4, the later barrier works`: its `hashAtSave` (sim 1432107847, runtime 2993030723) and `after` hashes (sim 3946593661, runtime
868847867) are byte for byte the retired file's (no barrier is built in its first 2,800 ticks).

History. GH-73 B1 (runs and the anchor seal) appended seven sim snapshot `state` rows and three scratch rows, which move the
snapshot schema digest, so the epoch moved to 10 and every epoch-9 save is refused as `older_version` (the same ruling as at E1, E6,
GH-66 S1 and GH-1896: a mission saved or paused before the change restarts). The s5b pair was retired and re-made here with the build
string `GH-73 B1, runs and the anchor seal`; both missions' `hashAtSave` and `after` hashes are byte for byte the retired pair's (no
shipped mission lists a run type, and the run block folds only behind `runLive`), and each save is 559 bytes larger raw (the new rows).
The pair before it: GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2) moved no snapshot row but changes what a recorded plain group order does, so the epoch moved to 9
and every epoch-8 save is refused as `older_version`. The gh2206 pair was retired and re-made here with the build string `GH-1360 S5b,
vehicle-to-infantry gap`; both missions' `hashAtSave` and `after` hashes are byte for byte the retired pair's, because neither mission
issues a mixed vehicle-and-infantry group order in its first 2,800 ticks (the epoch moves for the worlds that do: the golden pins in
determinism.test.ts). The pair before it: GH-2206 (a fleeing civilian is no longer sent to a medic team's stretcher seat, which never takes him) moved no snapshot
row, pin or tuning export, but shipped missions play differently (Jurf Nadi II among them), so the epoch moved to 8 and every
epoch-7 save is refused as `older_version`. The gh1907 pair was retired and re-made here with the build string `GH-2206, civilian
stretcher fix`; both missions' `hashAtSave` and `after` hashes are byte for byte the retired pair's (neither mission puts a
fleeing resident beside a medic team in its first 2,800 ticks). Epoch 8 is shared with GH-1387 (PR 2090), which re-makes this pair
too: whichever lands second keeps the first's files if its own hashes agree, and says so here.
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
