# Tel Marum III, the purse trial (GH-1387): Narrative Trigger Sheet

**Step 2 of 5** (narrative-designer). Upstream: `docs/campaign/tel_marum/purse-trial-design.md` (Option A).
Next: level-scripter, then mission-author and playtest.
**Scope:** one mission, `tel_marum_3_clearance`. This sheet edits no JSON. mission-author pastes the strings below.
**Decisions taken as given (from the caller):** D-1 the fourth primary `hold_pass` is in. D-2 is Option A: the two
garrison posts are removed, and no reserve trigger is added. D-3 the Lavis and the Namer leave the loan, so the brigade
has to buy what holds the pass.

> **COPY FOR THE LEAD.** Every line in this sheet is draft copy. None of it ships until the lead has reviewed it.
> "Status" says whether a surface could carry the line today (`live`), not that the line is approved.

Status vocabulary, as in `docs/campaign/tel_marum/narrative.md` §0.1: `live` means the surface exists in shipped code and
the text reaches a player today. `schema` means the field is specced and does not exist. `engine` means an approved
target with no implementation.

---

## 0. What changed and why

The shipped text describes a heavy loan. "Will cost you vehicles", "Armour goes through the pass or it does not go" and
"the relay is worth the climb if you can pay for it in infantry" are all written for two Lavis and a Namer, and the
`briefing_image` is a Lavi plate. The new mission is about something else: the loan takes the pass, the purse holds it,
and LANTERN lets the brigade in so that he can feed his reserve into it. The rewrite does four things:

1. **Keeps what is pinned or measured.** The corridor sentence ("The narrow one is ten tiles longer… at seventeen"), the
   northern mouth (wave 0 at 40 s is unchanged), the relay sentence, the town-block arithmetic and the five-minute families
   clause are kept word for word.
2. **Says the hold.** Two and a half minutes, and the clock stops while he has anyone in the pass. This is the
   `hold_for` 150's own rule (cumulative, paused while contested), stated as a consequence.
3. **Says the purse as a cost.** The loan takes the pass and will not keep it. Buy from the first minute: a carrier, tubes
   behind the rib, and rifles to screen them. This is the design's 30/30 rotation (§4.3: infantry, mortar, Eitan), and the
   briefing points at it as the design asks. The close is the cost line: *spend logistics before you spend rifles.*
4. **Names no tank and no unit.** "No tank is lent for this road" is true for every ledger. A player with Conduct 90+
   who has paid the unlock could still *buy* a Lavi (906 logistics), so the line deliberately does not say that no tank
   comes up the road (see §7, N-1).

---

## 1. `name`

`Tel Marum III — The Pass`. **Unchanged.** It is still the pass, and the translation hash stays valid.

---

## 2. `briefing` and `briefing_sections`: 1,214 characters, 8 beats

The shipped range is 385 to 1,225 characters. Beats were produced by a port of `briefingBeats` (`loading.ts`: split on
`(?<=[.!?])\s+`, at most 2 sentences and 240 characters, greedy), run over the whole string and over each section on its
own. Every beat passes both ways, and the speaker seam (beat 3 to beat 4) falls on a beat boundary in both readings.

### 2.1 Read aloud, in beat order

| beat | section | speaker | line | chars | sentences |
|---|---|---|---|---|---|
| 1 | situation | **Idit** | Two ways through the wall and neither is free. The wide saddle lies under both Kornet pockets, and no tank is lent for this road. | 129 | 2 |
| 2 | situation | **Idit** | The narrow one is ten tiles longer and no missile reaches it — the Grad's rockets do, at seventeen. Its northern mouth is watched, and a second rifle team comes down to it early. *(verbatim)* | 178 | 2 |
| 3 | situation | **Idit** | Halfway up, in rocks no wheel reaches, a rifle team keeps the relay that carries corrections to the battery. His reserve is in the town and the west, uncounted, with launchers for anything you fly. | 197 | 2 |
| 4 | mission + execution | **Shai** | Keeping the pass is two and a half minutes, and the clock stops while any of his are in it. What you were lent takes the pass and will not keep it. | 147 | 2 |
| 5 | execution | **Shai** | Buy at the start line from the first minute: a carrier, tubes behind the rib out of the plateau's sight, and rifles to screen them. | 131 | 1 |
| 6 | notes | **Shai** | Mind the town block behind the pass: it stands two tiles from the battery you are ordered to destroy, which is the one place heavy ordnance is guaranteed to land. *(verbatim)* | 162 | 1 |
| 7 | notes | **Shai** | Three families still live in it — get them out to the approach inside five minutes, before the fighting reaches them. Every rifle sent for the relay is one not in the pass. | 172 | 2 |
| 8 | notes | **Shai** | Take the pass, put the battery out of the war, and spend logistics before you spend rifles. | 91 | 1 |

