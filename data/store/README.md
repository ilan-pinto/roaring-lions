# data/store/: the Steam store page copy

The `<lang>.md` files below are the Steam page copy, and the only thing in this directory. The game is sold once (the lead's premium ruling, 4 Dec 2026), so the in-game cosmetics shelf that used to be catalogued here as well is gone (GH-2043); the cosmetics themselves are `data/cosmetics/*.json`.

**DRAFT. HOLD FOR LEAD: store copy is the lead's call.** Nothing here is published, and nothing reads these files at runtime.

`en.md` is the source (short description, long description, key features, languages, system requirements). `de.md`, `fr.md` and `es-ES.md`
are AI translations (Claude, in-house, no paid service, GH-1407 D3), **not proofread by a human**, and follow `en.md` section for section.
`tools/src/store_copy.test.ts` pins the rules below and the numbers the copy states.

## Rules the copy keeps
- **The fiction, plus one line (GH-1378 Q8, 16 Nov):** KDF, Kedem, the Sarim, real equipment names allowed, and the line "inspired by modern
  Middle East conflicts" (in each language, in the short and the long description). **No specific war, person, place, operation or faith named.**
  The copy names no Kedem town either.
- **Claim nothing the build on main cannot back.** No co-op (no co-op mode exists on main: `packages/net/src/config.ts` has none, and
  `config.test.ts` refuses `mode: 'coop'`; plan `docs/superpowers/plans/2026-10-28-coop-n5.md` did not land), "skirmish" only while the main
  menu offers it (it has since 6 Dec 2026, GH-2058; `store_copy.test.ts` bans the word again the moment the menu entry goes, GH-2748), nothing
  about controllers, Steam Deck, voice, ranked play, leaderboards or achievements.
- **The game is bought once; nothing in it is sold for money (the lead's premium ruling, 4 Dec 2026, GH-2044, replacing the 18 Nov rule that called the game free to play).** Credits are never sold, and Roar coins are earned in play and buy new units and upgrade tiers (the lead's 18 Nov rule on what coins buy stands, GH-1378 Q6). The copy claims only what the build does: there are no coin packs and no paid coins (GH-2043), and it promises no cosmetics (the shelf is gone). **No locale says "free to play", "gratis" or "in-app purchase" in any form:** `tools/src/store_copy.test.ts` keeps a phrase list per language and reads every `<lang>.md` in this directory, comments included, so a re-added phrase (or a new locale with no list) fails.
- **Languages:** only what has shipped. Today that is English; the five planned are staged, not shipped (`LOCALES` in
  `packages/app/src/i18n/locales.ts`).

## Register and wording, chosen on purpose
- **de: "du"** (the register of the German mission text and chrome in `data/locales/de/`); **fr: "vous"**; **es-ES: "usted"**. Not mixed within a language.
- **"Buy it once" is said one way per language**, in the short description, as the bold heading and in the key-features bullet: "Buy it once" /
  "Einmal kaufen" / "Un achat unique" / "Compra única". The test checks all three places. No price is stated: that is the lead's.
- **The numbers are derived, not pinned:** missions (the count of `data/missions/*.json`, spelled out per language) and the
  unit types (more than 40). The shipped count is 49 (Qasr Liwan, Bir Tarsha, Khan Rafid IV, Jurf Nadi and Mina Sahil are in): `MISSION_WORDS` in `tools/src/store_copy.test.ts`
  holds the words for 30 to 49, and the test fails with "add the word" outside the table, so the copy ("Forty-nine missions") and E4 move together.
- **The ban list** has two parts: real-world places, peoples, faiths, persons and operations, matched from the start of a word with accents
  ignored; and every Kedem town and region name, read from `data/campaign/world.json` and the mission names at test time so the list cannot go stale.

## Disclosure: what was generated, what was authored in code (GH-2082, commercial plan D0)

**HOLD FOR LEAD: the disclosure is copy, and copy is the lead's call.** With no human artist, the page says plainly how the game was made and **never claims human-made or human-finished art**. It is one bold paragraph in "About this game", placed so it stays clear of the pricing lines (GH-2044): "How it was made." / "So ist es entstanden." / "Comment il a été fait." / "Cómo se hizo." The English source:

> **How it was made.** Roaring Lions has no team of artists. Most of the 3D models (units, vehicles, buildings and props) were generated with an AI tool, Meshy, from text or images, then reworked in Blender. The portraits and garage pictures are rendered from those models, in Blender or in the game itself. The maps, missions, rules, interface, effects and animation are authored in code and data with an AI coding assistant, and so are most of the sound effects; a few small-arms sounds are public-domain recordings. The story, briefings and in-game text were drafted with the same AI assistant. The main theme was generated with a Google generative-AI music tool, and the fire-support sound effects with ElevenLabs. Every picture fed to Meshy to make a building, vehicle or civilian, all eight ground textures (which are those pictures themselves) and all five character concepts have no recorded origin, and we credit none of them to an artist. The lion emblem of the game's icon has the look of generative-model output, and the tool that made it is not recorded. The German, French and Spanish pages are AI translations that no person has proofread.

| Sentence | Backed by `docs/ASSET_PROVENANCE.md` |
|---|---|
| Models generated with Meshy, reworked in Blender | Status item 3; "Meshy terms of 19 Sep 2026"; the register's vehicle, building, prop and infantry rows; `credits.ai.models` |
| Portraits and garage pictures rendered from those models, in Blender or in the game | "Portraits, plates, icons, coin and favicon": the unit portrait masters are Blender renders (`tools/render_unit_portraits.py`); the garage plates, close-ups and the menu plate come from the running game |
| Maps, missions, rules, interface, effects and animation authored in code and data with an AI coding assistant | The register's "authored as code by an agent (Claude)" rows; CLAUDE.md ("Bones and clips are authored in code, never hand-posed") |
| Most sound effects in code; a few small-arms sounds are public-domain recordings | "Audio, after polish pass F": `tools/gen_audio.py`, procedural synthesis; the GH-1904 small-arms row (three CC0 recordings) |
| Main theme generated with a Google generative-AI music tool; fire-support effects with ElevenLabs (no radio lines: the five generated voice takes were removed, GH-2073) | Open items 2 and 3; `credits.ai.audio`; the theme's own embedded C2PA record, which names Google (`assets/audio/music/holding_the_perimeter.mp3`, pinned by `tools/src/store_disclosure.test.ts`) |
| The story, briefings and in-game text were drafted with the same AI assistant | The lead's ruling by delegation on PR 2127 (8 Dec 2026): the record is about assets and does not say, so the page states it; CLAUDE.md and `docs/campaign/storyline.md` are the text it covers |
| Every picture fed to Meshy, all eight ground textures and all five character concepts have no recorded origin; the lion emblem looks generative, tool unrecorded | Open item 7 (the image fed to Meshy for each supplied building, vehicle, civilian and tile; the five character concepts; the eight ground tiles are their own source image), open item 5 (the lion emblem). The sentence names the full scope, and `tools/src/store_disclosure.test.ts` refuses "a few" or "some" in front of it |
| The translations are AI, unproofread | This README, above (GH-1407 D3) |

**What the page does not say, on purpose.** It names no human as having made, drawn, modelled, painted or finished anything, even negated: `tools/src/store_disclosure.test.ts` refuses those words in every locale, the header comment included, and refuses a locale that arrives with no phrase list or no disclosure paragraph. It also does not mention that the lead recorded the radio lines (`credits.ai.audio` does), because that is a human claim about audio and the lead has not asked for it here, and `tools/src/store_disclosure.test.ts` refuses the words "radio lines" altogether.

**Questions for the lead, none of them settled by this copy:**
- The music is the placeholder D1 plans to replace or clear. If it is bought or recomposed, the "main theme" sentence changes; if it ships as it is, the sentence is right. The tool is named Google now that the file's own record does (the C2PA manifest in the mp3); the generator's product name and plan are still unrecorded.
- Settled by delegation on 8 Dec 2026: the story text, briefings and in-game text are said to be AI-drafted, and the radio lines are not mentioned (PR 2135 removed the five generated takes).
- Steam's own AI-content form asks for the same facts in its own fields. This paragraph is the source for those answers.

## Claim ledger: each claim, and where it lives on main
| # | Claim in the copy | Where it lives |
|---|---|---|
| E1 | The fiction: KDF, Kedem, the Sarim; the "inspired by" line; no real names | GH-1378 Q8 (ruling of 16 Nov); `data/campaign/world.json` (fictional regions), `docs/campaign/storyline.md` |
| E2 | Armour has a front, side and rear; cover and walls stop rounds; height decides what you see; one set of rules for both sides | `packages/sim/src/tuning.ts` (facing arcs, cover, penetration), `packages/sim/src/vehicle-health.ts`; elevation and line of sight: `data/maps/*.json` `elevation`, CLAUDE.md "A map" rules |
| E3 | Rules of engagement and a Conduct score; protected buildings and flagged streets cost Conduct | `packages/sim/src/grade.ts`, `packages/sim/src/credits.ts`, structure `roe_penalty` in `data/structures.json`; `m` civic-hall tiles on nine maps; unit blurbs in `data/locales/en/units.json` ("In a flagged street they cost Conduct") |
| E4 | Forty-nine missions across the Kedem towns, almost all designed for five to seven minutes; units and credits carry on | `data/missions/*.json` (49 files; the test counts them); `target_minutes` 5 to 7 in `data/schemas/mission.schema.json` (one named exemption, the 12-minute tutorial); carry-over: `docs/campaign/README.md` (ledger `requires`/`produces`), `packages/app/src/roster-carryover.ts` |
| E5 | Smoke, mortar barrage, drone sweep and precision strike, paid with intelligence earned by doing the job | `dock.support.smoke_screen` / `mortar_barrage` / `drone_sweep` / `air_strike` in `packages/app/src/i18n/en.json`; `packages/sim/src/intel-earn.ts`; GH-1378/G3 Q1 in `docs/HANDOVER.md` (its git history before GH-1823) ("intel stays the fire-support currency") |
| E6 | Garrison a house, collapse a tunnel, bring down a wall, medic under fire, civilians to the refuge | `packages/sim/src/structures.ts` (garrison), `tunnels.ts` (Yahalom collapse), `wounds.ts` (wounds and rescue), `civilians.ts` (flight to the refuge); units `yahalom_squad`, `demo_squad`, `dozer_d9`, `inf_medic_squad` in `data/units/` |
| E7 | Column, attack formation, ambush | `data/formations/{column,attack,ambush}.json` (GH-859) |
| E8 | A persistent brigade with credits, upgrades and a garage; credits are earned and never sold | `packages/app/src/brigade-account.ts`, `packages/app/src/ui/garage-*.ts`; `packages/app/src/roar-wallet.ts` header; GH-1378 Q6 and G7 in `docs/HANDOVER.md` (its git history before GH-1823) |
| E9 | *(retired, GH-2746)* Free play is no longer claimed: since GH-2751 the main menu offers it in a development build only, so a player cannot reach it. `store_copy.test.ts` bans the words for it in all four languages (`free play`, `freies Spiel` / `freien Spiel`, `partie(s) libre(s)`, `partida(s) libre(s)`). | `freePlayInMenu` in `packages/app/src/ui/menu.ts` |
| E10 | Friend matches with a room code, KDF against Sarim; Skirmish against the computer on the same maps, at three difficulty levels | `packages/net`, `packages/app/src/ui/versus.ts`, `data/versus/*.json` (six maps and the win modes); the computer seat: `playComputer` in `packages/app/src/main.ts` and `packages/app/src/net/offline-match.ts` (GH-1388); named by the menu's own word, **Skirmish** (`menu.nav.skirmish`, the lead's ruling of 19 Dec, GH-2746), in all four languages, since the build ships in English and the menu reads "Skirmish" in each; not described as co-op; the three levels: `data/computer/levels.json` (Easy, Medium, Hard); the same maps: the Skirmish screen lists the versus grounds (`skirmishMaps` in `packages/app/src/ui/skirmish-model.ts`, GH-2746) |
| E11 | Remappable keys, colour-vision modes, text and interface size, reduced motion, three quality presets, save and resume mid-mission | `packages/app/src/settings.ts` (`colorVision`, `motion`, text size, UI scale), `packages/app/src/ui/settings-keymap.ts` (rebind), `packages/render/src/quality.ts` (`high`/`medium`/`low`), `packages/app/src/mission-save-store.ts` (GH-1393, PRs 1478 and 1485) |
| E12 | More than 40 unit types, from rifle squads to tanks and helicopters | `data/units/` (50 files; 47 once civilians and the two wounded types are left out; the test counts them); `mbt_lavi`, `heli_peten`, `heli_yanshuf`, `inf_squad` |
| E13 | **Bought once; nothing in the game is sold for money; credits are earned and never sold; Roar coins are earned in play and buy new units and upgrade tiers** | The lead's premium ruling of 4 Dec 2026 (GH-2044; the game is sold once, no store), which replaces the 18 Nov row. The build backs it as of GH-2043: the coin packs, `PURCHASES_OPEN` and the cosmetics shelf are removed from the client (`tools/src/no_paid_surface.test.ts` goes red if one returns), the wallet's `paid` balance clamps to 0, and coins are earned in play (`roar-earn.ts`: 100 on the first victory, 10 per mission first win, 5 per star, 100 for finishing) and spent on units and upgrade tiers (`stores.lede`: "Coins buy what credits buy"; `buyWithCoins`, `packages/economy/src/stores.ts`). **Not claimed:** a price, a launch date, that coins can be bought (they cannot), any cosmetic, and any promise that a coin-bought unit works against a person. GH-2045 removed the "Bring your brigade" room: a match against another player fields the standard kit for both sides, earned or bought alike (the Worker refuses a kit claim, `packages/worker/src/match/room-fields.ts`; the app sends none, pinned by `coin-claim.test.ts`). The lead retired the 29 Sep no-pay-to-win rule on 18 Nov, so the copy says neither "no pay-to-win" nor "coins never apply against a person"; the README says the match is the standard kit. Whether Roar coins stay in a game that is sold once is the lead's open ruling (GH-2046); if they go, this row and the coin sentence in each locale go with them. |
| E14 | Languages: English; system requirements: placeholder only | `LOCALES` holds `en` alone; no Steam build exists (M5, `docs/HANDOVER.md` (its git history before GH-1823)); WebGL 2 and the low preset: the no-GPU screen (`noGpu.*`). **No WebGPU claim:** a mission draws through the legacy WebGL2 renderer until the cutover (`main.ts`: "A mission always draws through the legacy WebGL2 renderer"; `docs/agent-notes/webgpu-backend.md`), and the test refuses the word. No figures are claimed. |

## Not claimed, and why
Co-op (above); a Sarim campaign (opposition sides are playable in versus only, GH-1378 Q10); voice (audio is postponed);
controller, Steam Deck, achievements, leaderboards, ranked play; a launch date or price; any language beyond English; hardware figures.

## For the lead
- E13 now rests on your 4 Dec premium ruling. The copy names no price and no launch date. Earned coins stay in the copy until you rule on GH-2046; say so and the sentence comes out of each locale.
- `ru.md` does not exist yet: the check already holds a Russian phrase list, so a Russian page cannot arrive with the old claim.
- Steam asks for an AI-content disclosure; the art, music and translation disclosures are yours to write.
- "Middle East" is the one real-world name in the copy, because you ruled the line in.
- The translations are drafts. Every non-English store page needs a native read before it goes up.
