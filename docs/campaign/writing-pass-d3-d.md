# Writing pass D3, group d: Umm Zeitoun I–IV and Wadi Halam I–V (GH-2075)

**Status: HOLD FOR LEAD.** Every line is copy for the lead to read. It follows
`docs/campaign/writing-pass-d3.md`. Only text fields changed: the committed comparator
(`nontext.mjs`) prints `ok (text only)` for all nine files.

Beats are counted by `briefingBeats`. Characters are the length of `briefing`. In every mission,
every beat is at most 240 characters and two sentences (checked by script, not by eye), and every
label is at most 48 characters with no full stop. Line status: every row below is **live** (shipped
data renders it). This page adds no `engine` rows; the section-speaker gap in the style guide §1
still applies to every Idit beat here.

## Before and after

| mission | before | after | what moved into the objectives | labels and radio (old → new) |
|---|---|---|---|---|
| Umm Zeitoun I — Cold Ground | 5 beats, 801 characters | 3 beats, 627 | *Get two **people** from the wells into the wadi inside four minutes* (was "families") | knoll `say`: "matters to the families" → "matters to the people at the wells"; evac `say`: "Two families in the wadi." → "Two people in the wadi."; remove-trigger `say` (silent label): "The wells are empty and nobody fought over them. They walked them north…" → "Anyone still at the wells is being walked north between the hills. Nobody fought over them; we were looking at the hills." (it no longer claims someone was left); victory: "two families in the wadi" → "people from the wells in the wadi"; defeat (assumed the wells were the cause): → "The basin is still watched and we do not know from where. That is the whole report." |
| Umm Zeitoun II — The Long Look | 8 beats, 1,328 | 3 beats, 628 | *Take the stone knoll and hold it for fifteen seconds* (was "15") | label "Battery displaces north" → "The rocket battery pulls back north"; swarm wave `say` (Shai, 4 sentences, named the Remetz) → "A swarm off the north rim, low and spread, coming for the line, and rifles barely touch it. The laser carrier burns it down only standing still on the crest with open sky, and the crest is inside the tube's reach."; defeat (assumed the shed was the cause) → "The line is not ours and the basin still has a man on every hill. Whatever we built today, we built where he was looking." |
| Umm Zeitoun III — Blinding | 6 beats, 1,101 | 3 beats, 611 | *Get four **people** out of the hamlet to the wadi inside five minutes* | label "Battery displaces south" → "The rocket battery comes south"; "Garrison moves into the street" → "Rifles leave the houses for the square"; wave `say` at 330 s (said the families were still walking out, after the 300 s clock) → "Two rifle sections off the north, walking into the hamlet square."; evac `say_on_fail` (assumed the battery had come south) → "Clock is out on the hamlet. Whoever is still inside stays there, and we are not going back in for them."; defeat (assumed a Conduct loss) → "The floor is still his and the hamlet is still between us. He never had to be in that block; he only had to be able to reach it." |
| Umm Zeitoun IV — The Stockpile | 7 beats, 1,160 | 3 beats, 616 | *Raze the stockpile's three buildings inside five minutes*; *Get three porters off the depot ground to the northern shelf **inside four minutes*** (the timer was missing) | labels "Battery displaces west" → "The rocket battery pulls back west"; "Spotter goes over the crest" → "Adhal goes over the back of the crest"; raze `say_on_fail` (assumed the parties were dead) → "Five minutes, and the depot is still standing. That was the order, and it is not done."; porters `say_on_fail` (assumed charges set) → "Four minutes, and they are still on the yard. Work round them or work slower."; defeat → "We leave the basin without the depot and the man both down. Nothing about the north changes tonight." **Adhal's enemy line is unchanged.** |
| Wadi Halam I — The Fords | 3 beats, 498 | 3 beats, 544 | *Get three carriers off the south ford to the refuge inside five minutes*; *Stay in the field for three minutes and twenty seconds* (was "the first three minutes twenty") | label "Bank patrols turn for the ford" → "Bank patrols turn for the north ford" (where they go); carriers `say_on_fail` ("eight tiles away", unknowable) → "Five minutes, and the crossing shut with them still on it. They carry for him again tomorrow."; defeat → "The corridor kept something from us tonight. Whatever we did not see, or did not bring off the ford, goes east tomorrow." *"Do not chase what runs."* kept word for word. |
| Wadi Halam II — Grazing Ground | 3 beats, 628 | 3 beats, 583 | *Hold the pasture for five minutes, counted while nobody contests it* (the clock is cumulative: `hold_for` never resets); *Take the ford watch in the north-west corner and hold it for fifteen seconds* (was "Keep the ford watch clear", which said neither the place nor the 15 s `capture`) | nine labels, each now naming what actually spawns (see below); store `say` (3 sentences) → "The shed was a forward store, and half of what was in it was routed on to Sur. This ground is not the end of his road; it is the middle of it."; store `say_on_fail` ("the pasture is ours", assumed) → "Five minutes, and the shed is still standing. Whatever was in it goes on up the road."; break-off `say`: "Sixty per cent and they are breaking off east. That is not a rout —" → "They are breaking off east. That is not a rout:"; defeat → "We leave the pasture to him tonight. The engineers are not laying a crossing under that." |
| Wadi Halam III — The Cattle Track | 5 beats, 783 | 3 beats, 613 | *Get three herders off the cattle track to the refuge inside five minutes* (the briefing never mentioned the herders, a primary; beats 1 and 2 now do) | victory ("Two of those we were asked for" was wrong: three primaries) → "One commander off the board, the bunds still ours and the herders behind the refuge line. The cattle track is closed to him."; defeat (assumed he was east with his cell) → "The cattle track is still his road. We spent the one quiet week Naharin gave us on it." |
| Wadi Halam IV — Wadi Halam | 5 beats, 836 | 3 beats, 606 | *Take the village and hold it for twenty seconds* (was "20"); *Get three people out to the refuge on the road west inside five minutes* (was "Shepherd the families… before the road closes", with no count and no timer) | evac `say`: "Three of them are at the refuge." → "Three people at the refuge."; Idit's `say_on_fail` cut from three sentences to two, the First Light number kept (Idit says it, never Shai): "The road is shut with people still behind it. Nine did not come in at First Light, and somebody has to keep saying the number; it is not going to be you."; defeat (assumed the cells were still in the houses) → "We leave Wadi Halam with less than we came for. Whatever the cache was feeding, it is still feeding." |
| Wadi Halam V — Break the Depot | 9 beats, 1,345 | 3 beats, 663 | *Stay in the field for five minutes* (was "the first five minutes"); the raze text is unchanged because `briefing-glance.test.ts` pins it | label "Motorcycles harass the column" → "Motorcycles come down on the column"; raze `say` cut from three sentences to two; defeat (assumed the depot) → "The road is still open. Whatever came up it last month comes up it next month." **Hallaq's enemy line is unchanged.** The bait sentence (storyline §2.3) is kept word for word, with "a D9" changed to "the bulldozer". |

