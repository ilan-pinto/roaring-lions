# The foot anti-aircraft missile team (`inf_aa_missile`): a design (GH-2797, part of GH-709)

Status: **PROPOSED, design only.** No code, data, tuning or art is changed by this document.
Issue: GH-2797. Parent: GH-709 (the credit-only special units). Date: 2026-12-20. Author: a factory builder (Claude).
Resumes: `docs/superpowers/specs/2026-10-22-special-units-design.md` §1.3, held by the lead's ruling Q3 (22 Oct) "until E6"
(GH-274). E6 has shipped `drone_swarm` and `aa_remetz`. Unit 8, `inf_rifle_camo`, stays not built (ruling Q9); this
document does not reopen it.
Read for it: the GH-709 design and its rulings, `docs/campaign/special_units/gh709/numbers.md`, the E6 design
(`2026-09-29-e6-charge-swarm-laser-design.md`), and the `infantry-movement` and `rts-art-direction` skills.

---

## 0. The answer in brief

- **What it is.** A two-man KDF missile team that shoots only at aircraft: the mirror of Sarim's `manpad_team`.
  - The ability is schema data that already exists: `can_target: ["air"]` on an `atgm`-class weapon. The sim already
    honours it (`packages/sim/src/sim.ts:8560`).
  - **No engine change is needed** for the unit as drafted. The build is content (R3) and art (R6), plus the test and
    registry edits any new foot team brings (section 7).
- **What it adds, measured against the sim's own rules** (section 1). The result is less than the 22 Oct draft hoped:
  - **Others already shoot at aircraft.** The KDF's rifles and machine guns can, and so can the `at_team`'s Spike
    (`can_target` ground and air, range 13, 5 rounds a minute).
  - **Its hit edge over the Spike is modest, and only at long range.** The `atgm` class barely loses accuracy with range
    (`FALLOFF_SCALE` 0.25, `tuning.ts:56`). The AA team's hit chance reads 0.63 and 0.58 at 10 and 12 tiles, against the
    Spike's 0.48 and 0.39. At 7 tiles it is 0.69 against 0.62, and there the Spike's faster fire makes it the better killer.
  - **It does not find aircraft any sooner.** `sensors.thermal` is stored by the sim (`sim.ts:1169`) and read by nothing
    in it; detection is `optics × signature / distance²` (`sim.ts:7526-7528`). Alone, the team identifies a diving
    `loiter_drone` at about 2.2 tiles, inside its own 2-tile minimum range. So it can fire at one only when the rest of its
    side has already identified it.
  - **It is not the answer to the swarm.** By E6's design an aimed hit removes at most one member, at 0.08 of the hit
    chance; the `aa_remetz` laser is the swarm's answer.
  - **What is left:** a missile that never spends itself on a ground target, so a force's Spikes stay free for armour, and
    a modest long-shot edge on what its side can already see.
- **This is the same finding that set the unit aside twice before.** The 2026-09-13 star-unit design rejected a dedicated
  AA unit as near-idle (its G6, `docs/campaign/special_units/design.md:247`), and ruling Q3 held it for E6. E6's laser took the swarm, and enemy air is still 7 placements
  in 49 missions. **Decision D1 recommends keeping it held**, and offers two ways to build it if the lead wants it in the
  Store: as drafted, or with a real air-search edge (an R4 slice).
- **If it is built:**
  - **Price:** credit-only, `unlock: { "price": 4000 }`, the bought-only floor, with no Conduct route. It can also be bought
    with Roar coins in single player. It is on no doctrine menu, is held out of versus, and no mission fields it.
  - **Cost curve:** a scratch copy of the drafted stats fits at +0.7% (expected 238 against a cost of 240; the band is
    ±18%).
  - **Art:** 0 Meshy credits on the recommended route, a composite on the Zaron precedent. One Meshy launcher part is the
    fallback: 25 credits planned, 50 at most, announced first.
- **Build.** Three slices, plus two optional R4 slices, each with its gates (section 7). **Eight decisions for the lead** close
  the document (section 8).

---

## 1. Role and counters, against what ships

### 1.1 The air it would face

Enemy air ships in three types, placed in 7 of 49 missions:

