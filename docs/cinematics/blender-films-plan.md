# Story films in Blender: the plan

**For the lead to decide from. 23 Dec 2026. Nothing has been rendered, bought or downloaded.**
Story source: [*The Count*](../campaign/story/README.md) (approved 13 Dec 2026). This plan replaces the
paid-model plan in [README.md](README.md) and [storyboard.md](storyboard.md); it reuses their player and camera ideas.

**In short:** six short films, 152 seconds in all, tied together by Idit's map board and the number
at the top of it. Build **First Light** first: 52 seconds, played when the player opens that mission.

---

## 1. The films, in order of value

| # | Film | Length | Where it plays | What the player learns or feels |
|---|---|---|---|---|
| **1** | **First Light** (pilot) | 52 s | Before mission 1, *First Light*, over its deploy screen | Something was digging under the post. In one night it came up. This yard is all that is left, and it is yours. |
| 2 | **Thirty-two** | 12 s | After winning mission 1 | The board again. A number is written at the top. This is what the war is about. |
| 3 | **One. Two. Three.** | 24 s | Before mission 29, *Umm Zeitoun I* | Three companies' lights in a dark valley. Rockets. The radio calls three times and nobody answers. Shai has lost his battalion. |
| 4 | **The Forward Post** | 20 s | Before mission 45, *Mina Sahil I* | The board, the lamp, a quiet night, then dust. Someone else carries the board out. Idit is gone. |
| 5 | **The Pause** | 20 s | Before mission 8, *Qasr Liwan III* | Guns silent across a road at dawn. Four small figures start to walk. Hope, held breath. |
| 6 | **The Line** | 24 s | After winning mission 48 | The last number on the board, before it is taken down. The firing stops, and nine are still missing. |

Why this order: film 1 reaches the most players. Film 2 is cheap, because it reuses film 1's room. Films 3 and 4
are the story's two great losses, and need almost no people on screen. Film 6 matters most to the story, but few
players will reach it soon.

**The board returns in films 1, 2, 4 and 6.** In the pilot its top line is empty. That is the thread.

**Why not at the very first launch?** The game has a slot for that, but I recommend against it:
- The tutorial is set the week *before* the war, so this film would come too early.
- A browser refuses sound before the player's first click, and this film lives on one sound: digging under the floor.

---

## 2. The pilot, shot by shot: *First Light*, 52 s

**Second cut.** The first, 24 seconds in grey blocks, was shown on 23 Dec. The lead: the sound is not good, he needs
to see people, and the story is incomplete. This cut tells the whole night, puts people in every shot, and is edited
to the bars of the game's theme (92 beats a minute, one bar is 2.6 s).

