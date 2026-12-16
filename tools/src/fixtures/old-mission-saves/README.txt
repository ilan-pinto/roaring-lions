gh1889-t3.<mission>.json -- a suspended mission save (`SuspendedMission`, as a store holds it) made at GH-1889 T3 (the turret
traverse, "B+C held"; sim epoch 9), with the hashes of the same run carried on unbroken for
`after.ticks` more ticks on that build. `runtime_digest_shipped.test.ts` loads each with the current code, requires it to
restore (`restoreMission` ok), and requires the restored world to reach the same hashes: the proof that a save made before
the next change still loads and still plays the same. A save the current code refuses turns it red.

History. GH-1889 T3 (the turret traverse, "B+C held": the two Lavis' guns wait for a turret that slews at 30 deg/s) appended two sim
snapshot rows (`turretFacing`, `turretLive`), which move the snapshot schema digest, and changes how every Lavi fights, so the epoch
moved to 9 and every epoch-8 save is refused as `older_version`. The gh2206 pair was retired and re-made here with the build string
`GH-1889 T3, turret traverse`. Both missions' RUNTIME digests are byte for byte the retired pair's, at the save and 400 ticks on
(Beit Sahwan II 2993030723 and 868847867, Wadi Halam I 2189127896 and 4259112444): the objective state of neither moved. Both SIM hashes
moved, because both missions register a Lavi type, so the turret column folds into hash() from tick 0 (Beit Sahwan II `hashAtSave.sim`
1432107847 -> 986969642, `after.sim` 3946593661 -> 2777840444; Wadi Halam I 3751705699 -> 4011532414, 4072788484 -> 1827395799). The
snapshot grew 1,025 bytes raw in each (the column, 4 bytes for each of 256 slots, and the latch).
The pair before that: GH-2206 (a fleeing civilian is no longer sent to a medic team's stretcher seat, which never takes him) moved no snapshot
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

Made with this script, run with `npx tsx` from `tools/` of a worktree at the build named, as `<mission> 2400 <out.json> <build>`:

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
