<<<<<<< HEAD
reh.<mission>.json -- a suspended mission save (`SuspendedMission`, as a store holds it) made at GH-298 S5 with
GH-7 S4 merged in (the officer columns and the explosive devices; sim epoch 10), with the hashes of the same run carried on
=======
gh3057.<mission>.json -- a suspended mission save (`SuspendedMission`, as a store holds it) made at GH-3057 (refuse entry to a held
house; sim epoch 11; the pair before it was made at GH-298 S5 with GH-7 S4 merged in, the officer columns and the explosive devices, epoch 10), with the hashes of the same run carried on
>>>>>>> origin/claude/gh3057-refuse-entry
unbroken for `after.ticks` more ticks on that build. `runtime_digest_shipped.test.ts` loads each with the current code,
requires it to restore (`restoreMission` ok), and requires the restored world to reach the same hashes: the proof that a
save made before the next change still loads and still plays the same. A save the current code refuses turns it red.

<<<<<<< HEAD
History. GH-2946 moved the sim epoch to 11 (it changes what a shell, a kamikaze and a bomblet salvo do to the men they wound, and moved
SPLASH_WOUNDED_PIN), which refuses every epoch-10 save as `older_version`. The gh298-gh7 pair was retired and re-made here with the build string
`GH-2946, same-round wounds` by the script below (ticks 2400). Both missions' `hashAtSave` and `after` hashes are byte for byte the retired pair's: no
shipped mission's first 2,800 ticks differ, only the epoch in the header (and 16 bytes of raw size).
The pair before it: the merge of GH-298 S5 (officers) and GH-7 S4 (devices), both on epoch 10: each branch had re-made the s5b pair with only its own
=======
History. GH-3057 (refuse entry to a held house) moved no snapshot row, pin, tuning export or data file, but a man walking to an enemy-held house no
longer walks in, so the epoch moved to 11 and every epoch-10 save is refused as `older_version`. The gh298-gh7 pair was retired and re-made here with
the build string `GH-3057, refuse entry to a held house`; both missions' `hashAtSave` and `after` hashes are byte for byte the retired pair's (neither
mission sends a man to a house an enemy holds in its first 2,800 ticks). Epoch 11 is shared with PR 3042, PR 3030, GH-2978 and GH-2990, which re-make
this pair too: whichever lands first keeps its files if the others' hashes agree, and says so here; if one's hashes differ, its pair wins and the others
re-make theirs on the merged tree. The merge of GH-298 S5 (officers) and GH-7 S4 (devices), both on epoch 10: each branch had re-made the s5b pair with only its own
>>>>>>> origin/claude/gh3057-refuse-entry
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
REHEARSAL (step 2, GH-10 on dev; hashes identical to the retired pair): the pair is re-made at every merge step of claude/rehearsal-epoch-11 as reh.<mission>.json.
REHEARSAL (step 3, GH-2946 on GH-10, epoch 11): the pair is re-made at every merge step of claude/rehearsal-epoch-11 as reh.<mission>.json.
REHEARSAL (step 4, GH-3016 on GH-2946, epoch 11): the pair is re-made at every merge step of claude/rehearsal-epoch-11 as reh.<mission>.json.
