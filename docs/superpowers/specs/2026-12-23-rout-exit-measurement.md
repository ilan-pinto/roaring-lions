# Broken men leaving their house: a measurement (GH-3058, part of GH-3032)

**Status:** measurement only. A switch that is off everywhere but the probes; no shipped world, mission, save or room
reads it. **Written against:** `dev` at d4415aad. Background: section 5 of the shared-building design (PR 3052).

## What was built

`Sim.probeRoutExit(mode, tap?)`: mode 0 off (today), 1 = a man who breaks leaves the house by today's exit (`exitTile`,
the first open tile from the north-west), 2 = he leaves by the open tile touching the house that lies farthest from the
shooter. Both modes also drop his wish to enter a house (`garrisonGoal = -1`), so he does not walk back in still broken.
The switch lives in a `WeakMap` beside `DET_SCAN`, not on the Sim: no column, no hash input, no snapshot row. Set by
`RL_ROUT_EXIT=1|2` in `playtest-run.ts` and `versus-probe.ts` (`rout-exit-env.ts`) and by the arm in
`garrison-probes.ts --rout-exit` (`clear-house.ts`).

## The one table

| Question | Measured | Reading |
|---|---|---|
| Does fire pin a man seated in a house? | Peak suppression of the defenders against the 0.70 pin line: 1 squad 0.00, 2 squads 0.01 to 0.03, 4 squads 0.15 to 0.20, 8 squads 0.36 to 0.40, **16 squads 1.20**. Breach team, AT team, mortar team, SPG, Lavi, Namer: at most 0.26. Garrison cover 3 passes 9% of suppression (`COVER_SUPP`). | No force a mission fields reaches the line. Sixteen squads at once does. |
| How long to clear a held house by fire, rule OFF (20 seeds, 120 s, 2 `sarim_rifles` inside) | 1, 2, 4, 8, 16 squads, breach team, AT team, SPG: **never** (0/20). Mortar: 1/20 at 89 s. Lavi: 15/20, median 90 s. Namer: 20/20, 89 s. | Today only a tank levels the house; nothing else gets the men out. |
| Same, rule ON (either exit) | Identical for everything above, to the seed, except **16 squads: cleared 20/20 at 29.6 s median** (exit by the north-west tile and by the far side alike), and 7/20 at 28.6 s from the east. Wiped 13/20 at 71 s with the north-west exit and from the west. | The rule changes the outcome only where suppression reaches the pin line. |
| Upper bound, men held at the suppression cap (as if fire could pin a man in a house) | Every house empties at **10.0 s** (`ROUT_AFTER_TICKS` 200) against every attacker, a lone rifle squad and the breach team included. Rule off: never, except the tank, AT team and Namer levelling it (44 to 57 s). | If fire could pin a man in a house, a single rifle squad would do the Breach Team's job. |
| Exit side, upper bound, shooter to the west | North-west exit: the men are shot down (Lavi 7/20 wiped, 15.5 s; Namer 3/20; 8 squads 20/20 at 32 s). Far side: **none wiped** by a tank, a Namer or 8 squads. From the east the two sides agree. | `exitTile` is luck of the compass. The far side lets the broken men live, in every direction. |
| `pnpm playtest`, all missions, its 30-seed sweeps | Output **byte-identical** off, mode 1 and mode 2 (1,871 lines each, bar the tally line). The switch did something **0 times**: no man was put out of a house, no wish to enter dropped. | No mission moves. 30 of 49 place enemy garrisons; none of them is ever pinned long enough to break. |
| Versus probe, the 8 open maps, the 3 cells each, 48 seeds | Tables **identical** off, 1 and 2; **0** firings. | No open room moves. |
| Is the Breach Team still worth taking? | Today and with the rule on: yes, unchanged, since the rule never fires in play. | See the recommendation. |

## Recommendation

1. **Do not build this as a rule of its own.** It does nothing in any shipped mission or room (0 firings in 49 missions
   at 30 seeds and 24 versus cells at 48), so turning it on buys no realism the player would see, and it costs a hash column
   and an epoch bump if made permanent.
2. **Suppression is not made too strong, because it cannot fire.** The warning is for later: the day anything raises
   suppression of seated men (a weaker cover figure, a heavier suppressor, 16 squads on one house), the rule empties the house
   in exactly 10 s and the Breach Team (850 credits, 12 stars) is redundant for emptying it. Keep it off until then.
3. **Put the two lines where they are needed: the breach (GH-3019 / GH-3031).** The breach puts men out by hand and must drop
   their wish to enter (design section 4); that is `leaveStructure` plus `garrisonGoal = -1`, and it should leave by the **far
   side**, which the table shows is the only exit that does not hand the broken men to the shooter.
4. The breach team stays worth taking: fire cannot do its job, and the rule, off or on, does not change that.

## Falsification

`rout-exit.test.ts` (6 tests), `clear-house.test.ts` (4) and `rout-exit-env.test.ts` (4) were run against one-line
mutations: no leave when seated, wish to enter kept, far side ignored, switch on by default, nearest tile instead of
farthest, flight direction negated (all red); env value ignored, tap not installed, `2` read as `1`, either harness
unwired (all red); forced suppression dropped, `out` never set, mode ignored (all red). One mutation survived and was
removed instead of tested: a `mySide <= 1` guard in `startRout` that nothing could reach (no civilian can garrison).
