# HOLD FOR LEAD: ruling 6, storyline D12 (GH-2076)

**Date:** 2026-12-08 · **Author:** `narrative-designer` · **Status:** two drafted options for the lead's
ruling. Nothing here is applied: no mission file, `en.json` key, store copy or other doc changes
until the lead rules.
**Asks:** ruling 6 of `docs/superpowers/plans/2026-12-04-commercial-readiness-plan.md` (item D4).
**Written against:** `dev` at `1e4eff00f`. The D3 writing pass (GH-2075, branch
`claude/gh2075-briefings`, not merged yet) rewrites the same briefings. The b1 lines quote its exact text, so
if that text changes before it merges, b1 must be redrafted, not only rebased. The drafts below use its
three-beat form, so option (b) lands after it.

**Naming rule for this page.** This page names nothing real. The reference is called *the real
event D12 cites (see `storyline.md` D12)* and nothing more.

Line status uses the README contract's words. **live**: shipped data renders it once applied.
**schema**: data could carry it, but nobody has written it in. **engine**: needs code.
**store**: lives outside the game.

---

## 1. What D12 does today

D12 (`storyline.md` §0.2, the lead, 2026-09-03) names the real event as the structural reference
for the opening. It then lists an eleven-part chain, "transposed entirely into the fiction". The
table shows where each part lives in what ships. GH-345 (2026-10-02) cut First Light down to two
problems, and that cut already removed four of the eleven parts from play.

| # | D12 element | where it lives in shipped content (file · field) | in play? |
|---|---|---|---|
| 1 | dawn surprise | `beit_sahwan_breach`: `map.time_of_day` `dawn`; `name` *Beit Sahwan — First Light*; `briefing` and `sections.situation` *"They came at dawn…"*; `dispatch` *"…before dawn…"*; `debrief.victory` *"…at first light…"* | **yes**, close |
| 2 | rocket and mortar cover | none. GH-345 cut the mortar crew (`tools/src/first_light_fence.test.ts:219`). The waves are militia, a charge squad, technicals, RPG teams and motorcycle RPGs. Still planned in `beit_sahwan/design.md` §5.2 (t=0) | no |
| 3 | fence breached at many points | `beit_sahwan_breach`: 7 fence runs in `structures[]`; the briefing's *"two blind faces they will cut straight through"*; wave 1 `say` (Idit) *"Every approach at once…"* | yes, a generic siege |
| 4 | paramotors over the wire | none in First Light (cut by GH-345). Still planned in design.md §5.2 (t=50, t=250). The unit itself ships: `data/units/enemy/paramotor.json` (*Powered Parachute*, Ashwar, air), placed once as a patrolling observer in `beit_sahwan_1_recon` `enemy.garrison` and listed in the sandbox force | not in the opening; the unit is on the roster |
| 5 | base and villages hit at once | `beit_sahwan_breach`: 4 `civilians.groups` (11 people) at the four village corners; triggers `villages_rise` and `they_take_the_south_village` (on first contact), `they_come_for_the_west_families` (150 s) and `the_last_village_goes` (190 s), labelled *"…village rises"*; `dispatch` *"four villages left outside the wire"* | **yes**, close |
| 6 | an outpost overrun | none (cut by GH-345). `data/maps/marj_perimeter.json` keeps the marker `outpost` and the zone `outpost_ground`, which no player text names. `en.json` `freePlay.map.marj_perimeter` says *"with an outpost outside"* | no |
| 7 | families killed and taken | D18 retired the killing, so nobody is killed by script. The taking ships: `the_ring_closes` (`timer_s` 272 → `remove families`, silent; the chrome notice `notice.removed.civilian` reads *taken (n)*); `evac_settlements.say_on_fail`; `debrief.victory` *"Eleven were outside the wire at first light. Two came in."* | **yes** (taken), close |
| 8 | soldiers taken from overrun positions | not in play: the post was cut, and design.md G2 was never built. Only the design docs carry it (`the_long_ground/transposition.md` §4). Later mission text says *people* | no |
| 9 | small groups holding alone | the briefing's *"what is left of the company"* | yes, medium |
| 10 | relief that comes late | `survive_relief` (`survive_until` 300 s) against `evac_settlements` (270 s); the briefing's *"five minutes out"* and *"nobody is coming back for them afterwards"* | **yes**, close |
| 11 | a war that opens as the search for the taken | `data/campaign/world.json` `taken: 32` and the board's `world.hostages.*` keys; `aar.mark.taken`; `beit_sahwan_4_subterranean`'s `hostages` group (4) and its *"out of reach since the first morning"* (`briefing`, `sections.situation`). **17 continuity strings** point back at the opening: those two, and `bir_tarsha_3_clearance` (`briefing`), `khan_rafid_3_clearance` (`objectives[1].say`), `khan_rafid_4_clearance` (`briefing`, `sections[0]`, `objectives[1].say`, `debrief.victory`), `mina_sahil_4_clearance` (`briefing`, `sections[2]`), `qasr_liwan_1_recon` (`briefing`), `qasr_liwan_3_buildup` (`briefing`, `dispatch`, `objectives[0].text`), `wadi_halam_4_village` (`objectives[2].say_on_fail`), `wadi_halam_5_depot` (`aftermath`), plus `en.json` `debrief.closing.3` | **yes**, campaign-wide, close |

