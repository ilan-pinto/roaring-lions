# Commercial readiness plan

Date: 4 December 2026. Source: the marketability review of v0.136.0 (six
reads plus one hands-on play of the menu, tutorial, campaign board and First
Light). Owner of the breakdown: the factory manager. Every number below that
is a target is the lead's to confirm.

## Goal

A premium game people pay for and do not call AI slop. The lead's order:

1. Visual quality from 5.5 to 7 or above.
2. Multiplayer from 4 to 7.
3. Performance from 4 to 7.
4. Then everything else in the review (audio, writing, theme, onboarding,
   store page).

## Ruling recorded here

**Premium, not free to play (lead, 4 Dec 2026).** The game is sold once. No
paid coin packs and no store. This reverses GH-1378 Q6 of 18 Nov ("coins buy
units") as far as money is concerned and retires the cosmetics shelf
(GH-1416). Still open for the lead, see "Rulings needed".

## What a 7 means (exit bars)

Each track ends on a bar someone can fail. A track is not done on a merge.

| Track | Bar for 7 |
|---|---|
| Visual | (a) The lead passes a 10-frame hero sheet captured on Metal at play zoom. (b) Five people who have not seen the game look at 3 frames for 3 seconds each; none says "AI" or "asset flip" unprompted. (c) Units pass a value gate against every theme's ground at default zoom. (d) One look: no frame mixes photo-baked and flat-palette assets side by side. |
| Multiplayer | (a) A stranger gets a 1v1 match from a queue in under 2 minutes at test load. (b) Skirmish against the computer on every versus map, three levels that differ in behaviour, not only in units withheld. (c) A dropped player reconnects or the match ends with a clear result. (d) A replay of any finished match can be watched. (e) 20 human games recorded, no map and matchup outside 60/40. |
| Performance | (a) LIVE cadence (not submit, not synced) of 60 fps at 150 living units on `high`, 1280x720, M3 Pro, Metal. (b) 60 fps at 300 on `medium`. (c) 30 fps floor at 150 on `low` on one named integrated-GPU laptop. (d) A minimum spec is published and the preset is chosen automatically on first boot. |

The largest authored mission fields 65 units, so (a) covers every shipped
mission with headroom; the "300 units" store claim is dropped unless (b) holds.

## Order of work

Tracks A, B and C run in parallel: they use different builders. Three
ordering rules:

- **C1 and C2 (measure, then cut skinned draw calls) land before any bulk
  re-export of figures in track A.** C2 changes how a team is drawn; art
  re-exported before it is re-exported twice.
- **P0 (premium retirement) lands before B2 (public queue).** The queue then
  has one room kind to support: standard kits.
- **D1 (human key art, logo, music commission) starts in week 1.** Long lead
  time, no dependency on code.

## P0. Premium retirement (week 1)

1. Remove paid coin packs, `PURCHASES_OPEN` and the cosmetics shelf (GH-1416
   C1 work stops; its PR 2022 copy line is void).
2. Rewrite `data/store/*.md`: drop "Free to play" in all five languages; row
   E13 of `data/store/README.md` is replaced by the premium ruling.
3. Versus: remove the "Bring your brigade" room and the coin claim path;
   matched rooms already field standard kits.
4. Accounts: keep sign-in for saves and versus results only if the lead wants
   it; the admin coin-correction page goes with the coins if they go.
5. Free demo scope: the tutorial plus the Beit Sahwan arc in the browser; the
   full game in the desktop build.

## Track A. Visual quality to 7

Standing rules apply: every look fix starts from reference photos; the lead
approves art numbers and any Meshy budget before a render or a call; mock
before build.

| # | Slice | Why | Who |
|---|---|---|---|
| A0 | Art inspector station (lead, 4 Dec): an independent role that keeps the roster consistent. Owns a one-page art standard in numbers, a reference set the lead has passed, and a ledger row per asset; reviews every art PR, audits the roster weekly, and never builds. First task: a baseline audit of the v0.136.0 roster | Nobody owns "does this asset belong to the same game"; it is the standing owner of bar (d) | factory manager sets up the station |
| A1 | Value gate: units against ground at default zoom, per theme, as a `validate:meshes` or capture check with a constructed failing input | Units are small and low-contrast; the team's own art gap 1 | tech-artist specs, render-vfx builds |
| A2 | One look. Pick ONE direction from a mock sheet: (i) re-bake trees, rocks and props to the vehicles' fidelity, or (ii) de-light and flatten the Meshy bakes toward the palette. Then apply across the roster | Art gap 2; the mixed look is the main "asset flip" tell | tech-artist mock, lead picks, blender-art builds |
| A3 | Team mark redesign: the flat blue patch reads as pasted on. Mock two alternatives on the Lavi and one carrier | Seen on every vehicle | tech-artist, blender-art |
| A4 | Hero asset rework, in-house (no human artist is available; lead, 4 Dec): the five named characters' portraits and the six most-seen vehicles (Lavi, Namer, Eitan, Kipod, Shoded jeep, one technical). For each, list the visible AI tells from a close crop (waxy skin, mushy cloth and webbing, melted small parts, baked-in light), then fix them. Meshy stays the source of the art (the lead pays for it for this purpose): first try a re-generation or re-texture from a better input image and one shared style reference, within a credit budget the lead approves; then finish in Blender code: de-light the bake, rebuild the mushy parts as modelled geometry, re-author materials to the sourced PBR values, re-render the portrait. Reference photos first; crops to the lead before any build | The store page cannot say "human-finished", so the art has to pass on coherence and care alone | tech-artist lists tells and reviews; blender-art builds after C2 |
| A5 | Play-zoom readability: default zoom, figure scale, and a cap on cloud-shadow darkness (Tel Marum free play is near-black under shadow) | First-frame impression | render-vfx |
| A6 | Menu backdrop and campaign board: the menu plate is a flat tan field; the board is a small diorama in an empty page. Re-stage both from in-game hero frames | The first two screens undersell the game | render-vfx, tech-artist |
| A7 | Overlay discipline: fewer fan and cone lines at rest; show on selection or hover | Battlefield is dominated by overlay lines in wide shots | render-vfx |
| A8 | Ground life: vehicle tracks, wear and grime that grow in play | Listed art gap; makes ground read as a place | render-vfx |
| A9 | Hero sheet and the 3-second test (bars a and b) | The exit | tech-artist prepares, lead judges |

## Track B. Multiplayer to 7

| # | Slice | Notes | Who |
|---|---|---|---|
| B1 | Skirmish against the computer, pulled forward from M3 (12 Feb 2027): any versus map, both factions, from the main menu | The largest retention gap; no network needed | builders, sim-guard on anything R4 |
| B2 | Computer seat that plays differently by level (scouting, target choice, retreat), not only by units withheld | Bar (b) | builder, balance-analyst |
| B3 | Casual public queue (GH-687, already unparked). Unranked, standard kits only | Spec exists: `docs/superpowers/specs/2026-10-28-public-matchmaking-design.md` | backend-engineer |
| B4 | Relay capacity: the Workers Free plan caps at about 38 busy matches a day by that spec's arithmetic. Costed options to the lead | Lead decision (cost, production) | backend-engineer proposes |
| B5 | Disconnect, reconnect and desync: a clear result every time; desync report through the feedback path | Bar (c) | backend-engineer |
| B6 | Replay viewer: play back a finished match or mission from its command log; pause, speed, free camera | Cheap on a deterministic sim; also feeds the trailer | builder |
| B7 | Human balance read: 20 recorded games across the open cells, then tune | Bar (e); bot-v-bot evidence is not human evidence | balance-analyst, lead recruits testers |
| B8 | Ranked (GH-1399) stays parked until B3 and B7 hold | | |

Mission co-op stays ruled out (GH-191).

## Track C. Performance to 7

Heavy captures and perf runs go to RL Old Mac. Every number is stated with
backend, resolution and tick.

| # | Slice | Notes | Who |
|---|---|---|---|
| C1 | Measure LIVE cadence at 65, 150, 300 living units on all three presets. `docs/PERFORMANCE.md` R1 has submit and synced only | Nothing else in this track can be judged without it | perf-analyst |
| C2 | Cut skinned draw calls: 12.35 calls a living unit on `high`. Options to design and cost: merge a team's meshes into one skinned mesh; instanced skinning with a bone texture; baked vertex-animation textures for far figures | The dominant cost; `pnpm perf:census` ratchets down with it | perf-analyst designs, render-vfx builds, blender-art for any export change |
| C3 | Shadow pass: 3.745 calls a unit. Far figures out of the shadow pass or into a cheap proxy | | render-vfx |
| C4 | Distance LOD for figures and vehicles below a zoom threshold | | render-vfx, blender-art |
| C5 | Pixel cost: the synced remainder grows 11 to 18 ms with DPR. Resolution scale, post chain cost, per-preset DPR cap | | render-vfx |
| C6 | Building instancing (GH-2017, already ruled A) | In flight | render-vfx |
| C7 | Hardware sweep (GH-1412): a named integrated-GPU laptop and a mid Windows desktop. Publish the minimum spec; choose the preset on first boot | Bars (c) and (d) | perf-analyst, RL Old Mac plus one borrowed Windows machine |
| C8 | Memory: the audit notes 2.1 to 3.5 GB a tab. A budget and a `perf:memory` ceiling for the desktop build | | perf-analyst |

## Track D. Everything else

Starts in week 1 where marked, otherwise after A, B and C are staffed.

**D1. Store-page anchors, in-house (week 1).** No human artist or composer
is available (lead, 4 Dec), so:
- Key art and capsules are staged in-engine: a composed First Light scene
  rendered at high resolution through the game's own renderer, so the capsule
  shows the real game. No generated illustration.
- Logo: the existing chevrons and wordmark, redrawn as a vector with a small
  mark, mono and reversed versions.
- Music: three or more tracks bought from a licensed library whose terms
  allow use in a sold game, replacing the AI theme. This is a purchase, not a
  hire; the lead picks and pays. If the lead prefers to keep generated music,
  its generator and terms must be recorded first (`docs/ASSET_PROVENANCE.md`
  open item 3) and it is disclosed.

**D2. Audio.** English unit barks (select, acknowledge, attack, under fire)
for infantry and vehicles: recorded by the lead or volunteers as with
`attack_02a`, or generated on a paid plan with the plan recorded and
disclosed. Ambience on; weapon variety through GH-1904. The five ElevenLabs
Hebrew lines are replaced or cleared (open item 2).

**D0. Honest disclosure as a stance.** With no human artist the store page
says plainly what was generated and what was authored in code, and never
claims human-made art. The defence against "slop" is coherence, readable
combat and visible care, which tracks A and D3 carry.

**D3. Writing.** An editing pass by the narrative-designer, read by the lead: briefings to three beats (story line,
objective, one tip), numbers moved into the objective list; distinct voices
for Shai and Idit; enemy and civilian voices; trigger labels as events;
a first-run glossary for Conduct, Intel, Logistics and Broken.

**D4. Theme.** `docs/campaign/storyline.md` D12 names a real attack as the
opening's structural reference and the fiction maps onto it closely. Options
to the lead: keep as is with a content advisory and neutral store copy, or
move the opening further from the real event. Lead's call; narrative-designer
drafts both.

**D5. First 15 minutes.** Five cold testers through the tutorial with
`?tester=` (GH-302, GH-1408) before any tutorial change. Then: fix the
squad-or-drone pick at the "take command" beat (a click on the squad selected
the recon drone and skipped a step in the review's play); a four-minute
default path with the rest as optional field-manual missions; edge pan on by
default; a one-line "why" on a bounce or a penetration.

**D6. Store and ship.** Steam page early; desktop wrapper from
`tools/desktop`; a trailer under 60 seconds cut from First Light and the
replay viewer; plain AI disclosure matching the provenance record; the Meshy
section 2.4 identifier stamped on the 151 GLBs; README's "48 missions"
corrected to 49; locales completed for the five missing catalogues.

## Rulings needed from the lead

One at a time, in this order:

1. Earned Roar coins under premium: remove them and keep brigade credits as
   the one currency (recommended), or keep coins as an earned-only reward.
2. Accounts under premium: keep for cloud saves and versus results, or
   retire sign-in until Steam identity replaces it.
3. Music: buy licensed library tracks (recommended), or keep generated
   music with its terms recorded. And the Meshy credit budget for A2 and A4,
   if any re-generation is needed.
4. Relay plan and cost (B4).
5. Track A2's direction, from the mock sheet.
6. Theme option (D4).
7. The bars in "What a 7 means", as written or amended.
8. Price band (review suggested 12 to 20 US dollars) and Early Access or not.

## For the factory manager

1. Break each slice into issues with a risk class, a reviewer and an exit
   check that has been watched to fail.
2. Retirement: list the open issues and PRs this plan makes obsolete (paid
   coins, cosmetics shelf, bring-your-brigade rooms, free-to-play copy, the
   admin coin page) and bring the list to the lead before closing any. Do not
   close the wider backlog.
3. Re-rank what stays against the four tracks; anything not serving a track
   or a release in flight is parked, not closed.
4. Staff A, B and C in parallel; C1 and the A1, A2 and A3 mocks are the
   first pulls. P0 is week 1.
5. Sim-touching slices (B2, anything in B5 that reaches the sim) follow the
   usual `sim-guard:approved` path.

## Issue map (filed 4 Dec 2026)

| Slice | Issue | Slice | Issue |
|---|---|---|---|
| P0a paid packs, shelf | GH-2043 | B1 skirmish | GH-2058 |
| P0b store copy | GH-2044 | B2 computer levels | GH-2059 |
| P0c brigade room, claim | GH-2045 | B3 casual queue | GH-687 |
| P0d accounts, coins (ruling) | GH-2046 | B4 relay options | GH-2060 |
| P0e demo scope | GH-2047 | B5 disconnects | GH-2061 |
| A1 value gate | GH-2048 | B6 replay viewer | GH-2062 |
| A2a look mock | GH-2049 | B7 human balance | GH-2063 |
| A2b look build (ruling) | GH-2050 | B8 ranked (parked) | GH-1399 |
| A3 team mark mock | GH-2051 | C1 live cadence | GH-2064 |
| A4 hero rework (credits) | GH-2052 | C2a draw-call design | GH-2065 |
| A5 play-zoom readability | GH-2053 | C2b draw-call build | GH-2066 |
| A6 menu and board | GH-2054 | C3 shadow pass | GH-2067 |
| A7 overlays | GH-2055 | C4 distance LOD | GH-2068 |
| A8 ground life | GH-2056 | C5 pixel cost | GH-2069 |
| A9 hero sheet | GH-2057 | C6 building instancing | GH-2017 |
| D1a theme provenance | GH-2071 | C7 hardware sweep | GH-1412 |
| D1b in-engine anchors, music | GH-2072 | C8 memory budget | GH-2070 |
| D2a ambience, voice lines | GH-2073 | D4 theme drafts | GH-2076 |
| D2b barks (source choice) | GH-2074 | D5a tutorial pick bug | GH-2077 |
| D3 writing pass | GH-2075 | D5b first 15 minutes | GH-2078 |
| D6a desktop build | GH-2079 | D6b disclosure, README | GH-2080 |
| D0 honest disclosure | GH-2082 | Art inspector baseline audit | GH-2083 |
| Art standard (after A2a) | GH-2084 | | |
