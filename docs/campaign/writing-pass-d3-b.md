# Writing pass D3, group b: Jurf Nadi, Khan Rafid, Mina Sahil (GH-2075)

**Status: HOLD FOR LEAD.** All copy here follows `docs/campaign/writing-pass-d3.md` as written.
Line status: every line changed below is **live** (shipped data renders it today). This pass adds
no `schema` or `engine` rows.

Scope: `jurf_nadi_1_recon` to `_4_subterranean`, `khan_rafid_1_recon` to `_4_clearance`,
`mina_sahil_1_buildup` to `_4_clearance`. Only text fields changed. Each of the twelve files
prints `ok (text only)` from the non-text comparator. `briefingBeats` counts the beats, and every
beat is at most 240 characters and two sentences, checked by script. Beat 1 and beat 2 are exactly
two sentences each, and every label is at most 48 characters with no full stop. `validate:data`
passes once `locales_en.mjs --write` has been run, in a scratch copy and not the work tree. The
player-wording test passes.

## Before and after

Characters are the length of `briefing`. Every briefing keeps its four sections in order, with
their images. Each `execution` section now holds the second sentence of beat 2.

| mission | before | after | moved into the objectives | labels and radio changed (old -> new) |
|---|---|---|---|---|
| Jurf Nadi I | 6 beats, 1,174 | 3 beats, 584 | north lane: *…down the order road inside five minutes* | `A cell is walking people down the north lane` -> `A cell walks people west off the north lane`; `The crew in the square is moving on the road` -> `The square's crew moves out onto the order road`; defeat (Shai) no longer assumes the road was the cause: *Not this morning. The quarter knows we are back, and we know less of it than we came for.* |
| Jurf Nadi II | 6 beats, 1,214 | 3 beats, 623 | already in the objectives | `The lanes are moving on the checkpoint` -> `Lane cells come down on the checkpoint`; `The orchard edge is coming out to meet you` -> `Cells come out of the orchard to meet you`; `The orchard edge is falling back west` -> `The orchard cells fall back west` |
| Jurf Nadi III | 6 beats, 1,185 | 3 beats, 607 | *Lose no more than ten Conduct*; *Take the charge chief before he leaves by the west edge* | `The workshop crew is coming out` -> `The workshop crew comes out into the square`; `The charge chief is making for the west edge` -> `The charge chief makes for the west edge`; defeat (Idit) no longer assumes the workshop stood: *Not today. Whatever we finished on the lane, the quarter is still theirs, and it has learned where we walk.* |
| Jurf Nadi IV | 6 beats, 1,149 | 3 beats, 648 | *Lose no more than ten Conduct*; *Take the complex commander before he reaches the fence track* | `The hamlet's lee is firing on the yard` -> `Rifles in the hamlet's lee fire on the yard`; `The complex commander is making for the fence` -> `The complex commander makes for the fence`; defeat (Shai): *Not tonight. The work at the fence is not finished, and the dark is theirs now.* |
| Khan Rafid I | 6 beats, 1,085 | 3 beats, 619 | *Get two people…* (was *families*) | `Militia enters through the north gate` -> `Militia comes in through the ward's north gate`; `Ward party falls back to the souk` -> `Cells forward of the ward fall back to the souk`; defeat (Idit) no longer assumes the alleys: *Not today. The town still has people living in it, and we know less of who is holding it than we came for.* |
| Khan Rafid II | 7 beats, 1,204 | 3 beats, 538 | *Get four people…* (was *families*); *…for fifteen seconds* | `Enemy pushes into the ward` -> `Cells walk into the ward`; `Block pulls back into the souk` -> `The cells pull back into the souk`; `Charge squad comes for the gate` -> `A charge squad leaves the souk for the gate`; Shai's charge-squad line *can kill a family inside the wall* -> *can reach anyone inside the wall*; wave 330 (Idit) *the families are still walking to it* -> *people are still walking to it*; defeat (Shai): *Not today. The ward stays a compound on a mound, and the next time we go in, he knows how.* |
| Khan Rafid III | 9 beats, 1,416 | 3 beats, 656 | *Get six of the eight people…* (was *six families*); *…twenty seconds*, *…fifteen seconds* | `Hall party withdraws into the souk` -> `The block commander walks out of the hall`; `RPG team moves into the east lane` -> `A rocket team moves into the east lane`; wave 340 (Idit) *there are families inside it* -> *there are people inside it*; defeat (Shai): *Not today. The souk, the ward and the houses between them were one job, and we did not finish it.* |
| Khan Rafid IV | 6 beats, 1,152 | 3 beats, 619 | *Bring the two out to the vehicles on the south road inside five minutes*; *Lose no more than twelve Conduct*; *…fifteen seconds* | `The second floor is coming down` -> `Guards come down from the second floor` (the old one read as a collapse); `The stair door has its order to move` -> `The stair door's order to move comes in`; `What is left of the street falls back` -> `The street party falls back to the souk corner` |
| Mina Sahil I | 6 beats, 1,153 | 3 beats, 624 | *Level the firing line inside six and a half minutes*; *Lose no more than twelve Conduct* | `The firing line is turning onto the band` -> `Guns come off the firing line into the band`; defeat (Shai): *Not today. Nothing we stood on this morning is ours tonight, and the city edge saw how we came.* |
| Mina Sahil II | 7 beats, 1,225 | 3 beats, 680 | *Take the ring road junction and hold it for twenty seconds*; both evacuations *inside five and a half minutes*; *Kill the observer in the customs house before he leaves by the harbour* | see below; defeat (Idit): *Not today. The Cut is still a road, and the city decides who crosses it.* |
| Mina Sahil III | 7 beats, 1,223 | 3 beats, 630 | *Take the harbour square and hold it for twenty seconds*; *…inside six minutes*; *Lose no more than ten Conduct*; *Get eight residents off the north quay to the refuge inside five and a half minutes* | `The square's garrison is coming out` -> `The square's garrison comes out`; `Their mortar has opened on the square` -> `Their mortar opens on the square`; `The fish market, flagged` -> `Troops reach the fish market sheds`; `The north quay, lived on` -> `Troops reach the north quay, still lived on`; mortar line (Idit) *the quay families* -> *the quay residents* |
| Mina Sahil IV | 7 beats, 1,210 | 3 beats, 667 | *Bring all four forward units back behind the Line, losing none*; *Hold until the hour, five and a half minutes away*; both evacuations *by the hour*; *Lose no more than ten Conduct* | `The first group is walking to the crossing` -> `The first released walk to the north crossing`; `The second group is walking to the crossing` -> `More of the released walk to the north crossing`; `The hour: the cells are falling back` -> `The hour: the cells fall back from the Line`; `The cell on the road back is leaving it` -> `The cell on the road back pulls out`; `A unit is over the north crossing` -> `Troops are over the north crossing`; `The middle crossing, where the firing line stood` -> `Troops cross where the firing line stood`; wave 60 (Idit) *for the Namer on the south quay* -> *for the carrier on the south quay* |

