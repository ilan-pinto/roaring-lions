# Roaring Lions: the campaign story arc (GH-2176, step 1 of 3)

**Date:** 2026-12-09 · **Author:** `campaign-designer` · **Status:** the design record; the story written from it (`README.md`) was approved by the lead on 13 Dec 2026.
**Hands to:** `narrative-designer` (the prose: `README.md` beside this file), then step 2 (mapping each hook to a field). This file is the design record behind the prose.
**Written against:** the player-facing text of all 49 missions as it stands with PR 2133 and PR 2137 applied, `storyline.md`,
the Long Ground arc and its Act IV rulings (approved 22 Nov), ruling 6 (b1, "the night the road was
cut"), `civilian-drama.md` §9.1, `commander.json`, `world.json`, and the runtime (checked on 9 Dec
2026: `packages/sim/src/mission.ts` writes `civ.hostages_recovered` as the `count` of each
completed `hostages: true` objective; `campaign.ts` `hostagesAccount` sums them; the board prints
`world.hostages.out`, "{count} still out."; `promotionAfter` shows the promotion line on the
debrief of the act's last mission).

This file is beats, not copy. Where a line is quoted it is shipped text to keep. Where a beat
needs new words, the beat is described and `narrative-designer` writes them.

**Markers on every hook:** **[kept]** the hook is already true in the mission's data ·
**[text: field]** a text change in an existing field (`dispatch`, `aftermath`, `debrief`, a `say`,
`commander.json`) · **[structural]** needs a new placement, trigger or objective. Step 2 maps these.
There are no structural hooks on the recommended spine: every pull fits a field that exists.

---

## 1. The spine in one paragraph

On the night the road was cut, thirty-two people were taken into the Marj, and nine of them were
the ones Shai Hammai could not get through his own gate. He wants them back. He never says so; Idit
Zohar keeps the number on her board and says it for him. The war will not let him go straight for
them. Its order is the geography's, proximity, then standoff, then source, and every time the
count starts to move he is sent further away: north to Sur when the Marj is still holding people,
east to Naharin when Sur goes quiet. The only way he ever gets anyone back is by not firing: a
house walked out in the dark, a pause kept, a block left standing, a protected yard nobody
shells. Each front's adversary is built to make him fire: the digger hides his routes under
houses, the observer parks his gun beside a town, the smuggler runs his road through a village.
Underneath all three runs one road, which Idit starts to see at Deir Amun and only proves at
Hallaq's gate: the charges under Beit Sahwan came up it. Cutting it makes Shai a colonel and sends
him back to the Marj, where what the road already delivered has dug in again and the taken are
still on the board. The war ends at the Line. He gives back the square he took, holds his fire at
the hour, six of the eight walked to the north crossing come in, and the board still has a number on it. It
is a stop, not a peace, and the cost is said once, by Idit, because he asks her to.

---

## 2. Alternative spines, and the pick

### Spine A, *The Count* (RECOMMENDED)

The taken are the spine and the war's order is what takes him away from them. Each act's hook
is a move away from the count (to Sur, to Naharin) or back towards it (the return). The road is
the hidden line: it explains why the fronts are one war. The Marj's adversary after Sahim is
taken is his plan, which fights on without him until Deir Amun, and then a successor nobody sees,
who rebuilds the Marj while the brigade is away and holds the harbour mouth at the end. The ending
owns a remainder: the board is not at zero.
**What it changes:** mostly `aftermath` and `debrief` text at town ends, so that every town hands
the player a question about the next one; one cross-front seed in Sur; FERRY's file opened in Act I.

### Spine B, *The Road*

The war is one supply line, followed from its end to its source: Sahim is where it arrives,
Adhal is what it is used for, Hallaq is where it starts. Idit leads, and every hook is an
intelligence question: "this came from further away." FERRY's file opens on First Light's
charges and closes at Hallaq's gate. The taken are a side thread.
**What it changes:** a heavier seed in every Marj town (crates, stock, manifests) and a stronger
Idit arc. **What it loses:** Act IV. Once the road is cut there is no reason to go back but
mopping up, and the Line's six and the board's remainder are arithmetic, not a cost. The
ending would have to move back to Wadi Halam V, which is approved and not to be reopened.

### Spine C, *The Cell*

Sahim lives in a cell through the whole war, and his questioning is the spine: every act opens
on what he gave up, and the war ends on what to do with him. He speaks again as the `enemy`
voice in later acts.
**What it changes:** a recurring villain for the whole war. **Why not:** the `villains.marj`
card ends at Beit Sahwan IV, and an `enemy` line in Act IV would paint his face; the questioning
pushes against the register (no method, ever); and the natural ending, where a prisoner appears
in the terms at the Line, moves the story closer to a real event's shape. Not recommended, and
listed so the lead can see why.

### The pick, and the test

**Spine A.** Killing its favourite part to test it: without the road, Acts II and III still stand
as two good front stories, but they no longer belong to the Marj's war. Without the count, Act IV
has no reason to exist and the Line's six is a number on a form. So the count is the spine and
the road is the thread that holds the acts together. Spine A keeps B's road as its second thread
and drops C.

---

## 3. Threads across the acts

Missions are numbered in campaign order (0 tutorial, 48 the Line).

### 3.1 The count (the taken, and Idit's board)

The board starts at 32 taken. Hostage objectives write their `count` when complete:

| mission | objective | primary? | writes |
|---|---|---|---|
| 5 BS IV | the four at the shaft head | secondary | 4 |
| 6 QL I | the one in the walled house | primary | 1 |
| 8 QL III | the four at the pause handover | primary | 4 |
| 14 KR IV | the two on the second floor | primary | 2 |
| 20 BT III | three of the four in the two blocks | primary | 3 |
| 22 BT V | the one in the chamber | secondary | 1 |
| 48 MS IV | six of the eight walked to the north crossing (not a term of the ceasefire, README item 47) | primary | 6 |

A winning run writes between 16 (primaries only) and 21 (every secondary), so the board ends
between **sixteen** and **eleven** still out. On the full run it is eleven, the number First
Light opens on ("Eleven were outside the wire at first light. Two came in."). If G-MS3 lands (the
board writes the larger flagged count, so all eight at the Line write eight), the full run ends
on **nine**, the number `debrief.closing.3` says.

**What the story does with it: the ending owns it, and static text never states it.** D9 and
§9.1 rule 11 forbid a line that knows an outcome it cannot know, and the remainder varies by run.
So the number is the board's ("{count} still out."), the board is Idit's, and the lines around
it say only what every winning run makes true: there is still a number on it. On the full run the
board's last number echoes the first one. That echo is earned, not engineered, and no line says
"the same eleven" (decision O-3).

| beat | mission | what happens |
|---|---|---|
| seed | 1 First Light | eleven outside, two in; the board opens at 32 |
| seed | 2 BS I | the taken were walked into Beit Sahwan (ruling 6's optional beat) |
| turn | 5 BS IV | the first back, from the villain's own shaft head |
| turn | 8 QL III | four back by keeping a pause, not by force: the count moves when he does not fire |
| turn | 13 KR III | Idit says she has kept a count "since the first night of the war" |
| turn | 14 KR IV | "I write it down when the road is behind you" |
| cost | 22 BT V | the last of Act I: one person alone in a chamber; then the brigade is sent north with the board not empty (Major promotion line) |
| absent | 23–40 | the count does not move for eighteen missions. That is the cost of the war's order, and the board says so between every mission |
| turn | 41 JN I | the taking happens again in front of him (a cell walks six residents west), and this time one cheap unit can stop it |
| payoff | 48 MS IV | six of the eight come in; "I have the count, and I will say it"; closing exchange |

### 3.2 Sahim's plan (the Marj's adversary after mission 5)

Sahim is taken alive at mission 5. From then on the Marj fights to a plan he drew before the war,
and "he" in the Marj's briefings is the plan. Nobody has given his commanders a new order since
the shaft head. The thread ends when the plan's ground is gone, and a successor begins.

| beat | mission | line or event |
|---|---|---|
| seed | 4 BS III | the fire plan is filed as SPADE |
| seed | 5 BS IV | aftermath: "Brigade took the file and said nothing else about it." |
| turn | 10 QL V | the grid chief runs "to a plan drawn before the war"; a crew digging toward the Cut "is not on any plan I have; he is making one" (the successor's first trace) |
| turn | 11 KR I | "holding a town to a plan nobody is still writing" |
| turn | 15 DA I | the brigade has his paper, and "it has never been checked against the ground" |
| payoff | 17 DA III | "Taking the man never stopped any of it — the ground was the thing he was." The SPADE file closes |
| hand-off | 22 BT V | the plan's last routes come down; "What was left of the Marj went north, and the brigade did not follow." |

Sahim himself has no beat after Deir Amun. He is "answering questions at brigade" and nothing more
(no method, no outcome). **He is never named in any term, handover or exchange** (§6, R-3).

### 3.3 The successor (Act IV's adversary, unnamed)

The approved Act IV has no named villain (LD-8, L-5). This thread gives it an adversary without a
name: whoever is writing the new plan. Idit never finds him. He is a trace, not a person.

| beat | mission | line or event |
|---|---|---|
| seed | 10 QL V | the off-plan crew digging toward the Cut ("he is making one") |
| seed | 22 BT V | the remnant goes north, and the brigade does not follow |
| turn | 41 JN I | "The quarter has the same number of cells it had a year ago, and none of them in the same houses." |
| turn | 45 MS I | shafts under both quarters: "They were dug in long before we came back." |
| turn | 47 MS III | the harbour mouth: "Whatever is in it chose it because nobody looks there." |
| payoff | 48 MS IV | the released walk in from the harbour mouth. The place Idit found the day before is where the last of the taken were held. The man is not found. The war stops with him still on the far side of the Line |

### 3.4 The road (Hallaq's line under all three fronts)

| beat | mission | line or event |
|---|---|---|
| seed | 14 KR IV | **new**: Khan Rafid was armed through the winter by one road, and it ran east through Deir Amun [text: aftermath] |
| seed | 15 DA I | "Everything that ever came into the Marj came through Deir Amun." (dispatch, kept) |
| seed | 17 DA III | **new**: what was stocked in the routes came down the road east; Idit opens a file on whoever sent it and calls it FERRY [text: debrief] |
| turn | 24 TM II | **new**: the cache on the wall is the same stock as under Deir Amun [text: the raze `say`] |
| turn | 32 UZ IV | "The tubes came up a road, and the road is not in Sur." (aftermath, kept) |
| turn | 33 WH I | the file has a name: Jubran Hallaq [text: briefing beat or a `locate` say] |
| turn | 34 WH II | "half of what was in it was routed on to Sur" (kept) |
| turn | 38 EQ III | the manifests name one yard, east of the village at Wadi Halam (kept) |
| payoff | 40 WH V | "The charges under Beit Sahwan came up this road, and so did the rockets that fell on the north…" (kept) and the enemy line: "The road was here before the yard and it will be here after it." (kept) |
| echo | 41–48 | what the road already carried is in the Marj, and has dug in (JN III's workshop, MS I's shafts) |

**Where the road enters the Marj stays unsaid beyond "the road east" from Deir Amun.** It must
never be said to cross the Fence at Bir Tarsha or the Kharat Badlands, and never be tied to Qasr
Liwan V's relief depot (§6, R-1 and R-2).

### 3.5 Shai's restraint (the Conduct number)

He becomes "a man who can be handed a town and choose not to level it" (storyline §2.1).

| beat | mission | line |
|---|---|---|
| seed | 4 BS III | "The town is ours and the block is still standing. Both of those were the objective." |
| seed | 8 QL III | the pause: one careless volley ends it; the four come back because nothing was fired |
| turn | 13 KR III | "be able to say what is still standing" |
| turn | 21 BT IV | four blades past a lived-in hamlet, and the hamlet still stands |
| turn | 31 UZ III | "we took it with rifles because conduct is the equipment" |
| turn | 39 WH IV | "Eighteen of them were the order and five were how we carried it out, and only the five are mine." |
| turn | 40 WH V | the Colonel line: "it is cut because you kept off the village" (kept) |
| turn | 43 JN III | "The main lane is still a street, and the people who left it can come back to one." |
| payoff | 48 MS IV | he gives back the square he took and orders "Hold your fire on everything west of the Line"; closing: "I want to look at what is still standing on it." |

### 3.6 Idit's growth (from reading to choosing)

From the officer who reads the attack off a wall to the one who chooses which questions are worth
a life, and says the number he will not (storyline §2.2).

| beat | mission | line |
|---|---|---|
| seed | 1 First Light | defeat: "I did not get the time down." She reads the corners ninety seconds ahead |
| seed | 2 BS I | "That is the district on a board for the first time." The board is hers from here on |
| turn | 13 KR III | she says she keeps a count |
| turn | 26 QH I | "This is the first ground where the map was the intelligence." |
| turn | 29 UZ I | the first look she prices in a life: "the drone buys the near hills for nothing and that one for its life" |
| **turn** | 35 WH III | "That is the hide, and I am not asking for a second one… the herd on the track cannot wait for me to be sure." She chooses |
| turn | 41 JN I | her picture is a year old, "and it is worse than the old one" |
| payoff | 48 MS IV | "I have the count, and I will say it." Then the closing exchange |

### 3.7 The calendar (for continuity, no new names)

| when | missions |
|---|---|
| the night the road was cut, and first light | 1 |
| the first winter | 2–17 (Beit Sahwan, Qasr Liwan, Khan Rafid, Deir Amun) |
| spring: the brigades go home, one battalion on the Cut | DA III aftermath |
| autumn: they come back | 18–22 (Bir Tarsha) |
| late autumn: a week of rockets on the north | 23–32 (Sur) |
| the winter, the rains | 33–40 (Naharin; Ein Qasab is the flood week) |
| a year on | 41–44 (Jurf Nadi), the ceasefire, its end |
| the last days | 45–48 (Mina Sahil) |

---

## 4. The acts

### Act I: the Marj (0–22) · Shai a Captain

- **Question.** Can the brigade get back what was taken the night the road was cut, from a district
  built so that getting anything back means firing into houses?
- **Turns.** Mission 5: the villain is taken alive, and nothing stops. The plan fights on without
  him. Mission 8: four of the taken come back across the Cut because nobody fired, which is the
  first proof that restraint is how the count moves. Mission 17: the plan's ground is gone, and
  Idit finds that what filled it came from outside (FERRY opened).
- **End.** Mission 22: the routes under the Fence Road are down, the remnant goes north, and the
  brigade is sent north as well, to Sur, with the board not empty.
- **Act-boundary hook.** BT V aftermath (kept): "The Marj is not finished with, but it is behind
  the brigade, and the brigade has somewhere else to go." The Major promotion line on the same
  debrief carries the cost: a wider map, and the Marj's names stay on the board when the brigade
  leaves [text: `commander.json` Major `promotion_line`]. Then TM I's dispatch: a week of rockets
  on the north.

### Act II: Sur (23–32) · Shai a Major

- **Question.** Can you reach a man who never stands where you look?
- **Turns.** Mission 24: killing one eye does not stop the rounds ("That is the front, not a bad
  night"), and the cache is the same stock as under Deir Amun, the first sign the fronts are one
  war. Mission 25: LANTERN is named only after his gun dies. Mission 27: the pass was poured "in an
  afternoon a year before we came". He prepared Sur the way Sahim prepared the Marj.
- **End.** Mission 32: Adhal is killed on his crest with the basin in front of him. Nothing falls
  on the north.
- **Act-boundary hook.** UZ IV aftermath (kept): "The tubes came up a road, and the road is not in
  Sur." The FERRY file is the one still open. WH I's dispatch names the corridor.

### Act III: Naharin (33–40) · Shai a Lieutenant Colonel

- **Question.** Can you cut a road without cutting the people who live on it?
- **Turns.** Mission 35: Idit chooses a life over certainty. Missions 36–38 (the flood week): the
  rains put the road onto the people who carry it, and the manifests point at one yard. Mission
  39: the book-keeper's ledger names the depot.
- **End.** Mission 40: Hallaq dies at the gate he would not leave, and the road is shown to have
  fed all three fronts. The brigade is Shai's.
- **Act-boundary hook.** Hallaq's last line (kept): the road "will be here after it". What it
  already carried is in the Marj, and so are the people on Idit's board. JN I's dispatch says the
  brigade goes back [text: JN I `dispatch`].

**Ein Qasab as an interlude (36–38).** Its job in the story is delay. WH III ends with the depot
in sight ("that is what puts us at the depot"); the rains shut the fords the next week, and the
brigade spends the wait on the marsh, where the road runs through people's hands. It ends by
handing the depot's address to Wadi Halam IV. No villain speaks.

### Act IV: the return (41–48) · Colonel Hammai, Ari Actual

- **Question.** Can you give ground back?
- **Turns.** Mission 41: the quarter has filled again, nobody is in the same houses, and the
  taking happens in front of him. Mission 44: a ceasefire, told. Mission 45: it ends, told. Mission
  46: the Cut a second time. Mission 47: "there is no more of the city behind it to go into".
- **End.** Mission 48, the Line. He brings everything back behind it, holds fire at the hour,
  gives back the square he took, and six of the eight walk in from the harbour mouth. "It was a
  stop, and nobody said it was more."
- **No hook out.** The board stays up one more morning, with a number on it.

---

## 5. Per mission (all 49)

Each entry: **Story** (what happens), **Changes** (for the characters or the war), **Hook → next**
(the last beat that pulls into the next mission), and its marker.

### Act I: the Marj

**0 · Working Up** (tutorial)
- Story: the last week before the war. Captain Hammai's company on a lent training range; the
  labels already teach digging ("Enemy seen digging by the clinic", "Someone is digging by the camp").
- Changes: nothing yet. Idit is not attached.
- Hook → 1: "That is everything the battalion will hand you. Next week none of it is a
  demonstration." **[kept]**

**1 · Beit Sahwan — First Light** (breach)
- Story: the shafts open under the road in one night; the post is cut off; families in the
  villages around its wire; Shai, the senior officer left, holds the yard until the column comes.
- Changes: Shai commands by default. Idit reads the corners. The board opens: thirty-two taken.
- Hook → 2: "Eleven were outside the wire at first light. Two came in." and the last corner "not
  walking back empty". The search starts in the town the taken were walked into. **[kept]**; the
  optional b1 beat for BS I's situation ("the people taken from the villages were walked into
  it") makes the hand-off explicit **[text: BS I `briefing_sections.situation`, already drafted
  in ruling 6]**.

**2 · Beit Sahwan I — Recon**
- Story: the first picture of the town: six positions, an anti-tank pair on the east road.
- Changes: Idit's board exists. Six positions "put there" means somebody drew this.
- Hook → 3: "That is the district on a board for the first time." The pull to II is the drawn
  fire plan: the man who drew it is digging out of town now. **[text: debrief victory, one clause
  saying every mark on the board was put there by one hand]** (optional; III names him anyway).

**3 · Beit Sahwan II — Foothold**
- Story: a crew cuts a shaft out of town toward the line; the crest is held; the route comes down.
- Changes: the enemy is a digger, and he trades men for ground under ground.
- Hook → 4: "They spent a night's men on a line they did not want, to buy a day on a shaft they
  did." Someone chose that trade; III names him. **[kept]**

**4 · Beit Sahwan III — Clearance**
- Story: the fire plan is Nadir Sahim's (SPADE); the town centre taken, the clinic block left standing.
- Changes: the villain has a name. Shai's first restraint beat lands: "Both of those were the objective."
- Hook → 5: the man who ran the town from the clinic block is not in it any more; he has gone to
  the shaft head on the quarry floor, and four people have gone with him. **[text: new `aftermath`,
  story voice; register: "taken", "moved", a number]**. Fixes a gap: III puts Sahim in the clinic
  block and IV puts him at the shaft head with nothing between.

**5 · Beit Sahwan IV — Subterranean**
- Story: four routes, fifteen people, Sahim at the shaft head; he is taken alive.
- Changes: the villain is taken at mission 5 of 49 and the Marj's war does not stop. The first of
  the taken come back (the four, secondary).
- Hook → 6: "Brigade took the file and said nothing else about it. The perimeter is ours. The
  enclave is not." The file is the next lead: the first page of it anyone could act on is one
  house in Qasr Liwan. **[kept]** for the aftermath; **[text: QL I `dispatch`]** to say the lead
  came out of the file (the paper, not the questioning).

**6 · Qasr Liwan I — One House** (night)
- Story: one of the taken walked out of a walled house before the street wakes.
- Changes: the first rescue by stealth. "Nobody had come back out of this city before tonight."
- Hook → 7: the sandbag post at the coast junction "will still be there when we come back for that
  corner", and QL II's dispatch: the ring, and the Cut. **[kept]**

**7 · Qasr Liwan II — The Ring**
- Story: the ring shut at the seam; the Cut opened; six residents walked south through it.
- Changes: the Cut exists. It divides the Marj for the rest of the war and comes back at 8, 46 and,
  in spirit, 48.
- Hook → 8: "Everything after this crosses that road." The next thing to cross it is four of the
  taken. **[kept]** (QL III's dispatch carries the pause)

**8 · Qasr Liwan III — The Pause** (build-up)
- Story: a pause at the Cut; four of the taken walk back across; the quiet is spent building; it ends.
- Changes: proof that the count moves when nobody fires. Shai builds in a quiet he did not choose.
- Hook → 9: the watch in the clinic yard ("he does not get the first shot when we go in there")
  and the aftermath: "That is the whole of what the pause bought." The next mission is the clinic
  yard. **[kept]**. The `locate` is a secondary, so the guaranteed pull is QL IV's briefing; an
  aftermath clause naming the yard would make it certain **[text: aftermath, optional]**.

**9 · Qasr Liwan IV — The Clinic Yard**
- Story: the shaft in the clinic yard comes down, the clinic stands, five people walk out.
- Changes: "The yard had a hole in it, and now it is a yard."
- Hook → 10: the shaft in the yard was the mouth of something older, routes under the shore quarter
  running toward the Cut. **[text: new `aftermath`]**. Never say what lay beneath the clinic
  itself (L-11 stands).

**10 · Qasr Liwan V — The Pumps**
- Story: the shallow routes flood, the deep ones come down by hand; the grid chief ran it "to a
  plan drawn before the war"; a crew digs toward the Cut that "is not on any plan I have".
- Changes: the plan is older than the war, and someone is already writing a new one (the
  successor's first trace; secondary, so a seed not a hook).
- Hook → 11: the city is ringed; the next town up the coast is still holding to a plan nobody is
  writing, and its garrison has had no new order since the shaft head. **[text: `aftermath` tail,
  or leave to KR I's dispatch, which already says it]**. Note: the aftermath is 179 characters, so a
  tail fits only as a rewrite inside 240.

**11 · Khan Rafid I — House Numbers**
- Story: the town Sahim chose; the ward crossing; two people into the ward, two walked off the alley.
- Changes: the adversary is an orphaned plan ("holding a town to a plan nobody is still writing").
  Shai: "that arithmetic does not get better by being braver."
- Hook → 12: "Two into the ward and two still in the alley", and the compound "we are not allowed
  to fight in". The next mission is holding that ward. **[kept]**

**12 · Khan Rafid II — The Ward**
- Story: the protected ward held; four brought in; cells walk into the one place he will not shoot.
- Changes: "the first compound in this district we have stood in without taking it apart."
- Hook → 13: that night the block commander moves into the civic hall, the one building in Khan
  Rafid nothing of the brigade's will touch. **[text: new `aftermath`]**

**13 · Khan Rafid III — What You Keep**
- Story: the souk taken; six into the ward; the block commander leaves the hall only when his
  block is empty.
- Changes: Idit declares her count ("since the first night of the war"). Shai's measure becomes
  "what is still standing".
- Hook → 14: clearing the souk turns up a second floor in the upper souk that nobody had been let
  onto, and two of the taken are held there. **[text: new `aftermath`]**. Keep the debrief: "I
  will write the other two down, the same way I wrote down the ones at the compound."

**14 · Khan Rafid IV — Second Floor** (night)
- Story: the guards at the windows; the two walked out before the stair door moves them north.
- Changes: "The board moves by two." The last raid of the winter.
- Hook → 15: whatever kept Khan Rafid armed through the winter came in by one road, and the road
  ran east through Deir Amun. **[text: new `aftermath`]**. First seed of the road (§3.4).

**15 · Deir Amun I — Read the Ground**
- Story: nine empty houses where every route joins the road east; a crew digging with nobody to
  tell it to stop; Sahim's paper, never checked against the ground.
- Changes: the brigade holds the plan and learns it is not the ground.
- Hook → 16: "Five more on a sheet of paper…" and the next sheet is the pump yard. **[kept]**, with
  a continuity fix **[text: debrief victory]**: "a man who has been in a cell for a week" is
  false here (KR I already said "a week", four missions earlier); make it "since the winter
  started" or drop the duration.

**16 · Deir Amun II — Set the Charges**
- Story: the pump yard held and its route closed on one clock.
- Changes: "He built this place so that holding a piece of ground and standing on a door were the same act."
- Hook → 17: the four routes left under the village were finished before the war, and the digging
  chief "is the only one down here who knows where all six of them go" (DA I). **[kept]** via DA
  III's briefing; no change needed.

**17 · Deir Amun III — All Four**
- Story: the last four routes; the digging chief on his spoil.
- Changes: the SPADE file closes: "Taking the man never stopped any of it — the ground was the
  thing he was." What was stocked in those routes came down the road east and was not made in the
  Marj; Idit opens a file on whoever sent it, FERRY.
- Hook → 18: the aftermath (kept): the brigades go home in the spring, one battalion on the Cut,
  "The Marj was quiet until the autumn." Plus the open FERRY file, which pulls across acts.
  **[text: debrief victory, rewritten inside 240 to keep "the ground was the thing he was" and add
  the new file]**

**18 · Bir Tarsha I — The Gate Road**
- Story: autumn; the last stronghold at the Fence; the gate's garrison read; six residents out.
- Changes: the war resumes; the Fence is the hardest Conduct line in the arc.
- Hook → 19: "The gate has a name and six are out of the west quarter. The works along the Fence
  Road are still half a picture." **[kept]**

**19 · Bir Tarsha II — The Gate**
- Story: the gate held, seven into the safe quarter.
- Changes: "The camp stays."
- Hook → 20: from the gate the camp quarter is in plain sight: two blocks, ten tiles apart, and
  two of the taken in each. **[text: new `aftermath`; do not hang it on the terminal roof, a secondary]**

**20 · Bir Tarsha III — Two Houses**
- Story: two blocks entered at once; three or four of the taken out.
- Changes: "the Marj counted each of them."
- Hook → 21: the belt of works between the quarter and the Fence, and the crew Idit half-read at
  BT I. **[kept]** through BT IV's briefing; an aftermath clause about the belt would make it
  certain **[text: optional]**.

**21 · Bir Tarsha IV — The Blade Line**
- Story: four blades level the works and drop three shafts; the hamlet stands.
- Changes: the most destructive force Shai has held so far, and the test is what it does not touch.
- Hook → 22: three shafts are down and the belt runs over nothing, but what runs under the Fence
  Road itself is deeper. **[text: the collapse `say`]**

**22 · Bir Tarsha V — Under the Fence**
- Story: five routes down; one person alone in a chamber (secondary); the block commander walks
  north with the remnant.
- Changes: Act I ends. The plan's last ground is gone; the remnant goes north (the successor's
  second trace); the board is not empty. Promotion to Major.
- Hook → 23: "the brigade has somewhere else to go" (aftermath, kept) and the Major promotion
  line on this debrief: a wider map, and the Marj's names stay on the board **[text:
  `commander.json` Major `promotion_line`]**. Then TM I's dispatch. Do **not** tie the truck-wide
  route to the road or to FERRY (§6, R-1).

### Act II: Sur

**23 · Tel Marum I — The Gateway**
- Story: a week of rockets on the north, "nine before the sirens stopped" at one settlement; the
  pockets, the battery and its spotter found; herders off the floor.
- Changes: the war is now about seeing. Shai: "Bring back the picture, not casualties."
- Hook → 24: "everything that has fallen on the north fell because a man was doing that." Kill
  the eye. **[kept]**. The dispatch's "nine" echoes First Light's nine; keep it and do not point at it.

**24 · Tel Marum II — The Start Line**
- Story: one eye killed and the rounds keep coming; the cache below the wall burned.
- Changes: Adhal's doctrine understood. The cache is the same stock as under Deir Amun, so the
  fronts are one war.
- Hook → 25: "One eye off that ground and the rounds kept coming." Whoever is calling them is not
  on this slope. **[kept]**, plus the stock seed **[text: the raze `say`, which is a primary and
  always plays]**.

**25 · Tel Marum III — The Pass**
- Story: the pass taken, the battery destroyed beside the town block, the relay cut; the file is LANTERN.
- Changes: the villain is named only after his gun dies, two towns from where he sits.
- Hook → 26: "Whoever was telling it where to fire has not been on this ground once." QH's
  dispatch: the pass road was priced by someone who went on. **[kept]**

**26 · Qarn Hadid I — Both Gates**
- Story: two gates read; two people back off the pass road.
- Changes: "the first ground where the map was the intelligence."
- Hook → 27: the high gate is shut with concrete the drone never saw. **[kept]** via QH II's briefing.

**27 · Qarn Hadid II — The Shoulder**
- Story: the revetment razed; both gates held by a force split in two.
- Changes: "he poured it in an afternoon a year before we came." Adhal prepared Sur as Sahim
  prepared the Marj.
- Hook → 28: the battery went north "through a gate you have not opened yet". **[kept]**

**28 · Qarn Hadid III — The Village Road**
- Story: the relay knoll, the village, five people to the clinic yard.
- Changes: "the same idea is waiting for us there." The road into the basin is open.
- Hook → 29: "It was cut by a man who has never been here." The basin he watches from is next.
  **[kept]**; a short UZ I `dispatch` (UZ I has none) would open Sur's last town properly
  **[text: new UZ I `dispatch`]**.

**29 · Umm Zeitoun I — Cold Ground**
- Story: four hills, four posts; two people off the wells; a look bought with the drone's life.
- Changes: Idit prices a look in a life for the first time.
- Hook → 30: the post on the stone knoll "is the eye that matters to the people at the wells, not
  to us." II levels it. **[kept]**

**30 · Umm Zeitoun II — The Long Look**
- Story: the crest line held, the camp built, the knoll post levelled.
- Changes: "Nobody replaces an observer on a heap of blocks — they replace him on the next hill."
- Hook → 31: the next hills are the horns. **[kept]**

**31 · Umm Zeitoun III — Blinding**
- Story: both horns blinded with rifles; four out of the hamlet; Adhal found (secondary).
- Changes: "conduct is the equipment."
- Hook → 32: with both horns blind, every report left in the basin goes one way: north to the crest
  over the depot. **[text: new `aftermath`]**, because finding Adhal is a secondary and the pull
  must hold on every win.

**32 · Umm Zeitoun IV — The Stockpile**
- Story: the depot razed; Adhal killed on the crest.
- Changes: Act II ends. Nothing falls on the north. Promotion to Lieutenant Colonel.
- Hook → 33: "The tubes came up a road, and the road is not in Sur." **[kept]**. Continuity fix
  **[text: debrief victory]**: "Two towns, seven missions and one man" predates Qarn Hadid; it is
  three towns and ten missions.

### Act III: Naharin

**33 · Wadi Halam I — The Fords**
- Story: the corridor; one hamlet stopped hauling last spring, and nobody has stopped since; carriers
  walked off the ford.
- Changes: FERRY has a name, Jubran Hallaq.
- Hook → 34: "there is nothing here to take, only a road." The forward store is next. **[kept]**,
  plus the name joining the file **[text: a briefing beat or the dispersal-sites `say`]**.

**34 · Wadi Halam II — Grazing Ground**
- Story: the pasture held, the forward store burned.
- Changes: "half of what was in it was routed on to Sur": the road and Act II meet.
- Hook → 35: the raiders "will be back on the same trucks inside a week." **[kept]**

**35 · Wadi Halam III — The Cattle Track** (build-up)
- Story: Hallaq's local commander; herders off the track; the counter-raid held.
- Changes: Idit's turn: she stops asking for certainty because the herd cannot wait.
- Hook → 36: "he knows which nights the fords were clear, and that is what puts us at the depot."
  The depot is in reach. Then the rain. **[kept]**

**36 · Ein Qasab I — The Causeways** (the flood week)
- Story: the fords under water; the loads on two causeways; carriers to the refuge.
- Changes: where a truck cannot go, people carry the road.
- Hook → 37: "the first week of the war the Rif have had to stand still for us." What waits for the
  rain is in a barn. **[kept]**

**37 · Ein Qasab II — Dead Ground**
- Story: the farm hollow held; the barn of drone crates burned.
- Changes: the swarms' source is a barn like this one.
- Hook → 38: the saddle truck "on the board now", for the causeway head. **[kept]** (secondary; the
  guaranteed pull is EQ III's briefing).

**38 · Ein Qasab III — One Road**
- Story: the causeway head; Hallaq's man on the winter road; the stock burned.
- Changes: the manifests name the depot.
- Hook → 39: "Every load in that barn was addressed to one yard, east of the village at Wadi
  Halam." **[kept]** (a primary `say`)

**39 · Wadi Halam IV — Wadi Halam**
- Story: the village held; the quartermaster's cache; three people out.
- Changes: Shai owns his Conduct: "only the five are mine."
- Hook → 40: what the book-keeper held "names the depot east of here and says how much of it is
  still full." **[kept]**

**40 · Wadi Halam V — Break the Depot**
- Story: the dozer to the depot; Hallaq at his gate.
- Changes: Act III ends. The road is shown to have fed all three fronts; FERRY closes. The brigade
  is Shai's; Colonel.
- Hook → 41: Hallaq's line, "it will be here after it", and the aftermath's promise of the brigade.
  The reason to go back is said in JN I's dispatch: the Marj still has people on the board, and
  the camp quarter has filled again **[text: JN I `dispatch`, inside 240]**.

### Act IV: the return

**41 · Jurf Nadi I — Ground Taken Twice**
- Story: Ari Actual's first order; residents down the order road; four cells found; a cell walks
  six people west, and one cheap unit can stop it.
- Changes: Idit's year-old picture is worse than she thought. The successor rebuilt the quarter:
  "none of them in the same houses."
- Hook → 42: "My picture of the quarter is a morning old now instead of a year, and it is worse
  than the old one." Everyone left comes out through one checkpoint next. **[kept]**. Optional:
  Idit names this as where the remnant from the Fence Road went **[text: the cells `say`]**.

**42 · Jurf Nadi II — The Checkpoint**
- Story: the checkpoint held; residents through; cells walk among them.
- Changes: let the people pass before the rifles answer.
- Hook → 43: "Whatever walked out of the quarter today walked out past us." The cells Idit named
  are back in four houses with belts on the doors. **[kept]**

**43 · Jurf Nadi III — Rigged Streets**
- Story: the workshop razed, the square held, the charge chief (secondary).
- Changes: "The main lane is still a street."
- Hook → 44: the belts came from the workshop, and its crews used routes running north to the
  fence hamlet and the Kedem fence. **[text: new `aftermath`]**

**44 · Jurf Nadi IV — The Complex**
- Story: five routes to the Kedem fence down; the yard levelled.
- Changes: the second pause, told: a ceasefire, a strip, residents home "for as long as it held".
- Hook → 45: "for as long as it held." **[kept]** (approved, L-14)

**45 · Mina Sahil I — Held Ground** (build-up)
- Story: the ceasefire ends; the brigade goes back into Qasr Liwan by its harbour district; two
  quarters held, the firing line levelled.
- Changes: the order is to take ground and keep it. Shafts "dug in long before we came back."
- Hook → 46: "The city edge has nothing left in front of it, and it knows what comes next." **[kept]**

**46 · Mina Sahil II — The City Edge**
- Story: the ring road junction; residents walked over the Cut by the road the first winter's
  residents took.
- Changes: the Cut a second time. "It is the second time this war it has had to be."
- Hook → 47: behind the ring road is the harbour, mapped but for its mouth. **[text: optional
  `aftermath`]**; MS III's briefing carries it today.

**47 · Mina Sahil III — The Harbour**
- Story: the square held; the south quay levelled; the harbour mouth found (secondary).
- Changes: "there is no more of the city behind it to go into." The advance is over.
- Hook → 48: MS IV's dispatch: a ceasefire with an hour and a Line. **[kept]**. On the full run the
  harbour mouth Idit found is where the released walk from next.

**48 · Mina Sahil IV — The Line**
- Story: the hour; everything forward brought back; six of the eight come in; fire held.
- Changes: the war stops. Shai gives back the square and does not fire. Idit says the count.
- After: the closing exchange and the board, "still out" with a number on it. **[kept]**, with one
  catalogue change proposed in §6 (D-8).

---

## 6. Departures, for the lead to rule on

### From `storyline.md` canon

| # | departure | why |
|---|---|---|
| D-1 | **The through-line** (§1) becomes: *you begin counting the people outside a wire you could not open, and you end bringing your own back behind a line, with the count not at zero.* The old line ("…end choosing what not to destroy") stays true inside it | §1 predates Act IV and the taken as the spine |
| D-2 | **The act questions** (§1) become I *can you get them back?*, II *can you reach?*, III *can you cut a road without cutting its people?*, IV *can you give it back?* "Can you stop?" moves from Act III to the Line, where it is literal | §1 was written for three acts |
| D-3 | **FERRY's file opens in Act I** (DA III), before his name (WH I). §2.3 has him first told at WH I | Idit names the file before the face every time (SPADE at BS III, LANTERN at TM III); the road needs a seed before Act III |
| D-4 | **A cross-front link in Sur** (TM II: same stock as Deir Amun) | the fronts read as one war only if a player sees the link before Wadi Halam V says it |
| D-5 | **Sahim's last story beat is DA III**; he never appears again, in Act IV or in any term | §2.3 ends him at BS IV mechanically and is silent on the rest; this closes his thread and avoids R-3 |
| D-6 | **The Marj's adversary for 6–22 is his plan** ("he" in those briefings is the plan) | names what the shipped text already does; no new mechanic, no new villain |
| D-7 | **The ending owns the remainder on the board and never states it** | §2.1 says he "has never said the number aloud"; this keeps D9 and makes Idit's "I will say it" the last beat |
| D-8 | **`debrief.closing.3`** ("I have said it at every town since") is not literally true. Either amend it to the board ("I have kept it on the board at every town since, because you would not say it") or add an Idit count beat at each town's end. Recommend the amendment | a closing line must be true |
| D-9 | **Promotion lines carry the act-boundary cost** (Major line: the Marj's names stay on the board when the brigade goes north) | the transitions need the cost said where the act changes, and the line already shows there |
| D-10 | **About 12 new `aftermath` or `dispatch` fields** (BS III, QL IV, QL V tail, KR II, KR III, KR IV, BT II, UZ III, JN III, UZ I dispatch, QL I and JN I dispatch rewrites), all story voice, all on victory, all D9-safe | 10 of the 49 mission files author an `aftermath` and 14 a `dispatch` (counted on 9 Dec 2026; the README's "4 of 30" and "7 of 30" are stale); the town-to-town pull lives in these fields |
| D-11 | **Two continuity fixes:** DA I's "in a cell for a week" (KR I already used "a week"), and UZ IV's "Two towns, seven missions" (Sur is three towns and ten missions since Qarn Hadid) | facts that predate later towns |

### From the approved Long Ground arc

| # | departure | why |
|---|---|---|
| L-a | **The unnamed successor thread** (QL V → BT V → JN I → MS I → MS III → MS IV). LD-8 rules out a *named* Act IV villain; this is a recurring unseen job title ("whoever is writing the new plan") and is never found. If the lead reads it as a villain by another name, drop it: Act IV still stands on the count | Act IV otherwise has no adversary arc at all |
| L-b | **JN I's dispatch** (approved text) gains the reason to go back: the taken still out | "why go back" is said nowhere today |
| L-c | **An optional named Act IV adversary** is NOT proposed in the main line. If the lead wants one, it needs a screened personal name, a portrait and a `villains` entry for the return (G-17), and it is a departure from LD-8 | listed for completeness |

### Resemblance notes (for GH-2153)

| # | note |
|---|---|
| R-1 | **The road must not cross the Fence.** Tying Hallaq's road to Bir Tarsha V's truck-wide route, or to the Kharat Badlands, would make a neutral neighbour the conduit and tighten a cross-border-smuggling resemblance. This arc keeps the road's Marj end at Deir Amun's "road east" and never says where it ran before that. BT V's shipped "wide enough for a truck" is untouched and unlinked |
| R-2 | **Nothing from the road is ever placed at Qasr Liwan V's relief depot.** Linking supply to an aid compound adds an aid-diversion shape |
| R-3 | **Sahim never appears in the terms at the Line, the pause or any handover.** A prisoner in a release would move the ending towards a real event's shape |
| R-4 | **The remainder on the board.** Taken people still out when the firing stops is already in the data by arithmetic (ruling 6 named the spine's residual rhyme with a real aftermath). This arc makes the remainder the ending's last beat, which **adds emphasis to that rhyme**. It adds no event, term or mechanic, and the number is never said in static text. The lead should weigh it with the audit |
| R-5 | Sahim's questioning stays "answering questions at brigade". No method, place or result |

**New proper nouns:** none. FERRY, SPADE, LANTERN, the Cut, the Line, the Fence Road and every place
are existing canon. No new personal name.

---

## 7. Open decisions for the lead

The lead ruled all of these on 10 Dec 2026. The rulings, and O-7 to O-11, are in `README.md`'s
open-decisions table, which is the record.

| # | decision | recommendation, and the ruling |
|---|---|---|
| O-1 | Spine | **A, *The Count***, with B's road as its second thread. **Ruled by the lead, 10 Dec 2026: approved** |
| O-2 | The successor thread (L-a) | keep, unnamed, never found. **Ruled by the lead, 10 Dec 2026** |
| O-3 | The board's last number: let the full run's 11 (or 9 after G-MS3) echo First Light, said by the board only | yes; no static line says "the same" people. **Ruled by the lead, 10 Dec 2026** |
| O-4 | `debrief.closing.3` (D-8) | amend to the board; superseded in revision 2 by O-8, the line re-voiced to Shai (README item 31). **Ruled by the lead, 10 Dec 2026** |
| O-5 | FERRY opened at DA III (D-3) | yes. **Ruled by the lead, 10 Dec 2026** |
| O-6 | R-4, the remainder's emphasis, given GH-2153 | the lead's call; the fallback is to keep the board's line and drop D-7's framing, so the ending says the count only through "I have the count, and I will say it". **Ruled by the lead, 10 Dec 2026: keep.** The remainder stays the last beat, D-7 as written |

---

## Revision 2: the personal threads (9 Dec 2026)

The lead asked for a personal story for Shai and Idit, woven into the events. The prose and the
rulings are in `README.md`: items 22–33, "Who dies" (O-8, ruled 9 Dec 2026: Idit), R-6, R-7 and O-7 to O-11.
This is the placement record.

| thread | seed | turn | hook it lands on | field |
|---|---|---|---|---|
| Idit's mother among the taken | tutorial (Idit asked for the post by her village); First Light (the lane) | the pause: "My mother" | QL III | aftermath, new |
| her death | the second floor at KR III ("where are they from"); at KR IV the two are not from her lane | after the winter a brigade list says she did not live to the thaw; Idit leaves the number (ruled 12 Dec 2026, README item 45) | KR IV | aftermath, rewritten |
| the road becomes Idit's | KR IV → DA III, FERRY opened | WH III, no second look | WH V (file closed) | prose only |
| Shai's battalion | prologue (his own battalion's ground) | given at BT V | BT V | Major promotion line |
| the battalion lost | TM I (Gal calls its companies) | the harbour at the basin's mouth, one night | QH III → UZ I | QH III aftermath, UZ I dispatch |
| rebuild and refusals | UZ I (lent pieces); UZ II (dead ground; the number refused) | rifles, not tubes, on Adhal's crest | UZ IV | victory debrief |
| the third person, Gal Sela | every brigade-side `net` line, QL II to WH V | onto the board at JN I | JN I | prose only |
| Idit at home | JN IV, the ceasefire | goes to the lane; sleeps at the board | JN IV | aftermath, amended |
| Idit dies (O-8, ruled 9 Dec 2026) | "because that was where the board was" | the forward post is hit | MS I | dispatch, rewritten; speaker: structural |
| Shai says the number | KR IV: "Somebody has to say it, and you will not" | the closing exchange, re-voiced | After the Line | `CLOSING_SPEAKERS` and catalogue: structural |

The count's arithmetic is unchanged (32 to 9). Idit's mother is one of the nine, because Idit never
took her off the board.

## Revision 3: into the game (10 Dec 2026)

The lead's brief of 10 Dec moved the personal beats out of the prose and into game text. The exact
lines, with their character counts, are beside their passages in `README.md`; the rulings are items
34–40 there. This is the placement record. Every line is 240 characters or fewer, and none states
the board's figure (D9, S-1).

| thread | mission | field | was |
|---|---|---|---|
| Shai's offer, "Somebody has to say it, and you will not" | KR IV | aftermath, rewritten | prose |
| the battalion's roll: One, Two, Three | TM II | dispatch, new | prose |
| the battalion all up | TM III | `say` (net), new, on `the_yanshuf_comes_up` | none |
| a company by call sign | QH II | `say` (net), shipped line rewritten | none |
| the harbour; Shai and Gal at brigade | QH III | aftermath, rewritten to 240 | over-long |
| the roll with nobody answering | UZ I | dispatch, rewritten to 240 | over-long |
| the refusal of the old number | UZ II | aftermath, now required | prose, optional |
| Gal's reply to Idit's change | WH III | aftermath, new | prose |
| Gal's question: does this go on the board | EQ I | aftermath, new | none |
| the friction: the north road, "when the water goes down" | EQ III | aftermath, new | none |
| Gal counts the depot down Idit's way | WH V | `say` (net), new, on `the_second_engineer_team_comes_up` | prose |
| Gal's question at the board | JN I | `say` (gal), new, on `jn1_gather_south` | prose |
| the successor knows where the brigade stands | JN II | `say` (idit), new, on `jn2_residents_gather` | none |
| Gal marks the orchard Idit's way | JN II | `say` (gal), new, on `jn2_orchard_falls_back` | none |
| the workshop's page on the brigade | JN III | aftermath, rewritten | none |
| the lane, and the correction on the board | JN IV | aftermath, rewritten to 240 | over-long |
| Idit dies where the board stood every night | MS I | dispatch, rewritten to 240 | over-long |
| the frozen board | TM I, EQ I, WH IV | aftermaths, new | none |
| the goodbye: "Next leave" (option A; "Next weekend" until 12 Dec 2026, README item 46) | Working Up | aftermath, rewritten | "went home, and came back" |
| her last evening at home (revision 4) | Working Up | aftermath, rewritten again (236) | the goodbye alone |
| Shai warns the major and is told off (revision 4, R-8) | Working Up | `say` (shai), new, on `digger_at_the_camp` | "should have meant more than they did" |
| the major dead at the gate (revision 4) | First Light | dispatch, shipped line with one sentence added | none |
| the identity card found (revision 4) | BS III | aftermath, rewritten | none |
| the card put down at the pause (revision 4; Idit takes it, README item 48) | QL III | aftermath, rewritten | Shai's question |
| the lane, read in the same voice, not told (option A) | First Light | aftermath, new | prose |

Gal's own speaker id now starts at JN I instead of MS I: the same structural item, one id and one
portrait. The new-line count (README item 10, D-10) goes from 23 plus 3 optional to 36 plus 2
optional, and with first-mission option A (the lead's pick) to 37 plus 2. Revision 4 (the lead's comments of
11 Dec 2026, README items 41–44) takes it to 39 plus 2. Option A's exchange at the
wall ("Can I make the west?" / "Not and get back") and the coat stay prose under D9: a run can reach the west.
