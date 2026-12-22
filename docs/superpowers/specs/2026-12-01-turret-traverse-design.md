# Real turret traverse in the sim (GH-1889): design

Status: DESIGN, RULED (1 Dec 2026); PROTOTYPE READ (14 Dec 2026, §10 to §12); D15 RULED (14 Dec 2026): build "B+C held". This document changes no code, no data and no pin.
The build is scheduled after Sunday's release (the lead's ruling, 1 Dec 2026). **New since the ruling:** a throwaway prototype was
measured on every instrument the ruling named, in four variants; the numbers force one new decision, D15 (which variant to build),
in §11, and answer the epoch-8 batch question in §12. Read §10.1 first.

## 0. The ruling

**The lead accepted all fourteen decisions in §9 as written** (December 2026, relayed by the factory manager): each decision stands at its
recommendation, which was also its default. So, for the build:

- D1 the direct-fire turret and mount types of §3 get a turret; the mortar and rocket carriers, aircraft, drones and infantry do not.
- D2 the rates are §3's table: the Lavi 30 degrees a second (the one sourced figure), the rest the estimate column.
- D3 the hull is unchanged (option H2). D4 the tolerance is 3 degrees, fixed. D5 the turret is stabilised (an absolute azimuth).
- D6 a turret with no target stows toward the hull's facing. D7 slot 0 drives the turret, and the coax fires only inside the tolerance.
- D8 no gate on an air target in v1, and the Remetz is gated at the start of a dwell only. D9 no special ambush rule; the Ashwar row is measured.
- D10 no arcs in v1. D11 the T0 gate keeps the S4 bars as they are. D12 the field is `mobility.turret_traverse_deg_s`.
- D13 a `balance` row that leaves its band is a STOP and a report, never a tuning edit in the slice. D14 the renderer's spring retires for a type with a rate.

The numbers in §3 are therefore approved for T1 and T2. The reading in §5.2 is still what the lead sees before the `sim-guard:approved`
label on the build.

Refs: GH-1889 (the question, the probe PR 1901's findings, and the lead's ruling of 1 Dec: option C); GH-1820 and PR 1821 (the
muzzle flash at the barrel tip that made the mismatch visible); the `vehicle-movement` skill (rule 3, gap 3, `dynamics.md` §2.5).

**The ruling (1 Dec 2026, option C).** A sim turret facing with `turret_traverse_deg_s`, and a shot waits until the turret is on
target. Risk class R4 (sim): `sim-guard` reviews it, the lead's `sim-guard:approved` label is required, and the golden pins and
the sim epoch move in the build commit, with the reason.

**The short version.**
- A turreted vehicle gets one new sim column, `turretFacing`, an absolute azimuth in the same u16 angle the hull's `facing` uses.
  Every tick the turret slews toward the bearing of the unit's primary target at `turret_traverse_deg_s`, and a weapon on that
  turret fires only when the turret is within 3 degrees of the bearing to its own target.
