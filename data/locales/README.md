# data/locales/

Mission TEXT in another language — everything `applyMissionLocale` can replace: `name`, `briefing` and its `sections`, `dispatch`,
`aftermath`, `hostages_place`, the two `debrief` lines, an objective's `text`, a trigger's `label` and every radio line (`say`). Nothing else: the chrome catalogue (menus, the HUD, the
brigade screen, every string that goes through `packages/app/src/i18n/t.ts`'s
`t()`) lives under `packages/app/src/i18n/` and is a separate mechanism with
its own fetch path — this directory is mission DATA, the thing CLAUDE.md
means by "Data text stays data."

## `en` is the source; its file here is a generated template, never an overlay

Every file under `data/missions/` is authored in `en` already. `mission-author` and `narrative-designer` write and edit the `en`
text in place, on the mission JSON itself, exactly as they do today. A locale overlay is a translator's *addition* layered on top
of that source at the point `@lions/app` resolves a mission, never a fork of it.

**`data/locales/en/missions.json` exists, and it is generated** (GH-1406 part 2): `pnpm locales:en -- --write` builds it from the
mission files and `pnpm locales:en` checks it. It is a **translator's template**: one entry per mission with every string the
overlay can replace (every field in the shape below), in the mission file's own order.
A translator copies it to `data/locales/<lang>/missions.json` and translates the values; the keys are exactly the ids the overlay
validator accepts. **Nobody edits it by hand and the game never fetches it** (`main.ts`'s `loadMissionOverlay` returns before any
request for `en`). `pnpm validate:data` fails on a mission, objective or trigger it lacks, on an entry for something that is gone,
and on text that has drifted from the mission file, so editing a briefing means running `pnpm locales:en -- --write` in the same
commit. **`data/locales/en/units.json` is generated the same way** (GH-1406 part 5): a unit id to its `name`, its `blurb` when it has
one, and the `src` hashes below. **`data/locales/en/places.json` is generated the same way** (GH-1406, place names): the world's, every region's,
every town's and every map's name, from `data/campaign/world.json` and `data/maps/*.json`.

## The source hash (`src`): how a translation knows it has gone stale

An overlay finds its line by KEY: an objective id, a section id, or for `wave_say` the wave's INDEX in `enemy.waves`. A key says which
line, not which sentence the translator read. So a mission that reorders its waves, or gains one ahead of a translated wave, leaves every
key valid and the player sees another wave's translation, and an English line that is reworded leaves its old translation standing,
with nothing red either way (GH-1406 part 5; the `wave_say` case was found on the part-3 review).

Every entry therefore carries a `src` block, written by the English generator and checked by `validate:data`:

```json
"src": { "name": "1687e8ef", "briefing": "a3f0c2d1", "sections.situation": "09be77a4", "wave_say.0": "5c1de2f8", "objectives.<id>": "…" }
```

- A key is the path of a string in the entry (`name`, `dispatch`, `debrief.victory`, `sections.<id>`, `objectives.<id>`,
  `objective_say.<id>`, `wave_say.<index>`, …); the value is the **first 8 hex characters of the SHA-256 of the English string**, over its
  exact UTF-8 bytes (no trimming, case and spaces count). `sourceHash` in `tools/validate_narrative.mjs` is the one definition.
- **Copy `en/missions.json`, translate the values, leave `src` alone.** It already holds the hash of the English you read, so a fresh
  translation passes with no extra step. A partial translation keeps only the `src` entries of the strings it translates.
- `validate:data` fails a translated string whose `src` entry is missing (the message prints the hash to copy), is not 8 lowercase hex
  characters, or no longer equals the hash of the mission's CURRENT English (the message prints both: re-translate the line, then set
  `src` to the new hash, which is also what `en/missions.json` now holds for it). It also fails a `src` key whose string the
  entry does not translate, so a deleted line cannot leave its hash behind.
- A string whose English the mission does not carry has nothing to be stale against and needs no hash.
- It is not text: `applyMissionLocale` and `applyUnitLocale` never read `src`, and `en`'s own copy is checked for exact parity like the rest
  of it. Editing the English of a shipped line is therefore a red build in every locale that translated it, which is the point: the
  translator is told which line, and the fix is theirs.
