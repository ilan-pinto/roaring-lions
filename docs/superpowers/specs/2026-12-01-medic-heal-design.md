# Medics heal damaged squads (design)

GH-1946. Design only: nothing here is built. Lane C (sim) with a Lane A (UI) tail. Written against `origin/dev` at
`36dff8876` (1 Dec 2026). Every open point is a numbered decision (D1 to D20: section 8 and section 10), each with a
recommendation and a default.

**RULED (the lead, 1 Dec 2026, on GH-1946): all twenty recommendations, D1 to D20, are accepted as written.** The defaults
stand where a decision gave one. Builds follow as two R4 slices, one PR each: (1) the rejoin (section 10, staged behind
`EVAC_REJOIN_TICKS = 0`, then switched on), (2) the TEND job and the `tend` order (sections 2 to 7, engine first with the
data off, then switched on in the campaign). The rescue-visibility pack (D9) is PR 1950's. Versus stays closed to TEND
(D11) until the 54-cell read.

The lead's ruling (1 Dec): "both", meaning a heal AND a visible rescue. His complaint: "in all the games that I played,
I was not able to cure or use the medic squads in order to heal units."

A second ruling the same day (the lead, 1 Dec): **a rescued man rejoins his squad even without an aid post.** That is
section 10, decisions D13 to D20. RL Old Mac's play report (GH-1946, comment of 1 Dec) is the evidence for the rescue half
and is cited where it bears.

Read with the GH-707 spec, `docs/superpowers/specs/2026-10-22-wounded-rescue-design.md` (its section 0 rulings win,
and nothing here overrules them), and the infantry-movement skill (scale: 1 tile is 3 m; a rifle squad is 3 figures and
kneels in 0.2 s; its speed and kneel values are backtest-set and not to be changed here).

---

## 0. The finding that changes the question

The issue says a medic "does not restore a unit's HP". **That is not what the shipped data does.** `data/units/kdf/
inf_medic_squad.json` has carried a unit aura since E1 (GH-709):

```json
"aura": { "area": [ { "radius": 2.5, "affects": "foot", "heal_per_s": 0.02, "heal_cap": 1.0, "stationary": true } ] }
```

`stepUnitAuras` (`sim.ts`, called from `stepAuras` every `AURA_CADENCE_TICKS` = 10 ticks) gives every friendly foot unit
within 2.5 tiles of a medic that has no movement order (`moving[c] === 0`) a heal rate of 2% of max hp a second and a
ceiling of 100%. `stepUpkeep` applies it after `REGEN_DELAY_TICKS` (200, 10 s) with no damage taken. The squad's card
even says so (`hud.card.chip.medic`, "Medic: healing", `works-model.ts` `auraChipKey`, own units only).

So the medic heals today. The lead did not see it. The design question is therefore not "add a heal" but "why is the
heal that ships unusable, and what is the smallest change that makes both the heal and the rescue something a player
finds and uses". Section 0.1 measures the first half; sections 1 to 9 answer the second.

### 0.1 Measured: what the shipped heal does

A throwaway headless probe (appendix A; the sim only, no UI, no browser). One `inf_squad` (hp 400) at tile (20, 20) and,
where stated, one `inf_medic_squad` beside it. `hp` set at tick 0, no enemy, 120 s run, readings every 10 s.

| case | 10 s | 20 s | 30 s | 40 s | full at |
|---|---:|---:|---:|---:|---|
| no medic, squad at 50% | 55% | 60% | 65% | 70% | never: field regen stops at the 0.7 cap |
| medic 1 tile away, standing, 50% | 70% | 90% | 100% | 100% | 24.8 s |
| medic 2.4 tiles away, standing, 50% | 70% | 90% | 100% | 100% | 24.8 s |
| medic 2.6 tiles away, standing, 50% | 55% | 60% | 65% | 70% | never (outside the aura, so field regen alone) |
| medic 1 tile away, **given a move order**, 50% | 55% | 60% | 65% | 70% | never (`stationary`) |
| medic 1 tile away, standing, 20% | 40% | 60% | 80% | 100% | 39.7 s |
| medic 1 tile away, standing, 50%, a hit (60 hp) at 30 s | 70% | 90% | 85% (hit) | 85% | back to full by 50 s: the heal waits the full 10 s after the hit |

Three numbers decide everything below: a medic heals at **2.0 percent of max hp a second against field regen's 0.49** (the aura
rate replaces the regen rate, it does not add to it), it **reaches only 2.5 tiles (7.5 m)**, and it **works only while it stands still and its patient has taken no
damage for 10 s**. For scale: `kdf_medic_station` heals 1%/s over 4 tiles; the ambulance 1.5%/s over 3 tiles, also
stationary; field regen 0.49%/s to 0.7.

### 0.2 Why the lead could not use it (hypotheses, each checkable)

