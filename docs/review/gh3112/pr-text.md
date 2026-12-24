Title: art(GH-3112): the Rifle Squad's and the Mortar Team's magazines are on their rifles

## Summary

When a Rifle Squad soldier raised his rifle, its magazine stayed behind and hung in the air at his belly. The model was bought as one sculpt and cut in two between man and rifle, and the cut left the magazine and one side of the sight on the man. They are now part of the rifle, on all three men. Four small scraps that belonged to nothing are gone. 0 credits.

| | On dev | Now |
|---|---|---|
| Pieces in the air when the squad fires | 3, the magazines, up to 32 mm from anything | none |
| Magazine on a raised rifle | no | yes |
| Magazine on a dropped rifle | no | yes, and the rifle lies on it |
| Triangles, squad without kit | 32,787 | 32,727 |

Picture: `docs/art/sheets/gh3112/magazine-before-and-now.jpg` on the pictures branch `claude/gh1572-today`. Stills with the game's camera, sun and tone, not taken in the game.

**The Mortar Team had the same fault**, and its own commits (f6581d4f0, 5aa889e27, c662a43af) repair it the same way: 385 faces go to the three carbines. Nothing is taken off that team yet; two small scraps stay until its open chest is closed. Its portraits show the magazines now and are rendered again. Picture: `docs/art/sheets/gh3112/mortar-magazine-before-and-now.jpg`, same branch.

Part of GH-3112 and GH-3105: the Mortar Team's open chest and threads, and the other open bodies, are still to do.

Closes: none (the magazines only; the open chests and threads of GH-3112 are still to do)

**Risk class:** R6 art

This must land after GH-2961, GH-1572 and GH-3115.

### How

- `rest:meshes` moves the pieces (`settleLooseBits`) before it solves how the rifles come to rest. A piece within 20 mm of the rifle, in the pose the man was sculpted in, belongs to the rifle: 360 faces. The other 60 come off.
- The model's points keep their old order. The check for arms through the vest (`test_inf_kit_pierce.py`) files an edge under its first point's bone, so an earlier build that renumbered them read 29 rows 1 to 5 edges over their limits with no man changed. The limits are as they were, and the pass refuses a shuffled file.
- The pass proves the move face by face against the file it read, before it writes anything.
- The men move exactly as before in every living clip. The dropped rifles end up to 9 mm from where they lay.
- **New checks** (`mesh_openings.test.ts`): how far one can look into a man, how far cloth is pulled, and whether a piece hangs in the air. The last one says when the piece is part of the rifle on the wrong bone.
- `torn:meshes` is a new pass for the Mortar Team. It has not been run on any shipped file.

### Please expect

- **The dropped rifles leave the places the lead saw on GH-2961's sheet,** by up to 9 mm at rest, because each now lies on its magazine as well; the first two are tilted about 6 degrees instead of 3. The third man's rifle is up to 57 mm elsewhere for a moment as it falls. The test's places are re-taken.
- **`mesh_weapon_texels.test.ts` leaves the moved faces out, 360 and 385.** It keeps cloth colours off the rifles, and these magazines are tan. Its limits for the rest of the rifle do not change. Looked at close, the moved pieces are magazine and sight, not vest.
- In no clip do the moved pieces cut into the man by more than 17 triangles (walking), and never into the upgrade kit on the rifle. At rest they overlap the upgraded vest, exactly as before.
- **Known faults are written down as limits that may only go down:** openings on 23 teams and pulled cloth on 4.
- **Four limits of the Mortar Team go up all the same, none for a new hole.** Accepted by the factory manager, 24 Dec 2026, on the picture named here. The pass balances a dead man over the middle of his trunk's points, and the magazine at his belly was counted among them. Without it the balance point moves 13 to 15 mm and two of the three men settle 2 to 3 degrees differently (picture: `docs/notes/gh3112/mortar-dead-before-and-now.jpg`). The same open chest then shows 343 pixels instead of 324, 502 faces are pulled instead of 495, and one thigh is 29 mm off the ground (limit 28, now 30). The dropped carbines lie up to 23 mm from their places on GH-1572's sheet; on the way down a carbine is up to 47 mm and a man up to 28 mm elsewhere. Two men let go of the carbine in the air instead of three: the third's magazine is at the ground by then.
- **Three older checks now know the magazine.** Their limits were set while it hung on the man, and all three went red though no glove, belt or bone changed. No limit went up.
  - *Glove colour* (`validate:meshes`): the magazine is another colour, and six right hands read 14.3 to 14.8 against a floor of 15. Without it they read 16.0 to 16.5; before this change 16.4 to 16.7.
  - *The Mortar Team's slung carbines against the men* (`launcher_clearance.test.ts`): every carbine is back within the limit it had. The gunner's walk is held to 50 instead of 75, because the check no longer needs the exception.
  - *The upgrade belt's distance from the body* (`test_inf_kit_standoff.py`): it reads the body and the man's own magazine at rest, as when its limits were set, and gives the old nine numbers exactly.
