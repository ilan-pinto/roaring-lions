# Writing pass D3: the style guide (GH-2075)

**Status: HOLD FOR LEAD.** Every line below and every line in the first slice is copy for the lead
to read. Later narrative passes follow this page as written. Where it disagrees with
`docs/campaign/README.md` or `storyline.md`, those win and this page needs fixing.

Line status, as used in the README contract: **live** means shipped data renders it today;
**schema** means data could carry it but nobody has written it in; **engine** means it needs code.

## 1. The briefing: three beats

| beat | section(s) | voice | what it carries | length |
|---|---|---|---|---|
| 1 story | `situation` | Idit's picture | what is known, how well it is known, the place and the stakes | exactly 2 sentences, 140–240 characters |
| 2 objective | `mission` (+ `execution`) | Shai's plan | what moves and in what order, with the cost | exactly 2 sentences, 130–240 characters |
| 3 tip | `notes` | Shai, or Idit when the tip is about intel | one thing that changes how you play, said as a consequence | 1–2 sentences, 100–240 characters |

- **Why exactly two sentences in beats 1 and 2:** the commander bar splits the whole `briefing`
  with `briefingBeats` (at most 2 sentences, at most 240 characters). If every section holds two
  sentences, the bar shows the same three beats the deploy screen shows. A one-sentence beat 1
  merges into beat 2.
- **Total length is 385–720 characters.** No decimals and no abbreviations with a full stop.
- **`execution`:** if a mission already has an `execution` section, keep it and give it the
  second sentence of beat 2. Dropping it breaks `validate:data`, because the staged overlays
  (de, fr, es-ES, ru) still name it. Missions that have no `execution` section use three sections.
- **Numbers go in the objective list.** Counts and timers live in `objectives[].text`, written in
  words. The briefing names the stakes and the place. It may keep a stake count (people, routes)
  and a tile-level rule of play the mission depends on (*"within four tiles, or under fire"*,
  which `evacuation.test.ts` pins).
- **No unit names.** No personal names from `names.json` (README rule 9). Call units by role:
  *the engineers*, *the medics*, *armour*, *the drone*. Do not use type names such as Namer,
  Eitan, Yahalom or Nemala in a briefing.

### Who speaks: a gap that needs code

Every briefing beat is drawn with **Shai's** face and plate (`ui/hud.ts`: "Beats are always
delivered by Shai"; `ui/loading.ts` commander head). Until that changes, Idit's beat has to read
correctly under either face:

- it never says *I*;
- it gives no order;
- it does not name Shai.

The smallest fix is **engine**: an optional `speaker: "shai" | "idit"` on each
`briefing_sections` entry, painted in the section head and on the commander-bar face. Owners:
`sim-guard` (schema), `render-vfx` (UI).

## 2. Shai Hammai: the orders voice

He is a Captain through Act I. He speaks in decisions, costs and restraint.

| do | don't |
|---|---|
| Use the second-person imperative, in the present tense. | Don't explain why restraint is right; say what it costs. |
| Give one concrete fact about the ground: a terrace, a gate, a road. | Don't mention First Light, its dead or the number. |
| End on what the action costs: *"what survives tonight clears the town tomorrow."* | Don't use prowords beyond *Actual*. No "over", "roger" or "wilco". |

> *Rifles may work near the clinic and the civic hall; autocannon and tank fire may not — bring
> them near either and you will be billed for every second they can see it.*

## 3. Idit Zohar: the intel voice

She reports what is known, how well it is known, and what knowing more will cost. She is the one
who says the number Shai will not.

| do | don't |
|---|---|
| Give a confidence: *confirmed*, *thought to*, *nothing yet*. | Never give an order, not even a soft one ("you should…"). |
| Report evidence the player can see: spoil, tracks, a range card. | Don't use *I* in a briefing beat (see §1). In a `say` she may. |
| Count people and routes: *"Nine at the collection point."* | Don't describe a method, a body or a scene (`civilian-drama.md` §9.1). |

> *Nothing in Beit Sahwan is confirmed yet: the garrison is in the houses, and an anti-tank pair
> is thought to have the east road. A position counts only while eyes stay on it; a glance is not
> an identification.*

## 4. The enemy and civilians on the radio

**Enemy (`say` speaker `enemy`, live).** Only the front's villain speaks. He speaks at most once
a mission, on a trigger and never as a reply. The bar shows a face and never a name.

- He talks about the ground, the work or the road, never about civilians (§9.1 rule 6).
- No threats, slogans, faith words, dialect or idiom.
- One or two sentences, at most 240 characters.
- Shipped models: `umm_zeitoun_4_clearance` (*"Move it west…"*) and `wadi_halam_5_depot`.

