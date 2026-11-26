# Dense 96x96 versus maps: three design notes (GH-1791 M1, part of GH-974)

These are three notes for the lead to pick two from. They are design only: there is no map JSON and no `data/` change. M2 builds the two picked notes as `tools/maps/<id>/build.mjs`, staged under `docs/campaign/staged_maps/`.

**Why.** On GH-974 (3 Nov) the lead said versus maps have too few obstacles, houses, towns, roads and infantry cover, so most matches become one all-in fight. Each note below is built around two or three decisions the ground forces. The 6 Oct rule still holds: buildings must not hide the fight. So the density comes from rock, scree, terraces, cliffs and cover belts first, then low sheds and short wall runs, with at most two houses to a town.

**How D9 is read.** A map has one `terrain` value. D9's default, "arid town + highland ridgeline", is met by giving every note both a town and a ridgeline, and varying which one dominates:
- A is highland and ridge-led;
- B is arid and town-led;
- C is arid and split between the two.

Only C offers the green farmland stretch, and only as a variant.

**How the figures were made.** Each plan was rastered at tile level in a throwaway script (not committed) and measured with the repository's own instruments:
- `parseMap` for the structure counts;
- `measureVersus` against `VERSUS_CAPS`;
- `map_triangles.ts` for the triangle bill;
- `verifyLargeMap` for symmetry, seat flows, the cut, spawns, `fatStairs` and cover.

So the counts and readings are those of the plans as sketched, not guesses. The M2 build will move them.

## Comparison

| | **A. Ras Tawil**, The Long Crest | **B. Suq Ruwaish**, The Market Town | **C. Thalath Widyan**, The Three Valleys |
|---|---|---|---|
| Dominant feature | One crest across the seat axis; three wheeled doors | A low town at the centre; contested flank villages | Two ridges along the seat axis; three lanes |
| Theme / region | `highland` + olive / Upper Galilee | `arid` / northern Negev loess town | `arid` / Negev Highlands (green variant: Lower Galilee valley) |
| Seats | (20,20) and (75,75) | (20,75) and (75,20), anti-diagonal | (20,20) and (75,75) |
| Symmetry | Half-turn only: each side has a home door | Half-turn | Full mirror: no strong side |
| The decision it forces | Where to cross: home door, away door or saddle | Commit to the town, or bypass it for the flanks | How to split the force between lanes at deployment |
| Survives a mirror room with no economy | Yes, all terrain | Partly: needs points mode for the villages | Yes, lanes and saddles |
| Structures authored (walls / buildings) | **120** (100 / 20) | **170** (124 / 46) | **140** (112 / 28) |
| Worst case in play (+2 camps, +10 works) | 132 of 256 | 182 of 256 | 152 of 256 |
| Whole map / corridor visible | 99.6% / 98.2% | 99.2% / 97.1% | 99.6% / 100% |
| Town zone visible / built | 96.3% / 3.6% | 94.5% / 6.6% | 98.1% and 97.8% / 4.5% |
| Lowest scoring zone (cap 92%) | farm 94.8% | villages 96.1% | home 94.2% (courts 95.0 / 96.7) |
| Built share / houses | 0.52% / 33% | 1.09% / 16% | 0.69% / 25% |
| Cover | 12.5% | 10.7% | 10.3% |
| Triangles a pass, centre 48 / densest 48 (control 694,926) | 433,112 / 452,186 | 539,702 / 587,726 | 0 / 513,778 |
| Wheels seat to seat (alternative) | 836 (notch 1,066) | 938 through the town (round it about 11% longer; foot 836) | 814 (valley 1,276) |
| Walls touching ground a vehicle can reach | 100 of 100 | 44 of 124 (0 in the town) | 88 of 112 |
| Ditch tiles | 0 | 0 | 12 |
| Expected faction lean, and the lever | Either way (ridge: KDF; scree shortcuts: Sarim). Lever: the foot-to-wheel ratio over the crest | KDF on the glacis, Sarim in the town. Lever: a rock gate on the ring road | KDF on the bare centre lane. Lever: the rock gates, already in the plan |
| Biggest risk | The saddle becomes the one all-in | Namer wall pockets, frame cost, too close to the Milh redo | The centre lane decides everything |

