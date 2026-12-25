# A medic pulls a wounded man out of the fire first, then treats him (GH-3158)

Design only. Nothing here is built. The lead's direction (24 Dec 2026): "i think they should first pull the injured from the
battle". It builds on GH-707 (`2026-10-22-wounded-rescue-design.md`, its section 0 rulings stand). Numbers are read from
`dev` `a7046a608` or measured on it with a throwaway prototype (section 7). 1 tile is 3 m, 20 ticks are 1 s.

## 1. What the lead should know first

1. **As measured, pulling first does not save more men.** It is a change of behaviour and of picture, not a buff. In
   missions, rejoins move from 417 to 399 (-4%) in the best form tried. Mission results and match length do not move, and
   in versus the KDF wins 118 of 288 games both ways.
2. **Where the medic takes hold matters more than how far he drags.** If he first walks right up to the man, rejoins fall
   by a fifth and more medics die. If he takes hold from the 2 tiles he already works at, the cost nearly disappears.
3. **A pinned unit moves at 1/64 of its speed** (`PIN_SPEED_SHIFT` 6). A pinned medic cannot drag anyone: the design has him
   treat where the man lies.
4. **Most fallen men are never reached, with or without this.** On `dev`, 5,940 of 9,556 KDF wounded bled out and 417
   rejoined (4%). Those are the harness's scripted plans, which rarely steer the medic, so a player will do better. It is
   still the larger lever on rescues, and outside this design.

## 2. Today