**How closely it maps.** On its own, no single shipped string would identify the real event. What
maps closely is the **combination** of rows 1, 5, 7, 10 and 11: a dawn attack on a post and the
villages beside it at once, civilians taken when the ring closes, relief that arrives thirty
seconds too late, and a war framed as the recovery of the people taken. The most distinctive
images in D12 (rows 2, 4, 6 and 8: fire cover, an airborne entry, an overrun post, soldiers taken)
are **already out of play**. They survive in three places: the canon docs, the design plan of
record (design.md §5.2 and §6.2, and script.md's copy-ready fragments, all of which could be
rebuilt), and one roster unit.

**Exposure the lead should also see (outside D12).**
- **Five public docs name the real event outright.** The repo is source-available. They are
  `storyline.md` (the D12 row), `beit_sahwan/design.md` (its D12 row), `the_long_ground/dossier.md`
  (19 lines: it is a record of the real war, written for designers), `docs/legal/age-rating-questionnaire-draft.md`
  (row 1.13, which already raises this question) and `heroes/names.md` (one name-screening note).
- **The later Marj arc borrows the shape of the real war, not just its opening**
  (`the_long_ground/transposition.md`). Shipped examples: a corridor that splits the Marj (*the
  Cut*), a pause in which four of the taken are handed over (`qasr_liwan_3_buildup`), rescue raids
  kept to their operational shape, and ceasefire terms that name the taken (`mina_sahil_4_clearance`).
  **Neither option below touches this**, and question 7 asks whether ruling 6 covers it.
- The README's first paragraph says the game is "inspired by" conflicts in a named real region.

Checked and clean: a deny-list scan of `data/` (missions, campaign, locales) and `packages/app/src/i18n/`
for real proper names found **0 hits**. No player-facing
string names anything real today.

---

## 2. Option (a): keep D12, add a content advisory and neutral store copy

**What changes:** no mission or game text. The store page gets an advisory and neutral copy. An
in-game first-run notice is optional.

**Draft advisory, store page** (status `store`). Pick one:

> **(a1, honest about inspiration, 284 characters)** Content note: this game depicts modern military
> combat, including armed attacks on towns and civilians taken by an armed group. Nothing is shown
> in graphic detail. The story is fiction: every place, faction and person in it is invented, and
> its themes are drawn from modern conflicts.

> **(a2, short, 191 characters)** Content note: modern military combat, including armed attacks on
> towns and civilians taken by an armed group. Nothing is shown in graphic detail. Every place,
> faction and person is fictional.

**Draft first-run notice, in game** (optional, status **engine**: it needs a one-time screen and an
`en.json` key; neither the tutorial step machine nor the briefing can carry it, because First Light
is not the tutorial and the briefing is orders voice). It would show once, before the first campaign
mission after the tutorial (150 characters):

> The campaign that follows is fiction. It opens with an attack on a town, and civilians are taken
> by the attackers; nothing is shown in graphic detail.

**Draft neutral store copy** (status `store`):

> Roaring Lions is a real-time strategy game in which combat is resolved the way it is fought. A
> shot has to be seen, has to hit and has to get through armour before it does any damage. Cover,
> suppression and the ground decide fights more than numbers do.

> Command a brigade of the Kedem Defense Forces across the Sahar Basin, an invented region with
> three fronts. Each front is held by an enemy defined by how it fights: tunnels and ambush,
> long-range fire, or fast raiding columns. Every place, faction and person in the game is fictional.

