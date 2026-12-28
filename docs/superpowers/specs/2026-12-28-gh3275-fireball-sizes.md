# How big a grenade's, a mortar bomb's and an air strike's fireball should be (GH-3275)

A proposal, part of GH-1197. Nothing in the game changes with this document: no effect file, no render, no Meshy call.
Read against `dev` at 1676c8bc8. One tile is 3 m. Every fireball size is a **radius at 200 ms**, the age the 155's approved size is
stated at.

## The short version

| | Real | Drawn today | Proposed | Change on screen |
|---|---|---|---|---|
| **Grenade** (40 mm, `gl_40`) | 0.56-0.58 m (0.19 t) | **1.51 m (0.50 t)**, 2.7x real | **0.72 m (0.24 t)**, 1.3x real | about half as wide |
| **Mortar bomb** (`mortar_60`, `mortar_82`) | 1.18-1.32 m (0.39-0.44 t) | **1.82 m (0.61 t)**, 1.5x real | **1.26 m (0.42 t)**, about real | about a third narrower |
| **Air strike** (read as a Mk 82) | 7.2-7.9 m (2.4-2.6 t) | **4.12 m (1.37 t)**, 0.55x real | **keep** | none |

![Fireballs to scale beside a soldier and a house](assets/2026-12-28-gh3275-fireballs-to-scale.svg)

**What the player would notice.** A grenade becomes a small, sharp pop instead of a ball nearly as big as a mortar bomb's. A mortar
bomb's flash tightens, so the 155 and the Grad look clearly heavier beside it. The rings that show who gets hurt do not change.

## The issue's three numbers are not what the game draws

The issue quotes `pnpm realism`: grenade 0.70x, mortar 1.37x, air strike 0.64x. Two things are wrong with that comparison.

1. **The tool reads a number these three classes do not use.** It multiplies `fireball_f` by the splash from
   `data/vfx/munitions.json`. All three rows say `blast_from: "emitter"`, so the renderer ignores `fireball_f` for them and draws the
   shared emitter's fire: a quad scale of `0.8 + 1.4 x power` (`shell_impact.json`, `air_strike_impact.json`). Only the classes marked
   `"class"` (the 155 and the Grad, and the tank gun with its own nominal size) are drawn from their row.
2. **The grenade is compared with the wrong weapon.** The tool's row is the M67 **hand** grenade, 0.24 kg TNT. The game's `grenade`
   landing is a 40 mm launcher round, which carries about a sixth of that.

| | The tool says | The row it reads | What is drawn | Against the right weapon |
|---|---|---|---|---|
| Grenade | 0.70x, too small | 0.24 t | 0.50 t | **2.7x, too big** |
| Mortar bomb | 1.37x | 0.56 t | 0.61 t | 1.5x (82 mm) |
| Air strike | 0.64x | 1.60 t | 1.37 t | 0.55x |

So "make the grenade bigger", the natural reading of 0.70x, would be the wrong way round.

**How the drawn sizes were found.** They are the renderer's own model, `flipbookFireRadius` in `munitions.ts`, evaluated at each
emitter's scale and life: powers 0.15 (grenade), 0.3 (mortar) and 1.5 (air strike). The jets the mortar and the strike throw shorten
the fire's life but hold its size at 200 ms (`jetsBody`), so they do not move these figures. It is a model, not a measured picture:
the captures that would measure it were outside this slice, and a build should measure first.

## Where the real sizes come from

Fireball diameter is `3.2 W^(1/3)` to `3.39 W^0.341` metres, W in kg of TNT (explosion-physics, `munitions-table.md` section 2).

| | Charge | W, kg TNT | Fireball radius | Source |
|---|---|---|---|---|
| 40 mm HE, M406 | 32 g Composition B | 0.043 (x1.33) | 0.56-0.58 m | fill: FAS M406 page and US 40 mm references, **read through a web search, not opened** (the pages are blocked here) |
| 82 mm mortar | 0.40 kg | 0.40 | 1.18-1.24 m | `munitions-table.md`, one secondary source |
| 60 mm mortar, M888 | 0.36 kg Composition B | 0.48 | 1.25-1.32 m | `munitions-table.md` |
| Mk 82 bomb | 87 kg tritonal | 91 | 7.2-7.9 m | `munitions-table.md` |

**Same class?**
- **Grenade: no, so correct the comparison.** Add a 40 mm row to `munitions-table.md` and point the tool's `grenade` at it. The M67
  row stays for reference; no unit throws a hand grenade.
- **Mortar: yes.** The 60 mm carries slightly more explosive than the 82 mm in these sources, so one fireball for both is right.
- **Air strike: yes, by the lead's own reading.** The data names no bomb, but the skill reads it as a Mk 82 and the lead set the
  strike's dust caps from a Mk 82 photograph on 1 December (GH-1962).

## Why today's values are what they are

- **Grenade.** GH-709 landed it "through `shell_impact` at 0.15, half the mortar's 0.3". The emitter adds a fixed 0.8 whatever the
  power, so half the power is only 17% smaller. That is an accident of the formula, not a choice of size.