- A 32-bit hash is a tripwire, not a signature: an edit that happens to keep the hash is a 1 in 4.3 billion chance per edit.

`units.json` carries the same block, `"src": { "name": "…", "blurb": "…" }` per unit, with the same rules, and
`unitOverlayFailures` also refuses a `blurb` for a unit that has none.

## Structure names: `structures.json` (GH-1406)

`data/locales/<lang>/structures.json` translates the names of the STRUCTURE TYPES in `data/structures.json` ("Sandbag Wall", "Field Clinic",
"Forward Camp"): the event feed, the held-structures readout and the Conduct invoice show them. Unit, mission and place text had overlays;
these were English under every locale until now.

```json
{
  "<structure type id>": { "name": "…", "src": { "name": "<8 hex>" } }
}
```

- **Only `name` is read**, and an entry or a whole file may be missing: a type the file does not carry shows the English, so a partial
  translation is fine. Only the displayed name is replaced, on a copy (`@lions/data`'s `applyStructureLocale`, through
  `packages/app/src/structure-text.ts`, applied where `map-sim.ts` registers the types with the sim): ids, hit points, garrison slots, the net
  content digest and the world hash never see a translated name.
- **`src` is the stale-translation guard**, exactly as for units: the first 8 hex characters of the SHA-256 of the CURRENT English name
  (`sourceHash`). **`data/locales/en/structures.json` is generated** (`pnpm locales:en -- --write`, checked by `validate:data` for exact parity),
  so renaming a structure means regenerating it in the same commit. Copy it, translate the values, leave `src` alone.
- `validate:data` (`structureOverlayFailures`, `tools/validate_narrative.mjs`) refuses an id that is not in `data/structures.json`, any key but
  `name` and `src`, a name that is empty, untrimmed or over **48 characters**, a `src` for a name the entry does not translate, and a `src` that
  is not 8 lowercase hex characters. A translated name with no `src`, or one that no longer matches the English, is **lag**: reported for a
  staged language, a failure for a shipped one (the section below).
- Two types share the English name "Compound Gate"; give each its own entry (a translation may keep them the same).
- Structure names are DATA, like unit and mission text, so the pseudo-locale does not bracket them.
- No language ships a `structures.json` yet. A staged language without one is green and lags nothing; it plays every structure name in English.

## Challenge and amendment text: `challenges.json` (GH-1406)