An idle medic claims a wounded man within 8 tiles, walks until he is within 2 tiles, treats him there for 6 s, then takes
him aboard (the man is drawn on the medic's stretcher) and carries him at 0.71 tiles/s to the camp or aid post. A man
bleeds out in 60 s, twice as fast while pinned. His bleed stops while a medic is within 2 tiles or carries him, and for good
once treated. A damaged squad that still stands heals 10 s after the last hit; the medic walks to it once it has been quiet
for 3 s, or at once on a `tend` order.

## 3. The real order of care

Tactical Combat Casualty Care splits care under fire from care in the field. Under fire: return fire and take cover, stop
life-threatening bleeding with a tourniquet if the situation allows, move or drag the casualty to cover, and leave the rest
until he is there. Sources: the Care Under Fire phase of the
[TCCC guidelines](https://health.mil/Reference-Center/Publications/2015/04/29/Tactical-Combat-Casualty-Care-Guidelines)
and the [casualty drags and carries skill sheet](https://webarchive.library.unt.edu/web/20121019163351/http://mhs.osd.mil/Libraries/110808_TCCC_Course_Materials/020501-Casualty-Drags-and-Carries-Skill-Sheet-110808.pdf).
**I read these only as search excerpts, of older editions:** the manuals' hosts are outside this session's network. Check
the current wording before it is quoted to players. No photographs of real casualties are used or needed. No drag speed
was found in metres per second; the game's own value is used.

## 4. The answers

### Q1. Where is "out of the battle"?

**The nearest open tile within 4 tiles that no identified enemy in weapon range can see. Failing that, the nearest with
cover 2 or better. Failing both, treat where he lies.** A man whose own tile passes the same test is treated at once.
"Identified" keeps it honest: the medic does not dodge an enemy his side cannot know about. Indirect weapons are ignored
(they need no sight). The test runs once, when the medic takes hold, not every tick.

| Option | Verdict |
|---|---|
| Nearest unseen or covered tile, 4 tiles | **Recommended** |
| A fixed distance away from the fire | No: can end still in view, and "away" is ambiguous with two enemies |
| Straight to the camp or post | No: up to 25 s of dragging before any treatment |

In the measured games the man was already out of sight in about half of the cases (629 of 1,245), and there was nowhere to
go in 33.

### Q2. Does he bleed while he is pulled?

**No. The bleed pauses, as it does today for a carried man** (a tourniquet goes on as the medic takes hold).

Computed, from a medic 6 tiles away, a 6 s treatment and an aid post 12 tiles off:

| | stabilised after | back in his squad after | bleed time used of 60 s: pause / half / running |
|---|---|---|---|
| today | 10 s | 37 s | 4 s |
| pull 2 tiles | 17 s | 44 s | 4 / 6 / 8 s |
| pull 4 tiles | 21 s | 48 s | 4 / 8 / 13 s |
| straight to the post | at the post | 52 s | 4 / 17 / 30 s |

Measured (section 7, the 2-tile form), leaving the bleed running changes almost nothing: 4 of 4,200 runs differ, stabilised 956
against 958, bled out 5,932 against 5,928, rejoins 399 either way. So the choice is one of feel, not of balance.

### Q3. Who pulls?

**The medic team only.** A squad is one unit, so "a squad mate helps" means the whole squad stops firing and walks, or a new
body is split off it: a new kind of unit for a small gain. The drag runs at the team's authored `drag_speed_mult` (0.5:
0.475 tiles/s, about 1.4 m/s), then the existing carry at 0.71 after treatment. Dragging at the carry speed made almost no
difference (rejoins 345 against 331, both with the walk-up), so take the speed that reads as a drag.

The risk is the medic's: he is shot at like any unit while he drags. If he is destroyed, the man is put down alive and
starts bleeding again (existing code). If he is pinned during a drag, he lets go and treats there.

### Q4. A damaged squad that still stands

**No change.** It does not pull back to the medic by itself, and it gets no new order. The player withdraws it as today. The
medic goes to it when it has been quiet for 3 s (or at once on a `tend` order), and healing starts 10 s after the last hit.
So "healing waits until neither is under fire" is already how it works, and an automatic fall-back would move units the
player placed.

### Q5. What the player sees

1. The medic runs to the man, takes hold, and both medics drag him backwards, heels on the ground.
2. At cover they put him down and both kneel (`treat`, shipped).
3. They lift the stretcher and carry him off (`carry`, shipped).

One new clip, `drag`, in `tools/src/meshes/motion/rescue.ts`, built as `carry` is, with the casualty in the medic's own rig:
no Meshy credits, no new entity. The renderer's pose table gets one row, falling back to `carry`, so the sim can land first.

Because he takes hold from up to 2 tiles (6 m), the man would jump into the medics' hands. **The renderer should draw the
first half second as a haul on a drag line**, sliding him from where he lay (a real technique, and presentation only). This
was not prototyped.

GH-3144's mock keeps everything. `tend` is for a squad that is standing and quiet, so no drag comes into it. Option A (one
kneels, one stands guard) is the better of the two there, because it differs from `treat` at a glance.

No new mark, bar or bubble. The unit blurb changes to say he pulls men out first (locale data).

### Q6. Effects

| | Effect |
|---|---|
| Losses, rescue rate, length (missions) | section 7: small; no result changes |
| Versus | section 7: no measurable change; only a KDF seat in a KDF-against-Sarim room has a medic |
| Save epoch | **bumps** (a recorded game plays differently). With epoch 11 if it lands before that promotion |
| Pins | `WOUNDED_WORLD_PIN` likely moves; measured at the build. No new snapshot column: the drag is a new `medState` value and reuses the medic's goal |
| Computer opponent | none: it never buys a rescue unit (`composition.ts` classes them as no combat force) |
| Formation casualty calls | the same code path (`beginRescue`), so they drag too |
| Orders, net protocol | none: `rescue` is unchanged and the drag happens inside it |
| AI-model tools | the `rescue` verb is unchanged; one sentence in `tools/src/net/arena-prompt.md` changes |
| Air medevac and ambulance | unchanged: they carry and never treat on the ground (GH-3127 is separate) |

## 5. Rules for the build

- The four invariants: integer tile scan in a fixed order, ties by scan order, no RNG, no floats.
- No per-unit pathfinding: the drag is an ordinary pooled flow field to one tile (`medicGoTo`).
- One drag per fall: it starts only from `MED_TO_WOUNDED` on a man who is down and not yet treated. A dropped drag goes
  straight to treatment, so it cannot loop.
- A player order during a drag works as during a carry today: the man stays aboard.
- Cost: at most 48 tiles against the identified enemies, once per casualty, nearest first. Measure it at 300 units.

## 6. Decisions for the lead

| # | Decision | Recommendation | Default if no answer |
|---|---|---|---|
| D1 | Where is out of the battle | unseen tile within 4, else cover 2, else in place | the same |
| D2 | Where the medic takes hold | from his 2-tile reach, with the drag-line slide. The other choice, walking to 1 tile, looks a little better and costs about 8% of rejoins | 2 tiles |
| D3 | Bleeding during the drag | pauses | pauses |
| D4 | Drag speed | the authored 0.5 | 0.5 |
| D5 | Pinned medic | treats where the man lies | the same |
| D6 | Who drags | the medic only | the same |
| D7 | Damaged standing squad | no change | no change |
| D8 | A player's `rescue` order | drags too; no "treat in place" order | the same |
| D9 | Do it at all, given that it saves no one extra | yes: the lead asked for the order of care, and the measured cost is small | yes, with D2 at 2 tiles |

**Ruled 24 Dec 2026, after the drag film: "Yes, walk up" (GH-3158).** D2 is changed: a medic who means to drag takes
hold only beside the man (`DRAG_HOLD_REACH_SQ`, 0.35 tile), after walking up for at most 5 s; a man on a tile he cannot
stand on is taken from the 2-tile reach. Having taken hold he kneels 8 ticks (0.4 s) before he drags, so the picture does
not lag behind (`DRAG_KNEEL_TICKS`). There is no drag-line slide. Pickups with no drag keep their reach. The
measurements of the built rule are on GH-3158; the table in section 7 is the prototype's, with the 8-tile search. As built after review: the walk up is a straight line over open ground only (never the flow field, which can lead back out of the treat reach round a wall or a ridge). The pull is the same: at most 2 tiles from where he takes hold, over open ground, never round a wall.

**Ruled 25 Dec 2026, on the built branch: "Yes, keep them" (GH-3158).** Three rules that change the answers above: the nearest free medic goes, taking a man over from one still walking to him; the pull is at most 2 tiles, not 4 (section 4, Q1 and D1); a medic goes up to 24 tiles by himself, but past 8 tiles only for a man no identified enemy can see. Sections 1 to 8 are the design as proposed and measured, not as built.

**Ruled 25 Dec 2026, on the measurement of the walk up: "Yes" to a medic under fire treating from where he is (GH-3158).** A medic with any suppression left on him, which takes 24 to 50 s to fade, and more than 1 tile (`DRAG_FIRE_REACH_SQ`) from the fallen man does not walk up and does not pull: he treats from where he is, as before this work. Within 1 tile, or with no fire on him, he walks right up and pulls. An ordered rescue follows the same rule. It is asked on the way in only: once he is treating he finishes, and does not get up to pull when the fire stops. Anything that starts the job afresh asks again, a repeated `rescue` order on the same man included. A drag already under way is not ended by it (only a pin, an order or the cap ends one). Without it the walk up took the medic into the fire (`beit_sahwan_breach`, 60 seeds: 5 carried out and 53 medic teams lost, against 39 and 36 with it).

## 7. What was measured

**Method.** A throwaway prototype of the rule in `sim.ts` (never committed), against `dev` `a7046a608`. Missions: every
winning plan of `tools/src/backtest/playtest.ts` on seeds 771001 to 771060, which no gate uses: 70 runs a seed, 4,200
paired runs. Versus: `versus:probe -- --economy --seed-from=5000 --seeds=48`, its own medic-buying plan, 288 games.
Control: the prototype with dragging switched off matched `dev` on 700 of 700 rows.

| Missions (KDF, 4,200 runs) | dev | takes hold from 2 tiles | walks to 1 tile | walks up to him (0.5) |
|---|---|---|---|---|
| fell wounded | 9,556 | 9,537 | 9,535 | 9,541 |
| stabilised | 1,017 | 958 | 941 | 874 |
| rejoined | 417 | 399 | 384 | 331 |
| bled out | 5,940 | 5,928 | 5,952 | 6,026 |
| medic teams destroyed | 340 | 324 | 341 | 378 |
| drags | 0 | 583 | 529 | 433 |
| dropped because pinned | 0 | 87 | 120 | 173 |
| victories | 4,182 | 4,181 | 4,181 | 4,182 |
| mean mission length | 235.4 s | 235.1 s | 235.1 s | 235.1 s |

Seed by seed, rejoins with the 2-tile form are higher on 17 seeds, lower on 23 and equal on 20 (close to noise). With the
walk to 1 tile: 12 / 26 / 22. With the walk-up: 5 / 38 / 17 (a real loss). Only 22 of the 70 runs ever rejoin a man.

**Versus** (2 tiles against `dev`): KDF wins 118 of 288 both ways; no cell moves by more than 2 games of 48. Men admitted
per game go 1.6 to 1.8, 2.0 to 2.3, 1.4 to 1.3, 1.3 to 1.3, 1.1 to 1.1 and 1.1 to 1.0.

**Limits.** The prototype is not the build: it remembers a drag in memory rather than in state, has no drag clip or slide,
and drops the man on the medic's tile. The plans are scripted and do not react to the drag. Three versus maps only (the ones
with economy rules).

## 8. Slices

| Slice | Contents | Size | Review |
|---|---|---|---|
| S1 sim | the drag state, the safe-tile test, pinned drop, tests with their mutations, probes re-run, save epoch | M | sim-guard, the lead's label |
| S2 picture | the `drag` clip, the pose row, the drag-line slide, the blurb and the arena prompt sentence | S to M | infantry review, the lead sees it |
| S3 | GH-3144's tend motion, as mocked | S | independent of S1 and S2 |

S1 can land before S2: the clip falls back to `carry`.
