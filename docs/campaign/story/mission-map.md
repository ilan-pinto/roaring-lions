# The mission map: The Count, mission by mission

**Status:** GH-2176 step 2, for the lead. Nothing in the game has changed: no mission file, locale file
or code is edited by this document. Step 3 (the mission text) does not start until the lead has read
this and ruled the decisions in "Decisions for the lead".

**Rulings so far.** Both were ruled by the lead on 14 Dec 2026. M-1: PR 2133 and PR 2137 land first.
M-2: the three changes that are more than text are approved. M-3: the smallest fix for each of the
five lines. Nothing in "Decisions for the lead" now blocks step 3; it waits for those two pull requests
to merge and for the lead to start it. M-4: the Wadi Halam I line goes on Idit's radio line, and the
Khan Rafid III aftermath goes in without the quote. M-5, M-6, M-7, M-9 and M-10: the defaults listed
after M-10 are confirmed. M-8 is the one decision still open; it waits for the lead in the naming
audit (GH-2153).

**Step 3** wrote the mission text from this map on 15 Dec 2026, in its own pull request, held for the
lead's copy. This document is left as the lead ruled it, so its "today" is dev on 14 Dec 2026. What
step 3 wrote, and where it differs from this map, is in the story file (`README.md`, Revision 5,
items 51 to 53). One count here is wrong: the re-voiced lines in Mina Sahil I to IV are 45, as the
corrections list says, not the 44 in "What is more than text".

This sets each of the 49 shipped missions against the beat it carries in the approved story
(`README.md`, beside this file) and says what changes in its text: the opening, the briefing beats, the
objective labels, the trigger labels, the radio lines and the closing. It also says whether any mission
should move, merge or be cut.

**How it was made.** Every string a mission can show was dumped from `data/missions/` on `dev` as it
stood on 14 Dec 2026, in story order. Each act's text was then read in full against the story. Three
things were checked for every mission: that each line the story tags `[shipped]` is really in the data
and in which field; that each new or rewritten line has a real home (the trigger exists, the field is
free, the length fits); and that no shipped sentence contradicts the story. Lengths were counted by a
script. Nothing was played, and no other-language file was read.

**How to read a mission's entry.** "Keep" means the shipped text stays as it is. "New" means the field
is empty today. "Rewrite" means the field has text today. A line the story wrote out in full is given
with its character count. "Conflicts found in step 2" are numbered points where shipped text, or an
approved new line, does not sit square with the story or with the data. Each one is the lead's call.

---

## The result in short

- **Order.** All 49 missions stay where they are. Nothing moves, merges or is cut. The story was
  written in campaign order and the mission names already match it one to one.
- **Eleven missions need no text change:** Beit Sahwan II and IV, Qasr Liwan II and V, Khan Rafid I,
  Deir Amun II, Bir Tarsha I and III, Qarn Hadid I, Wadi Halam II and Ein Qasab II. Bir Tarsha V
  changes only through the promotion line that follows it, and Mina Sahil III only by who speaks.
- **The story's own count holds: 39 lines plus 2 optional.** 27 are new and 12 are rewrites. By field: 19
  aftermaths (17 new, 2 rewritten), 6 dispatches (2 new, 4 rewritten), 9 radio lines (6 new, 3
  rewritten), 2 victory debriefs rewritten, 1 briefing sentence, 1 line whose field is not yet chosen
  (Wadi Halam I) and the Major promotion line. The two optional lines are
  the Beit Sahwan I debrief clause and the Mina Sahil II aftermath.
- **27 of the 39 are written out in the story and every count matches.** The other 12 are not: five
  have only the passage's hook sentence, and seven have no text at all. They are listed in M-4.
- **Six more text changes sit outside the 39,** all from rulings already in the story: two continuity
  fixes at Deir Amun I (item 11), two lines at the Line under ruling A-22 (item 47), and lines 3 and 4
  of the closing exchange (item 31).
- **45 lines change speaker and not text:** the 44 `idit` lines in Mina Sahil I to IV that are not
  reworded, and line 1 of the closing exchange. The story said "about 29"; the data has 45 `idit`
  lines there (11, 13, 11, 10), because wave lines and `say_on_fail` lines were left out of that
  figure. None of them names Idit or speaks of her past.
- **42 `net` lines ship, from Qasr Liwan II to Wadi Halam V, and all of them can be Gal Sela's as they
  stand.** There is none before Qasr Liwan II and none in Act IV, as the story says.
- **57 numbered points were found.** Most are small. They are sorted into the decisions below.
- **No shipped text states a board number** (32, 28, 27, 23, 21, 18 or 17), a rank or call sign that
  disagrees with the act, a weekend or a Sunday, a name for Idit's mother or for the successor, or a
  real-world person, place, faith, unit or operation.

---

## Decisions for the lead

They are in the order step 3 needs them. M-1 and M-2 blocked step 3 and are both ruled (see below).
The rest can be ruled one at a time, or left to be read with the step 3 copy.

### M-1 · Which text step 3 is written on

Two open pull requests reword mission text and are both held for the lead's copy: PR 2133 (GH-2075,
briefings in three beats) and PR 2137 (GH-2076 ruling 6, "the night the road was cut"), which lands
after it. Between them they rewrite most briefing sections, several objective and trigger labels, and
the First Light dispatch. The story's prose already follows PR 2137's wording in Beit Sahwan. Every
"keep" in this map is against `dev` as it stands, without them.

One real collision: the story's First Light dispatch (237 characters) is the shipped dispatch plus the
major's sentence. PR 2137 replaces the shipped dispatch with a different text, and the major's sentence
added to that text is 249, nine over. Today's dispatch also names Nadir Sahim at mission 1, where the
story has his name arrive at Beit Sahwan III; PR 2137's text does not name him.

Choices: (a) land PR 2133 and PR 2137 first, then write step 3 on top and refit the First Light
dispatch; (b) write step 3 on `dev` now and let those two rebase; (c) fold both into step 3's pull
request. **Recommended: (a).** The story was written with them in view, and step 3 then touches each
string once.

**Ruled by the lead, 14 Dec 2026: (a).** The lead typed "Land 2133, 2137 first". What follows from it:

- Step 3 is written on `dev` after both have merged, not before. Both are held for the lead's copy,
  so their merge is the lead's too. PR 2133 goes first; PR 2137 carries PR 2133's commits until then
  and must not merge ahead of it.
- As read on 14 Dec: PR 2133 has no failed check (25 passed, one run was cancelled) and no conflict
  with `dev`; its hold keeps it open. PR 2137's checks pass, but it conflicts with `dev` and needs
  `dev` merged into it once PR 2133 has landed. That is its own branch's work, not step 3's. Both
  last ran their checks on 8 and 9 Dec, so `dev` has moved under them since.
- Every "keep" in this map was read against `dev` without the two. When they have landed, step 3
  begins by reading each mission's text again and listing where a "keep" or a numbered point moved.
  At least one point closes on its own: PR 2137's description says it changes "first morning" to
  "first night" at Khan Rafid III (M-7, point 7). It also says it changes the Wadi Halam V
  aftermath, which this map reads as it stands on `dev`.
- The First Light dispatch is refitted on PR 2137's text. The major's sentence as approved makes it
  249 characters, nine over the limit, so the refit is new copy and comes to the lead with step 3.

### M-2 · Changes that are more than text

The issue says step 3 changes only text unless the lead approves a structural change in step 2. The
approved story needs these, so they are listed here to be approved or refused in so many words:

1. **Gal Sela's speaker id** (story item 30). `say.speaker` allows `shai`, `idit`, `net` and `enemy`.
   A fifth, `gal`, is needed for three new lines (Jurf Nadi I and II) and for the 44 re-voiced lines.
   It needs the schema's list, a `people` entry in `data/campaign/commander.json` and a portrait. The
   portrait is new art and waits for the lead's numbers. Until it exists her lines need a face, or none.
2. **The closing exchange** (story item 31). The speakers are a list in code
   (`CLOSING_SPEAKERS` in `packages/app/src/campaign-close.ts`), and the type allows only `idit` and
   `shai`. The list becomes Gal, Shai, Shai, Gal, and two catalogue strings change in every language.
3. **One timer at Jurf Nadi I.** Gal's new line is on `jn1_gather_south`, which fires at two seconds.
   So does `jn1_gather_north`, which already carries a line of Idit's. The game shows one radio line at
   a time, so one of the two would be hidden at once. The fix is one number in the mission file.
4. **Possibly one objective at Wadi Halam III** (see M-3, point 2).

Not checked in the running game: that the tutorial's end screen shows an `aftermath`. The field is
general, but no mission without a ledger contract has one today. Step 3 checks it before it relies on it.

**Ruled by the lead, 14 Dec 2026: points 1, 2 and 3 are approved.** The lead typed "Approve all
three". Point 4 was not part of the question; the M-3 ruling later closed it (no objective changes
at Wadi Halam III). What the approval covers, read from the code after the ruling:

- **Point 1 is more than the schema and the people list.** The radio bar resolves a speaker in code
  (`speakerPlate` and `speakerPortrait` in `packages/app/src/ui/hud-model.ts`), and the end screen
  does the same (`packages/app/src/ui/debrief.ts`). As written today, a speaker the code does not
  know is labelled ENEMY. So `gal` needs those lookups, `mission.schema.json`'s list,
  `commander.schema.json` and the `people` entry with her plate. That is a small code change with its
  tests, in the same pull request as her lines.
- **Her portrait is not approved here.** It is new art and waits for the lead's numbers. Until it
  exists the bar shows the empty hatch for her, as it does for any person with no portrait, and the
  end screen shows the brigade mark. Read from the code, not seen in the running game.
- **Point 2** changes `CLOSING_SPEAKERS` and its type, and the two catalogue strings.
- **Point 3** moves one `timer_s` at Jurf Nadi I. Which of the two triggers moves, and to what
  second, is chosen in step 3 and stated in its pull request. No wave, objective or count changes.
- Step 3 is therefore no longer text only. Its pull request says so and takes the reviewers that
  code and schema need. `pnpm playtest` covers the timer.

### M-3 · Approved lines a winning run can contradict

The story says every new line is true on every win (D9). Five are not quite, as written:

1. **Tel Marum I aftermath**, "The herders were off the valley floor by dark, and Idit logged every
   one of them." The map has three herders and the objective needs two. The prose is safe ("every
   herder who reached the muster ground"); the game line is not. Smallest fix: say what the prose says.
2. **Wadi Halam III aftermath**, Gal's "you would have asked for the second hide". It answers Idit's
   line on `mark_hides`, which is a secondary objective. On a win without it the player reads a reply
   to a line that was never said. Choices: accept it (on any run she asked for one hide and no second),
   or make `mark_hides` a primary, which is a data change.
3. **Umm Zeitoun I dispatch**, "Brigade lent Shai a drone, a jeep and a squad." The deploy screen for
   that mission shows a drone, a jeep, three rifle squads and an anti-tank team from the player's own
   roster, a carrier and a medic squad. The line lists less than the player is holding. Smallest fix:
   the line stops listing what was lent.
4. **Umm Zeitoun III aftermath** names Adhal on every win, but finding him is a secondary. Low: he is
   named in the next mission's objective whatever the run did.
5. **The tutorial `say`**, "That is the second digger this week". Read from the data, the camp digger
   fires before the clinic one, the reverse of the prose. The story already says to move the line to
   whichever comes second. But every enemy on the range is a digger crew, and by either trigger the
   player has met five. Smallest fix: drop the count. The matching label says "Enemy digging by the
   clinic" where the story's scene needs nobody to know what it was.

**Ruled by the lead, 14 Dec 2026: the smallest fix for each.** Asked "smallest fix for each, or one
at a time", the lead typed "Yes"; it is read as the first. The five fixes as they were put to the lead:

1. Tel Marum I aftermath: the line says what the prose says, every herder who reached the muster
   ground. New wording, to the lead with step 3.
2. Wadi Halam III aftermath: accepted as written. `mark_hides` stays a secondary, so M-2 point 4
   closes with no data change.
3. Umm Zeitoun I dispatch: the line stops listing what was lent. New wording, to the lead with step 3.
4. Umm Zeitoun III aftermath: left as approved.
5. The tutorial radio line: the count is dropped. New wording, to the lead with step 3.

The label "Enemy digging by the clinic" was not in the question and stays open (the tutorial's entry,
point 3).

### M-4 · Twelve counted lines the story has not written out

Step 3 drafts them and the lead reads them then. They are listed so nobody takes them for approved.

- **No text at all (7):** the Beit Sahwan I briefing sentence (the taken were walked into the town);
  the Qasr Liwan I dispatch (it cannot be an addition: the shipped text is 171 and the sentence is 98);
  the Deir Amun III debrief (FERRY opened; 66 characters free); the Bir Tarsha IV `say` on
  `drop_shafts`; the Tel Marum II `say` on `burn_the_ammo_point` (the stock is Deir Amun's); the Wadi
  Halam I line that joins Hallaq's name to FERRY; the Jurf Nadi I dispatch (the reason to go back; 27
  characters free).
- **Only the hook sentence (5):** the Qasr Liwan IV, Khan Rafid II, Khan Rafid III, Bir Tarsha II and
  Umm Zeitoun III aftermaths. Each hook fits as it is printed (104, 131, 193 or 228, 120 and 181).