- **Mortar bomb.** Its 1.22 scale came from the approved explosion mock, before sizes were worked out in metres.
- **Both have an approved size that was never built.** The design table approved on 9 November gives 0.24 t and 0.56 t. Phase 1 moved
  only the 155 and the Grad onto their rows.
- **Air strike.** GH-748 approved "one blast at strength 1.5", which draws 1.37 t. The design table lists it as 1.6 t, "today's
  approved values", so the table and the picture already disagreed.

## The proposal, one by one

### Grenade: 0.24 t (0.72 m)

The size approved on 9 November. It is 1.3 times real, inside the tool's 25% band once the comparison is corrected, and 22 px across at
zoom 1. The true 0.19 t would be 17 px, and by then it is easy to miss.

### Mortar bomb: 0.42 t (1.26 m)

This departs from the approved 0.56 t, which is still 1.37 times real. The gain is the order of weapons. Radii should follow the cube
root of the charge:

| Ratio of radii | Real | Today | Proposed |
|---|---|---|---|
| Mortar bomb to 40 mm grenade | 2.1 | 1.2 | 1.75 |
| 155 to 82 mm mortar bomb | 2.6 | 2.0 | 2.9 |

If the lead prefers the number already approved, 0.56 t is a small step down from today and most players would not see it.

### Air strike: keep 1.37 t (4.12 m)

- **The real size would mislead.** The strike hurts out to 2.0 t. A real fireball of 2.4-2.6 t would show fire over men who take no
  damage.
- **It is approved**, and the strike already reads as the biggest thing on the map through its light, its 11.5 t dust column and its
  60 ms freeze.
- **What keeping it accepts:** a Grad rocket's fireball (1.50 t) is 9% wider than the strike's. The test that orders the fireballs
  passes only because it checks the unused 1.6 t row.

If the lead says no, the sensible size is **1.6 t (4.8 m)**, the figure already in the approved table: it passes the Grad and stays
inside the damage ring.

## Fireball against damage

The bright inner ring equals the sim's splash exactly. None of these proposals touches a ring.

| | Damage reaches | Fire today | Fire proposed | Does the fire mislead? |
|---|---|---|---|---|
| Grenade | 1.2 t | 0.50 t | 0.24 t | No. It shows less than the reach; the ring carries it |
| Mortar bomb | 1.8 / 2.0 t | 0.61 t, spikes to 0.85 t | 0.42 t, spikes to 0.73 t | No, the same |
| Air strike | 2.0 t | 1.37 t | 1.37 t | No |
| Air strike at real size | 2.0 t | | 2.4-2.6 t | **Yes: more reach than the damage** |

**One neighbour, not asked about.** A round of the called **mortar barrage** draws 0.96 t of fire on a 1.0 t splash, so its fire fills
the whole damage disc. GH-748 approved its strength of 0.8, and that size matches a 120 mm bomb (0.85-0.90 t). This proposal leaves it
alone, but a barrage round will then look 2.3 times as wide as a mortar team's own bomb, against 1.6 times today.

## What a build would touch

- **`shell_impact.json`, three numbers.** The fire's scale becomes about `0.12 + 2.41 x power`, which gives 0.24 t at 0.15 and 0.42 t
  at 0.3. The thrown fire lobes' sideways speed drops from 1.4 to about 0.7 t/s, or they would fly out past the smaller grenade ball.
  The mortar's lobes keep their speed, because the jets code sets a floor of 3.5. Nothing changes for the 155, the Grad, the barrage or
  the strike.
- **Light, shake, craters, scorch, smoke and dust: unchanged.** The dust caps of GH-1197 and GH-1962 are not approached.
- **A risk to look at.** The grenade's smoke billows start at 150 ms and are bigger than the new ball, so the grenade could read as a
  puff with a flash in it. A before-and-after capture must answer that. If it does, the smoke needs shrinking too, which is a new number
  for the lead.
- **Frame cost: the same draws and billows, less fill.** The main fire quad covers about 23% of today's area for a grenade and 48% for a
  mortar bomb. No timing was taken.
- **Pictures.** `soft-smoke` lands six grenades and is photographed at 720 ms. The main fireball has gone by then, but the last lobes
  last up to 800 ms, so it may move slightly and need a bless. `combat` and `dusk` are report-only and move if a mortar lands in frame.
  No other gated scene should move.
- **The checks.** Give `pnpm realism` a 40 mm row, and have it read the drawn size for classes drawn by an emitter. Point the
  fireball-order test at drawn sizes too: today it would go red on the Grad against the strike, so the lead's answer on the strike
  decides what that test says. Set the two `fireball_f` values to match (mortar 0.21, giving 0.38 t for the 60 mm and 0.42 t for the
  82 mm).
- **If the strike is kept,** record it in the realism exceptions register with GH-748 and the lead's answer here.

The roadside charge against the small mortar bomb stays in GH-3034.

## Three questions for the lead

1. **Grenade:** shrink its fireball to 0.72 m, about half today's width? *Recommended: yes.*
2. **Mortar bomb:** shrink its fireball to 1.26 m, about two thirds of today's width? *Recommended: yes.*
3. **Air strike:** keep today's fireball of 4.1 m, about half the real size? *Recommended: yes.*
