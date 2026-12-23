# What the epoch 11 sum costs (23 Dec 2026)

A measurement, not a rule. `claude/rehearsal-epoch-11` (never merge) against dev `586b5549c`, on an M3 Pro (12 cores), Node v25.9.0,
ANGLE/Metal, quality high, music off, run in pairs with the order swapped. Two heads were read, because the branch grew during the day:

- **A** = `c0115923a` (14 branches);
- **B** = `b2ec2f462` (A plus vehicle passing GH-2962/2990, the player breach GH-3031, the surrender stack, the fortification stack).

## Result

**Nothing a player would notice.** Three readings are more than 5% dearer: the fog calculation, the order tick in Node only, and the densest
part of the fight, which is mostly a different fight.

| Reading | dev | A | B |
|---|---|---|---|
| Tick, 300 units, Long Crest (96x96), median, 4 seeds | 1.62-1.87 ms | 1.65-1.84 | 1.63-1.86 |
| The same, p95 | 2.85-3.17 (one run 3.65, Mac busy) | 2.66-3.18 | 3.00-3.34 |
| Tick, `mina_sahil_2_clearance` (66 units), median / p95 | 0.036 / 0.093 ms | level (0.0% / -3.9%, inside its own noise) | 0.037 / 0.097 (+3.3% / +3.5%) |
| Frame, 300-unit bench on Metal, median / p95 (reading A) | 13.5 / 15.3 ms | 13.5 / 15.5 | see next row |
| The same (reading B, another hour) | 16.0-16.9 / 17.4-18.5 | | 15.7-16.0 / 17.2 |
| Draw calls in it | 1,068 | 1,068 | 1,068 |
| Long Crest loads (first frame), n 8 a side, reading A | 2,313 ms | 2,317 | |
| The same, reading B | 2,447 ms | | 2,441 |
| Over the wire | 42.23 MiB | 42.24 | 42.25 |
| Memory in the match, JS / GPU | 94.2-94.7 / 910.3 MiB | 94.7 / 910.3 | 94.7-94.9 / 910.3 |
| Fog of war, one calculation (five a second) | 0.200 ms | 0.238 (+19%) | 0.225-0.240 |

`perf:census --gate` passes on A: 1,048 calls at 268 living, 131 in the empty scene, 3.422 a unit (pinned 3.434). It was not run on B.

- The fog is GH-3054 (`916607365`): 0.04 ms, five times a second.
- **The bench can see 5%.** 0.09 ms of planted work a tick read +4.5% and +5.8%. Dev against itself read within 1%.
- No mission fields 300 units. Mina Sahil 2 is the one with the most placed units.

## The tick of a whole-army order

| | Fields built | Node: dev | Node: B | Node: B with `flowfield.ts` from before `ebd9c5c89` | Live game in Chromium: dev / B |
|---|---|---|---|---|---|
| One army (150) | 134-137 on each | 42.2 ms | 52.0 | 43.4 | 43.0 / 42.5 |
| Both armies in one tick | 287-290 on each | 88.3 ms | 107.3 | 89.5 | not run |

- **In Node the step is proven:** it comes in with the fortification stack, and the per-tile foot cost (GH-73 B5, `ebd9c5c89`) is what
  does it. Every shot is the same with and without that file.
- **It does not reach the player.** In the live game the order tick is level. The two versions of `FlowField.compute` side by side on Long
  Crest, 134 goals, equal costs in the last field:

  | us a field | before | after |
  |---|---|---|
  | Chromium 159 | 312 | 313 |
  | WebKit 27.2 | 261 | 261 |
  | Node 25.9, the file alone | 307 | 318 |
  | Firefox 159 | too noisy to judge (373-1,194) | (373-664) |

  So the 20% belongs to how Node compiles that loop inside the full bench. Why was not looked into. Our Node tools and CI pay it.
- **What a player sees, on both versions:** one frame sticks. Usual frames are 17-33 ms; the order's frame is 50 ms (33-67) here, and the tick
  after it runs in the next frame, so no time is lost. With the CPU slowed 4x the frame sticks for 200-267 ms, and the next frames
  run up to 5 ticks at once. The clock keeps at most 250 ms (`MAX_ACC_MS`); anything longer is dropped in single player.
- This is the debt of GH-2766 in `scaling-debts.md` ("one order's field builds want spreading over ticks"), now read on 96x96: one
  army's order is 85% of the 50 ms budget on an M3 Pro. The orders here give every unit its own goal through one plain attack-move.

## The fight, per living unit

Order ticks left out, four seeds, two runs each. From the passing rules on, the battles play out differently (the first different shot falls
between tick 287 and 327), so the survivors differ. Men who are down count as living here.

| us a tick per living unit | dev | B |
|---|---|---|
| March, before the first different shot, median | 5.84 | 6.16 (+5%) |
| Fight, median | 6.77 | 7.12 (+5%) |
| Fight, mean | 7.23 | 7.87 (+9%) |

At an equal number alive, in nine bands of 20 units: B is within 5% of dev in four, 6% cheaper in one (200-219), 12% dearer at 140-159, and 11 to
32% dearer between 220 and 279, the first dense clash. That is what lifts the p95 of whole fights by 3 to 18%. There a tick goes from 2.29 to 2.70 ms:

| ms a tick, 220-279 living (three seeds) | dev | + passing | B |
|---|---|---|---|
| combat | 1.25 | 1.36 | 1.42 |
| detection | 0.67 | 0.80 | 0.80 |
| movement | 0.30 | 0.40 | 0.40 |

Most of it arrives with the passing rules. That group doesn't change the detection step, so detection's share comes from the fight (more units
in contact at once). Movement's 0.1 ms is where the passing rules live; how much is the rule and how much the crowd was not separated.

Of the march's 4% in the step-by-step run, 2.7 points come with the surrender stack, the rest in steps of under 1%.

## Which new rules ran

- Ran, on the shipped path: the fog height, the passing rules, and the wounding code of GH-2946 (men were wounded, but no shot changed against dev).
- Switched off in what ships, so timed with the switch on (on A): magazines on every weapon +0.2%, same fight shot for shot; the repair order +1.0%
  over the ticks before the fights part. No repair was finished in that run.
- Not used in these scenes: refusing a held house, the player breach, surrender, wire and berms. Their idle cost is in the numbers above, their cost
  in use is not.

## Conditions

- Load during the timed runs: under 4 for A. For B the other builders were working: up to 21 for a moment in the step-by-step run and 11.5 in the
  proof runs. The pairs and medians held, but B's p95 deserves less trust than A's.
- The software census run (SwiftShader) took the Mac to 15.6.
- The scripts are beside this note as text: `epoch11-cost/zz-tick.ts.txt` (ticks), `zz-order.ts.txt` (live frames), `zz-engines.ts.txt` (engines).
  They run from `tools/src/perf/`. The other readings are `backend-curve-gate.ts --only=three-mesh`, `perf:load` and `perf:memory` on Long Crest.