| Type | Side | hp | Armour | Speed (t/s) | Signature | Placed in |
|---|---|---|---|---|---|---|
| `loiter_drone` | Sarim | 70 | 0 | 3.1 | 0.25 | `beit_sahwan_3_clearance`, `khan_rafid_3_clearance`, `umm_zeitoun_4_clearance` |
| `drone_swarm` (E6) | Sarim | 180 (12 × 15) | 0 | 2.6 | 0.6 | `ein_qasab_2_foothold`, `umm_zeitoun_2_buildup`, `wadi_halam_3_counterraid` |
| `paramotor` | Ashwar | 130 | 0 | 2.8 | 0.7 | `beit_sahwan_1_recon` |

All three are soft (armour below `SOFT_ARMOR_LIMIT`, `sim.ts:1081`), so a hit does its damage directly, with no
penetration roll, and one missile from either team kills a drone or a paramotor. No enemy helicopter ships. In versus,
the Sarim doctrine menu (`data/doctrines/sarim.json`) has no aircraft at all.

### 1.2 Identification comes first

A unit fires only at a target its side has identified (confidence 0.70, `IDENTIFIED_AT`, `tuning.ts:12`). Confidence
builds by `c += (1 - c) × p` each tick (`sim.ts:7975`), with `p = 1 - expNeg(K_DETECT × strength × DT)` and
`strength = optics × signature / (distance² × occlusion)`.

The table below is a float estimate of the distance at which an aircraft flying straight at the observer first reads as
identified, with the moving-signature multiplier 1.5 (`MOTION_SIG`, `tuning.ts:42`). The dive starts at 16 tiles, the observers stand
at one point, and the three-observer column sums their strengths, since contact is held per side. The build's probe measures the real values.

| Aircraft | AA team alone (optics 1.3) | Spike team alone (optics 1.1) | Three observers at optics 1.3 |
|---|---|---|---|
| `loiter_drone` (0.25, 3.1 t/s) | 2.2 tiles | 1.9 | 5.3 |
| `paramotor` (0.7, 2.8 t/s) | 5.4 | 4.8 | 9.7 |
| `drone_swarm` (0.6, 2.6 t/s) | 5.1 | 4.6 | 9.4 |

Even optics 6.0, three times the best KDF eye (`recon_drone` 2.0), would identify a diving loiter drone at only 6.9 tiles,
and optics is a sense against every target, so raising it makes the team a ground spotter as well. The team's range is
used only on what its side's picture already holds: a `recon_drone` overhead, several units watching, or an aircraft that
lingers.

### 1.3 How it counters each air unit

| Air unit | The team against it | Why |
|---|---|---|
| `loiter_drone` | **Only with help.** | Alone it identifies the drone inside its own minimum range, so it never fires. With the side's eyes it gets about one shot, because the drone covers 5 tiles in 32 ticks and the team reloads in 400. The Spike team fires 5 a minute against 3, so it is no worse here |
| `paramotor` | **Fair.** One hit kills it (320 against 130 hp). | It is identified at about 5.4 tiles alone, or farther with help, where the AA team's long-range hit chance is the better one. Rifles can kill it too |
| `drone_swarm` | **Poor, by design.** | An aimed hit on a swarm removes at most one member (`applyDamage`, `sim.ts:10190-10199`), and every aimed shot at it is multiplied by `swarm.hit_mult` 0.08 (`sim.ts:9423-9426`). At accuracy 0.75 that is about one member per 17 missiles. The swarm is the `aa_remetz` laser's job (range 9, 40 bursts a minute, no roll). Decision D4 asks whether to change that and recommends not |

### 1.4 What it adds beside its siblings

| | `inf_aa_missile` (drafted) | `at_team` (Spike, KDF) | `aa_remetz` (laser, KDF, E6) | `manpad_team` (Sarim) |
|---|---|---|---|---|
| Targets | air only | ground and air | air only | air only |
| Range / effective (tiles) | 14 / 12 | 13 / 7.2 | 9 / 9 | 13 / 11 |
| Hit chance at 7 / 10 / 12 tiles (accuracy × range falloff only; cover, suppression and veterancy left out) | 0.69 / 0.63 / 0.58 | 0.62 / 0.48 / 0.39 | 1.0, no roll, inside 9 | 0.63 / 0.57 / 0.52 |
| Damage, rate | 320, 3/min | 400, 5/min | 80, 40/min | 420, 3/min |
| Optics, sight | 1.3, 13 | 1.1, 9 | 1.4, 12 | 1.2, 12 |
| Body, abilities | 2 figures; `garrison`; embarks | 2 figures; `garrison` | wheeled hull, hp 1,100 | 2 figures; embarks |
| Logistics, unlock | 240, price 4,000 | 236, starting unit (no unlock) | 350, Conduct 85 or price 470 | 210, enemy |

