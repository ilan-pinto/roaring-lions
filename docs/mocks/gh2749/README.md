# GH-2749: the Skirmish screen's setup design

On 18 Dec 2026 the lead said the Skirmish screen "doesn't have any design, it looks lame". This folder holds the design record:
- the screen as it was;
- the two candidate layouts;
- the build of the lead's pick.

## The pictures

| File | What | How it was taken |
|---|---|---|
| `today.png` | The screen as it was on dev: one long column of identical boxes. | One Metal capture (ANGLE Metal, Apple M5 Pro), 1280x720, DPR 1, music off, its own port. |
| `mock-a.png` | Mock A, "setup board": the maps as a grid of picture cards; one panel on the right holds the chosen ground, the side, the level and Start. | Same capture. |
| `mock-b.png` | Mock B, "lobby": a compact map list; the chosen ground as a hero with a face-off ("You: KDF against Computer: Sarim"); side, level and Start in one row underneath. | Same capture. |
| `mock-a-closed.png` | Mock A on The Long Crest. Its one pairing is not yet checked, so that card is greyed, says why, and Start is off. | Same capture. |
| `build-skirmish.png` | The build: A, plus B's face-off banner in A's right panel. Map pictures are shaded by relief. | SwiftShader, 1280x720, DPR 1, music off. This is a 2D DOM screen, so the backend does not change the picture. |
| `build-skirmish-closed.png` | The build on The Long Crest (the closed case). | SwiftShader, as above. |
| `build-skirmish-tel-marum.png` | The build on Tel Marum, playing Sarim. | SwiftShader, as above. |

**The lead's pick (18 Dec, recorded on GH-2749):** mock A, plus mock B's banner in A's right panel.

## References (links only; no image is copied here)

1. **Age of Empires IV, Skirmish:** https://ggrecon.com/guides/age-of-empires-4-skirmish-mode-how-to-win (the "Skirmish Presets" picture)
   - **Layout:** a large "Create Game" card, beside a grid of preset cards. Each preset has a title, a one-line story, and a footer with the mode, the win condition and the map.
   - **What it does well:**
     - the map comes as a named, described match;
     - the story says who fights whom;
     - "one click to play" is kept apart from the full lobby.
2. **Dawn of War IV, skirmish settings:** https://allthings.how/dawn-of-war-4-skirmish-settings/
   - **Layout:**
     - A map screen: a filter bar over a grid of painted map tiles, and a detail pane with the chosen map's minimap, description and a Select button.
     - A lobby: one row per seat, holding faction, commander portrait and AI difficulty. Start Match sits at the far right of the bottom bar.
   - **What it does well:**
     - map tiles you can see, with a detail pane;
     - the side and its portrait in one place;
     - difficulty sits beside the seat it belongs to.
3. **Defilade, playing the AI:** https://allthings.how/defilade-how-to-beat-the-ai/ (early access, modern combined-arms; not a leading title)
   - **Layout:** a sparse menu over a live battlefield. One row per seat; a map generator with three sizes; the AI's handicap is a visible supply percentage.
   - **What it does well:**
     - the map choice is cut down to what matters;
     - the handicap is stated in game terms, not as an abstract level. Our level line does the same: "leaves one of its two Lavi tanks at home".

**Not found as a usable public page:**
- StarCraft II: its wiki refuses automated reads, and the official news page is behind an age gate.
- Company of Heroes 3: the lobby-rework notes carry no picture.
- Command & Conquer Remastered: the official page is gone.
- Beyond All Reason, WARNO and Steel Division 2: no setup screen in their public screenshots.

**What the build took from them:**
- the map as a picture card with a detail panel (Dawn of War IV);
- the face-off naming who fights whom (Age of Empires IV's presets);
- the level described in game terms (Defilade's handicap).

## Notes on the two mocks (as reported before the pick)

- **A, setup board.**
  - **What it changes:** all eight grounds are seen at once, each its own picture. The choices read top to bottom in one panel and end in one Start.
  - **What it costs:**
    - the map pictures are mid-sized;
    - the panel is dense at 720 pixels high.
- **B, lobby.**
  - **What it changes:** the chosen ground is large, the face-off names both sides, and the list is compact.
  - **What it costs:**
    - map thumbnails are small, so the grounds cannot be compared at a glance;
    - the setup row is wide;
    - it is more layout to keep at narrow widths.
