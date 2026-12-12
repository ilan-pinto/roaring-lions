# Naming audit: the Marj arc, the Long Ground design docs and *The Count*

**Date:** 2026-12-11 · **Author:** `campaign-historian` · **Issue:** GH-2153 · **Status:**
**report only, for the lead's ruling.** This file changes nothing. The owners of the story, the
missions and the docs apply whatever the lead rules. Ruling 6, point 7 holds until then: no Marj
text changes before the ruling.

**Naming rule for this page.** This page names nothing real. The reference is called *the real
war* or *the real event*, and real patterns are described generically. Where a document names
real things, this page gives its section and line and the class of the name, never the name.

**What was read, and at which commits.**

| source | commit |
|---|---|
| `data/missions/*.json`, `data/locales/en/missions.json`, `packages/app/src/i18n/en.json`, `data/campaign/world.json`, `data/campaign/countries.json`, `data/store/*.md` | `origin/dev` at `2b379a42a` (the working tree is the same commit) |
| `docs/campaign/the_long_ground/dossier.md`, `transposition.md`, `arc-outline.md`, `act-iv-lead-decisions.md` | `origin/dev` at `2b379a42a` |
| `docs/campaign/d12-options.md` §0 and §1 (ruling 6), plus the PR's own `dossier.md`, `civilian-drama.md` and the key mission lines | `origin/claude/gh2076-d12-options` (PR 2137, not merged) |
| *The Count*: `docs/campaign/story/README.md`, `arc.md`, `options-m1.md` | `086884b14` (PR 2179, GH-2176, not merged), read from copies; line numbers are those of that commit |

All line numbers are at the commits above. PR 2137 carries the D3 writing pass (GH-2075), which
rewords most of the mission strings quoted here (`missions.json` differs on about 860 lines
there). Each finding's operative phrase survives on that branch (the clinic yard, the relief
depot's walled yard, "toward the border", "told to cross the Cut", the two blocks ten tiles
apart), with two exceptions: JN I's evacuation line is reworded with the same sense (A-21 still
holds, but its quote is stale there), and Mina Sahil IV's "the last they name" is already gone
(the line becomes "They name eight of the people taken at First Light, who walk to the north
crossing..."), so A-22's second point and A-23's "sharper edge" are moot once PR 2137 merges.

---

## 1. The rules applied

| id | rule | file and section | operative text (short) |
|---|---|---|---|
| **G2** | the fiction | `docs/GDD.md` §2, line 25; *Voice*, line 54 | "All geography, factions, and place names are **fictional**"; language is "the one real-world marker the game admits" |
| **N1** | place names | `docs/campaign/storyline.md` §2.4 rule 1, line 241 | "fixed by GDD §2 and `data/campaign/world.json`" |
| **N3** | name screening | §2.4 rule 3, line 247 | a personal name is checked "against a real public figure of that full name" |
| **N4** | KDF names | §2.4 rule 4, line 251 | KDF personal names "sit in the register the materiel uses" |
| **N5** | never real | §2.4 rule 5, line 253 | "**Never** a faith, ethnicity, nationality, real place or real insignia"; "accent, language and idiom all carry it" |
| **N6** | names admitted | §2.4 rule 6, lines 259-264 | real equipment, real unit names and "the brigade's number" are admitted; "the name of a real operation stays out" |
| **C1** | the register | `docs/campaign/civilian-drama.md` §9.1 rule 1, line 659 | "A number, never a method" |
| **C4** | the taken | §9.1 rule 4, line 670 | "Nobody taken is ever said to be hurt, used, traded or threatened" |
| **C7** | the taken are fictional | §9.1 rule 7, line 678 | "a count and a place, never a name, an age, a job or a story, and never a paraphrase of a real person or a real event" |
| **C8** | nothing real | §9.1 rule 8, line 681 | "No real place, people, operation, date or faith" |
| **CW** | words not to use | §9.1, line 705 | includes "ransom, deal, trade, exchange, price (for people)" and "any real place, operation or date" |
| **ND** | the rules of the fiction | `.claude/agents/narrative-designer.md`, line 43 | "No real place, faith, ethnicity, nationality, accent, idiom or insignia" |
| **R6.2** | the repo, not just the game | ruling 6, point 2 (`d12-options.md` §0, PR 2137) | "the real reference leaves the public docs as well" |
| **CH** | operational shape | `.claude/agents/campaign-historian.md`, lines 36-37 | a rescue is a fictional rescue "whose operational shape ... echoes the record" |

**A tension between two of these.** CH admits the echo of a real operation's *shape*. C7 forbids
the *paraphrase* of a real event. Nothing in the rules says where one ends and the other begins.
Several findings below sit on that boundary, and A-8 asks the lead to draw it.

## 2. Severity key

- **blocks**: must change before the store page goes live. Either the item states or keys a real
  reference in public, or a player-facing beat reproduces a contested real claim closely enough
  that the store's "every place, faction and person in it is invented" would not survive a
  reader who knows the real war.
- **should change**: the item touches a rule, or tightens a resemblance, and has a cheap fix. It
  does not stop the store page.
- **fine as is**: read against the rule and clear. A hedge says what would break it.

---

## 3. Findings

### 3.1 The design documents

**A-1 · blocks** · `docs/campaign/the_long_ground/dossier.md`, line 9, lines 22-23, 29-30,
44-159 (§1-§7). §9 (lines 177-187, the deny-list) is treated separately in A-4
- **Text:** line 9: "breaks the public operational record of the [real war, named, with its
  years] into phases and beats"; line 23: "Places, formations and operation names do appear".
