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
// Epoch 8, fingerprint 1346460017: turret traverse T1+T2 (GH-2029, GH-1889 ruled option C). A turreted vehicle now slews a `turretFacing` column at its
// own `turret_traverse_deg_s` and fires a direct weapon only once the gun is within `TURRET_FIRE_TOL` (3 degrees) of the bearing to that weapon's target,
// so a hull that must turn to its target holds its shot for the swing: games play out differently, and a mission save made mid-mission on an older build
// would resume into different play. It appended two sim snapshot rows (`turretFacing`, `turretLive`), encoded in every world, so the snapshot schema digest
// refuses every older save and the epoch moves with it (as at epochs 2, 3, 4 and 5); it ADDED the `TURRET_FIRE_TOL` tuning export, which moves the
// fingerprint; and it moved one pin, the 1000-tick snapshot-witness world at tick 500 (636250187 -> 972733541, exactly the two new rows). The golden hash and
// every other pin in `packages/sim` did not move: the fold sits behind `turretLive`, which only a type carrying `turret_traverse_deg_s` sets, and no sim pin world registers one.
// The room worlds that register the KDF roster (`packages/app/src/net`, the `tools/src` versus tests) did move, each re-pinned with its reason. The old-mission-saves fixture
// pair was re-made at this build (`gh1907.*` removed, `gh2029.*` added, per the README script).
export const SIM_EPOCH_RECORD = { epoch: 8, fingerprint: 1346460017 } as const;

export const SIM_EPOCH: number = SIM_EPOCH_RECORD.epoch;
