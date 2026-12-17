# Naming audit: the terrain skill's rows outside the Marj (Sur, Naharin, the versus maps)

**Date:** 2026-12-15 · **Issue:** GH-2280 (part of GH-2153) · **Status:** **report only, for the
lead's ruling.** This file edits no row. The edits are a later slice, made only once the lead has
ruled on this report.

**Naming rule for this page** (as in `2026-12-naming-audit.md`). This page names nothing real.
Where the audited file names a real place, people or state, this page gives the line and the
*class* of the name, in square brackets, never the name.

**What was read, and at which commit.**

| source | commit |
|---|---|
| `.claude/skills/levant-terrain/references/game-mapping.md` | this PR's head: `origin/dev` at `ab0fb0bfb` plus GH-2279's G10 edit (two more lines in G10, so every line from 300 on is two higher than its `origin/dev` number) |
| `data/versus/*.json` (which maps are versus maps), `data/campaign/world.json` (which region each map is in) | `origin/dev` at `ab0fb0bfb` |
| `tools/src/perf/blast-captures.ts`, seen while checking | `origin/dev` at `ab0fb0bfb` |

**Scope.** Every row of `game-mapping.md` outside the Marj that keys a map, a theme or a side to a
named real region, people or state. The Marj's rows (73-76) and G2 were re-keyed under A-29 (PR
2191, PR 2198) and are not re-audited. G10 is fixed by GH-2279 in the same PR as this report.

---

## 1. Rules and severity

The rules are those of `2026-12-naming-audit.md` §1: **G2** (all geography is fictional), **N5**
(never a real place, people or nationality), **R6.2** (the real reference leaves the public docs as
well). The precedent is **A-29**: a fictional map's real-place key becomes a **terrain class**, and
real-region photo references stay at region level in `regions.md`, never keyed per fictional map.

The severity key is that page's §2. Here it reads:
- **blocks**: a fictional map, theme, region or country is keyed to a named real place or state.
  That is A-29's class, so it is graded as A-29 was.
- **should change**: a region-level real name tied to a theme, a mechanic or a species, in the
  body text, with no per-map key.
- **fine as is**: names nothing real, or uses a region-level name the skill is built on. A hedge
  says what would break it.

The proposed wordings keep each row's art direction (rock, soil, rainfall, plants, relief), which
is what the row is for. The source keys `[Sx]` stay, so the photo trail stays at region level in
`regions.md`, as PR 2198 did for the Marj.

---

## 2. Findings

### 2.1 The theme table (section 2)

**GM-1 · blocks** · line 57, the `arid` row, its non-Marj half (Milh Flats, Rujm Sawda, Wadi Tarfan)
- **Text:** "loess and salt flats ([a named real desert], [a named real rift valley]), basalt harra
  ([the eastern part of a named real state]), and desert wadis ([a named real desert], [a named
  real peninsula])".
- **Reasoning:** keys three of the theme's fictional maps to named real regions and one real state.
- **Terrain-class wording:** "loess and salt flats of an inland rift basin, a basalt harra of
  boulder fields and mudflats, and gravel-bar desert wadis".

**GM-2 · blocks** · line 58, the `highland` row (Sur: Tel Marum, Qarn Hadid, Umm Zeitoun)
- **Text:** "[a named real hill region] and [the south of a named real neighbouring state] ([a
  named real district]), with [a named real mountain] foothills for the high massif".
- **Reasoning:** keys Sur, the region behind the "mountain wall", to a real neighbouring state by
  name. That is the side-to-state key ruling 6 point 2 removes.
- **Terrain-class wording:** "a high limestone hill country of grey karst over terra rossa at
  900-1,200 mm, with a high massif for the summit maps".

**GM-3 · blocks** · line 59, the `green` row (Naharin, Wadi Halam I-V)
- **Text:** "[a named real hill region], [a named real valley] and [a named real town's] side
  valleys, the [named real river] and [the south of a named real contested plateau] pasture".
- **Reasoning:** keys Naharin to four named real places, one of them contested.
- **Terrain-class wording:** "a winter-green basin of terraced pasture and cultivation: the side
  valleys of a perennial river and a basalt-plateau pasture, in the winter-spring flush".

**GM-4 · blocks** · line 60, the `wetland` row (Ein Qasab, Ein Qasab III, Jebel Matar)
- **Text:** "**[a named real valley] in winter**: marsh, basalt boulders, oak copses on the [named
  real ridge] and [named real contested plateau] foot".
- **Reasoning:** keys three Naharin maps to a named real valley, ridge and plateau.
- **Terrain-class wording:** "**a rift-floor marsh in winter**: reed and papyrus fen, basalt
  boulders, oak copses on the foot of the ridges either side, rain".

### 2.2 The map table (section 3)

Versus maps are marked **(versus)**: `tel_marum`, `milh_flats_l`, `rujm_sawda`, `wadi_tarfan`,
`wadi_tarfan_l` (`data/versus/`). The sixth, `long_crest`, has no row in the file (GM-20).

