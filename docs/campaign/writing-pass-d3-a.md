# Writing pass D3, group a: Bir Tarsha I-V, Deir Amun I-III, Ein Qasab I-III (GH-2075)

**Status: HOLD FOR LEAD.** Every line here is copy for the lead to read, written to
`docs/campaign/writing-pass-d3.md` (the style guide). Every changed line is **live**: it is in a
shipped text field (`briefing`, `briefing_sections[].text`, `objectives[].text`, a `say`, a trigger
`label`, a `debrief`) and renders today. No line in this pass needs a new surface.

**Engine rows: 0 new.** The guide's open engine row (a `speaker` on each briefing section, so
Idit's beat is drawn with her face) applies to every briefing below: beat 1 is written to read
under Shai's face (no *I*, no order, no name).

Checks, run on the work tree:

- every briefing splits by `briefingBeats` into exactly 3 beats, beats 1 and 2 of exactly two
  sentences, every beat at most 240 characters; every label at most 48 characters with no full
  stop (one-line node check; it went red on five first drafts whose beat 1 ran past 240);
- the Deir Amun sections, joined with one space, equal `briefing` (same check);
- `nontext.mjs`: `ok (text only)` for all eleven missions;
- `validate:data`: the only issues naming these missions are the stale `data/locales/en/missions.json`
  overlay. With the overlay regenerated in a scratch copy, nothing in these eleven fails (the
  remaining issues are two 49-character labels in `jurf_nadi_2_foothold` and `khan_rafid_2_foothold`,
  another group's files);
- `player-wording.test.ts`: green.

## Before and after

Characters are the length of `briefing`; beats are counted by `briefingBeats`.

| mission | before | after | what moved into the objectives |
|---|---|---|---|
| Bir Tarsha I | 6 beats, 893 | 3 beats, 671 | *…to the refuge inside five minutes* |
| Bir Tarsha II | 6 beats, 904 | 3 beats, 590 | *…into the safe quarter inside five minutes* |
| Bir Tarsha III | 6 beats, 849 | 3 beats, 583 | *…to the extraction inside six minutes*; *fifteen Conduct* in words |
| Bir Tarsha IV | 6 beats, 1,034 | 3 beats, 570 | *…far gate, losing fewer than two*; both six-and-a-half-minute clocks; *twelve Conduct* |
| Bir Tarsha V | 6 beats, 936 | 3 beats, 630 | *inside six and a half minutes*; the chamber's *five and a half minutes*; *ten Conduct* |
| Deir Amun I | 6 beats, 1,059 | 3 beats, 584 | already in the objectives (four minutes, five minutes) |
| Deir Amun II | 6 beats, 1,088 | 3 beats, 592 | already in the objectives; *fifteen seconds* in words |
| Deir Amun III | 7 beats, 1,208 | 3 beats, 590 | already in the objectives (five minutes); the bonus line reworded |
| Ein Qasab I | 6 beats, 1,016 | 3 beats, 684 | *…inside five minutes, before the next load moves* |
| Ein Qasab II | 6 beats, 1,047 | 3 beats, 653 | already in the objectives |
| Ein Qasab III | 6 beats, 1,077 | 3 beats, 603 | already in the objectives; *fifteen seconds* in words |

Deir Amun III has no `mission` section (situation, execution, notes): its `execution` carries all
of beat 2. Deir Amun I and II give `mission` beat 2's first sentence and `execution` its second.

## Labels, radio and debrief lines changed (old -> new)

**Bir Tarsha I**
- label: The east works are stirring -> East works crew moves onto the gate road
- objective: Walk six residents out to the refuge -> …inside five minutes

**Bir Tarsha II**
- objective: Walk seven residents into the safe quarter -> …inside five minutes
- debrief defeat (Shai): *The gate is theirs again, and the quarter with it. The camp does not carry; the ground does.* -> *Not today. A gate is worth what stands behind it, and today that was not enough.* (the old line assumed the gate fell; the mission is also lost on the quarter or on Conduct)

**Bir Tarsha III**
- label: The east block has been warned -> East block sends a team to the west yard
- label: The west block has been warned -> West block sends a team to the east yard
- objectives: *…inside six minutes*; *Lose no more than fifteen Conduct*
- debrief defeat (Shai): *…The blocks are warned and the lane is covered, and the people in them are exactly where they were.* -> *Not today. The people in both blocks are where they were, and both blocks know we came for them.*

**Bir Tarsha IV**
- label: Fire is coming from the hamlet's lee -> Missile teams open from the hamlet's lee
- label: A shaft has opened behind the escort -> Fighters come up a shaft behind the blades
- objectives: the four blades *losing fewer than two*; both clocks *inside six and a half minutes*; *twelve Conduct*
- debrief defeat (Idit): *…the blades that did not come back are not ours to count.* -> *Not this time. What stands of the belt is still facing the gate, and the Fence Road is still theirs.* (no longer assumes blades were lost)

**Bir Tarsha V**
- label: The block commander is pulling north -> Block commander leaves his post for the north
- label: The chamber is in reach -> Our soldiers reach the chamber
- objectives: *inside six and a half minutes*; *ten Conduct*; chamber *inside five and a half minutes*; *Take the block commander* -> *Take out the block commander* ("take" read as capture; it is `eliminate_hvt`)
- debrief defeat (Shai): *The routes are still open under the Fence…* -> *The routes under the Fence Road are not all down…* (true on a Conduct loss too)

**Deir Amun I**
- label: Digging crew turns to fight -> Digging crew climbs to the shoulder to fight
- label: Militia appears in the wadi bed -> Militia moves up the wadi bed from the bend
- debrief defeat (Idit): *The route is still open and the crew is still working it. Nobody has told them to stop and there is nobody left who can.* -> *Not today. Whatever we leave open in the west goes on growing, and nobody is going to tell that crew to stop.*

**Deir Amun II**
- label: Village comes down to the yard -> Fighters come down the lane from the village
- label: Yard party falls back up the lane -> Pump house fighters fall back up the lane
- trigger say (Idit): *every body on that street is a fighter* -> *everyone on that street is a fighter*
- objective: *…hold it for fifteen seconds*
- debrief defeat (Shai): *We held the yard for four minutes and left the way in open underneath it…* -> *The pump yard is not ours tonight. He built it so that holding the ground and shutting the door were one job, and we did not finish both.* (the old line assumed the hold succeeded)

**Deir Amun III**
- label: Village empties into the lanes -> Fighters leave the houses for the lanes
- label: Charge squad targets the engineers -> Charge squad hunts the engineers
- objective: *Bonus: clear every Ashwar unit above ground before the last primary falls* -> *Clear every enemy above ground before the routes and the chief are done* ("Bonus", "unit" and "primary" are design words)
- debrief defeat (Shai): *The village is standing on four open routes…* -> *We are going home with the work under that village unfinished. Whatever is still open down there works tomorrow the way it worked yesterday.*

**Ein Qasab I**
- objective: *…to the refuge inside five minutes, before the next load moves*
- debrief defeat (Shai), second sentence: *Whatever crosses those causeways tonight crosses with people under it.* -> *Whatever crosses those causeways tonight, we will know it only once it is across.* (the old one assumed the carriers were lost)
- briefing: *Every load on that road tonight is a family* removed (the carriers are counted: *people*)

**Ein Qasab II**
- no label or radio change. The briefing's *A family is in the yard* is now *Two people stand in the yard* (two civilians on the map).

**Ein Qasab III**
- objective: *…hold it for fifteen seconds*
- objective say (Idit): *There are families in the mill.* -> *There are people in the mill.*
- wave 5 say (Idit): *If the families are still inside it* -> *If the people are still inside it*

Unchanged and checked: every other `say` (Idit gives no order; Shai never names First Light),
the `dispatch` and `aftermath` lines, the victory debriefs. Idit's beat 1 in Bir Tarsha III names
First Light (*the people taken at First Light*); that is hers to say, not Shai's.

## Rules that left the briefing

- **Bir Tarsha I:** *the west quarter is a flagged zone* is no longer stated (the badlands edge still is); *six for the picture* dropped (no objective carries a six-minute clock; the time limit is twelve).
- **Bir Tarsha II:** *the residents walk once one of ours is within four tiles* is kept; the enemy mortar *is on the east firing position* lost its place (it is still *laid on that road*).
- **Bir Tarsha III:** *their firing positions cover the lane between*; *take one and fight for the second, slower, louder and dearer* is now only implied by *go in at both together*.
- **Bir Tarsha IV:** *a D9 cuts the T-wall where wheels cannot cross; until it is down the far gate is out of reach* is now only *take the blades through the wall at the east end*; *three shafts vent behind whoever is looking at the wall* is carried by the trigger radio only; *a house is six Conduct, two are twelve* is now *six, and a third is the mission* (same rule).
- **Bir Tarsha V:** *the chamber is on a shorter clock* is now in the objective text only; *the light goes in ten minutes* dropped (not checked against the mission's time of day).
- **Deir Amun I:** **a route is identified only while somebody with a detector is watching it, and goes back to a rumour when they stop**; *the finished routes throw no spoil*; the bed is *twenty-seven tiles* and the shoulder *thirty-seven*.
- **Deir Amun II:** *send both engineer teams and the yard is thin; send one and he works under contest*; *the charge resets the moment they move* is kept.
- **Deir Amun III:** **contact goes cold about sixteen seconds after the last eye leaves it**; **the drone is blind behind a building like a rifleman**; *the chief is a level above the ground around him* is now *the raised spoil field*.
- **Ein Qasab I:** *whatever you mark here stays marked and does not get the first shot this week* (the secondary's radio line carries it).
- **Ein Qasab II:** *a truck identified today is a known gun over the causeway head*; *from the north it is the saddle for wheels and the crest for feet*; *the barn is the order; the house and family are on the rating*.
- **Ein Qasab III:** **the Intel buys one smoke screen, and a sweep behind the lip costs half as much again**; *an AT team sent early across the west island reaches the lip first*; *wheels go up that one road in single file under the terrace*; *what you marked this week comes back with its ambush spent*.

The three in bold are the ones a player plays by; the lead may want each back in an objective or a tip.

## Unsure

- **The `loading.test.ts` First Light test reads 5 beats, expecting 3**, on this tree. The mission file has the 452-character, three-beat briefing; the test appears to read the stale `data/locales/en/missions.json` overlay. It should clear when the caller regenerates the overlay. Not one of my files.
- **Bir Tarsha I's tip** says the second way of setting residents walking *costs*; the mission flags the west quarter, so a round there is billed, but how much was not checked.
- **Ein Qasab I's tip** keeps *every round into those reeds is billed where it lands*; the ROE flags only the hamlet, so the reeds themselves may not be billed. The claim is from the shipped briefing and I did not verify it.
- **Ein Qasab II and III, *people* for *families*:** these civilians are not counted in an objective. I applied the rule anyway because the brief says counted civilians, and they are counted on the map. The lead may prefer *a family* in Ein Qasab II.
- **Deir Amun III's bonus** (`destroy_all`, secondary): *before the routes and the chief are done* assumes the mission ends when the primaries do, as the old *before the last primary falls* said.