I have NOT run the UI. The GH-1946 investigation (the `playtest` agent's walk) answers 1 to 5 of the issue. Reading the
code, the likely causes, in order of weight:

1. **There is no way to put a medic with a squad and keep it there.** No follow, no tend order, no stance. A medic
   standing still beside a squad heals it; the moment the squad moves the medic is two tiles behind, and the player must
   select the medic, give it a move order, which makes it non-stationary until it arrives. Healing happens only if the
   player parks the medic next to the patient and waits 10 quiet seconds.
2. **An idle medic wanders off to rescue.** `stepMedics` sends an idle medic (`MED_IDLE`) to the nearest friendly wounded
   within 8 tiles, which makes it `moving` and so not stationary. A medic that is rescuing is not healing; one that has
   nothing to rescue is idle and stands wherever it was last, usually the rally point.
3. **Nothing says it heals.** The card blurb reads "Treats wounded men under fire and stretchers them out. It barely
   fights, and a load slows it." No word about healing. The only cue is the card chip on the PATIENT, which the player sees
   only by selecting the patient while the aura is on it. The Store has a "Heals troops near it" tag
   (`stores.adds.tag.heal`) for units bought there, which the medic is not.
4. **The heal is gated on a quiet patient.** A squad that has just fought, which is when a player wants a medic, is in
   its 10 s delay: it takes damage every few seconds in a fight, and the delay restarts on every hit it takes
   (`lastDamagedTick`, `sim.ts`'s damage paths).
5. **Rescue is real but unexplained.** The rescue cursor, the right-click-a-casualty order (`intents.ts`), the automatic
   idle pick and the formation `casualty` call all exist (GH-707, GH-859). Nothing in the tutorial or the card teaches
   them.

If the walk shows the player never SEES a wounded man, causes 1 to 4 matter less and the rescue half (decisions D9 to
D11) carries the ruling. The decisions are written so the two halves can be taken separately.

### 0.3 Where the play report and the probe disagree

RL Old Mac's report says "Nothing heals a damaged squad's hit points except the Medic Station and Aid Post field works."
Section 0.1 says a standing medic within 2.5 tiles does, 50% to full in 25 s. Both can be true: the report played
`beit_sahwan_breach` three times and `jurf_nadi_2_foothold` once and does not say a medic was ever parked beside a damaged
squad that had been unhit for 10 s, which is the only case where the aura fires (and the medic in those games was out
rescuing, so `moving` or off with the wounded). **I have not seen the aura fire in the UI, and the report did not look for
it.** Before D2 and D3 are decided on the probe's numbers, ask the walk to do one thing: park a medic beside a hurt squad in
a quiet moment, select the squad, and read whether the card prints "Medic: healing" and the bar fills. If it does not, the
probe is measuring a world the UI does not reach, and that is a bug to find before any design.

The report's other findings are used below: the wounded man hidden under his squad (D9), the card with no rescue line
(section 5), "Wounded Soldier" printed as "broken" (D9), the evac point drawn nowhere (D9), and, for section 10, that a
man delivered at `wounded_evac` leaves alive and his squad stays at 1 of 3.

---

## 1. Scope: what heals

**Infantry only. No vehicles.** Recommended and the default (D1).

- The medic aura already says `"affects": "foot"` and the field-works row for vehicles is the workshop
  (`stepFieldFix`, component repair), a different mechanic with a different bar (a Lavi's HP is not a squad's men). A
  medic that "heals a tank" would also need an answer to GH-560 (hp alone ends a vehicle) and to the balance doctrine
  for armour. Out of scope.
- **Air and civilians: no.** Aircraft are excluded by `stepUnitAuras` (`t.isAir`). Civilians (side 2) are not in the
  side's aura loop; their rescue is the GH-707 down-in-place path, unchanged.
- **The medic's own squad:** `stepUnitAuras` skips `i === c`, so a medic does not heal itself. Unchanged (no change
  proposed): a damaged medic team goes to the aid post like anyone else.
- **Wounded men** (role `wounded`, `horsDeCombat`) are never healed by an aura: they bleed, a medic treats them
  (`treat_s` 6) and an aid post admits them. This is the GH-707 split and stays: **heal restores a squad's hp; rescue
  restores its men.** The lead's "both" is these two verbs, kept distinct on the card and in the feed.

## 2. The model: three options

All three keep the heal as the existing pure-sim aura read, never a new RNG draw, and keep rescue as it is.

**Option A: data-only, make the passive aura easier to use.** Drop `stationary` (the medic heals while it walks with the
squad) and/or widen the radius. No code. The `stationary` clause exists because the same effect type serves the
ambulance and workshops, and "heals while driving" would change the ambulance's deal; it is per effect, so the medic's
row can drop it alone. Cheapest by far; cannot make the medic find a patient; cannot be discovered.

**Option B: an active TEND job (recommended).** The medic gets one more automatic job and one more order, beside rescue:
an idle medic with no wounded in reach and a damaged friendly foot squad within `tend_radius_tiles` walks to that squad,
**stops within the aura's reach and stands still** (so the existing aura applies, unchanged), and stays until the squad
is at its ceiling or is sent away. A player right-click on a damaged friendly squad with a medic selected is the same job
by order. The heal NUMBERS stay the shipped aura's. What B adds is the medic coming to the patient and standing right, and
a verb the UI can name.

**Option C: a bespoke heal-over-time block on the medic.** A new `rescue.heal` block with its own rate and reach, applying
under fire, bypassing `REGEN_DELAY_TICKS`. Most expressive, and the most dangerous: it changes combat outcomes (a squad
that heals under fire is a different squad), re-prices the medic on the cost curve (295 logistics, population 1), and
moves the section 5.7 tables. Not recommended for v1; see D5.

**Recommendation: A's drop of `stationary` plus B (D2 and D3)**, in two steps so each can be measured on its own (section
9). The heal rate, radius and delay are untouched until the lead asks (D4, D5).

## 3. Rate, reach, cap

