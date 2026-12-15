# The F-35 strike aircraft: design note (GH-57)

**Status: DESIGN ONLY, HOLD FOR LEAD.** Nothing here is built. No render was made, no Meshy call was made, no tuning
constant was changed and `pnpm balance` was not run. The lead ruled on 27 Nov 2026 to build the F-35; this note is the
step before any build, and every number in it is a proposal until the lead approves it.

**How the numbers below were obtained.** Tags follow the repository's habit: **(M)** read from a file or computed by an
existing script in this session, **(R)** reasoned, **(P)** a proposal. The only thing computed is the cost curve's
power score and implied price for a draft stat line: `tools/validate_balance.py`'s own functions, imported read-only,
run on a scratch copy of the roster outside the repository (section 3). That is arithmetic with the CI gate's own
formulas, not a tuning run. What was *not* checked is listed in section 7.

---

## 0. What the lead is asked to rule

| # | Question | Recommendation |
|---|---|---|
| R1 | Role and GDD wording (section 1) | A ground-attack strike aircraft; no weapon of it can target aircraft; replace "air superiority layer" in GDD section 10 with the wording in 1.2 |
| R2 | How it plays (section 2): one sortie is one pass, a stick of two bombs, then home to land and rearm | Approve the model |
| R3 | Engine scope: three small, generic, hash-gated extensions (E1 finite stores, E2 fixed-wing flight, E3 sortie landing and rearm), schema first | Approve; the fallback "a fast hovering Peten" is described in 2.4 and not recommended |
| R4 | Price and tier (section 3): 440 logistics, population 3, 55 s, unlock `roe_rating_min` 92 | Approve for the curve check; real price settles after the probes in section 6 |
| R5 | Versus (2.8): held out of rooms at first, like the Yanshuf | Approve |
| R6 | Art source (section 4): reuse the approved fly-over jet (0 credits) or a new Meshy jet that actually reads as an F-35 (35 credits planned, 55 at most) | New Meshy, with the fly-over jet as the stand-in until it lands |
| R7 | Art numbers (4.1): 10.5 x 7.5 x 2.4 m, 20,000 triangles, base colour only at 2048 | Approve |
| R8 | In-game name: the roster uses real IAF names (AH-64 Peten, UH-60 Yanshuf) | "F-35I Adir", id `jet_adir`; the lead may prefer a fictional designation |
| R9 | The ten open questions in section 5 | Answers needed before slice S1 starts |

---

## 1. Role

### 1.1 What it is

A **strike aircraft**: it drops guided bombs on ground and structure targets, once per sortie, from a low-signature
airframe that is hard to see until it releases. It is not a fighter. No weapon on it has `can_target: "air"`, it never
intercepts, it never escorts, and nothing about it contests the air.

The line between "anti-air defence" and the "air superiority layer" the GDD excludes is already drawn by the roster:
the Peten's chain gun, the Remetz beam, the Sarim MANPAD and the Lavi's coax MG can all shoot aircraft, and none of them
is an air-superiority system. Air superiority would be a *purpose* (win the air to enable the rest), and the game has no
unit whose purpose that is. The F-35 does not add one.

### 1.2 The GDD wording change (exact text, for the lead)

`docs/GDD.md`, section 10, the sentence at line 397 today:

> Explicitly out of scope for v1.0, listed so they are not accidentally designed for: multiplayer, map editor UI, naval units, air superiority layer, dynamic campaign, mod loader beyond JSON content, localisation beyond English and Hebrew.

Proposed:

> Explicitly out of scope for v1.0, listed so they are not accidentally designed for: multiplayer, map editor UI, naval units, an air-superiority layer (air-to-air combat, interception, fighter patrols and airspace control), dynamic campaign, mod loader beyond JSON content, localisation beyond English and Hebrew. Strike aircraft that attack ground and structure targets are in scope: the F-35 (GH-57, the lead's ruling of 27 Nov 2026) is one, carries no air-to-air weapon, and no unit may be designed to win the air.

Nothing else in the GDD names a fixed-wing aircraft, so this is the only edit the GDD needs. It is slice S0 and is a
docs-only PR of its own, merged only after the lead approves the sentence.

---

## 2. How it plays

### 2.1 In one paragraph

The player builds a **jet** from the camp menu like any other unit. It waits **landed at the camp**. The player selects
it and right-clicks an identified enemy, or attack-moves to a point. It lifts, flies a straight run at 5.5 tiles a
second, **releases two bombs on the way over the target** (one second apart), keeps going for a few tiles, and turns for
home. Over the run it is hard to see until the moment of release, when it is briefly as visible as a Peten. It lands at
the camp, rearms for 40 seconds, and is ready again. While it is landed it is a *ground* target, like a landed Yanshuf,
so the enemy's counter to a jet is a raid on the camp as much as a MANPAD on the route. One sortie is roughly one minute
(9 s out, 1 s release, 9 s back, 2 s landing, 40 s rearm).

### 2.2 What the existing systems already give it (M)

| System | What it gives the jet | Where |
|---|---|---|
| Air domain | Ignores terrain; only weapons with `can_target: "air"` can hit it; no altitude value in the sim | `sim.ts` `isAir`, `flight.test.ts` |
| Production lines | Built from a camp line like the Peten; population, queue, refund, line pause, rally point | `production.ts`; GDD section 3 |
| Air landing states | `AIR_AIRBORNE`, `AIR_LANDING` (2 s), `AIR_LANDED`, `AIR_LIFTING` (1 s); only LANDING and LANDED are ground targets (Q-C) | `tuning.ts` 548-563 |
| Aircraft call class | `aircraftCallOf`: a weapon that can target `ground`, no seats, no `kamikaze`, no `swarm` is `strike`. The jet is `strike` with no change | `formation-template.ts` 221 |
| Formation sortie | A `strike` aircraft in a formation answers a contact call: flies out, attack-moves the call point, returns home on the quiet clock | `sim.ts` `fmCallAircraft`, `fmReturnHome` |
| Detection | Strength = optics x signature / (distance squared x occlusion); moving x1.5, `firing_signature_mult` for 3 s after a shot; this is the whole stealth model | `sim.ts` `detectionFrom`, `tuning.ts` |
| Blast weapons | `he` with `splash_tiles`, `suppression`, `collateral_risk`; a munition class maps its drawn ring | `data/vfx/munitions.json` |
| ROE | Collateral and structure damage bill the owner through the weapon's `collateral_risk` | GDD section 5 |
| Counters | `manpad_team` (range 13, 420 damage, 2 hits kill), `gun_truck` ZU-23 (range 11, 800 rpm), `sarim_rifles`, `militia_cell`, `technical` DShK, `paramotor` | `data/units` census below |
| Upgrades | armour, sensors, firepower tracks, whitelisted patches only | `data/schemas`, `upgrades.ts` |
| Strike-jet art | A lead-approved fly-over jet and its flight maths already exist, presentation only | section 4 |

### 2.3 The unit file: data fields only (P)

This is what `data/units/kdf/jet_adir.json` would carry. Every field below is in `unit.schema.json` today, **except** the
two marked NEW, which are the schema extensions of 2.4.

```jsonc
{
  "id": "jet_adir",
  "name": "F-35I Adir",
  "blurb": "Two bombs, one pass, then home to rearm. Hard to see until it drops them.",
  "faction": "kdf",
  "role": "gunship",                  // see 2.9: the UI bucket reads "Gunship"; HOLD FOR LEAD: copy
  "voice": "air",
  "cost": { "logistics": 440, "build_time_s": 55, "population": 3 },
  "unlock": { "roe_rating_min": 92, "price": 880 },
  "hull": { "hp": 600, "armor": { "front": 24, "side": 18, "rear": 14 }, "crew": 1, "suppression_resistance": 0.8 },
  "mobility": { "speed_tiles_s": 5.5, "turn_rate_deg_s": 90, "domain": "air",
                "flight": "fixed_wing" },                                  // NEW (E2)
  "sensors": { "optics": 1.8, "sight_tiles": 16, "thermal": true, "signature": 0.22, "firing_signature_mult": 6.0 },
  "weapons": [
    { "id": "gbu_stick", "type": "he", "range_tiles": 8, "effective_range_tiles": 7,
      "accuracy": 0.9, "penetration": 250, "damage": 450, "splash_tiles": 1.6,
      "rof_per_min": 60, "magazine": 2,                                    // `magazine` is schema-only today (E1)
      "suppression": 120, "can_target": ["ground", "structure"], "collateral_risk": 0.75 }
  ],
  "sortie": { "rearm_s": 40, "egress_tiles": 10 },                         // NEW (E3)
  "upgrades": { "armour": {…}, "sensors": {…}, "firepower": {…} }          // the Peten's three tracks, prices x 440/402
}
```

- **Armour is soft on purpose.** Front 24 is under the 30 mm line GH-560 uses for a "hard hull", so every hit costs
  its plain damage and the jet dies to two MANPAD missiles (420 each against 600 hp) or about eight ZU-23 rounds. The
  jet's defence is not being seen, not plate.
- **One weapon, no air weapon.** A second slot is left empty on purpose (the sim fires two slots; nothing needs the
  other). Adding an anti-armour slot is open question Q6.
- **`rof_per_min` 60 with `magazine` 2** is a stick of two, one second apart: at 5.5 tiles a second the bombs fall
  5.5 tiles apart along the run, both inside the 7-tile effective range of the first target.
- **The ROE number is honest.** `collateral_risk` 0.75 (the Peten's chain gun is 0.5, its Hellfire 0.2). A jet bombing
  an urban map should be expensive on conduct, and `roe_rating_min` 92 on the unlock makes the jet something a
  restrained player earns, not a reward for the player who flattened the town.

### 2.4 What is genuinely missing: three schema extensions, not special cases

CLAUDE.md: a unit that needs an engine change is a signal the data model lacks a concept. It lacks three. Each is
generic (named by data, never by unit id), each folds into `hash()` only once a type declares it (the `airLive`,
`woundLive`, `fwLive` precedent, so **no existing pin moves**), and each lands schema first.

| # | Concept | Why data alone cannot do it | Schema | Sim rule |
|---|---|---|---|---|
| **E1** | **Finite stores.** Today `weapons[].magazine` and `reload_s` are in the schema and the sim reads neither for a weapon (only `hull.aps.magazine`, `sim.ts` 1146). A jet with a magazine of 2 is currently a jet with an infinite one | The sortie model needs a weapon that runs dry | Honour `weapons[].magazine`; `reload_s` absent means no reload in the field | Each round fired decrements a per-unit stores column; at 0 the weapon cannot fire. Column hashed behind a `storesLive` latch |
| **E2** | **Fixed-wing flight.** Today an attack-moving air unit halts to fight (`engaging` stops it, in `stepMovement`) and a helicopter hovers there. A jet that hovers over its target and turns on the spot is wrong in the picture and wrong against the "what the player sees equals what the sim does" rule | A jet must keep moving, turn at a limited rate, and fire on the run | `mobility.flight`: `"rotary"` (default, today) or `"fixed_wing"` | A fixed-wing unit moves along its heading, steers toward its goal at `turn_rate_deg_s` (`fx.sin`/`fx.cos` LUT, no `Math.*`), never halts for `engaging`, cannot pivot or reverse, and "arrives" inside a radius of at least its turn radius so it cannot orbit a point forever |
| **E3** | **Sortie: land at home and rearm.** The landing machinery (GH-698) is welded to seats (`isAirCarrier`). A bomber with no seats has no way to land | The sortie needs a home, a rearm timer and a ground state the enemy can punish | `sortie: { rearm_s, egress_tiles }`, air domain only, requires a weapon with a `magazine` | When stores reach 0, or on a recall, fly home (the exit of the line that built it, recorded at deploy, the same idea as `fmHome`), land through the existing `AIR_LANDING`, rearm for `rearm_s` (a new `airWant`, REARM, beside LOAD/UNLOAD/DEPART), and stay `AIR_LANDED` until ordered. `egress_tiles`: after the pass keep straight this far before turning, so it never U-turns on the target. Landing is generalised from "has seats" to "has seats or a sortie block" |

**What does not change:** targeting, hit resolution, ROE, line of sight, pathing (air units use no flow field), RNG
(no new draw: the stick uses the unit's existing stream), production, the Remetz beam. Invariants 1 to 4 hold: E2 is
fixed-point with the LUT, E1 and E3 are integers on the 20 Hz tick, nothing outside the sim writes to them.

**The fallback if the lead will not approve E2 and E3:** ship the jet as "a fast Peten with two bombs": hovers at
range, fires, stays. It is data plus E1 only. I recommend **against**: a stealth jet that hovers over a target for ten
seconds is the visual contradiction the whole of principle 3 in the art direction skill warns about, and it removes the
landed-on-the-apron counterplay.

**Presentation only (not sim):** the renderer draws a fixed-wing unit banking into a turn from its sim heading change
and pitching on lift-off and climb-out (the fly-over already does the pitch: `JET_CLIMB_PITCH_RAD` 0.35); draws gear
nodes while LANDING, LANDED and LIFTING; draws each bomb as a travelling round through a new `bomb` munition class in
`data/vfx/munitions.json`, whose ring is the 1.6-tile splash (the file's own rule: a weapon with `splash_tiles` must be
mapped). The existing weight block, `mobility.weight`, would take `mass_class: light`.

### 2.5 Flight numbers, in the vehicle-movement skill's table form

Distance is compressed about 70x in this game and time is not; the skill's calibration table covers ground vehicles
only, so the real-value column below is *not sourced* from it.

| Quantity | Real | Game now | Proposed | Verdict |
|---|---|---|---|---|
| Speed | hundreds of m/s: crosses the whole map in under a second at true scale | Peten 3.4 tiles/s; the fly-over jet 18 tiles/s (a presentation constant) | **5.5 tiles/s**: 1.6x the Peten, 9 s across a 48-tile map | Exaggerated down by orders of magnitude so the player can see and order it. Flagged |
| Turn rate | not sourced in this session (the skill's references are ground-vehicle numbers) | Peten 110 deg/s, and every air unit pivots in place | **90 deg/s**; at 5.5 tiles/s the turn radius is v / omega = 3.5 tiles | A bank, not a spin; the radius is a game number chosen so a pass-and-return fits a 48-tile map. Estimate |
| Acceleration | seconds to climb and settle | the sim has none; `accel_tiles_s2` is in the schema and unread (gap 4 of the skill) | none; lift-off is the 1 s `AIR_LIFTING` | Same gap as every unit; presentation squat and pitch only |
| Pivot / reverse | cannot | the Peten pivots | **cannot** (E2) | The skill's rule 1 for wheeled vehicles, applied to a wing |
| Gradeability | not applicable | air ignores terrain | same | n/a |

### 2.6 Stealth and counters (numbers read from the detection code, M)

Detection per tick for an observer is `1 - exp(-20 x s x 0.05)` with `s = optics x signature / (d^2 x occlusion)`.
`MOTION_SIG` multiplies a moving target by 1.5, and `firing_signature_mult` multiplies for `FIRING_SIG_TICKS` = 60
ticks (3 s) after a shot. The table is the per-tick chance a **MANPAD team** (optics 1.2) in clear line of sight
detects a target at distance d:

| d (tiles) | Jet moving (0.22 x 1.5) | Jet in the 3 s after release (x 6) | Peten moving (1.2 x 1.5) | Peten after firing (x 2.5) |
|---|---|---|---|---|
| 3 | 4.3% | 23.2% | 21.3% | 45.1% |
| 5 | 1.6% | 9.1% | 8.3% | 19.4% |
| 7 | 0.8% | 4.7% | 4.3% | 10.4% |
| 9 | 0.5% | 2.9% | 2.6% | 6.4% |
| 11 | 0.3% | 1.9% | 1.8% | 4.4% |

Read it as the design intent: **the jet is about a fifth as visible as a Peten while it flies, and exactly as visible as
one for three seconds after it drops.** That is what `signature` 0.22 and `firing_signature_mult` 6.0 are for. (A
single-tick chance is not a time to identify: contact accumulates over ticks and I did not derive that here.)

Counters, all existing units, so the jet is not uncounterable and no new AA is proposed:

| Counter | Reach | Why it works on a soft hull |
|---|---|---|
| `manpad_team` (Sarim) | 13 tiles, 420 per hit | Two hits kill 600 hp. Air-only, so a landed jet is out of its reach (the Q-C rule a landed carrier already lives under) |
| `gun_truck` ZU-23 (Rif) | 11 tiles, 85 x 800 rpm | Burns a jet that lingers; useless on a fast pass |
| `sarim_rifles`, `militia_cell`, `technical`, `paramotor` | 6 to 9 tiles | Chip damage only |
| Anything with ground weapons, **on the apron** | any | A LANDING or LANDED jet is a ground target. This is the counter the design adds |

### 2.7 Formations and the strike call

Because `aircraftCallOf` classes it `strike`, a jet in a combat formation answers a contact call exactly as a Peten does
(sortie to the call point, attack-move). That reuse is free but has two seams that the build slice must settle, and
they are Q5: a jet that empties its stores on a call must hand over from the formation's quiet-clock return to its own
sortie return, and the `formation-calls` census text ("Census of the nine shipped air units") needs the jet added.

### 2.8 Availability: campaign, Stores, versus

- **Campaign.** No shipped mission fields `heli_peten` (0 of the missions reference it), so the jet follows the same
  path: it is a camp-menu and Stores unit, unlocked by the brigade. `unlock: { roe_rating_min: 92, price: 880 }` puts
  it above the Lavi (90 / 720), the D9 (87 / 560) and the Peten (82 / 460): the apex air asset, earned by conduct.
  **No mission is edited by this work.**
- **Versus.** `heli_peten` is on the KDF versus menu; the Yanshuf and the medevac are in `VERSUS_HELD_UNITS`. **The jet
  starts held**, in that set and off `data/doctrines/kdf.json`. Reasons: a 440-logistics unit with no cost-curve
  discount for stealth into a 1,500-logistics, population-40 KDF opener against Sarim's 2,400 and 56 changes the
  opening; and Sarim's anti-air on its menu is the `manpad_team`, the `gun_truck` and its rifles. Opening it is a separate, later
  decision judged by `pnpm versus:probe` and the arena gates on seeds nobody has used (the bar GH-561 set for opening a
  map). The jet is appended at the end of `units` in `@lions/data` so no earlier type index moves.
- **Enemy.** Side 1 has no camp in any shipped mission (D7), so no enemy jet is proposed.

### 2.9 Chrome (player-facing words; HOLD FOR LEAD: copy)

The unit takes its name and blurb from the generated `data/locales/en/units.json` template and the other languages'
overlays (GH-1406 S1). `role: "gunship"` shows the bucket chip "Gunship", which is the wrong word for a jet; the
options are a new role bucket (`strike`, a schema enum value, a UI label and an i18n key) or living with it. **I propose
the bucket and I propose the English word ("Strike")**, both held for the lead. Nothing else in the dock changes: the
stores count (2 bombs) and the rearm timer want a small readout on the unit card, which is a UI slice and an open
question (Q8).

### 2.10 Against the intel-priced air strike

`air_strike` already exists as fire support: **250 intel**, one 600-damage round with a 2-tile splash, 3 s after the
click, billed to a caller, and drawn by the fly-over jet (GH-748). The two must not be redundant:

| | Intel air strike | The jet |
|---|---|---|
| Paid with | intel, 250 a call, earned by identifying enemies and finishing objectives | logistics once, 440, plus the 40 s of a rearm |
| Reuse | none, every call is bought again | about once a minute for the life of the jet |
| Aim | any point, instant, cannot be intercepted | an order the jet must fly; can be seen, shot down, or caught on the apron |
| Damage | 600 in one round | 2 x 450, 1.6-tile splash each, 1 s apart |
| In versus | dropped in every room | held at first (2.8) |

The strike stays the "I need it now, anywhere" button; the jet is the asset you protect. The lead may prefer the jet to
*be* the thing that draws when the strike is called (the fly-over would then be a real unit) but that is a different
design, and it makes the call interceptable: not proposed.

---

## 3. Price and tier on the cost curve

### 3.1 The gate

`tools/validate_balance.py --units data/units --tolerance 0.18` refits the curve from the current roster on every run
and fails any unit whose listed cost is more than **18% off** the curve. `--max-tier --upgrade-cost-factor 0.02` refits
it with every KDF unit at its maximum upgrades, and the same band applies. On the roster of **47 units** today the fit is
`cost = 282.314 x power^0.482`, and the gate passes (M, run this session; it only reads). `pnpm balance` then runs the
section 5.7 backtest, in which the jet is fielded nowhere, so no row may move; any unit-JSON edit does re-roll the
mirror digest in `snapshot-rejoin.test.ts` (a documented side effect, not a balance change).

### 3.2 What the curve says about the draft (M)

Power is `0.45 x offence + 0.35 x defence + 0.20 x mobility`, each divided by the roster median. The scorer treats
`magazine`, `sortie` and stealth as invisible except through `signature` in mobility: its own comment says its
engagement-rate ceiling is "target acquisition, not ammo". **So the curve cannot see the thing that limits the jet.** The
table prices stat lines the curve can see:

| Stat line (everything else as 2.3) | Offence | Power | Curve centre | +/-18% band |
|---|---|---|---|---|
| Draft: 450 dmg, 60 rpm, 600 hp | 10.33 | 2.04 | 402 | 329 to 474 |
| 30 rpm (stick of two, 2 s apart) | 8.50 | 1.91 | 388 | 319 to 458 |
| 450 dmg, 20 rpm, 600 hp | 7.27 | 1.81 | 379 | 311 to 447 |
| 700 hp instead of 600 | 10.33 | 2.14 | 411 | 337 to 485 |
| For scale: `heli_peten` | 15.51 | 2.23 | 416 (listed 402) | |
| For scale: `heli_yanshuf` | 7.92 | 1.67 | 361 (listed 405) | |
| For scale: `attack_drone` | 4.75 | 0.87 | 263 (listed 300) | |

### 3.3 The proposal (P)

| Field | Value | Why |
|---|---|---|
| `cost.logistics` | **440** | 9% over the curve centre of the draft line, inside the band (329 to 474), because the curve is blind to the stealth first strike and the pass geometry. The ceiling is 474: **a price above that needs a stronger stat line, not a bigger number** |
| `cost.build_time_s` | **55** | The gunship is 50 s and the Peten 42 s: the longest line in the roster, which matches a unit the player must defend for a minute |
| `cost.population` | **3** | The Lavi's, the gunship's; above the Peten's 2 |
| `unlock` | `roe_rating_min` 92, `price` 880 | Above the Lavi (90 / 720); see 2.8 |
| Upgrades | the Peten's three tracks (armour, sensors, firepower), each tier's price x 440/402, patches inside the whitelist | A stores or rearm upgrade is impossible by design: `UPGRADE_PATHS` is mirrored in three places (the TS list, the Python list, a pin test) and would need all three. Not proposed |

The honest caveat: the band bounds **what is legal**, not **what is fair**. The fair price of a once-a-minute 900-damage
stick that is hard to see is set by the probes in section 6 (a Peten-vs-jet cost exchange on the soft-target mix, and
the apron-raid counter), not by the curve.

---

## 4. Art numbers (for approval before any render)

### 4.1 The table

| Item | Number | Source / note |
|---|---|---|
| Class | Textured vehicle, air: `art/meshes/vehicles/jet_adir.glb`, source `art/src/aircraft/jet_adir.blend`; named in `TEXTURED_VEHICLE_EXEMPT` | the Peten, the Yanshuf and the drones live here |
| Length x span x height | **10.5 x 7.5 x 2.4 m** (GLB units, 3 per tile): **3.5 x 2.5 x 0.8 tiles** | the lead's box from GH-748 (1.2x the Lavi's bounding box). Real F-35A is 15.7 x 10.7 x 4.4 m: 0.67 of length, 0.70 of span, 0.55 of height. The Lavi is drawn at 0.72 of real, so the length is in family |
| On screen | about 125 px long at zoom 1 | GH-748 |
| For scale | Peten 6.35 m long, 4.74 m wide, 1.75 m high (M, raw accessor bounds of `heli_peten.glb`, node transforms not applied) | the jet is 1.65x the Peten's length: it dwarfs it on the apron |
| Origin and facing | plan centre; y = 0 at the lowest point; nose to +X | as the vehicles and the fly-over jet |
| Silhouette | clipped delta in plan, two outward-canted fins, **no rotor disc**, one bubble canopy forward | the dimetric top view must differ from the Peten's rotor disc and the drones' slabs; `render_mesh_gate.py` needs an entry and the IoU check applies (the fly-over jet is exempt under `vfx/`; a unit is not) |
| Stealth cues in the model | closed internal bay: **no external stores**; faceted chine; saw-tooth nozzle | the fly-over jet carries two bombs on pylons, which contradicts stealth; the bombs of the unit are drawn as rounds (2.4) |
| Team mark | two boxes in mesh-local frame, `rl_team_mark`, strength 0.85: (1) a **spine panel** 1.5 m long x 0.8 m wide behind the canopy; (2) a **wing-top band** across both wings, 6.8 m span x 0.4 m chord, ahead of the trailing edge. About 3.9 m2 of an estimated 70 m2 of surface (R): **about 5.6%, the top of the 2 to 6% budget** | every top face is visible from the dimetric camera; the two-box shader test allows one box to span both wings, so no mirrored second box. Adds a seventh entry to `lavi_mark.py`'s table and to the set `validate:meshes` requires (a pinned list, so a test moves with it) |
| Albedo and finish | two close greys, linear **0.12 to 0.22**; hull roughness 0.55, metalness 0; canopy as a `glass` role; nozzle as the only metal, 0.6 | the skill's bands, the fly-over bake's existing metallic = 0, the metal cap 0.7 with the environment. The value step against desert sand (about 0.4 linear) is a clear one, unlike the olive and team-colour units |
| Triangles | **target 20,000, cap 24,000**; gear nodes at most 1,500 more | the fly-over jet is 10,154 at a 15,000 remesh; the Peten is 54,467. A persistent unit is seen close in the garage, which a 4-second fly-over is not, hence the higher number. The lead's rule is maximum detail down to a measured budget: **the lead sets this number** |
| Texture | **one base-colour image, 2048 x 2048 JPEG: 21.3 MiB logical** (the gate counts mips: x 4/3) against the vehicle ceiling of **80 MiB and 2560 px** | the existing fly-over bake ships three maps (base, normal, metal-rough) at 2048: 64 MiB logical, which fits but is the cost the L3 look-dev round refused for the Lavi line (the lead dropped normal and ORM maps for +42.7 MiB). Base colour alone, as the Lavi line ships |
| Materials | 1 (the bake), roles `hull`, `glass`, `metal` as named nodes | `rl_bake_luma` recorded on the material, or the wreck cannot be charred |
| Clips | **`idle` and `wreck` only**, written by `pnpm wreck:meshes` | the rule: vehicle GLBs carry exactly those two names. No gear clip, no bay clip |
| Gear | three nodes (`gear_nose`, `gear_main_l`, `gear_main_r`) modelled by hand in Blender, shown by the renderer only in LANDING, LANDED, LIFTING | the Meshy mesh arrives with its gear cut or down (see below), so the gear is a Blender build, not generated. A node visibility toggle, so no clip rule is bent. Presentation only |
| Wreck and damage | procedural twin sharing the live meshes; outline damage only, capped at 64 KiB Draco / 512 KiB raw | `pnpm wreck:meshes`, then `pnpm damage:meshes` |
| Pipeline order | export from the tracked remesh -> `pnpm mark:meshes` -> `pnpm wreck:meshes` -> `pnpm damage:meshes` -> `pnpm encode:meshes` | skips `rescale`, `running-gear` and `kit` (an aircraft has no gear to run and no kit). A re-wreck is followed by a re-damage |
| Also touched | `mesh-catalogue.ts`, `TEXTURED_VEHICLE_TYPES`, the readability table, the generated footprint tables (`ELLIPSE_BY_TYPE`, never hand-edited), a Blender portrait, `docs/ASSET_PROVENANCE.md`, `art/ATTRIBUTION.md`, `HELD_MESH_FILES` until wired | the checklist `tools/src/mesh_roster.test.ts` enforces; the list is not exhaustive |
| Sound | the four-take `jet_flyby` set exists (GH-782, a fly-over). A unit wants an engine loop layer beside `rotor`; **no new audio is proposed** | any audio is the lead's decision |

### 4.2 Two ways to get the airframe

| | A. Reuse the fly-over jet | B. A new Meshy jet |
|---|---|---|
| Source | the tracked remesh `art/meshy/strike-jet-20261022-…/model.glb` | text-to-3D preview, 2k refine, remesh |
| Credits | **0** | **35 planned (preview 20, refine 2k 10, remesh 5); 55 at most** with one re-rolled preview, the cap GH-748 was approved at. About USD 0.70 and 1.10 at the CLI's built-in rate of USD 20 per 1,000 credits (arithmetic from `docs/ART_PIPELINE.md`; no estimate command was run) |
| Reads as an F-35 | **No.** It is an F-16-like clipped-delta: twin engines, external bombs, a roundel-like disc scrubbed from the bake | Yes, if the prompt lands; the first jet departed from its brief four ways (gear down, eight stores where two were asked for, two nozzles, fifteen painted marks) and three were repaired in Blender, so budget for repairs, not for luck |
| Blender work | cut stores, hand-model the gear, mark, wreck | the same, plus whatever the new output gets wrong |
| Risk | the lead said "build the F-35" and gets a different silhouette | one more roll of the dice, 35 to 55 credits |

**Recommendation: B**, with A as the stand-in so the unit is playable while B is made. The prompt (a draft: the lead's
rule is that Meshy prompts are written by an Opus agent at high effort, so the final text is not mine to fix):

```
A single low-poly game-ready single-seat stealth strike jet of a fictional air force, landing gear retracted. A faceted
chined nose, one bubble canopy set well forward, a broad chined fuselage blended into trapezoidal wings with a
moderately swept leading edge and a straight trailing edge, two side air intakes below and behind the canopy, one round
engine nozzle with a saw-tooth edge, two vertical tail fins canted outward, two small swept tailplanes, a closed
internal weapons bay and no external stores of any kind. Real-world scale, 15.7 metres long, 10.7 metre wingspan.
Matte dark grey radar-absorbent paint in two close tones, gunmetal nozzle, dark tinted canopy. Plain even lighting, no
baked shadows, no ground, no base, one object, facing forward. No insignia, roundels, stars, flags, numbers, text or
markings of any kind.
```

Negative prompt: the fly-over jet's, plus `external bombs, missiles, pylons, twin engines, two nozzles, wheels`.
Settings as the proven recipe: `meshy-6`, `standard`, triangle topology, preview polycount 30,000, remesh target 20,000.
AI-generated art needs the PR disclosure and an `art/ATTRIBUTION.md` entry; **no call is made until the lead approves
the credits.**

---

## 5. Risks and open questions for the lead

### Risks

1. **E2 is the one real engine item.** Heading-limited steering is new movement code in the hot loop for one class of
   unit. It is deferred-hash gated and needs its own pinned replay world, the orbit-trap test (a goal at every bearing
   inside the turn circle), and `sim-guard` review. If it slips, the fallback is the hovering jet in 2.4.
2. **The curve cannot price the jet** (3.2). The band is a legal bound, not a fairness proof; the probes in section 6
   are what decide the price.
3. **Meshy may not deliver an F-35.** The previous jet came back with four departures from a prompt that forbade them. Budget repairs.
4. **Stealth has one lever.** `signature` and `firing_signature_mult` are the whole model. If play shows the jet is
   either always seen or never seen, the knob is those two numbers, and nothing else in the sim can help.
5. **A landed jet is a ground target.** That is the intended counter, but it makes the camp's air-defence a real
   decision, and `production.ts` already pauses a line when an enemy ground unit stands within 6 tiles of the exit.
6. **Redundancy with the intel strike** (2.10), and a possible ROE exploit: the jet's `collateral_risk` is billed to
   its owner, while the call bills a *caller*. They must read the same on the HUD.
7. **Real-world names.** The roster already uses real IAF names, but "F-35" is a real product designation. This is a
   question for the lead, not a legal opinion (R8).
8. **Frame cost.** A rigid textured mesh is cheap beside the skinned infantry; `pnpm perf:census` counts draw calls a
   living unit at the 300 checkpoint and the jet is not in that scene, so the gate cannot move. The garage and
   portrait are the only places it is seen close.
9. **Locale and chrome.** The name, blurb and (if approved) a new role label are player words: HOLD FOR LEAD: copy.

### Open questions

| # | Question | My recommendation |
|---|---|---|
| Q1 | Reuse the fly-over jet (0 credits) or a new Meshy jet (35 planned, 55 at most)? | New, with the old one as the stand-in |
| Q2 | The in-game name and designation: "F-35I Adir", or a fictional one? | F-35I Adir, matching Peten and Yanshuf |
| Q3 | Approve E1, E2, E3 as generic schema extensions, or take the hovering fallback? | Approve |
| Q4 | Acquisition: a conduct-gated campaign unlock (92 / 880) as proposed, or a coin-priced Stores special like the Peten gunship (8,000)? | The unlock: "restraint earns the jet" fits the ROE theme and keeps versus equal |
| Q5 | Should the jet answer a formation's contact call, or be excluded as `stay`? It answers for free today. The handover from a formation return to a sortie return needs a rule | Let it answer; settle the handover in S3 |
| Q6 | A second weapon slot, anti-armour (a Peten-Hellfire-style missile, 2 stores), or bombs only? Bombs only means an MBT is suppressed and worn, not killed: I did **not** measure what two 450-damage `he` rounds do to a Lavi (top armour 80) and the build must probe it | Bombs only for v1 |
| Q7 | One pass per sortie (2 bombs) or four bombs and two passes? The second pass is a re-attack rule E3 does not have | One pass |
| Q8 | A stores and rearm readout on the unit card: a UI slice, in v1 or later? | In v1; the player cannot manage what they cannot see |
| Q9 | Size: the approved 10.5 m, or smaller (8.4 m, about 100 px) for a persistent unit | 10.5 m: it is the lead's own box and reads the same as the fly-over |
| Q10 | The triangle number: 20,000 target, or the Peten's 54,000 class? | 20,000 |

---

## 6. Proposed build slices (after approval, each its own PR)

| Slice | What | Who | Gate |
|---|---|---|---|
| S0 | The GDD sentence (1.2) | docs | the lead's approval of the text |
| S1 | Schema: `mobility.flight`, `sortie`, and `weapons[].magazine` honoured in the validator; no sim yet | backend/sim-guard | `pnpm validate:data`, schema tests |
| S2 | E1 finite stores | sim-guard | `pnpm test:determinism` unchanged pins plus a new stores pin |
| S3 | E2 fixed-wing steering, E3 sortie landing and rearm, the formation handover (Q5) | sim-guard | determinism, a new pinned world, the orbit-trap test, a mutation per rule |
| S4 | The unit JSON, i18n, versus held list, the cost-curve gates, the probes | balance-analyst | `validate_balance.py` plain and `--max-tier`, `pnpm balance` unchanged, **probes**: cost exchange on the soft mix, bomb vs Lavi (Q6), the apron raid, `pnpm vehicle-health:probe` |
| S5 | Art: export, mark, wreck, damage, encode, portrait (Meshy per approval) | blender-art on the Mac, tech-artist review | `pnpm validate:meshes`, the texture budget, the visual gate (blessed from CI only) |
| S6 | Renderer: fixed-wing banking and pitch, gear nodes, `bomb` munition, rings, readability row | render-vfx | the render tests, the visual gate, one Metal check on its own port |
| S7 | The versus opening decision | balance-analyst | `pnpm versus:probe`, arena gates, fresh seeds |

---

## 7. What was and was not checked

- **Read (M):** `unit.schema.json`; `heli_peten`, `heli_peten_gunship`, `heli_yanshuf`, `air_medevac_heli`, `attack_drone`,
  `recon_drone`, `aa_remetz`, `manpad_team`, `mbt_lavi`, `spg_long_range` and the enemy anti-air census; `aircraftCallOf`
  and its notes; the air landing constants; `detectionFrom` and the detection constants; the fire-support profiles and
  prices; `validate_balance.py`; `validate_mesh_assets.py`'s texture budget; the existing fly-over jet's exporter,
  prompt and provenance; the GLB headers of the Peten, the gunship, the Yanshuf and the drones; the versus held list.
- **Computed (M):** the cost-curve rows in 3.2 and the detection table in 2.6, with the repository's own functions and
  constants, in a scratch directory outside the repository. `tools/validate_balance.py` on the unchanged roster passes.
- **Not run:** `pnpm balance`, `pnpm test:determinism`, any probe, any render, any Meshy command, `pnpm validate:meshes`.
- **Not measured, and said so above:** what two 450-damage bombs do to a Lavi; the jet's real sortie time on a shipped
  map; how long a MANPAD takes to *identify* a jet (the table gives per-tick chances only); whether `heli_peten`'s
  versus pick rate says anything about a jet's; the real turn performance of a jet (no sourced number was read).
- **Changed:** nothing but this file.
