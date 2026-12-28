# Deliberate repair and resupply (design)

Status: **S1 to S4 BUILT.** The lead accepted D1 to D14 on 20 Dec 2026. The order, the job, the app and the GDD clause
are on `dev` (read at 1676c8bc8, 28 Dec), and versus is closed (D9). S5's report-only probe (GH-2823) is on a branch for
`dev`. No resupply ships (D11). Where the build differs from the text below:
- A repair needs a **clear line**, with no building, wall, ridge or wheel barrier between, and so does the passive assist
  (the lead's ruling of 22 Dec).
- A repairer works from **anywhere adjacent** with that line, not only from a flank; the walk may also go to an end of the
  hull.
- On the stuck step, a repairer who leaves or moves only drops the rate: the crew's own clock is kept (2.5 reads as if it
  were zeroed).
- A **refused** `repair` still takes a builder off his site and ends a tunnel order (2.2 says it changes nothing).

GH-2792, part of GH-10. **Design only, risk R0.** This document changes no code, data, tuning or art. Lane C (sim), with
a Lane A (UI) tail and a net slice. It was written against `origin/dev` at `4e2af4fed` (20 Dec 2026).

Every open point is a numbered decision for the lead (section 9). Each one carries a recommendation and a default.

The build that follows is R4 (sim). It needs:
- sim-guard and the lead's sim-guard label;
- `pnpm test:determinism`, with any golden hash that moves updated in the same commit and the reason stated (section 8.2).

Read this with three earlier specs:
- `2026-10-22-mobility-kills-design.md` (GH-706). It shipped the crew field fix and the passive assist this document extends, and its rulings of 22 Oct stand.
- `2026-09-29-field-works-design.md` (GH-277). The workshop and the forward camp.
- `2026-12-01-medic-heal-design.md` (GH-1946). Its `tend` order is the template for the repair order here.

GH-10 asks for three things:
- `repair` restores hull damage and clears mobility and firepower kills over time, adjacent only;
- `resupply` restores ammunition once ammunition is a constraint;
- both are interruptible and visible.

---

## 0. What ships today (read from the code)

**Field recovery (every hull, no unit needed).**
- After `REGEN_DELAY_TICKS` (200, 10 s) with no damaging or threatening hit, `stepUpkeep` restores `REGEN_FRAC`, about 0.49% of max hp a second.
- It stops at `REGEN_CAP` 0.7.
- A threatening bounce restarts the delay (GH-560).

**The crew field fix (GH-706 §3.4, `stepFieldFix`).**
- A stuck (`mobilityKilled`), living ground hull counts quiet ticks in the hashed `fieldFixTicks`. It must be on the surface, not carried, not garrisoned and not underground.
- A hit this tick (`lastDamagedTick === tickCount`) zeroes the clock.
- At `FIELD_FIX_TICKS` (90 s × 20) the hull steps down to **slowed** (`mobilityDamaged`), never to sound, and a `fieldFixed` event is pushed.
- A slowed hull never returns to sound in the field.
- A firepower kill (`firepowerKilled`) is never field-fixed: "a lost gun stays lost".
- Aircraft get no field fix (the mobility-kills spec, §3.4 item 4).

**The passive assist (GH-706).** This is the only reader of the `repair` ability.
- `unitTypeFromJson` sets `canRepair: abilities.includes('repair')`.
- `fieldFixRate(i)` returns 2 instead of 1 while any living same-side `canRepair` unit stands still on the surface within `FIELD_FIX_ASSIST_RADIUS` (2 tiles). Assists do not stack.
- The fix therefore takes 45 s instead of 90.
- `fieldFixRate` is the one source of the rule: the sim's step and the HUD countdown both call it.
- Two shipped types carry `repair`:
  - `demo_squad`: 300 logistics, 20 s build;
  - `dozer_d9`: 586 logistics, 26 s build. It is also on the KDF versus camp menu.

**Area repair by field works.**