- **Both optional lines** have no text either.

Two of these need a choice now. **Wadi Halam I:** no shipped Naharin text says FERRY, so until this
line exists a player who reads only the game cannot join Hallaq to the file opened at Deir Amun III.
Its home is either a briefing beat or the `say` on the `picture` objective (89 characters free).
**Khan Rafid III:** with the debrief's quote in front the aftermath is 228; without it, 193. The quote
repeats a shipped line that a better run makes false (M-6), so the shorter form is recommended.

**Ruled by the lead, 14 Dec 2026, Wadi Halam I: Idit's radio line.** The lead typed "Idit's radio
line". The line that joins Hallaq's name to FERRY is added to the `say` on the `picture` objective
("Identify four dispersal sites"). That objective is a primary, so the line is heard on every win. It
has 89 characters free after the shipped sentence (151 of 240). The wording is not written yet; step
3 drafts it and the lead reads it then.

**Ruled by the lead, 14 Dec 2026, Khan Rafid III: without the quote.** The lead typed "Without the
quote". The aftermath is the 193-character text: "Clearing the souk turned up a second floor in the
upper souk that nobody had been let onto, and two of the taken were held there. Idit asked where they
were from before she asked anything else." The shipped debrief line it would have repeated ("Six of
the eight into the ward") is not ruled here; it stays open under M-6.

### M-5 · What two approved rewrites drop

- **Jurf Nadi IV aftermath.** The rewrite loses "The brigade went back to a strip along the Kedem
  side". After it, no game text says the brigade pulled back, and the next dispatch speaks of "the
  forward post" with nothing to place it.
