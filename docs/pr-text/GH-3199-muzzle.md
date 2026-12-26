# PR text for GH-3199, second commit

**Branch:** `claude/gh3199-muzzle-flash`, one commit on top of `claude/gh3199-fireball-end` (ff4791523). **Base:** `dev`.
It can go in one PR with the first commit, or follow it.
**Pictures:** `claude/gh3199-muzzle-sheet`, `docs/pictures/gh3199-muzzle/` (start with `player-day-z1.jpg`).
**Title:** render: a newborn flash is a white heart in a fire rim, not one flat tone (GH-3199)

---

## Summary

A tank gun's flame sprite was white all over at birth and one even orange from the second frame. For the first 60 ms the
hot colour is now shaped by the distance from the centre, with a ragged edge and streaks: a white heart in a fire rim.
Every fire sprite takes it. Outline, alpha, size and lifetime are unchanged, and light added to a real shot is 98 to 106%
of before at 0 ms, 104 to 106% at 16 ms. Both backends carry it. The anti-tank missile's launch flash is not touched.

It shows on a gun's second frame only. The first frame, and the first two of a large blast, still read as a white pop.
**At zoom 1 a player does not see it**, and the recommendation is to merge the first commit without this one.

**Risk class:** R2 render

## Gates run locally

- [x] `pnpm factory:verify` on `5158c056c`: validate:data, lint, tests:colocated, tests:readers, typecheck,
  release-notes, falsification all passed
- [x] the flipbook and vfx tests: 122 passed; the 30 other test files that mention the flipbook: 572 passed
- [ ] `pnpm test:determinism`: not run, nothing under `packages/sim/`
- [ ] `pnpm validate:meshes` / `validate:ui`: not called for by these paths

Frames read on WebGL2 and on WebGPU. The visual gate was not run locally. One check is replaced: "the flash itself stays
whole", since a whole newborn flash is what this changes. The four pinned shader hashes move with the shader text.

Frame time, six burning wrecks and a smoke screen (WebGL2, Metal, M3 Pro, DPR 2, three runs each): High at zoom 2.5 reads
17.15 ms on `dev`, 17.45 with the first commit, 17.53 with both. At zoom 1 and on Medium the difference is 0.1 to 0.3 ms,
about the spread between runs or below it. Table in the sheet.

## Domain skills consulted

explosion-physics: a flash lasts two to three frames, with a white-hot core at 0.3 to 0.5 of the fireball radius.

## Falsification

Each run one at a time, then restored: white window removed, rim as white as the heart, ragged term removed, heart boost
removed, rim dimmed to 0.1, birth boost removed. Each fails its own named check (the commit message lists them).

## Release notes

`data/release-notes/next.d/GH-3199.json`, fixes, added: "A tank gun's flash now has a white heart inside a ragged fire
rim, not one flat tone."

## Art and AI disclosure

None.

## Test plan

- [ ] CI

🤖 Generated with [Claude Code](https://claude.com/claude-code)