> Every mission scores your Conduct. Harm to civilians, damage to protected buildings and wasted
> ordnance all cost you, and Conduct alone can lose a mission. The hardest calls are about what
> not to fire on.

**What is NOT said, on purpose:** no real event, date, place, people, faith or flag. No "based on",
"inspired by true events" or "authentic" claim about any real conflict. The taking of civilians is
not used as a selling point or a trailer beat. No villain or unit names. No word from
`civilian-drama.md` §9.1's banned list (*terrorist*, *hostage* and the rest).

**Where each piece would live** (no file is written here):

| piece | where |
|---|---|
| advisory (a1 or a2) | the end of the store page's About text, and its content-description field if the page has one (to be confirmed against the store's current requirements) |
| store copy | the store page's About text. The README's first paragraph is aligned to it (its "inspired by" sentence is question 5) |
| first-run notice | a new `en.json` key and a one-time notice before the first campaign mission (engine slice) |
| credits | nothing: credits carry provenance, not content notes |

**Mission and doc changes: none.** Proof: section 1's table (every D12 element traced to file and
field), the deny-list scan (0 hits), and the grep for the 17 continuity strings, none of which
names anything real. The five docs that name the real event stay as they are unless question 2
says otherwise.

**Platform content-rating and content-survey steps:** to be confirmed by the lead against the
current store requirements. The legal draft's row 1.13 ("based on real events?") must be answered
truthfully under either option. This page makes no claim about any store's or rating board's rules.

**Cost.** About half a day to finish the copy. The store fields are the lead's to fill in. The
optional notice is a small engine slice (one screen, one key, one test).

**Two things the drafts leave out, for the lead to decide.** The advisory does not mention the enemy
unit that detonates itself next to its target (`docs/legal/age-rating-questionnaire-draft.md` row 1.11:
seven mission files, an explosion effect, no gore); adding "and suicide attacks by enemy units" to a1
or a2 would be honest and costs about 35 characters. And row 1.13 also turns on the voices: the
forces speak two real languages, which an advisory that says "themes drawn from modern conflicts" (a1)
reads alongside; a2 avoids that pairing and is the safer of the two on that point (question 11).

**What the advisory protects against:** surprise. A player or reviewer who reads it is not
blindsided by civilians being taken in the first real mission, and it shows the subject was handled
on purpose.

**What it cannot protect against:** the comparison. A store reviewer or press reader still sees the
opening's shape (dawn, the post and the villages attacked at once, nine of eleven people taken,
late relief, a war about bringing them back) and can find the real reference named outright in
the public docs.

---

## 3. Option (b): move the opening further from the real event

**Principle:** the mechanics stay, and only text and canon move. First Light keeps its two
primaries, its four civilian groups, its `remove` at 272 s, its waves and its relief at 300 s. D18
and the Act I spine (the taken, recovered across the act and the war) stay as they are.

### (b1) Primary: "the night the road was cut"

The opening becomes the fiction's own event, built from the villain's doctrine (the digger, human
terrain) rather than from the real event's signature:

| D12 element | in b1 |
|---|---|
| dawn surprise | **changes.** A rising prepared for years under the Marj breaks in **one night**: shafts open under the Beit Sahwan road and the road is cut. The relief comes up it **at first light**, so the name *First Light* survives with a new meaning and its 13 continuity strings need no edit. The mission still plays in the last minutes before dawn, so `time_of_day` is unchanged |
| rocket and mortar cover | **goes** (already out of play; struck from canon and from design.md §5.2) |
| fence breached at many points | **stays** as a siege of one post on every side (the wave line *"Every approach at once"* is kept) |
| paramotors over the wire | **goes** from canon and design.md §5.2. The roster unit is question 3 |
| base and villages hit at once | **changes.** The villages *around the post's wire* fill with cells: it is a post on a road inside contested ground, with the villages around its wire |
| outpost overrun | **goes** (already out of play; struck from canon and design.md §6.2) |
| families killed and taken | **stays** as *taken*, held inside the district (*walked into* Beit Sahwan), not carried *back across the line* |
| soldiers taken | **goes** from canon. Later text already says *people* |
| small groups holding alone | **changes** to a post cut off, not a company broken by surprise |
| relief that comes late | **stays** mechanically (the 30-second gap). The text drops *late*: the column comes when the road allows |
| the search for the taken | **stays**: the Act I spine and the war's |

