# Writing pass D3, group c: Qarn Hadid, Qasr Liwan, Tel Marum (GH-2075)

**Status: HOLD FOR LEAD.** Every line here is copy for the lead to read. The pass follows
`docs/campaign/writing-pass-d3.md` as written. Line status: every briefing, objective, label,
`say` and `debrief` line changed here is **live** (shipped data renders it). This pass adds no
`schema` or `engine` rows. Engine rows on this page: **0**. The section-speaker gap (style guide
§1) still applies to every beat 1 below.

Checks run: every beat is at most 240 characters and at most two sentences, every label is at most
48 characters with no full stop, and no objective text has a digit. The script was falsified on
the `origin/dev` copy of `tel_marum_3_clearance`, where it reads 7 beats and a digit. Logic fields
are byte-identical once text is stripped (`nontext.mjs`: `ok (text only)` for all eleven).
`validate:data` passes in an isolated copy, with the English catalogue regenerated there and the
other groups' missions reset to `origin/dev`. In the shared tree it fails only on the stale
`data/locales/en/missions.json`, which the caller regenerates. `player-wording.test.ts` is green.

## Before and after

Characters are the length of `briefing`. Beats are counted by `briefingBeats`.

| mission | before | after | moved into the objectives | labels and radio changed (old -> new) |
|---|---|---|---|---|
| Qarn Hadid I | 6 beats, 1,006 | 3 beats, 599 | *Get two of the four people on the pass road back to the staging ground inside four minutes* (was "two families") | label *Mortar tube falls back to the square* -> *Battery pulls back to the village square* (the group is the rocket battery, not a mortar). `find_the_ditch_gun` text and say: "ATGM pair" -> "anti-tank missile pair". The road-party `remove` say (Idit): "The road is empty. Nobody fought over it — they were walked off it…" -> "The pass road is empty. Anyone still on it at four minutes was walked off it while the drone was over the wall." (The trigger fires at 250 s whether or not the player got everyone in.) Defeat (Shai): "We had four minutes and two vehicles… The road party was eleven tiles away…" -> "We did not bring back what we came for. Whatever we missed on this wall, the next crossing pays for it." |
| Qarn Hadid II | 7 beats, 1,187 | 3 beats, 552 | *…hold it for fifteen seconds* | Gate-garrison say (Idit): dropped "five minutes into" (it fires on zone entry, not on a clock). Defeat (Idit): "The concrete is still across the shoulder. Everything we sent through the low gate is on the wrong side…" -> "The wall is still his tonight. The basin road waits behind it another day, and so does everything we meant to send down it." |
| Qarn Hadid III | 9 beats, 1,450 | 3 beats, 568 | *Get three of the five people in the village to the clinic yard inside five minutes* (was "three families"); *twenty seconds*, *fifteen seconds* | label *Town falls back onto the hill* -> *Village garrison climbs to the knoll*. Wave 3 say: "those families" -> "those people". Defeat (Idit): "The ditch is still across the fields and the mast is still on the hill…" -> "The road into the basin is still shut, and everything this brigade does after this town is on the other side of it." Victory (Shai): "…cost a climb, a demolition and a clinic full of people" -> "…took a climb and a clinic yard we could not shoot into" (the old line read as harm, and the mission has no demolition) |
| Qasr Liwan I | 7 beats, 1,135 | 3 beats, 578 | *Walk the one person out to the north road inside five minutes*; *ten Conduct* | label *The street heard the courtyard* -> *The street wakes to movement over the courtyard*. Label *The street west of the house is waking* -> *The street west of the house wakes*. The briefing lost Idit's "I" (style guide §1). |
| Qasr Liwan II | 6 beats, 1,019 | 3 beats, 564 | *Get six of the nine residents south of the Cut inside five minutes* | label *The seam's reserve is coming out of the houses* -> *The seam reserve comes out of the houses*. Label *The lanes are moving on the checkpoint* -> *Militia from the lanes move on the checkpoint*. "the Namer's cannon" -> "the carrier's cannon" |
| Qasr Liwan III | 6 beats, 1,161 | 3 beats, 594 | *…inside five and a half minutes*; *five Conduct*; *…hold it for fifteen seconds* | none. The briefing lost Idit's "I". |
| Qasr Liwan IV | 6 beats, 991 | 3 beats, 635 | *…hold it for fifteen seconds*; *Walk five of the six people… inside five minutes*; *…inside six minutes*; *ten Conduct* | label *The shore-quarter lane moves on the yard* -> *Militia from the shore lane move on the yard*. "the Lavi's coax… the Namer's cannon" -> "the tank's coaxial gun… the carrier's cannon". The briefing lost Idit's "I". |
| Qasr Liwan V | 7 beats, 1,163 | 3 beats, 581 | *…to flood the shallow routes*; *…inside six minutes*; *ten Conduct* | Defeat (Idit): "…with the grid still the city's." -> "We came off the shore without the job done." (A Conduct loss leaves the grid standing too, but the line no longer names it as the cause.) |
| Tel Marum I | 4 beats, 672 | 3 beats, 591 | *Get two of the three herders south to the muster ground inside five minutes* | Objectives "ATGM pocket" -> "missile pocket", "Grad section" -> "rocket battery". `find_battery` say: "Sight six —" -> "It sees six tiles —". Herders say_on_fail (Shai): "The battery walked its fire onto the floor before the herders were clear of it." -> "Five minutes, and the herders are still on the floor." (The objective fails on the clock, not on fire.) Defeat (Idit): "We came back with part of it…" -> "The pass kept what we came for tonight. Whatever we did not bring back, the north pays for." |
| Tel Marum II | 4 beats, 738 | 3 beats, 563 | *…inside five minutes* on the cache | Defeat (Shai): "We did not hold the ground the engineers were marking…" -> "There is no start line tonight, so there is no pass. Whatever is still standing on that slope is waiting for the next attempt." |
| Tel Marum III | 7 beats, 995 | 3 beats, 635 | *twenty seconds*; *Get two of the three people in the town block out to the approach inside five minutes* (was "three families", count 2) | label *Yanshuf comes up to the start line* -> *Transport helicopter comes up to the start line* (47; the Yanshuf test checks only the label's length and full stop). Block say (net): "Block is clear. Three families…" -> "People from the block are in the approach and out of the line of it." (Two is enough to pass.) Say_on_fail (Idit): "The block came down around people who were still inside it." -> "Five minutes, and people are still in the block." (The old line gave a scene, against §9.1, and assumed a cause.) Defeat (Idit): "Conduct went under forty-five with the tube still firing…" -> "We came off the pass without it. He parked that tube beside the block so that taking it would cost us, and tonight it did." |

**Lines kept verbatim** apart from removing a unit name:

- Tel Marum I: *"Rockets have been falling on the north for a week and nobody can say from where."* and *"Bring back the picture, not casualties."*
- Tel Marum II: *"It fires wherever the Sarim line can see, and the best eyes on that ground belong to the man on the west shelf."* and *"Kill him and the shelling slackens — he is not the only pair of eyes on that ground, so do not expect it to stop."* The first beat's "Grad" became "battery".
- Tel Marum III: *"a rifle team keeps the relay that carries corrections to the battery"*, *"passable on foot and to nothing on wheels or tracks"* (the Yanshuf test's header quotes it), *"Armour goes through the pass or it does not go"*, *"ten tiles longer"*, and the whole town-block trap sentence.
- Qasr Liwan III's tip (*"a tube left to its own judgement is how a pause ends"*) and Qasr Liwan V's tip (*"Map first and charge second…"*).

## Rules that left the briefing

None of these is in the objective list, so none of them now reaches the player in text.

- **Tel Marum I:** the wave that walks to the hollow is gone from the briefing. It was never in it; Idit's wave line carries it.
- **Tel Marum II:** *"not every tile of the approach is watched"*. The tip keeps the terraces and the risers.
- **Tel Marum III:**
  - the battery's rockets reach the narrow saddle "at seventeen";
  - the narrow saddle's northern mouth is watched, and a second rifle team comes down to it early;
  - *"The relay is worth the climb if you can pay for it in infantry."*
- **Qarn Hadid I:** the battery sits in a bowl nothing can see into, and *"the same men are the only ones who can reach anything east"*.
- **Qarn Hadid II:**
  - the switchback road is three legs, and no leg can see the next;
  - the notch is sixteen tiles long;
  - "Buy accordingly" survives only in the tip.
- **Qarn Hadid III:**
  - **the hold rule**: *"Hold means no enemy inside the village within six tiles of your people there. A post you stay six tiles clear of does not stop the clock."* Beit Sahwan III dropped the same rule in the first slice;
  - the route lengths (seventeen and twenty-three tiles);
  - the knoll post sees four of the west way's seven tiles, and the missile team sees all seven;
  - **the intel carry-over**: *"whatever you identified here last week comes back with its ambush spent"*;
  - the mast sees only the shoulder gate;
  - the grove post is now only a secondary objective.
- **Qasr Liwan I:**
  - the extraction is eight tiles from the courtyard;
  - **the mortar is laid on the courtyard and cannot reach the extraction**;
  - **a called barrage costs Conduct; nothing brought does**;
  - finding the unplaced posts on both approaches carries forward.
- **Qasr Liwan II:**
  - **residents walk once one of ours is within four tiles**;
  - the camp buy split (the AT team and a jeep for the seam, rifles for the Cut);
  - the seam's threat comes on wheels down the coast road.
- **Qasr Liwan III:**
  - **from south of the street the clinic yard can be seen, and crossing to look ends the pause**;
  - the handover ground is flagged (the five-Conduct objective carries the cost, not the place);
  - the attack comes from three sides, with wheels a minute later;
  - **the water point pays eighty a minute**.
- **Qasr Liwan IV:**
  - people walk once one of ours is within four tiles;
  - the firing position on the gate is south-west;
  - **losing the clinic is more than ten Conduct in one go** (the objective carries ten, not the clinic).
- **Qasr Liwan V:**
  - **a third engineer squad is on the camp's list if Conduct has earned it**;
  - two engineer squads for three routes;
  - **bringing the depot down, or any house on the shore, loses the mission**. The tip says only "the depot is flagged" and leaves the Conduct objective to carry it.

## Unsure

- `qarn_hadid_1_recon`'s `remove` trigger `they_move_the_road_party_off` carries a `say` that
  plays whether or not anyone is left on the road. The new line avoids claiming that someone was
  taken, but whether a `remove` with nobody left in its group still speaks is an engine question.
- `hold_for` semantics in Qasr Liwan II (*"a hold with one of their crews standing in it stops
  counting"*). I kept the shipped claim and did not state a tile radius.
- *Transport helicopter*: the unit's real role is utility or transport. The test header calls it
  a "helicopter-borne squad", so I did not write "attack".
- "Sarim line" (Tel Marum II, kept verbatim) names the faction in Idit's beat. It is a fictional
  name, so I left it.
- `loading.test.ts` > *renders one paragraph per beat for a shipped briefing* fails in the shared
  tree. It counts five beats for First Light (`beit_sahwan_breach`), which is not one of this
  group's files. It is probably the stale English catalogue overlaying the mission. The caller
  should rerun it after `locales:en`.