### Wadi Halam II labels: what each trigger spawns

| trigger | spawns | old label | new label |
|---|---|---|---|
| `riders_out_of_the_north` (30 s) | 2 technicals, north | Technicals raid from the north | unchanged |
| `fighters_off_the_north_hide` (45 s) | 2 militia cells, north hide | Fighters work down from the north hide | Militia work down from the north hide |
| `riders_out_of_the_south` (80 s) | 2 motorcycles, 1 technical, south | Riders raid from the south | Motorcycles and a technical raid from the south |
| `rpgs_along_the_south_bunds` (105 s) | 1 RPG team, 1 militia cell, south hide | RPG teams creep up the south bunds | An RPG team creeps up the south bunds |
| `riders_back_from_the_north` (140 s) | 2 motorcycles, 1 technical, north | Riders come back off the north | Motorcycles come back off the north |
| `fighters_up_from_the_well` (170 s) | 2 militia cells, the well | Fighters come up from the well | Militia come up from the well |
| `technicals_up_from_the_south` (205 s) | 2 technicals, south | Technicals come up from the south | unchanged |
| `technicals_off_the_east_track` (240 s) | 2 technicals, 1 motorcycle, east | Technicals raid from the east | unchanged (Idit's "third compass point" `say` still true at 240 s) |
| `the_last_of_the_motorcycles` (265 s) | 3 motorcycles, south | Motorcycles raid from the south | More motorcycles come up from the south |
| `rpgs_off_the_north_hide` (290 s) | 1 RPG team, 1 militia cell, north hide | RPG teams close from the north hide | An RPG team closes from the north hide |
| `riders_round_from_the_east` (320 s) | 2 motorcycles, 1 technical, east | Riders swing round from the east | Motorcycles swing round from the east |
| `fighters_again_from_the_well` (350 s) | 1 militia cell, 1 RPG team, the well | More fighters up from the well | More militia come up from the well |
| `the_raiders_break_off_east` (60% casualties) | withdraw east | Raiders break off to the east | unchanged |

## Rules that left the briefing

Each was a sentence in the shipped briefing that neither the new briefing nor the objective list
now carries. The lead should judge whether any of them has to come back.

- **Umm Zeitoun I:** the jeep is the only thing that can both screen the drone and move people off
  the west flank, and it cannot do both. I could not confirm the "carry" half: civilians follow a
  soldier within four tiles, and the APC has the same two transport slots, so I cut the claim
  rather than repeat it.
- **Umm Zeitoun II:** the observer on the knoll is eight tiles forward of the crest line; the crest
  is the highest ground and seeing him means standing on the skyline; the tube's new position is
  28 tiles from the line. Idit's trigger `say` still gives the 28 tiles. **The swarm rule** (the
  laser carrier works only standing still on the crest with open sky) moved out of the briefing
  into the swarm wave's `say` (live, at 210 s, before the swarm arrives).