- The hull is left exactly as it is today. `aimHullAt` and `turnToward` do not change, so the armour arc a hit resolves against
  (`resolveHit` reads the hull's `facing`) does not move. What moves is only WHEN the first shot of an acquisition leaves.
- The new column folds into `hash()` behind a latch, `turretLive`, set when a unit type with a traverse rate is registered (the
  `woundLive` shape), and adds two snapshot rows. Every world a save can be made in encodes those rows, so the epoch bumps by one.
- The renderer then draws the turret at the sim's `turretFacing`, interpolated like the hull, and the damped spring that peaks at
  about 800 degrees a second retires for those vehicles. The drawn barrel is within 3 degrees of the bearing at the fire tick,
  plus at most one tick of slew in the interpolation.
- The cost is a measurable change to every engagement that begins with a vehicle's turret off the target. At the real 30 degrees
  a second, a 90 degree swing costs 2.9 s and a 180 degree swing 5.9 s. The head-on duels the vehicle-health probe plays start
  aligned and do not move.
- One instrument cannot judge this as it stands: the S4 gate refuses a pair of files with no formation. A small R0 tooling slice
  (T0 below) comes before the sim.

---

## 1. What exists today (read on dev 2b0f78345, 1 Dec 2026)

Quoted from the code and from the probe's findings on GH-1889 (PR 1901, report-only).

- **The sim has no turret.** `fireAt` (`sim.ts`) reads no facing. A turreted vehicle owns one facing, the hull's, and
  `aimHullAt` turns it at `turnPerTick` while the vehicle is stationary and leaves it on the line of march while it moves ("let
  the gun traverse": the sim does not model the traverse, it just lets the shot go). A shot leaves on the tick the target is
  acquired, with the hull wherever it was.
- **The renderer's turret is a damped spring** (`stepTurretFacing`, `frame-state.ts`, `TURRET_STIFFNESS` 90, `TURRET_DAMPING` 13),
  with no rate cap: it peaks at about 815 degrees a second for a 180 degree swing and reaches 90% in 0.27 s. Real traverse is 30
  to 40 degrees a second. It is the skill's gap 3.
- **The probe's numbers** (acquisition shot, a camo Lavi against a Lavi 9 tiles east): hull 90 degrees off the bearing reads 87.3
  degrees off in the sim and 87.7 drawn at the flash frame; hull 180 reads 177.3 sim and 175.5 drawn. Every vehicle type does the
  same (mbt_lavi, mbt_lavi_camo, ifv_namer, apc_eitan, technical, gun_truck). A high-rate vehicle is off only on the first shot of
  an acquisition, because the hull then comes round.
- **Time to arrive today** (hull, from the probe): 1.05 s for a technical (120 degrees a second), 1.4 s for an apc_eitan, 1.7 s
  for an ifv_namer, over 2.4 s for a 132 degree swing at the Lavi's 55 to 60 degrees a second. (Since then the Lavi's hull rate is 40 degrees a
  second on dev, `mbt_lavi.json`: faster than its proposed turret, which matters for D15, §11.)
- **The units.** `mbt_lavi` and `mbt_lavi_camo` carry a 120 mm apfsds
  (9 rounds a minute, range 12) and a coax hmg (420 a minute, range 8, `can_target` ground and air), the only types with two
  weapon slots among the ground vehicles. `ifv_namer` carries an autocannon (range 10); `apc_eitan`, `apc_kipod`, `demo_tzav`,
  `jeep_shoded`, `technical` and `scout_shachaf` an hmg; `gun_truck` an autocannon; `aa_remetz` a directed-energy beam (a beam
  turret in the art). Mortar and rocket carriers (`spg_cluster`, `spg_long_range`, `rocket_battery`) carry indirect weapons.
- **Where the hull's `facing` is read.** About thirty lines in `sim.ts` touch `this.facing[`. The ones that matter here: `resolveHit` (the armour arc,
  from the TARGET's hull facing), separation and the capsule tests (hull shape), `stepFormationFacing` (a unit at rest in a
  formation turns to its `restFacing`), the carried/dismount copies (a rider takes the carrier's facing). None of them is a
  turret.

---

## 2. The design

### 2.1 Data

One optional number per unit type, next to `turn_rate_deg_s`:

```json
"mobility": { "speed_tiles_s": 1.1, "turn_rate_deg_s": 60, "turret_traverse_deg_s": 30 }
```

- Schema (`unit.schema.json`, `mobility`): `turret_traverse_deg_s`, a number, `exclusiveMinimum` 0, `maximum` 360. Absent means
  the type has no sim turret and every rule below is skipped for it: today's behaviour, to the bit.
- `UnitType` (`sim.ts`) gains `turretPerTick: Fx` (turns a tick, computed exactly as `turnPerTick` is, from the degrees), and the
  loader reads the field the way it reads `turn_rate_deg_s`. `0` means none.
- Adding a unit stays data. The field is the "data model was missing a concept" the repository rules ask us to extend, not an
  engine special case.
- No weapon-level field. The two weapons of a Lavi share one turret (decision D12 records the alternative).

### 2.2 The column, the live flag, the hash fold

- **`turretFacing: Int32Array(capacity)`**, a u16 angle (0..65535 = one turn) in world azimuth, like `facing`. It is ABSOLUTE:
  a turning hull does not drag it (the gunner's stabiliser holds the line, `dynamics.md` §2.5; decision D5).
- **Seeding.** The two sites that SET a hull's facing from outside write `turretFacing` with it: `spawn` and `placeAtStart`
  (`sim.ts`, the two `this.facing[id] = facing & 0xffff` lines). The other writers copy a carrier's or a squad's facing onto a
  rider or a weapon team (infantry, which has no traverse rate), so they need nothing. A type with no traverse rate never reads
  the column again.
- **`turretLive: boolean`**, a latch. `addUnitType` sets it when `type.turretPerTick > 0`, the shape `woundLive` takes on the
  first wound-related type. It is never cleared.
- **The fold.** `hash()` appends a tag word and `hashArray(h, turretFacing)` (the whole capacity, as every other column fold),
  behind `turretLive`; the prototype places it after the wound block (sim-guard's nit: mid-list, not after the last live fold). A world that registers no traversing type hashes as it does today. A world that registers one (every
  shipped mission and room, because the roster carries the field) changes its hash once, in the build commit, and the commit says
  why.
- **No other new state.** The acquisition test is a function of `turretFacing`, the unit's position and the target's position. No
  new scratch column.

### 2.3 The snapshot rows and the epoch

- Two rows, appended at the end of the sim table in `snapshot-schema.ts`:
  `{ name: 'turretFacing', cls: 'state', kind: typed('Int32Array', 'capacity') }` and
  `{ name: 'turretLive', cls: 'state', kind: SCALAR }`.
- `snapshot-schema.test.ts` reflects over live worlds and would fail on a missing or a stale row, which is the proof. The
  `Sim.state` view the app and the renderer read gains `turretFacing` (read-only).
- **The epoch.** A commit that adds rows every world encodes bumps `SIM_EPOCH_RECORD` (the E1 and E6 precedent in
  `sim-epoch.ts`), and a commit that moves a pin bumps it as well. This build does both, so the epoch moves by ONE over whatever
  `dev` holds when it lands. Dev and main are both at epoch 7 (14 Dec), with epoch 8 proposed for the batch in §12, so the build merges
  whatever is current and writes the history line for the number it actually takes. The `fingerprint` follows the pins and `tuning.ts`.

### 2.4 The acquisition rule

> **Superseded in part (14 Dec):** if the lead takes D15 "B+C held", the slew is the hull-relative free hold of §10.9.1 and the corrections of §10.9.5, not the absolute clamp written here. The T1 brief cites §10.9, not this section alone.

Where. Inside `stepCombat`, per unit, at the three places that call `aimHullAt` today (a unit target; a structure target; a
breach target), and the beam step.

For a unit whose type has `turretPerTick > 0` and that is not garrisoned, carried, below ground or dead:

1. **The aim bearing.** `desired` = the bearing from the eye point to the target of the FIRST weapon slot that has one (slot 0
   when it has a target, else slot 1), the same `fx.atan2` the hull aim uses.
2. **Slew.** `turretFacing += clamp(angleDiff(desired, turretFacing), -turretPerTick, turretPerTick)`, the shortest arc, in
   Q16.16, with no `Math.*`. One call per unit per tick, so the turret moves at most `traverse / 20` degrees a tick: 1.5 degrees
   for a Lavi at 30 degrees a second.
3. **The gate.** A weapon fires only when `abs(angleDiff(bearingToItsOwnTarget, turretFacing)) <= TURRET_FIRE_TOL`, tested AFTER
   this tick's slew. `TURRET_FIRE_TOL` is 3 degrees (a `tuning.ts` constant, in turns: `fx.div(fx.fromInt(3), fx.fromInt(360))`).
   The test sits beside the existing `this.cooldown[...] > 0 || holdFire` guards, so a waiting shot does not consume its
   cooldown, and a cooldown that is still running does not block the turret slewing (the reload and the slew overlap, which is
   what a gunner does).
4. **No target.** A unit with no target in any slot slews toward its hull's `facing` at the same rate (stow-to-hull; decision D6).
   That is what the drawn turret does today.
5. **Retarget.** A new `curTarget` changes `desired` next tick. There is no extra penalty beyond the slew and no hysteresis: the
   gate is a per-tick predicate on the current bearing.

Why 3 degrees. The sim resolves a hit by `hitFactors`, not by where the barrel points, so the tolerance gates WHEN, not whether
it hits. A Lavi turns 1.5 degrees a tick: 3 degrees is two ticks, so a turret arrives on target at most 0.1 s after it first
could, with no jitter at the edge (one tick of slew is inside the gate, so a target that drifts slowly never makes the gate
flicker). It also bounds the picture: at 9 tiles, 3 degrees is 0.47 tile of lateral miss at the muzzle.

The second weapon. A coax fires only inside the same 3 degrees of ITS target's bearing against the turret's current facing. If
the main gun and the coax have different targets, the turret follows slot 0's (decision D7).

Other weapon paths:
- `fireAtStructure` and the breach path use the structure's nearest tile as the bearing and the same gate.
- `stepBeam` (the Remetz): the gate is the start of a dwell, not each tick of it. Once lit, a beam keeps its dwell; the turret
  keeps slewing and the beam is cut if it leaves the 3 degrees (decision D8 settles whether the Remetz is gated at all).
- Indirect weapons (`mortar`, `rocket`): not gated in v1 (decision D1).
- Air targets: not gated in v1 (decision D8).

Moving. A moving turreted vehicle keeps its hull on the line of march exactly as it does today, and its turret slews to its
target the same way a stationary one does. A flanker at 90 degrees costs 2.9 s from the moment it is acquired, march or not.

### 2.5 What does not change

- The hull aim, the hull turn rate, the armour arc: untouched (decision D3 records the rejected option).
- Hit resolution, penetration, the RNG draw order in `fireAt` (the roll is taken when the shot leaves, so a unit that waits draws
  later; the per-entity stream is unchanged, but WHICH tick it draws on moves).
- `fmPend` (a formation's contact report) is called where a `fire` event is pushed, so contact is now reported when the shot
  leaves, up to a few seconds later than today. Column, Ambush and Attack drills see the contact later. This is a real
  second-order effect, measured by S4 (§5).

### 2.6 Determinism notes

> **Superseded in part (14 Dec):** if the lead takes D15 "B+C held", the slew is the hull-relative free hold of §10.9.1 and the corrections of §10.9.5, not the absolute clamp written here. The T1 brief cites §10.9, not this section alone.

- Fixed-point only. The slew is `fx.clamp` of `fx.angleDiff`, the same operations `turnToward` uses; the tolerance is a
  constant. No new LUT.
- No new RNG draw. The gate draws nothing.
- Order. The slew runs inside `stepCombat`, in unit index order, before the weapon loop for that unit. Nothing reads
  `turretFacing` of another unit.
- `pnpm test:determinism` replays 1000 ticks and also the two snapshot-witness specs; the new column is in the snapshot, so the
  witness proves the encoder and the hash agree.

---

## 3. The numbers

Sourced anchors, from the skill (`dynamics.md` §2.5): the M1 Abrams, 9 s a turn, 40 degrees a second (source [3]); the Merkava,
12 s a turn, 30 degrees a second (a 2000 article, a search snippet [21]); a vehicle attributed to a Merkava 3/4, 34 degrees a
second azimuth (a forum-attributed snippet [22], attribution unverified). **Usable range 30 to 40 degrees a second.** Nothing
below is sourced for a vehicle other than the MBT; every other row is an ESTIMATE from the mount type, for the lead to adjust.
The sim runs at real time, so the rates need not be exaggerated (the skill's "time is not compressed"); the first row is the
lead's to move for feel.

| Type | Mount | Real | Proposed `turret_traverse_deg_s` | Tag |
|---|---|---|---:|---|
| `mbt_lavi`, `mbt_lavi_camo` | 120 mm turret | 30 to 40 | **30** | sourced (Merkava snippet) |
| `ifv_namer` | turret, 30 mm | not sourced | 40 | estimate (one stabilised cannon turret) |
| `apc_eitan` | remote weapon station | not sourced | 60 | estimate |
| `apc_kipod`, `demo_tzav` | ring-mounted hmg | not sourced | 60 | estimate |
| `jeep_shoded`, `scout_shachaf` | pintle hmg | not sourced | 90 | estimate |
| `technical` | pintle hmg on a pickup | not sourced | 90 | estimate (its hull turns at 120) |
| `gun_truck` | autocannon on a truck | not sourced | 60 | estimate |
| `aa_remetz` | beam turret | not sourced | 60 | estimate; held pending D8 |
| `spg_cluster`, `spg_long_range`, `rocket_battery` | indirect | n/a | none | excluded (D1) |
| aircraft, drones, infantry | n/a | n/a | none | excluded (they already face their goal) |

**What a slew costs** at the proposed rates (formula: `(angle - 3) / rate`, seconds):

| Swing | Lavi 30 | Namer 40 | Eitan 60 | technical 90 |
|---:|---:|---:|---:|---:|
| 45 degrees | 1.4 s | 1.05 s | 0.7 s | 0.47 s |
| 90 degrees | 2.9 s | 2.2 s | 1.45 s | 0.97 s |
| 135 degrees | 4.4 s | 3.3 s | 2.2 s | 1.5 s |
| 180 degrees | 5.9 s | 4.4 s | 2.95 s | 1.97 s |

Against the Lavi's own reload (9 rounds a minute, 6.7 s between shots), only the FIRST shot of an acquisition is delayed in the
common case: a retarget during the reload is absorbed. The coax (420 a minute, 0.14 s between shots) is gated on every retarget.

**Baseline, measured now** (a throwaway script on dev 2b0f78345, 30 seeds each, a Lavi at (30.5, 10.5) facing west and an
opposing Lavi 9 tiles away, the median tick of each side's first `fire` event):

| Geometry | Target's first fire | Shooter's first fire |
|---|---:|---:|
| head-on at 9 | 3.25 s | 3.25 s |
| flanker 9 tiles north (target faces west) | 3.25 s | 3.25 s |
| attacker 8.5 tiles east, behind the target | 2.90 s | 2.90 s |

The 3.25 s is detection and identification, not the gun: every side fires the tick it has a target, whatever its hull points at.
With traverse, head-on is unchanged (the shooter's turret is seeded on the hull, which faces the target); the flanked Lavi's
first fire moves to about 3.25 + 2.9 = 6.2 s, and the Lavi that has an enemy come up behind it to about 2.9 + 5.9 = 8.8 s. That
is "flanking pays", and it is the whole point and the whole risk.

---

## 4. What the renderer then follows

> **Superseded in part (14 Dec):** under "B+C held" the drawn bound at the fire tick is 3 + 3.5 = 6.5 degrees for a Lavi (§10.9.5), not the 4.5 below.

The renderer reads `sim.state.turretFacing` and draws the turret pivot at it, interpolated from the previous tick's value the
way the hull's `facing` already is (`prevFacing`/`curFacing` in `ThreeRenderer.ts`, shortest arc; a `prevTurretFacing` and
`curTurretFacing` pair, `Float64Array`, filled by the same `snapshot()` pass).

- For a type whose `turret_traverse_deg_s` is set, `stepTurretFacing` and its spring are not called. The pivot yaw is the
  interpolated sim value, relative to the hull (`turretFacing - facing`, as the pivot is a child of the hull root today).
- For a type with a `turret_pivot` GLB and no traverse rate (the spring's remaining users: none in v1 once §3 is applied, but a
  unit added later without the field), the spring stays as it is.
- Recoil kick, hull rock and muzzle flash stay presentation. The flash sits at the barrel tip (PR 1821), and the barrel now
  points where the sim's turret points at the fire tick.
- Nothing the renderer computes goes back (invariant 4). The spring's state (`turretFacing` and `turretVel` in the renderer)
  keeps its names; the new sim column is named in the snapshot differently to avoid the clash (`simTurretFacing` in the view, if
  the build finds the names collide).

**Done means (the issue's bar, stated).** At every `fire` event the drawn barrel is within `TURRET_FIRE_TOL` of the bearing to
the target, plus at most one tick of slew for the interpolation: 3 + 1.5 = 4.5 degrees for a Lavi, 3 + 4.5 = 7.5 degrees for the
90-degree-a-second mounts. A test on a constructed case (a Lavi at a 90 degree offset: the first `fire` event comes at the tick
the turret enters 3 degrees, and the drawn yaw at the flash frame is within the stated bound) fails on dev today, where the same
case reads 87.7 degrees off.

---

## 5. Gates and instruments

Every number below is read on dev 2b0f78345 unless stated.

### 5.1 Before (read now)

- **`pnpm balance`:** "backtest (base): all targets met". The rows this change can move are named in §6. Read: ATGM Pk 0.67;
  APS intercept 0.73; Standoff (Sarim) +271 exchange, 74.5% down, destroyed 33.5%; urban assault 3:1 100%, 2:1 30%; Lanchester
  OK; air contested by AA 1 truck 73%, 3 trucks 0%; airDefence (a) 4.17 members, (b) 93%, (c) 0.49x, (d) 1.49x; Ambush (Ashwar)
  100% volley-first; Raid (Rif) 98% escape, 6.1 s to die.
- **The vehicle-health probe, S1, 200 seeds** (`pnpm vehicle-health:probe -- --seeds=200 --only=s1`, base tier). The clean duel,
  `lavi vs lavi @9`: deaths a run 0.48, luck 0%, pens a kill 3.00, survivor hp median 0.70, time to kill median 37.5 s. Flank
  rows with an armed Lavi: `rpg x2 FLANK @3.5 vs lavi` atk lost 98%, deaths a run 0.01; `spike x2 FLANK @6 vs lavi` atk lost 92%;
  `kornet x1 FLANK @8 vs lavi` 97%; `namer FLANK @6 vs lavi (30mm)` 100%.
- **`pnpm test:determinism`, `pnpm s4:gate`, `pnpm versus:probe`, `pnpm playtest`:** not re-run for this design (a pure docs
  change); the build records each against the same commit as the "before".

### 5.2 After (the build's acceptance reading)

The build commit's PR carries every row below, before and after on the same seeds, as numbers.

1. **`pnpm test:determinism`** passes, with the pins that move listed and each reason stated; the two snapshot-witness specs pass,
   and the census row for the new column reads moved (the witness world must contain a vehicle with a target).
2. **`pnpm balance`:** all targets stay met. A row that leaves its band is a STOP: report it, do not tune (the standing D12 rule).
   The rows at risk are the Standoff, Ambush, Raid, `airDefence (a)` and `(b)` and `air is contested by AA`; see §6.
3. **The vehicle-health duels' first-shot timing.** The head-on `lavi vs lavi @9` duel must read the same first-fire time (3.25 s
   median on 2b0f78345; 4.15 s on dev 1e4194c28, §10.4) and deaths a run within the probe's own seed noise: with the turret seeded on the hull, it should read unchanged.
   The flank rows must show the flanked Lavi's first reply later by about `(angle - 3) / rate`, and `atk lost` must be read and
   reported (it is expected to fall, because the flankers now get a free window). The throwaway script that read §3's baseline
   becomes a gated probe row in the build (`tools/src/backtest/vehicle-health-probe.ts`, section S7, "first fire by geometry"),
   with its own falsification.
4. **The S4 gate and `pnpm versus:probe` at 96 seeds.** See §5.3 for why the gate needs a tooling change first. The instrument is
   `pnpm versus:probe -- --maps=all --arr=kdf/kdf,kdf/sarim,sarim/kdf --seeds=96 --per-seed=<file>` on the base commit and again
   on the build commit, same seeds (`--seed-from=0`), judged paired.
   - Reading: a map's win share (a draw is no one's), the 60/40 reading per cell, and the paired sign test.
   - Sets A and B as the S4 convention (0..191 and 192..383) when a cell lands in the rerun band.
   - The lead's bar for opening a map (GH-561, GH-589) is unchanged: a cell that was open and falls outside 60/40 is a finding.
5. **`pnpm playtest`** (30 seeds a mission, CI): every shipped mission still wins, inside its `time_limit_s`, with the 120 s and 20%
   margin over the slowest 30-seed win; every passive control still loses; no outcome flips. A mission that loses its margin is a
   STOP and a finding (the campaign designer's, not the builder's).
6. **`pnpm snapshot:witness`** (the golden-formations row): a formation world that fires must still move every column it moved.
7. **A new unit test** for each rule, each with a constructed failing input run red first (§7).

### 5.3 The S4 gate cannot judge this as it is

(Done: T0's `--arm=build` is on dev, and §10 uses it.)

`tools/src/backtest/s4-gate.ts` judges a FORMATION arm against a base. Its pairing guard (`s4-gate.ts`, the block starting at
"The S4 formation is Attack, in every arm file") refuses an arm file whose `formation` is null ("was played with no formation, not
on ends ...") and a base file that has one. A turret build is neither: both files play no formation, and what differs is the
BUILD. Fed those two files today, the gate exits 2 and judges nothing.

**T0 (R0, tooling, before the sim):** teach `per-seed.ts` a `build` stamp (the commit id of the sim that played the file) and
teach the gate a second mode, `--arm=build`, that requires `formation: null` in both files, requires two different `build`
stamps, keeps every other guard (seeds, cells, seat table, cap, set B disjoint), and applies the same bars (`<=55` pass, rerun to
60 pooled, the baseline clause, the sign test), read as the leading end's share. It lands, falsified, before the sim PR, so the
sim PR's gate reading is a real one (decision D11 asks the lead to confirm the bar).

---

## 6. Risks, by row

- **Anti-air.** `mbt_lavi`'s coax and `apc_eitan`'s hmg are the "MG arm" in `balance`'s airDefence rows (a) and (b), and
  `gun_truck` is the AA in "air is contested". A drone swarm dives from changing bearings, and a gate on a 60 degree a second
  mount may waste dives or kill the MG arm's 93%. Recommended: do not gate an air target in v1 (D8). If the lead wants the gate,
  it comes with a measured AA rate, not an estimate.
- **Ambush.** The Ashwar ambush row reads 100% volley-first, held fire at or inside 3.5 tiles. A column's lead vehicle that is
  ambushed now needs a slew before it returns fire, which helps the ambusher: that row can only rise. The reverse case, a KDF
  vehicle that IS the ambusher (`stance` ambush), springs and has to slew first: it fires 1 to 6 s later than today, inside the
  ambush's own kill window. Measured, not tuned (D9).
- **Formation drills.** `fmPend` fires at a contact report, which now follows the shot. An Attack or Column group's `halt`,
  `spring` and `press` drills trigger later by the slew time. The S4 bars exist for exactly this.
- **Time limits.** Missions are timed (`time_limit_s` at least twice `target_minutes`, a 60 s clearance over every primary
  deadline, the playtest's 120 s margin). A slower first shot lengthens the slowest win slightly: the margin is the gate.
- **The kill mix.** A flanker gains. Spike, Kornet and RPG cells (the Sarim's anti-armour answer) now get a window against a
  Lavi that has to swing its turret. The Standoff row (Sarim cells at 8.5 tiles against an APS Lavi) is expected to be head-on, so it should
  not move, but it is read, not assumed.
- **A stuck unit.** A unit with a target it cannot reach (the gate never opens) must not hold `engaging` forever. `engaging` is
  set by range, not by the shot, so an attack-mover still halts at range and slews, which is correct. A unit whose hull is
  wedged against a wall while its turret has a clear arc is not affected, because the turret is not limited by an arc in v1
  (decision D10 asks about hull-blocked arcs for a later version).
- **Pins.** (Corrected by the prototype, §10.3: on dev 1e4194c28 NO golden pin world registers a traversing type, so no pin
  moves; the fingerprint moves only through the new `tuning.ts` constant. The text below is the 1 Dec expectation.) Every world that registers a traversing type moves its hash once. `determinism.test.ts`'s pins that include a vehicle
  move; the build commit lists which and why. A pin whose world registers no traversing type must NOT move: that is the check that the latch
  is working, and the build lists, per pin, whether its world registers one and asserts the unmoved ones.

---

## 7. Falsification (each check gets an input that makes it fail)

Constructed and run, in the build's commit messages:

1. **The gate.** A Lavi at 90 degrees to its target: the first `fire` event comes at tick `ceil((90 - 3) / 1.5)` after
   acquisition. Mutations: tolerance to 180 degrees (fires at once) and a gate that never opens: both red.
2. **The slew.** `turretPerTick` doubled reads half the delay; zero reads never. The test asserts the exact tick.
3. **The latch.** A world with no traversing type hashes as on dev (the unmoved pins); a world with one differs. Mutation: set
   `turretLive` in a constructor: the unmoved pins go red.
4. **Seeding.** A unit spawned facing 180 reads `turretFacing` 180. Mutation: leave the column at zero: a unit facing away from
   its target would then fire at once or never, and the constructed case fails.
5. **The renderer.** At the fire tick the drawn yaw is within the stated bound. Mutation: leave the spring in: the test reads
   87.7 degrees off.
6. **The second weapon.** A coax with a target 90 degrees from the main gun's does not fire. Mutation: remove the gate on slot 1.
7. **T0.** The build-arm gate refuses two files of one build; fed two builds with a 10-point shift, trips. Mutation: skip the
   build-stamp guard.

---

## 8. Build slices (after Sunday's release)

| Slice | What | Risk | Notes |
|---|---|---|---|
| T0 | `per-seed.ts` build stamp; `s4-gate.ts` `--arm=build`; falsified | R0 tooling | Before T1. |
| T1 | Schema field, `UnitType.turretPerTick`, the column, latch, hash fold, snapshot rows, the gate, tuning constant; `determinism.test.ts` pins; epoch | R4 | Needs `sim-guard` and the lead's label. One commit moves the pins, with the reason. |
| T2 | The per-unit rates in `data/units/**` (§3) | R4 with T1, or R2 | Same PR as T1 if the lead wants one reading; separately it reads the head-on duels first. |
| T3 | Renderer follows `turretFacing`; the constructed-case test; retire the spring for those types | R2 | After T1. The visual gate: the camo Lavi scenarios photograph a turret pose, so a baseline may move: bless from CI numbers only. |
| T4 | The measurements: `balance`, S1 first-fire rows, versus 96 seeds, S4 (build arm), playtest | R0 report | The numbers the lead reads before the label. |

---

## 9. Decisions for the lead

Each has a recommendation and a default, which is what happens if the lead says nothing. **All fourteen were accepted as recommended (§0).**

**D1. Which vehicles get a turret in v1.**
Recommend: the direct-fire turret and mount types of §3 (`mbt_lavi`, `mbt_lavi_camo`, `ifv_namer`, `apc_eitan`, `apc_kipod`,
`demo_tzav`, `jeep_shoded`, `scout_shachaf`, `technical`, `gun_truck`, `aa_remetz`). Not the mortar and rocket carriers, aircraft,
drones or infantry. Default: this list. Alternative: the main battle tank only, which reads the cleanest and leaves the rest as
today.

**D2. The rates.**
Recommend: Lavi 30 (the one sourced figure), the rest as the estimate column. Default: that table. Alternative: 40 for the Lavi
(the Abrams figure), which halves the cost of a 90 degree swing to 2.2 s. Real or readable is the lead's call; the sim keeps real
time.

**D3. What the hull does.**
Recommend: unchanged (option H2). The hull still turns to face a stationary target at its own rate, and still keeps the line of
march on the move. Default: H2. Rejected, H1: the hull stops turning to the target and only the turret does. It is what a tank
crew does, but it makes a tank's front plate point away from the threat for the whole fight, rewrites every armour result and is
not what the ruling asks for. Take it only as its own later decision.

**D4. The tolerance.**
Recommend: 3 degrees, fixed. Default: 3. Alternatives: 5 (a looser picture, fires about a tick sooner), or per type
(`turret_fire_tol_deg`), which adds a field for a distinction the sim cannot see.

**D5. Stabilised or hull-relative.**
Recommend: stabilised (the turret azimuth is absolute and does not follow a turning hull; the shipped gunnery is stabilised).
Default: stabilised. Alternative: hull-relative, which makes a pivoting hull carry its turret round and costs the Lavi its
"shoot while turning" read.

**D6. A turret with no target.**
Recommend: stow, slewing back to the hull's facing at the same rate, as the drawn turret does today. Default: stow. Alternative:
hold the last bearing, which keeps a vehicle that just won a fight laid on that side and costs the next acquisition more.

**D7. The second weapon slot.**
Recommend: slot 0 drives the turret (slot 1 when slot 0 has no target), and the coax fires only inside the tolerance of the
turret's facing. Default: that. Alternative: both slots gate independently on their own bearing against the turret, which is the
same thing; or the coax ignores the gate (a pintle MG at the commander's cupola), which a Lavi does not have.

**D8. Air targets and the Remetz.**
Recommend: no gate on an air target in v1, and the Remetz is gated at the start of a dwell only. Default: that. Reason: the
`balance` airDefence rows (4.17 members, 93%, 0.49x, 1.49x) were set on today's behaviour and an air target's bearing sweeps
faster than any ground mount. Alternative: gate air too and re-derive the rows.

**D9. The ambush.**
Recommend: no special rule; measure the Ashwar row. Default: none. If the lead wants ambushers to start laid on their kill zone,
the rule is "a unit entering ambush seeds `turretFacing` toward the zone's centre", one line, added in T1 if the lead asks now.

**D10. Arcs.**
Recommend: no hull-blocked arc and no elevation limit in v1: the turret turns through 360. Default: that. A turret that cannot see
through its own hull or a wall is a later refinement, and it needs the sim to know the hull's width.

**D11. The bar for the build gate (T0).**
Recommend: the S4 bars as they are (leading end `<=55` pass, rerun to 60 pooled, the baseline clause, the sign test), read per
cell, because a change that moves a mirror cell by more than the formation was allowed to is the same harm. Default: that.
Alternative: a looser bar (60 and 65), because this change is a deliberate balance change rather than a mode. Say which.

**D12. The weapon-level field.**
Recommend: unit-level (`mobility.turret_traverse_deg_s`), because a turret is the vehicle's and the Lavi's two weapons share it.
Default: unit-level. Alternative: per weapon (`mount.traverse_deg_s`), needed only if a vehicle gets a second independent
mount (a roof hmg on a tank), which nothing in the roster has.

**D13. Who judges a moved row.**
Recommend: the standing rule: any failing seed or `balance` row is a STOP and a report to the lead, never a tuning edit in the
same slice. Default: that. A later slice may retune rof, hp or the rates once the lead has read the numbers.

**D14. The spring.**
Recommend: retire the damped spring for every type with a traverse rate and keep it for a type with a pivot and no rate (none
after v1). Default: that. Alternative: keep the spring as a presentation smoother over the sim's value, which adds lag to the
fire tick and brings the original problem back.


**D15 (new, 14 Dec, forced by §10). Which variant to build.**
**RULED, the lead, 14 Dec 2026 (relayed by the factory manager): "Build B+C held".** The two Lavis only (`mbt_lavi`, `mbt_lavi_camo`),
with the traverse relative to the hull and a free hold (§10.9.1), plus the T1 corrections of §10.9.5. It supersedes the 1 Dec ruling's
reach (A, eleven types): the other vehicles get the field later, as data-only slices read on their own. Where §2.4, §2.6 and §4 still
state the absolute clamp, §10.9 wins. Was recommended; the alternatives were A as ruled, B (the tank only, absolute rate) and C (every
type, hull-relative).

---

## 10. The prototype reading (14 Dec 2026)

### 10.1 The short version

- **The mechanism works as designed.** A Lavi whose target sits 90 degrees off its turret fires 2.9 s later than on dev, and 5.9 s
  later at 180. Head-on fights are unchanged to the tick. The flanking Spike pair kills a Lavi three times as often (0.04 to 0.12
  deaths a run). That is "flanking pays", measured.
- **`pnpm balance` holds in every variant.** All targets are met. Only the two Raid (Rif) rows move, and only when the technical has a
  turret.
- **Versus moves little.** No cell moves by more than the S4 bars allow except one that already sat at 59.6% on dev. The MBT-only
  variant and the corrected recommended one (§10.9) pass the build gate outright. A formation reading (§10.9.3) finds the Attack
  formation already tripping three cells on dev at fresh seeds, and the turret changes which.
- **The campaign breaks in every variant.** The credit ladder rises by 20 to 56, `jurf_nadi_2_foothold` loses a star (LADDER_STARS
  113 to 112), 3 to 8 plans miss a seed, and `mina_sahil_2_clearance` loses at max tier.
  - The size of the delay hardly matters: the hull-assisted variant delays shots less than half as long as the ruled one and breaks
    as many contracts.
  - What breaks them is mostly the scripted plans, which are timed to instant fire (§10.6).
  - Re-authoring and re-pinning those plans is the campaign designer's work, and it is the same work whichever variant ships.
- **Recommendation (D15, §11): build "B+C held"** (§10.9): the Lavi only, with the traverse relative to the hull and a free hold.
  It is the most realistic and the least disruptive of the five variants measured, and the only one with no S4 trip and `balance`
  identical to dev. Re-author the broken plans in the same build, and re-pin only what the lead accepts.

### 10.2 What was measured

A throwaway prototype on dev 1e4194c28: commit 39b3f9f46, never pushed, built in a scratch worktree.
- **What it implements:** §2.1, §2.2 and §2.4 as written:
  - the schema field and `UnitType.turretPerTick`;
  - the `turretFacing` column, seeded at `spawn` and `placeAtStart`;
  - the `turretLive` latch and its hash fold;
  - `TURRET_FIRE_TOL` 3 degrees;
  - slew and gate at the three aim sites, the beam gated at the start of a dwell, air targets ungated (D8), and stow toward the
    hull (D6).
- **What it leaves out:** the snapshot rows (no instrument here saves a game) and the renderer. It is not a build.

Four variants, all at §3's rates unless stated:

| Variant | Who has a turret | Traverse model |
|---|---|---|
| **A** (the ruling) | the D1 list, all eleven types | absolute rate (§2.4: at most `traverse/20` a tick in world azimuth) |
| **B** | `mbt_lavi`, `mbt_lavi_camo` only (D1's alternative) | absolute |
| **C** | the D1 list | **hull-relative**: the ring turns at `traverse` against the hull, so a hull turning the same way adds its own rate (§11) |
| **B+C** | the two Lavis only | hull-relative |

Instruments, each run on the base (dev 1e4194c28) and each variant on the same machine and seeds:
- `pnpm balance`;
- `pnpm vehicle-health:probe -- --seeds=200 --only=s1`;
- a first-fire geometry probe (30 seeds a row);
- `pnpm versus:probe` on the eight open maps, all three arrangements, on FRESH seeds: set A n 6000..6191 and set B n 6192..6383, 192
  each, one process a map, with `--per-seed` files;
- `pnpm s4:gate -- --arm=build` (T0 is on dev) on those files, set B judged where set A asked for a rerun;
- `pnpm playtest`, the full 30-seed sweep.

The scripts and logs are in the builder's scratch and are summarised here: the numbers below are the record.

### 10.3 Determinism, pins and the fingerprint

- `determinism.test.ts`: **90/90 pass with no pin moved**, in every variant. That is true of `determinism.test.ts` ONLY
  (sim-guard F1). The snapshot format pin moves once the rows land, and about a dozen real-data pins and replay hashes in rooms and
  versus modes move, because the latch folds at tick 0 wherever the roster carries the field. The full list is in §10.9.4. No pinned world registers a traversing type (their unit
  types are test fixtures without the field), so the latch is off in all of them. This corrects §6's expectation.
- The build still needs a world that exercises the latch, or nothing gated would catch a determinism break in the turret: §7.3's
  "a world with one differs" must be a NEW pin (a turret pin world, the `GATE_WORLD_PIN` shape), and the census row for the
  column must read moved.
- `sim_epoch.test.ts`: the fingerprint moves **151106129 to 3592565854**, by the one new `tuning.ts` export (`TURRET_FIRE_TOL`). A new pin
  world (above) moves it again. The two snapshot rows move the snapshot digest. So the epoch bumps, exactly as §2.3 says.

### 10.4 First fire and the duels

First fire, median of 30 seeds, Lavi A against Lavi B at 9 tiles, B facing A. The rows differ only in where A's hull points:

| A's hull off the bearing | dev | A and B (absolute 30) | C and B+C (hull-relative 30 + hull 40) |
|---|---:|---:|---:|
| 0 (head-on) | 4.15 s | 4.15 s | 4.15 s |
| 90 | 4.15 s | 7.05 s (+2.90) | 5.35 s (+1.20) |
| 180 | 4.15 s | 10.05 s (+5.90) | 6.65 s (+2.50) |

The duel's outcome stays at 13 A wins and 17 B wins in every row and variant. A Lavi reloads in 6.7 s and needs about three
penetrations, so a few seconds on the first shot do not decide a tank duel. They decide a fight against something that hits first.

`vehicle-health` S1, 200 seeds. The rows that move are the same in every variant to the second decimal; C's and B+C's Kornet row reads 99%:

| Row | dev | every variant |
|---|---|---|
| `lavi vs lavi @9` | deaths 0.48, ttk 37.5 s | 0.48, 37.5 to 37.6 s |
| `spike x2 FLANK @6 vs lavi` | deaths 0.04, atk lost 93%, ttk 62.5 s | **0.12, 88%, 38.5 s** |
| `kornet x1 FLANK @8 vs lavi` | atk lost 98%, pens/run 0.09 | 95% (C 99%), 0.14 to 0.17 |
| `rpg x2 FLANK @3.5 vs lavi` | atk lost 96% | 94% |
| `spike x3 @7 vs lavi` (frontal) | deaths 0.27 | 0.23 to 0.24 |
| `rpg x2 FLANK @3.5 vs eitan` | deaths 0.15 | 0.15 (no change, even where the Eitan has a turret) |

### 10.5 `pnpm balance` and versus

`balance`: **all targets met, base and max tier, in every variant.** The only rows that move are the Raid (Rif) pair:

| Row | dev (base / max) | A | C | B, B+C |
|---|---|---|---|---|
| Raid, technicals escape | 98% / 99% | 100% / 94% | 99% / 96% | identical to dev |
| Raid, caught technical dies | 6.1 s / 6.1 s | 5.0 / 5.6 s | 5.5 / 5.7 s | identical to dev |

S4 build gate, the leading end's win share per cell. Each cell is paired on its own seeds: set A, or A+B pooled where the gate asked
for a rerun. The dev column is the base share on variant A's pairing; each delta is against its own pairing's base.

| Gate verdict | A | B | C | B+C |
|---|---|---|---|---|
| Cells (of 24) PASS / PASS base outside / TRIP | 18 / 5 / **1** | 18 / 6 / **0** | 18 / 5 / **1** | 18 / 5 / **1** |
| The trip | beit_sahwan_outskirts mirror, 59.6 to 64.6 (+4.9, p 0.18) | none | rujm_sawda Sarim friendly, 58.9 to 60.7 (+1.8, p 0.62) | beit_sahwan_outskirts mirror, 59.6 to 61.7 (+2.1, p 0.57) |

| cell | dev share | A share (verdict) | B share (verdict) | C share (verdict) | B+C share (verdict) |
|---|---:|---|---|---|---|
| beit_sahwan_outskirts kdf/kdf | 59.6 (friendly) | 64.6 (+4.9, A+B, p 0.1759) TRIP | 66.7 (+5.7, A, p 0.2215) PASS, base outside | 67.2 (+6.3, A, p 0.2408) PASS, base outside | 61.7 (+2.1, A+B, p 0.5703) TRIP |
| beit_sahwan_outskirts KDF friendly | 55.2 (hostile) | 54.2 (-1.0, A, p 0.8974) PASS | 56.5 (+0.8, A+B, p 0.8496) PASS | 54.7 (-0.5, A, p 1.0000) PASS | 54.2 (-1.0, A, p 0.8877) PASS |
| beit_sahwan_outskirts Sarim friendly | 81.3 (friendly) | 83.9 (+2.6, A, p 0.5515) PASS, base outside | 86.5 (+5.2, A, p 0.1539) PASS, base outside | 85.9 (+4.7, A, p 0.2529) PASS, base outside | 85.9 (+4.7, A, p 0.1996) PASS, base outside |
| long_crest kdf/kdf | 49.5 (hostile) | 51.6 (+2.1, A, p 0.7376) PASS | 50.5 (+1.0, A, p 0.9036) PASS | 53.6 (+4.2, A, p 0.4096) PASS | 52.6 (+3.1, A, p 0.5614) PASS |
| long_crest KDF friendly | 55.2 (hostile) | 52.6 (-2.6, A, p 0.6254) PASS | 52.6 (-2.6, A, p 0.6089) PASS | 51.6 (-3.6, A, p 0.4767) PASS | 52.1 (-3.1, A, p 0.5386) PASS |
| long_crest Sarim friendly | 42.2 (hostile) | 51.0 (+8.9, A, p 0.0675) PASS | 51.0 (-6.8, A, p 0.1539) PASS | 51.6 (+9.4, A, p 0.0474) PASS | 50.0 (+7.8, A, p 0.1006) PASS |
| milh_flats kdf/kdf | 53.1 (friendly) | 52.6 (-0.5, A, p 1.0000) PASS | 52.1 (-1.0, A, p 0.9050) PASS | 54.7 (+1.6, A, p 0.8151) PASS | 51.6 (-1.6, A, p 0.8072) PASS |
| milh_flats KDF friendly | 74.5 (hostile) | 67.7 (-6.8, A, p 0.1112) PASS, base outside | 67.7 (-6.8, A, p 0.0919) PASS, base outside | 71.9 (-2.6, A, p 0.5682) PASS, base outside | 68.8 (-5.7, A, p 0.1608) PASS, base outside |
| milh_flats Sarim friendly | 69.8 (friendly) | 61.5 (-8.3, A+B, p 0.0081) PASS, base outside | 71.4 (-1.6, A, p 0.7709) PASS, base outside | 61.7 (-8.1, A+B, p 0.0107) PASS, base outside | 72.9 (+0.0, A, p 1.0000) PASS, base outside |
| milh_flats_l kdf/kdf | 48.4 (hostile) | 53.6 (+5.2, A, p 0.2678) PASS | 53.6 (+2.1, A, p 0.6889) PASS | 51.6 (+3.1, A, p 0.5504) PASS | 53.1 (+1.6, A, p 0.7877) PASS |
| milh_flats_l KDF friendly | 60.9 (hostile) | 64.3 (+3.4, A+B, p 0.2981) PASS, base outside | 63.5 (+2.6, A+B, p 0.4114) PASS, base outside | 59.6 (-1.3, A+B, p 0.7364) PASS | 63.5 (+2.6, A+B, p 0.4228) PASS, base outside |
| milh_flats_l Sarim friendly | 71.4 (friendly) | 74.5 (+3.1, A, p 0.4966) PASS, base outside | 73.4 (+2.1, A, p 0.6989) PASS, base outside | 75.5 (+4.2, A, p 0.3222) PASS, base outside | 74.0 (+2.6, A, p 0.5966) PASS, base outside |
| rujm_sawda kdf/kdf | 50.0 (friendly) | 50.0 (+0.0, A, p 1.0000) PASS | 53.1 (+3.1, A, p 0.5716) PASS | 50.0 (+0.0, A, p 1.0000) PASS | 53.6 (+3.6, A, p 0.4999) PASS |
| rujm_sawda KDF friendly | 50.5 (friendly) | 53.6 (+3.1, A, p 0.5614) PASS | 50.5 (+5.2, A+B, p 0.0747) PASS | 52.6 (+2.1, A, p 0.7163) PASS | 50.5 (+5.2, A+B, p 0.0798) PASS |
| rujm_sawda Sarim friendly | 58.9 (hostile) | 57.8 (-1.0, A+B, p 0.8078) PASS | 52.6 (-6.2, A, p 0.1753) PASS | 60.7 (+1.8, A+B, p 0.6232) TRIP | 51.6 (-7.3, A, p 0.1034) PASS |
| tel_marum kdf/kdf | 51.3 (hostile) | 53.9 (+2.6, A+B, p 0.4565) PASS | 53.6 (+3.6, A, p 0.4944) PASS | 54.7 (+3.4, A+B, p 0.3256) PASS | 53.1 (+3.1, A, p 0.5666) PASS |
| tel_marum KDF friendly | 62.0 (friendly) | 53.1 (-8.9, A, p 0.0464) PASS | 51.6 (-10.4, A, p 0.0225) PASS | 55.5 (-3.1, A+B, p 0.3627) PASS | 51.6 (-10.4, A, p 0.0245) PASS |
| tel_marum Sarim friendly | 45.3 (friendly) | 54.7 (+9.4, A, p 0.0630) PASS | 51.6 (+6.3, A, p 0.1619) PASS | 53.6 (+6.5, A+B, p 0.0677) PASS | 53.6 (+8.3, A, p 0.0640) PASS |
| wadi_tarfan kdf/kdf | 54.2 (hostile) | 52.6 (-1.6, A, p 0.8323) PASS | 50.5 (+3.4, A+B, p 0.3751) PASS | 54.7 (+0.5, A, p 1.0000) PASS | 50.3 (-2.6, A+B, p 0.5048) PASS |
| wadi_tarfan KDF friendly | 47.7 (hostile) | 51.8 (+4.2, A+B, p 0.1371) PASS | 51.0 (-0.5, A, p 1.0000) PASS | 51.3 (+3.6, A+B, p 0.2022) PASS | 50.5 (-1.0, A, p 0.8776) PASS |
| wadi_tarfan Sarim friendly | 50.5 (friendly) | 53.6 (+3.1, A+B, p 0.3193) PASS | 52.6 (-1.0, A, p 0.8804) PASS | 54.9 (+4.4, A+B, p 0.1109) PASS | 52.6 (-1.0, A, p 0.8804) PASS |
| wadi_tarfan_l kdf/kdf | 50.5 (friendly) | 53.6 (+3.1, A, p 0.6024) PASS | 52.1 (+2.6, A, p 0.6785) PASS | 53.6 (+3.1, A, p 0.6063) PASS | 52.1 (+2.6, A, p 0.6752) PASS |
| wadi_tarfan_l KDF friendly | 44.5 (hostile) | 54.2 (+9.6, A+B, p 0.0017) PASS | 50.0 (-5.7, A, p 0.1263) PASS | 55.2 (+10.7, A+B, p 0.0008) PASS | 52.6 (-3.1, A, p 0.4614) PASS |
| wadi_tarfan_l Sarim friendly | 47.1 (friendly) | 51.8 (+4.7, A+B, p 0.1326) PASS | 51.6 (+5.2, A, p 0.2604) PASS | 51.0 (+4.7, A, p 0.3135) PASS | 51.6 (+5.2, A, p 0.2370) PASS |

Reading the trips:
- **Not significant.** None of the three trips is significant (p 0.18 to 0.62). Two fall on the one mirror cell already at 59.6% on dev,
  0.4 points under the bar the baseline clause needs before it can excuse a cell.
- **Which way the cells move.**
  - tel_marum KDF friendly moves toward level, 62.0 to about 52.
  - wadi_tarfan_l KDF friendly does NOT: it flips from 55.5% to the KDF end to 54.2% (A) and 55.2% (C) to the Sarim end. That is a
    9.7-point swing, p 0.0017 and 0.0008: the most significant move in the table, inside the bar only because the gate reads the
    leading end's share. It is absent in B, B+C and B+C held (§10.9), so it comes from the gated APCs and technicals (sim-guard F8).
- **Gate rule.** The bar stays as D11 set it, and the trip stands: a trip is the lead's to read (D13), not the builder's to explain
  away.

### 10.6 `pnpm playtest`

| Reading | dev | A | B | C | B+C |
|---|---:|---:|---:|---:|---:|
| exit | 0 | 1 | 1 | 1 | 1 |
| LADDER_CREDITS (pinned 11148) | 11148 | 11188 | 11204 | 11168 | 11194 |
| LADDER_STARS (pinned 113) | 113 | 112 | 112 | 112 | 112 |
| Plans that win all 30 seeds | 66/66 | 61 | 61 | 58 | **63** |
| Sweep wins over all sweeps (of 3540) | 3540 | 3509 | 3515 | 3516 | **3526** |
| Posture: easier / easier+relief / harder (of 65) | 65 / 65 / 65 | 63 / 64 / 56 | 64 / 64 / 59 | 65 / 64 / 59 | 65 / 64 / **63** |
| min_win_seconds floors within a quarter of the fastest win (of 48) | 48 | 45 | 46 | 45 | 46 |
| `gate apc_kipod` opens on time on every seed | yes | no (28/30) | no (28/30) | no (23/30) | no (25/30) |
| Posture monotone (of 65) | 65 | 62 | 63 | 58 | 62 |
| `mina_sahil_2_clearance` at max tier | VICTORY | DEFEAT (time) | DEFEAT | DEFEAT | DEFEAT |
| Other failures | none | beit_sahwan_breach: the medic check (treated 1, carried 0) and passive control seed 17 wins; roster max 31 to 30 | none | the medic check; ein_qasab_3 forward-camp pairing 29/30 | none |

Missions that miss a seed on the 30-seed sweep:

| Mission | A | B | C | B+C |
|---|---|---|---|---|
| bir_tarsha_2_foothold | 28 | 28 | 25 | 25 |
| jurf_nadi_4_subterranean | 28 | 28 | 28 | 27 |
| mina_sahil_2_clearance | 24 | 24 | 28 | 28 |
| bir_tarsha_4_clearance | 29 | 29 | | |
| tel_marum_2_foothold | 29 | | | |
| mina_sahil_1_buildup | | 28 | 28 | |
| ein_qasab_3_buildup, bir_tarsha_3_clearance, beit_sahwan_4_subterranean, wadi_halam_5_depot (bought aa_remetz) | | | 29, 29, 28, 29 | |

What this says:
- **The Lavi carries almost all of the campaign drift.** B (the tank alone) reproduces A's every-seed misses on bir_tarsha_2,
  jurf_nadi_4 and mina_sahil_2, the max-tier loss and the lost star.
- **Other types' turrets add only noise.** A's extra misses mostly come from the enemy technicals, gated as well, and from beit_sahwan_breach.
- **The misses scatter.** Seed sets differ between variants of similar strength, which is the shape of a scripted plan tuned to
  today's instant fire being perturbed, more than of missions becoming harder.
  - mina_sahil_2's plan (`plans/mina_sahil_2.ts`) moves the Lavi in phases keyed to "the Kornet is down" and focuses it by explicit
    `attack` orders on a schedule. A turret that needs 1 to 6 s to come round breaks the schedule.
  - Not traced to the tick: a one-mission harness trace with the Lavi's turret offset logged at each scheduled order is a build-slice task (T4).
- **Who re-tunes.** By D13 and the playtest rules this goes to the campaign designer and the lead, never as a tuning edit in the build.
- **The lost star is shared.** `jurf_nadi_2_foothold`'s lost star appears in every variant and also in PR 1915's drift (§12).

### 10.7 Formations, garrisons and versus rooms (the rules, unchanged from §2, restated for the reviewer)

- **Formations.** `fmPend` is called where a `fire` event is pushed, so a contact report waits for the turret: Column, Ambush and
  Attack drills fire later by the slew. No formation code changes.
  - The S4 build gate above is NOT a formation reading: its files play no formation, as the build arm requires (sim-guard F2).
    The formation reading is §10.9.3.
  - The `snapshot:witness` golden-formations row must still move every column (§5.2.6). Not run on the prototype.
- **Garrisons.** A garrisoned or carried unit is never gated or slewed (§2.4). No turreted type garrisons today, and the prototype
  keeps the guard.
- **Versus rooms.** No room code changes, because the field rides the roster as data. The gate runs in every room, so the versus
  reading above is the room's reading, and every open map is on the same footing (no `VERSUS_*` list changes). An Eitan or a
  technical in a room is gated in A and C, and not in B and B+C.


### 10.8 A question for the lead: one epoch per promotion, or one per behaviour change?

Two sim-guard readings disagree, and this design does not settle it (the factory manager asks the lead with the epoch-8 batch).

| | Reading 1 (sim-guard on PR 1968, 13 Dec) | Reading 2 (sim-guard on this spec, 14 Dec, F9) |
|---|---|---|
| Claim | One epoch 8 can cover PR 1968 and GH-2206, if both land before the next dev to main promotion | Sharing a number between behaviour changes is a NEW policy, not in `sim-epoch.ts`'s rule |
| Reasoning | Only the save check reads the epoch, and saves that matter come from main, which is at 7 | Every behaviour change in the file's history took its own number (6, 7); only no-behaviour commits shared |

**The recommendation (the factory manager's, which this design adopts):** one SIM_EPOCH bump per PROMOTION that changes behaviour,
shared by every behaviour change that lands in it.
- **Why:** the saves that matter are made on released builds (main), which is at epoch 7, and a dev-only save made between two
  changes is not a supported case.
- **What it costs:** a rule line in `sim-epoch.ts`, and the history line names every change the number covers.
- **The alternative:** one bump per behaviour change (8, 9, 10...). It costs a retired and re-made old-save fixture pair and a
  history line for every change, and a save made on dev between two changes is refused rather than mis-resumed.

Under the recommendation the turret could share a promotion's number. §12 says why it should still not share THIS batch.

### 10.9 The corrected variant, "B+C held" (after sim-guard's review)

**10.9.1 What changed.** It is B+C with three fixes (prototype 573ad6378, also never pushed):
- **F3, the free hold.** The absolute step is clamped to `[min(0, h - cap), max(0, h + cap)]`, so a hull faster than its turret never
  drags it past the target.
  - Traced on the 90-degree case: the turret now reads 0.0 degrees off from the first shot (tick 107) until the hull settles.
    Plain B+C was dragged to 9.0 to 9.5 degrees off and back.
  - First fire is unchanged (5.35 s and 6.65 s).
- **F4.** `h` is a local of the caller, so there is no instance field and no new snapshot row beyond §2.3's two.
- **F6.** An air target never claims the slew, so a drone in coax reach cannot pull the 120 off the house it is shelling.
  - Not yet in the prototype: slot 0's structure or breach bearing outranking slot 1's ground target. That goes into T1, with a
    constructed test.

**10.9.2 The reading** (same seeds and instruments as §10.2):

| Reading | dev | B+C | **B+C held** |
|---|---:|---:|---:|
| `balance` | all met | identical to dev | **identical to dev** |
| S1 `spike x2 FLANK vs lavi` deaths, ttk | 0.04, 62.5 s | 0.12, 38.5 s | 0.12, 38.5 s |
| S4 build gate (24 cells): PASS / base outside / TRIP | n/a | 18 / 5 / 1 | **18 / 6 / 0** |
| wadi_tarfan_l KDF friendly (F8's flip) | 55.7 KDF | 52.6 | 52.6 (−3.1, p 0.47): no flip |
| LADDER_CREDITS / STARS | 11148 / 113 | 11194 / 112 | 11224 / 112 |
| Plans winning all 30 seeds | 66 | 63 | 62 |
| Sweep wins (of 3540) | 3540 | 3526 | 3525 |
| Posture easier / easier+relief / harder | 65 / 65 / 65 | 65 / 64 / 63 | 64 / 64 / 61 |
| min_win floors (of 48) | 48 | 46 | 47 |
| apc_kipod gate on time | 30/30 | 25/30 | 26/30 |
| Every-seed misses | none | bir_tarsha_2 25, jurf_nadi_4 27, mina_sahil_2 28 | bir_tarsha_2 26, jurf_nadi_4 28, mina_sahil_2 28, mina_sahil_3 29 |
| Other | | jurf_nadi_2 1 star; mina_sahil_2 max-tier loss | the same two |

The versus reading is the cleanest of all five variants. The campaign reading is close to B+C's, but its ladder drift is larger
(+76 against +46) and posture harder is 61 against 63. Whether that is seed scatter is the builder's judgement, so the campaign
designer reads both columns.

**10.9.3 Formations (sim-guard F2).**
- **The run:** `versus:probe --formation=attack` (both ends in Attack) on the same fresh set-A seeds, on dev and on B+C held, each
  judged by the S4 formation gate (`--end=both`) against its own no-formation files.
- **Dev:** 10 PASS, 2 PASS base outside, 9 RERUN, **3 TRIP**.
- **B+C held:** 10 PASS, 3 PASS base outside, 9 RERUN, **2 TRIP**.
- **Read this first:** dev itself trips on these fresh seeds, before any turret. This is a finding about formations, outside this
  slice, and it goes to the lead (see the report). The turret changes which cells trip:

| Cell | dev: none to Attack | B+C held: none to Attack |
|---|---|---|
| tel_marum Sarim friendly | 45.3 to 86.5 (+41.1) TRIP | 53.1 to 88.5 (+35.4) TRIP |
| beit_sahwan_outskirts KDF friendly | 55.2 to 66.7 (+11.5) TRIP | 54.2 to 72.4 (+18.2) TRIP |
| milh_flats_l KDF friendly | 60.4 to 70.8 (+10.4) TRIP | 60.9 to 69.8 (+8.9) PASS (base outside) |

**Paired across builds** (sim-guard's re-review: vsFA dev against vsFA B+C held, cell by cell, the build arm's pairing in the
formation world): no cell moves significantly. The largest are long_crest kdf/kdf 51.6 to 42.7 (−8.9, p 0.07), long_crest Sarim
friendly −7.8 (p 0.09) and rujm_sawda kdf/kdf −7.3 (p 0.15). That paired reading, not the comparison of trip sets above, is what
says the turret leaves the formation world's balance where it was. Set B was not played for the nine RERUN cells, so this is a set-A reading.
`pnpm snapshot:witness` was not run, because the prototype has no snapshot rows.

**10.9.4 Every test the build moves (sim-guard F1).** The full `vitest run` on B+C held against dev, same machine. Dev's own 10
failing files (art and mesh environment) fail on both. 24 files fail only on the prototype:
- **Pins and replay hashes that must be re-derived with reasons** (the latch folds at tick 0 in every room):
  - `match-world`, `versus-force` and `per-seat-types` (the versus mirror pins);
  - `room-capacity` (the 256-room tick-0 digest);
  - `versus-modes` (`FLAG_V1_GAME_PIN`);
  - `versus-breach`;
  - `coin-claim` (its replay hash);
  - `sim_epoch` (the fingerprint);
  - `runtime_digest_shipped` (the old-save fixture plays differently, so it is retired and re-made with the epoch);
  - the net `snapshot-witness` (the format pin).
- **Red only because the prototype has no snapshot rows:** `snapshot-schema` (sim), `snapshot-rejoin` (app and tools),
  `mission_save_campaign`, `agent-client`, `soak`, `validate_versus_modes`. They go green with §2.3's rows.
- **Behaviour assertions that flip.** These are findings for the lead, not re-pins:
  - `arena`: rush over passive no longer scores 1.0 on its seed;
  - `commander-scenarios`: the commander's defend scenario no longer stands with more units on seed 4 (37 against 37);
  - `spend-oracle`: Bir Tarsha II no longer wins every seed with nothing refused;
  - `bir_tarsha_blades`: the naive attack-move loses 4 blades, the bound is under 4;
  - `bir_tarsha_commander`: seed 6 wins in 105 s, outside its pinned times;
  - `special-units-probes`: the max-tier switch no longer changes the camo-Lavi row;
  - `versus-probe`: the seat-table game's decided winner moves.

  sim-guard's run on plain B+C also flipped `players` "rush beats passive" and `commander-probe`'s passive baseline. They do not flip
  on B+C held, so they read as seed-level.

**10.9.5 Design corrections from the review, for T1.**
- **F5.** The slew credits only the combat aim's hull turn. Turns made later in the tick (`stepFormationFacing`, `stepMovement`)
  leave the turret holding world azimuth for free, which is variant A's behaviour. It is deterministic, and T1 pins it with a test.
  A body-aimed type's combat turn is rewound by `stepMovement`, so T1 asserts no turreted type is `bodyAimed` (none is today).
- **F7, a target that flips.** `selectTarget` has no stickiness. T1 adds a constructed case of two targets alternating on different
  bearings, and if the gate starves, a hold-the-last-target rule, measured.
- **F7, a firepower kill.** It freezes the turret where it stands (the early `continue`). That is legitimate; it is now stated, and
  T1 tests it.
- **F7, the Remetz.** It is `can_target: air` only, so D8's dwell gate is a no-op in v1, and the beam-cut rule in §2.4 is not built
  until a ground beam exists.
- **§4's drawn bound under hull-relative traverse** is `TURRET_FIRE_TOL + (hull + traverse) / 20` a tick: 3 + 3.5 = 6.5 degrees for
  the Lavi, not 4.5.

---

## 11. The options the numbers force, and the recommendation (D15)

The trade the numbers force is realism against reach. Every variant buys the same headline ("a flanked Lavi replies late, so
flanking pays": the S1 rows are identical). They differ in how many other things they disturb, and in how real the slew is.

**D15-A, as ruled (all eleven types, absolute rate).**
- For: the ruling as written.
- Against:
  - the most campaign drift (posture harder 56/65, 3509 sweep wins);
  - a versus trip;
  - two extra failures in beit_sahwan_breach, from gating the enemy's technicals;
  - the Raid rows move.
- Its absolute rate also makes the turret SLOWER than the hull it sits on (Lavi turret 30, hull 40 on dev): a stationary Lavi's hull
  arrives on the target before its gun does.

**D15-B, the main battle tank only (absolute rate).**
- For:
  - the only variant that passes the S4 gate outright;
  - `balance` identical to dev;
  - the flank gain is the same as A's, because the Lavi is where it matters.
- Against:
  - the same campaign misses as A on the Lavi missions;
  - the turret is still slower than the hull;
  - the APCs and technicals keep snapping their weapons (the drawn barrel still needs fix A of the probe for them, GH-1889's R2 option).

**D15-C, hull-relative traverse (all eleven types).**
- For: the realistic model. A stabilised turret's ring motor turns against the hull, so when the hull pivots toward a threat the
  turret's world rate is traverse plus hull: 70 degrees a second for a Lavi, a 90 degree swing in 1.2 s rather than 2.9 s.
  - Stabilisation holds the line when the hull turns away only while the hull is no faster than the ring. Where the hull is faster
    (the Lavi: 40 against 30), the plain hull-relative clamp `[h - cap, h + cap]` DRAGS the turret past its target after the first shot
    (sim-guard F3: up to 9.5 degrees at 90, about 18.5 at 180; the coax falls silent for 18 ticks at 7 tiles). The corrected rule is
    a FREE HOLD, `[min(0, h - cap), max(0, h + cap)]`: the ring can always hold its world azimuth. That is "B+C held", §10.9.
  - On the move, with the hull on the march, it is the bare traverse rate, as in A.
- Against:
  - the most every-seed misses (8 plans), although total sweep wins match A and B;
  - a marginal versus trip;
  - the medic check in beit_sahwan_breach;
  - the Raid rows move.
- The rule change is one line in the slew (the absolute step lies in `[h - cap, h + cap]`, where `h` is this tick's hull turn), and
  D5 still reads "stabilised".

**D15-B+C, the Lavi only, hull-relative.** (Superseded by B+C held, below: plain B+C drags the turret, sim-guard F3.)
- For:
  - the best campaign reading of the four: 63 plans whole, 3526 sweep wins, posture harder 63/65, no extra failure;
  - `balance` identical to dev;
  - the realistic slew;
  - the same flank gain.
- Against:
  - one non-significant versus trip on the cell already at 59.6% on dev, which the lead reads under D13;
  - the APCs and technicals keep the presentation fix only.
- Its misses: bir_tarsha_2 (25), jurf_nadi_4 (27) and mina_sahil_2 (28). These, the max-tier loss, the star, the ladder (+46), the
  apc_kipod gate and two min_win floors go to the campaign designer, as plan re-authoring, before the build's re-pins.

**D15-B+C held, the Lavi only, hull-relative with a free hold (recommended; §10.9).**
- For: everything B+C had, without the drag. `balance` is identical to dev, the S4 build gate has 0 trips, and F8's wadi_tarfan_l
  flip is gone.
- Against: the same campaign misses as B+C within seed scatter (four plans, the star, the max-tier loss, +76 on the ladder). The
  seven flipped behaviour assertions of §10.9.4 go to the lead.

**Recommendation: D15-B+C held.**
- Build T1 with the hull-relative free-hold slew (§10.9.1, plus the §10.9.5 corrections) and T2 with the two Lavi rates only.
- Keep the field on every other type as a later data-only slice, read on its own.
- Hand the three plans and the ladder to the campaign designer in the same build, and re-pin only what the lead accepts.
- If the lead prefers the ruling's reach (all eleven types), take C over A: it is the same reach with the real slew.

**On "defaults by class".**
- Recommended: no class default. A type with no `turret_traverse_deg_s` has no sim turret, which keeps adding a unit pure data
  and keeps B+C's scope exactly the two tanks.
- The alternative: a default per role in `tuning.ts`, say MBT 30, IFV 40, RWS 60, pintle 90. That would silently give every future
  vehicle a gate it was never measured with.

## 12. The epoch-8 batch (PR 1968, GH-2206, PR 1915)

**It should take its own number, not share the batch's.** (Corrected after sim-guard's review, F9.)

- **The rule.** `sim-epoch.ts` bumps the epoch in the commit that changes behaviour or moves the snapshot digest. Every
  behaviour change in its history took its own number (6 for the rescue rejoin, 7 for the breach fix); only commits with no behaviour
  change shared one. Nothing in the rule says the epoch only has to differ between main and a promotion: "several behaviour changes
  share one number because no promotion falls between them" would be a NEW policy, and it is the lead's to make, for this batch
  and for PR 1968 and GH-2206 alike.
- **The turret bumps in any case:** two snapshot rows, a new `tuning.ts` constant, a new pin world. §10.8 puts the per-promotion
  alternative to the lead. Under it the turret could share a promotion's number, but the reasons below still keep it out of THIS
  batch.
- **The record.** It would be `{ epoch: 8, fingerprint: <recomputed> }`:
  - with PR 1915 in the batch, the fingerprint must be recomputed on the combined tree (1915 moves four pins and the format pin, and the turret adds a
    constant and a pin world);
  - without 1915, it is the turret's own (3592565854 plus the new pin world).
- **The overlap.** The drift overlaps the batch's:
  - `jurf_nadi_2_foothold`'s lost star: here, and PR 1915. LADDER_STARS 112 in both, from one star or two.
  - `bir_tarsha_2_foothold`'s every-seed set: PR 1915 misses {16}, the turret 2 to 5 seeds.
  - `jurf_nadi_4_subterranean`: PR 1968's floor and GH-2206's roster, and the turret's misses.
  - `mina_sahil_1_buildup`: PR 1915 misses {9}; B and C miss 2.
  - The credit ladder: 1915 −37, 1968 0, 2206 +6, the turret +20 to +56.

  The combined drift is unmeasured, and a batch would need it read on one tree before any re-pin.
- **The timing.** The turret build is four slices (T0 is done, T1 to T4) plus the campaign designer's plan re-authoring. Holding
  1968, 2206 and 1915 for it delays three ready rulings by weeks.
- **Recommendation.**
  - Let the epoch-8 batch land without the turret.
  - The turret build takes the next number (9) over whatever dev holds when it lands, and writes its own history line.
  - If the lead wants one batch anyway, the combined tree is measured once, every instrument above plus 1915's own reds, before
    anything is re-pinned.
