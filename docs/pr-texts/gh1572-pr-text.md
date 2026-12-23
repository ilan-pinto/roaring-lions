Title: art(GH-1572): dead engineers, Grenadiers and mortar men let go of their weapons and lie on the ground

## Summary

Four more infantry teams get the resting step of GH-2961 (`pnpm rest:meshes`): Yahalom Engineers, Combat Engineers, Grenadiers and the Mortar Team. Their dead used to hold weapons that stood through the ground, with chests, heads or legs in the air and one man lying through another. Now each lets go, the weapon falls beside him, and he lies on the ground. Only the death clips change; the living men do not.

The lead's ruling (23 Dec 2026): the rifle is let go, the body lies flat, the pack stays on the back, and no two men lie through each other. 0 credits.

| Team | Before | Now |
|---|---|---|
| Yahalom Engineers | chest 148 to 155 mm up, hips 184 to 202; the two men through each other (507 triangles) | 6 to 7 mm, 16 mm; 0 |
| Combat Engineers | chest 148 to 156 mm up, hips 184 to 205; one rifle through the other man (59); the cable reel hung over the body | 7 to 10 mm, 16 to 19 mm; 0; the reel lies on his back |
| Grenadiers | weapons 185 to 286 mm under the ground; boots 139 to 218 mm up, heads 101 to 118; a boot in the next man's helmet | weapons on the ground; boots down, heads 0 to 38 mm up; 0 |
| Mortar Team | carbines 256 to 286 mm under the ground; heads 186 to 217 mm up, boots 203 to 216; the men through each other (387 and 214) and, as they fell, through the mortar | all on the ground; 0; the ammunition bag, which was 256 mm under it (GH-2695), lies beside its man |

Pictures: `docs/art/sheets/gh1572-engineers/` on the pictures branch `claude/gh1572-today`.

Closes GH-1572
Closes GH-2695
Part of GH-2961

**Risk class:** R6 art

This sits on GH-2961's branch and must land after it.

### What each team's commits change

A team can be taken back alone: take its row out of `REST_TEAMS` in `death-rest-pass.ts`, put back its model from 0a6bc91eb, run `pnpm encode:meshes`, and undo its lines in the tests. The code below is shared, so reverting commits instead must go newest first.

| Team | Commits | Changes only that team |
|---|---|---|
| Yahalom Engineers | c6d381f7e, 938608c1b | The two men move 0.39 and 0.33 m apart. |
| Combat Engineers | 9330d14ad, a6e3c95b5 (the reel) | One man goes 0.18 m aside. The reel gets a bone of its own and lies in the hollow of his waist, 0.13 m lower than he wears it. |
| Grenadiers | dfa0fcc6c, and one row in ca9e9c1b6 | One man goes 0.14 m aside. |
| Mortar Team | b2d40771c, ca9e9c1b6 | The men move 0.37, 0.67 and 0.61 m apart. The bag comes off. 165 scraps of cloth on the carbines are hidden in death. |

The rest are tests and small repairs: 271acba66, 08a57a3b3, 2f63a6815, ac01070ae, f1cfc13e3.

### Please expect

- **The stored picture `ragdoll` will move** and needs a look and a bless from CI. No threshold changes here.
- A review after the first build found two men of the Mortar Team carried sideways at 10 m/s for a few frames, one at 2.7 and one Grenadier at 2.0. ca9e9c1b6 spreads the way over the fall (under 1 m/s), and a new test asks it of all six teams.

### Known limits

- **The three mortar men lie in the same pose.** They share one fall.
- The Mortar Team lies over thick packs, which stay on, so from the side they are still bent over them: the seat is 57 to 72 mm up (45 to 57 before). The Grenadiers' plate does the same: 23 to 48 mm (4 to 13 before), and the stout man's head 38.
- Without the upgrade kit's goggles an engineer's helmet is 34 to 46 mm up: one clip serves every kit.
- The straps of the cable reel end in his back.
- In the first 0.3 s, still on their feet, the mortar men stand through each other, as before. As they fall, one carbine passes through another man for 0.07 s (49 triangles; 233 before). One Yahalom rifle passes through the other man on the way down (164), as before.
- The flat poses are the clip's. A man who falls as a ragdoll comes to rest where the physics leaves him.
- In the bought models and not touched: the Grenadiers' vest is open at the sides, and the Mortar Team's chest behind the carbine, with loose faces and threads there, on the living men too.

## Gates run locally

- [x] `pnpm factory:verify` on ca9e9c1b6, in a clean checkout, 24 Dec 2026: all passed (validate:data, lint, tests:colocated, tests:readers, typecheck, validate:meshes), 742 s. It leaves 126 tests that read changed code by path to CI
- [x] every spec that reads the four models, 88 files, one at a time, on the final models: 2,612 passed, 0 failed, 1 skipped (24 Dec 2026)
- [x] typecheck of `tools`, and eslint on the changed files

## Domain skills consulted

`infantry-movement` (how a man falls and lies) and `rts-art-direction` (readability at play zoom).

`factory:verify` advises a physics-reviewer pass. It has not been run; it belongs on the PR.

## Falsification

Every new check was seen red:

- **Lets go, lies flat, nobody through anybody:** the shipped files turn the death test red on every team (Mortar Team: 12 of 13 checks).
- **Not carried off faster than a man stumbles (1 m/s):** the first build reads 9.92, 9.66, 2.71 and 1.99 m/s.
- **Goes no further than he must:** a man sent 3 cm too far is red (`mtr_crew0` at 0.40 m; 0.37 is green).
- **The hips come down over the pack:** without the bend at the waist all three men are red: seats 83 to 92 mm against a limit of 75, left thighs 120 to 138 against 82, right thighs 67 to 74 against 28
- **The reel lies on his back:** red with the reel where he wears it, and with it 1 cm lower than now.
- **The bag, the scraps and the mortar:** the bag left on, the bag late, a carbine let go in mid swing, scraps left at full size, and scraps without the carbine's keys are each red.
- **The ragdoll drops the carbine:** red with the scraps' bone hung under it.
- **Nothing else changed:** no vertex of a living clip moves by more than 0.0002 mm, and the five other models rebuild byte for byte.

Two limits are looser, by team name: "touches the ground" is 8 mm for the engineers and Grenadiers (4 for the others), and a muzzle's reach is at least 0.6 m for the engineers (0.7). The hand check now counts an engineer's vest and reel as his own torso.

## Release notes

`data/release-notes/next.d/GH-1572.json`, HOLD FOR LEAD: copy: "Fallen engineers, Grenadiers and mortar crews now let go of their weapons and lie on the ground, clear of one another."

## Art and AI disclosure

No new AI-generated art and no Meshy credits. All four models are existing assets already in `art/ATTRIBUTION.md`. Portraits and plates are posed from `idle`, which does not change, so they are re-pinned, not rendered again.

## Test plan

- [ ] CI
- [ ] The `ragdoll` picture looked at, and blessed if it moved
- [ ] The lead has seen the four before-and-now sheets

🤖 Generated with [Claude Code](https://claude.com/claude-code)