- **A known fault, now held by a row of its own: the Rifle Squad's armour belt bulges over nothing on two men.** It was fitted around the magazine at the belly. Off the body alone the first man's belt stands 46 mm (median) and 122 mm (90th percentile), his groin apron 142 mm; the second man's belt 46 and 99 mm. The limits are 40, 80 and 110. Nothing about the belt changed, but the magazine that hung in the bulge is gone when he raises the rifle. Only a squad with the armour upgrade shows it. The refit is its own issue, after this one.
- **A known weakness, left as it is:** the check for arms through the vest still depends on the order of the model's points, so the next pass that drops faces must keep the order too.
- **A known fault, now counted by itself: the Mortar Team's slung magazines stand in the right thigh.** 4 cm deep on the loader in `idle` and 5 cm in `fire`, 3 cm on the gunner's walk and 2 cm on the loader's. The carbine always hung there; its magazine is new. Clearing it means turning the carbine, which is not done here. The count per man and clip may only go down (`MORTAR_MAGAZINE_DEBT`).
- The Mortar Team's plate is kept and pinned: in a Blender view from its side at most 20 pixels differ. It was not taken again in the game.
- **One reading went up although nothing moved.** The third man's arm count in `kneelOut` reads 406 against a limit of 400, because his magazine used to be counted as his body. The limit stays; he is back in the list of named exceptions with the other two.
- The Rifle Squad's and the Mortar Team's digests in `mesh-geometry-hold.test.ts` are re-taken. GH-3116 re-takes the Anti-Tank Team's in the same file and also changes `manifest.json` and `art-freshness-adopted.json`, so whichever lands second has small conflicts there.
- The stored ragdoll picture may move and need its bless from CI: each rifle's body is about 11 mm wider, and two men's trunk bodies sit 14 mm further on.
- Two older test inputs were made stronger, because they no longer went red with the magazine on the rifle: `mesh_hold.test.ts` (0.4 m instead of 0.25 m) and `mesh_hand_census.test.ts` (600 corners instead of 400).

## Gates run locally

- [x] `pnpm factory:verify` with `validate:meshes`, on the Mortar Team head c06d859dd: all passed, 100 test files, 4,924 tests, 0 failed
- [x] the same on the Rifle Squad head 52949b89f: all passed, 100 test files, 4,905 tests, 0 failed
- [x] 138 more test files that read a model and that verify leaves out, on c06d859dd (both squads' final models): 3,036 passed, 0 failed, 6 skipped

## Domain skills consulted

None: no pose, gait or size changes; a piece of the model moves to the bone it belongs to.

## Falsification

- **Pieces in the air:** the file before this change gives 3, each named as a piece of the rifle.
- **The move's own proof:** one corner on another man's rifle bone, a wrong corner copied, and a count off by one are each refused.
- **The move itself:** a reach of 5 mm instead of 20 stops with "55 faces of the rifles and 365 of nothing"; the pieces on the wrong bone stop the fall's solver.
- **The points' order:** with the old numbering back the pass stops with "corner 2 is not in the original's order" and writes nothing; two points changed over in a copy are named too.
- **The glove check:** a glove of the rifle's own colour is red, to the same reading with the magazine painted the glove's colour or white; a file that says it has magazines and has none is red at all six hands.
- **The belt:** the magazines gone, 8 rows red; the file's note about them gone too, 7 red; the first man's belt 1 cm further out, red in the new rows alone (47 against 46, 128 against 122); a debt row that is no longer needed is refused.
- **The clearance rows:** the loader's magazine 3 cm deeper reads 415 against 390 with his carbine still at 27; the whole carbine moved 3 cm reads 120 against 50; the magazine's faces gone is refused.
- **The Mortar Team:** the magazines put back on the men's spines give three pieces, each named as the rifle's; a corner on another man's carbine, a corner moved and three wrong counts are each refused.

## Release notes

`data/release-notes/next.d/GH-3112.json`, held for the lead's yes on the wording:

> A Rifle Squad soldier's magazine now stays on his rifle when he raises it to fire. Before, it hung in the air at his belly.

## Art and AI disclosure

No new AI-generated art and no Meshy credits. The squad's model is the Meshy figure already in the register. Its portraits were rendered again to compare: 3 of 67,994 pixels moved visibly, so the pictures are kept and pinned.

## Test plan

- [ ] CI
- [ ] The lead has seen the picture

🤖 Generated with [Claude Code](https://claude.com/claude-code)