- **Rules:** G2, N5, C8, R6.2.
- **Reasoning:** by design, the body is a designer's record that names the real war, its cities,
  quarters, camps, crossings and corridors, real formations and services, real operation names,
  real agencies, real dates and real news outlets. Its source links carry the same names in their
  URLs, and line 11 points to a path in another repository. The file sits in a source-available
  repository beside the shipped content it keys (A-5, A-6), so the store's sentence "every place
  ... is invented" can be checked against it. PR 2137 leaves 39 matching lines in the file.
- **Fictional alternative:** take the body out of the public tree and keep it where line 11's
  brief already lives, in the lead's private coordination store. In its place, leave a stub
  holding only the beat ids, each with a one-line generic shape ("P1-c: a city is encircled";
  "R2: a night raid on an upper floor"), and no names, dates, outlets or links. This is
  forward-only: ruling 6 point 13 keeps git history as it is.

**A-2 · blocks (resolved by PR 2137 on merge)** · `dossier.md` line 38 (§0); `docs/campaign/storyline.md` line 47 (the D12 row)
- **Text:** line 38: "**P0. The surprise attack, [real date].** This is the structural reference for
  First Light".
- **Rules:** G2, C8, R6.2.
- **Reasoning:** this names the real opening and its date, which ruling 6 retired. PR 2137
  retires P0 and rewrites the D12 row.
