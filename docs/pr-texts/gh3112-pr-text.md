Title: art(GH-3112): the Rifle Squad's magazines are on the rifles

## Summary

When a Rifle Squad soldier raised his rifle, its magazine stayed behind and hung in the air at his belly. The model was bought as one sculpt and cut in two between man and rifle, and the cut left the magazine and one side of the sight on the man. They are now part of the rifle, on all three men. Four small scraps that belonged to nothing are gone. 0 credits.

| | Before | Now |
|---|---|---|
| Pieces in the air when the squad fires | 3, the magazines, up to 32 mm from anything | none |
| Magazine on a raised rifle | no | yes |
| Magazine on a dropped rifle | no | yes, and the rifle lies on it |
| Triangles, squad without kit | 32,787 | 32,727 |

Picture: `docs/art/sheets/gh3112/magazine-before-and-now.jpg` on the pictures branch `claude/gh1572-today`. Stills with the game's camera, sun and tone, not taken in the game.

Part of GH-3112 and GH-3105: the Mortar Team and the open bodies are still to do.

Closes: none (the Rifle Squad's part of GH-3112 only)

**Risk class:** R6 art

This must land after GH-2961, GH-1572 and GH-3115.

### How

- `rest:meshes` moves the pieces (`settleLooseBits`) before it solves how the rifles come to rest. A piece within 20 mm of the rifle, in the pose the man was sculpted in, belongs to the rifle: 360 faces. The other 60 come off.
- The pass proves the move face by face against the file it read, before it writes anything.
- The men move exactly as before in every living clip. The dropped rifles end up to 9 mm from where they lay.
- **New checks** (`mesh_openings.test.ts`): how far one can look into a man, how far cloth is pulled, and whether a piece hangs in the air. The last one says when the piece is part of the rifle on the wrong bone.
- `torn:meshes` is a new pass for the Mortar Team. It has not been run on any shipped file.

### Please expect

- **Known faults are written down as limits that may only go down:** openings on 23 teams, pulled cloth on 4, and the Mortar Team's 3 magazines, which have the same fault.
- **One reading went up although nothing moved.** The third man's arm count in `kneelOut` reads 406 against a limit of 400, because his magazine used to be counted as his body. The limit stays; he is back in the list of named exceptions with the other two.
- The stored ragdoll picture may move and need its bless from CI: each rifle's body is about 11 mm wider, and two men's trunk bodies sit 14 mm further on.
- Two older test inputs were made stronger, because they no longer went red with the magazine on the rifle: `mesh_hold.test.ts` (0.4 m instead of 0.25 m) and `mesh_hand_census.test.ts` (600 corners instead of 400).

## Gates run locally

- [ ] `pnpm factory:verify`
- [x] the 181 test files that read a model or a changed file, on 4204e261f: 6,973 passed, 0 failed, 47 skipped

## Domain skills consulted

None: no pose, gait or size changes; a piece of the model moves to the bone it belongs to.

## Falsification

- **Pieces in the air:** the file before this change gives 3, each named as a piece of the rifle.
- **The move's own proof:** one corner on another man's rifle bone, a wrong corner copied, and a count off by one are each refused.
- **The move itself:** a reach of 5 mm instead of 20 stops with "55 faces of the rifles and 365 of nothing"; the pieces on the wrong bone stop the fall's solver.

## Release notes

`data/release-notes/next.d/GH-3112.json`, held for the lead's yes on the wording:

> A Rifle Squad soldier's magazine now stays on his rifle when he raises it to fire. Before, it hung in the air at his belly.

## Art and AI disclosure

No new AI-generated art and no Meshy credits. The squad's model is the Meshy figure already in the register. Its portraits were rendered again to compare: 3 of 67,994 pixels moved visibly, so the pictures are kept and pinned.

## Test plan

- [ ] CI
- [ ] The lead has seen the picture

🤖 Generated with [Claude Code](https://claude.com/claude-code)