No Act I mission has an enemy line yet. A proposal for Beit Sahwan IV, on `find_spade`, has
status **schema**: a `level-scripter` has to add the `say`, because that is outside this pass's
editing rights. The line: *"Four years of digging, and you found it in an afternoon. The ground
remembers who dug it."*

**Civilians have no speaker (live, on purpose).** There are three ways to voice them, and no
others:

1. A trigger label saying what they do: who, a present-tense verb, where. No count of the fallen
   or the taken, and no word for harm. Example: *People in the souk fall back to the west alley*.
2. Idit relays them as a count and a place.
3. The objective text.

Never use `net` for a civilian, never write a civilian in the first person, and never quote one.
A counted civilian is a *person*. *Families* is for uncounted groups only (§9.1 rule 10).

## 5. Trigger labels are events

A label is what just happened, as the player sees it in the feed: who does what, where. Present
tense, at most 48 characters, no full stop, and no design words such as *commits*, *ring* or
*group*.

| good (shipped) | bad (shipped before this pass) → now |
|---|---|
| Enemy scouts hunt the drone | Four contacts on the range → *Contacts appear across the range* |
| Technical rolls up the north lane | North-east village rises → *Cells move into the north-east village* |
| RPG team dismounts short of the line | Southern reserve commits to town centre → *Southern reserve runs for the town centre* |
| Jeep arrives on the road | Yard families keep to the yard → *People in the south yards take cover* |
| Second rifle squad arrives | Someone digging by the camp → *Someone is digging by the camp* |

## 6. The first-run glossary

| word | the string | where it lives (first meeting) | status |
|---|---|---|---|
| **Logistics** | *Logistics, on the strip, is what the camp spends to build reinforcements.* | `en.json` `tutorial.beit_sahwan_0.call_them_up.teach`, in the step that reveals the logistics strip | live |
| **Broken** | *Broken means routed: they take no orders until the fire lifts and they rally.* | `en.json` `tutorial.beit_sahwan_0.use_the_ground.teach`, in the step that reveals the status strip (pinned and broken) | live |
| **Conduct** | *Conduct is how cleanly you fight: harm to civilians or protected buildings lowers it, and under the mission floor you lose.* | `en.json` `tutorial.beit_sahwan_0.what_a_shot_costs.teach`, in the step that reveals Conduct | live |
| **Intel** | *intel, beside it, is earned by identifying the enemy, holding high ground and completing objectives, and buys smoke, mortars, a drone sweep or a precision strike* | `en.json` `hud.hint.first.intel`, the first-use hint (`data/hints/first_use.json`, `resources: true`). It first fires in Beit Sahwan II, the first mission whose strip shows intel (`main.ts` hides it without `resources`; the tutorial never reveals it) | live |

These match the existing hover tips (`hud.conductDefinition`, `hud.strip.logistics.tip`,
`hud.strip.broken.tip`, `hud.strip.intel.tip`) and do not replace them.

**Gap: a player who skips the tutorial** meets Conduct, Logistics and Broken only in the hover
tips. The smallest fix:

- `logistics` already has a first-use rule.
- `conduct` can be one data line in `first_use.json` plus an `en.json` key. Status **schema**;
  it moves `hint-rules.test.ts`'s order expectations.
- `broken` needs a new `own_broken` condition in `HintContext`. Status **engine**.

## 7. The first slice: before and after (for the PR body)

Beats are counted by `briefingBeats`; characters are the length of `briefing`. In every mission,
every beat is ≤ 240 characters and ≤ 2 sentences, and every label is ≤ 48 characters with no full
stop. Logic fields are byte-identical once text is stripped (the node check in the PR).

| mission | before | after | what moved into the objectives | labels and radio |
|---|---|---|---|---|
| Working Up (tutorial) | 3 beats, 417 characters | 3 beats, 478 characters | *Bring two people to the refuge inside ten minutes* | 4 labels rewritten as events |
| First Light (breach) | 5 beats, 760 characters | 3 beats, 452 characters | *…the relief column arrives, five minutes out* | 4 labels; wave line in Shai's voice; defeat line fixed (it read "0-something") |
| Beit Sahwan I | 3 beats, 555 characters | 3 beats, 529 characters | already in the objectives | Idit's beat de-jargoned |
| Beit Sahwan II | 5 beats, 810 characters | 3 beats, 465 characters | already in the objectives | none |
| Beit Sahwan III | 8 beats, 1,524 characters | 3 beats, 631 characters | *…hold it for twenty seconds* | 1 label; the defeat line no longer assumes a Conduct loss |
| Beit Sahwan IV | 13 beats, 2,084 characters | 3 beats, 513 characters | four routes in five minutes; the four held, inside four minutes; the shaft head, ten seconds | 4 civilian labels; the defeat line no longer assumes a Conduct loss |

Engine rows on this page: **2** (section speaker; the `own_broken` hint condition).