**The honest niche.**
- **Against the Spike team.** The two are close. The AA team reaches 1 tile further and hits better at 10-12 tiles. Below
  about 9 tiles the Spike, firing 5 a minute, is as good a killer of a single aircraft. The AA team's one clear gift is that
  it never fires at a ground target, so it neither spends missiles on infantry nor reveals itself to them.
- **Against the laser.** It reaches 5 tiles further, goes where wheels cannot (boulders, `b`; marsh, `~`; buildings), rides
  in a Namer, and costs 110 fewer logistics. But it cannot touch a swarm, and it fires one round where the laser fires 40.

## 2. Stats on the cost curve

These are the 22 Oct draft (special-units design §1.3), checked against what has shipped since. Every number is a
placeholder for the balance gate (the lead's numbers gate, as in GH-709 Phase 1). Integers and two-decimal fractions only;
the sim reads them through `fx.from` at load, as it does for every unit.

| Field | Value | Note |
|---|---|---|
| `role` | `aa` | Not in `FOOT_ROLES`, so `mobility.wheeled: false` and `hull.can_embark: true` are authored, as `manpad_team`'s are |
| `cost` | logistics 240, build 18 s, population 1 | The draft's 240. The cost curve sees neither `can_target` nor class (E6 §1, `validate_balance.py` `offense_score`), so this is fitted as an `atgm` weapon |
| `hull` | hp 340, armour 10/10/10, crew 2, `figures` 2, suppression resistance 0.5, `wounds` as `at_team` (`wounded_kdf`, 0.6, 60 s) | The draft said "three-man". The siblings draw 2 figures, and a two-man team (gunner and team leader) is decision D2 |
| `mobility` | speed 0.7 t/s, `wheeled: false` | `at_team`'s pace |
| `sensors` | optics 1.3, sight 13, `thermal: true`, signature 0.4, `firing_signature_mult` 5.0 | The firing multiplier is the siblings' 5.0: a launch is seen. `thermal` is stored and read by nothing in the sim today (`sim.ts:1169`); only the Store card shows it. S5 is the way to give it meaning |
| `weapons[0]` | `aa_missile`: type `atgm`, range 14, effective 12, accuracy 0.75, penetration 60, damage 320, suppression 10, rof 3, min range 2, `can_target: ["air"]`, `collateral_risk` 0.05, no `splash_tiles` | Penetration 60 matters only against a hard aircraft (section 6, the mirror room) |
| `abilities` | `["garrison"]` | It fires from a building like any team (`fires_from_building` defaults true; it is not a mortar or rocket, so `validate_garrison.mjs` asks nothing) |
| `unlock` | `{ "price": 4000 }` | Bought-only: price alone, no `roe_rating_min` (`common.schema.json` `unlock.price`) |
| `name`, `blurb` | from the names screen (decision D7) | |

**The cost curve.** A scratch copy of this table, fitted with `python3 tools/validate_balance.py --units data/units --also
<dir> --report` on today's dev, reads power 0.7, cost 240, expected 238: **+0.7%**, inside the ±18% band (48 units fitted,
gate passed). `manpad_team` reads -9.9% on the same run. The lead's numbers gate is still to come.

**Price.** 4,000 is the floor of the bought-only band (4,000-8,000, `gh709_staged.test.ts` `BAND`). It is the rule that a
bought-only unit is never cheaper than the dearest earned one, and it ranks this unit with the grenadier and the robot dog
as the narrowest of the specials. That is 0.36 of today's `LADDER_CREDITS` (11,171, `tools/src/backtest/playtest.ts:4226`).

**The ability is data.** `can_target: ["air"]` is the whole of it. `engageable` gates on `isAirborne(t) ? canTargetAir :
canTargetGround` (`sim.ts:8560`), and target selection, focus fire and the attack order read the same flags
(`sim.ts:12311`, `13423`, `13659`, `13694`, `13718`). `manpad_team` and `aa_remetz` already ship the same way. No schema
field is added.

