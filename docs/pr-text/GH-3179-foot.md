# PR text for claude/gh3179-half-size-foot (9248ad3ec)

Title: perf(GH-3179): missions load unit pictures at half size each way

Body:

## Summary

In a mission every vehicle, foot team, civilian and wounded figure loads a copy of its model with pictures at half size.
The Garage, the menu, the cards and the plates keep the full ones. The memory gate reads the dearest ordered sets and fails
on any full-size unit file. Stacked on the GH-3173 line.

Closes GH-3179

**Risk class:** R2 render

## Gates run locally

- [x] `pnpm factory:verify` on 9248ad3ec (lint, typecheck, colocated and reader tests, validate:data / ui / meshes): pass
- [x] `pnpm test` on 3e9ec40a0: 41,086 passed
- [x] `perf:memory --gate` (code of ab45b4825): every ledger and ordered line passes; the two menu-after process lines are
  red, as on the old build

## Domain skills consulted

None: picture sizes and memory tooling; no look or terrain was designed.

## Falsification

Missions loading full pictures: the gate's mixed reading is 1,335.7 MiB against 1,015 and it reports "120 full-size unit
file(s) fetched". The full Rifle Squad file in its copy's place turns the half_set tests red.

## Release notes

`data/release-notes/next.d/GH-3179.json` (the approved line).

## Art and AI disclosure

No new art. The copies are resized pictures of existing models, listed in `docs/ASSET_PROVENANCE.md`.

## Test plan

- [ ] CI

🤖 Generated with [Claude Code](https://claude.com/claude-code)
