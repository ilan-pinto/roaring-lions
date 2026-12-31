## Summary

On the green maps pale limestone now shows through the winter grass, on slopes and crests, and the hard-edged brown dry-soil patches are gone. The hollows are a slightly fresher green. The lead approved the look on Wadi Halam II on 31 December 2026 and asked for it on the other green maps.

- **Maps:** Wadi Halam I (`wadi_halam_basin`), II, III and V, and the green study map (`tile_green`). A map asks for it in its own data, `land.ground: "pasture"`; no map id is in the code, and only green maps may use it.
- **Wadi Halam IV** is in the last commit, by itself, and waits for the lead's answer. Without that commit IV stays exactly as it is. With it, the ground changes up to the edge of the map; the valley beyond is unchanged.
- **High and Medium** show the stone. **Low does not:** it draws a simpler ground that has no stone, so it keeps today's grass and only its boulders are darker. The WebGPU path, which is off for players, draws no stone either.
- No tile, cover, height or path changes: each map file gains the one `land` line, and `packages/data/src/map.test.ts` holds that every grid the sim is given is the same with a block and without it. No tree or rock moves. No grass stands on the stone, so the grass does not hide it.
- The drawn rock keeps its outline: no cliff file changes. Nothing on open ground looks like cover, because the stone is flat and casts no shadow; that was judged by eye, not by a test.
- Boulders are darker than the stone in the ground, because a boulder stops a vehicle and must not be lost on it.

Closes GH-3392
Part of GH-3388

**Risk class:** R2 render (and R3: one line of data in each of six maps)

## The picture and the numbers

Sheet: `docs/review/gh3392/gh3392-sheet-2.jpg` on `claude/gh3392-pictures`, today beside new for each map, and Wadi Halam IV both ways. `gh3392-medium.jpg` is Wadi Halam II on Medium, today beside new. The first sheet and the reference photo links are beside them.

M3 Pro, Metal. "Today" is the same production build with the map's `land` block taken out.

**Frame time on High** (2880x1800, 10 paired rounds, today to new, in ms; the limit is +0.85):

| Map | Play zoom | Closer | Far out |
|---|---|---|---|
| I | 18.88 to 18.35 (-0.49) | 15.23 to 14.93 (-0.30) | 16.74 to 16.40 (-0.35) |
| II | 17.54 to 16.91 (-0.63) | 14.00 to 13.76 (-0.22) | 15.55 to 15.00 (-0.55) |
| III | 18.30 to 17.86 (-0.41) | 14.32 to 13.90 (-0.45) | 15.95 to 15.61 (-0.35) |
| IV | 17.75 to 17.35 (-0.41) | 14.74 to 14.56 (-0.19) | 15.59 to 15.18 (-0.46) |
| V | 17.95 to 17.50 (-0.44) | 16.02 to 15.70 (-0.24) | 16.31 to 15.85 (-0.47) |

The number in brackets is the median of the paired differences. The first run on V was disturbed by other work on the machine and was taken again; its medians agreed. II was measured on `97da90155`, the others on `7fd402a96`; what `dev` brought in between does not change the ground drawn at the start of these maps. Draw calls are the same on every map.

**Graphics memory**, the most each of the five missions on these maps reached (`perf:memory --late`, 1400x900; the limit is 1,015 MiB): I 579, II 543 (today 553), III 428, IV 589 (today 600), V 677 MiB. IV was read on `7fd402a96`, the others on `97da90155`. The new ground needs about 11 MiB less, because it fetches fewer soil images.

**How far units stand out from the ground** (brightness gap, today to new; units on stone by day unless said):

| Map | Lavi | KDF squad | Sarim squad |
|---|---|---|---|
| I | 45.7 to 47.5 | 48.8 to 51.7 | 39.7 to 39.7 (on grass) |
| I, dusk | 15.0 to 17.9 | 15.5 to 17.4 | 9.2 to 9.2 (on grass) |
| II | 41.5 to 42.9 | 49.4 to 51.3 | 37.6 to 37.4 |
| III | 45.1 to 46.1 | 44.5 to 45.9 | 36.6 to 38.4 |
| III, in a hollow | 46.6 to 46.3 | 53.8 to 53.3 | 37.7 to 37.2 |
| IV | 32.0 to 40.7 | 49.8 to 49.8 (on grass) | 32.1 to 43.0 |
| V | 43.3 to 51.1 | 48.8 to 50.0 | 21.9 to 33.2 |
| V, dawn | 27.8 to 33.9 | 33.3 to 34.6 | 8.9 to 20.6 |
| Study map | 36.6 to 47.5 | 48.7 to 50.2 | 23.1 to 34.6 |

Known limits: in a hollow units lose up to 0.8, because the damp grass is a little darker. In colour alone some units are closer to the pale stone than to grass, most of all the Lavi on I (57.2 to 49.9). The stone is laid out by position on the map, so one patch lies near the middle of every map.

## Gates run locally

All on `7fd402a96`:

- [x] `pnpm lint` and `pnpm typecheck`
- [x] the colocated tests of every touched file (451) and the tests that read the maps (1,473)
- [x] the whole `packages/app` suite, in four parts: 11,271 tests
- [x] `pnpm validate:data`, the sim-epoch test and `pnpm playtest`
- [ ] `pnpm factory:verify` stops at its release-notes check until the approved line is in. The seven checks it plans were run one by one instead, and all passed.
- `pnpm test:determinism` was not run: nothing under `packages/sim/` changes.

## Domain skills consulted

- `levant-terrain`: the land of the Lower Galilee and the Yarmouk valley, pale limestone breaking through thin winter pasture on slopes and crests, with smooth, stone-free hollows. Checked against seven reference photos, as links only. The stone is `limestone.2` at 0.8 with `limestone.5` at 0.4 in its cracks, the hollow `grass.3` at 0.5: palette keys only.
- `rts-art-direction`: units must read first at play zoom. A greyer stone was dropped because a Sarim squad stood out less on it, and the boulders went to `limestone.6` and `limestone.7` to stay apart from the ground's stone.

## Falsification

Each new check was seen red on a one-line change:

- the first round: 18 changes, all red
- Low given the stone ground's grass: 1,392 plants against today's 1,553, red
- `medium` taken out of `TERRAIN2_CANDIDATE_PRESETS`: "Medium draws the same ground as High, stone and all; Low alone does not" red
- the block taken off Wadi Halam V: 2 red; off Wadi Halam IV: 3 red

## Release notes

No entry is in this PR yet: the line waits for the lead. Proposed: "On High and Medium graphics, pale limestone shows through the grass on the green hills of Wadi Halam."

## Art and AI disclosure

None: no new model, texture or sound. Reference photos were looked at, and none is in the repository.

## Test plan

- [ ] CI
- [ ] The visual gate has one picture of these maps, `halam-backdrop` on Wadi Halam IV. It is report-only and moves only with the last commit. No gated baseline should move.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