- **Mina Sahil I dispatch.** The rewrite loses the order of the day ("the brigade goes back into Qasr
  Liwan by its harbour district, Mina Sahil, and this time the order is to take ground and keep it").
  The story says the briefing carries that. It does not. After the rewrite no Act IV text names Qasr
  Liwan, and Mina Sahil survives only in the mission titles.

Smallest fix for both: one clause in the Mina Sahil I briefing's situation beat. That is a briefing
change the story did not count.

### M-6 · Shipped lines that state an outcome, and that the story leans on

These are in the game today. Each is true on the run the story tells and false on a better or a
thinner one:

- First Light, debrief: "Two came in." A win can bring in more; the closing exchange's nine leans on it.
- Khan Rafid I, debrief: "two still in the alley". Khan Rafid III, debrief: "Six of the eight… I will
  write the other two down."
- Bir Tarsha III, aftermath: "or four, and the Marj counted each of them", where the board writes three
  (story item 16).
- Beit Sahwan IV, aftermath: "with his hands empty", when the four are a secondary.
- Wadi Halam III, debrief: "one hide… Two of those we were asked for", when the hide is the secondary.
- Wadi Halam IV, debrief: "Twenty-three points. Eighteen… five". Not checked whether every win shows
  those numbers.
- The Colonel promotion line: "it is cut because you kept off the village". Not checked whether a run
  that goes through the village can still win.

**Recommended:** leave them, because the story tells the designed run, and do not let a new line repeat
one (Khan Rafid III, above).

### M-7 · Shipped text that disagrees with the approved story

Each is one phrase. The first is already ruled in the story (item 11).

1. Deir Amun I, debrief and `say`: Sahim "in a cell". The story has him "answering questions at brigade".
2. Bir Tarsha IV, briefing: "the battalion goes with them", one mission before Shai is given it.
   "The company" fits.
3. Umm Zeitoun IV, briefing: "never once his ground", after Umm Zeitoun III found it.
4. Qarn Hadid III, briefing: "Three families are in it". There are five, and three are asked for.
5. Mina Sahil IV, defeat debrief: "The terms asked three things of us". One of the three is the
   walk-in, which ruling A-22 says is not a term. The audit's list missed this line.
6. Mina Sahil II, `say`: "has been taken, and I have the number", for people who are not on the board
   (story item 19 left it open).
7. Khan Rafid III, `say`: shipped "since the first morning of the war"; the story quotes "the first
   night". One of the two changes.
8. Umm Zeitoun II and III: the observer on the stone knoll is killed in both on the full run. This may
   need more than copy.
9. Wadi Halam III, briefing: never mentions the herders, who are a primary objective.
10. Softer, all in new or re-voiced text: "the board" used two ways at Ein Qasab I; "the yard" at Ein
    Qasab III can be read as the wrong yard; a fail-only "Nine did not come in at First Light" at Wadi
    Halam IV, before the ending's nine; Gal pricing a look at Mina Sahil I, two missions before the
    story has her do it; "I have the count" on a fail line at Mina Sahil III, one mission before she
    says it for the first time; and Gal's promise at Wadi Halam V to strike off each structure, which
    no later line keeps.
11. Three places carry a "nine" besides the ending's: Tel Marum I's dispatch (story item 18), Beit
    Sahwan IV's "Nine at the collection point", and the Wadi Halam IV fail line above.

### M-8 · Audit finding A-21, not yet ruled

The naming audit (GH-2153) marked "The evacuation order is in force" and "have been told to cross the
Cut" as wording that should change. The story has no ruling on it and its own passages keep the words.
It touches Jurf Nadi I and II and Mina Sahil II.

### M-9 · Seen in passing, not story matters

Recommended for a separate issue, not for step 3: Tel Marum I's debrief says "Four positions" for
three and a tube; Tel Marum III's label and line say "three families" where the objective completes at
two; a Qarn Hadid I label says "Mortar tube falls back to the square" while its own line has it driving
for the high gate; Qasr Liwan III's briefing gives the pause four minutes and a label six; and the
shipped text says "families" where the story's prose says "people", across the Marj and Sur.

**Corrected on 14 Dec 2026, after the ruling.** The Qasr Liwan III point is withdrawn. Read again in
the data, it is not a mismatch: the pause ends at four minutes (`the_pause_ends`, 240 seconds) and the
objective is to hold the forward ground for six (`hold_the_forward_ground`, 360 seconds), which is two
minutes past the end of the pause, as the briefing says. So four points go to the separate issue, not
five. The issue is GH-2230.

### M-10 · Corrections to the story file itself

Step 2 found these in `README.md`. They are quotes and counts, not rulings, and this pull request does
not edit that file:

- Khan Rafid III quotes "the first night of the war"; the game says "first morning" (M-7, point 7).
- Umm Zeitoun I quotes "the people at the wells" and "on this front"; the game says "the families"
  and "of this front".
- The Umm Zeitoun I dispatch and the Jurf Nadi III aftermath are called "rewritten". Both fields are
  empty today, so both are new.
- "About 29 lines are re-voiced" is 45. "About 40" `net` lines is 42.
- Passage 45 says the Mina Sahil I briefing carries the dropped order of the day. It does not (M-5).
- The Beit Sahwan I sentence is tagged "drafted in ruling 6". No such sentence is on `dev` or in PR 2137.
- Item 10 says every counted line is written out beside its passage. Twelve are not (M-4).
- Item 19's list of people walked off a map leaves out Beit Sahwan IV, where three of fifteen are left.

### M-5 to M-10 as ruled: the defaults, confirmed by the lead

**Ruled by the lead, 14 Dec 2026.** The list below was first written as working defaults, because
"go with your recommandations" had reached the session as a hook message and not as the lead's typed
words. It was then put to the lead as a list, and the lead typed "Confirm the defaults". So M-5, M-6,
M-7, M-9 and M-10 are ruled as written here. M-8 had no default and is still open. Every new wording
these produce comes to the lead in step 3's pull request, which is held for the lead's copy.

- **M-5:** add one clause to the Mina Sahil I briefing's situation beat, saying that the brigade comes
  off the strip along the Kedem side and goes back into Qasr Liwan by its harbour district. Both
  approved rewrites stay as approved.
- **M-6:** leave all eight shipped lines as they are. No new line repeats one.
- **M-7:**
  1. Deir Amun I: "in a cell" becomes "answering questions at brigade", in both places (already ruled,
     story item 11).
  2. Bir Tarsha IV briefing: "the battalion" becomes "the company".
  3. Umm Zeitoun IV briefing: "never once his ground" is reworded so that it no longer denies what
     Umm Zeitoun III found.
  4. Qarn Hadid III briefing: the sentence says five families are in it and three are asked for.
  5. Mina Sahil IV defeat debrief: "The terms asked three things of us" is reworded under ruling A-22,
     as the mission's other two lines are.
  6. Mina Sahil II, "has been taken, and I have the number": left as shipped. The story left it open,
     and there is no recommendation to follow.
  7. Khan Rafid III: "first morning" becomes "first night". PR 2137 already does this.
  8. Umm Zeitoun II and III, the observer killed twice: a wording fix only, so that the second is not
     the same man. No trigger, unit or objective changes. If wording cannot carry it, it comes back to
     the lead as a question and is not changed.
  9. Wadi Halam III briefing: one sentence names the herders, if PR 2133's text still leaves them out.
  10. The softer points: fixed where the line is new; left where the line is shipped and only its
      speaker changes.
  11. The three other "nine"s: left as shipped.
- **M-8:** no default. Finding A-21 belongs to the naming audit (GH-2153) and waits for the lead's
  ruling there. Step 3 keeps the shipped words at Jurf Nadi I and II and Mina Sahil II until then.
- **M-9:** not in step 3. One separate issue lists the mismatches: four, after the Qasr Liwan III
  point was withdrawn (see M-9).
- **M-10:** the story file's quotes and counts are corrected in step 3's pull request, as corrections
  and not as new rulings. The Gal Sela hedge sentence in its naming notes is closed in the same edit,
  on the lead's "Gal Sela is approved by me." of 13 Dec.

---

## The 49 missions at a glance

"Open points" is the number of numbered points in that mission's entry below.

| No. | Mission | What changes in its text | Open points |
|---|---|---|---|
| 0 | Working Up | new `say`; new aftermath | 3 |
| 1 | Beit Sahwan — First Light | dispatch rewritten; new aftermath | 2 |
| 2 | Beit Sahwan I | one briefing sentence (not written); optional debrief clause | 0 |
| 3 | Beit Sahwan II | none | 0 |
| 4 | Beit Sahwan III | new aftermath | 0 |
| 5 | Beit Sahwan IV | none | 3 |
| 6 | Qasr Liwan I | dispatch rewritten (not written) | 0 |
| 7 | Qasr Liwan II | none | 0 |
| 8 | Qasr Liwan III | aftermath rewritten | 0 |
| 9 | Qasr Liwan IV | new aftermath (hook) | 0 |
| 10 | Qasr Liwan V | none | 0 |
| 11 | Khan Rafid I | none | 2 |
| 12 | Khan Rafid II | new aftermath (hook) | 1 |
| 13 | Khan Rafid III | new aftermath (hook) | 2 |
| 14 | Khan Rafid IV | new aftermath | 0 |
| 15 | Deir Amun I | two continuity fixes (item 11) | 2 |
| 16 | Deir Amun II | none | 0 |
| 17 | Deir Amun III | debrief rewritten (not written) | 0 |
| 18 | Bir Tarsha I | none | 0 |
| 19 | Bir Tarsha II | new aftermath (hook) | 0 |
| 20 | Bir Tarsha III | none | 1 |
| 21 | Bir Tarsha IV | one `say` rewritten (not written) | 1 |
| 22 | Bir Tarsha V | none; the Major promotion line is rewritten | 0 |
| 23 | Tel Marum I | new aftermath | 3 |
| 24 | Tel Marum II | new dispatch; one `say` rewritten (not written) | 1 |
| 25 | Tel Marum III | new `net` line | 1 |
| 26 | Qarn Hadid I | none | 2 |
| 27 | Qarn Hadid II | one `net` line rewritten | 0 |
| 28 | Qarn Hadid III | new aftermath | 2 |
| 29 | Umm Zeitoun I | new dispatch | 3 |
| 30 | Umm Zeitoun II | new aftermath | 2 |
| 31 | Umm Zeitoun III | new aftermath (hook) | 2 |
| 32 | Umm Zeitoun IV | debrief rewritten | 2 |
| 33 | Wadi Halam I | one line joining Hallaq to FERRY (not written, field open) | 1 |
| 34 | Wadi Halam II | none | 0 |
| 35 | Wadi Halam III | new aftermath | 3 |
| 36 | Ein Qasab I | new aftermath | 1 |
| 37 | Ein Qasab II | none | 0 |
| 38 | Ein Qasab III | new aftermath | 1 |
| 39 | Wadi Halam IV | new aftermath | 2 |
| 40 | Wadi Halam V | new `net` line | 2 |
| 41 | Jurf Nadi I | dispatch rewritten (not written); new line for Gal | 2 |
| 42 | Jurf Nadi II | two new lines, one Idit's and one Gal's | 1 |
| 43 | Jurf Nadi III | new aftermath | 0 |
| 44 | Jurf Nadi IV | aftermath rewritten | 1 |
| 45 | Mina Sahil I | dispatch rewritten; 11 lines change speaker | 3 |
| 46 | Mina Sahil II | optional aftermath (not written); 13 lines change speaker | 3 |
| 47 | Mina Sahil III | none; 11 lines change speaker | 1 |
| 48 | Mina Sahil IV | one briefing sentence and one `say` under A-22; 10 lines change speaker | 1 |

---

## Text outside the mission files

**Promotion lines** (`data/campaign/commander.json`, mirrored in the English locale file).

- **Major**, after Bir Tarsha V, speaker `idit`. Today: "Third star. Nobody said promotion — they
  handed him a wider map and a longer list of towns." (91). Rewritten, exact from the story: "Third
  star. Nobody said promotion — they handed him a wider map and a battalion he already knew by voice,
  and he told its company commanders to bring him anything they heard at night. The Marj's names
  stayed on the board." (221).
- **Lieutenant Colonel**, after Umm Zeitoun IV, speaker `idit`: "Fourth star. The north has not been
  shelled in two days and he has not mentioned it once." Keep. It still reads true after the
  battalion's loss, with one caution: in the rewritten Umm Zeitoun IV debrief he does answer once
  about the battalion, when she asks. The line is true of the battalion only in that he never raises
  it himself.
- **Colonel**, after Wadi Halam V, speaker `shai`: "Five. They are giving me the brigade because the
  corridor is cut, and it is cut because you kept off the village." Keep, subject to M-6.

**The closing exchange** (`CLOSING_SPEAKERS` in `packages/app/src/campaign-close.ts`; the text is
`debrief.closing.1` to `.4` in the English catalogue, and in every other language's).

| Line | Speaker today | Text today | After (story item 31) |
|---|---|---|---|
| 1 | idit | "That was the last question on the board. Three fronts, and nothing left on the wall to read." | Gal, text unchanged |
| 2 | shai | "Leave it up one more morning. I want to look at what is still standing on it." | Shai, text unchanged |
| 3 | idit | "Nine did not come in at First Light. I have said it at every town since, because you would not." | Shai: "Nine did not come in at First Light. She said it at every town since, because I would not." (90) |
| 4 | shai | "Say it once more. Then take it down." | Gal: "Then say it once more, sir. I will take it down." (48) |

The shipped lines match what the story says they were.

**Other languages.** `data/locales/en/missions.json` is generated from the mission files, and step 3
regenerates it in the same commit (`pnpm locales:en -- --write`). The German, Spanish, French and
Russian files each cover 41 missions: none of them has the eight Act IV missions. Every line step 3
changes goes stale in those four files, by their source hashes, and every new line needs a translation.
None of them was read for this map.

---

## What was not verified

- Nothing was played. Trigger order in the tutorial, the two radio lines at Jurf Nadi I, and whether a
  better run can make a static line false were all read from the data.
- Map facts behind two new lines: that the lane north of the Jurf Nadi II crossing has exactly two
  houses, and that the Jurf Nadi I cells look onto the brigade's old positions.
- The rating arithmetic behind Wadi Halam IV's "Twenty-three points", and whether a Wadi Halam V run
  through the village can win.
- Whether the tutorial's end screen shows an aftermath, and whose face the deploy screen shows beside a
  briefing in Mina Sahil I to IV.
- Weapon and vehicle names in shipped text were not screened. The naming rule lists people, faith,
  place, person, unit insignia and operation name, and not equipment.
- Two prose details differ from the data and need no game text: Beit Sahwan IV is a dusk map and the
  passage says "that morning"; and the four at the shaft head are among the fifteen there.

---

# The missions

## Prologue and Act I · The Marj: Beit Sahwan (0 to 5)

### 0 · Working Up (`beit_sahwan_0_tutorial`)

**Beat.** The last week before the war: Shai is lent a corner of the training area, hears digging, tells the major and is told off. Idit goes home on her last leave. Hook: next week none of it is a demonstration.

- **Opening** (briefing's first beat, no dispatch): keep.
- **Briefing beats:** keep. PR 2137 (open, held) rewrites all three sections; the story's prose follows that wording ("people by the clinic waiting to be brought in").
- **Objective labels:** keep. (2 labels.)
- **Trigger labels:** keep, but see conflict 3. (7 labels, longest 27.)
- **`say` lines:** new on `digger_at_the_camp` (speaker `shai`; the trigger exists and has no `say` today): "That is the second digger this week, and at night I hear it under the hut. I told the major. He told me to train my company." (124). See conflicts 1 and 2 before placing it.
- **Closing** (debrief victory, aftermath): debrief victory keep ("That is everything the battalion will hand you. Next week none of it is a demonstration.", `shai`, checked). Aftermath new, none today: "On her last leave Idit went home. "You asked for that post," her mother said. "It has the map board." "It has a road home." On the last morning, before light, she walked Idit to the lane. "Next leave," Idit said. They did not speak again." (238).
- **Conflicts found in step 2:**
  1. Trigger order. The story has the clinic digger first and the camp digger "two days later". The tutorial's guided steps run the other way: `rally_point` sends the player to the `muster` marker, which is inside `z_muster` and fires `digger_at_the_camp`; the clinic diggers (`contact_by_the_clinic`, on `z_refuge`) come later, with `bring_them_in`. So the camp digger is normally the first. The story already gives the fix: move the line to whichever comes second, here `contact_by_the_clinic`. The prose order (clinic, then camp) then disagrees with the game. The lead's call whether the prose is touched.
  2. "the second digger this week". Every enemy on the range is a `digger_crew` unit, shown as "Digger Crew": one on `contact_east`, four on `contacts_ahead`, two at the clinic, one at the camp. By either digging trigger the player has already met five. Smallest fix: drop the count ("Somebody is digging again, and at night I hear it under the hut. ..."). The lead's call.
  3. Label "Enemy digging by the clinic" (`contact_by_the_clinic`). The story says "somebody was seen digging by the clinic", and the major's dismissal depends on nobody knowing what it was. Proposed: "Someone digging by the clinic" (29), to match "Someone digging by the camp". PR 2137 keeps "Enemy" ("Enemy seen digging by the clinic"). The lead's call.
- **Order:** stays.

### 1 · Beit Sahwan — First Light (`beit_sahwan_breach`)

**Beat.** The digging comes up in one night, the major dies at the gate, and a captain holds the yard while Idit reads the corners, one of them her mother's lane. Two come in. Hook: thirty-two were walked into the town the road is named for.

- **Opening** (dispatch): rewrite. "Beit Sahwan, before dawn. Nadir Sahim spent four years digging under the Marj and one morning spending it: every approach at once, four villages outside the wire. The major died at the gate. The senior officer still inside was a captain." (237; today 219). New: the major's sentence. See conflict 1.
- **Briefing beats:** keep. PR 2137 rewrites all three sections.
- **Objective labels:** keep. (2 labels.)
- **Trigger labels:** keep. (4 labels; `the_ring_closes` has none.) PR 2137 rewrites all four.
- **`say` lines:** keep. Checked as shipped: the west corner line (`they_come_for_the_west_families`, `idit`) and "not walking back empty" (`the_ring_closes`, `idit`).
- **Closing** (debrief victory, aftermath): debrief victory keep ("Eleven were outside the wire at first light. Two came in.", `idit`). Aftermath new, none today: "One of the corners was the lane to her mother's village. Idit read it in its turn, in the same voice as the others, and she did not tell Shai whose lane it was." (160). True on every win: the west corner moves on a timer at 150 s.
- **Conflicts found in step 2:**
  1. Dispatch base. PR 2137 (open, held behind PR 2133) replaces this dispatch with a different text: "The Beit Sahwan road, the night it was cut. Four years of digging under the Marj came up in one night, under the road and all round the post that kept it open. The senior officer still inside at first light was a captain." (221). The story's approved rewrite is built on today's text. They cannot both land, and the major's sentence does not fit the PR's text unchanged (249). Also, today's text names Nadir Sahim at mission 1, while the story has the name arrive at Beit Sahwan III; the PR's text does not name him. The lead's call which base step 3 writes on.
  2. Debrief victory "Two came in." is static, and a winning run can bring in more: the objective needs two of eleven, and the north-east group alone is three. The story's count (two of eleven, nine left outside) and the closing exchange lean on it. The objective says "two families", the debrief counts people. D9 exposure on a shipped line; the lead's call. No fix proposed.
- **Order:** stays.

### 2 · Beit Sahwan I — Recon (`beit_sahwan_1_recon`)

**Beat.** The first picture of the town: six positions and an anti-tank pair, all put there by one hand. Hook: the hand that drew the board is digging its way out of town.

- **Opening** (briefing situation, no dispatch): amend. New: one sentence saying the taken were walked into Beit Sahwan. The story gives no exact text; `arc.md` has only "the people taken from the villages were walked into it". Step 3 writes it; the copy is the lead's. Story item 19 adds an option: say the board's scope once here.
- **Briefing beats:** otherwise keep. PR 2137 rewrites all four sections, and its situation does not carry the new sentence either.
- **Objective labels:** keep. (3 labels.)
- **Trigger labels:** keep. (1 label.)
- **`say` lines:** keep. Checked: "Six positions ... a fire plan, not a picket line." (`picture`, `idit`); the technicals hunting the drone (`hunt_the_scouts`, `idit`).
- **Closing** (debrief victory, aftermath): debrief victory keep; optional: one added clause saying one hand drew every mark. No exact text in the story. Today: "That is the district on a board for the first time. Everything after this is us choosing where to go into it." No aftermath, none proposed.
- **Conflicts found in step 2:** none.
- **Order:** stays.

### 3 · Beit Sahwan II — Foothold (`beit_sahwan_2_foothold`)

**Beat.** A crew is cutting a shaft out of town; Shai holds the crest while the engineers bring it down. Hook: somebody chose to spend a night's men for a day on a shaft.

- **Opening** (briefing situation, no dispatch): keep.
- **Briefing beats:** keep. PR 2137 rewrites all four sections; the story's opening sentence is the PR's situation.
- **Objective labels:** keep. (2 labels.)
- **Trigger labels:** keep. (2 labels.)
- **`say` lines:** keep. Checked: "a taxi, not a gun truck" (`flank_delivery_rolls`, `idit`); "That is one route they will not have back this year." (`collapse_tunnel`, `shai`).
- **Closing** (debrief victory, aftermath): keep. "They spent a night's men on a line they did not want, to buy a day on a shaft they did." (`idit`, checked). The second half of the hook ("Somebody had chosen that trade...") is prose only.
- **Conflicts found in step 2:** none.
- **Order:** stays.

### 4 · Beit Sahwan III — Clearance (`beit_sahwan_3_clearance`)

**Beat.** The fire plan has a name, SPADE; Shai takes the town centre and leaves the clinic block standing. He finds an identity card with Idit's family name and keeps it. Hook: Sahim has gone to the shaft head with four of the taken.

- **Opening** (briefing situation, no dispatch): keep.
- **Briefing beats:** keep. PR 2137 rewrites all four sections; the story's opening follows the PR's situation.
- **Objective labels:** keep. (3 labels.)
- **Trigger labels:** keep. (1 label, 39.)
- **`say` lines:** keep. Checked: the convoy can move (`kill_atgm`, `idit`); "Nobody goes into the southern block for any reason." (`take_town`, `shai`); the southern reserve (`reserve_counterattack`, `idit`).
- **Closing** (debrief victory, aftermath): debrief victory keep ("The town is ours and the block is still standing. Both of those were the objective.", `shai`, checked). Aftermath new, none today: "Sahim was not in the clinic block any more. He had gone to the shaft head on the quarry floor, with four of the taken. On a floor in the town centre Shai found an identity card from the village by the post. He knew the name. He kept it." (236). True on every win: `take_town` is primary.
- **Conflicts found in step 2:** none.
- **Order:** stays.

### 5 · Beit Sahwan IV — Subterranean (`beit_sahwan_4_subterranean`)

**Beat.** People first, then the ground, then every route: the four come out from the shaft head, the board moves to twenty-eight, and Sahim is taken alive. Hook: the perimeter is ours, the enclave is not, and his file points to one house in Qasr Liwan.

- **Opening** (briefing situation, no dispatch): keep.
- **Briefing beats:** keep. PR 2137 rewrites all four sections.
- **Objective labels:** keep. (7 labels.) PR 2137 rewrites three.
- **Trigger labels:** keep. (4 labels, longest 41.) PR 2137 rewrites all four.
- **`say` lines:** keep. Checked: "He keeps his diggers close to the work, which is how we found him." (`read_the_ground`); "All four." (`bring_back_the_four`); "standing on the wrong side of it" (`take_the_shaft_head`); all `idit`.
- **Closing** (debrief victory, aftermath): keep both. Aftermath (202) carries "Brigade took the file and said nothing else about it. The perimeter is ours. The enclave is not." (checked). The "new" in the story's tag is Qasr Liwan I's dispatch (mission 6).
- **Conflicts found in step 2:**
  1. A third "nine". The primary asks for nine at the collection point, and Idit says "Nine at the collection point." The story's ending wants its nine to stand alone, and item 18 flags the same thing at Tel Marum I. No shipped line here points at the board. Proposed: keep, as item 18 does. The lead's call.
  2. People left at the clock. The briefing says anyone still in the streets "is taken", and `the_streets_are_cleared` says they have "been moved across his line". On the story's run twelve of fifteen come out, so three are left. Item 19 says people walked off a map later are never on the board, but its list does not name this mission. No text change; item 19's list should add Beit Sahwan IV.
  3. Aftermath "came up out of the last one with his hands empty". `bring_back_the_four` is a secondary, so on a primaries-only win the four are still held when this plays. If "hands empty" is read as "without the four", it states an outcome that run did not have (D9). Low; the lead's call.
- **Order:** stays.

---

## Act I · The Marj: Qasr Liwan and Khan Rafid (6 to 14)

### 6 · Qasr Liwan I — One House (`qasr_liwan_1_recon`)

**Beat.** The first page of Sahim's file points to one walled house, and one of the taken is walked out of it before the street wakes: the board's first move by stealth (27). The hook is the sandbag post at the coast junction and the ring that will close on that corner.

- **Opening** (dispatch): rewrite, text not yet written. The story counts a rewritten QL I dispatch (item 10) and tags it on passage 5's hook, but gives only the sentence it must carry: "In Sahim's file was the first page anyone could act on, and it pointed to one house in Qasr Liwan." (98). The shipped dispatch is 171 characters, so the sentence cannot be appended (270); step 3 drafts a rewrite inside 240 that says the lead came out of the file, the paper and not the questioning. The lead approves that text.
- **Briefing beats:** keep. (One block, no sections.)
- **Objective labels:** keep. (4 labels: 3 primary, 1 secondary.)
- **Trigger labels:** keep. (2 labels, longest 38.)
- **`say` lines:** keep. No `net` line here, which is right: Gal is first heard at QL II.
- **Closing** (debrief victory, aftermath): keep. No aftermath today and the story asks for none.
- **Conflicts found in step 2:** none. The dispatch's "taken at its shaft head" is safe: BS IV's `take_the_shaft_head` is a primary.
- **Order:** stays.

`[shipped]` claims checked: "Nobody had come back out of this city before tonight, and nobody gave us this one" is the debrief victory (idit). "It will still be there when we come back for that corner" is the `say` on `find_the_seam_post`, which is a secondary, so that half of the hook plays only on a run that finds the post; QL II's dispatch carries the ring on every run.

### 7 · Qasr Liwan II — The Ring (`qasr_liwan_2_foothold`)

**Beat.** The ring shuts at the seam, the Cut opens, and the first people through the checkpoint are the people who live behind it. Gal Sela is heard for the first time. The hook: everything after this crosses that road, and the next to cross it are four of the taken.

- **Opening** (dispatch): keep.
- **Briefing beats:** keep. (One block, no sections.)
- **Objective labels:** keep. (4 labels: 3 primary, 1 secondary.)
- **Trigger labels:** keep. (3 labels, longest 46.)
- **`say` lines:** keep. Two `net` lines, both sayable by Gal unchanged.
- **Closing** (debrief victory, aftermath): keep. No aftermath today and the story asks for none.
- **Conflicts found in step 2:** none.
- **Order:** stays.

`[shipped]` claims checked: the dispatch (the Cut named before it has a checkpoint), "The Cut is ours. From here on it does not get given back" (`say` on `hold_the_cut`, shai), "Everything after this crosses that road" (debrief victory, idit). The line the story quotes as Gal's first, "Coast road junction held. Supply is running along the Cut", is the `say` on `take_the_coast_road`, a secondary. The `net` line every run hears is on the trigger `the_lanes_move_on_the_checkpoint` ("Two moving south out of the lanes onto the checkpoint").

### 8 · Qasr Liwan III — The Pause (`qasr_liwan_3_buildup`)

**Beat.** A pause is kept and four of the taken walk back across the Cut because nothing is fired (23). That night Shai puts the identity card on the table and Idit says "My mother". The hook is the clinic yard.

- **Opening** (dispatch): keep.
- **Briefing beats:** keep. (One block, no sections.)
- **Objective labels:** keep. (5 labels: 3 primary, 2 secondary.)
- **Trigger labels:** keep. (4 labels, longest 42.)
- **`say` lines:** keep. Two `net` lines, both on objectives, both sayable by Gal unchanged.
- **Closing** (debrief victory, aftermath): debrief keep. Aftermath rewrite, exact text from the story (240): "\"That is the whole of what the pause bought.\" Idit searched four faces at the Cut. That night Shai put the card he kept on the table. She looked at it for a while. \"My mother,\" she said, and went back to the board. The clinic yard was next." Today's aftermath is 117 characters; the rewrite drops "Four walked back across the Cut" and "the brigade did not ask it for more". The debrief still says "Four back across the Cut".
- **Conflicts found in step 2:** none. D9 holds: `bring_four_across` is a primary with a count of four, so "four faces" is true on every win.
- **Order:** stays.

`[shipped]` claims checked: every quoted phrase in the passage is in the briefing or the trigger `say` lines. One note, no change proposed: after the rewrite the quoted sentence "That is the whole of what the pause bought" exists nowhere else in the game, so the quote marks have no speaker. The lead approved the text as it stands.

### 9 · Qasr Liwan IV — The Clinic Yard (`qasr_liwan_4_clearance`)

**Beat.** The shaft in the clinic yard comes down, the clinic stands and five people walk out. The hook: the shaft was the mouth of something older, routes under the shore quarter running toward the Cut.

- **Opening** (briefing's first beat, no dispatch): keep. The QL III aftermath now names the yard.
- **Briefing beats:** keep. (One block, no sections.)
- **Objective labels:** keep. (5 labels: 4 primary, 1 secondary.)
- **Trigger labels:** keep. (2 labels, longest 40.)
- **`say` lines:** keep. One `net` line, sayable by Gal unchanged.
- **Closing** (debrief victory, aftermath): debrief keep. Aftermath new, there is none today. The story gives the line as its hook and does not mark it exact (104): "The shaft had been the mouth of something older: routes under the shore quarter, running toward the Cut." Step 3 confirms the wording.
- **Conflicts found in step 2:** none. D9 holds: `bring_the_shaft_down` is a primary. The line says nothing of what lay under the clinic itself.
- **Order:** stays.

`[shipped]` claims checked: "That is the job, both halves" (`say` on `bring_the_shaft_down`, shai) and "The yard had a hole in it, and now it is a yard" (debrief victory, idit). The yard commander's death is a secondary and is told only in the prose.

### 10 · Qasr Liwan V — The Pumps (`qasr_liwan_5_subterranean`)

**Beat.** The shallow routes flood and the deep ones come down by hand. The grid chief ran to a plan drawn before the war, and a crew digging toward the Cut is on no plan Idit has: the successor's first trace. The hook: the town Sahim built up the coast road is still holding.

- **Opening** (briefing's first beat, no dispatch): keep. The new QL IV aftermath leads in.
- **Briefing beats:** keep. (One block, no sections.)
- **Objective labels:** keep. (5 labels: 3 primary, 2 secondary.)
- **Trigger labels:** keep. (No triggers.)
- **`say` lines:** keep. No `net` line.
- **Closing** (debrief victory, aftermath): keep both. The shipped aftermath (179) stays; the hook is carried by KR I's dispatch.
- **Conflicts found in step 2:** none.
- **Order:** stays.

`[shipped]` claims checked: "He was running that grid to a plan drawn before the war" (`say` on `the_grid_chief`), "He is not on any plan I have; he is making one" (`say` on `find_the_deep_crew`), the debrief victory (shai), and the hook's words in KR I's dispatch. Both plan lines are on secondaries, so a primaries-only run does not hear the successor's first trace. The story already treats it as a seed and not a hook.

### 11 · Khan Rafid I — House Numbers (`khan_rafid_1_recon`)

**Beat.** The town Sahim chose is still holding to a plan nobody is writing. Two people reach the ward and two are walked off the alley while the drone is elsewhere. The hook: the next order is to hold the ward.

- **Opening** (dispatch): keep. It already has Sahim "at brigade a week, answering questions".
- **Briefing beats:** keep. (4 sections.)
- **Objective labels:** keep. (6 labels: 2 primary, 4 secondary.)
- **Trigger labels:** keep. (2 labels, longest 37; the third trigger is a `remove` and has none.)
- **`say` lines:** keep. One `net` line, sayable by Gal unchanged.
- **Closing** (debrief victory, aftermath): keep. No aftermath today and the story asks for none.
- **Conflicts found in step 2:**
  1. Debrief victory (shai), "Two into the ward and two still in the alley": a D9 exposure in shipped text. The map has four people, the objective needs two inside 240 seconds, and the briefing says the jeep and the Eitan carry two each, so a run that brings three or four in makes the line false. The story tells the run where two come in. Whether such a run can happen needs a play check. The lead's call.
  2. Objective label `get_two_in`, "Get two families into the ward": the briefing says "Four people" and "two of them", and the story says people. The same split is in KR II (label "four families", briefing "Six people") and KR III (label and briefing "families", story "people"). It does not contradict the story. The lead's call whether step 3 aligns the noun.
- **Order:** stays.

`[shipped]` claims checked: the dispatch, "He is holding a town to a plan nobody is still writing" (`say` on `find_the_block_commander`, a secondary), the alley found empty (`say` on the `remove` trigger `they_move_the_families_off`), and the debrief victory.

### 12 · Khan Rafid II — The Ward (`khan_rafid_2_foothold`)

**Beat.** The ward is held and four are brought inside its wall; the enemy walks into the one place the brigade's guns cost it. The hook: that night the block commander moves into the civic hall, the one building nothing of the brigade's will touch.

- **Opening** (briefing's first beat, no dispatch): keep.
- **Briefing beats:** keep. (4 sections.)
- **Objective labels:** keep. (4 labels: 2 primary, 2 secondary.)
- **Trigger labels:** keep. (3 labels, longest 31.)
- **`say` lines:** keep. Three `net` lines, all sayable by Gal unchanged.
- **Closing** (debrief victory, aftermath): debrief keep. Aftermath new, there is none today. The story gives the line as its hook and does not mark it exact (131): "That night the block commander moved into the civic hall, the one building in Khan Rafid that nothing of the brigade's would touch." Step 3 confirms the wording.
- **Conflicts found in step 2:**
  1. Continuity the new aftermath points at. KR II ends with the ward held ("Ward held, four minutes"). KR III's shipped briefing puts the block commander "inside the civic hall in the ward", the same ward the families are brought into. The new line says he moved into the hall that night and does not say the hall is in the ward. Also, the block commander is on the KR II map (tag `kr_hvt_ward`, in the group that pushes at the ward) and can be killed there, though no KR II text names him. KR III's shipped briefing already assumes he is alive, so the new line adds no exposure. The lead's call; no change proposed.
- **Order:** stays.

`[shipped]` claims checked: "because it is the one piece of ground on this map where your guns are the ones that cost you" (`say` on `they_walk_into_the_ward`, idit), the charge squad (`say` on `a_charge_squad_comes_for_the_gate`, shai), "Ward held, four minutes" (`say` on `hold_the_ward`, net) and the debrief victory (idit).

### 13 · Khan Rafid III — What You Keep (`khan_rafid_3_clearance`)

**Beat.** The souk is taken, six come into the ward and the town is still standing. Idit says aloud that she keeps a count. The hook: a second floor in the upper souk with two of the taken on it, and Idit asks where they are from.

- **Opening** (briefing's first beat, no dispatch): keep. The new KR II aftermath leads in.
- **Briefing beats:** keep. (4 sections.)
- **Objective labels:** keep. (4 labels: 2 primary, 2 secondary. `take_the_store` is 66 characters, which is fine for an objective.)
- **Trigger labels:** keep. (3 labels, longest 34.)
- **`say` lines:** keep, subject to conflict 1. Three `net` lines, all sayable by Gal unchanged.
- **Closing** (debrief victory, aftermath): debrief keep, subject to conflict 2. Aftermath new, there is none today. The story's hook is not marked exact. With the debrief's quote in front it is 228: "\"I will write the other two down.\" Clearing the souk turned up a second floor in the upper souk that nobody had been let onto, and two of the taken were held there. Idit asked where they were from before she asked anything else." Without the quote it is 193. See conflict 2.
- **Conflicts found in step 2:**
  1. `say` on `get_six_in` (idit): the shipped line is "I have kept this count since the first **morning** of the war and that is the best of them." The story and `arc.md` quote it as "the first **night** of the war". Either the shipped line stays and the story's quote is one word off, or step 3 changes "morning" to "night" to match "the night the road was cut". The lead's call.
  2. Debrief victory (idit), "Six of the eight into the ward ... I will write the other two down": a D9 exposure in shipped text. The map has eight people, the objective needs six, and the briefing itself says "the clock is the only thing standing between you and all eight", so a run that brings seven or eight in makes the line false. If the new aftermath opens with the quote, a second static field repeats it. Smallest fix: the aftermath uses the 193-character text without the quote. The debrief line itself is the lead's call.
- **Order:** stays.

`[shipped]` claims checked: "I will write the other two down" is in the debrief victory. The block commander leaving the hall is the `say` on `he_walks_out_of_the_hall`; his death is a secondary and is told only in the prose. "Be able to say what is still standing" is the briefing's notes section.

### 14 · Khan Rafid IV — Second Floor (`khan_rafid_4_clearance`)

**Beat.** The two on the second floor are brought out and the board moves by two (21), the last raid of the winter. They are not from the lane. After the winter a brigade list says Idit's mother did not live to the thaw; she leaves the number, and refuses Shai's offer. The hook is the road east through Deir Amun, carried by DA I's dispatch.

- **Opening** (briefing's first beat, no dispatch): keep. The new KR III aftermath leads in.
- **Briefing beats:** keep. (4 sections.)
- **Objective labels:** keep. (4 labels: 3 primary, 1 secondary.)
- **Trigger labels:** keep. (6 labels, longest 37.)
- **`say` lines:** keep. Two `net` lines, both sayable by Gal unchanged.
- **Closing** (debrief victory, aftermath): debrief keep. Aftermath new, there is none today. Exact text from the story (240): "Not from the lane. After the winter a brigade list came down. Idit's mother was on it. She did not live to the thaw. Idit left the number where it was. Shai offered her somebody else on the board. \"Somebody has to say it, and you will not.\""
- **Conflicts found in step 2:** none. D9 holds: `bring_both_out` is a primary with a count of two. No shipped line states a board number; the `say` and the debrief say only "moves by two".
- **Order:** stays.

`[shipped]` claims checked: "The count from First Light moves by two tonight, and I write it down when the road is behind you" (`say` on `bring_both_out`, idit), the house on the lane's west side (`say` on `kr4_lane_entered`), and the order at the stair door (`say` on `kr4_they_are_moved`).

---

## Act I · The Marj: Deir Amun and Bir Tarsha (15 to 22)

### 15 · Deir Amun I — Read the Ground (`deir_amun_1_recon`)

**Beat.** The road east: every route in the Marj joins it under Deir Amun, and a crew is still digging to a plan whose author is at brigade. One route comes down; the hook is the other five, on paper nobody has checked, and the next one under the pump yard.

- **Opening** (dispatch, 207): keep. It already carries the road east that the KR IV aftermath hands over ("Everything that ever came into the Marj came through Deir Amun").
- **Briefing beats:** keep.
- **Objective labels:** keep. (5 labels.)
- **Trigger labels:** keep. (2 labels.)
- **`say` lines:** rewrite on objective `find_the_crew` (idit), see conflict 2. The `net` line on `the_crew_stops_digging_and_turns_round` is Gal's, text unchanged.
- **Closing** (debrief victory, shai, 118): rewrite, see conflict 1. No aftermath today, none proposed.
- **Conflicts found in step 2:**
  1. Debrief victory: "written by a man who has been in a cell for a week". The story flags this itself (item 11). "A week" repeats Khan Rafid I's dispatch ("has been at brigade a week"), and a winter has passed since. "In a cell" is a place; the story only has Sahim "answering questions at brigade". The story gives no exact text. Smallest fix: "One route down and the crew with it. Five more on a sheet of paper written by a man who is answering questions at brigade." (122). The lead's call on the wording.
  2. Objective `say` on `find_the_crew`: "the man who would have is in a cell at brigade". Same point (item 11, the S addition). Smallest fix, in the story's own words from passage 15: "That is the crew, and they are still working. Nobody has told them to stop, and the man who would have is answering questions at brigade." (137). The lead's call on the wording.
- **Order:** stays.

### 16 · Deir Amun II — Set the Charges (`deir_amun_2_foothold`)

**Beat.** Holding a piece of ground and standing on a door are the same act: the pump yard is held and the route under it brought down on one clock. The hook is the four finished routes under the village, with the digging chief standing on them.

- **Opening** (no dispatch; the briefing's situation beat): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (4 labels.)
- **Trigger labels:** keep. (3 labels.)
- **`say` lines:** keep. The three `net` lines (`hold_the_yard`, `take_the_store_yard`, `the_yard_party_falls_back_up_the_lane`) are Gal's, text unchanged.
- **Closing** (debrief victory, idit, 143): keep. No aftermath today, none proposed.
- **Conflicts found in step 2:** none.
- **Order:** stays.

### 17 · Deir Amun III — All Four (`deir_amun_3_subterranean`)

**Beat.** The last four routes come down, the chief goes down on his own spoil and the SPADE file closes. The stock in the routes was not made in the Marj, so Idit opens FERRY on whoever sent it; the hook is the spring, the quiet until autumn and one stronghold left against the Fence.

- **Opening** (no dispatch; the briefing's situation beat): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (4 labels.)
- **Trigger labels:** keep. (3 labels.)
- **`say` lines:** keep. The two `net` lines (`clear_the_ground`, `the_village_comes_out_of_its_houses`) are Gal's, text unchanged.
- **Closing:** debrief victory (idit, 174): rewrite, to open FERRY (story items 3 and 10, `[shipped + new: DA III debrief, FERRY opened]`). The story gives the beat and not the exact text: what was stocked in the routes came in along the road east, and Idit opens a file on whoever sent it and calls it FERRY. Today's line is 174 of 240, so 66 characters are free; step 3 writes the text, and it may need to trim the shipped sentence to fit. Aftermath (185): keep.
- **Conflicts found in step 2:** none.
- **Order:** stays.

### 18 · Bir Tarsha I — The Gate Road (`bir_tarsha_1_recon`)

**Beat.** The brigades come back in the autumn to the Marj's last stronghold, on a fence nobody fires across. Six residents walk out before Shai looks east, the gate garrison gets a name and the east works stay half a picture; the gate comes first.

- **Opening** (dispatch, 167): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (3 labels.)
- **Trigger labels:** keep. (1 label.)
- **`say` lines:** keep.
- **Closing** (debrief victory, idit, 143): keep. No aftermath today, none proposed.
- **Conflicts found in step 2:** none.
- **Order:** stays.

### 19 · Bir Tarsha II — The Gate (`bir_tarsha_2_foothold`)

**Beat.** The gate is held and seven residents walk into the one quarter that is nobody's, with nothing fired near it or over the Fence. The hook is what the gate shows: two apartment blocks in the camp quarter, with two of the taken in each.

- **Opening** (no dispatch; the briefing's first beat): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (3 labels.)
- **Trigger labels:** keep. (0 labels; the mission has no triggers.)
- **`say` lines:** keep.
- **Closing:** debrief victory (idit, 141): keep. Aftermath: new, there is none today. The story gives it as the passage's hook and not under an "In game" heading: "From the gate the camp quarter was in plain sight: two apartment blocks, ten tiles apart, with two of the taken in each." (120). It is true on every win. Step 3 confirms the wording.
- **Conflicts found in step 2:** none.
- **Order:** stays.

### 20 · Bir Tarsha III — Two Houses (`bir_tarsha_3_clearance`)

**Beat.** Two lived-in blocks are entered together with rifles and breachers, and three of the four taken come out; the board reads eighteen. The hook is the belt of works between the quarter and the Fence, with the half-read crew on it.

- **Opening** (no dispatch; the briefing's first beat): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (4 labels.)
- **Trigger labels:** keep. (2 labels.)
- **`say` lines:** keep.
- **Closing** (debrief victory, idit, 130; aftermath, 82): keep both.
- **Conflicts found in step 2:**
  1. Aftermath: "Three came back from the camp quarter, or four, and the Marj counted each of them." Known, and no change proposed: the story tells this mission as three, and the board writes three even when a player brings out the fourth (story item 16). "Counted each of them" is then not what the board shows on a four-out run. The lead ruled the story on that basis; it is listed here so step 3 does not trip on it.
- **Order:** stays.

### 21 · Bir Tarsha IV — The Blade Line (`bir_tarsha_4_clearance`)

**Beat.** Four blades level the belt and the test is what they do not touch: the hamlet stands, and the fire from its lee is answered with rifles. The hook is that the belt's three shafts were the shallow part, and what runs under the Fence Road goes deeper.

- **Opening** (no dispatch; the briefing's first beat): keep.
- **Briefing beats:** amend, one clause, see conflict 1.
- **Objective labels:** keep. (4 labels.)
- **Trigger labels:** keep. (2 labels.)
- **`say` lines:** rewrite on objective `drop_shafts` (idit), `[new: BT IV collapse say]` (story item 10). Today: "Three shafts down. Nothing in the belt runs under the road any more." (68). The story gives the beat as the hook, in the narrator's past tense: "Three shafts were down and the belt ran over nothing. What ran under the Fence Road itself went deeper." (103). It does not give the line in Idit's voice; step 3 writes it. Today's second sentence reads as if nothing runs under the road, one mission before five routes do.
- **Closing** (debrief victory, shai, 128): keep. No aftermath today, none proposed.
- **Conflicts found in step 2:**
  1. Briefing: "Four D9s are yours for this, and the battalion goes with them." In the story Shai is a Captain with a company through all of Act I, and is handed the battalion only after the next mission (passage 22 and the Major promotion line). Read plainly, the sentence puts the battalion under him one mission early. Smallest fix: "and the company goes with them". The lead's call.
- **Order:** stays.

### 22 · Bir Tarsha V — Under the Fence (`bir_tarsha_5_subterranean`)

**Beat.** Five routes under the Fence Road come down, and Shai chooses to walk one person out of the chamber first; the board reads seventeen. What is left of the Marj goes north, brigade gives him a third star and the battalion he came up in, and the Marj's names stay on the board as the brigade goes to Sur.

- **Opening** (no dispatch; the briefing's first beat): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (4 labels.)
- **Trigger labels:** keep. (2 labels.)
- **`say` lines:** keep.
- **Closing** (debrief victory, idit, 111; aftermath, 179): keep both. The promotion line that follows this win is rewritten. It is not mission text: it is `ranks[1].promotion_line` (Major, speaker `idit`) in `data/campaign/commander.json`, mirrored in `data/locales/en/commander.json`. Today: "Third star. Nobody said promotion — they handed him a wider map and a longer list of towns." (91). Rewrite, exact from the story: "Third star. Nobody said promotion — they handed him a wider map and a battalion he already knew by voice, and he told its company commanders to bring him anything they heard at night. The Marj's names stayed on the board." (221; the story says 221, and the count agrees).
- **Conflicts found in step 2:** none.
- **Order:** stays.

---

## Act II · Sur (23 to 32)

### 23 · Tel Marum I — The Gateway (`tel_marum_1_recon`)

**Beat.** The battalion Shai came up in goes north and builds the first picture of Sur: two pockets, a tube that sees six tiles, and a man lying still on the west lip. The hook is that man: the tube never saw what it hit, he did.

- **Opening** (dispatch, 235): keep. The story's first three sentences are this dispatch.
- **Briefing beats:** keep.
- **Objective labels:** keep. (6 labels.)
- **Trigger labels:** keep. (0 labels; the mission has no triggers.)
- **`say` lines:** keep. The story's two quotes are shipped: "everything that has fallen on the north fell because a man was doing that" is the `find_spotter` say, and "it has never once seen the thing it was firing at" is the `find_battery` say. The one `net` line (`clear_the_valley_floor`) is Gal's with no change.
- **Closing:** debrief victory keep. Aftermath new (there is none today): "The herders were off the valley floor by dark, and Idit logged every one of them. None of them went on the board. The number at the top was the Marj's, and it did not move." (172, counted).
- **Conflicts found in step 2:**
  1. New aftermath, "The herders were off the valley floor by dark, and Idit logged every one of them". The map has three herders and `clear_the_valley_floor` needs two, so a winning run can leave one on the floor under the battery. A static line then states an outcome that run did not have (D9). The prose is safe ("every herder who reached the muster ground"); the in-game line is not. The lead's call; the smallest fix is to make the game line say what the prose says.
  2. Dispatch, "one settlement took nine before the sirens stopped". Already known (story item 18, S-4): a second "nine" beside the ending's nine. The lead's call; the arc says keep it and do not point at it.
  3. Debrief victory, "Four positions and a tube". The mission identifies two pockets and the spotter, which is three positions, and the tube. The story also tells three. Not a story conflict, a shipped count that reads one too many. The lead's call.
- **Order:** stays.

### 24 · Tel Marum II — The Start Line (`tel_marum_2_foothold`)

**Beat.** The roll call is heard for the first time; the observer goes down and the rounds keep landing; the cache in the draw is the same stock as under Deir Amun, and it goes into FERRY. The hook: whoever is calling the rounds is not on this slope.

- **Opening:** dispatch new (there is none today): "Before light the net ran the battalion's roll, as it did every morning on this front. "One." "Two." "Three." Each company answered Gal Sela in turn, and the battalion went up the valley to the start line." (204, counted). The briefing follows it unchanged.
- **Briefing beats:** keep.
- **Objective labels:** keep. (3 labels.)
- **Trigger labels:** keep. (0 labels; no triggers.)
- **`say` lines:** rewrite on the objective `burn_the_ammo_point` (the raze say, a primary, so it plays on every win). Today: "That cache was feeding the pockets on the wall. They fight on what is left in their pouches now." (idit). The story needs it to carry the stock link (item 4, D-4; item 10 lists it). **The story gives no exact text for this line**, and neither does `arc.md` (its line 486 only says "the raze say"). Step 3 has to write it; nothing is proposed here. `kill_spotter` say ("Count the next thirty seconds...") and the `net` line on `hold_approach` keep.
- **Closing:** debrief victory keep ("One eye off that ground and the rounds kept coming. That is the front, not a bad night." is shipped). No aftermath, none proposed.
- **Conflicts found in step 2:**
  1. The raze say above: the only line in this part that the story counts as changed and does not write out. Not a contradiction, a gap. The lead's call on the wording in step 3.
- **Order:** stays.

### 25 · Tel Marum III — The Pass (`tel_marum_3_clearance`)

**Beat.** The whole battalion is up on the start line, the pass is taken, the battery is destroyed with the block beside it still standing, and the man behind it gets a file: LANTERN. The hook is the twelve kilometres of pass road that somebody drove, priced and left.

- **Opening** (no dispatch; briefing situation): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (4 labels.)
- **Trigger labels:** keep. (1 label, "Yanshuf comes up to the start line", 34.)
- **`say` lines:** new on `the_yanshuf_comes_up` (speaker `net`): "One and Two are on the start line. Three is bringing the Yanshuf up behind them. The battalion is all up." (105, counted). Checked: the trigger exists, fires on a 45 second timer on every run, and has no say today. The LANTERN line is the shipped `kill_battery` say. The two other `net` lines keep.
- **Closing:** debrief victory keep (the story quotes its second sentence). No aftermath, none proposed. The hook is carried by QH I's shipped dispatch, as the story says.
- **Conflicts found in step 2:**
  1. Objective `get_the_block_out`: the label says "Get three families out" and its `net` say says "Three families in the approach", but the objective completes at two (count 2, three on the map). Not a story conflict; a shipped mismatch seen in passing. The lead's call whether step 3 touches the label.
- **Order:** stays.

### 26 · Qarn Hadid I — Both Gates (`qarn_hadid_1_recon`)

**Beat.** A pass nobody fought over: two gates, a post over each, a battery on the brigade's own side of the wall, and two of four people brought back from the pass road. The hook: the high gate is shut with poured concrete that the drone never saw.

- **Opening** (dispatch, 212): keep. It also carries the hook out of TM III.
- **Briefing beats:** keep.
- **Objective labels:** keep. (7 labels.)
- **Trigger labels:** keep. (2 labels; a third trigger has no label and removes the road party.)
- **`say` lines:** keep.
- **Closing:** debrief victory keep ("This is the first ground where the map was the intelligence." is shipped). No aftermath, none proposed. The hook's words are in QH II's shipped briefing, as the story says.
- **Conflicts found in step 2:**
  1. People and families, across Sur. The story's prose says "four people" on the pass road, "three people" at the wells (UZ I), "six people" in the hamlet (UZ III) and "five people" in the village (QH III). The shipped text says families every time ("Four families are stopped on the pass road"). The unit counts agree; the noun does not, and a family is more than one person. No in-game line in this part depends on it. The lead's call; the smallest fix is none in the game, with the prose read as counting the units.
  2. Trigger `he_will_not_leave_the_tube`: the label says "Mortar tube falls back to the square", its own say says the tube is "driving for the high gate", and the objective calls it a rocket battery. Not a story conflict; a shipped mismatch seen in passing.
- **Order:** stays.

### 27 · Qarn Hadid II — The Shoulder (`qarn_hadid_2_foothold`)

**Beat.** Infantry go low and alone while the engineers bring the revetment down; the hollow is empty and the battery moves onto the village square, called by Three and passed up by Gal. Adhal prepared Sur as Sahim prepared the Marj. The hook: the tube went north through a gate not yet opened.

- **Opening** (no dispatch; briefing situation): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (4 labels.)
- **Trigger labels:** keep. (2 labels.)
- **`say` lines:** rewrite on `he_takes_the_tube_into_the_village` (speaker `net`): "Three reports the battery displacing onto the village square. It will not be where the drone last had it, and it still reaches both gates." (138, counted). Today's line is 122 characters; the change is the call sign and one comma, and nothing is lost. The other says keep; the story's quotes are the shipped `kill_the_bench_post` and `take_the_hollow` says.
- **Closing:** debrief victory keep (shipped, quoted whole in the story). No aftermath, none proposed.
- **Conflicts found in step 2:** none.
- **Order:** stays.

### 28 · Qarn Hadid III — The Village Road (`qarn_hadid_3_clearance`)

**Beat.** The last gate: the knoll first, the relay down, the village and the hill both taken, three walked to the clinic yard. The road is open. The hook is the turn of the act: that night the battalion harbours at the basin's mouth while Shai and Gal are at brigade, and the net begins to go quiet.

- **Opening** (no dispatch; briefing situation): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (5 labels.)
- **Trigger labels:** keep. (2 labels.)
- **`say` lines:** keep. The three `net` lines are Gal's with no change.
- **Closing:** debrief victory keep. Aftermath new (there is none today): "The road was open. That night the battalion harboured at the mouth of the basin he watched from, and Shai went back to brigade for orders, with Gal Sela to run the link. They were still there when the net began to go quiet." (223, counted). True on every win.
- **Conflicts found in step 2:**
  1. Briefing, "Three families are in it". The map has five (a group of three and a group of two) and the objective asks for three. The story says five were in the village and three walked out, which matches the data. The briefing undercounts. The lead's call; the smallest fix is "Five families are in it" with the label unchanged.
  2. Debrief victory, second half: "opening it cost a climb, a demolition and a clinic full of people". Beside the new aftermath it can be read as the people in the clinic yard being lost, when on every win at least three reached it. The story quotes only the first half. The lead's call.
- **Order:** stays.

### 29 · Umm Zeitoun I — Cold Ground (`umm_zeitoun_1_recon`)

**Beat.** The battalion is gone in one night; Shai starts again from what brigade can lend and asks only where the basin is watched from. Four posts go on the board and two people reach the wadi. The hook: the shed on the stone knoll still watches the wadi road.

- **Opening:** dispatch new: "Twenty minutes of rockets, every one where somebody could see it fall. Gal called One. Then Two. Then Three. By first light nobody answered. Brigade lent Shai a drone, a jeep and a squad. He asked where the basin was watched from." (230, counted). The story calls this "rewritten", but **the mission has no dispatch today**: it is a new field, rewritten only from the story's own earlier draft.
- **Briefing beats:** keep.
- **Objective labels:** keep. (7 labels.)
- **Trigger labels:** keep. (0 labels; the one trigger removes the families and has none.)
- **`say` lines:** keep.
- **Closing:** debrief victory keep. No aftermath, none proposed.
- **Conflicts found in step 2:**
  1. New dispatch, "Brigade lent Shai a drone, a jeep and a squad". The deploy screen for this mission shows a drone, a jeep, three rifle squads and an anti-tank team from the player's own roster (`from_ledger`), an Eitan and a medic squad. The player's veteran squads come through the night the battalion did not, and the line lists less than the player is holding. The prose softens it ("the rest to come a piece at a time"); the game line does not. The lead's call; the smallest fix is for the line to stop listing what was lent.
  2. `[shipped]` quote: the story has Idit say "That is the eye that matters to the people at the wells, not to us." The shipped `find_the_stone_knoll` say is "That is the eye that matters to the families, not to us." Keep the shipped line; the quote in the story is the one that is off.
  3. `[shipped]` quote: the story (passage and item 28) has "the first night on this front". The shipped debrief says "the first night of this front". Keep the shipped line.
- **Order:** stays.

### 30 · Umm Zeitoun II — The Long Look (`umm_zeitoun_2_buildup`)

**Beat.** A camp built in dead ground, behind a crest he holds; from now on nothing of his rests where an eye can see it. The observer and his shed go down and the battery pulls north. That evening he refuses to have the battalion raised again under its number. The hook: the two horns, the hamlet between them, and the crest beyond.

- **Opening** (no dispatch; briefing situation): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (4 labels.)
- **Trigger labels:** keep. (1 label.)
- **`say` lines:** keep. The story's quote is the shipped `level_the_stone_post` say. The one `net` line keeps.
- **Closing:** debrief victory keep (shipped, quoted whole). Aftermath new and required (there is none today): "That evening brigade offered to raise the battalion again under its old number. "Not while the war is on," Shai said. Gal Sela, who had called One, Two and Three every morning since the valley, did not ask him why." (214, counted).
- **Conflicts found in step 2:**
  1. The knoll observer dies twice on the designed run. Here the secondary `kill_the_knoll_eye` kills him, the primary levels his shed, and Shai says "Nobody replaces an observer on a heap of blocks". UZ III then has a secondary with the same id and the same target, "Kill the eye on the stone knoll that overlooks the wadi road", and its briefing has "the eye on the stone knoll" handing the battery targets. The story tells a run where every objective is done, so it meets both. Shipped continuity, not new text. The lead's call; it may need more than copy (the target is the same unit in both missions).
  2. The hook is tagged `[shipped]` with no field. Its words are a paraphrase of UZ III's briefing, not of anything in this mission. Nothing to change; noted so step 3 does not look for it here.
- **Order:** stays.

### 31 · Umm Zeitoun III — Blinding (`umm_zeitoun_3_clearance`)

**Beat.** Both horns are taken with rifles while four walk out of the hamlet, and Idit finds the man the posts report to: Karim Adhal, on the northern crest. Shai has the tubes and the man in front of him, and uses neither. The hook: every report left in the basin goes north to that crest, the one the battalion's night was called from.

- **Opening** (no dispatch; briefing situation): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (5 labels.)
- **Trigger labels:** keep. (2 labels.)
- **`say` lines:** keep. "West horn is blind...", "East horn is blind." and the Adhal line are the shipped objective says.
- **Closing:** debrief victory keep (shipped). Aftermath new (there is none today). The story tags it `[new: UZ III aftermath]` and gives the hook in italics, but, unlike its other lines, **no "In game" line with a count**. Taken as written it is: "With both horns blind, every report left in the basin went one way: north, to the crest over the depot, where Adhal was. It was the crest the battalion's night had been called from." (181, counted; it fits). The lead or step 3 confirms that this is the text.
- **Conflicts found in step 2:**
  1. The aftermath names Adhal on every win, but `find_adhal` is a secondary: a primaries-only run has not found or named him yet. He is named in UZ IV's objective label whatever the run did, so the cost is small. D9-adjacent; the lead's call.
  2. The knoll eye, as UZ II conflict 1.
- **Order:** stays.

### 32 · Umm Zeitoun IV — The Stockpile (`umm_zeitoun_4_clearance`)

**Beat.** The depot comes down by charges, and Adhal is taken off his crest by rifles up the west track, not by the tubes. Nothing falls on the north. That night Shai will not let the battalion go on Idit's board. The hook: the tubes came up a road, the road is not in Sur, and FERRY is the one file left open.

- **Opening** (no dispatch; briefing situation): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (5 labels.)
- **Trigger labels:** keep. (2 labels.)
- **`say` lines:** keep. The enemy line, "He never fired a round in this war..." and the two `net` lines are all shipped as quoted.
- **Closing:** aftermath keep (227; the story's hook is its last two sentences). Debrief victory rewrite, speaker `idit` unchanged: "Three towns, ten missions and one man. I asked if the battalion goes on my board. He said it is for people who can still come home." (131, counted; the debrief field has no length limit in the schema). Today: "Two towns, seven missions and one man, and the only thing he ever did was look at us." The rewrite fixes the count (item 11) and carries the refusal; it loses "the only thing he ever did was look at us", which the shipped `kill_adhal` say still covers ("He never fired a round in this war and he chose where every one of them landed").
- **Conflicts found in step 2:**
  1. Debrief victory, "Two towns, seven missions". Known (item 11); the rewrite above is the fix.
  2. Briefing, "Idit has had his voice for two towns and never once his ground." On the designed run she found his ground at UZ III ("this is the first time anybody has had his ground"), and `find_adhal` carries to the ledger. The static briefing is stale on that run. Shipped, not new. The lead's call; the smallest fix is to drop "and never once his ground".
- **Order:** stays.

---

## Act III · Naharin (33 to 40)

### 33 · Wadi Halam I — The Fords (`wadi_halam_1_fords`)

**Beat.** Naharin opens: the corridor is a road, not a position, and the FERRY file gets its name, Jubran Hallaq. Three carriers walk off the south ford. Hook: "there is nothing here to take, only a road", and the road's forward store is on the pasture east of the wadi.

- **Opening** (dispatch, 218): keep. The story's first three sentences are this dispatch. It already names Jubran Hallaq, and it has 22 characters free, so the file name does not fit in it.
- **Briefing beats:** keep.
- **Objective labels:** keep. (4 labels.)
- **Trigger labels:** keep. (1 label.)
- **`say` lines:** new, **text not written yet**: the beat "FERRY gets its name" (README item 10, "a WH I beat that joins Hallaq's name to FERRY"). The story gives no exact line for it. `arc.md` names two homes: a briefing beat, or the dispersal-sites `say` (objective `picture`, idit, 151 characters today, so 89 free). Step 3 has to draft it and the lead has to approve it. Every other `say` keeps.
- **Closing** (debrief victory, shai): keep. "there is nothing here to take, only a road" is in it. No aftermath today and none proposed.
- **Conflicts found in step 2:**
  1. All fields, missions 33 to 40: the word FERRY appears in no shipped Naharin text. Until the line above is written, a player who reads only the game cannot join Hallaq to the file Idit opened at Deir Amun III, and the WH V aftermath's "Brigade signed the file" has no named file behind it. Fix: write the one WH I line. The lead's call on which field.
- **Order:** stays.

### 34 · Wadi Halam II — Grazing Ground (`wadi_halam_2_laager`)

**Beat.** The pasture is held for five uncontested minutes and the forward store burns. Half of its stock was routed on to Sur, so the road and Act II meet. Hook: the raiders "will be back on the same trucks inside a week".

- **Opening** (no dispatch; the briefing opens on its mission section, with no situation section): keep.
- **Briefing beats:** keep. "his forward store" is in the notes section, which is what WH I's hook points at.
- **Objective labels:** keep. (3 labels.)
- **Trigger labels:** keep. (13 labels, the longest 38 characters.)
- **`say` lines:** keep. The story's quotes are the `burn_store` say (idit), the `technicals_off_the_east_track` say (idit) and the `hold_pasture` say (net).
- **Closing** (debrief victory, net): keep. It is a `net` line, so it is Gal Sela's with no change.
- **Conflicts found in step 2:** none. One note: the hook line sits on the trigger `the_raiders_break_off_east` (60 per cent casualties), so a win that ends sooner does not hear it. WH III's briefing ("now we raid back") carries the hand-over on every run.
- **Order:** stays.

### 35 · Wadi Halam III — The Cattle Track (`wadi_halam_3_counterraid`)

**Beat.** The counter-raid: Hallaq's local commander, swarms out of his crates, herders on the track. Idit stops at one look because the herd cannot wait, and Gal notices. Hook: the commander "knows which nights the fords were clear, and that is what puts us at the depot", and then the rain comes.

- **Opening** (no dispatch; briefing situation): keep.
- **Briefing beats:** keep. See conflict 3.
- **Objective labels:** keep. (4 labels.)
- **Trigger labels:** keep. (1 label.)
- **`say` lines:** keep. The story's quotes are the `kill_amir` say (idit), the `mark_hides` say (idit) and the trigger say on `the_commander_runs_for_the_east_track` (shai).
- **Closing:** debrief victory (idit): keep. Aftermath: **new**, none today: "\"In the Marj you would have asked for the second hide,\" Gal said. \"In the Marj I thought I had time,\" Idit said, and that was all. Gal wrote it into the log in Idit's words." (173, matches the story's count.)
- **Conflicts found in step 2:**
  1. New aftermath against objective `mark_hides`: that objective is **secondary** (`primary: false`). The aftermath answers Idit's line "That is the hide, and I am not asking for a second one", which is said only when the secondary is done. On a win without it the player reads Gal's reply to a line that was never said. The story says every new line plays true on every win (D9). Fix: the lead's call. The smallest are to make `mark_hides` primary (a data change, not text), or to accept it as true enough, since on any run Idit asked for one hide and no second.
  2. Debrief victory (shipped): "One commander, one hide and a track full of people. Two of those we were asked for." It states "one hide" on every win, and the hide is the secondary. It also says two of the three were asked for, while the data makes the commander and the herders primary and the hide secondary. Fix: the lead's call. It is the same root as conflict 1, and making `mark_hides` primary settles the first half.
  3. Briefing: it never mentions the herders. The story puts four herders on the cattle track, the data has four civilians there, and `get_the_herders_out` is a primary objective. Not a contradiction, a gap. Fix: the lead's call, one clause in the situation section.
- **Order:** stays.

### 36 · Ein Qasab I — The Causeways (`ein_qasab_1_recon`)

**Beat.** The rains put the fords under water and the Rif have to stand still on two causeways. Three carriers reach the refuge, and Gal asks whether they go on the board. Hook: "the first week of the war the Rif have had to stand still for us", and what they wait on is in a barn.

- **Opening** (dispatch, 232): keep. The story's opening is this dispatch.
- **Briefing beats:** keep. (One paragraph, no sections.)
- **Objective labels:** keep. (3 labels.)
- **Trigger labels:** keep. (2 labels.)
- **`say` lines:** keep. The story's quotes are the `picture` say (idit) and the `get_the_carriers_home` say (shai).
- **Closing:** debrief victory (idit): keep. Aftermath: **new**, none today: "Gal asked whether the carriers went on the board. \"The board is the first week,\" Idit said. \"These are the ones we reached.\" The number at the top stayed where it had been since the Marj." (187, matches.) It is true on every win: the carriers objective is primary.
- **Conflicts found in step 2:**
  1. Low. `find_the_reed_cell` say (shipped, idit): "It is on the board now". In the same mission the new aftermath has Idit say "The board is the first week". The story uses the board both ways (positions on it, the count at its top), but here the two uses sit a few lines apart and the second reads as if nothing else goes on the board. The same shipped wording is in EQ II ("it is on the board now"). Fix: the lead's call. No change is also defensible.
- **Order:** stays.

### 37 · Ein Qasab II — Dead Ground (`ein_qasab_2_foothold`)

**Beat.** The farm hollow is held and the barn of drone crates burns: the swarms over the cattle track came out of barns like it. Hook: the saddle truck is "on the board now" for the causeway head.

- **Opening** (no dispatch; briefing): keep.
- **Briefing beats:** keep. (One paragraph, no sections.) "waiting for the rain to stop" is here, which is what EQ I's hook points at.
- **Objective labels:** keep. (3 labels.)
- **Trigger labels:** keep. (2 labels.)
- **`say` lines:** keep. The story's quotes are the `burn_the_barn` say (idit), the `mark_the_saddle_truck` say (idit) and the trigger say on `the_saddle_truck_comes_down_to_the_farm` (idit).
- **Closing** (debrief victory, shai): keep. No aftermath today and none proposed.
- **Conflicts found in step 2:** none. One note, already in `arc.md`: the hook line is on a secondary objective (`mark_the_saddle_truck`), and EQ III's briefing carries the hand-over on every run.
- **Order:** stays.

### 38 · Ein Qasab III — One Road (`ein_qasab_3_buildup`)

**Beat.** The causeway head: Hallaq's man on the winter road is stopped beyond the hamlet and the stock burns, but the manifests do not. Idit pushes Shai for the first time and he says not before the water goes down. Hook: every load was addressed to one yard east of the village at Wadi Halam, and the village comes first.

- **Opening** (no dispatch; briefing): keep.
- **Briefing beats:** keep. (One paragraph, no sections.)
- **Objective labels:** keep. (4 labels.)
- **Trigger labels:** keep. (2 labels.)
- **`say` lines:** keep. The story's quotes are the `kill_hallaqs_man` say (idit), the `burn_the_stock` say (idit, primary, carries the hook), the `take_the_mill` say (idit) and the trigger say on `hallaqs_man_runs_for_the_north_road` (shai).
- **Closing:** debrief victory (shai): keep. Aftermath: **new**, none today: "Idit wanted the column on the north road that night, while the yard was still full. \"When the water goes down,\" Shai said. \"Not before.\" She marked the yard and did not ask again. The village came first." (203, matches.) It is true on every win: `burn_the_stock` is primary, so the manifests have named the yard.
- **Conflicts found in step 2:**
  1. Low. New aftermath: "the yard" is used twice with no owner. This mission's briefing has another yard, "the yard at the causeway head", where Hallaq's man stands. A reader can take the aftermath's yard for that one. README item 37 itself says "Hallaq's yard". Fix: the lead's call. "while Hallaq's yard was still full" would be 212 characters.
- **Order:** stays.

### 39 · Wadi Halam IV — Wadi Halam (`wadi_halam_4_village`)

**Beat.** The water goes down and the village is taken with its houses standing. The book-keeper's cache names the depot. Idit logs Naharin's families and none of them is on the board, and Shai reads the number every morning and does not say it. Hook: what the book-keeper held "names the depot east of here and says how much of it is still full".

- **Opening** (no dispatch; briefing situation): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (3 labels.)
- **Trigger labels:** keep. (1 label.)
- **`say` lines:** keep. The story's quotes are the `kill_cache_guard` say (idit, primary, carries the hook) and the trigger say on `the_technicals_at_the_south_hide_run_for_the_village` (net, so Gal's).
- **Closing:** debrief victory (shai, "Twenty-three points..."): keep. Aftermath: **new**, none today: "Idit logged the families from the village beside the herders, the carriers and the people from the wells. None of them was on the board. Shai read the number at the top every morning, and did not say it." (203, matches.) It is true on every win: the families here, the herders (WH III), the carriers (WH I, EQ I) and the wells (UZ I) are all primary evacuations.
- **Conflicts found in step 2:**
  1. `evac_families` `say_on_fail` (shipped, idit): "Nine did not come in at First Light. Somebody has to keep saying the number, and it is not going to be you." This is the First Light nine (eleven outside the wire, two in), not the board's count, which is seventeen here. It agrees with the closing exchange's third line ("She said it at every town since") and it echoes the KR IV aftermath. It is not wrong. But it now sits in the mission whose new aftermath speaks of "the number at the top", so "the number" means two things in one mission, and it says a nine in game before the ending (README item 18 keeps the ending's nine alone). It plays only on a failed evacuation. Fix: the lead's call. Keeping it is defensible.
  2. Debrief victory (shipped): "Twenty-three points. Eighteen of them were the order and five were how we carried it out". A static line that states a rating. I could not confirm that every win shows these three numbers. If the rating varies by run, this is a D9 case in shipped text. The story quotes it as it stands. Fix: the lead's call, after someone checks the rating arithmetic.
- **Order:** stays.

### 40 · Wadi Halam V — Break the Depot (`wadi_halam_5_depot`)

**Beat.** The depot comes down by the river road, off the village. Hallaq does not leave his gate, the road is shown to have fed all three fronts, and Gal counts the depot down Idit's way. Act III ends: the brigade is Shai's. Hook: what the road already carried is in the Marj, and so are the names on the board.

- **Opening** (no dispatch; briefing situation): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (4 labels.)
- **Trigger labels:** keep. (2 labels.)
- **`say` lines:** **new** `say` (net) on `the_second_engineer_team_comes_up`: "Second engineer team is up the road. Idit, I have the depot at eight structures, as you marked it. I will strike each one off as it goes, the way you do." (153, matches.) The trigger exists, fires on a timer at 75 seconds, carries the label "Second engineer team comes up the road" and has no `say` today, as the story says. Every other `say` keeps: the `raze_depot` say (idit), the `kill_gate_rpg` say (shai), the `hold_depot` say (net, the last shipped `net` line in the campaign) and the enemy line on `the_motorcycles_come_down_on_the_column`.
- **Closing:** debrief victory (shai): keep. Aftermath (shipped, 171, "The corridor is cut. Brigade signed the file at first light..."): keep. The Colonel promotion line plays here; see "Text outside the mission files".
- **Conflicts found in step 2:**
  1. Colonel `promotion_line` (`data/campaign/commander.json`, shai, shipped): "it is cut because you kept off the village". The briefing lets the bulldozer go through the village at a price ("each one is judged"). If a run can still win that way, this static line states an outcome that run did not have (D9). I could not confirm whether such a run can win. Fix: the lead's call.
  2. Low. New `say` (net): Gal promises to strike off each structure as it goes. No later line does it. In the story's prose she counts the depot down structure by structure. In game the raze objective's counter is the only count-down. Fix: none needed if the lead reads the counter as her count. The lead's call.
- **Order:** stays. The hook into mission 41 is carried by the JN I dispatch (mission 41).

---

## Act IV · The Return (41 to 48)

### 41 · Jurf Nadi I — Ground Taken Twice (`jurf_nadi_1_recon`)

**Beat.** The brigade is Shai's and goes back to a quarter that has filled again, with every cell moved to look onto where the brigade stood a year before. Gal moves onto the board and asks her first question at it. Hook: everyone left comes out through one checkpoint.

- **Opening** (dispatch, 213 today): rewrite, but the story gives no exact text. Item 13 and the hook of passage 40 say the dispatch "gains the reason to go back: the taken who are still out", and item 10 counts it as rewritten. It is not written out as an "In game" line and is not in item 40's table. Step 3 has to draft it. The shipped text leaves 27 characters if it is kept whole.
- **Briefing beats:** keep.
- **Objective labels:** keep. (4 labels; `the_north_families` and `find_the_crew` are secondaries.)
- **Trigger labels:** keep. (4 labels.)
- **`say` lines:** new on `jn1_gather_south` (the trigger exists and has no `say` today), speaker `gal`: "I have the south crowd on the board. Idit, do they go up as a number now, or once they are through?" (99). Structural: `gal` is not in the schema's speaker list (`shai`, `idit`, `net`, `enemy`), and `commander.json` `people` holds only `shai` and `idit`. Other says keep.
- **Closing** (debrief victory, `idit`): keep. No aftermath today and the story adds none.
- **Conflicts found in step 2:**
  1. Timing, not text: `jn1_gather_south` and `jn1_gather_north` both fire at `timer_s` 2, and `jn1_gather_north` already carries Idit's line ("Two crowds on the order road..."). The HUD shows one radio line at a time and the next one replaces it (`hud.ts` `say`). One of the two lines will be hidden at once. Fix is a timer value or another trigger, which is data and not copy: the lead's call.
  2. Audit finding A-21 (GH-2153, "should change") covers this mission's "The evacuation order is in force and the residents leave by the order road" (briefing, mission beat). The story has no ruling on A-21 and its own passage keeps "evacuation order" and "order road". The lead's call.
- **Order:** stays.

`[shipped]` checks: "My picture of the quarter is a morning old now..." is the debrief victory. "That walk ended with us, not at the west edge." is the `say` on `the_north_families`. "The quarter has the same number of cells it had a year ago..." is the `say` on `find_the_cells`. All three are there.

### 42 · Jurf Nadi II — The Checkpoint (`jurf_nadi_2_foothold`)

**Beat.** The checkpoint is held and the residents walk through it, with cells coming out among them from the two houses the brigade once held the crossing from. Gal marks a position the way Idit does. Hook: the named cells are back in four belted houses on the main lane.

- **Opening** (no dispatch; briefing situation): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (3 labels; `take_the_orchard_edge` is a secondary.)
- **Trigger labels:** keep. (6 labels.)
- **`say` lines:**
  - new on `jn2_residents_gather` (exists, no `say` today), speaker `idit`: "The lane cells are in the two houses we held this crossing from a year ago. Whoever placed them remembered where we stand." (122)
  - new on `jn2_orchard_falls_back` (exists, no `say` today), speaker `gal`: "The orchard edge is falling back west. I have marked where it stood, the way Idit marks a position she expects to see again." (124). Structural, as JN I.
- **Closing** (debrief victory, `idit`): keep.
- **Conflicts found in step 2:**
  1. Audit finding A-21 names this mission too (its "order road" lines). Not ruled in the story. The lead's call.
- **Order:** stays.

`[shipped]` checks: "Whatever walked out of the quarter today walked out past us." is the debrief victory. "They are cells I named in the quarter." is the `say` on `jn2_cells_with_residents`. "The gaps between its rounds are the time to move people through." is the `say` on `jn2_mortar_laid`. The hook's four belted houses are in JN III's briefing situation. All there. Not checked against the map: that the lane north of the crossing has exactly two houses.

### 43 · Jurf Nadi III — Rigged Streets (`jurf_nadi_3_clearance`)

**Beat.** The workshop that made the quarter's belts comes down without the main lane being levelled, and it turns out to have kept a page on the brigade's old houses. Hook: its crews used routes north to the fence hamlet.

- **Opening** (no dispatch; briefing situation): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (4 labels; `the_charge_chief` is a secondary.)
- **Trigger labels:** keep. (2 labels; `jn3_chief_gone` has none.)
- **`say` lines:** keep.
- **Closing:** debrief victory (`shai`) keep. Aftermath: **new** (the mission has none today; the story's "rewritten" means rewritten from its own earlier draft): "The workshop kept a page on the brigade: every house it had held the quarter from a year before, each with a belt on the door. Its crews had used routes north to the fence hamlet, the last of the northern ones." (210). True on every win: levelling the workshop is a primary, and the line does not mention the charge chief.
- **Conflicts found in step 2:** none.
- **Order:** stays.

`[shipped]` checks: "The belts in this quarter came out of that yard." is the `say` on `bring_the_workshop_down`. "The main lane is still a street, and the people who left it can come back to one." is the debrief victory. Both there.

### 44 · Jurf Nadi IV — The Complex (`jurf_nadi_4_subterranean`)

**Beat.** The last northern routes and the complex yard come down beside a lived-in hamlet, and a ceasefire takes hold. Idit drives out to her mother's lane and comes back to correct it on the board. Hook: "for as long as it held".

- **Opening** (no dispatch; briefing situation): keep.
- **Briefing beats:** keep.
- **Objective labels:** keep. (4 labels; `the_complex_commander` is a secondary.)
- **Trigger labels:** keep. (3 labels; `jn4_commander_gone` has none.)
- **`say` lines:** keep.
- **Closing:** debrief victory (`idit`) keep. Aftermath: **rewrite** (160 today): "A ceasefire took hold that week, and the residents came home to the camp quarter, for as long as it held. Idit drove out to the lane by the old post. She was back before dark, and corrected the lane on the board as it stood." (224). Today's text loses one sentence: "The brigade went back to a strip along the Kedem side".
- **Conflicts found in step 2:**
  1. With that sentence gone, no game text says the brigade pulled back to a strip. The new MS I dispatch then speaks of "the forward post" with nothing before it to place it. The sentence is 54 characters and does not fit in 240 beside the new text. The lead's call: accept the loss, or give the strip a clause elsewhere.
- **Order:** stays.

`[shipped]` checks: "Nothing runs under the north of the Marj to the fence tonight." is the debrief victory. "the last of the northern ones" is in the briefing situation. Both there.

### 45 · Mina Sahil I — Held Ground (`mina_sahil_1_buildup`)

**Beat.** The ceasefire breaks on the forward post where the board stood, and Idit is killed at it. Gal carries the board out and reads the mission in a watchkeeper's voice. Hook: the city edge has nothing left in front of it.

- **Opening** (dispatch, 225 today): **rewrite**: "The ceasefire ended all at once, without a word across the Cut. The first rounds fell on the forward post, where the board had stood every night of the quiet. Idit Zohar was at it, and was killed. Gal Sela carried the board out." (228). Today's text loses "the way the first pause did" and its whole second sentence: "The brigade goes back into Qasr Liwan by its harbour district, Mina Sahil, and this time the order is to take ground and keep it."
- **Briefing beats:** keep the text. It is written in the intelligence officer's "I" ("I expect pushes at two minutes"), which is now Gal's. Briefing beats carry no speaker id in the data.
- **Objective labels:** keep. (6 labels; `water_tower` and `edge_watch` are secondaries.)
- **Trigger labels:** keep. (4 labels.)
- **`say` lines:** text keep. Re-voiced `idit` to `gal`: 11 lines (2 objective says, 1 `say_on_fail`, 4 trigger says, 3 wave says, the debrief victory). None names Idit or speaks of her past.
- **Closing** (debrief victory, `idit` to `gal`): keep the text. No aftermath today and the story adds none.
- **Conflicts found in step 2:**
  1. The story says the dropped order of the day "is said by the MS I briefing". It is not. The briefing says "Hold each quarter for four minutes" and "the harbour district". It does not say that the brigade goes back into Qasr Liwan, or that the order is now to take ground and keep it. After the rewrite no Act IV text names Qasr Liwan, and "Mina Sahil" survives only in the mission titles. The lead's call: one clause in the briefing's situation beat, or accept the loss.
  2. Soft: the `say` on `water_tower` (secondary), "The tower is ours. That is forty Intel toward the next thing I can buy you.", prices something in Idit's manner. The passage says of Gal here, "She did not yet say what anything had cost", and places her first priced look at MS III. The lead's call: leave it, or cut the second sentence.
  3. Soft: the `say` on `edge_watch` has "they will be on my board". The passage supports it ("she did not have to be told whose it was now"). No change proposed; noted because it is the first day.
- **Order:** stays.

`[shipped]` checks: "The city edge has nothing left in front of it, and it knows what comes next." is the debrief victory. "The south quarter too: a shaft under the houses, and two more cells. They were dug in long before we came back." is the `say` on `ms1_south_vent`. Both there, both `idit` today.

### 46 · Mina Sahil II — The City Edge (`mina_sahil_2_clearance`)

**Beat.** Thirty residents cross the Cut by the road the first winter's residents took, and Gal counts them twice and gives brigade the number herself. Hook: behind the ring road is the harbour, mapped except for its mouth.

- **Opening** (no dispatch; briefing situation): keep.
- **Briefing beats:** keep the text; the "I" is Gal's.
- **Objective labels:** keep. (4 labels; `most_of_them` and `the_observer` are secondaries.)
- **Trigger labels:** keep. (9 labels; four triggers have none.)
- **`say` lines:** text keep. Re-voiced `idit` to `gal`: 13 lines (3 objective says, 2 `say_on_fail`, 5 trigger says, 2 wave says, the debrief defeat).
- **Closing:** debrief victory (`shai`) keep. Aftermath: **new, optional**, and the story gives no exact text. The only candidate is the hook's second sentence, "Behind the ring road was the harbour, mapped except for its mouth." (66). Step 3 has to confirm or draft it. It must not say twenty-four, which is a secondary.
- **Conflicts found in step 2:**
  1. The `say` on `ms2_taken_mid`: "Five and a half minutes. Whoever was still north of the Cut has been taken, and I have the number." The briefing notes say the same ("is taken"). The story's item 19 (S-5) says the board counts only the first week's thirty-two and that the prose leaves this line out; items 39 and the frozen-board aftermaths call the board's figure "the number". The shipped line uses both words for people who are not on the board. The story left it to the lead; it is still open.
  2. Soft: the passage calls "I will give brigade the number myself" (`most_of_them`, a secondary) "the first number she had ever said as hers". The briefing mission beat already has "Twenty-four is the number I want", and the `say` on `residents_south` gives "Sixteen south of the Cut" before it. No change proposed; the lead may want the briefing clause looked at.
  3. Audit finding A-21 names "Thirty residents of the city's south edge have been told to cross the Cut" (briefing situation). Not ruled in the story, and the passage keeps the wording. The lead's call.
- **Order:** stays.

`[shipped]` checks: "The ring road is ours, and the Cut is still a road people can cross. It is the second time this war it has had to be." is the debrief victory. "The Cut again..." is the `say` on `ms2_lore_cut` (`shai`). "I will give brigade the number myself." is in the `say` on `most_of_them`. All there.

### 47 · Mina Sahil III — The Harbour (`mina_sahil_3_clearance`)

**Beat.** The harbour square is taken and the south quay levelled with the houses left standing, and Gal spends one look on the one corner worth it. Hook: a ceasefire is agreed that night, with an hour and a Line, and the harbour mouth is on the far side of it.

- **Opening** (no dispatch; briefing situation): keep.
- **Briefing beats:** keep the text; the "I" is Gal's. The notes beat ("The corner I cannot see is the one place here I would spend a look on...") is the priced look the passage gives her.
- **Objective labels:** keep. (5 labels; `last_cell` and `quay_families` are secondaries.)
- **Trigger labels:** keep. (7 labels.)
- **`say` lines:** text keep. Re-voiced `idit` to `gal`: 11 lines (2 objective says, 2 `say_on_fail`, 4 trigger says, 2 wave says, the debrief defeat).
- **Closing** (debrief victory, `shai`): keep. No aftermath; the hook is carried by MS IV's shipped dispatch, and the eight and Gal's check stay prose.
- **Conflicts found in step 2:**
  1. Soft: the `say_on_fail` on `quay_families` ends "and I have the count". MS IV's debrief ends "I have the count, and I will say it", which the story treats as Gal taking Idit's words at the last moment. A fail line one mission earlier uses the phrase first, for people not on the board. The lead's call: leave it, or "I have the number of them".
- **Order:** stays.

`[shipped]` checks: "Two in the harbour mouth, a rifle cell and a missile team, sitting where nobody looks." is the `say` on `last_cell`. "That is the harbour, and there is no more of the city behind it to go into." is the debrief victory. The harbour office line is the `say` on `ms3_lore_quay`. The hook's "an hour and a Line" is MS IV's dispatch. All there.

### 48 · Mina Sahil IV — The Line (`mina_sahil_4_clearance`)

**Beat.** Shai gives back the square he took, brings everything behind the Line and holds his fire at the hour, while eight of the taken walk in at the north crossing. Gal says Idit's line in Idit's words. The closing exchange follows: Shai says the number once.

- **Opening** (dispatch, 168): keep. It never mentions the eight.
- **Briefing beats:** **amend** the execution beat, under ruling A-22 (item 47). Today: "The terms name eight of the people taken at First Light, the last they name. Four walk to the north crossing at the start and four at three minutes, and they come in once one of ours is within four tiles." The audit's wording for the eight: "Eight of the people taken at First Light are being walked to the north crossing, four now and four at three minutes." (116). The audit's first sentence ("The terms take effect at the hour, and from then nothing of ours stands west of the Line") is already in the situation beat, so only the sentence about the eight needs to change, keeping "and they come in once one of ours is within four tiles". The matching `briefing` string changes with the section.
- **Objective labels:** keep. (5 labels; `every_one` is a secondary.)
- **Trigger labels:** keep. (10 labels; the longest is exactly 48.)
- **`say` lines:** rewrite on objective `every_one`, under A-22: "All eight are in." (17), was "All eight are in. That is every one the terms named." Re-voiced `idit` to `gal`: 10 lines (2 objective says, 1 `say_on_fail`, 3 trigger says, 3 wave says, the debrief victory).
- **Closing:** debrief victory (`idit` to `gal`) keep the text: "...I have the count, and I will say it." Aftermath (231): keep.
- **Conflicts found in step 2:**
  1. The debrief defeat (`shai`): "The terms asked three things of us at the Line, and we did not bring all three." The three are the force back, the Conduct floor and the six brought in, so the walk-in is again counted as a term. The audit did not list this line. Smallest fix: "Three things were asked of us at the Line, and we did not bring all three." The lead's call.
- **Order:** stays.

`[shipped]` checks: "The first four are walking to the north crossing from the harbour mouth. Nobody is walking with them." is the `say` on `ms4_first_walk`. "That is the hour. Hold your fire on everything west of the Line." is the `say` on `ms4_the_hour`. "I have the count, and I will say it." ends the debrief victory. The aftermath's "It was a stop, and nobody said it was more" is there. All there.