Every note:
- uses only the four mesh types already on the large maps (wall, house, shanty, pump house), so there is no new GPU or JS memory for building textures;
- keeps its centre prize zone (saddle, suq, tell) clear of buildings, with houses only in the town and village zones, where the 85% town floor and the 25% built cap apply (A's hamlets and B's villages are income zones too, and read 94.8% and 96.1% against 92%);
- keeps a clear deploy pad of 11 tiles round each seat;
- pays 300 a minute;
- holds seat to seat at 77.8 tiles with equal flow costs both ways.

None has tunnels in the first build: the opening is mirror-only (D4), and vents are measured values.

## The pick: A and B

1. **A, Ras Tawil.** It is D9's highland ridgeline at full scale. Its decisions are pure terrain, so they hold in the mirror-only opening this week (D4). It is also the cheapest to draw (120 structures, the centre window 38% under the control). And its home-door and away-door structure punishes the single blob directly: whoever stacks the saddle hands the enemy his home door.
2. **B, Suq Ruwaish.** It is the most direct answer to "houses, towns, roads". It carries twice the built ground of the others, a walled town with four gate streets and a ring road. Its two worst risks are named with their geometry fixes. Its town walls never touch ground a vehicle can reach (a census reads 0 of 80), though its village yards still do (44 walls). And the Wadi Tarfan rock gate is in reserve for the glacis. Open it with points mode, because its flank villages need a goal to matter in a mirror room.

**Killing my own favourite.** C is the most original of the three. It has the strongest anti-blob structure, the only mirror-fair layout, and a centre window with no structures at all. I would rather build it than B. It is not in the pick for two reasons. Its centre lane is the bare plain that measured KDF 75 / 71% placed, so its fairness rests on a lever that is itself a measured, chaotic value. And it is ridge-led too, so A and C would leave the lead's "towns and houses" ask to two villages. **If the lead finds B too close to the staged Milh Flats (large) redo (also a centre town), pick A and C instead**, and take C's green variant as the stretch.

## Constraints not fully met

- **The frame budget is not proven by any note.** All three are under the control in the triangle bill, but Rujm Sawda's redo was at the control and still read +1.30 ms. The wall LOD1 twin since then (310 triangles against 3,087) is unmeasured margin. Each note keeps a reserve of structures (A 80, B 30, C 60) and spends none of it before the Metal `perf:fx` read (M4).
- **Ditches.** The lead's list includes ditches, but at 38,240 triangles a tile in the bill, only C uses any, and only 12 tiles. A and B use scree and boulders as the vehicle wall. If the bill were changed to count the ditch LOD1 (1,770 triangles), ditches would become affordable, but that is a tool change for the lead to rule on.
- **Faction fairness is a prediction, not a reading.** The opening is mirror-only (D4); KDF v Sarim cells are report-only until M3.
- **Names are unscreened.** The rule bans real places. "Ras Tawil" and "Ruwaish" in particular may be close to real place names, and none of the three has been through `names.md` §3. Treat them as working titles until the narrative designer screens them.
- **Namer wall pockets.** A census written for these notes (wall tiles 4-adjacent to ground a vehicle can reach) reads 100 of 100 on A, 44 of 124 on B (0 in its town) and 88 of 112 on C. The Wadi Tarfan (large) redo showed what such walls do near contact. The lever is a scree kerb round the yards (B's town has one), to be fitted in M2 and read in M3.
- The verifier's road census flagged two 2x2 road blocks on A's mock where two roads meet; this is an M2 drawing fix.

## Notes

- `a-ras-tawil.md`: A. Ras Tawil, The Long Crest
- `b-suq-ruwaish.md`: B. Suq Ruwaish, The Market Town
- `c-thalath-widyan.md`: C. Thalath Widyan, The Three Valleys

The three names are working titles, to be screened under `docs/campaign/names.md` §3 before any player-facing string uses them.
