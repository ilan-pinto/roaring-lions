# Real turret traverse in the sim (GH-1889): design

Status: DESIGN, RULED. This PR changes no code, no data and no pin. It is a docs file. The build is scheduled after Sunday's release
(the lead's ruling, 1 Dec 2026).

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
  for an ifv_namer, over 2.4 s for a 132 degree swing at the Lavi's 55 to 60 degrees a second.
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
- **The fold.** `hash()` appends `hashArray(h, turretFacing)` over the `count` live slots, behind `turretLive`, after the last
  existing live fold. A world that registers no traversing type hashes as it does today. A world that registers one (every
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
  `dev` holds when it lands. Other pending sim slices also bump it: PR 1887 moves it 3 to 4, so the build rebases onto whatever
  is current and writes the history line for the number it actually takes. The `fingerprint` follows the pins and `tuning.ts`.

### 2.4 The acquisition rule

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
   median) and deaths a run within the probe's own seed noise: with the turret seeded on the hull, it should read unchanged.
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
- **Pins.** Every world that registers a traversing type moves its hash once. `determinism.test.ts`'s pins that include a vehicle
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