**GM-5 · blocks** · line 77, `tel_marum` and `_1`-`_3` **(versus)**, Sur
- **Text:** "**[a named real hill region] and the [named real neighbouring state] border massif**
  ([a named real peak], 1,208 m ...); `_3` reads as [a named real mountain] foothills"; notes: "If
  `_3` is framed as high [named real mountain] or [named real range], cedar and winter snow become
  correct".
- **Reasoning:** keys a versus map and Sur's first map to a real state's border by name.
- **Terrain-class wording:** "**a karst border massif above 900 m**, 900-1,200 mm [S14]; `_3` reads
  as the foothills of a snow-capped high massif"; notes: "If `_3` is framed as the high massif
  itself (above about 1,500 m), cedar and winter snow become correct (G3)".

**GM-6 · blocks** · line 78, `qarn_hadid` and `_2`, `_3`, Sur
- **Text:** "**The [named real river] gorge and the [named real castle] ridge**"; "`_3` is a [named
  real district] terraced village"; notes: "matches the [named real river]'s role as a barrier".
- **Reasoning:** keys the maps to a real river and fortress. The notes tie the map's rock wall to
  that river's role in a real conflict.
- **Terrain-class wording:** "**a deep limestone river gorge under a castle ridge** (gorge up to
  about 275 m [S55]); `_3` is a terraced hill village"; notes: "The rock wall with two gates matches
  a gorge's role as a barrier".

**GM-7 · blocks** · line 79, `umm_zeitoun` and `_2`-`_4`, Sur
- **Text:** "**Olive-terrace basins of [a named real hill region] and [the south of a named real
  neighbouring state]**; also [a named real hill region] [S1]".
- **Terrain-class wording:** "**olive-terrace basins of a limestone hill country** [S1]".
- **Note:** the notes column reads the map's own fictional name and names nothing real. It is fine
  as is.

**GM-8 · blocks** · line 80, `wadi_halam_basin` and `_2`-`_5`, Naharin
- **Text:** "**[named real river] and [south of a named real contested plateau] pasture, or the
  [named real town] and [named real spring] side valleys, in February-April**"; notes: "Cattle on
  open pasture is authentically [named real contested plateau] [S25]".
- **Terrain-class wording:** "**basalt-plateau pasture and the side valleys of a perennial river, in
  February-April**"; notes: "Cattle on open basalt pasture is authentic [S25]".
- **Note:** the gallery-tree sentence is GM-17.

**GM-9 · blocks** · line 81, `ein_qasab`, `ein_qasab_3`, Naharin
- **Text:** "**[a named real valley] and [a named real lake site]** [S18][S19]"; notes: "Real [named
  real valley] colour notes".
- **Terrain-class wording:** "**a drained and part-restored rift-floor marsh** [S18][S19]"; notes:
  "Real rift-marsh colour notes".

**GM-10 · blocks** · line 82, `jebel_matar`, Naharin
- **Text:** "**[a named real ridge] or western [named real contested plateau] hill farm in winter
  rain**".
- **Terrain-class wording:** "**a basalt-ridge hill farm in winter rain**".

**GM-11 · blocks** · line 83, `milh_flats`, `milh_flats_l` **(versus)**, Milh
- **Text:** "**[a named real tell] / [a named real basin]** ([the tell's other real name], a loess
  plain [S32]) or an **[a named real rift valley] and [a named real sea] sabkha** [S20][S21]".
- **Terrain-class wording:** "**a loess basin under a tell** [S32] or **a rift-floor sabkha by a salt
  lake** [S20][S21]".
- **Note:** the notes column reads the map's own name ("the name says salt") and names nothing real.

**GM-12 · blocks** · line 84, `rujm_sawda` **(versus)**, Amar or Kharat
- **Text:** "**[a named real harra], the [named real state, as an adjective] '[the region's real
  English nickname]'** [S46]".
- **Terrain-class wording:** "**a basalt harra**, a black boulder desert [S46]: basalt boulder fields,
  qa' mudflats, cairns, cones".
- **Note:** the notes column ("'Sawda' means black") reads the map's own name. Fine as is.

**GM-13 · blocks** · line 85, `wadi_tarfan`, `wadi_tarfan_l` **(versus)**
- **Text:** "**A [named real desert] or [named real rift valley] desert wadi**".
- **Terrain-class wording:** "**a gravel-bar desert wadi** with acacia and tamarisk [S37]".