All three numbers already exist; v1 changes none of them.

| | now | v1 proposal | note |
|---|---|---|---|
| Rate | 2%/s of max hp (`heal_per_s` 0.02) | **same** | 50% to full in 25 s; 20% to full in 40 s (appendix A) |
| Reach | 2.5 tiles | **same** | 7.5 m; the tend job stops the medic at 1.5 tiles so a squad's three figures and its two are both inside |
| Delay | 10 s without damage (`REGEN_DELAY_TICKS`) | **same** | the global "under fire" rule; D5 |
| Cap | `heal_cap` 1.0, scaled by `figuresUp / figures` | **same** | see below |
| Stacking | max over covering effects, order-free | **same** | two medics, a medic and a station, never add |

**The cap is the scarred maximum, and that is already how it works.** `stepUpkeep` takes `cap = type.hp x auraCap`, then
`scaleDown(cap, figuresUp, figures)` once wound content is live, so a three-figure squad down to two men heals only to
two thirds of its hp. The missing man returns by rescue and admission at an aid post, where `rejoin` gives
`scarredShare(share, scars)` = `share x max(0.4, 1 - 0.2 x scars)` (`wounds.ts`, `tuning.ts` `WOUND_SCAR_STEP` 0.2, floor
0.4). Therefore: a medic can bring a hurt, whole squad to full; it cannot bring back a man. It can bring a squad that has
LOST a man to its (lower) ceiling. That keeps rescue worth doing and heal bounded. D6 asks whether the lead wants
anything else.

**Equal-footing check against what is already shipped:** with the medic, a squad at 50% reaches 100% in 25 s; the
station does the same in 50 s over a wider area. A medic is a mobile station at twice the rate and 0.6 times the reach,
for 295 logistics and an 18 s build. That is not obviously cheap, and the versus probes in section 9 decide
whether it is.

## 4. Under fire, stacking with rescue, wounds and scars