| Shot | Bars | What is seen | Words on screen |
|---|---|---|---|
| **1. The tunnel** | 1–2 | Under the ground, one lamp. A man digs; armed men wait and walk past | Four years of digging under the Marj. |
| **2. The warning** | 3–5 | Shai and Idit at the map board. A blow under the floor; he looks up, she turns, dust falls | "At night I hear it under the hut." / "I told the major. He told me to train my company." |
| **3. The ground opens** | 6–7 | The post from above. Five shafts open round it and men run out. The village windows stay lit (the lead's choice, 23 Dec) | It came up in one night, all round the post. |
| **4. They come up** | 8–9 | Ground level: men with rifles climb out and run for the post | |
| **5. The gate** | 10–11 | The major stands in the gate between his soldiers. A round lands. A helmet lies on the sand | The major died at the gate. |
| **6. The families** | 12–13 | A mother and a child run down the lane, armed men behind them | The families around the wire had nowhere else to go. |
| **7. The wall** | 14–16 | First light on Shai and Idit. He turns to the yard | At first light, the senior officer still inside was a captain. / The map board, and the count, were Idit Zohar's. |
| **8. The yard** | 17–20 | Everyone still inside runs to the place the mission gives them. The last frame is the first frame of play | Hold the yard until the relief column comes up the road. / *First Light* |

**Limits kept:** nobody is seen hit, there is no blood and no body, and no family is seen caught. It never says how
the mission ends.

**Where the words come from.** Every line is a proposal in this form.
- Shai's two lines are the approved tutorial line, shortened. It is not in the game yet.
- "The major died at the gate." is in the approved rewrite of this mission's opening, not in the game yet.
- The digging, the captain, the families and the last order are shortened from the text the game ships today.
- "The map board, and the count, were Idit Zohar's." is new.

Words are drawn by the game over the picture, never baked into it, so they can be translated. Captions for sounds
come back once the sound is agreed.

**Who plays whom.** There is no 3D Shai or Idit. Shai is a bearded rifleman of `inf_squad`; Idit is the woman of
`officer_infantry` (her head, on a rifleman's body); the major is that team's signaller. They do not match the portraits. The child is drawn more like
a cartoon than the rest.

### Files each shot uses

GLBs are in `art/meshes/`, `.blend` sources in `art/src/`.

| Shot | Shipped files | Built in Blender by script (free) |
|---|---|---|
| 1 | `digger_crew.glb`, `sarim_rifles.glb` | The tunnel, its props and lamp |
| 2 | `inf_squad.glb`, `officer_infantry.glb` | The room, the map board (drawn from the mission's own map file), table, bulb, mug |
| 3–4 | The map's own buildings, walls, trees and bushes; `sarim_rifles.glb` | The shafts, the dust, the ground beyond the map's edge |
| 5 | `inf_squad.glb`, `at_team.glb`, `officer_infantry.glb` | The helmet, the flashes, the sandbags |
| 6 | `civilians/civilian_woman.glb`, `civilian_child.glb`, `office_worker.glb`, `sarim_rifles.glb` | |
| 7 | As shot 2 | The sky, the sandbags |
| 8 | Everything in the mission file: `inf_squad`, `at_team`, `inf_medic_squad`, `vehicles/apc_eitan`, `vehicles/jeep_shoded` | Nothing. A script places it all from `data/maps/marj_perimeter.json` and the mission file |

Three gaps to know about:
- **There is no 3D Shai or Idit**, only portraits. The game's soldiers are built to be seen small, so the camera stays
  two metres or more away from every face.
- **Some shipped models have no `.blend` in the repo**, only the script that made them (hall, fence, trees and
  bushes, tunnel mouth, spoil heap, jeep, officer). The films load the shipped GLB, so this blocks nothing.
- **"I hear it under the hut" is approved but not in the game yet.** The film works without it, and better with it.

---

## 3. The look

**Match the game first.**
- **Colour:** the game's own palette and ground textures, and the same tone curve as the game (ACES, exposure 1.0),
  applied by our script so that film and game agree.
- **Sun:** from the same side as in the game. Shot 8 uses the mission's dawn exactly: sun 22° above the ground,
  `limestone.1`, sky `water.0`, fill 0.9, shadow 0.7.
- **Camera:** shot 8 ends on the game's flat, angled view (30° down, no perspective). The others use a normal lens.
- **Effects:** no bright colour except lamps, windows and the horizon.
- **Trailer:** the store trailer is real gameplay only. These films stay out of it.

**Real photos I opened** (links only, for light and material; nobody and no badge in them is copied):

| For | Photo | What I take from it |
|---|---|---|
| Shot 2 | [Wall map in an underground operations room, 1943](https://commons.wikimedia.org/wiki/File:Staff_officers_plotting_troop_positions_during_the_invasion_of_Sicily_on_a_wall_map_in_the_underground_operations_room_at_Malta,_9_July_1943._NA4094.jpg) | The map is taller than a person and fills the wall; bare plaster; one hard light from above |
| Shot 2 | [Soldiers at a wall map](https://commons.wikimedia.org/wiki/File:U_S_Army_Reserve_Soldiers_support_Allied_Spirit_(7122235).jpg) | Bare concrete block, taped paper, warm light from the side |
| Shot 3 | [A desert village at night](https://commons.wikimedia.org/wiki/File:Beduin_village_in_desert_by_night_-_panoramio.jpg) | Small warm pools of light; everything else nearly black |
| Shots 3–4 | [Dead Sea sinkholes](https://commons.wikimedia.org/wiki/File:Sinkholes_near_the_Dead_Sea.jpg) | Collapsed earth breaks in steep raw edges, darker than the dry surface |
| Shot 7 | [Sunrise over the Ramon Crater](https://commons.wikimedia.org/wiki/File:Sunrise_over_the_Ramon_Crater,_Negev_desert_(33671459324).jpg) | An orange band only at the horizon; the land stays grey-blue, in layers |
| Shot 7 | [Morning mist in the Zin Valley](https://commons.wikimedia.org/wiki/File:Morning_mist_at_Zin_Valley,_Negev,_Israel.jpg) | Mist lies in the low ground; ridges stay clear |
| Shots 7–8 | [The Negev just before sunrise](https://commons.wikimedia.org/wiki/File:View_of_the_Negev_from_Masada_at_sunrise_DSF2801.jpg) | Before the sun, everything is flat and brown-mauve |
| Shot 7 | [Sandbags in an outpost at night](https://commons.wikimedia.org/wiki/File:Life_at_Combat_Outpost_Herrera_111202-A-ZU930-002.jpg) | Sandbags sag and overlap; no two alike |

Two more, opened for the second cut:
- [Sinkholes of the Dead Sea, 35 photos](https://commons.wikimedia.org/wiki/Category:Sinkholes_of_the_Dead_Sea): the
  rim is broken into ledges, and the earth inside is darker and lies in layers.
- [A helicopter's landing light in dust, at night](https://commons.wikimedia.org/wiki/File:Chinook_in_North_African_Exercise_MOD_45150881.jpg):
  dust at night is nearly black, and shows only where a lamp stands in it.

---

## 4. The numbers to approve

**Exact** = a setting we choose, or arithmetic from it. **Estimate** = not measured. **Measured** = read on this laptop (M5 Pro), 23 Dec.

| | Preview of the pilot (stage 2) | Final pilot (stage 3) | |
|---|---|---|---|
| Picture | 1280 × 720, the game's own colours | 1920 × 1080 | Exact |
| Frames | 24 a second, 1,252 in all | 24 a second, 1,252 in all | Exact |
| Blender engine and samples | Eevee, 16 | Cycles, 128, with noise removal | Exact |
| Time per frame | 0.24 s, up to 3.6 s when the laptop is busy | 22 to 38 s, on this busy laptop's graphics chip | Measured |
| Total render time | About half an hour with the waits, this laptop | 8 to 13 hours at that speed. An old Mac is likely slower: one test frame there first | Estimate |
| Meshy, paid services | 0 | 0 | Exact |

**File sizes, at 1.7 Mbit/s for picture and sound together:**

| | Size | Today's limit in the checks |
|---|---|---|
| The pilot, 52 s | 10.6 MiB | 5 MiB a file: **over**. Needs a new limit, or 720p at half the rate (5.3 MiB) |
| Films 1, 2 and 5, 84 s | 17.0 MiB | 15 MiB in all: **over** |
| Films 1 to 4, 108 s | 21.9 MiB | **Over** |
| All six, 152 s | 30.8 MiB | **Over.** Your decision, later |

- **Format:** MP4, H.264 picture, AAC sound. One format plays in every browser the game supports.
- **Risk:** dark scenes can show bands of colour at this size. If they do, I will show you 1080p beside 720p.
- **First load of the game:** adds nothing. A player downloads a film only when its mission is next, and only that film.

**A film never slows the way into a mission:**
- It is fetched quietly in the background. If it is not ready when the player clicks the mission, it does not play,
  and nobody waits. A "Watch the film" button appears on the deploy screen instead.
- The mission loads underneath while the film plays. Whether that makes the film stutter must be measured.
- Skip button, Escape, Space, Enter or a click ends it at once.
- It plays by itself once. After that, only from the button.
- **Reduced motion:** no automatic play; a still picture and the button.
- **Data saver:** nothing is fetched until the player presses the button.
- Captions as above. Sound follows the game's own volume and mute.

---

## 5. What it takes in code

**What works today** (built October, never given a film): a full-screen player with skip and clean-up
(`ui/intro-overlay.ts`), its rules (`ui/cinematics-model.ts`), a small video box on the deploy screen
(`ui/briefing-video.ts`), and size and origin checks (`tools/validate_video.mjs`). MP4 and WebM are allowed.
**Missing:** sound in the full-screen player, captions, a still picture, and any slot tied to a mission.

**To add, by extending that player:**
1. A list, `data/films.json`: each film's file, still picture, mission, before or after, and caption times. It stays
   out of the mission files, so the simulation is not touched.
2. Sound, captions and the still picture in the full-screen player.
3. The "Watch the film" button, and a "seen" mark in the player's settings.
4. Background fetching of the whole file. **This one is needed, not a nicety:** on 23 Dec I asked the live site for
   100 bytes of a sound file and it sent the whole file. Safari normally needs partial answers to play video, so a
   plain video link may fail on iPhones and Macs. I have not tested this in Safari.
5. The Blender scripts, in `tools/films/`. One command per film, which can be stopped and continued. All noise is our
   own code. Frames stay out of git.

**If a film is missing or fails:** the deploy screen appears as it does today, with no message and no waiting. A
failed film is not marked as seen.

**Sound:** the game's theme, in the calm and battle cuts the missions already play, with the game's recorded rifles
and its shell, bomb and whistle effects. Nothing is synthesised. The first cut used the game's wind bed, which the
lead had switched off in October; it is gone.
**Still open:** the theme's licence is not cleared for a commercial build (`docs/ASSET_PROVENANCE.md`, item 3). The film
carries the same question the missions carry today.
**Still missing:** real recordings of digging, running feet, an engine and voices.

**Checks that guard it** (each one shown failing once before it counts):

| Check | Catches |
|---|---|
| `validate:data` | A film with no origin record, over its size, or tied to a mission that does not exist |
| Player tests | Skip, failure, slow download, reduced motion, data saver, playing twice |
| `validate:ui` | Film words that bypass translation |
| Test browsers start with films marked seen | A film covering the screens CI photographs |
| `ui:routes`, on CI | Leaving a mission with a film still running |

`validate_video.mjs` was written for paid AI models and asks when their terms were read. It needs a small change to
accept "made in Blender by this script". The credits must say the films use the game's Meshy-made models.

---

## 6. For the lead

**The second preview is made** (the first was shown on 23 Dec). To make it again:

```bash
blender -b --factory-startup --python tools/films/first_light.py          # the frames; stop and run again at will
blender -b --factory-startup --python tools/films/first_light_sound.py    # the sound
blender -b --factory-startup --python tools/films/join_film.py -- --film=first_light
```

A frame already on disk is never drawn again: after changing a shot, delete that shot's frames from
`art/film-renders/first_light/preview2/` first. The result is `first_light_preview.mp4`, one folder up.
The words are burned into the preview only, so that you can judge them.

**One full-size still per shot** is drawn with the final settings (shots 1 to 8, the seconds are into each shot):

```bash
blender -b --factory-startup --python tools/films/first_light.py -- --final --shots=2 --at=6.2
blender -b --factory-startup --python tools/films/join_film.py -- --film=first_light --stills --from=final
```

Every frame waits while the machine's 1-minute load is 60 or more (`RL_FILM_MAX_LOAD`), so a shared laptop stays usable.

**The lead said yes on 23 Dec** to the story, the words of section 2 and the numbers of section 4, after these were mended:
the major runs up into the gate; the man with the hoe is gone; shot 7 has the warm band at the horizon and sandbags of
its own (`film_lib.sandbags`); and Idit is her own head on a rifleman's body (`film_lib.SWAPS`), because her shipped
model is torn at the sleeves and hands when seen this large. She now carries a rifle.

**The final film:** the frames are independent, so machines can share them by shot.

```bash
blender -b --factory-startup --python tools/films/first_light.py -- --final          # or --final --shots=1,2,3
blender -b --factory-startup --python tools/films/join_film.py -- --film=first_light --final
```

A machine that only draws sends back one near-lossless file per shot, about 90 MiB for the whole film (estimated from
the preview), not 1,252 frames. The join reads them from `art/film-renders/first_light/final/`:

```bash
blender -b --factory-startup --python tools/films/join_film.py -- --film=first_light --final --pack
```

**From drawn frames to the finished film, in one command** (sound, both films, and the packed shots to keep). Every sound
and texture it reads is in this repository; it needs only Blender and `ffmpeg`:

```bash
blender -b --factory-startup --python tools/films/first_light_sound.py && blender -b --factory-startup --python tools/films/join_film.py -- --film=first_light --final && blender -b --factory-startup --python tools/films/join_film.py -- --film=first_light --final --pack
```

**Before another machine, or another Blender, draws the film,** it draws the reference frame and compares it with ours
(`first_light_reference_0275.png`, Blender 5.3.0, this laptop's graphics chip):

```bash
blender -b --factory-startup --python tools/films/first_light.py -- --final --shots=2 --at=6.2
blender -b --factory-startup --python tools/films/join_film.py -- --film=first_light --stills --from=final
blender -b --factory-startup --python tools/films/compare_frame.py -- docs/cinematics/first_light_reference_0275.png art/film-renders/first_light/still_0275.png
```

It reads the means of 24-pixel blocks, so noise does not count. Measured on this frame, in steps of 255:

| The second frame | Brightness | Mean block | Worst block | Verdict |
|---|---|---|---|---|
| Limit | 0.5 | 0.6 | 6.0 | |
| The same, with other noise | 0.00 | 0.14 | 1.1 | same |
| Lamps 5% brighter | 2.04 | 2.04 | 3.8 | not the same |
| 0.2 s later | 0.11 | 2.09 | 106 | not the same |

It writes `first_light.mp4` with no words, for the game, and `first_light_with_words.mp4` to look at.

**What was asked with the preview:**
1. The final numbers in section 4.
2. The words in section 2.
3. **The subject.** A night attack from tunnels is close to real events, and this cut shows the attackers and a family
   running from them. It shows no one hurt, no date and no real place. A picture is stronger than text: tell me if
   shots 4 or 6 go too far.