**GM-14 · blocks** · lines 89-95, the map-less countries (Zol Erg, Kharat Badlands, Amar Steppe,
Rimon Hills)
- **Text:** each fictional country is keyed to named real places: Zol Erg to [a named real
  peninsula's north] and [a named real desert's north-west]; Kharat to [a named real marl formation]
  and [a named real desert basin]; Amar to [a named real steppe, with its state as an adjective];
  Rimon to [two named real hill regions] or [a named real crater's rim].
- **Reasoning:** these are suggestions, not shipped maps. But they key a fictional country to real
  places in the same way A-29 keyed a fictional town.
- **Terrain-class wording:**
  - Zol Erg: "a linear-dune erg [S41]: the one place where 'sand everywhere' is correct";
  - Kharat: "marl and loess badlands of a rift floor [S32][S20]";
  - Amar: "an *Artemisia* steppe under 200 mm [S47]";
  - Rimon: "chalk hills [S8][S14], or the rim of an erosion cirque [S30]".

### 2.3 The body text (sections 4 and 5)

These name real regions at region level, tied to a theme, a mechanic or a species, not to a map.

**GM-15 · should change** · line 111 (G1)
- **Text:** "Basalt is the [named real contested plateau] and [named real region] signature".
- **Terrain-class wording:** "Basalt is the signature of the region's north-eastern plateaus
  [S24][S27]".

**GM-16 · should change** · lines 163-165 and 185 (G3, G4)
- **Text:** "natural range in [a named real state]"; "The [named real hill region] and [south of a
  named real state] hills carry [a real people's name as a species' common name]-oak maquis";
  line 185: "In [a named real state] many are abandoned under garrigue".
- **Terrain-class wording:** "natural range in the high mountains is about 1,200-2,000 m"; "The
  region's 300-900 m limestone hills carry evergreen-oak (*Q. calliprinos*) maquis"; "On the
  northern ranges many are abandoned under garrigue".

**GM-17 · fine as is** · lines 80, 243 and 246 (the gallery tree)
- **Text:** a riparian poplar's common name, which carries a real river's name.
- **Hedge:** this is a species name, and its Latin binomial carries the same word. Writing "desert
  poplar" alone would remove it, if the lead wants species names held to the same rule.

**GM-18 · should change** · line 305 (G11, Sur's skyline)
- **Text:** "the 'mountain wall', with [a named real mountain] and [a named real range] snow".
- **Terrain-class wording:** "the 'mountain wall', with snow on the high massif behind it in winter
  and spring".

**GM-19 · should change** · lines 331, 334, 336 and 337 (section 5)
- **Text:**
  - line 331: the `b` mechanic is "literally the [named real contested plateau] and harra reality",
    with a quotation from [S26], a history of a real battle;
  - line 334: "`~` marsh matches the [named real valley]";
  - line 336: "the [three named real regions] mosaic";
  - line 337: "the [named real valley] and [named real contested plateau] foot".
- **Reasoning:** these are region-level and argue that a mechanic is authentic. Line 331 is the
  sharpest, because its evidence is a real battle's history.
- **Terrain-class wording:**
  - line 331: "This is the basalt-plateau and harra reality: dense basalt is 'extremely difficult,
    even for modern vehicles' [S46]" (it keeps [S46] and drops [S26]);
  - line 334: "matches a rift-floor marsh before drainage";
  - line 336: "is the limestone hill country's mosaic";
  - line 337: "are a rift marsh and a basalt-plateau foot in December-February".

### 2.4 Checked and clear

**GM-20 · fine as is** · the versus map `long_crest`
- **Text:** none. It has no row in the file, so nothing keys it.
- **Hedge:** when a row is added, it is written as a terrain class from the start.

**GM-21 · fine as is** · the region-level name the skill is titled by (line 1, and lines 234, 236,
243, 267)
- **Hedge:** it names a whole historical region, no state or people. It is the skill's own scope,
  as with `regions.md`.

**GM-22 · fine as is** · the campaign-geography quotes (lines 45-49) and G7's "Real Naharin pasture"
(line 247)
- **Hedge:** these quote `world.json`'s fictional blurbs or name a fictional region. They name
  nothing real.

**GM-23 · fine as is** · the Sources list (lines 372-419)
- **Hedge:** PR 2198 kept the URLs, with a class description where a key was per-map. [S26] is used
  only on line 331 (GM-19). If GM-19's wording lands, [S26] is unused and goes with it.

---

## 3. Seen while checking (outside the file; not a full audit)

**GM-24 · should change** · `tools/src/perf/blast-captures.ts` lines 959 and 964-965
- **Text:** two comments quote the rows and carry their keys: "(tel_marum, highland, [a named real
  hill region])" and "(rujm_sawda, the [named real harra])".
- **Terrain-class wording:** "(tel_marum, highland, karst hill country)" and "(rujm_sawda, a basalt
  harra)", in the same slice as GM-5 and GM-12.

---

## 4. Summary

**Counts by severity (24 findings).**

| severity | count | ids |
|---|---|---|
| blocks | 14 | GM-1 to GM-14 |
| should change | 5 | GM-15, GM-16, GM-18, GM-19, GM-24 |
| fine as is | 5 | GM-17, GM-20, GM-21, GM-22, GM-23 |

**The later slice** is one edit of `game-mapping.md` that applies the terrain-class wordings above
(GM-1 to GM-16, GM-18, GM-19), plus GM-24's two comments, with no change to any art direction. It
waits for the lead's ruling on this report. Two choices are the lead's:
1. whether the theme table (GM-1 to GM-4) keeps a region-level real name at all, or carries terrain
   classes like the map table;
2. whether species common names fall under the rule (GM-17).

**Not done here.** `regions.md` and `materials-and-palette.md` are region-level by design (A-29)
and were not audited. Nor were the other skills' references.