- **Under fire: no, by default (D5).** The delay is per PATIENT (`lastDamagedTick[i]`), the same rule every heal and
  every regen obeys ("one rule for under fire", the comment in `stepUpkeep`). A medic standing in a fight heals nobody
  until the shooting at that squad stops for 10 s, which is the realistic reading of a combat medic stabilising the
  wounded under fire (GH-707's treat) and healing the walking wounded afterwards. The lead can ask for a shorter delay
  for a medic's patients (D5 option b: `REGEN_DELAY_TICKS` x 0.5, 5 s). Not bypassed in v1: a heal under fire turns a
  295-logistics medic into the dominant unit in every fight and cannot be measured by `pnpm balance` (section 9).
- **Does tending stop rescue, or the reverse?** Rescue wins, always. `stepMedics` already has the order of work:
  carrying, then the nearest wounded within `rescue.radiusSq`, then idle. TEND is a fourth state after idle, entered only
  when `pickWounded` returns -1, and it is dropped the moment a wounded man is pickable (so a squad that sheds a man
  while being tended gets the medic walking to the man at once). A stationary medic that is tending keeps its aura
  throughout, so it does not stop healing the others near it while it treats one wounded man at a time: it stops
  `stationary` only while it walks.
- **Order of priority between patients:** lowest `hp / maxHp` first, ties by nearest then lowest id (a strict `<` scan,
  as `pickWounded`), within `tend_radius_tiles` (default 8, equal to the rescue radius so one number explains both) and
  not "already some other medic's job" (a squad with a medic already in reach is not a candidate, so two medics spread).
- **The medic never walks into fire to heal.** A candidate squad is one whose `lastDamagedTick` is at least
  `TEND_QUIET_TICKS` (60, 3 s) old, and the job is dropped, with the medic holding, if the patient takes damage on the
  way. Rescue has no such rule (it is the lead's GH-707 behaviour: "treats wounded men under fire"); this is the
  asymmetry: a man who is bleeding is worth the risk, a squad with a headache is not (D7).
- **Scars and wounds:** unchanged. Heal does not touch `scars`, `figuresUp`, `woundState` or `bleedTicks`.

## 5. AI and idle behaviour, the order, the UI

**Idle (the new behaviour).** `MED_IDLE` becomes: pick wounded (rescue, as today); else pick a TEND patient; else stay. A
medic parked by an order (`medTimer < 0`: a halt, stance or unload) or holding a fire or boarding order never auto-tends
(the existing `stepMedics` guard, unchanged). A medic inside a combat formation keeps the formation's rules: the
`casualty` call sends it out; a TEND job would pull it out of the ring, so **a group member never auto-tends** (D8).

**The order.** A right-click on a damaged friendly foot squad, with a medic selected and no shift, issues `tend`. It is
`rescue`'s twin: `{ kind: 'tend'; ids: number[]; target: number }` in `intents.ts`, a `Command` kind (so
`cleanCommand`, the room protocol list and the ownership check in `packages/net` all gain it; `ownership.ts` gets its own
case: own medics, and the target must exist and be the seat's own side, as `rescue`'s versus branch), and the rest of the selection attack-moves as `rescue`'s does
(approved shape, Lane A mock Q4, 22 Oct). A tend order has no timer: the medic stays until the patient is at its
ceiling (`hp >= cap`) or a new order replaces it. A squad that is NOT damaged is not a legal target (the click falls
through to move).

**Cursor.** One new cursor name, `tend`, drawn by the existing `rescue` art with the existing `heal` glyph family
(`CURSOR_ALIAS`: reuse, not draw, as for `attack`/`advance`; the lead's standing preference). It shows when the pointer
is over a damaged own foot squad and a medic is selected. No new art, no Meshy.

**The card.**
- The medic's card gains one line: `hud.card.medic.tending` ("Tending {name}") or `hud.card.medic.idle` ("Idle: heals
  squads within {n} tiles"), the second always present so a player who selects a medic learns what it does. Own units only.
- The existing patient chip (`hud.card.chip.medic`, "Medic: healing") stays.
- The medic's blurb in `data/units/kdf/inf_medic_squad.json` is rewritten to say both verbs ("Heals squads that stand
  near it and stretchers wounded men out of the fight. It barely fights."), a data edit, and the Store tag already
  exists. One line in `data/locales/*` if the unit text is overlaid (`unit-locale.test.ts` pins it).

**Presentation (diegetic only; the lead's standing rule is no status marks in the world).** A tending medic plays the
`treat` kneel clip it already has for rescue, facing the patient. No pulse, ring, cross or particle. The patient's hp bar
(the existing band overlay) fills as hp rises; that is the visible heal. The feed line `heal.start` ("Medic team is
tending {squad}") is rate-limited to one a minute per side (like the "Medic!" call, 8 s per side), and silent on the
second of two medics.

**What "a visible rescue" means (the lead's second half).** Today a rescue is visible in three places: the wounded man's
own entity draws prone (`down` clip), a bleed ring on the unit card, a minimap wounded icon, the "Man down" feed line and
the "Medic!" radio call (GH-707 section 7). What is not there: a **cue on the squad that lost a man**, which the lead has
only seen as a squad that suddenly draws two men instead of three (`figuresUp` drives `squad-rig`'s figure hiding), and
**a prompt to rescue**: nothing tells a player who has no medic selected that a man is bleeding. Decision D9 proposes
the two small DOM fixes (a "wounded man down: N s" alert row that selects the nearest medic on click, and the tutorial
line); D10 asks whether the lead wants the automatic rescue pick extended to enemy wounded (it is not, by GH-707 D2).

## 6. Versus fairness and the probes

- **Sarim has no medic and no rescue unit.** Today the medic is on the KDF camp menu only (3 Nov ruling,
  `production-numbers.md` section 6). Any strengthening of the medic is a KDF-only strengthening. That is a fairness
  question, not a design flaw: the lead ruled the medic into the room after a fairness check that read 60/40 on Tel Marum
  Sarim friendly. The heal is the same ruling's dependency: the check measured a medic whose aura nobody could reach, and
  a TEND job is the first time that medic is worth its 295 logistics in a fight. **The 54-cell protocol (nine pairings on
  three maps, both ends, fresh seeds, PR 947's) must be re-run before TEND is switched on in a room** (D11).
- **Doctrine picks (GH-1383):** `kdf_urban`'s signature formation is a casualty drill answered by the medic (design section 3.4). TEND
  is a direct buff to it. The doctrine neutrality gate (`validate_balance.py --doctrines`) reads PRICES and cannot see a
  behaviour, so a TEND job moves a doctrine's strength with no row moving. Record it in the doctrine design's open
  questions, not in this one.
- **The campaign.** The medic is loaned in every campaign mission but the tutorial (GH-707), so a TEND job is a change to
  nearly every shipped mission's feel. `pnpm playtest` plans do not command the medic, so a medic that auto-tends becomes a new idle behaviour
  inside every plan's win: the playtest margins (120 s and 20% over the slowest 30-seed win) can move. The campaign
  probe: `pnpm playtest` on the full ladder before and after, and a report of per-mission medic work done (patients
  tended, hp restored, seconds standing in the aura).

**What the probes must show before anything is switched on** (the measurement plan, section 9 as numbers):

| probe | claim it must carry | falsified by |
|---|---|---|
| `pnpm playtest`, byte-identical with the engine in and the data off | the engine moves nothing by itself | a pin that moves with no data change |
| `pnpm playtest`, with `tend` on | no outcome flips; floors and `LADDER_CREDITS` re-pinned with reasons; time ratios reported | an outcome flip is stopped and sent to the lead |
| `pnpm versus:probe -- --economy` (the rescue arm, `--rescue-buy`) | win rate within the lead's fairness bar over the 54 cells, medic bought and idle | any cell outside the bar goes to the lead before re-tuning |
| `pnpm balance` (section 5.7) | byte-identical rows: a medic is not in the table | a changed row means the table fielded one |
| a new report-only instrument in the shape of `tools/src/backtest/garrison-probes.ts`: damaged squads within 8 tiles of an idle medic, seconds of aura per game | the job is reachable (counts above zero in a normal game) | zero means TEND never triggers |

## 7. Invariants

1. **20 Hz fixed tick.** The job is a state machine stepped in `stepMedics`, once a tick; the heal is `stepUpkeep`'s
   existing per-tick term. Nothing reads frame time; the card line reads `sim.state`.
2. **Q16.16, no floats, no `Math` or `Date`.** The patient priority is `hp / maxHp`, compared as the cross product
   `hp[a] x max[b] < hp[b] x max[a]` in integer `fx.mul`, never a division; radii are squared fixed-point as
   `rescue.radiusSq` is. `tend_radius_tiles` converts at load as `radius_tiles` does. No new constant outside
   `tuning.ts`: `TEND_QUIET_TICKS` joins `REGEN_DELAY_TICKS` there.
3. **Per-entity RNG.** No draw. A TEND pick is deterministic (nearest then lowest id), so it consumes no stream and shifts
   no other unit's. The only RNG in the medic's world is the wound roll at a share crossing, untouched.
4. **One-way data flow.** `tend` is a `Command` in, sim state out: the sim moves the medic with `medicGoTo` (a goal and
   a pooled flow field, the existing path), never a position write. The renderer reads `medState` for the kneel clip and
   the card reads the same columns. `cleanCommand` and the net protocol list carry the new kind (the CLAUDE.md rule), and
   the room's ownership check refuses a `tend` naming an enemy squad.
5. **The hash fold stays behind a live flag; no pin moves until it is on.**
   - New columns: `tendTarget` (Int32, -1 when none) and a per-medic `tendTicks` (Uint16, the job's age, for the
     give-up rule). `medState` gains a state `MED_TENDING`, an existing column's new value.
   - Their fold is gated by a new flag `tendLive`, set at `addUnitType` when a type declares `rescue.tend` (the
     `fwLive`/`airLive`/`woundLive` shape: a marker word and no length word). **No shipped unit declares it until the
     switch-on commit**, so with the engine in and the data out, `pnpm test:determinism`, `pnpm balance`, the versus
     pins, the snapshot witness and the replays are all byte-identical. The snapshot schema gains rows for the new
     columns, which moves the schema digest and so by `sim-epoch.ts`'s rule forces a `SIM_EPOCH` bump in the engine
     commit (the lead's call, as with GH-1907 and barriers; the same PR-order caveat applies).
   - The data switch-on is its own commit: it adds `rescue.tend` to `inf_medic_squad` (and drops `stationary` for D2),
     and is the one that moves pins: every golden or room world that fields a medic. Each moved pin is re-pinned with its
     reason, the playtest and versus measurements above in the commit body.
6. **Presentation and the UI never influence the sim.** The cursor, the card line, the feed line and the kneel clip read
   state; none writes.

## 8. Decisions for the lead

Each: the question, my recommendation, the default if no ruling comes.

**D1. Infantry only, or vehicles too?** Recommend infantry only (section 1). *Default: infantry only.*

**D2. Does a walking medic heal (drop `stationary` on the medic's aura)?** A one-line data change that makes a medic
marching with a squad heal it, which is what most players expect and takes no new code. Cost: a mobile medic is a
better unit than the 295-logistics, 2.5-tile stationary one the probe and the fairness check measured; every versus pin
with a medic moves. Recommend yes, **after** the versus 54-cell re-run, in the same switch-on step as D3. *Default: no
(stationary stays); D3 alone then still makes the medic come and stand by the patient.*

**D3. Add the TEND job (auto and by order)?** Recommend yes, as option B: the medic comes to a damaged squad, stands,
and the shipped aura does the rest. It is the piece that makes the heal findable, usable and nameable. *Default: yes,
engine first with data off, so nothing moves until the lead flips it.*

**D4. Rate and reach.** Keep 2%/s and 2.5 tiles. A faster or wider medic needs a balance measurement and moves the
cost curve (`validate_balance.py` prices `support` by role). *Default: unchanged.*

**D5. Under fire.** (a) not at all, the 10 s delay applies (recommended and the default); (b) a medic's patients wait 5 s
instead of 10 (an `aura.delay_ticks` effect field, `stepUpkeep` takes the min); (c) no delay for a medic's patients.
Recommend (a) for v1, (b) after the versus read, never (c).

**D6. The cap.** To full for a whole squad, to its figure-share ceiling for a squad that has lost men (as shipped), the
missing man back only by rescue. *Default: as shipped.* If the lead wants a medic to also restore a man, that is a
rejoin without a casualty and cannot be built from the GH-707 columns; it needs its own design.

**D7. Does a tending medic walk into fire?** Recommend no: it will not leave for a patient hit in the last 3 s and it
drops the job if the patient is hit on the way, while rescue keeps its existing behaviour. *Default: as recommended.*

**D8. Formation members.** Recommend a member of a combat formation never auto-tends (the casualty call is the group's
medic rule, GH-859 P1b). A tend ORDER from the player is always honoured and takes the medic out of the formation, as a
rescue order does. *Default: as recommended.*

**D9. The visible-rescue fixes (UI only, no sim).** (a) a feed alert when a man falls, with a click that selects the
nearest own medic; (b) the medic card's idle line and rewritten blurb (above); (c) one tutorial line in
`beit_sahwan_0_tutorial`'s briefing text or the pause-menu help, wording for the narrative designer; (d) the bleed-timer
ring on the squad's card when it has a man down. *Default: (b) only, which is data and a card line; (a), (c), (d) wait for
the lead's walk.* These land with the rescue half of "both" even if the lead declines D2, D3 and D5.

The play report's follow-ups fold in as further parts of D9, each presentation or UI and none a sim change except (e):
(e) a man who falls ON his squad's tile is hidden by it and cannot be picked (the pick returns the squad inside 40 px):
offset him by half a tile from the squad's centroid on `fallMan`'s spawn (a sim position change, hashed once wound
content is live, so it belongs with the section 10 pin move, not before); (f) the card prints live "treating" and
"carrying" statuses beside "moving"; (g) the evac point is drawn on the field as a map feature (a lead call: the
standing rule is no status marks in the world, and a fixed landmark is not a status, but he should say); (h) a wounded
man is never labelled "broken" in the HUD or the top bar; (i) the hover panel over a casualty with a medic selected
says rescue, not fire; (j) strip the placeholder subtitles marked "Unverified by ear" in `data/audio.json` (the report
counts four). *Default: (f), (h), (i), (j) with D9(b); (e) and (g) wait for the lead.*

**D10. Enemy wounded.** Today an idle medic never goes to an enemy wounded without an order (GH-707 D2) and Conduct
pays +2 each for enemy wounded admitted. Recommend unchanged. *Default: unchanged.*

**D11. The bar to open TEND in a versus room.** The lead's fairness bar for the 54-cell protocol, and whether TEND is
closed in rooms while a campaign-only ruling is made (the `formations_closed_in` shape: a rules-file kind list, no code).
*Default: closed in every versus room until the 54-cell run reads inside the bar; open in the campaign and free play.*

**D12. Campaign.** Switch TEND on in every campaign mission at once (a medic is loaned in all but the tutorial) or
per mission (`unit.tend` as a mission-level opt-out)? Recommend all at once, measured by `pnpm playtest` as one
switch-on step, because a per-mission flag is the shape the lead already declined for wounds (GH-707 ruling 2). *Default:
all at once.*

## 9. Build order (proposed; nothing here is started)

- **H1. Engine, data off, no pin moved except the epoch.** `rescue.tend` schema field (`unit.schema.json`) with
  `tend_radius_tiles`, `tendLive`, `tendTarget`/`tendTicks`, `MED_TENDING`, the `tend` Command (sim, `packages/net`
  protocol and ownership, `cleanCommand`), `intents.ts`'s `tend` intent, the `tend` cursor, the card lines, the feed
  line, all proved with test-only types. R4: sim-guard review, `pnpm test:determinism` three times, the epoch decision.
  `pnpm playtest`, `pnpm balance`, versus pins and the snapshot witness byte-identical (with the schema rows' digest the
  only moved number).
- **H2. Measure.** The five probes in section 6 with the data switched on in a scratch tree (not committed): the
  playtest ladder, the 54 cells, the aura-seconds report. The report goes to the lead with D2, D5 and D11 decided on
  numbers.
- **H3. Switch on.** `rescue.tend` on `inf_medic_squad` (and D2's `stationary` change if ruled), the rewritten blurb,
  every moved pin re-pinned with its reason in the commit body. Versus rooms follow D11.
- **H4. The rescue-visibility pack (D9 a, c, d, f to j)** whenever the lead rules, independent of H1 to H3.
- **H5. Rescued men rejoin (section 10, D13 to D20).** R4, sim-guard: engine with `EVAC_REJOIN_TICKS` 0 and no pin moved, then
  the switch-on commit with the measurements. Independent of H1 to H3 (it touches `evacuateAboard`, not `stepMedics`), so
  it can land first, and it is the half of "both" the lead can see soonest.

Every new check ships with its falsifying input, run (CLAUDE.md): a mutation that drops the `tendLive` gate must move a
pin; one that tends a patient inside its delay must fail the "no heal inside the delay" test; one that prefers the
highest-hp patient must fail the priority test; one that lets a formation member tend must fail D8's.

## 10. Rescued men rejoin their squad (the lead's ruling, 1 Dec)

**Today.** A man delivered to a `wounded_evac` point, or by an air medevac lifting off, goes through `evacuateAboard`:
`alive` 0, `removed` 1, `woundState` GONE, a `woundEvacuated` event, nothing else. His squad never gets him back (the
report's Q4: it stayed at 1 of 3). Only an aid post returns him: `admitAboard` (ADMITTED, a `woundTimer` of the post's
`treat_s` 20, halved to 10 s when a medic had stabilised him), then `dischargePatient`, which sends him to his parent if
that squad is alive and short of men, else the nearest same-type squad of his side below full (measured from the post, ties
to the lowest id), else he leaves alive; `rejoinSquad` then gives `figuresUp + 1`, `scarredShare` of one share of hp, and
`scars + 1` (all in `sim.ts`; `wounds.ts` for the share). The medic delivers to the NEAREST of an aid post, an evac point or
a carrier (`deliveryTarget`), so on a map with both the man may go either way (Jurf Nadi, in the report).

**The ruling, as a single mechanism.** `evacuateAboard` (the ground evac point and the lifting air carrier both end
there) becomes the same hand-off as `admitAboard` with a different timer and no structure: the man is taken off the board
as now, held for a delay, and returned by the existing `dischargePatient` logic. No new rejoin code: the squad choice,
`canRejoin`, `rejoinSquad` and the `woundRejoined` event are reused.

**D13. When does he return?** (a) the moment he is delivered; (b) after a delay. Recommend (b), **20 s** (200 ticks,
`EVAC_REJOIN_TICKS` in `tuning.ts`), the aid post's full `treat_s`: a man delivered to the marker waits twice as long as one
a medic stabilised and delivered to a post (10 s). Why not (a): an instant return makes every delivery a free regeneration
of a man and the aid post pointless (it would only be slower); and 20 s is short enough that the mission rarely resolves
inside it. The timer reuses `woundTimer`; the holding state is a new `woundState` value (WOUND_RECOVERING, 5, after
GONE's 4) or `admittedAt` with a sentinel below -1 for "at a point, not a structure", the build's choice. *Default: (b),
20 s.* A man still recovering when the mission resolves does NOT rejoin and counts as evacuated (the debrief prints it
as today); this is the aid post's own rule for a man still under treatment.

**D14. With or without scars?** With. `rejoinSquad` is the one function and it applies `scarredShare(share, scars)` and
`scars + 1`, the GH-707 Q9 ruling ("weaker each time", mission-scoped). Without scars the marker would strictly beat the
post and the scar model would only bind at a building. *Default: with scars, unchanged numbers.*

**D15. His squad is gone, or full.** The rule is `dischargePatient`'s, measured from the delivery point (the evac marker's
position, or the lifting carrier's) instead of a post's centre: his parent if alive and short; else the nearest same-type
friendly squad below full (ties to the lowest id); else he is evacuated (`woundEvacuated`, no roster entry, as today).
A **last man** (`woundParent` -1, GH-707 ruling 5), a man downed in place (a civilian), an **enemy** wounded and a
**civilian** wounded do not rejoin: they are not squad men, and they keep today's immediate `woundEvacuated` at delivery
(so Conduct's +2 and +3, the evacuate-before civilians' count and the `counts_rescued` objectives, which read
`woundEvacuated`, are byte-for-byte untouched). Recommend as stated, plus one retry: if no squad can take him when the
timer ends, he waits and is re-offered every 20 ticks (1 s) until one can or the mission resolves, rather than being
dropped at the instant the parent happened to be full. *Default: the post's rule exactly (no retry; evacuated at once).*
The retry is the one clause that adds state; take it only if the lead wants no man lost to a timing accident.

**D16. A loaned squad's man; does he go back to the lender?** The sim has no loan concept: `onLoan` is the mission
runtime's, a pure function of the ledger and spawn ids, and the roster write (`checkEnd`) skips loaned bodies. A man belongs
to no roster entry (men are pooled and the debrief prints "N evacuated"), so there is nothing to return to a lender: he
rejoins a squad, and a loaned squad goes back as it is at the end. The one leak the post rule has today and this makes more
likely: a man of an OWNED squad whose parent is dead can rejoin a LOANED squad (the nearest same-type below full), whose
extra man then leaves with the lender. Recommend **no change**: giving the sim a loan flag would put a campaign concept in
the deterministic core, against invariant 4's direction of travel, for an edge that costs a man in a mission the player is
already losing a squad in. A mission-runtime-side fix (the rejoin choice reads `onLoan`) is possible later if play shows
it. *Default: no special case.* The `rescuedBack` service-record credit keeps going to the man's ORIGINAL squad, as
`woundRejoined` already does (`mission.ts`).

**D17. Versus fairness.** Only the KDF has a rescue unit, and side 0 is always the KDF in an economy room (LD1). Checked in
the shipped data: none of the five versus maps (`milh_flats_l`, `rujm_sawda`, `tel_marum`, `wadi_tarfan`, `wadi_tarfan_l`)
carries a `wounded_evac` marker (46 campaign and Free-play maps do), and a room's camp is already an aid post
(`versus_aid`: admit and rejoin, GH-707). So **no room's rescue behaviour changes** from this ruling: a KDF man goes to the
camp and rejoins as he does today. What must be tested, not assumed: a test that builds each versus map and asserts
`evacCount` is 0 (so a future marker added to a versus map is caught); and the Free-play sandbox runtime, which receives
its map's markers, is checked once for whether it declares the point (the report did not play Free play). There is no
fairness delta to measure unless a versus map is given a marker, which would need the 54-cell protocol first. The same
holds for the campaign: it is one-sided by design (the player's medic; the enemy rescues nobody, GH-707 Q11).

**D18. The hash, and who pays.** The change lives inside `evacuateAboard`, which only runs behind `woundLive` (set by
registering a type with a `wounds` block), so a world with no wound content never reaches it and its hash, every versus
pin without a rescue, `pnpm balance` and the determinism goldens do not move on that account. The honest edge: shipped
worlds DO have wound content (every infantry unit, campaign and rooms), so switching the rule on moves any world in which
a medic delivers a squad's man to a marker or a medevac lifts one. Stage it like every other deferred fold:
- **Engine commit, rule off.** `EVAC_REJOIN_TICKS = 0` means today's behaviour exactly (the early return in
  `evacuateAboard`); the new state value, the timer branch and the reuse of `dischargePatient` are tested with a test-only
  constant. No pin moves. The new `woundState` value is hashed already (the column is in the `woundLive` fold); a new
  column is needed only if the holding point cannot ride in `admittedAt`, and a new column moves the snapshot schema
  digest and so the `SIM_EPOCH` (the lead's call, as with GH-1907 and barriers).
- **Switch-on commit.** `EVAC_REJOIN_TICKS = 200` (D13), every moved pin re-pinned with its reason in the commit body:
  `pnpm test:determinism` three times, the campaign playtest (`pnpm playtest`: a medic that delivers to a marker now
  restores a man, so timings, grades and `LADDER_CREDITS` may move; each is measured and reported first), `pnpm balance`
  (the section 5.7 tables field no medic, so byte-identical, and that is asserted), and the versus pins (unmoved by D17).
- **Presentation and counts in the same commit:** `mission-log.ts` counts a rejoined man as rescued rather than
  evacuated, the debrief line follows, `data/release-notes` says it in player words ("A medic who carries a wounded man to
  the evacuation point now gets him back to his squad"), and the stale comment in `mission.ts` ("No shipped map declares
  one", near line 3057: 46 do) is corrected.

**D19. The medic's delivery choice.** Today the medic carries to the NEAREST of a post, a carrier or an evac point. With the
marker now returning men, a post is slower only by the post's own travel and faster to heal (10 s against 20 s) and also
heals the squad's aura; recommend the pick stay "nearest" (no change to `deliveryTarget`), because a rule that prefers a
post would walk a man across a map on a hunch. *Default: unchanged.*

**D20. The visible half.** Because the man now comes back, the squad's regained figure is the one unmistakable cue the
lead can see: `squad-rig` already shows `figuresUp` (a man appears), and the existing `woundRejoined` event can raise a
feed line ("A man is back with {squad}") and the card line "{n} men, {m} rescued". Recommend both, with the same
rate limit as "Man down". *Default: the feed line, rate-limited; the card line comes with D9(b).*

**Tests this section needs, each with the input that fails it** (the CLAUDE.md rule): a man delivered at a marker with the
constant at 0 is evacuated as today (red if the branch ignores the constant); at 200 he is off the board for 200 ticks and
the squad then reads `figuresUp + 1` and `scars + 1` (red if scars are skipped); a dead parent sends him to the nearest
same-type squad below full, none below full evacuates him (red if the rule picks an enemy squad or a different type); an
enemy and a civilian wounded at the marker evacuate at once and Conduct still pays (red if they are held); a world with no
wound content hashes identical with and without the code (the `woundLive` gate; red if the branch runs un-gated); the
five versus maps have `evacCount` 0.

---

## Appendix A: the probe (throwaway; sim only)

`tools/src/zzprobe/medic-heal.ts`, not committed; the source is below so the table can be reproduced. Builds a bare `Sim` (48 x 48, seed 7), registers `inf_squad`,
`inf_medic_squad` and `wounded_kdf`, spawns one squad at (20, 20) and a medic at (20 + d, 20), writes
`sim.state.hp[squad]` to the starting fraction, optionally queues a `move` for the medic at tick 1 and a
`debugSplash` of 60 hp at a stated second, ticks 2400 times and prints `hp / max` every 200 ticks. The seven rows of
section 0.1 are its output verbatim. It reads `units` and the sim only: no UI, no browser, no render.

What this does NOT show: a squad that is shot at, a medic that is in a real formation, the card chip in the game, or
the player's experience of any of it. The playtest agent's walk (GH-1946) is the other half of the evidence.

```ts
// run from tools/: npx tsx src/zzprobe/medic-heal.ts
import { units } from '../../../packages/data/src/index';
import { Sim } from '../../../packages/sim/src/sim';
import { fx } from '../../../packages/sim/src/fixed';

const U = units as Record<string, never>;
function run(label: string, o: { medic: boolean; dist: number; startFrac: number; medicMoves?: boolean; hitAt?: number; secs: number }): void {
  const sim = new Sim({ seed: 7, width: 48, height: 48, capacity: 16 });
  const sq = sim.addUnitType(U['inf_squad']);
  const md = sim.addUnitType(U['inf_medic_squad']);
  sim.addUnitType(U['wounded_kdf']);
  const a = sim.spawn(sq, 0, fx.from(20), fx.from(20));
  const m = o.medic ? sim.spawn(md, 0, fx.from(20 + o.dist), fx.from(20)) : -1;
  const hp = sim.state.hp;
  const max = (U['inf_squad'] as { hull: { hp: number } }).hull.hp;
  hp[a] = fx.from(max * o.startFrac);
  const trace: string[] = [];
  let full = -1;
  for (let t = 1; t <= o.secs * 20; t++) {
    if (o.medicMoves && m >= 0 && t === 1) sim.queueCommand({ kind: 'move', ids: [m], x: fx.from(40), y: fx.from(20) } as never);
    sim.tick();
    if (o.hitAt !== undefined && t === o.hitAt * 20) sim.debugSplash(fx.from(20), fx.from(20), fx.from(2), fx.from(60), 0, m, -1);
    const f = hp[a] / 65536 / max;
    if (t % 200 === 0) trace.push(`${t / 20}s ${(f * 100).toFixed(0)}%`);
    if (full < 0 && f >= 0.999) full = t / 20;
  }
  console.log(`${label}: ${trace.join('  ')}${full > 0 ? `  FULL at ${full}s` : ''}`);
}
run('no medic, 50%', { medic: false, dist: 0, startFrac: 0.5, secs: 120 });
run('medic 1 tile, standing, 50%', { medic: true, dist: 1, startFrac: 0.5, secs: 120 });
run('medic 2.4 tiles, standing, 50%', { medic: true, dist: 2.4, startFrac: 0.5, secs: 120 });
run('medic 2.6 tiles, standing, 50%', { medic: true, dist: 2.6, startFrac: 0.5, secs: 120 });
run('medic 1 tile, marching away, 50%', { medic: true, dist: 1, startFrac: 0.5, medicMoves: true, secs: 120 });
run('medic 1 tile, standing, 20%', { medic: true, dist: 1, startFrac: 0.2, secs: 120 });
run('medic 1 tile, standing, 50%, hit at 30s', { medic: true, dist: 1, startFrac: 0.5, hitAt: 30, secs: 120 });
```