| Field work | Cost | Effects (radius 4) |
|---|---|---|
| `kdf_workshop` | 300 logistics, 30 s build | `repair_per_s` 0.01 to a cap of 1.0 for vehicles; `repair_components_s` 30; `accuracy_mult` 1.06 for any unit |
| `kdf_forward_camp` (GH-277) | 350 logistics | The same vehicle repair, plus a foot heal |

- `repair_components_s` clears every state at once (stuck, slowed and gun-out), after 30 s of covered, undamaged ticks (`auraRepairTicks`).
- At the same moment it refills a Lavi's APS stock in full (GH-884).
- A stuck hull cannot drive in, so it is mended only where it was hit inside a radius.
- `repair_components_s` is **refused on a unit aura** (`structures.ts`: "structures only"). No unit can clear a component today.

**`resupply` is in the ability enum and read by nothing.** No unit JSON carries it, and no parser reads it.

**Ammunition is unlimited, with one exception.**
- Every shipped weapon has an unlimited stock.
- `weapons[].magazine` and `reload_s` are in the schema. The schema text and GH-57's design note (E1, slice S2) both say the sim does not read them yet.
- The one finite stock is the APS (GH-884). Only `mbt_lavi` authors it: `magazine` 3, `reserve` 9, `rearm_s` 30.
- That stock already rearms itself, one round per 30 s of quiet, and the workshop refills it at once.

**The closest order: `tend` (GH-1946).** "Go to THIS damaged friendly foot squad and stand beside it, so the medic's aura
heals it, until it is at its ceiling or another order replaces this one." A refused id changes nothing. Section 2 copies
this shape for vehicles.

**Presentation already shipped.**
- The stuck hull's card shows `Repairing 0:47`, from `fieldFixTicks` and `fieldFixRate`.
- A "repair reset" cue shows while fire restarts the clock (`ticksSinceDamaged`).
- A "Workshop: repairing" chip shows on the patient's card.
- A `fieldFixed` feed alert.
- There is no world status mark. That is the lead's standing rule, kept here.

**Versus.**
- The D9 is on the KDF camp menu, so any repair order reaches versus rooms unless it is closed there.
- Field works are off except in `fieldWorks` rooms.
- The `stalemate` and `armedWins` rules read `firepowerKilled` per tick, so a repaired gun counts again with no rule change.

**The vehicle-movement skill** (the domain skill this issue names) has **no recovery, field-repair or rearm figures**. Its
references cover dynamics, tactics and calibration, not maintenance. Every time in this document is therefore a **game
model or an estimate, not a sourced number**, and is marked E. Adding a sourced recovery-and-rearm section to the skill
is a follow-up (section 10).

## 1. Gap table

| GH-10 asks | Today | Gap |
|---|---|---|
| `repair` restores hull damage | Field regen to 70%; workshop and forward camp to 100%, area, fixed position | **No unit restores hp** |
| `repair` clears a mobility kill | The crew fix goes stuck to slowed in 90 s, or 45 s with an engineer standing by; the workshop clears it | **Slowed to sound needs a workshop** |
| `repair` clears a firepower kill | Workshop only | **Missing in the field** |
| Adjacent only | The assist reaches 2 tiles, any standing `repair` unit | Passive, never ordered |
| Deliberate (an order) | None: the assist happens if a repairer happens to stand near | **Missing** |
| Interruptible | A hit zeroes the field-fix clock | Holds; extend it to the new clocks |
| Visible | Countdown, reset cue, chip, feed | Extend to the repairer's card and the new steps |
| `resupply` | Enum only; ammunition unlimited | **Needs a constraint first** (section 5) |

## 2. Repair: the model

### 2.1 Three options

**Option A: data only.**
- Give the D9 and the demo squad a unit aura with `repair_per_s`, and widen or speed the assist.
- No new code for hp.
- It cannot clear a component, because a unit aura refuses `repair_components_s` and lifting that refusal is engine work anyway.
- It is never deliberate: the player cannot send a repairer to a hull.

**Option B: a `repair` order and job (recommended, D1).**
- A unit with a `repair` block can be ordered onto one damaged friendly ground vehicle.
- It walks to the hull, stops adjacent and stands still. While both stay quiet and still, it works:
  - first the running gear, stuck to slowed to sound;
  - then the gun;
  - then the hull's hp, to a field ceiling.