**Mina Sahil II, all thirteen triggers:**

| trigger | old label | new label |
|---|---|---|
| `ms2_mid_gathers` | Residents gather by the east road gap | unchanged (already an event) |
| `ms2_ring_gathers` | Residents gather behind the barricade | unchanged |
| `ms2_west_gathers` | Residents gather by the coast road | unchanged |
| `ms2_ring_reacts` | The ring is closing on the junction | Cells on the ring road close on the junction (*ring* alone is a design word) |
| `ms2_observer_moves` | The observer is leaving the customs house | The observer leaves the customs house |
| `ms2_observer_gone` | (`remove`, silent) | unchanged |
| `ms2_taken_mid`, `_ring`, `_west` | (`remove`, silent; Idit's line rides `_mid`) | unchanged |
| `ms2_ring_through` | The road at the ring road gap is open | Residents from the barricade are through |
| `ms2_mortar_opens` | Their mortar has opened up | Their mortar opens fire |
| `ms2_lore_cut` | The Cut, the road south that everyone knows | Troops reach the Cut, the road everyone knows |
| `ms2_lore_customs` | The customs house stands over the south quay | Troops are in the yard under the customs house |

The two lore labels were captions, not events. They now say what the player just did, and the
radio line underneath still carries the lore.

Other edits: every objective count is now in words (*10* to *ten*). Type names in the briefings
(the Lavi, the Namer, the Eitan, the D9) are now roles (*the tank*, *the carrier*, *the cannon*,
*the bulldozer*, *the blade*). No Idit beat says *I* or gives an order. Neither does any Shai beat
name First Light: in Khan Rafid IV and Mina Sahil IV the taken of First Light now sit in Idit's
beat 1. No line names a person from `names.json`.

## Rules that left the briefing

None of these is carried by the objective list. The lead should judge which ones belong in the tip
beat instead of the line now there.

- **Jurf Nadi I:** a rifle round that misses the escort lands among the north-lane six, at eight
  Conduct a person. The six break for the road when you close to four tiles. Whatever is seen of
  the north square and the road to the fence is what the next missions start with.
- **Jurf Nadi II:** the aid post counts a resident treated there as through. The belt at the
  crossing's north mouth. Pushes come along the ring from the west. Four hundred Logistics, and
  income while the checkpoint and the orchard edge are held. The north-west corner of the crossing
  has a house; the east side has none.
- **Jurf Nadi III:** the tank fires on any house it can see men inside, so it stays out of reach
  of the main lane. The workshop sandbags are low, each one its own order. The charge chief runs
  at four in ten down, and two charge squads come later along the north lane. The rifle squad's
  price of 292 is gone; the camp menu shows it.
- **Jurf Nadi IV:** the missile team on the yard road is marked only if it was seen on the first
  day back. Two routes vent behind you on the hamlet's side, three and five tiles from its houses.
- **Khan Rafid I:** the people are thirty tiles out and the walk back is nine. The missile cell is
  covered by the tip; the clock arithmetic is not.
- **Khan Rafid II:** rifles and the carriers' heavy machine guns are free inside the ward; only the
  cannon is billed. *The tank holds the ring road outside* is gone, but it follows from the billing
  rule. The camp's 120 a minute is gone too.
- **Khan Rafid III:** *hold* means no enemy within six tiles of your people in the souk. Beat 2
  keeps First Light's wording, *against anything that comes near your people*, as Beit Sahwan III
  does. Gone: *what you identified last week comes back with its ambush spent*, and the carriers
  holding eleven.
- **Khan Rafid IV:** one of ours at the yard gate is close enough for the two to come to, whether
  or not the guards upstairs are dead. The windows' first shot brings the street up the lane. The
  rocket team sits in a lived-in house beside the lane, and a mortar on the north lot is laid on
  the yard. The tip still prices the strike on both. There is Intel for a sweep that finds both.
- **Mina Sahil I:** the berms are low, each one an order. The pushes come at two minutes, three
  and a half and five, and the first one halves the camp's pay while it stands by the convoy's
  road. One drone sweep buys the picture of the two cells in the city edge.
- **Mina Sahil II:** every soldier in a crowd gives the mortar a reason to fire there. Buy a medic
  before another squad. The observer leaves at two in five down; the objective text now says he
  leaves. Whoever is still north of the Cut at the deadline is taken. Idit says so on the radio
  when it happens, but the briefing no longer warns of it.
- **Mina Sahil III:** a heavy round on the north quay or in the fish market is three Conduct, and
  those two zones are flagged for rounds, not blades. The customs house is four tiles east of the
  works, so park nothing past their east side. **This is a trap, and it is the strongest
  candidate to come back.** The twelve residents of the north quay and the mortar that fires on
  soldiers it sees are in the objective, but not in the briefing.
- **Mina Sahil IV:** the cells probe out of the city edge houses until the hour. The cell from the
  harbour mouth fires first if it was not found (Mina Sahil III's tip now foreshadows this). *All
  eight is what I want* is gone; the secondary objective carries it.

## Unsure

- **Wording that reaches outside the data.** *Troops reach…* is new in the label register. I chose
  it because *people* is kept for civilians and *ours* reads oddly as a subject. *The first
  released* in Mina Sahil IV avoids both *group*, a design word, and a count of the taken; it may
  read stiffly.
- **Khan Rafid III, *pairs*.** The eight people stand in four groups of two (`civilians.groups`),
  and *pairs* states that. Check that it does not read as a unit term.
- **Khan Rafid IV, *The stair door's order to move comes in*.** It fires at 230 s even if the
  minder is dead, so the label promises nothing about the two moving.
- **Rank.** No beat names a rank, so no line here depends on Khan Rafid IV's act placement.
- **Tests outside these files.** `briefing-glance.test.ts` (Wadi Halam V) and `loading.test.ts`
  (First Light's beat count, read through `@lions/data/content`) fail in the shared work tree.
  Neither reads a mission in this group: Wadi Halam V is another pass's file, and First Light is
  unchanged in the tree.