- **Umm Zeitoun III:** the horns are eighteen tiles from the crest; the anti-tank team covers the
  eastern glacis at ten tiles; nothing outside the hamlet can see in; the remote gun and the
  sniper's rifle are allowed in the flagged block; **"You will not be billed for a rocket he
  fires"**, which is an ROE fact the player may want.
- **Umm Zeitoun IV:** there is no bulldozer in Sur; charges take **five seconds** and the party must
  stand still **within two tiles** (the briefing now says "standing still at its wall" with no
  number); Adhal is sixteen tiles from the depot; the porters' shelf is five tiles away; "inside
  the same seven minutes" became "to do both".
- **Wadi Halam I:** none. The four-minute hold is in the objective.
- **Wadi Halam II:** the short tree line in the north-west corner is **the only ford**. The new
  objective text names the place and the fifteen seconds, but not the word "only".
- **Wadi Halam III:** none. "Catching him is a mobility problem, not a firepower one" and the
  laser carrier rule both stay.
- **Wadi Halam IV:** "heavy ordnance reaches further across open ground than it does between walls"
  became "heavy ordnance there is billed"; the technicals come **across the ford, not down a road**;
  the garrison is four militia cells and three RPG teams (now "militia cells and RPG teams"). The
  six-tile hold rule is kept in full.
- **Wadi Halam V:** **"The civic hall is not a target at any price"** (the flagged zone and the HUD's
  glance row still say it); the gun trucks cannot scratch the bulldozer's armour, and either RPG
  team will put a rocket through its blade if it works unescorted (now "it cannot defend itself",
  plus "Escort"); the motorcycles come down on the column **the moment you push east**, and later
  waves come from the east **and south** (now "with more behind them"); the rubble has to be held
  for four minutes (the objective says so).

## Unsure

1. **Section layout where the guide's template does not fit.** Wadi Halam II has no `situation`
   section (`mission`, `execution`, `notes`). I put Idit's picture under the **Mission** heading,
   the plan under Execution and the tip under Notes, so the deploy screen and the commander bar
   show the same three beats. Wadi Halam IV has no `notes` section, so its tip sits under
   **Execution** and the whole of beat 2 under Mission. Both keep the section ids and order. The
   alternative is to follow the "execution gets beat 2's second sentence" rule literally, which
   puts a fourth beat on the deploy screen.
2. **Wadi Halam IV victory line** *"Twenty-three points. Eighteen of them were the order and five
   were how we carried it out"*: left unchanged, but it states a score that static text cannot
   know (civilian-drama §9.1 rule 11) unless the credits for this mission are fixed. Someone who
   knows `creditsFor` should check it.
3. **Umm Zeitoun III victory** keeps *"because conduct is the equipment"*. It sits close to the
   sermon line; I left it because it is the debrief (story voice) and short.
4. **Wadi Halam I** names Jubran Hallaq in Idit's beat. The dispatch already names him. The
   storyline's "told, not seen" is about his presence on the ground, which this does not change.
5. **"RPG team"** and **"rocket battery"** are role words already used in shipped labels. I
   removed the type names Kornet, Remetz and D9 from the prose (rule 6 admits real equipment
   names, but the brief asks for none in prose).
6. **A test failure that is not from this pass:** `packages/app/src/ui/loading.test.ts` ("renders
   one paragraph per beat for a shipped briefing") expects First Light to have 3 beats and gets 5.
   It fails in the work tree and in a scratch copy with `locales:en --write` regenerated. It reads
   `beit_sahwan_breach`, which this pass does not touch.

## Verification

- `node /tmp/claude-0/c4/d3/nontext.mjs <tree> <nine ids>`: `ok (text only)` ×9.
- Beat and label script: every beat ≤ 240 characters and ≤ 2 sentences, exactly three beats a
  mission, totals 583–663; every label ≤ 48 characters with no full stop; every edited `say` ≤ 240
  characters and ≤ 2 sentences; no digits in any objective text.
- `validate:data`: in the shared tree it fails **only** on `data/locales/en/missions.json` being
  out of date (every edited mission, from every group). This is expected because the caller
  regenerates it. In a scratch copy of the tree after `node tools/locales_en.mjs --write`, it
  prints *data gate passed*, with only the staged-language lag reports.
- `vitest`: `player-wording.test.ts`, `briefing-glance.test.ts`, `debrief.test.ts` and
  `mission-failure.test.ts` pass.
