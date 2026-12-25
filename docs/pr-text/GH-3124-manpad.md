art(GH-3124): the MANPAD Team's launch tube is a launcher, not gunmetal

## Summary

The team's launch tube was part of its `weapon` mesh, so it drew as gunmetal and showed a pale stripe along its length while
the team fires (on 3 to 5 of 16 facings at the normal view, up to 49 pixels brighter). The weaker hand glint of GH-3183 does
not remove it: the stripe is the metal surface, not the glint. `pnpm launcher:meshes -- manpad_team` gives the tube the
`launcher` role the ATGM Cell's already has.

The `weapon` mesh is the tube alone, so this is a rename: all 354 triangles, no geometry byte moved, six draws before and
after. The portraits rendered again differ from the old ones in no pixel.

The Recoilless Team's tube is left as it is: its difference could not be seen.

Built on `claude/gh2817-surrender` (ae5da82b6), which also changes `manpad_team.glb` and already splits the ATGM Cell, so it
merges after GH-2817. With both splits in, GH-3124 is done.

Pictures: `claude/gh3105-pictures`, `docs/art/sheets/gh-3124-tubes-today-vs-split-zoom1.jpg` and `-zoom25.jpg`.

Closes GH-3124

**Risk class:** R6 art

## Gates run locally

- [x] `pnpm factory:verify`: all passed
- [ ] the golden scenes: not run locally (CI)

## Domain skills consulted

None: one mesh node's role, on the route GH-2955 and GH-3124 already set.

## Falsification

With the two new rows and the old file, `launcher-tube-glint.shipped.test.ts` read a lit rod of 1.40 m on 34% of facings
(limit 0.3 m), and the seven `manpad_team` facing checks in `mesh_gait.test.ts` found no `launcher` mesh. The glint test
reads the point tier's gain (2); after GH-3183 a hand weapon's gain is 0.2, so for this team it now guards the node's role,
not a flare a player would get.

## Release notes

None: GH-3183's line already tells players that launch tubes no longer flare.

## Art and AI disclosure

No new art or model calls.

## Test plan

- [ ] CI

🤖 Generated with [Claude Code](https://claude.com/claude-code)