- Any hit on either unit, a move by either, or another order to the repairer interrupts the job.
- This is GH-1946's `tend` for vehicles, plus component clocks.

**Option C: recovery by towing.**
- A recovery vehicle hooks a stuck hull and drags it to a workshop.
- It needs a new carry mode for a vehicle, pathing for a coupled pair, presentation for the tow and art.
- Out of scope; noted for the record.

### 2.2 The order

```ts
| { kind: 'repair'; ids: number[]; target: number }
```

**Who takes it.** A type with a `repair` block (section 2.7) that is:
- alive, not routed, not carried, not garrisoned and not underground;
- not the target itself (a stuck D9 cannot repair itself; its crew's field fix still runs).

The new order replaces an accepted `construct`, `demolish` or `chargeTunnel` order, as every order does.

**Who it can target.** A living vehicle of the repairer's own side that:
- is a ground vehicle (`moveDomain` vehicle, not air);
- is on the surface: not carried, not garrisoned, not underground;
- is **damaged**: it is stuck, slowed or gun-out, or its hp is below the field ceiling.

**A refused id changes nothing (the GH-420 rule).** This needs a named code change. The command dispatch in `sim.ts`
has three checks that exempt `attack`, `rescue` and `tend` from the generic order release: the `woundLive` drop, the
`fmLive` formation exit, and the focus release. `repair` must join all three, as `tend` did, or a refused repair still
drops a unit's focus and formation.

**Other orders.** Any later order naming the repairer drops the job. A formation member leaves its group through
`fmForget`, as with every order.

**The target's orders.** An order to the target does not cancel the job. The job pauses while the target moves (section
2.5).

**When the job ends.** The job ends when any of these happens:
- the target is sound and at its ceiling;
- the target dies, is loaded, is garrisoned or goes underground;
- the repairer dies, is loaded, or is given another order.

A repairer whose job ends holds where it stands, as a halt: no move order, no auto-pick (D7).

### 2.3 Where the state lives, and the tick order

**Columns** (all `Int32Array` or `Uint8Array`, sized to capacity, hashed behind the latch of section 8.2):

| Column | Indexed by | Meaning |
|---|---|---|
| `repairTarget` | repairer | the hull it is ordered onto, -1 for none |
| `repairBy` | patient | the repairer working it this tick, -1 for none |
| `repairStep` | patient | the step under way (section 2.4) |
| `repairTicks` | patient | that step's clock |

**The clock belongs to the patient, not the repairer.** So two repairers ordered onto one hull share one clock:
- the first adjacent and still repairer in id order works it (`repairBy`), and the other stands by. A hit does not change who works: the hit zeroes the clock instead (section 2.5);
- if the worker leaves, the other one takes over on the next tick and the clock continues, provided that tick meets the rules of section 2.5;
- rates never add (max, never a sum: the aura rule).

**The tick order.**
- A `stepRepairers` pass runs before `stepMovement`, as `stepMedics` does. It walks a repairer to its flank point (section 2.5) and drops a job whose target is gone or ineligible.
- The clocks count in `stepUpkeep`, beside `stepFieldFix`, so they share its "hit this tick" read.

**What a workshop or forward camp does.** When their component repair clears the hull, it zeroes `repairStep` and
`repairTicks` as well as `fieldFixTicks`. The job then sees a sound hull and ends at its ceiling check.

### 2.4 What it restores, in order

The job works one step at a time, in this order:

| Step | From → to | Clock | Time (E) | Note |
|---|---|---|---|---|
| 1 | stuck → slowed | the existing `fieldFixTicks`, counted at 3 a tick while the job works | **30 s** | It reuses the field fix: `fieldFixRate` returns 3, so the HUD countdown keeps working |
| 2 | slowed → sound | `repairTicks` | **30 s** | Today only a workshop does this |
| 3 | gun-out → gun live | `repairTicks` | **30 s** | Today only a workshop does this |
| 4 | hp → field ceiling | a per-tick job rate in `stepUpkeep`'s regen branch | **1% of max hp a second, cap 0.85** | Waits `REGEN_DELAY_TICKS` after a hit on either unit |