**Does b1 touch mission logic? No.** No wave, position, civilians group, trigger condition, `remove`,
objective type, count or timer changes, and neither does `time_of_day`. `first_light_fence.test.ts`
and `pnpm playtest` read nothing that moves.

**b1, exact edits (8 required strings, 4 mission files):**

| mission | field | edit | status |
|---|---|---|---|
| `beit_sahwan_breach` | `briefing_sections.situation` | new beat 1 (below) | live |
| `beit_sahwan_breach` | `briefing_sections.mission` | new beat 2 (below) | live |
| `beit_sahwan_breach` | `briefing` | rejoined from the three sections (`notes` unchanged) | live |
| `beit_sahwan_breach` | `dispatch` | new (below) | live |
| `beit_sahwan_4_subterranean` | `briefing`, `briefing_sections.situation` | *"since the first morning"* → *"since the road was cut"* (D3's beat goes from 232 to 231 characters) | live |
| `khan_rafid_3_clearance` | `objectives[1].say.text` | *"since the first morning of the war"* → *"since the first night of the war"* (104 characters) | live |
| `wadi_halam_5_depot` | `aftermath` | *"the same hour of the same day it started"* → *"the hour the relief reached the yard on the Beit Sahwan road"* (171 → 191 characters) | live |

Unchanged in First Light: `name`, both `objectives[].text`, every `say`, `debrief`, and the four
trigger labels (D3's *"Cells move into the … village"* labels fit b1 as written).
**Optional:** `beit_sahwan_1_recon` `briefing` and `sections.situation` (2 strings, below), which state
the spine where the search begins. `en.json` `freePlay.map.marj_perimeter` could drop *"with an outpost
outside"* (1 key; staged chrome locales then lag).

**Draft lines, b1** (D3 form; every beat checked with `briefingBeats`' own splitter):

*First Light*, 493 characters, 3 beats:

| beat | section | voice | line | chars |
|---|---|---|---|---|
| 1 | `situation` | Idit | The shafts opened under the Beit Sahwan road in the night, and the post that kept it open is cut off on every side until first light. The villages around the wire are full of their cells, and the families in them have nowhere else to go. | 237 |
| 2 | `mission` | Shai | Hold the yard until the relief column comes up the road, and bring families inside before the ring closes. Nobody is coming back for them afterwards. | 149 |
| 3 | `notes` | Shai | Send something fast: a family runs for the compound once one of ours is within four tiles, or under fire. *(D3, unchanged: `evacuation.test.ts` pins it)* | 105 |

`dispatch` (narrator, 221 characters): *The Beit Sahwan road, the night it was cut. Four years of digging
under the Marj came up in one night, under the road and all round the post that kept it open. The
senior officer still inside at first light was a captain.*

*Beit Sahwan I* (optional), 541 characters, 3 beats; only beat 1 changes:

| beat | section | voice | line | chars |
|---|---|---|---|---|
| 1 | `situation` | Idit | Nothing in Beit Sahwan is confirmed except that the people taken from the villages were walked into it. The garrison is in the houses, an anti-tank pair is thought to have the east road, and a glance is not an identification. | 220 |
| 2 | `mission` + `execution` | Shai | D3, unchanged | 87 + 94 |
| 3 | `notes` | Shai | D3, unchanged | 137 |

**b1, doc edits:**
- `storyline.md` §0.2 **D12 row**, replaced with: *"**The opening's chain of events** is the
  fiction's own. A rising prepared for years under the Marj breaks in one night: shafts open under
  the Beit Sahwan road, the road is cut, and the post that kept it open is surrounded on every side.
  The villages around its wire fill with cells, and the company holds the yard until the relief
  column comes up the road at first light. The families not brought inside before the ring closes
  are taken into the district, and Act I opens as the search for them. No airborne element, no
  overrun post, no soldiers taken, no fire support. | shown through mechanics and stated in the story
  voice, never depicted; within D18; the lead, ruling 6 (GH-2076)."* D18 is unchanged.
- `beit_sahwan/design.md`: the §0 D12 row (as above), the §1 premise paragraph, and the §5.2
  timeline rows at t=0 (spotter, forward section), 50 and 250 (paramotors), 120 (post overrun) and
  165 (soldier taken), plus §6.2, all marked *retired by ruling 6*. They were already out of the data.
- `beit_sahwan/narrative.md` §2.2 and §2.3, and `beit_sahwan/script.md` §1.2 and §1.7 (the
  copy-ready paramotor and outpost fragments): marked retired, and the as-shipped text recorded.
- `civilian-drama.md` §9.1 rule 7: the last sentence becomes *"The opening is the fiction's own
  (D12)."* In §9.7's "the taking" row, *back across the line* becomes *into the district*.
- `the_long_ground/transposition.md` (P0 row and §4's lead-in, *soldiers from the overrun outpost*)
  and `dossier.md` §0 (P0 marked *no longer the opening's reference*); `docs/legal/age-rating-questionnaire-draft.md`
  row 1.13 and question 3 re-answered.
- Optional, developer-facing: `data/schemas/world.schema.json`, where the `taken` description's
  *"on the first morning"* becomes *"the night the road was cut"*. `world.json`'s 32 stays.
- **GDD:** no amendment needed. §11 never names the reference, and *"the dead of First Light"* and
  *"the company inside the compound at First Light"* still hold. §2's *"opens with a perimeter being
  lost"* still holds. Checked 2026-12-08.

**Locales:** `pnpm locales:en -- --write` in the same commit, because `validate:data` fails on
drift. de, fr, es-ES and ru are **staged** and translate all 8 strings, so **32 translations lag**:
reported, not failing, until they are re-translated.

**Tests that pin this text.** `packages/app/src/ui/loading.test.ts:581` (First Light's beat count:
5 on `dev`, 3 after GH-2075) and `packages/app/src/evacuation.test.ts:101-110` (the flight rule in
the last beat, and the beat count). Landed after GH-2075, b1 keeps 3 beats and the rule verbatim,
so **no test edits**. Landed before it, b1 needs the same two edits D3 makes. Also in scope:
`player-wording.test.ts` (no banned word added), `tools/validate_briefing.mjs` (sections spell the
briefing) and the schema's 240-character limit on `dispatch`, `aftermath` and `say`. Unaffected:
`worldmap.test.ts:415,425` and `first_light_fence.test.ts`.

**Continuity:** 13 of the 17 continuity strings (section 1, row 11, BS IV's two included) say
*First Light* or *the taken* and stay true. The other 4 are edited above (BS IV ×2, KR III, WH V).

**Risk to the spine:** low. The taken, the board count, BS IV's rescue and every later recovery
stay as they are. What the act loses is the sense of being caught at home, so Act I's question
*"can you hold?"* rests on the cut road and not on surprise.

**Effort, in slices:** S1, canon (the storyline D12 row, design.md, civilian-drama, the legal row):
half a day. S2, the 8 strings, `locales:en` and `validate:data`, after GH-2075: half a day. S3,
optional (BS I, the free-play blurb): an hour. S4, history docs (script.md, narrative.md, the Long
Ground pair): half a day. **About two days in all, with no sim, data-logic or art work.**

**Residual exposure after b1:** civilians taken from villages beside a besieged post, held for a
war, recovered in raids and a pause, and named in ceasefire terms. The opening no longer reads as
the real event, but the war's spine still rhymes with its aftermath (section 1, outside D12).

### (b2) Lighter variant: "freeze the opening at what ships"

Keep the dawn and every shipped line. Strip the canon of what is no longer in play, so that a later
pass cannot rebuild it.
- **Docs:** the storyline D12 row is rewritten without the real reference, and its chain is cut to
  what ships (dawn, every approach, villages outside the wire, the taken, relief at five minutes,
  the search). design.md §5.2 and §6.2 (paramotors, mortar, overrun post, soldier taken) are marked
  retired. The design.md D12 row and the legal row 1.13 are amended.
- **Mission text:** 0 required. Optionally 2 strings (First Light `briefing` and `sections.situation`,
  457 characters, 3 beats): beat 1 *"They came up out of the ground at dawn, on every approach at once,
  and what is left of the company holds the compound on the Beit Sahwan road. The families in the
  villages outside the wire have nowhere else to go."* (213 characters; origin *out of the ground*
  instead of *out of the Marj*). That gives 8 lagging staged translations.
- **Logic:** none. **Effort:** about half a day. **Exposure:** most of option (a)'s in play (rows 1,
  5, 7, 10 and 11 unchanged), with the public docs cleaned and the distinctive half of the chain
  closed off for good.

### (b3) Not recommended, listed for cost: a different cause, with logic

Replace the attack itself, for example with a flood, a fire or sabotage with no assault, or with
nobody taken. This **changes logic**: First Light's civilians, its `remove` trigger, `evac_settlements`,
its waves and `playtest`; BS IV's `hostages` group and its objectives; `world.json` `taken`; the
ledger's `civ.hostages_recovered`; the board's keys; and the logic and text of the later
recoveries (Qasr Liwan I and III, Khan Rafid IV, Bir Tarsha III, Mina Sahil IV). It
breaks D18's pilot and removes Act I's spine. That is weeks, owned by `campaign-designer`,
`mission-author` and `level-scripter`.

**A middle path, not drafted:** keep the taking and drop the simultaneous attack on post and villages together (for example the villages are reached first, hours before the post, and the post is only ever relieved). It changes First Light's wave and trigger timings and the `the_ring_closes` clock, so it is logic work of about a week, and it removes the one-night coincidence that b1 keeps. It is listed so the lead can ask for it; b1 does not need it.

---

## 4. Side by side

| | (a) keep + advisory | (b1) night the road was cut | (b2) freeze at what ships |
|---|---|---|---|
| exposure in play | unchanged: rows 1, 5, 7, 10, 11 | the opening no longer maps; the spine still rhymes with the real aftermath | as (a) |
| exposure in public docs | real reference named in 5 docs (unless question 2) | marked in `dossier.md` §0 and removed from the D12 rows if question 2 is yes; the dossier still names it, and git history keeps every earlier name for good | as b1 |
| mission strings | 0 | 8 (+2 optional) | 0 (+2 optional) |
| mission logic | none | none | none |
| lagging staged translations | 0 | 32 | 0 (8) |
| tests touched | 0 | 0 after GH-2075 | 0 |
| effort | half a day, plus an optional engine slice | about 2 days | half a day |
| reversibility | full | full (text only; the old strings are in git) | full |
| the lead keeps | the opening as designed, every line | the spine, every mechanic, the name *First Light* | every shipped line |
| the lead loses | nothing in game; carries the comparison | the dawn attack on home ground; the "caught by surprise" register | the unbuilt half of the chain |

**Recommendation (the lead may overrule):** **b1, plus option (a)'s advisory (a1) on the store
page.** b1 removes the closest mapping for eight strings and no logic. The advisory is warranted by
the taking of civilians under any option.

---

## 5. Open questions for the lead

1. Pick one: **(a)**, **(b1)**, **(b2)**, or **(b1) with the (a1) advisory** (recommended).
2. Under any option, remove the real reference from the public docs (the `storyline.md` and
   `design.md` D12 rows, legal row 1.13, the `heroes/names.md` note, `dossier.md` §0)? Yes or no.
3. Keep the `paramotor` unit (*Powered Parachute*) on the Ashwar roster and in Beit Sahwan I? Yes or
   no. *No* is a separate logic slice for `mission-author`: swap the placement for a drone observer
   and re-run `playtest`.
4. Store advisory: **a1** (says the themes are drawn from modern conflicts) or **a2** (says only that
   it is fiction)?
5. The README's "inspired by" sentence that names a real region: keep it, or replace it with the
   neutral store sentence?
6. Build the in-game first-run notice (one engine slice), or put the advisory on the store page only?
   Yes (build it) or no.
7. Is ruling 6 scoped to the opening only? If no, open a separate audit of the later Marj arc (the
   Cut, the pause handover, the ceasefire terms).
8. Land any text change after GH-2075 (the D3 pass), so the briefing tests move only once? Yes or no.
9. Retire design.md §5.2 and §6.2's unbuilt chain (paramotors over the wire, overrun post, soldier
   taken) under any option, including (a)? Yes or no.
10. Keep `world.json`'s `taken: 32` as it is? Yes or no.
11. Voice languages (legal row 1.13): the forces speak two real languages. Does the advisory or the
    store copy say anything about them, or stay silent? Say it, or stay silent.
12. Who owns the 32 staged-language translations that b1 leaves behind (8 strings in de, fr, es-ES, ru)?
    They are reported by `validate:data` as lag, not failures. Name an owner and a date, or leave them
    until a language is actually opened.
13. Git history keeps every earlier name of the reference for good, whatever is edited now. Accept that,
    or is a history rewrite wanted (a separate decision, with its own cost, and not drafted here)?