- **Fictional alternative:** as applied in PR 2137: P0 is retired ("First Light follows no real
  event ... the night the Beit Sahwan road was cut"), and the D12 row describes the fiction's own
  event with no real reference. After the merge, confirm that both lines read so.

**A-3 · blocks** · `dossier.md` lines 135-137 (§6, R1 to R3)
- **Text:** R1 "freed one soldier taken on the first day", with a source URL whose slug describes
  the person; R3 "one team's commander was mortally wounded"; R2 "killed the guards".
- **Rules:** C7 ("never a paraphrase of a real person"), and the dossier's own rule at line 17 ("No
  captive is named"). The historian brief's hard rule bars any real person, alive or dead.
- **Reasoning:** these go past operational shape to particulars of identifiable real people: a
  freed captive described by a link's wording, and a real soldier's death. If A-1 is applied they
  leave with the body. If the lead keeps the dossier public, these lines go first.
- **Fictional alternative:** reduce each row to time of day, building type, number of sites,
  cover and extraction. Delete R1's link, R3's casualty clause and R2's "killed the guards".

**A-4 · should change** · `dossier.md` lines 177-187 (§9, the deny-list) and 189-196
- **Text:** "Every real proper noun in this dossier that must never appear".
- **Rules:** G2, R6.2.
- **Reasoning:** the guard needs the list, but as prose in a design doc it is the densest roll of
  real names in the repo. It also records a rejected fictional candidate next to its real
  namesake (line 183). Lines 189-196 (the brigade's number, `yahalom_squad`) are admitted by N6.
- **Fictional alternative:** move the list into a guard test that greps the docs and data, the
  pattern `tools/src/store_copy.test.ts` already uses for the store copy. A test's ban list is an
  instrument, not a key. Drop the rejected-candidate note.

**A-5 · blocks** · `docs/campaign/the_long_ground/transposition.md`: §1 table lines 25-33, §2
lines 48-57, §3 lines 63-79, §4 lines 90-95, §6 lines 120-129, §7 lines 135-144
- **Text:** line 28: "the hospital becomes a *clinic* ..., and the aid agency's headquarters
  becomes a *relief depot*"; line 31: "the border city, its crossing and the border corridor";
  line 29: "the dividing corridor".
- **Rules:** R6.2, C7.
- **Reasoning:** the file names nothing real and passed its own grep. But it is a lookup table
  from every shipped town, mission and feature to a real city, phase, raid or contested claim,
  each described closely enough that any public source resolves it. It is a public key to the
  real reference, which is what R6.2 removes.
- **Fictional alternative:** move it with A-1. Or keep a fiction-only version: delete the "real
  feature" and "real shape" columns and keep the "fictional feature", "mechanic" and "kept for
  play" columns, so that each row explains a design choice without its source.

**A-6 · blocks** · `docs/campaign/the_long_ground/arc-outline.md` lines 22, 24 ("real phases 1
to 3", "real phases 4 and 5"), 27-29, 52-53, the headings at 139, 185, 200, 237 and 260
("real phase N"), and the `beat` column of the §2 tables (lines 81-112)
- **Text:** line 52: "the only plot that tells *the whole story* the lead asked for in the order it
  happened"; line 29: "asserts no real parallel".
- **Rules:** R6.2, C7.
- **Reasoning:** the outline declares one-to-one correspondence, mission by mission, and its own
  line 29 contradicts its line 52. Together with A-5 it states the mapping that the shipped text
  only implies.
- **Fictional alternative:** cut the `beat` column and the "real phase" headings, and title the
  sections by town ("Qasr Liwan: the city"). Replace line 52's reason with the design reason the
  outline already gives elsewhere: a winter's offensive, a withdrawal and a return.

**A-7 · should change** · `transposition.md` line 50 and lines 85-86
- **Text:** line 50: "P0, the attack | ... settled canon, D12"; line 86: "soldiers from the
  overrun outpost and families from the villages".
- **Rules:** C7, R6.2 (ruling 6 retired D12's reference and removed soldiers taken from play).
- **Reasoning:** these are stale after ruling 6. Its "Not applied, on purpose" list names this
  file as left for the audit.
- **Fictional alternative:** line 86: "The taken are fictional people, introduced at First Light:
  residents of the villages round the wire". Drop the P0 row, or reword it as "First Light, the
  night the Beit Sahwan road was cut (shipped)".

**A-8 · should change** · `.claude/agents/campaign-historian.md` lines 36-37, against `civilian-drama.md` line 678
- **Text:** "whose operational shape (night or day, apartment or tunnel, cover fire, extraction)
  echoes the record" against "never a paraphrase of ... a real event".
- **Rules:** CH and C7.
- **Reasoning:** A-12 to A-22 all turn on this boundary, and nothing written defines it.
  Ruling 6 applied an implicit test to the opening: a combination of particulars is a paraphrase
  even when no single string is.
- **Fictional alternative:** a written test, added to both files: *a beat may keep a real
  operation's shape only if (a) it changes at least two of the identifying particulars (the count
  of people, the building, the time of day, its place in the campaign's order), and (b) it
  asserts nothing in a claim the record calls contested.* Each finding below applies that test.

### 3.2 The Marj arc as shipped

**A-9 · should change** · `data/campaign/world.json` line 9 and `data/campaign/countries.json`
line 1198 (`"name": "The Marj Strip"`); `docs/GDD.md` lines 33 and 42
- **Text:** "The Marj Strip", with the blurb "A dense enclave between the sea and Kedem's coastal
  plain" (`world.json` line 12).
- **Rules:** N5, G2.
- **Reasoning:** a coastal enclave called "<name> Strip" follows the naming pattern of the real
  territory. The name is not real, but the pattern points at the reference on the campaign board,
  which is the first thing a store screenshot shows.
- **Fictional alternative:** "The Marj" (the shipped text already says it everywhere else) or
  "The Marj Coast". That is two data strings plus the GDD rows, and the id `marj` stays.

**A-10 · should change** · `data/campaign/world.json` line 46 (`"name": "Khan Rafid"`) and the
four mission names (`khan_rafid_*`); first noted at `transposition.md` line 30 and `arc-outline.md`
line 539 (L-9)
- **Text:** "Khan Rafid".
- **Rules:** N1, N5.
- **Reasoning:** the dossier's own census notes that the name joins elements of two real city
  names in the same theatre, and the transposition makes the town stand for one of those cities.
  It is the most direct touch of the naming rule in shipped data. L-9 deferred it ("Raise it
  separately").
- **Fictional alternative (process only):** keep the id `khan_rafid` (it is in URLs and saves) and change the
  display name to a newly coined one. The name must share no element with any real city in the
  theatre, and it is screened under N3 and by the native-speaker reviewer before it is written
  down. This audit coins no candidate, because a name proposed without that screening is the
  failure being reported.

**A-11 · fine as is** · *the Cut*: `data/locales/en/missions.json` lines 2161, 2163 and 2174 (QL II),
and every later use
- **Text:** "the road has a name before it has a checkpoint: the Cut. It will divide the Marj for
  the rest of the war."
- **Rules:** N1, C8.
- **Reasoning:** a held corridor that splits a territory is a common operational pattern. The
  name is a plain English noun, and the shipped text gives it no length, bases, number or
  demolition along it.
- **Hedge:** keep it that way. Never give the Cut a length, a road number, a base on it or
  buildings cleared beside it. The real corridor's distinguishing facts are exactly those.

**A-12 · fine as is** · QL I *One House*: `missions.json` lines 2101-2106
- **Text:** "one of the people taken at First Light is inside it"; "Nobody had come back out of
  this city before tonight".
- **Rules:** C7, CH.
- **Reasoning:** the shape (one person freed at night in the first ground days) is generic. Since
  ruling 6 the person is a civilian with no role (L-16), which removes the real particular.
- **Hedge:** never give the person a role, rank, sex or age.

**A-13 · fine as is** · QL III *The Pause*: `missions.json` lines 2217-2221 and 2240
- **Text:** "A pause was agreed at midnight ... four of the people taken at First Light are to be
  walked out to the open ground beside it and handed back"; "There is no second handover."
- **Rules:** C4, CW, C7.
- **Reasoning:** a handover during a short pause is a pattern of many conflicts. The shipped
  text has no exchange, no daily batches, no aid convoy and no stand-down of aircraft, which were
  the real truce's particulars. The taken are not a term of a trade.
- **Hedge:** keep every one of those out. Never write "exchange", "in return" or "for each", and
  never let the pause run for days.

**A-14 · blocks** · QL IV *The Clinic Yard*: `missions.json` lines 2287-2309 (the source is
`data/missions/qasr_liwan_4_clearance.json` lines 3, 31, 152 and 181)
- **Text:** "The shaft mouth is in the clinic yard, the open ground inside the compound's west
  wall"; the mission's name.
- **Rules:** C7, C8, A-8's test (b).
- **Reasoning:** this maps the single most contested beat of the real war's first phase: forces
  encircled a medical compound and entered it over a disputed claim that enemy works lay beneath
  it. Moving the shaft "to the yard" changes the wording but not the shape. A tunnel mouth inside
  a medical compound's walls, defended by firing positions round it, still enacts one side of the
  dispute, and the city's ring (QL II) and the pause (QL III) come just before it, in the real
  order. L-11 kept it knowingly. On the store's own claim, this is the beat most likely to be
  read as a real event.
- **Fictional alternative:** put the shaft outside any medical compound, in a non-protected
  walled yard across the lane (a bus yard, a builder's yard), with the clinic as the flagged
  neighbour whose forecourt people still walk out. The Conduct decision is unchanged: the east
  position is still three tiles off the clinic's wall. The briefing becomes "The shaft mouth is in
  the bus yard across the lane from the clinic's west wall". Rename the mission *The Bus Yard*, and
  re-word the objectives at lines 152 and 181. Whether the map's zone moves or is only
  re-described is the level-scripter's call.

**A-15 · blocks** · QL V *The Pumps*: `missions.json` line 2348 (`briefing`)
- **Text:** "One deep route comes up inside the relief depot's walled yard. The depot is not the
  target".
- **Rules:** C7, C8, A-8's test (b).
- **Reasoning:** this maps a second contested claim from the same phase: that a tunnel ran under
  an international relief agency's headquarters, which the agency denied. A relief compound with
  an enemy route surfacing inside its walls reproduces the claim, even though the text says
  "not the target". L-12 says "no agency named or implied", but the institution's type is the
  implication.
- **Fictional alternative:** the route comes up inside the walled yard of a lived-in block or a
  bakery: flagged and civilian, with no humanitarian identity. "One deep route comes up inside the
  bakery's walled yard. The bakery is not the target, and that route can be read and charged from
  outside its wall." One field changes. Story note R-2 becomes moot.

**A-16 · should change** · the order of the arc: QL I to V (`missions.json` 2101-2349); DA III
`aftermath` (716) and BT I `dispatch` (337); JN IV `aftermath` (1161); MS I `dispatch` (1529)
- **Text:** "The brigades went home in the spring, and one battalion stayed on the Cut"; "A
  ceasefire took hold that week. The brigade went back to a strip along the Kedem side, and the
  residents came home"; "The ceasefire ended the way the first pause did, all at once".
- **Rules:** C7 (paraphrase of a real event), and the reasoning ruling 6 applied to the opening.
- **Reasoning:** no single string here identifies anything. As with D12's rows 1, 5, 7, 10 and 11,
  the combination is what maps. The arc runs the real war's sequence beat for beat and in order:
  ring, corridor, a pause with a handover, a compound raid, flooding and a relief-compound tunnel,
  a spring withdrawal leaving one force on the corridor, the border, a return to reconstituted
  ground, a ceasefire and withdrawal to a buffer, the ceasefire breaking suddenly, capture and
  hold, the city again, and a ceasefire on a line. The flooding beat alone (the water filling the
  shallow tier and not the deep one) is a generic counter-tunnel method and is fine.
- **Fictional alternative:** break the one-to-one order in two or three places, cheaply. Apply
  A-14 and A-15, which removes the two most specific Phase 1 beats. Cut MS I's "the way the first
  pause did" so the two ceasefires do not rhyme. Change JN IV's "went back to a strip along the
  Kedem side" to "pulled back to the fence posts" (or say nothing of where the brigade went).

**A-17 · should change** · KR IV *Second Floor*: `missions.json` lines 1441-1451; the source
`data/missions/khan_rafid_4_clearance.json` lines 3, 33, 37, 117, 147, 340, 348, 360, 365 and 447
- **Text:** "Two of the people taken at First Light are held on the second floor of a block in the
  upper souk"; the name *Second Floor*; the strike as covering fire.
- **Rules:** C7, A-8's test (a).
- **Reasoning:** this keeps every identifying particular of one real raid: night, two captives,
  an upper storey of an apartment block, guards at the windows, and air strikes as covering fire
  for the extraction. Test (a) fails: nothing was changed. *The Count* (R-6, A-24) now ties a
  captive's death to this raid, which raises its weight.
- **Fictional alternative:** keep the mission and its decision (where the strike lands). Drop the
  storey and change one more particular: rename it *The Stair Door*, change "second floor" to
  "upper rooms" in the nine strings that name the floor, and either make the count three or move the raid to dusk.

**A-18 · should change** · BT III *Two Houses*: `missions.json` lines 415-424 (the source
`data/missions/bir_tarsha_3_clearance.json` line 32)
- **Text:** "Two apartment blocks stand ten tiles apart in the camp quarter, with two of the people
  taken at First Light in each"; the name *Two Houses*.
- **Rules:** C7, A-8's test (a).
- **Reasoning:** day, two apartment buildings close together, two captives in each (four),
  simultaneous entry and a heavy firefight on the extraction: this is the signature of the most
  widely reported real rescue, whose harm to civilians is contested. The design moved it to
  another town (D-4), which changes only its place, and that place is fictional anyway.
- **Fictional alternative:** keep the split-or-sequence decision and change the signature: three
  taken, two in one block and one in a vehicle yard behind the second, or two blocks of which the
  second holds the guards' reserve and not the taken. Rename the mission (*The Camp Lane*). The
  Conduct numbers (14 a hit, 15 the line) stay.

**A-19 · should change** · BT V *Under the Fence*: `missions.json` lines 520-521 (the source
`data/missions/bir_tarsha_5_subterranean.json` line 33); BT I and BT II's Badlands lines (336,
337, 380)
- **Text:** "Five routes run under the Fence Road toward the border. One was dug wide enough for a
  truck"; the Badlands as "a fence that nobody fires across".
- **Rules:** C8, A-8's test (b).
- **Reasoning:** routes "toward the border" of a neutral neighbour, one of them truck-wide,
  reproduce a claim the record calls contested: cross-border smuggling tunnels, disputed by the
  real neighbour and by investigation. The story's R-1 already keeps the road away from the
  Fence, for this reason. The shipped "toward the border" undoes that. It is rated below A-15
  because a route toward a fenced border is a generic smuggling shape found in many theatres,
  while a route surfacing inside a relief agency's compound reproduces one contested incident.
- **Fictional alternative:** "Five routes run under the Fence Road between the gate and the east
  works", so that they feed the strip's own posts. Keep "wide enough for a truck" (a vehicle-wide
  route is not the contested part) and the neutral Badlands.

**A-20 · fine as is** · BT I, II and IV (the Gate, the Fence Road, *The Blade Line*) and BT V's
block commander: `missions.json` lines 336-337, 380, 470 and 531-547
- **Text:** "Four D9s are yours for this"; "A hamlet stands north of the belt ... Do not answer
  into a house"; "The block commander is pulling north".
- **Rules:** N6 (the D9 is admitted equipment), C7, the historian brief's civilian rule.
- **Reasoning:** the dozer mission deliberately inverts the contested real element: the raze zone
  holds enemy works only, and the inhabited hamlet is flagged. The commander is a nameless job
  title. Only the structural hinge is kept (the commander falls and the remnant goes north),
  never the manner of a real death.
- **Hedge:** a raze zone never includes a house; the belt is never "widened"; the commander
  never gets a name or a drone-and-tank-round death.

**A-21 · should change** · evacuation orders: JN I `missions.json` lines 940 and 943; JN II 1010
and 1012; MS II 1608 and 1610; `arc-outline.md` lines 242 and 268-269
- **Text:** "The evacuation order is in force and the residents leave by the order road"; "Thirty
  residents of the city's south edge have been told to cross the Cut, by the road the first
  winter's residents took".
- **Rules:** C7, A-8's test (b).
- **Reasoning:** people moved south across the corridor under orders, along the same road as the
  first winter, mirrors a real policy whose purpose the record calls contested. The game frames it
  as protection, and scores it, but "the order" and "told to cross" carry the real policy's
  wording.
- **Fictional alternative:** the residents leave ahead of the fighting by a road the brigade keeps
  open: "The residents are leaving by the south road, and fourteen of them reach its south end
  inside five minutes"; "Thirty residents of the south edge are leaving for the Cut". The zone id
  `order_road` can stay. Only its player-facing name changes, to *the south road*.

**A-22 · should change** · MS IV *The Line*: `missions.json` lines 1790, 1794 and 1814 (the source
`data/missions/mina_sahil_4_clearance.json` lines 31, 43 and 227); story `README.md` lines 1016 and
1024
- **Text:** "The terms name eight of the people taken at First Light, the last they name. Four walk
  to the north crossing at the start and four at three minutes"; "That is every one the terms
  named."
- **Rules:** C4 ("traded"), CW ("deal, trade, exchange"), C7.
- **Reasoning:** a ceasefire that withdraws one side to a marked line and, by its terms, opens a
  timed window for staged releases of captives is the real war's ending, closely. "The terms
  name" makes the taken a term of a settlement, which is the trade C4 bars, and "the last they
  name" sets up the real aftermath's remainder (A-23). PR 2137's D3 pass already drops "the last they
  name"; "They name eight" still makes the taken a term, so the finding stands. The Line, the hour and the walk back are
  fine on their own.
- **Fictional alternative:** separate the release from the terms. "The terms take effect at the
  hour, and from then nothing of ours stands west of the Line. Eight of the people taken at First
  Light are being walked to the north crossing, four now and four at three minutes." Change line
  1814 to "All eight are in." In the story, change "Eight of the taken were named in the terms" to
  "Eight of the taken were to be walked to the crossing".

### 3.3 *The Count* (`086884b14`)

**A-23 · fine as is (required read: R-4)** · the remainder on the board: story `README.md`
lines 1037-1057 and 1337-1341; `arc.md` lines 657 (D-7) and 678; shipped `en.json` line 1229
(`debrief.closing.3`) and `world.json` line 5 (`taken: 32`)
- **Text:** "Gal had written nine still out. Eight of them nobody had news of"; "Nine did not come
  in at First Light".
- **Rules:** C7, C8.
- **Reasoning:** people still held when the firing stops is the arithmetic of any conflict that
  has captives, and the board's figures are the game's own. The emphasis (O-6) makes the ending
  echo the real aftermath by theme, not by event. Its sharper edge comes from MS IV's "the last
  they name", and A-22 (and PR 2137's D3 pass) removes that.
- **Hedge:** the figures 32 and 9 never change to match a real reported count. No line says the
  remainder is "held", "being negotiated" or "expected back".

**A-24 · should change (required read: R-6)** · a soldier's mother taken and dying in
captivity: story `README.md` lines 77-85, 129-136, 381-383 (prose: "She had been killed there in
midwinter"), 391 (in game, KR IV `aftermath`: "She did not live to the thaw"), 1344-1356 (R-6),
1385 (O-9) and 1387 (O-11); `arc.md` line 711
- **Text:** "The two had been held with a woman from their lane. She did not live to the thaw."
- **Rules:** C7 ("never a name, an age, a job **or a story**"), C4 ("Nobody taken is ever said to
  be hurt"), C1.
- **Reasoning:** the lead kept this (O-11), and the audit reports it as asked. On the rules'
  face it breaks C7, because this captive has a story (relation, village, place held, death), and
  C4, because the public prose says "killed". It also stacks real particulars: a captive dying in
  captivity, the news brought out by captives freed in a raid (A-17's raid, which already keeps
  every real particular), and a relative serving at a post beside the attacked villages. R-6 calls
  it "the closest this story comes to the real reference", and that is accurate.
- **Fictional alternative:** either (a) the O-11 fallback in game: she stays on the board and
  nobody brings news, and the prose drops "killed"; or (b) if the lead keeps the death, amend C4
  and C7 with a named exception first, so that canon and rule agree, and decouple the news from
  the rescue. The word reaches Idit through a brigade list after the winter, not from the two freed
  at KR IV. In both cases the prose says "did not live to the thaw", never "killed": the story
  README sits in the public repo too.

**A-25 · fine as is (required read: R-7)** · a battalion lost to observed rockets in one night:
story `README.md` lines 627, 631-634 and 652 (UZ I `dispatch`), and 1357-1360
- **Text:** "Twenty minutes of rockets, every one where somebody could see it fall. Gal called One.
  Then Two. Then Three. By first light nobody answered."
- **Rules:** C8, C7 (C1 does not bind soldiers, but the line keeps to it).
- **Reasoning:** a unit struck in its harbour by fire called from a hidden observer is a pattern,
  not an event. The scale is beyond any single real strike, no number of dead is given, and the
  battalion has no real number or name.
- **Hedge:** never give the battalion a number, a date or a count of dead, and never place the
  night at the front's opening.

**A-26 · fine as is (required read: the name Gal Sela)** · story `README.md` lines 87-95 and
1362-1369
- **Text:** "Gal Sela, the voice on the net. A lieutenant, the watchkeeper of Shai's battalion".
- **Rules:** N3, N4, N5.
- **Reasoning:** the story's screen (9 Dec 2026) found the full name used only by private
  academics and professionals. One independent search on 11 Dec 2026 agrees: no public figure and
  no figure of any armed group has that full name. *Sela* ends a well-known actress's name, which
  the lead accepted with O-10 (README 1368-1369). This audit's search also found *Gal* as the
  first name of a different well-known actress; O-10 did not cover that, so it goes before the
  lead rather than being treated as accepted. Neither resemblance is a figure of the real war. The name is
  in the KDF register (N4), and neither word is a place, faith or insignia.
- **Hedge:** before recording, the native-speaker reviewer (L-2's process) also reads the name
  against public memorial and casualty lists of the real war. That is a human check. An agent
  should not compile those lists.

**A-27 · should change** · the tutorial's goodbye: story `README.md` lines 129-131 and 136 (in
game, the `Working Up` `aftermath`); `options-m1.md` lines 30-33
- **Text:** "That weekend Idit went home. On the Sunday, before light, her mother walked her to the
  end of the village ... 'Next weekend,' Idit said."
- **Rules:** N5 and ND ("idiom carries nationality"), C8 (date).
- **Reasoning:** weekend leave that ends before light on a Sunday is one real nation's calendar,
  an idiom marker the rules keep out. "Next weekend" in the week the war begins also points the
  opening at a weekend morning, which is the real event's day.
- **Fictional alternative:** "On the last morning of her leave, before light, her mother walked
  her to the end of the village, where the lane starts down to the road. 'Next leave,' Idit said.
  It was the last thing they said to each other." (Roughly the same length, well inside 240.)

**A-28 · fine as is** · R-1, R-2, R-3 and R-5: story `README.md` lines 1331-1343; `arc.md` lines
675-679
- **Text:** "the road never crosses the Fence"; "nothing from the road is placed at Qasr Liwan V's
  relief depot"; "Sahim never appears in the pause, the terms at the Line or any handover";
  "answering questions at brigade".
- **Rules:** C7, C8, C4.
- **Reasoning:** each guard keeps a contested or real shape out: a neutral neighbour as conduit,
  aid diversion, a prisoner in a release, and interrogation. All four hold in the text.
- **Hedge:** R-1 holds only if A-19 lands, because the shipped "toward the border" works against
  it. R-2 becomes moot if A-15 lands. Option C (unheeded warnings) was rejected, and it stays
  rejected.

### 3.4 Outside the three documents (seen while checking; not a full audit)

**A-29 · blocks** · per-map keys to real places: `docs/superpowers/specs/2026-12-01-map-backdrops-design.md`
lines 25 and 97-132; `tools/backdrop/regions.json` (36 lines, among them 156, 177-198 and
226-254); `.claude/skills/levant-terrain/references/game-mapping.md` lines 57 and 71-74
- **Text:** each Marj map's `region` names the real city, quarter or town it "stands for". Line
  118 of the spec and line 74 of `game-mapping.md` key `marj_perimeter`, First Light's map, to the
  real territory's perimeter zone and the real neighbouring state's border farmland, with a
  communal-farm compound.
- **Rules:** R6.2, G2.
- **Reasoning:** these are keys of the same kind as A-5, for art direction. The `marj_perimeter`
  rows key the opening's map to the opening's real geography, which is within ruling 6 point 2
  itself, and PR 2137 did not reach them.
- **Fictional alternative:** a map's `region` becomes a terrain class ("sandy coastal plain with
  sandstone ridges, citrus and eucalyptus rows, dense low-rise town"). Real-region photo
  references stay in the skill at region level, never keyed per fictional town.

**A-30 · should change** · the store copy: `data/store/en.md` line 18 (and the rule comment at line
4; the guard `tools/src/store_copy.test.ts` lines 20-25 pins the same phrase in four languages)
- **Text:** "in the fictional land of Kedem, inspired by modern [named real region] conflicts".
- **Rules:** G2 (a real place), against ruling 6's a1 advisory ("its themes are drawn from modern
  conflicts") and point 5 (the README's "inspired by" sentence becomes the neutral store
  sentence).
- **Reasoning:** an earlier ruling (GH-1378 Q8) requires this line, and ruling 6 chose a neutral
  sentence for the same page. The two rulings disagree on the one surface this audit gates.
- **Fictional alternative:** "in the fictional land of Kedem, drawn from modern conflicts", the
  a1 wording, in all four languages, with the guard updated in the same change. This needs the
  lead, because it reverses a ruling.

---

## 4. Summary

**Counts by severity (30 findings).**

| severity | count | ids |
|---|---|---|
| blocks | 8 | A-1, A-2 (resolved by PR 2137 on merge), A-3, A-5, A-6, A-14, A-15, A-29 |
| should change | 14 | A-4, A-7, A-8, A-9, A-10, A-16, A-17, A-18, A-19, A-21, A-22, A-24, A-27, A-30 |
| fine as is | 8 | A-11, A-12, A-13, A-20, A-23, A-25, A-26, A-28 |

The eight blocks come down to four fixes: take the dossier body out of the public tree and strip
the mapping columns from the two arc documents (A-1, A-3, A-5, A-6; A-2 is resolved by PR 2137); move the Clinic Yard's shaft out of
the medical compound (A-14); give the relief depot's yard a non-humanitarian identity (A-15); and
replace the per-map real-place keys with terrain classes (A-29).

**The top three.**
1. **A-1 (with A-5, A-6):** the dossier names the real war, and the transposition and outline key
   every shipped Marj town and mission to it, in a source-available repo.
2. **A-14:** *The Clinic Yard* puts a tunnel shaft inside a medical compound's walls, reproducing
   the real war's most contested claim. A-15, the relief depot, is its twin.
3. **A-29:** the backdrop region table keys First Light's map to the real opening's geography by
   name, which ruling 6 point 2 already removed from the public docs, and PR 2137 missed it.

**Checked and found clean.**
- **Deny-list scan.** I grepped a deny-list of 62 terms (word-bounded, case-insensitive) over all
  354 JSON files under `data/` (missions, campaign, every locale, units, maps), the five
  `packages/app/src/i18n/*.json` catalogues and `data/store/*.md`: **0 hits**. The list covers six
  classes: real places in the theatre, including the communities attacked at the opening; real
  states and nationalities; real armed groups and agencies; real units and services; real
  operation names and named lines; and the opening's date phrases. To show the grep can fail, the
  same list over `dossier.md` gives **40 matching lines** at `origin/dev` (39 on PR 2137's branch,
  which removes the dated P0 line; A-1 cites the latter).
- **Years.** A scan for the real war's years over `data/locales`, `data/missions`,
  `data/campaign` and `en.json` found 0 hits.
- **The other documents.** The same deny-list over `transposition.md`, `arc-outline.md`,
  `act-iv-lead-decisions.md` and the story's three files found 0 hits each.
- **Admitted names.** The brigade's number, Yahalom and the D9 are admitted by §2.4 rule 6 and
  are not findings.
- **The story's new nouns.** *The Count* adds one proper noun (Gal Sela, A-26) and no place. No
  captive in it is named. Option C, which leaned on the real event's most public pattern, was not
  chosen.

**Not settled here.**
- Where operational shape ends and paraphrase begins (A-8). Findings A-14 to A-22 apply a
  proposed test the lead has not ruled.
- A-30 is two lead rulings in tension, and only the lead can reconcile them.
- About 30 other repo files carry real names (terrain-skill references, specs, `names.md`,
  `naming-retirement.md`). Most are admitted equipment, or region-level art references. Only the
  per-map keys (A-29) were judged. A full repo pass is a separate task.
- Moving the dossier out is forward-only: ruling 6 point 13 keeps git history.