`data/locales/<lang>/challenges.json` translates the LABEL and BLURB of each amendment to the orders (the five in
`data/challenges/amendments.json` and each mission's own, such as "No fast wheels") and of each mission's named challenge ("Thin Wire"). The
deploy panel and the after-action challenge line show them. Unit, mission, place and structure text had overlays; these were English under
every locale until now.

```json
{
  "amendments": { "<amendment id>": { "label": "…", "blurb": "…" } },
  "challenges": { "<challenge id>": { "label": "…", "blurb": "…" } },
  "src": { "amendments.<id>.label": "<8 hex>", "amendments.<id>.blurb": "<8 hex>", "challenges.<id>.label": "<8 hex>", "challenges.<id>.blurb": "<8 hex>" }
}
```

- **Every entry and every field is optional**; a text the file does not carry shows the English. Only text is replaced, on a copy (`@lions/data`'s
  `applyAmendmentLocale` and `applyChallengeLocale`, through `packages/app/src/challenge-text.ts`): ids, offers, operations and win terms are what
  the run is built and scored from, and the overlay carries none of them, so a run in any language is the same run. An amendment id is unique
  across the library and every mission's own, and a challenge id across the pilot (`validate:data` fails the English template on a duplicate).
- **`src` is the stale-translation guard**, exactly as for places: a path to the first 8 hex characters of the SHA-256 of the CURRENT English text
  (`sourceHash`). **`data/locales/en/challenges.json` is generated** (`pnpm locales:en -- --write`, checked by `validate:data` for exact parity), so
  editing a label or a blurb means regenerating it in the same commit. Copy it, translate the values, leave `src` alone.
- `validate:data` (`challengeOverlayFailures`, `tools/validate_narrative.mjs`) refuses an id that is not in `data/challenges`, any field but `label` and
  `blurb`, a text that is empty or untrimmed, a label over **32 characters** or a blurb over **160** (the schema's own caps for the English), a
  `src` for a text the file does not translate, and a `src` that is not 8 lowercase hex characters. A translated text with no `src`, or one that no
  longer matches the English, is **lag**: reported for a staged language, a failure for a shipped one (the section below).
- Challenge text is DATA, like unit and mission text, so the pseudo-locale does not bracket it.
- No language ships a `challenges.json` yet. A staged language without one is green and lags nothing; it plays every challenge text in English.

## Commander text: `commander.json` (GH-1406)

`data/locales/<lang>/commander.json` translates the TEXT of the commander file (`data/campaign/commander.json`): each rank's title ("Captain", on the
HUD's commander line, the loading screen and the debrief's promotion row), the line spoken on a promotion, and the three lines a villain's card shows
(at large, captured, killed). People's and villains' NAMES are proper nouns and are not in it.

```json
{
  "ranks": { "<stars>": { "rank": "…", "promotion_line": "…" } },
  "villains": { "<region id>": { "at_large": "…", "captured": "…", "killed": "…" } },
  "src": { "ranks.<stars>.rank": "<8 hex>", "ranks.<stars>.promotion_line": "<8 hex>", "villains.<id>.<state>": "<8 hex>" }
}
```

- **A rank is identified by its star count** (`"2"` to `"5"`; `validate:data` fails the English template if two ranks share one), a villain by its
  region id. **Every entry and field is optional**; a text the file does not carry shows the English. Only text is replaced, on a copy
  (`@lions/data`'s `applyCommanderLocale`, through `packages/app/src/commander-text.ts`, applied to the parsed file where `main.ts` reads it): the
  speaker of a promotion line, a portrait, a gate and the order of the ranks are the source's. A `promotion_line` for a rank that has none (the first)
  is refused, and so is a villain with no lines.
- **`src` is the stale-translation guard**, exactly as for places: a path to the first 8 hex characters of the SHA-256 of the CURRENT English text
  (`sourceHash`). **`data/locales/en/commander.json` is generated** (`pnpm locales:en -- --write`, checked by `validate:data` for exact parity), so
  editing a rank, a promotion line or a villain line means regenerating it in the same commit. Copy it, translate the values, leave `src` alone.
- `validate:data` (`commanderOverlayFailures`, `tools/validate_narrative.mjs`) refuses a rank or villain the file does not have, a field of the wrong
  table, a text that is empty or untrimmed, a rank title over **32 characters** or a line over **240** (the story-voice ceiling every spoken line is
  held to), a `src` for a text the file does not translate, and a `src` that is not 8 lowercase hex characters. A translated text with no `src`, or one
  that no longer matches the English, is **lag**: reported for a staged language, a failure for a shipped one.
- Commander text is DATA, like unit and mission text, so the pseudo-locale does not bracket it.
- No language ships a `commander.json` yet. A staged language without one is green and lags nothing; it plays this text in English.

## Region faction and doctrine: `regions.json` (GH-1406)

`data/locales/<lang>/regions.json` translates the two texts a campaign region's card shows under its name: its FACTION ("Ashwar Front") and its
DOCTRINE ("tunnels, IEDs, ambush, human terrain"), drawn as one line, `<faction> · <doctrine>` (`data/campaign/world.json`). The region's NAME is a
place name and stays in `places.json`.

```json
{
  "<region id>": { "faction": "…", "doctrine": "…", "src": { "faction": "<8 hex>", "doctrine": "<8 hex>" } }
}
```

- **Every entry and both fields are optional**; a text the file does not carry shows the English. Only the displayed text is replaced, on a copy
  (`@lions/data`'s `applyRegionTextLocale`, through `packages/app/src/region-text.ts`, applied where `main.ts` hands the campaign board its world):
  ids, towns, missions and gates are untouched.
- **`src` is the stale-translation guard**, exactly as for units: the first 8 hex characters of the SHA-256 of the CURRENT English text
  (`sourceHash`). **`data/locales/en/regions.json` is generated** (`pnpm locales:en -- --write`, checked by `validate:data` for exact parity), so
  editing a faction or a doctrine means regenerating it in the same commit. Copy it, translate the values, leave `src` alone.
- `validate:data` (`regionTextOverlayFailures`, `tools/validate_narrative.mjs`) refuses an id that is not a region in `world.json`, any key but
  `faction`, `doctrine` and `src`, a text that is empty or untrimmed, a faction over **32 characters** or a doctrine over **80** (the card draws the
  one line in the board's column), a `src` for a text the entry does not translate, and a `src` that is not 8 lowercase hex characters. A translated
  text with no `src`, or one that no longer matches the English, is **lag**: reported for a staged language, a failure for a shipped one.
- Region text is DATA, like unit and mission text, so the pseudo-locale does not bracket it.
- No language ships a `regions.json` yet. A staged language without one is green and lags nothing; it plays the card's line in English.

## Place names: `places.json` (GH-1406)

`data/locales/<lang>/places.json` translates the names of PLACES: the campaign world, its regions and towns (`data/campaign/world.json`) and the
maps (`data/maps/*.json`, the generated `mapManifest`). Mission and unit text had overlays; these were English under every locale until now.

```json
{
  "world": "…",
  "regions": { "<region id>": "…" },
  "towns": { "<town id>": "…" },
  "maps": { "<map id>": "…" },
  "src": { "world": "<8 hex>", "regions.<id>": "<8 hex>", "towns.<id>": "<8 hex>", "maps.<id>": "<8 hex>" }
}
```

- **Every key is optional**, and a name the file does not carry shows the English, so a partial translation is fine. Only the displayed name
  is replaced, on a copy (`@lions/data`'s `applyMapNamesLocale` and `applyWorldLocale`, through `packages/app/src/place-text.ts`): ids, routes,
  sort order and the net content digest never see a translated name. A region's `faction` and `doctrine` and a town's missions are not place
  names and are not in this file.
- **`src` is the stale-translation guard**, exactly as for units: the first 8 hex characters of the SHA-256 of the CURRENT English name
  (`sourceHash`). **`data/locales/en/places.json` is generated** (`pnpm locales:en -- --write`, checked by `validate:data` for exact parity: a
  missing, stale or drifted entry fails, so renaming a map or a town means regenerating it in the same commit). Copy it, translate the values,
  leave `src` alone.
- `validate:data` (`placeOverlayFailures`, `tools/validate_narrative.mjs`) refuses an id that is not in `world.json` or `data/maps`, a name that
  is empty, untrimmed or over **48 characters**, a `src` entry for a name the file does not translate, and a `src` that is not 8 lowercase hex
  characters. A translated name with no `src` or a `src` that no longer matches the English is **lag**: reported for a staged language, a failure
  for a shipped one (the section below).
- A map's name is often written "Place — Line" (a long dash with a space each side); the versus lobby and the map cards split a label there, so
  keep the same ` — ` in a translation that has a subtitle.
- No language ships a `places.json` yet. A staged language without one is green and lags nothing; it plays every place name in English.

## `de` is staged, not shipped (GH-1406, GH-1407)

`data/locales/de/missions.json`, `data/locales/de/units.json` and the chrome catalogue `packages/app/src/i18n/de.json` are the first
launch-language translation, German. **They are machine translation by Claude, in-house, with no paid service (the lead's ruling on
PR 1474), and no human has proofread them.** `de` is NOT in `LOCALES` (`packages/app/src/i18n/locales.ts`): until the lead adds it,
`?lang=de` is ignored, nothing fetches these files, and every player sees English. Adding it is the shipping step, and it should wait for a
native proofreading pass and a `ui:shots` read of the longer German strings.

How it was made, so the next language can repeat it: the English text was flattened to `path -> text`, split into slices, translated
against one brief (register: military, terse, neutral; KDF/Sarim, place names and real equipment designations unchanged; no real
places, people, operations or faiths) with one shared glossary, and merged back into the English structure with the `src` hashes
carried over untouched, so `pnpm validate:data` proves no entry is stale, missing or over a cap (trigger label 48, radio line,
dispatch and aftermath 240, hostages place 40). The chrome catalogue is checked by `tools/validate_chrome_catalogue.mjs`: exactly
`en.json`'s keys, and the same `{placeholders}` and ICU `plural`/`select` shape in every value. **Chrome strings carry their source hash in a
sidecar**, `data/locales/<id>/chrome.src.json` (`{ "<key>": "<8 hex of the English it was translated from>" }`, the same `sourceHash` the
mission and unit overlays use): an English chrome edit after translation goes red in `validate:data` with both hashes, until the string is
re-translated and the hash set. The sidecar is never served or read at runtime. `pnpm locales:chrome-src -- <lang>` lists what is missing or
stale; `--write` adds hashes for keys that have none (a new language runs it once, from the English it read) and keeps a stale entry stale on
purpose; `--rebless=key,key` refreshes named keys and is for use AFTER re-translating them.

Terms the glossary fixed, for a proofreader: Conduct is "Verhalten", a mission is an "Einsatz", a map tile is a "Feld", a squad or team
is a "Trupp", the Store is the "Depot", a garrisoned building is "besetzt".

## `fr` is staged too (GH-1406, GH-1407)

Same pattern as `de`, stacked on it: `data/locales/fr/missions.json`, `units.json`, `chrome.src.json` and `packages/app/src/i18n/fr.json`.
Machine translation by Claude, in-house, no paid service, **not proofread by a human**; `fr` is not in `LOCALES`. Register: military, terse,
neutral, formal "vous" for the player and the infinitive for UI and orders, French typography. **Terminology calls for a proofreader:**
Conduct = "Conduite" (the restraint score), rules of engagement = "règles d'engagement", mission = "mission", objective = "objectif",
tile = "case", squad = "groupe" (a rifle "section" in prose), team = "équipe", Store = "Intendance", garrisoned = "occupé", medic =
"infirmier", fire support = "appui-feu", suppression = "neutralisation par le feu", Loitering Munition = "munition rôdeuse", Charge Squad = "groupe de charge" (formerly "groupe kamikaze"; mission prose says "charge squad" for the same unit, rendered the same way), "technical" kept as a loanword in prose
and "pick-up armé" as the unit name, civic hall = "salle communale", Roar coin = "pièce Roar", brigade pack names Patrouille / Compagnie /
Brigade / Division, Bug = "bogue", Balance = "équilibrage", Praise = "éloge", Advise / Assist = "Conseiller" / "Assister", dock = "barre du
bas" in prose and "dock" on chips, field works = "ouvrages de campagne", checkpoint = "point de contrôle" ("pc" on chips), tiles per second
= "c/s". Three select-based messages were reworded for gender agreement (`intel.note.ready`, `alert.supply.open`, `main.note.supportCalled`):
check them in play. Both languages share one limit for a proofreader: the hostage count words (`world.hostages.n0` to `n20`) are capitalised
because the same word starts a sentence and sits mid-sentence ("Noch Zwei draußen"), which the catalogue cannot express without a second set.

## `es-ES` is staged too (GH-1406, GH-1407)

Spanish as written in Spain, stacked on `fr`: `data/locales/es-ES/missions.json`, `units.json`, `chrome.src.json` and
`packages/app/src/i18n/es-ES.json`. Machine translation by Claude, in-house, no paid service, **not proofread by a human**; `es-ES` is not in
`LOCALES`. Register: military, terse, neutral, formal "usted" for the player, the infinitive for UI and orders, «comillas angulares» and the
inverted marks. **Terminology calls for a proofreader:** Conduct = "Conducta", rules of engagement = "reglas de enfrentamiento", mission =
"misión", objective = "objetivo", tile = "casilla", squad = "escuadra" (a rifle "section" in prose = "sección"), team = "equipo", Store =
"Intendencia", garrison (verb) = "guarnecer", medic = "sanitario", fire support = "apoyo de fuego", suppression = "supresión", Loitering
Munition = "munición merodeadora", Charge Squad = "escuadra de cargas" (formerly "escuadra suicida"; mission prose says "charge squad" for the same unit, rendered the same way), "technical" kept as a loanword in prose and "pick-up armada" as the unit name, civic hall = "sala comunal", dock = "muelle" (the
reinforcements panel), checkpoint = "punto de control" ("pc" on chips), tiles per second = "c/s", Roar coin = "moneda Roar", brigade packs
Patrulla / Compañía / Brigada / División, Bug = "Error", Balance = "Equilibrio", Praise = "Elogio", Advise / Assist = "Aconsejar" /
"Asistir", Desync's Report button = "Notificar" (not "Denunciar", which is the chat report). "Old Town" and "Main Street" are rendered "casco
antiguo" and "calle Mayor" (the English uses both capitalised and lowercase forms). The slices disagreed on a few terms and were normalised
("wadi" kept, never "uadi"). Check in play: the hostage count words (`world.hostages.n0` to `n20`: "Ningún", "Un", "Dos"...) are written without
verb agreement because the same word starts a sentence and sits mid-sentence; the Delete key label stays "Del" where a Spanish keyboard shows
"Supr"; the damaged-save file name `damaged-save-{n}.txt` was translated and should probably stay as the English file name.

## `ru` is staged too (GH-1406, GH-1407)

Russian, stacked on `es-ES`: `data/locales/ru/missions.json`, `units.json`, `chrome.src.json` and `packages/app/src/i18n/ru.json`. Machine
translation by Claude, in-house, no paid service, **not proofread by a human**; `ru` is not in `LOCALES`. The Cyrillic faces it needs are the
lead's option B (Fira Sans for Barlow, Oswald for Big Shoulders Display, Plex Mono's own Cyrillic; PR for the fonts). **Plurals:** every Russian
plural carries `one`, `few`, `many` and `other` (`other`, for fractions, takes the genitive singular, as `few` does), and
`tools/validate_chrome_catalogue.mjs` requires that for `ru` and for no other language (`EXTRA_PLURAL_CATEGORIES`): each form must have the
shape of a branch of the English plural of the same argument. Register: military, terse, formal "вы", infinitive for UI and orders, «ёлочки»,
em dashes. Latin-script names (KDF, Sarim, the units, the towns) stay in Latin and are never declined: the sentences are rephrased around them.
**Terminology calls for a proofreader:** Conduct = "Поведение", rules of engagement = "правила применения силы", mission = "задание" (the
briefing section "Mission" = "Задача"), objective = "цель", tile = "клетка" (a UI build tile = "плитка"), squad = "отделение", team =
"расчёт" or "группа", Store = "Интендантство", garrison (verb) = "занимать" (a garrisoned building = "занят гарнизоном"), medic = "санитар",
fire support = "огневая поддержка", suppression = "подавление", Loitering Munition = "барражирующий боеприпас", Charge Squad = "отряд подрыва"
(mission prose says "charge squad" for the same unit, rendered the same way), satchel charges = "ранцевые заряды",
the dock bucket "one-way" = "в один конец", civilians lost = "потеряно" / "потеряны" (never "убито"), campaign posture = "режим", the border
fence = "ограда" (Fence Road and Badlands stay Latin), a D9 "blade" in Bir Tarsha IV = "бульдозер", the unit name "technical" = "Вооружённый пикап" but the loanword is
kept in Latin in prose, civic hall = "общинный зал", souk = "рынок", Old Town = "Старый город" (Main Street stays Latin), Roar coin = "монета Roar",
brigade packs Патруль / Рота / Бригада / Дивизия, a counted game unit = "единица" in numbers and "подразделение" elsewhere, intel =
"разведданные", checkpoint = "КТ" on chips, tiles per second = "кл/с", HP stays "HP", advisor roles = "Советовать" / "Помогать", Desync =
"рассинхронизация", the dock = "док" in prose and "панель" in places. Check in play: the hostage count words (`world.hostages.n0` to `n20`:
"Один", "Два"...) have no agreement with the sentence, because the same word starts a sentence and sits mid-sentence; four countdown strings keep
"s" for seconds where Russian writes "с"; the advisor command strings that took "with N units" were rephrased to avoid inflecting the count.

## Staged versus shipped: lag is reported, wrong is red (GH-1406)

A language is **shipped** when it is in `LOCALES` (`packages/app/src/i18n/locales.ts`): a player can choose it. Anything with files here and not in `LOCALES` is **staged**.

- A **shipped** language is held strictly: every chrome key present and current, every translated mission and unit string carrying the hash of the English it was read from.
- A **staged** language may **lag** the English. A chrome key main added, an English line main edited (a hash that no longer matches), a translated string with no hash yet, or a section the English gained are **reported** by `pnpm validate:data` (a `locale <id> (staged ...) lags the English by N item(s)` block, never a failure). The worklist for a translator is `pnpm locales:pending -- <id>`.
- A staged language still **fails** on what is wrong rather than stale: a key `en` does not have, a changed `{placeholder}` or ICU shape, a value that is not a string, a malformed source hash (not 8 hex characters), a hash for a string it does not translate, a mission or unit that does not exist, a trigger label over 48 characters.
- `en` is the source and is always strict. The strict gate applies the day a language ships; that is the text freeze in practice.

`tools/locale_staging.mjs` decides which is which (`shippedLocaleIds`, `isStaged`); `tools/src/locale_staging.test.ts` builds one input that is green staged and red shipped, and the staged failures that stay red.

## Keeping a staged language current: the worklist (GH-1406)

When main adds a chrome key or edits an English line, every staged language falls behind. `pnpm validate:data` reports that lag and passes (only a shipped language fails on it, above); this is the list a translator works from:

```bash
pnpm locales:pending -- de        # one language (de, es-ES, fr, ru)
pnpm locales:pending -- --all     # every staged language
```

Per language it lists, with the English beside each item: chrome keys that are **missing**, **stale** (the English changed after translation: the `chrome.src.json` hash differs), **unhashed**, of the **wrong shape** (placeholders or plural forms; Russian's extra forms are allowed) or **extra**; and the same for mission and unit strings. It reports only and changes nothing, and exits 0 whatever it finds (2 only for a bad command line). `--json` prints it machine-readable, `--max-chars=N` cuts the Markdown and says how much is left.

`.github/workflows/locales-pending.yml` runs it every Monday and posts the list as a comment on GH-1406 when anything is pending (nothing when everything is current). Both steps are `continue-on-error`, so a bad week never turns anything red. A translator fixes the items, re-translates through the same pipeline as before, and refreshes the hashes with `pnpm locales:chrome-src`.

## Shape

One directory per shipped locale other than `en`, id-matched to
`packages/app/src/i18n/locales.ts`'s `LOCALES` table (`fr`, `he`, …), each
holding up to three files:

```
data/locales/<lang>/missions.json
data/locales/<lang>/units.json
data/locales/<lang>/places.json
```

`units.json` (GH-1406) is unit display text: a unit id to `{ "name"?, "blurb"?, "src"? }` (`src` is the hash block above), nothing else. Every key must be a real unit
id from `data/units/`, and a value must be a non-empty string; `tools/validate_data.mjs` runs each file through
`tools/validate_narrative.mjs`'s `unitOverlayFailures`. A unit or field the file does not mention keeps its `en` text. It is applied
by `@lions/data`'s `applyUnitLocale` through `packages/app/src/unit-text.ts` (`unitName`, `unitBlurb`, `localizedUnit`), set once at
boot next to the chrome catalogue, and read at call time. Unit JSON in `@lions/data` is never edited: the net content digest hashes it,
name included, so a peer on another language must still compute the same digest. Roles and the rest of the chrome stay in `en.json`.

The rest of this page describes `missions.json`.

validated against `@lions/data`'s `MissionLocaleOverlay` shape
(`packages/data/src/index.ts`):

```json
{
  "<mission id>": {
    "name": "…",
    "briefing": "…",
    "sections": { "situation": "…", "mission": "…" },
    "dispatch": "…",
    "aftermath": "…",
    "hostages_place": "…",
    "debrief": { "victory": "…", "defeat": "…" },
    "objectives": { "<objective id>": "…" },
    "objective_say": { "<objective id>": "…" },
    "objective_say_on_fail": { "<objective id>": "…" },
    "triggers": { "<trigger id>": "…" },
    "trigger_say": { "<trigger id>": "…" },
    "wave_say": { "<index in enemy.waves>": "…" },
    "src": { "<path of each translated string>": "<8 hex of its English>" }
  }
}
```

Every field is optional and falls back to `en` per field. A `say` is replaced by its TEXT only: the speaker (`shai`, `idit`,
`net`, `enemy`) and a section's `image` are never translated. `wave_say` is keyed by the wave's index in `enemy.waves` as a string
(a wave has no id). Caps held on a translation: a trigger label 48, a radio line, `dispatch` and `aftermath` 240, `hostages_place` 40.
`sections` is all or none, must be accompanied by a `briefing`, and joined with one space must spell it exactly (the rule the
deploy screen already falls back on). `en/missions.json` carries every one of these fields for every mission that has them, so
copying it gives a translator the full list.

Every top-level key is a real mission id from `data/missions/`; every key
under `objectives`/`triggers` is a real objective/trigger id on THAT
mission. `tools/validate_data.mjs` walks every `data/locales/*/missions.json`
file through `tools/validate_narrative.mjs`'s `overlayFailures` and fails the
gate on an id that does not resolve, or a trigger label translation longer
than the 48-character cap the source label is already held to
(`triggerLabelFailures`, the same module) — a translator's typo would
otherwise ship invisibly, doing nothing, forever.

A mission, objective or trigger the overlay does not mention keeps its `en`
text. A locale that ships no file at all — every locale today, since none of
this has shipped yet — plays every mission in `en`.

## How it reaches the player

`@lions/data`'s `applyMissionLocale(mission, overlay)` returns a new mission
object with the overlay's text substituted in, id by id; the mission's own
JSON on disk is never edited. `packages/app/src/main.ts` calls it where a
mission is resolved for a battlefield, with the overlay fetched for the
CURRENT UI language (`${base}locales/${lang}/missions.json`) — `null` for
`en` or for a language nothing has shipped a file for, which
`applyMissionLocale` treats as a no-op.

### Where the file is served from, and what happens when it is not there

The loaders fetch `${base}locales/<lang>/missions.json`, `units.json` and `places.json`, but the app's `publicDir` is `assets/`, which holds no
locales. **`packages/app/vite-plugin-locales.ts` is the bridge**: in `pnpm dev` a middleware answers those paths from
`data/locales/<lang>/`, and in `pnpm build` it emits every `<lang>/missions.json`, `<lang>/units.json` and `<lang>/places.json` as `locales/<lang>/<file>`
in the output (`packages/app/dist`, which `wrangler.jsonc` serves as its static assets). The set is **derived from this directory**,
never listed: every such file except `en`'s (the generated template is never fetched, so it is not shipped), and nothing else (a
`README.md`, a stray note, anything deeper). Do not copy a translation into `assets/` by hand: a file present in both places is a build
error. A symlinked file or directory is **not** followed, in dev or in the build (one definition, `localeFiles`; dev answers only what it
lists), and the plugin works under a non-root `base` (the app prefixes the URL, the output paths stay `locales/...`).

**The chrome catalogue** (menus, the HUD) is the third file a locale has, and `loadLocale` fetches it as a flat `${base}locales/<id>.json`.
It lives beside the bundled source: add `packages/app/src/i18n/<id>.json` (the sibling of `en.json`), and the same plugin serves it at
`locales/<id>.json` and emits it in the build, derived the same way (every flat `<id>.json` in that folder but `en.json`). Nothing ships
one today. It is not a data/locales file, so `validate:data` does not read it yet.

A non-`en` locale whose file does not arrive is still a null overlay and plays in English, **but no longer silently**:
`i18n/overlay-fetch.ts` writes one `console.warn` per URL naming the URL and what came back (a status, a request that threw, or a
200 whose body is not JSON, which is how the dev server and the Worker answer a path they do not serve). `en` and the pseudo-locales
never warn. A warn and not an error because `pnpm ui:routes` fails on any console error.