Idit's picture comes first, then Shai's plan: Idit, Idit, Idit, then Shai for the rest. This is the shipped III's own
shape (Idit, Idit, Shai, Shai). Beat 4 joins two sections in the whole-string reading. Section by section it is two beats
(91 and 187 characters), and both are Shai's. Where the deploy screen and commander bar print one hard-coded speaker, Idit's
beats carry no first person, so they still read correctly under Shai's name (see `narrative.md` §0.2).

Facts each new sentence relies on, all from the design:

- *"His reserve is in the town and the west, uncounted"*: the waves spawn at `town_edge` and `sarim_west`. Idit can say
  where it musters but not how many (design §2).
- *"launchers for anything you fly"*: two `manpad_team`s ride waves 2 and 4, and they are there for the Yanshuf.
- *"the clock stops while any of his are in it"*: `hold_for` is paused while the zone is contested and never resets.
- *"tubes behind the rib out of the plateau's sight"*: the second leg (the stage) is dead ground to every plateau post
  (`tel_marum_ground.test.ts`, "III: the massif").
- *"What you were lent takes the pass and will not keep it"*: the measured no-spend arm is 0/30 (design §4.6).
- *"Every rifle sent for the relay is one not in the pass"*: `cut_the_relay` is still the carrying secondary. The line
  prices it instead of forbidding it.

### 2.2 Paste: `briefing`

```json
"briefing": "Two ways through the wall and neither is free. The wide saddle lies under both Kornet pockets, and no tank is lent for this road. The narrow one is ten tiles longer and no missile reaches it — the Grad's rockets do, at seventeen. Its northern mouth is watched, and a second rifle team comes down to it early. Halfway up, in rocks no wheel reaches, a rifle team keeps the relay that carries corrections to the battery. His reserve is in the town and the west, uncounted, with launchers for anything you fly. Keeping the pass is two and a half minutes, and the clock stops while any of his are in it. What you were lent takes the pass and will not keep it. Buy at the start line from the first minute: a carrier, tubes behind the rib out of the plateau's sight, and rifles to screen them. Mind the town block behind the pass: it stands two tiles from the battery you are ordered to destroy, which is the one place heavy ordnance is guaranteed to land. Three families still live in it — get them out to the approach inside five minutes, before the fighting reaches them. Every rifle sent for the relay is one not in the pass. Take the pass, put the battery out of the war, and spend logistics before you spend rifles."
```

### 2.3 Paste: `briefing_sections`

The order is `situation, mission, execution, notes`. Joined with one space, the four texts spell `briefing` exactly
(`validate_briefing.mjs`). This adds a `mission` section the shipped file does not have. That is legal: a section may be
skipped, but never repeated or reordered.

```json
"briefing_sections": [
  {"id": "situation", "text": "Two ways through the wall and neither is free. The wide saddle lies under both Kornet pockets, and no tank is lent for this road. The narrow one is ten tiles longer and no missile reaches it — the Grad's rockets do, at seventeen. Its northern mouth is watched, and a second rifle team comes down to it early. Halfway up, in rocks no wheel reaches, a rifle team keeps the relay that carries corrections to the battery. His reserve is in the town and the west, uncounted, with launchers for anything you fly."},
  {"id": "mission", "text": "Keeping the pass is two and a half minutes, and the clock stops while any of his are in it."},
  {"id": "execution", "text": "What you were lent takes the pass and will not keep it. Buy at the start line from the first minute: a carrier, tubes behind the rib out of the plateau's sight, and rifles to screen them."},
  {"id": "notes", "text": "Mind the town block behind the pass: it stands two tiles from the battery you are ordered to destroy, which is the one place heavy ordnance is guaranteed to land. Three families still live in it — get them out to the approach inside five minutes, before the fighting reaches them. Every rifle sent for the relay is one not in the pass. Take the pass, put the battery out of the war, and spend logistics before you spend rifles."}
]
```

