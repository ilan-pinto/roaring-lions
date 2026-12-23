# Story films in Blender: the plan

**For the lead to decide from. 23 Dec 2026. Nothing has been rendered, bought or downloaded.**
Story source: [*The Count*](../campaign/story/README.md) (approved 13 Dec 2026). This plan replaces the
paid-model plan in [README.md](README.md) and [storyboard.md](storyboard.md); it reuses their player and camera ideas.

**In short:** six short films, 124 seconds in all, tied together by Idit's map board and the number
at the top of it. Build **First Light** first: 24 seconds, played when the player opens that mission.

---

## 1. The films, in order of value

| # | Film | Length | Where it plays | What the player learns or feels |
|---|---|---|---|---|
| **1** | **First Light** (pilot) | 24 s | Before mission 1, *First Light*, over its deploy screen | Something was digging under the post. In one night it came up. This yard is all that is left, and it is yours. |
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

## 2. The pilot, shot by shot: *First Light*, 24 s

No faces, no speech, nobody hurt on screen, no gunfire in frame. It never says how the mission ends, because the
player has not played it yet.

| Shot | Time | Camera | What is seen | Light | Sound |
|---|---|---|---|---|---|
| **1. The room** | 0–6 s | Eye height, very slow push toward the board | A small concrete room in the post. The map board on the wall, its top line empty. A table, a tin mug of water. The water shivers. Dust falls from the wall. | Night. One warm bulb, hard shadows | A scrape under the floor. It stops. It starts again, closer |
| **2. The road** | 6–10 s | High, slow drift, close to the game's own angle | The post small in the dark, the road running past it. Far off, a few village windows are lit | Deep blue night, small warm windows | Wind. The scrape, faint, now from everywhere |
| **3. The ground opens** | 10–14 s | Low, at the roadside, still | The earth sags, then drops into a dark shaft mouth. Dust rolls over the lens. Behind it the village windows go out, one after another | Night, dust lit from the post | The ground gives way. Then nothing |
| **4. The wall** | 14–18 s | Behind two people, still | Two dark figures at the sandbags, seen from behind, looking at the fields. Mist in the low ground. Nothing moves | First grey, a thin orange line on the horizon | Far-off firing dies away. A radio hisses; nobody answers |
| **5. The yard** | 18–24 s | Starts close, pulls back to the game's exact camera | The walled yard, the squads and vehicles where the mission puts them. The last frame looks like the first frame of play | The mission's own dawn | An engine starts. The sound of the yard |

**On-screen words (proposals, yours to approve):**

