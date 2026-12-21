gh2814.<mission>.json -- a suspended mission save (`SuspendedMission`, as a store holds it) made at GH-2814 (surrender and
prisoners B2, surrender switched on in the campaign; sim epoch 10, shared with B1), with the hashes of the same run carried on unbroken for
`after.ticks` more ticks on that build. `runtime_digest_shipped.test.ts` loads each with the current code, requires it to
restore (`restoreMission` ok), and requires the restored world to reach the same hashes: the proof that a save made before
the next change still loads and still plays the same. A save the current code refuses turns it red.

History. GH-2814 (surrender and prisoners B2, part of GH-18) starts every campaign mission with surrender on, so its runtime
carries the `when: 'surrender'` row `aimedAtPrisoner` and its runtime schema digest moves (65675699 -> 3001543675). B1's gh2813
pair, saved from a surrender-off runtime, is refused as `older_version`; it never shipped (B1 and B2 promote together at epoch 10),
so it was retired and re-made here with the build string `GH-2814, surrender on`. Both missions' runtime digests are byte for byte
the retired pair's (`hashAtSave.runtime` 2993030723 and 2189127896, `after.runtime` 868847867 and 4259112444). Their SIM hashes
moved (Beit Sahwan II `hashAtSave.sim` 1432107847 -> 1257416312, `after.sim` 3946593661 -> 1955244922; Wadi Halam I 3751705699 ->
3694559279 and 4072788484 -> 2972113750) by the `surrenderLive` fold alone: neither run has a `surrendered` or `prisonerTaken`
event in its 2,800 ticks (counted), so the switch reaches hash() and no unit's play.
The pair before it: GH-2813 (surrender and prisoners B1, part of GH-18) appended seven sim snapshot rows (`prisoner`, `rearSent`, `prisonerBy`,
`prisonerGuard`, `lastHostileTick`, `surrenderExempt`, `surrenderLive`), which move the snapshot schema digest, so the epoch moved
to 10 and every epoch-9 save is refused as `older_version` (the ruling for every appended row since E1: a mission saved or paused
before the change restarts). The s5b pair was retired and re-made here with the build string `GH-2813, surrender engine (off)`;
both missions' `hashAtSave` and `after` hashes are byte for byte the retired pair's, because nothing calls `enableSurrender()`
yet, so the slice changes no shipped mission's play, only the snapshot's size (+3,860 bytes raw on each: six capacity columns
and the scalar). The pair before it: GH-1360 S5b (VEHICLE_TO_INFANTRY_GAP 1 -> 2) moved no snapshot row but changes what a recorded plain group order does, so the epoch moved to 9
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