### 2.1 The probes (report-only, the GH-709 pattern)

These are added to `pnpm --filter @lions/tools su:probes` as probe 3. They are written as tests of D1's risk, not as claims
expected to pass: section 1 predicts that 3a fails alone, and the lead decides on the readings.

| Probe | Set-up | Claim to freeze |
|---|---|---|
| 3a: the diving drone | One `loiter_drone` launched at a parked `mbt_lavi` from 16 tiles; the team 2 tiles behind the tank; 30 seeds; alone, then with a `recon_drone` overhead; against `at_team` in the same seat | Kills before the strike, per seat. Predicted: about 0 alone for both teams; with the recon drone, the AA team no better than the Spike |
| 3b: the long shot | A `paramotor` crossing at 8, 10 and 12 tiles, a `recon_drone` holding it identified | Hit share per range. Predicted: AA ahead at 10 and 12 (0.63 and 0.58 against 0.48 and 0.39), level by 7 |
| 3c: the swarm (a control) | A `drone_swarm` diving on the team's own position | Members removed per minute, reported. The claim is that it stays below 2, so the team is shown not to be a swarm answer |
| 3d: ground silence | A `sarim_rifles` squad walking past at 6 tiles | No missile is fired at it. A one-line mutation that adds `"ground"` to `can_target` must turn this red |

---

## 3. Where it appears

- **The brigade Store,** as a bought-only special: credits on the brigade screen, and Roar coins in single player
  (`stores-model.ts` prices every bought-only unit at `coinPrice(price)`; the 25 Oct ruling).
  - A bought one is buildable at any camp on a `resources` mission, and nowhere else (GH-709 design §1, "the store").
  - Of the 7 missions with enemy air, 6 have `resources`. `beit_sahwan_1_recon`, the paramotor's mission, does not.
  - The Store's "Hurt by" table is regenerated (`pnpm store:threats`).
- **No mission fields it.** The ladder, `GATES` and `LADDER_CREDITS` must not move, as in E5 and GH-709.
- **Not on a doctrine menu, and held out of versus** (decision D6). It is added to `VERSUS_HELD_UNITS`
  (`packages/app/src/net/versus-roster.ts`), beside the other GH-709 specials, so that no versus pin moves.
  - The Sarim menu has no aircraft, so in a KDF v Sarim room the team would have nothing to shoot.
  - In a KDF mirror room it would face `heli_peten` (hp 640, side armour 28, which penetration 60 defeats). That is a
    versus design of its own, for later.

---

## 4. Art

### 4.1 The route