### 2.4 `briefing_image`: replace

The shipped value `ui/plates/units/mbt_lavi.jpg` shows a unit that is no longer in the mission. **Replace it with
`ui/plates/units/apc_eitan.jpg`** (PRESENT: `assets/ui/plates/units/apc_eitan.jpg`). The Eitan is the one loaned hull, and
the carrier the briefing tells the player to buy. It matches the pattern `^ui/(portraits|plates)/…` and needs no new art.
The other option, `ui/plates/units/mortar_team.jpg` (PRESENT), is weaker: the tubes are the second purchase, not the first.

```json
"briefing_image": "ui/plates/units/apc_eitan.jpg"
```

---

## 3. Objectives: `objectives[].text`, read once as an order and once as a toast

The array order follows design §4.5: take, hold, gun, families, then relay.

| id | as an order | as a toast | change |
|---|---|---|---|
| `take_pass` | Take the pass and hold it for 20 seconds | `OBJECTIVE COMPLETE — Take the pass and hold it for 20 seconds` | **unchanged** (house style: a `capture` spells seconds as digits) |
| **`hold_pass`** | **Keep the pass for two and a half minutes through the counterattack** | `OBJECTIVE COMPLETE — Keep the pass for two and a half minutes through the counterattack` | **new**, 66 chars. "Keep", not "hold", so the strip does not read "hold" twice for one zone. Minutes are spelled out, as on every shipped `hold_for` |
| `kill_battery` | Destroy the Grad section | `OBJECTIVE COMPLETE — Destroy the Grad section` | unchanged |
| `get_the_block_out` | Get three families out of the town block before the fighting reaches it | `OBJECTIVE COMPLETE — Get three families out of the town block before the fighting reaches it` | unchanged |
| `cut_the_relay` | Cut the battery's relay in the narrow saddle | `OBJECTIVE COMPLETE — Cut the battery's relay in the narrow saddle` | unchanged |

```json
"text": "Keep the pass for two and a half minutes through the counterattack"
```

---

## 4. `debrief`

| variant | speaker | line | chars | change |
|---|---|---|---|---|
| `victory` | shai | The pass is a road now. The block behind it is still standing, which is the only part of this I will be asked about. | 116 | **unchanged**. It names no Lavi, and a win still needs the families out and Conduct above 45 |
| `defeat` | **idit** | **He let us come up the road so he could count what we brought to hold it. He counted better than we did.** | 103 | **replaced**. The shipped line ("Conduct went under forty-five…") was written for an ROE loss. The measured losses are now a wipe (17/30), the time limit with the hold unfinished (11/30) and the families' deadline (2/30). This line fits all three, and still fits an ROE loss. It is the observer's doctrine, and he stays unnamed, because a defeat can come before `kill_battery` gives his file name |

```json
"debrief": {
  "victory": { "speaker": "shai", "text": "The pass is a road now. The block behind it is still standing, which is the only part of this I will be asked about." },
  "defeat": { "speaker": "idit", "text": "He let us come up the road so he could count what we brought to hold it. He counted better than we did." }
}
```

`aftermath`: none, unchanged (`narrative.md` §3.3: the act does not end at the pass). `dispatch`: none, unchanged.

---

## 5. Trigger labels

**No new label is needed under D-2 = Option A.** The design adds **no trigger** (§4.4). The six counterattack waves are
`enemy.waves[]` rows, and a wave has no `label` field (`mission.schema.json`). Its feed line is the hard-coded
`enemy reinforcements — N unit(s) inbound` toast, and its only authored voice is an optional `say` (§6).

| trigger | label | chars | change |
|---|---|---|---|
| `the_yanshuf_comes_up` | Yanshuf comes up to the start line | 34 | **unchanged, byte-identical** (`yanshuf_tel_marum_3.test.ts` pins the trigger) |
| *(contingency, Option A′ only; do NOT ship under D-2)* `zone_entered(pass)` → `commit` of the town reserve | His reserve leaves the town for the pass | 40 | Written in case the lead reverses D-2. Under 48 characters, no full stop |

---

## 6. Radio lines (`say`), optional, for mission-author

These are outside this agent's three JSON fields. They are `live` surfaces (`objectives[].say`, `enemy.waves[].say`) and
are offered to mission-author as copy for the lead. **The collision rule decided where they go:** the commander bar shows one
`say` until it is paged or replaced. Waves 1 and 2 spawn on the same tick that `take_pass.say` fires, and wave 3 on the
same tick as `kill_battery.say`, which is the act's hinge, the tick LANTERN's file name first arrives. So **waves 1, 2
and 3 must carry no `say`**. Wave 5 (300 s) lands on the families' deadline, the tick `get_the_block_out.say_on_fail`
fires, so it carries none either.

| event | channel | speaker | line | chars | note | status |
|---|---|---|---|---|---|---|
| `objective(take_pass, complete)` | radio | **idit** (was net) | The pass is yours and the town is emptying toward it, rifles off the north edge and the west plateau. Nobody has counted what is behind them. | 141 | **replaces** "Pass is held. Nothing on wheels goes north…". "Held" is wrong once a hold follows, and this tick is when the counterattack starts. It carries the warning waves 1 and 2 cannot | live |
| `objective(hold_pass, complete)` | radio | **shai** | The pass is ours. What he sends up the plateau now, he sends into us. | 69 | new. True whether or not wave 6 has spawned yet (the hold can finish before 360 s) | live |
| wave 4 (`at_seconds` 240, `town_edge`, carries a `manpad_team`) | radio | **idit** | More out of the town edge, and a launcher among them for anything in the air. | 77 | `enemy.waves[].say`. This is the Yanshuf's warning. Idit states it and gives no order | live |
| wave 6 (`at_seconds` 360, `town_edge`, the last wave) | radio | **idit** | Three more out of the town. I would like to tell you that is the last of it. | 76 | `enemy.waves[].say`. Her picture of the town is not good, and she says so | live |

---

## 7. Trigger table: the whole mission

| event | channel | speaker | line | overlay / audio | status |
|---|---|---|---|---|---|
| mission start | `title` | system | `Tel Marum III — The Pass` · *4 primary objectives* | shipped, count derived | live |
| mission start | `brief` | Idit / Shai | §2.1 beats 1 to 8 | deploy screen and commander bar; `briefing_image` §2.4 | live |
| `objective(take_pass, complete)` | `toast` | system | `OBJECTIVE COMPLETE — Take the pass and hold it for 20 seconds` | shipped | live |
| `objective(take_pass, complete)` | `radio` | Idit | §6 row 1 | `objectives[].say` | live |
| waves 1 and 2 (`trigger: take_pass`) | `toast` | system | `enemy reinforcements — 4 unit(s) inbound` (each wave its own count) | hard-coded; no `say` (collision, §6) | live |
| `objective(hold_pass, complete)` | `toast` | system | `OBJECTIVE COMPLETE — Keep the pass for two and a half minutes through the counterattack` | shipped | live |
| `objective(hold_pass, complete)` | `radio` | Shai | §6 row 2 | `objectives[].say` | live |
| `objective(kill_battery, complete)` | `toast` | system | `OBJECTIVE COMPLETE — Destroy the Grad section` | shipped | live |
| `objective(kill_battery, complete)` | `radio` | Idit | "The tube is down and the north can sleep tonight. Whoever was telling it where to fire has not been on this ground once — the file calls him LANTERN." | unchanged; **the file name arrives here** | live |
| wave 3 (`trigger: kill_battery`) | `toast` | system | `enemy reinforcements — 3 unit(s) inbound` | hard-coded; no `say` (it would overwrite LANTERN's line) | live |
| `objective(get_the_block_out, complete)` | `toast` | system | `OBJECTIVE COMPLETE — Get three families out of the town block before the fighting reaches it` | shipped | live |
| `objective(get_the_block_out, complete)` | `radio` | net | "Block is clear. Three families in the approach and out of the line of it." | unchanged | live |
| `objective(get_the_block_out, failed)` | `radio` | Idit | "The block came down around people who were still inside it. LANTERN's gun was never the only thing we were fighting there." | unchanged | live |
| `objective(cut_the_relay, complete)` | `toast` / `radio` | system / Idit | unchanged text and line | shipped | live |
| wave 0 (40 s, `saddle_narrow`) | `toast` | system | `enemy reinforcements — 1 unit(s) inbound` | unchanged | live |
| wave 4 (240 s) | `toast` + `radio` | system / Idit | hard-coded toast; §6 row 3 | `enemy.waves[].say` | live |
| wave 5 (300 s) | `toast` | system | hard-coded toast | no `say` (collision with `say_on_fail`, §6) | live |
| wave 6 (360 s) | `toast` + `radio` | system / Idit | hard-coded toast; §6 row 4 | `enemy.waves[].say` | live |
| `the_yanshuf_comes_up` (timer 45) | `toast` | system | `Yanshuf comes up to the start line` | unchanged label | live |
| first Conduct deduction inside `town_block` | `radio` | Shai | "That is the block, not the battery. He parked it there so that the round which kills it is the round that bills you." | carried from `narrative.md` §3.6; a trigger cannot watch a `SimEvent` | **engine** |
| `missionEnd(victory)` | `debrief` | Shai | §4 victory | | live |
| `missionEnd(defeat)` | `debrief` | Idit | §4 defeat | | live |

**Engine rows: 1** (the Conduct-deduction radio line, carried over from the shipped sheet and still unbuildable today).
A tutorial step cannot carry it, because the step machine is gated to the tutorial mission. No `schema` rows.

## 8. Ambient lore

None new. `narrative.md` §8.1 (Tel Marum) stands. The purse needs no lore line: the briefing already tells the player where
the money goes.

---

## 9. Canon and GDD amendments

**GDD §11: no change.** §11 carries nothing about Tel Marum III's loan, and Shai's rank (Major), Idit's beat and LANTERN's
three-stage introduction are all unchanged.

**`storyline.md` §3.2, the `tel_marum_3_clearance` row: optional, for the lead to decide** (this agent edits it only when
the lead decides). The proposed text for the "LANTERN's presence" cell:

> **his bait** (battery two tiles from `town_block`, `fail_below 45`); **his doctrine**: he lets the brigade have the pass,
> then feeds his reserve into it from the town and the west (GH-1387); **his gun** dies, he does not

**`docs/campaign/tel_marum/narrative.md` §3** (the shipped sheet) is stale once this lands: §3.2's beat table, §3.4, §3.5
and §3.6's wave rows. That file was out of scope here. Whoever commits the mission should replace §3 with a pointer to this
sheet, or fold this sheet's tables into it.

---

## 10. Notes for the next steps

- **N-1 (playtest, lead).** `mbt_lavi` (Conduct 90, unlock 720 credits) and `ifv_namer` (85, 520) are buyable at the
  start line for a player who has unlocked them. The design measured ledger `{}` only. A player who buys a Lavi
  reintroduces the dominant unit that §1 took out of the loan. That is a design question, not a text one, and the
  briefing is worded to stay true either way.
- **N-2 (mission-author).** Editing `briefing`, the sections, `debrief.defeat` and `take_pass.say`, and adding
  `hold_pass` and the wave `say`s, means running `pnpm locales:en -- --write` in the same commit (`validate:data` checks
  parity). The staged `de`, `fr`, `es-ES` and `ru` overlays translate this mission. Their `src` hashes for the changed
  strings go stale, which is reported as lag for a staged language, not a failure. A wave `say` is keyed by its **index**
  in `enemy.waves`, so put the new waves in final order before regenerating.
- **N-3 (mission-author).** `briefing_image` changes to `ui/plates/units/apc_eitan.jpg`. `name` and the Yanshuf label do
  not change.
- **N-4 (level-scripter).** The no-`say` rule on waves 1, 2, 3 and 5 (§6) holds only while those waves fire on the ticks the
  design gives them. If a wave moves, re-check it against the objective `say`s.
- **Verification run for this sheet:** all 8 beats are at most 240 characters and at most 2 sentences, read over both the
  whole string and each section, by a port of `briefingBeats`. Total 1,214, inside 385 to 1,225. Every `say` is at most 240
  characters, and the contingency label is 40 characters (limit 48). `validate:data` and `pnpm test` were not run: this
  sheet edits no JSON.