| Where | Words | Status |
|---|---|---|
| Shot 2 | The Beit Sahwan road, the night it was cut. | Already in the game (this mission's opening line) |
| Shot 5 | First Light | The mission's name |
| Captions for players without sound | [Scraping under the floor] · [It stops] · [Closer] · [The ground gives way] · [A radio. No answer.] | New |

Words are drawn by the game over the picture, never baked into it, so they can be translated.

### Files each shot uses

GLBs are in `art/meshes/`, `.blend` sources in `art/src/`.

| Shot | Shipped files | Missing, to build in Blender by script (free) |
|---|---|---|
| 1 | None; the game has no interiors | The room, **the map board**, table, bulb, mug. The map on the board is drawn from the mission's own map file |
| 2 | `buildings/wall.glb`, `concrete.glb`, `warehouse.glb`, `house.glb`, `shanty.glb` (all with `.blend` in `buildings/`), `hall.glb`, `fence.glb`; `decor/desert_tree_0..2.glb`, `bush_0..2.glb` | Lit windows; ground beyond the map's edge |
| 3 | `props/tunnel_mouth.glb`, `props/spoil_heap.glb`, `house.glb` | The sinking earth and the dust |
| 4 | `buildings/sandbag_wall.glb`; `inf_squad.glb` (`units/inf_squad.blend`), its `idle` pose; `officer_infantry.glb` as the second figure | Mist; a sky (the game never shows one) |
| 5 | Shot 2's buildings; `inf_squad.glb`, `at_team.glb`, `inf_medic_squad.glb` (`.blend` in `units/`); `vehicles/apc_eitan.glb` (`vehicles/apc_eitan_host.blend`), `vehicles/jeep_shoded.glb` | Nothing. A script places it all from `data/maps/marj_perimeter.json` and the mission file |

Three gaps to know about:
- **There is no 3D Shai or Idit**, only portraits. The game's soldiers are built to be seen small and look rough up
  close. So the pilot shows two outlines from behind, about a quarter of the picture high. No film here needs a face.
- **Some shipped models have no `.blend` in the repo**, only the script that made them (hall, fence, trees and
  bushes, tunnel mouth, spoil heap, jeep, officer). The films load the shipped GLB, so this blocks nothing.
- **"I hear it under the hut" is approved but not in the game yet.** The film works without it, and better with it.

---

## 3. The look

**Match the game first.**
- **Colour:** the game's own palette and ground textures, and the same tone curve as the game (ACES, exposure 1.0),
  applied by our script so that film and game agree.
- **Sun:** from the same side as in the game. Shot 5 uses the mission's dawn exactly: sun 22° above the ground,
  `limestone.1`, sky `water.0`, fill 0.9, shadow 0.7.
- **Camera:** shot 5 ends on the game's flat, angled view (30° down, no perspective). The others use a normal lens.
- **Effects:** no bright colour except lamps, windows and the horizon.
- **Trailer:** the store trailer is real gameplay only. These films stay out of it.

**Real photos I opened** (links only, for light and material; nobody and no badge in them is copied):

| For | Photo | What I take from it |
|---|---|---|
| Shot 1 | [Wall map in an underground operations room, 1943](https://commons.wikimedia.org/wiki/File:Staff_officers_plotting_troop_positions_during_the_invasion_of_Sicily_on_a_wall_map_in_the_underground_operations_room_at_Malta,_9_July_1943._NA4094.jpg) | The map is taller than a person and fills the wall; bare plaster; one hard light from above |
| Shot 1 | [Soldiers at a wall map](https://commons.wikimedia.org/wiki/File:U_S_Army_Reserve_Soldiers_support_Allied_Spirit_(7122235).jpg) | Bare concrete block, taped paper, warm light from the side |
| Shot 2 | [A desert village at night](https://commons.wikimedia.org/wiki/File:Beduin_village_in_desert_by_night_-_panoramio.jpg) | Small warm pools of light; everything else nearly black |
| Shot 3 | [Dead Sea sinkholes](https://commons.wikimedia.org/wiki/File:Sinkholes_near_the_Dead_Sea.jpg) | Collapsed earth breaks in steep raw edges, darker than the dry surface |
| Shot 4 | [Sunrise over the Ramon Crater](https://commons.wikimedia.org/wiki/File:Sunrise_over_the_Ramon_Crater,_Negev_desert_(33671459324).jpg) | An orange band only at the horizon; the land stays grey-blue, in layers |
| Shot 4 | [Morning mist in the Zin Valley](https://commons.wikimedia.org/wiki/File:Morning_mist_at_Zin_Valley,_Negev,_Israel.jpg) | Mist lies in the low ground; ridges stay clear |
| Shots 4–5 | [The Negev just before sunrise](https://commons.wikimedia.org/wiki/File:View_of_the_Negev_from_Masada_at_sunrise_DSF2801.jpg) | Before the sun, everything is flat and brown-mauve |
| Shot 4 | [Sandbags in an outpost at night](https://commons.wikimedia.org/wiki/File:Life_at_Combat_Outpost_Herrera_111202-A-ZU930-002.jpg) | Sandbags sag and overlap; no two alike |

I found no good photo of dust from a fresh collapse. I will look again before that shot is built.

---

## 4. The numbers to approve

**Exact** = a setting we choose, or arithmetic from it. **Estimate** = not measured. **Measured** = read on this laptop (M5 Pro), 23 Dec.

| | Preview of the pilot (stage 2) | Final pilot (stage 3) | |
|---|---|---|---|
| Picture | 640 × 360, grey blocks | 1920 × 1080 | Exact |
| Frames | 12 a second, 288 in all | 24 a second, 576 in all | Exact |
| Blender engine and samples | Eevee, 16 | Cycles, 128, with noise removal | Exact |
| Time per frame | 0.23 s | 15 to 40 s | Preview measured, final estimated |
| Total render time | 67 s, this laptop | 2.5 to 6.5 hours, an old Mac | Preview measured, final estimated |
| Meshy, paid services | 0 | 0 | Exact |

**File sizes, at 1.7 Mbit/s for picture and sound together:**

| | Size | Today's limit in the checks |
|---|---|---|
| The pilot, 24 s | 4.9 MiB | 5 MiB a file: fits, just |
| Films 1, 2 and 5, 56 s | 11.3 MiB | 15 MiB in all: fits |
| Films 1 to 4, 80 s | 16.2 MiB | **Over** |
| All six, 124 s | 25.1 MiB | **Over.** Needs a new limit of 30 MiB, your decision, later |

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

**Sound:** built from the game's own cleared effects, plus a scrape and a ground fall made by our own script. No
music: the theme's licence is still open (`docs/ASSET_PROVENANCE.md`, item 3).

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

**The preview is made** (you said yes on 23 Dec). To make it again:

```bash
blender -b --factory-startup --python tools/films/first_light.py          # the frames; stop and run again at will
blender -b --factory-startup --python tools/films/first_light_sound.py    # the sound
blender -b --factory-startup --python tools/films/join_film.py -- --film=first_light
```

A frame already on disk is never drawn again: after changing a shot, delete that shot's frames from
`art/film-renders/first_light/preview/` first. The result is `first_light_preview.mp4`, one folder up.
The words are burned into the preview only, so that you can judge them.

**With the preview in front of you:**
1. The final numbers in section 4.
2. The words in section 2.
3. **The subject.** A night attack from tunnels, with village windows going dark, is close to real events. The film
   shows no attackers, no victims, no date and no real place. The story already passed your review, but a picture is
   stronger than text. Tell me if shot 3 goes too far; the film also works if the windows simply stay lit.
