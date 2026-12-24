Title: art(GH-3115): men who fall on their backs keep their boots down and go down one after another

## Summary

The Mortar Team and the Grenadiers share one bought backward fall. It threw both legs straight up for half a second, and the three men went down almost in step. Now each man's boots stay on the ground and slide out while his knees fold, and the second and third man start later. Only the clip `fall` changes. How the men lie at rest is GH-1572's, byte for byte. 0 credits.

| | On dev (0.140.0) and after GH-1572 | Now |
|---|---|---|
| Highest ankle on the way down, Mortar Team (knee at 0.51 m) | 1.25 to 1.29 m | at least 0.3 m under the knee |
| Highest ankle on the way down, Grenadiers (knee at 0.50 to 0.54 m) | 0.96 to 1.00 m | at least 0.3 m under the knee |
| Second and third man after the first | 0.08 and 0.17 s | about 0.15 and 0.35 s |
| A mortar man's lowest point off the ground as he bounces (after GH-1572) | 111 to 157 mm | 9 to 15 mm |

Pictures: `docs/art/sheets/gh3115/` on the pictures branch `claude/gh1572-today`, same instants, same camera.

Closes GH-3115

**Risk class:** R6 art

This sits on GH-1572's branch and must land after GH-2961 and GH-1572.

### How

- `motion/boots-down.ts`: from the last moment a boot stands it slides along the ground to where it will lie; hip, knee and ankle are solved between (two bones, no search).
- `motion/goes-later.ts`: the late men fall behind from 0.3 s on and make it up while they settle. The clip keeps its length. Nothing before 0.3 s moves; the ragdoll takes over at 0.2 s.
- The places of the fallen weapons are now written down in `REST_TEAMS`, so that moving the fall cannot move them.

### Please expect

- **The stored picture `ragdoll` may move** and then needs a look and a bless from CI. No threshold changes here.
- Players see this clip where no ragdoll runs: always on `low`, and elsewhere for the deaths over the ragdoll limit.

### Known limits

- **One carbine passes through another man's forearm** in the Mortar Team as they fall: `mtr_crew0`'s through `mtr_no3`'s, at 1.51 to 1.56 s (31 triangles; 49 after GH-1572, 233 on dev), and for one instant at 1.26 s (3 triangles, new). No timing takes it away while the men lie where the lead approved them. The factory manager accepted it (24 Dec 2026).
- The mortar men let go with the carbine 25 to 70 mm off the ground (22 to 33 after GH-1572).
- **Other falls are not touched.** A man who falls on his face, and the Sarim man who falls backward, kick one boot to 0.59 to 0.72 m, over the knee, as approved. The new test holds each at that height by name.
- In the first 0.3 s, still on their feet, the mortar men stand through each other, as before.

## Gates run locally

- [x] `pnpm factory:verify` on 48e41850a, 24 Dec 2026: all passed (validate:data, lint, tests:colocated, tests:readers, typecheck, validate:meshes, release-notes, falsification), 705 s. It leaves 126 tests that read changed code by path to CI
- [x] the mesh and render specs, 379 files, on 48e41850a: 8,500 passed, 0 failed, 53 skipped

## Domain skills consulted

`infantry-movement` (how a man falls). Watched for reference, training footage only: https://www.youtube.com/watch?v=mkDYWvgnOF8 (5:02) and https://www.youtube.com/watch?v=ynwhZZ9S9gQ (2:50).

`factory:verify` advises a physics-reviewer pass for the whole stack. It has not been run; it belongs on the PR.

## Falsification

`tools/src/mesh_fall_boots.test.ts` covers every model with a fall. Each check was seen red:

- **Boot height, boots on the ground, the order:** GH-1572's two files, all three red for both teams.
- **The rest pose, byte for byte:** red when the late men catch up only at the last key.
- **The first 0.3 s:** red when they fall behind from 0.2 s.
- **No knee jumps once he lies:** red on this branch's first commit (10, 21 and 51 mm against a limit of 4).
- **Every model with a fall has a row:** red with one row taken out.

Two pins in `mesh_death_rest.test.ts` move with the later falls: the ammunition bag is down by 1.49 s (was 1.3), and three mortar men let go of a carbine that is still in the air (was one). The other four resting teams rebuild byte for byte.

## Release notes

`data/release-notes/next.d/GH-3115.json`, HOLD FOR LEAD: copy: "Grenadiers and mortar crews now go down one after another, and their legs no longer fly up as they fall."

True of the live game: measured on the files of 0.140.0, see the table.

## Art and AI disclosure

No new AI-generated art and no Meshy credits. Both models are existing assets already in `art/ATTRIBUTION.md`. Portraits and plates are posed from `idle`, which does not change, so they are re-pinned, not rendered again.

## Test plan

- [ ] CI
- [ ] The `ragdoll` picture looked at, and blessed if it moved
- [ ] The lead has seen the two strips

🤖 Generated with [Claude Code](https://claude.com/claude-code)