**Step 4 runs beside steps 1 to 3, not after them.**
- It does **not** go through `stepAuras`, which returns at once unless `fwLive`, runs only every `AURA_CADENCE_TICKS` (10), and clears every aura column at each cadence. A world with no field works would never heal.
- Instead, `stepUpkeep`'s regen branch takes `rate = max(aura rate, job rate)` and `cap = max(aura cap, job cap)`.
  - The job rate and cap are the working repairer's `repair` block.
  - They apply on a tick when `repairBy[i] >= 0` and every repairer ordered onto the hull and adjacent has gone `REGEN_DELAY_TICKS` without a hit (the same set as section 2.5's "either").
  - The patient's own delay is the existing check.
- The job writes no aura column, so there is no cadence lag and the field-works path is untouched.
- Hp climbs while the components are worked, as under a workshop.

**What the times mean.** 30 s is the workshop's own `repair_components_s`, so the engineer brings one workshop clock to
the hull, one component at a time:
- A `combat_ineffective` Lavi (stuck and gun-out) is sound and armed after 90 s of quiet work.
- A workshop does the same in 30 s, because it clears everything at once.
- The workshop stays the better repair and keeps its price.

**What the hp numbers mean** (Lavi, 3,000 hp).
- 1%/s is the workshop's rate. 30% to 85% takes 55 s once the 10 s delay has passed.
- Field regen alone stops at 70%, at 0.49%/s.

**Why the ceiling is 0.85 and not 1.0** (D4).
- GH-560 made hp the thing that ends a vehicle. A field repair to full would let one engineer reset a Lavi's two-to-three-penetration life every time it pulls back.
- A ceiling below the workshop's 1.0 keeps "go back to the workshop" a real choice.
- 0.85 is an estimate; the probe in section 7 measures it.

### 2.5 Adjacent, still and quiet: when the clock counts

A tick of work counts only when all three of these hold.

**1. Adjacent.** The repairer is within `REPAIR_GAP_TILES` (E: **0.5 tiles**, in `tuning.ts`) of the patient's
footprint. The footprint is the GH-421 hull **capsule** (`mobility.footprint`): a segment along the hull, offset by its
`centre_along_tiles`, with a radius of its half-width.
- For a vehicle repairer (the D9), the test is capsule to capsule: the distance between the two segments, minus both radii.
- For a foot repairer (the demo squad), the test is point to capsule: the distance from its centre to the patient's segment, minus the patient's radius.
- Both are pure Q16.16 reads. If the sim has no such helper, S2 adds one, pure and tested.

Why not centre to centre:
- A hull never pushes another; it steers round, waits or stops at its goal.
- Nose to tail, a D9 (half-length 1.14) and a Lavi (1.03) cannot get their centres closer than about 2.2 tiles, so any centre-distance reach shorter than that never counts from the front or the rear.

**Where the repairer stands.** It walks to the patient's **nearer flank point**: the footprint's centre (the hull centre
moved by `centre_along_tiles`), offset along the side normal by the patient's half-width, plus the repairer's half-width
(0 for foot), plus 0.25 tiles.

The passive assist's 2-tile, centre-to-centre radius stays as it is (D14).

**2. Still.** `moving[repairer] === 0` and `moving[target] === 0`. A stuck hull that still holds a move order counts as
still for this rule, because it cannot move.
- A move by either sets the current step's clock to zero. It does not end the job.
- When the target stops somewhere else, the repairer walks to its new flank point, as `tend` follows its patient.

**3. Quiet.** Neither unit took a hit this tick: `lastDamagedTick !== tickCount` for both.
- **A hit on either zeroes the current step's clock** (D5). This is the field fix's rule, now applied to the repairer as well: a man under fire is not turning wrenches.
- "Either" means the patient or **any** repairer ordered onto it that is adjacent this tick, not only `repairBy`. So a lone repairer hit this tick zeroes the clock, and so does a hit on the stand-by. For step 1, `stepFieldFix`'s reset reads the same set; for steps 2 and 3 the job clock does.
- For hp, a hit on any repairer in that set stops the job rate for `REGEN_DELAY_TICKS`, the same delay the patient's hits impose (section 2.4). The patient falls back to field regen, or to a covering aura, meanwhile.
- Hp already restored stays, and a completed step stays completed.

No RNG anywhere (invariant 3). Every clock is an integer tick count.

### 2.6 The passive assist and the deliberate job together

The passive assist is unchanged (D14). A `repair` unit standing still within 2 tiles of a stuck hull still doubles its
field fix, with no order given. The job is the deliberate, faster version.

**`fieldFixRate` keeps its one-source role and its contract.** It still does not read this tick's hit; the hit reset
stays `stepFieldFix`'s. It gains one case:
- 3 while a repairer is ordered onto the hull and is adjacent and still;
- else 2 for the assist;
- else 1.

Assists still do not stack. The HUD countdown therefore runs at the job's rate whenever the job is in place, and the
"repair reset" cue shows the hits, as today.

### 2.7 Data

```json
"repair": { "component_s": 30, "hp_per_s": 0.01, "hp_cap": 0.85 }
```

**The block.**
- It is required on a type with the `repair` ability and refused on one without it. `validate:data` enforces this with a new check in `tools/`.
- It is authored on `demo_squad` and `dozer_d9` with the same numbers in v1.
- A per-type difference, for example a faster D9 the way `construct_rate` 1.5 is faster, is data the lead can ask for later (D3).
- Reach is a tuning constant, not data, so every repairer is adjacent by the same rule.
- Adding a repairer stays JSON only (the content rule).

### 2.8 Aircraft, the enemy and the AI

- **Aircraft: no** (D8). The mobility-kills spec's §3.4 item 4 stands: a forced-landed aircraft stays down until a workshop clears it or it is destroyed. The order refuses an air target.
- **Enemy and AI: nothing new.**
  - No Sarim hull is hard. The militia weapons workshop is an area repair that already ships.
  - No Sarim unit carries `repair`.
  - The enemy AI issues no repair order, and no mission needs one.
  - A future hard Sarim hull inherits the field fix with no AI code, as GH-706 said.
- **The scripted mission runtime** issues no `repair` order. Missions stay declarative data, so no mission schema change is needed.

## 3. Presentation (HUD, cursor and feed only; no world mark)

- **Order.** With a repairer selected, a right-click on a damaged friendly ground vehicle is a `repair` order, with a repair cursor (`input/cursor.ts`, `intents.ts`). It sits beside the rescue and tend cases. Shift does not append: like `tend`, the job ends only when it is done or replaced.
- **The repairer's card.** `Repairing <hull name> 0:24` for the current step. `Waiting: hull moving` or `Waiting: under fire` while a rule in section 2.5 holds the clock.
- **The patient's card.**
  - The existing `Repairing 0:47` line counts at the job's rate through `fieldFixRate`.
  - The new steps show `Running gear 0:18` and `Gun 0:12`.
  - The "repair reset" cue is reused for a hit on either unit.
  - A chip `Engineer: repairing` matches the existing "Workshop: repairing".
  - One pure sim read, `repairJobOf(i)` (step, ticks and rate), serves the card, as `fieldFixRate` serves the countdown. The app's existing `repairTicksLeft` helper (`ui/combat-state.ts`) turns it into the time left; the name is taken, so the sim read gets a new one. The app never re-derives the rule.
- **Feed.** A new `repaired` event carries the step: running gear, gun, or done. It reads "running gear repaired" or "gun back in action". `fieldFixed` keeps its wording for the crew's own fix.
- **Advisor** (versus, if opened; D9): a `net.advisor.cmd.repair` line beside rescue's.
- **No world mark.** This is the GH-706 rule and the lead's standing rule on world status overlays. Every string goes through `t()` and `en.json`.

## 4. Logistics price, the brigade economy and field works

### 4.1 The options

- **P1: no per-repair price (recommended, D10).** The price is the repairer's own, its time off other work, and the exposure.
  - The repairer's own price: demo squad 300, D9 586.
  - The time: a D9 repairing is not building or clearing.
  - The exposure: it must stand still beside a hull that was just shot.
- **P2: a debit per repair from the mission purse,** for example 5% of the patient's logistics price per component.
  - The sim never prices anything. Production and field works are runtime-priced (`RuntimeCommand`, R-3), so this needs a runtime-checked path: the runtime debits on the job's start event, and refuses or cancels when the purse is short.
  - It adds a purse dependency to a sim job. Versus economy rooms would need it too.
  - It buys little beside the workshop, which is already the priced repair.
- **P3: a carried parts stock,** N repair kits a repairer refills at a camp. This is resupply for engineers: section 5's constraint applied to wrenches. Not recommended.

### 4.2 How P1 fits

- **Field works.** The workshop (300) and the forward camp (350) stay the bought, better repair:
  - area, not adjacent;
  - every component at once in 30 s;
  - a ceiling of 1.0;
  - the Lavi's APS stock refilled.

  The engineer is the slower, exposed, one-hull-at-a-time field version. A mission that offers the workshop in its works menu still makes building one worth it.
- **The brigade economy.**
  - Repair touches no brigade credit, Roar coin or upgrade. `creditsFor` and `applyUpgrades` are untouched.
  - No repair-rate upgrade track is proposed: `UPGRADE_PATHS` is mirrored in three places, as GH-57's note found for stores.
  - The campaign value is survival. A hull that would have been lost and is repaired stays on the roster as a survivor (`roster.surviving_units`, capped by `ROSTER_CAP`). A loaned hull still goes back to its lender (L-1).
  - Neither carry-over rule changes.
- **Logistics as throughput** (GDD §3). Repair buys back hulls instead of new ones, which is what GH-10 meant by "something to buy besides more rifles". Under P1 the purchase is the repairer itself.

## 5. Resupply: does ammunition have to become a constraint first?

**Yes.** With every weapon unlimited, there is nothing to restore except the APS stock (section 0), and that stock already
rearms itself in quiet and is refilled by the workshop. A `resupply` ability in v1 would do nothing a player could see.

### 5.1 The candidate constraints

| | What becomes finite | What it costs |
|---|---|---|
| R1 | APS stock only: a resupply unit adjacent refills the reserve | Nearly nothing. It only helps the Lavi, between its own 30 s rearm and the workshop. Too small to be the feature |
| R2 | **Ground missile weapons only** (the `atgm` weapons of `at_team`, `at_nlos_team` and Sarim's `atgm_cell`), through GH-57's E1 finite stores (`weapons[].magazine`, a hashed stores column behind a `storesLive` latch) | Moderate. See 5.2 |
| R3 | Every ground weapon's ammunition | Large. Every unit's value on the cost curve moves; 50 unit types, 41 of them armed, every armed ground type to re-author; AI must resupply or the enemy is unlimited. Not recommended |

### 5.2 What R2 would cost

- **Engine.** It depends on GH-57 S2 (E1, finite stores), which is designed but unbuilt. Resupply cannot start before it lands, and E1 itself was scoped for aircraft. Its column is generic, but the "no reload in the field" reading of an absent `reload_s` would apply to a ground team for the first time.
- **The cost curve.** Every type given a finite missile magazine must be re-fitted with `pnpm balance` inside the tolerance band. Its value falls with the stock, so its price or magazine moves.
- **The §5.7 targets.**
  - The standoff gate already scores a "3-missile engagement each", so a magazine of 3 or more leaves it as it is. A smaller one changes it.
  - "ATGM Pk vs unprotected armour ≈ 0.7" is a per-shot figure and does not move.
  - The urban 3:1 curve uses rifles and MGs and does not move under R2.
  - The backtest has no resupply. Each gated case would need a stated stock, and a probe of what happens when it runs out.
- **The enemy.** Sarim's `atgm_cell` would need the same stock, or the asymmetry is a design decision of its own. Sarim has no resupply unit. (`manpad_team` also carries an `atgm`-typed weapon; whether an air-defence missile is in scope is a question for that issue.)
- **Versus.** It changes the fairness reading of every room with an ATGM on the menu, so it needs its own versus probe.
- **UI.** A stores readout on the card. GH-57's Q8 already recommends one for the jet.

### 5.3 Recommendation (D11)

- **Resupply is its own issue**, after GH-57 S2 lands, scoped to R2 (ground missile stocks), with its own design and its own balance gate.
- **v1 of this work ships no resupply.** `resupply` stays in the enum, unread, and no unit carries it.
- R1 (D12) is **not recommended** as an interim: it would add an order that saves a few seconds over the Lavi's own rearm.

## 6. The four invariants and the GDD

1. **20 Hz.** Every clock counts ticks. Times are authored in seconds and converted once at load, as `construct_rate` and the auras are.
2. **Q16.16.** Distances go through `distSqFx` against a squared reach in Fx. Hp rates are Fx fractions per tick, as the aura's `healRate`. No `Math.*` and no floats.
3. **Per-entity RNG.** Repair draws nothing, so no stream shifts.
4. **One-way flow.** `repair` is a `Command`. The app only reads: `fieldFixRate`, `repairJobOf` and the hashed columns. Nothing outside the sim writes sim state.

**The GDD.**
- §5.4's repair sentence needs one clause in the build PR: "an engineer or D9 ordered onto the hull repairs it step by step".
- §10's "Repair by building exists in one form, the workshop's area repair" stays true, because this is repair by a unit, not by building.
- No harvester, construction yard or new structure is added.

## 7. What `pnpm balance`, the backtest and the playtest must show

**`pnpm balance` and §5.7.**
- **Unchanged.** No backtest scenario issues a repair order, so the gate is blind to repair, as it is to garrisons.
- That blindness is stated, not hidden.
- The build adds a **report-only** instrument, `tools/src/backtest/repair-probes.ts`, modelled on `garrison-probes.ts`.

**The probe's rows.**
- (a) A stuck, gun-out Lavi at 30% with a demo squad ordered onto it: time to sound, armed and at the ceiling. Expect 90 s for the components and about 65 s for the hp, in parallel.
- (b) The same with a hit on the Lavi every 8 s: the component clocks must never complete.
- (c) The same with the repairer hit instead: neither the component clocks nor the job's hp rate may run.
- (d) An exchange row. A KDF assault with and without one demo squad, which repairs between two waves, at the §5.7 urban 2:1. This is report only; it reads how much repair is worth and decides whether the ceiling (D4) holds.
- Every row runs 60 seeds and is stated with its build.

**The playtest.** `pnpm playtest` outcomes must not flip, and `LADDER_CREDITS` and `ROSTER_MAX` must not move. Stop if one does.

**Versus.** Stays closed (D9) until `pnpm versus:probe` and the room-economy reads are taken with the order open.

## 8. Build slices (R4) and their gates

### 8.1 Slices (one PR each, in order)

| Slice | What | Class | Gates |
|---|---|---|---|
| S1 | Schema and data: the `repair` block in `unit.schema.json`, the validator rule (block required with the ability, refused without it), the block on `demo_squad` and `dozer_d9`. The sim reads nothing yet | R2 (data) | `pnpm validate:data`, schema tests, a falsified validator check |
| S2 | Sim engine: the `repair` command, the job columns of section 2.3 (`repairTarget`, `repairBy`, `repairStep`, `repairTicks`), `stepRepairers` and the flank point, the capsule distance reads (capsule to capsule, point to capsule), the job rate in `stepUpkeep`'s regen branch, `fieldFixRate`'s third case and `stepFieldFix`'s repairer reset, the workshop's reset of the job clock, the three dispatch exemptions of section 2.2, `repairJobOf`, the `repaired` event, snapshot-schema rows | **R4** | sim-guard and the lead's sim-guard label; `pnpm test:determinism` (8.2); unit tests for each rule in 2.2 to 2.6, each falsified by a named one-line mutation; `pnpm balance` unchanged; `pnpm playtest` not flipped; `pnpm snapshot:witness` row for the new columns |
| S3 | Net: `cleanCommand`, `protocol.ts` and `ownership.ts` carry `repair`. Versus is closed by the GH-1946 precedent: `versus-roster.ts` registers `demo_squad` and `dozer_d9` without their `repair` block (`withoutRepair` beside `withoutTend`), so the order is refused in a room while the `repair` ability, and with it the passive assist, stays | R4 (net) | net tests; a falsified strip test (a room's D9 keeping its block must go red) |
| S4 | App: the right-click intent and cursor, the repairer's and patient's card lines, the chip, the feed, `en.json` keys | R3 (UI) | `pnpm validate:ui`, app tests, `ui:routes` on CI |
| S5 | The report-only repair probe (section 7) and the §5.4 GDD clause | R1 | the probe's own falsification (a mutated rate moves row (a)) |

Resupply is not a slice here. It is the separate issue of D11.

### 8.2 The golden hash

**Recommended (D13): the new columns fold into `hash()` behind a `repairLive` latch.**
- The latch is set by the first accepted `repair` command, like `fmLive` and `woundLive`.
- A world that never orders a repair hashes byte for byte as today. The existing golden pins, the versus pins and every snapshot stay still.
- S2 adds a new golden world that orders a repair (`REPAIR_WORLD_PIN`). That pin is the hash S2 adds, with the reason in the same commit.
- The `fieldFixRate` change returns 3 only while a job is in place, so it moves no shipped replay either.
- So, plainly: under the latch **no existing golden hash moves** in S2. The issue's "golden hash moved in the same commit" is met by the new pin, and the S2 PR body says so.

**The alternative: always hashed.** Every golden hash moves in S2, with "GH-2792: repair job columns" as the stated reason.
This is simpler code, but it moves every pin with no behaviour change to show for it.

## 9. Decisions for the lead

One question at a time. Each has a recommendation; the default is what the build does if the lead says "as recommended".

| # | Question | Recommendation (default) |
|---|---|---|
| D1 | Which model: data only (A), an ordered repair job (B), or towing (C)? | **B** |
| D2 | What the job restores: running gear, gun and hp, or a subset? | **All three, in the order of 2.4**, hp alongside |
| D3 | Component times: 30 s a step, the workshop's own clock; same numbers for the D9 and the demo squad? | **30 s a step, same for both** |
| D4 | The field hp ceiling: 0.85 below the workshop's 1.0, at the workshop's 1%/s? | **0.85 at 1%/s**, to be read by probe row (d) |
| D5 | Interruption: a hit on either unit zeroes the current step's clock and pauses the job's hp rate for 10 s; hp and finished steps are kept? | **Yes** |
| D6 | Adjacent reach: 0.5 tiles from the patient's footprint, worked from its nearer flank? | **0.5 tiles, flank** |
| D7 | Does an idle repairer pick a damaged hull on its own (an automatic job, as the medic's tend)? | **No, order only in v1.** A D9 driving into the open by itself is a loss the player did not choose, and the passive assist is already the automatic part |
| D8 | Aircraft: may the order repair a forced-landed aircraft? | **No.** The mobility-kills spec's §3.4 item 4 (no field fix for aircraft) stands |
| D9 | Versus: is the order open in versus rooms (the D9 is on the KDF camp menu)? | **Closed until a versus probe**, by stripping the `repair` block in the versus roster as GH-1946 did for tend; the passive assist stays |
| D10 | Price: no per-repair price (P1), a purse debit (P2), or carried parts (P3)? | **P1** |
| D11 | Resupply: its own issue after GH-57 S2, scoped to ground missile stocks, with nothing shipped here? | **Yes** |
| D12 | Meanwhile, should a `resupply` unit refill the Lavi's APS stock (R1)? | **No** |
| D13 | Hash the new columns behind a `repairLive` latch, or always? | **Latch** |
| D14 | Keep the passive assist (2 tiles, double rate, no order) beside the job? | **Keep it unchanged** |

## 10. Follow-ups (not in this work)

- Resupply (D11): its own design issue, blocked on GH-57 S2.
- The vehicle-movement skill has no sourced recovery, field-repair or rearm figures. Add a references section so the times in D3 and D4 can be checked against real crews rather than the workshop's clock.
- Towing (option C), if the lead ever wants a recovery vehicle.