| Route | What | Meshy credits | Verdict |
|---|---|---|---|
| **A (recommended)** | A composite on the Zaron precedent (`at_nlos_team`: "`mortar_team`'s crewman bake and the Meshy launcher's, in one atlas", `validate_mesh_assets.py` `TEXTURED_INFANTRY_EXEMPT`). Here: a shipped KDF crewman bake (`mortar_team`'s or `inf_squad`'s, not `at_team`'s; see 4.3) and a procedural launcher tube built in Blender code. The tube is a plain cylinder with a grip, a front cap and a sight box, untextured and coloured at runtime from the role ramp (no flags, insignia or text) | **0** | No spend. The tube is simple geometry, and the house has grafted procedural parts onto shipped figures before (the Spike's sight box and binoculars, GH-1706) |
| B (fallback) | One Meshy launcher part (the "drone part" class, bible §4: preview and remesh), through `pnpm meshy`, its prompt written by an Opus agent at high effort, each call announced in the ledger first, then composited as in A | **25 planned, 50 at most** | Only if the art inspector judges A's tube out of register beside the Zaron and Spike launchers |
| C (not recommended) | A whole new Meshy team (the GH-709 plan's "35 / 75") | 35 / 75 | Its figures would be a third body style beside shipped KDF teams, and the composite routes already reach the look |

Decision D5 asks for route A, with B approved as its fallback. GH-709's approval (Q14) was 280 credits planned and 600 at
most. Whether B's 50 fits inside what remains of it is read from the ledger at build time, not assumed here.

### 4.2 The mesh contract

- `art/meshes/inf_aa_missile.glb` with its `.blend` source. It needs an entry in `packages/app/src/mesh-catalogue.ts`
  (`faction: 'kdf'`), a portrait from `tools/render_unit_portraits.py`, and a place in `TEXTURED_INFANTRY_EXEMPT` (it ships
  the crewman bake) with its TypeScript twin set.
- **The pipeline in its load-bearing order:** kit and rig, export, hands (if it joins `HANDS_TEAMS`), motion, gait,
  elbow, encode.
  - Bones and clips are authored in code, never hand-posed.
  - Binding is rigid, one part to one bone.
  - `rig.py`'s `PART_BONE` gains the tube, and `rig.py` raises until it does.
- **Clips:** `idle`, `move`, `fire`, `moveFire`, `down`, `wreck`.
  - `tools/src/mesh_roster.test.ts:123-136` fails a team GLB with neither `down` nor `wreck`.
  - `tools/src/mesh_gait.test.ts` holds the rule that every armed walker ships `moveFire`, and counts the files that do.
  - The team gets an entry in the per-team motion table, `tools/src/meshes/motion/teams.ts`, beside `manpad_team` (`:163`)
    and `at_nlos_team` (`:230`).
- **Poses**, from the lead's Spike rulings of 28-30 Nov (memory of PR 1876) and the infantry bar:
  - the tube rides the right shoulder, forward of the joint;
  - **the gunner kneels to fire**, within the sim's 0.2 s kneel window (infantry-movement, pitfall 3);
  - in `fire` the tube is raised about 35-45 degrees, so it reads as aimed at the sky, never level at a tank;
  - the team leader stands beside him with binoculars raised, the spotter pose approved for the Spike.
  These are proposals: the lead approves the pose numbers and a crop before any render.
- **Below ground:** nothing may be drawn under it (`tools/src/mesh_gait.test.ts`). The gait is measured, not declared.
- **Texture budget:** inside the infantry class's 32 MiB / 3072 px ratchet (`validate:meshes`).

### 4.3 The silhouette check against its siblings

`pnpm validate:meshes` fails any two meshes whose silhouettes overlap above `IOU_LIMIT` 0.88 (`tools/validate_assets.py:35`,
pairwise in `check_collisions`).
- **The risk:** the nearest sibling is `at_team`, two KDF figures with a shouldered tube. A crewman bake taken from
  `at_team` itself would come close to that limit. Hence route A's other crewman.
- **What separates them:**
  - the AA tube is longer and thinner, with no tripod and no side sight box;
  - it is carried muzzle-up at the port in `idle` and `move`, where the Spike rides level on the shoulder;
  - in `fire` it is raised about 40 degrees.
- **The pairs the export reports:** `at_team`, `at_nlos_team`, `manpad_team`, `rpg_team` and `inf_squad`. The art
  inspector's intake reads the same pairs side by side before an R6 PR opens.

### 4.4 The rts-art-direction checks

- Team colour comes at runtime and is never baked.
- The launcher's value must separate from the uniform at play zoom: a darker tube against olive, with a lighter front cap.
- The bake's albedo stays inside the infantry PBR bands the roster already holds.
- No red-cross, flag or text detail.

---

## 5. Strings

- **One new chrome key:** `weapon.aa_missile`, beside `weapon.manpad` ("Shoulder-fired anti-aircraft missile") and
  `weapon.spike_atgm`. Proposed English: `Anti-aircraft missile`. It goes in all five catalogues,
  `packages/app/src/i18n/{en,de,es-ES,fr,ru}.json`, as `weapon.manpad` is. Only the English key is gated
  (`weapon-name.test.ts`); the four others follow the house habit.
- **The name and blurb** live in the unit's JSON, like every unit's. Each locale's `data/locales/<lang>/units.json` gains an
  entry, `en` included, as `at_nlos_team` and `aa_remetz` have.

| Key or field | English (proposed) |
|---|---|
| `weapon.aa_missile` | `Anti-aircraft missile` |
| unit `blurb` | `Kills a drone or a paramotor with one missile, once your force has spotted it. Useless against the swarm: that is the laser's job` |
| Store card "Hurt by" | generated by `pnpm store:threats`, no hand text |

The dock shows the tag `garrisons`, from the `garrison` ability (`packages/app/src/ui/dock-model.ts:177-182`). It has no
"air only" tag. One would have to be derived from `can_target`, which is app work left out of v1; the blurb says it instead.

The display name goes to the names screen (decision D7). It must not be a real weapon system's name, which rules out
"Stinger", "Kela David" and the like. `gh709/names.md` already records "Kela" against the grenadier, so it is not free either.

---

## 6. Determinism, epoch and versus

- **The golden hash does not move.** `packages/sim/src/determinism.test.ts`'s world is hand-built and registers no new type.
- **The sim epoch.** `data/units/` is in `SIM_CONTENT_DIRS` (`tools/src/sim_epoch.test.ts:63`), so landing the JSON moves
  the content fingerprint. The landing commit edits `SIM_EPOCH_RECORD` and writes a history line in
  `packages/sim/src/sim-epoch.ts`. **For S1-S3 the epoch stays** (S5 bumps it; see section 7): no shipped mission or versus room fields the unit, so no save
  plays differently.
- **Versus pins do not move,** because the id is in `VERSUS_HELD_UNITS` from its first commit. A test is added beside the
  existing roster pins asserting that `versusRoster()` does not contain it.
- **Type order.** A versus world walks `versusRoster()`, which excludes it, so no versus type index moves. A campaign world
  registers what its mission names. No pin depends on the new id's place in `@lions/data`'s `units`.

---

## 7. Build slices and their gates

| Slice | Risk | Content | Gates |
|---|---|---|---|
| **S1** Numbers and staging | R3 | `docs/campaign/special_units/gh709/inf_aa_missile.json`, fitted on CI through the existing `--also docs/campaign/special_units/gh709` (`ci.yml:297`, `313`, `315`). `tools/src/gh709_staged.test.ts` changes: `inf_aa_missile` leaves `NOT_IN_SET`, the approved set grows to ten, and the "stages none" test becomes "stages one". Probe 3 joins `su:probes`, and its readings go into `gh709/numbers.md`. The names screen goes to `narrative-designer` | `pnpm validate:data`; `python tools/validate_balance.py --units data/units --also …` inside the band; `pnpm test` (the staged test, red-first: drop the file and watch "every approved unit" fail); `su:probes` claims, reported; the lead's numbers gate |
| **S2** Art | R6 | Route A (or B on the lead's word): the composite GLB, `.blend`, catalogue entry, portrait, the exemption in both lists; the team's row in `tools/src/meshes/motion/teams.ts`; the art censuses a new armed foot team touches: `mesh_gait.test.ts` (the `moveFire` count, `:728`), `mesh_hand_census`, `mesh_hand_holds`, `mesh_armed`, `launcher_arms` and `launcher_clearance` | `pnpm validate:meshes` (palette, IoU 0.88, gait, below-ground, budget); `tools/src/mesh_roster.test.ts`; the art inspector's `art-inspector:approved`; the infantry review; the lead's crop before any render; CI's golden baseline (no local run) |
| **S3** Landing | R3 | The JSON moves from `gh709/` to `data/units/kdf/` **in the same commit as its art** (CLAUDE.md, "Adding content"); its import and entry in `packages/data/src/index.ts`, appended after `aa_remetz` (`:122`, `:594`) so that no earlier type index moves; `tools/src/halt_to_fire_roster.test.ts`'s literal `HALTS_TO_FIRE` list gains it; `VERSUS_HELD_UNITS` gains it with its comment; the versus-roster pin test; `SIM_EPOCH_RECORD` and its history line; `pnpm store:threats` regenerated; the `weapon.aa_missile` key and each locale's `units.json` entry | `pnpm validate:data`; `pnpm test` (`mesh_roster`, `gh709_staged`, `sim_epoch`, the versus pins); `pnpm test:determinism` (golden unchanged); `pnpm validate:ui`; `pnpm balance` (the band) |
| **S4** (only if D4 is "yes") | R4 | A swarm rule for proximity warheads: an aimed hit on a swarm also applies the weapon's splash to it. Today the target is excluded from its own splash on a hit (`sim.ts:9866`), so a near miss strips more members than a hit | sim-guard and the lead's sim-guard label; `pnpm test:determinism` with the golden hash moved in the same commit and the reason stated; `pnpm balance` |
| **S5** (only if D1 is "build with an air-search edge") | R4 | `sensors.thermal` starts to mean something against aircraft: a thermal observer's detection strength against an airborne target is multiplied by a new `THERMAL_AIR_SIG` in `tuning.ts`, in `detectionFrom` (`sim.ts:7499-7530`). Every unit that authors `thermal` changes at once (`aa_remetz` and others), so it is a balance change, not a unit's: `balance-analyst` measures it first. Its value is set so that the team alone identifies a diving `loiter_drone` outside its minimum range (about 4-5 tiles) | sim-guard and the lead's sim-guard label; `pnpm test:determinism`, with the golden hash moved in the same commit only if the golden world has a thermal observer and an air target (otherwise unchanged), and the reason stated; `SIM_EPOCH_RECORD` and a bumped epoch, since shipped missions play differently; `pnpm balance`, whose read covers every thermal unit, the Lavi and the Namer included (about a fivefold air-detection gain is needed for 4-5 tiles); `pnpm playtest`; `pnpm snapshot:witness` |

S2 may run beside S1 once the lead approves the pose numbers. S3 waits for both. S5, if chosen, lands before S1's probes
are read. Without S4 and S5 the build never touches `packages/sim/`.

---

## 8. Decisions for the lead

One question at a time. Each has a recommendation and the default the build takes if no ruling comes.

**D1. Build it, keep it held, or build it with a real air-search edge?**
- Background (sections 0 and 1):
  - The Spike team already shoots at aircraft, and the AA team's edge over it is about 0.15 of hit chance at 10-12 tiles.
  - The team cannot find a diving drone any sooner, because `thermal` is not read by the sim.
  - E6 gave the swarm to the laser.
  - The star-unit design's G6 (`docs/campaign/special_units/design.md:247`) and ruling Q3 set this unit aside on the same reading.
- Options:
  - **Keep it held.** Resume when enemy air gives it work: an enemy helicopter, an armoured aircraft, or a drone that loiters
    instead of diving.
  - **Build it as drafted** (S1-S3, no sim change). A cheap Store unit whose one gift is keeping the Spikes for armour.
  - **Build it with an air-search edge** (S1-S3 plus S5, R4). `thermal` counts against aircraft, so the team becomes the
    foot unit that finds drones. This changes every thermal unit, so it needs a balance read first.
- Recommendation: keep it held. As drafted, the probes are predicted to show what G6 showed. The air-search edge is the
  version worth building, but it is a balance change to every thermal sensor, for 7 placements in 49 missions.
- Default: held. Nothing is staged, and `gh709_staged.test.ts` keeps it in `NOT_IN_SET`.

D2 to D8 apply only if D1 chooses a build.

**D2. Two figures or three?**
- Recommendation: two, a gunner and a team leader. It matches `at_team` and `manpad_team`, and it is one figure fewer to
  draw at 300 units.
- Default: two.

**D3. The numbers in section 2?**
- Recommendation: approve as placeholders for the numbers gate. Probe 3 measures them, and a missed claim is a retune, never
  a widened band.
- Default: the section 2 table.

**D4. Should the team hurt the swarm?**
- Recommendation: no. The swarm stays the laser's (E6's split), no `splash_tiles` is added, and S4 is not built.
  - A splash on this missile would strip members on a near miss and not on a hit (`sim.ts:9866`).
  - It would also hit the team's own troops under the swarm, because `splashAt` has no side test.
- Default: no.

**D5. The art route?**
- Recommendation: route A, 0 credits. Route B (one Meshy launcher part, 25 planned, 50 at most, each call announced) is
  approved only as A's fallback, on the art inspector's word.
- Default: A, with no Meshy spend.

**D6. Versus?**
- Recommendation: held, like every GH-709 special. The Sarim menu has no aircraft, and a mirror room's fight with
  `heli_peten` is its own design.
- Default: held.

**D7. The name.**
- Recommendation: the names screen (`narrative-designer`) offers three, none a real weapon system, and the lead picks one.
- Default: the screen's first choice.

**D8. Does the gunner kneel to fire, as the Spike's does?**
- Recommendation: yes, for one look across the house's missile teams (the 30 Nov Spike ruling), with the tube raised about
  40 degrees.
- Default: kneel.
