Title: art(GH-2961): dead riflemen let go of their rifles and lie on the ground (Rifle Squad, Sarim Rifles)

## Summary

A fallen man of these two teams used to hold a rifle that stood up out of his hands, with its muzzle 36 to 40 cm under the ground on the Rifle Squad. His body hung in the air. Now he lets go as he falls, the rifle lands beside him, and he lies on the ground.

It is one new step in the infantry pipeline, `pnpm rest:meshes`, which runs after `kit:meshes` and before `encode:meshes`. It writes the death clips. Two things change outside them: 168 faces of sleeve come off the Rifle Squad's rifles, and a few vertices move to new bones that copy their old bone in every living clip.

| What | Before | Now |
|---|---|---|
| Rifles at rest | standing in the hand, partly underground | flat on the ground, within 30 cm of the firing hand |
| Rifle Squad, chest / hips | 115 to 142 mm / 135 to 163 mm up | 5 to 6 mm / 4 to 17 mm |
| Sarim man on his back, boots and head | 48 to 114 mm up | on the ground |
| Sarim man face down, chest / hips / thighs | 142 / 202 / 174 and 238 mm up | on the ground |
| Two men of a squad lying through each other | Rifle Squad 1 pair, Sarim (face down) 1 pair | none |
| Sarim headcloth in a fall | a stiff board, up to 80 degrees out | hangs and lags |

- **The rifle's fall** is worked out once, in the tool: it falls freely, tips over the corner that lands first, and stops where it slaps down. Nothing runs in the game.
- **What a man wears in front gives way under him.** The kit's groin plate was holding him up, even on a squad that does not show the kit, because all kits share one clip. Vest, belt and a stray scrap have five short bones a man, used in the death clips only.
- **Pictures:** `docs/art/sheets/gh2961-death-rest/` on the pictures branch `claude/gh2961-rest`, at dfc12c8ae.

- **Nobody lies in another man.** The front man of each of those two pairs goes on 0.28 and 0.29 m as he pitches forward, his rifle with him: the least that clears the man behind him. The poses do not change for it. His planted boot, which dragged back under hips held over one spot, drags 0.2 m less.

Closes: none (the first two teams; the other infantry teams still die holding their weapons)
Part of GH-2961
Part of GH-1572

**Risk class:** R6 art

### What the lead approved

- How the nine rifles lie. The approved pictures were made from b67788d2b; e8328c9c7 then rebuilt the FALL, so that a rifle tips over under its own weight. Where each rifle comes to rest did not change with it, and a test holds it to 0.5 mm.
- Boots on the ground and a headcloth that hangs (8765186c8).
- The three poses, "Yes, all three" (23 Dec 2026): Rifle Squad flat (0a9198655), Sarim on his back (a3d0ff6c4), Sarim face down (a468f29dc). With the last one three rifles moved 85, 35 and 120 mm to make room for an arm.
- Two men moved apart (0a6bc91eb): the lead said yes on 23 December 2026 (GH-2961). Those two men's rifles moved with them.

### Please expect

- **The stored picture `ragdoll` will move.** It shows Rifle Squads, and their ragdoll shapes changed: the rifles are thinner without the scraps of sleeve, and each man's trunk is 23 to 26 mm shorter in half its length. On the Sarim team the head is now part of the neck's body, as on every other team. Seen in the game's renderer (Metal, the same scene with dev's files and with these): about 7,400 of 1.66 million pixels change, all of them on the two squads, their rifles and their shadows; most are the squad at rest, which settles differently. It needs a look and a bless from CI. No threshold changes here.
- How ragdolls settle hardly changed: over 192 deaths of the Rifle Squad the median highest point is 475 mm (466 before), the worst 793 (708).

### File size

The game files grow: Rifle Squad 2.06 to 2.22 MB, Sarim Rifles 2.20 to 2.46 MB. It is the turns of a man lying down. The Rifle Squad's kit still costs 112,664 bytes of its 131,072.

### Known limits

- As he lets go, the rifle's spin jumps from the hand's to its own, by 100 to 910 degrees a second.
- On a Rifle Squad without the kit the helmet stays 12 to 24 mm up: the hidden kit's counterweight touches first.
- **The flat poses are the clip's.** A man who falls as a ragdoll comes to rest where the physics leaves him: in the `ragdoll` scene one man still ends up folded over his knees, as on dev.
- **On the way down two men still graze each other**, for up to a third of a second with their legs in the air: 24 triangles in the Rifle Squad and 27 in the Sarim fall at the worst instant (330 and 120 before). At rest there is none. Clearing that too would take 0.40 m in the Rifle Squad, and no way up to 0.40 m clears the Sarim pair.
- From ground level one can see through two small gaps at the front of the Rifle Squad's vest, and through the Sarim man's seams at neck and armhole.
- The Rifle Squad's outline from above moved: heads 8 cm, ankles up to 9.5, the right hand 15 to 18.
- The front of the Sarim headcloth stretches in the fall on the back: its longest edge goes from 221 to 323 mm. It is one broad face from chin to chest and reads as cloth from all four sides (`docs/notes/gh2961/headcloth.jpg` on the pictures branch), so it stays (the factory manager's ruling, 24 Dec 2026).
- The end of the Rifle Squad's stock is ragged. That is the model's own open edge.

### Taking a part back

- The two men apart: revert 0a6bc91eb alone; it carries its own models, encoded files and pins. Everything below comes after it.
- Rifle Squad flat: revert 0a9198655, rebuild and encode `inf_squad`.
- Sarim poses: revert a468f29dc, then a3d0ff6c4, newest first; rebuild and encode `sarim_rifles`.
- The sleeve cut: revert 596fca316 and 430e64588, and rebuild once, because later commits changed the model too.
- After any of these, take the pins of 2f27c683d again: the kit's pre-kit size (a smaller file is red against it), and the plate and portraits in `assets/ui/art-freshness-adopted.json`.
- Rebuild: `tools/node_modules/.bin/tsx tools/src/meshes/death-rest-pass.ts --id=<team> --from=586b5549c`, then `pnpm encode:meshes`.

## Gates run locally

- [x] `pnpm factory:verify` on 0a6bc91eb, in a clean checkout, 23 Dec 2026: all 6 gates passed, `validate:meshes` included
- [x] every spec that reads the two models or the ragdoll shapes: 193 files, 23 Dec 2026: 6,931 passed, 2 failed, 16 skipped; both repaired in 2f27c683d and green
- [x] `pnpm lint` and `pnpm typecheck` on 2f27c683d
- [x] one look in the game's renderer, both teams, on the clip and as a ragdoll (Metal, 1400 x 900 at 2x): the men lie flat, the rifles beside them, no page error

## Domain skills consulted

`infantry-movement` (how a man falls and lies) and `rts-art-direction` (readability at play zoom, how far a limb may move before the outline changes).

`factory:verify` advises a physics-reviewer pass. It has not been run; it belongs on the PR.

## Falsification

Every new check was seen red:

- **Nobody lies in another man:** the files before read 273 triangles (Rifle Squad) and 109 (Sarim) of one man through the other at rest, every kit part and rifle counted, now 0; and 30 mm less far they cross again.
- **Lets go of the rifle:** the shipped models fail 9 of 10 checks (never lets go, still in his hand). With the crossing test off, a rifle passes through a man at 1.396 s.
- **Falls under its own weight:** the first build reads 45 to 51 m/s² downward against a limit of 11.31, and slides more than 30 mm once flat.
- **Lies on the ground:** the file before each pose reads chest 115 to 142 mm (Rifle Squad), boots 63 and 114 mm (Sarim on his back), 69 to 238 mm on nine of ten parts (Sarim face down), against a limit of 10 mm on most parts.
- **Keeps the outline:** a corpse turned 8 degrees is red.
- **Nothing under the ground:** without the front giving way, -136 to -207 mm.
- **Front bones only in death:** one key on a front bone in `idle` is red.
- **The trunk the arm check reads:** with the front's bone left out of it, 406 arm vertices inside f2 in `kneelOut` against a ceiling of 400 (not touched).
- **Bodies in the ragdoll:** a vest or belt front in one piece gives 13 and 14 bodies for 12. The check now asks all 64 kits.
- **Headcloth:** the file before reads 63 and 80 degrees from hanging, against limits of 40 and 65.
- **Nothing else changed:** one float moved in `idle`, a bone, a vertex, or a clip removed: the pass names each and writes nothing.

Two readers changed, no limit did: `measureArmInBody` and `measureHeldWeaponInBody` now count the new bones that hang on the trunk as trunk. With that, every arm reading of both teams is the same as on dev, over 48 pairs of living clip and man. The kit's pre-kit size is read again: by the same procedure dev's file reads 1,946,508 (its pin said 1,961,376) and this one 2,112,288, because the falls grew. The kit's budget stays 128 KiB.

`mesh_gait.test.ts` allows a fall 0.05 m of horizontal root motion, so that no capture's own travel is left in. That stands. The two men who go on are named there with their exact way, held on both sides to 2 mm.

Pins that moved, each explained where it stands: the debt lines for weapons under the ground (92 to 46), the rifle's aim angles (the cloth had tilted the axis), and the ragdoll digests of the two teams.

## Release notes

`data/release-notes/next.d/GH-2961.json`, wording approved by the lead on 23 Dec 2026: "Fallen Rifle Squad and Sarim Rifles soldiers no longer grip a rifle that stands up out of their hands: it lies on the ground beside them."

## Art and AI disclosure

No new AI-generated art and no Meshy credits. Both models are existing Meshy-origin assets, already in `art/ATTRIBUTION.md`; `docs/ASSET_PROVENANCE.md` is updated. The Rifle Squad's portraits were rendered again in Blender (3f0d5c2dc). The later poses touch only the death clips, so the portraits and the plate are re-pinned to the final files, not rendered once more: every living clip is within 0.0002 mm of the files they show.

## Test plan

- [ ] CI
- [ ] The `ragdoll` picture looked at, and blessed if it moved
- [x] The lead looked at the before-and-now sheets and approved them (23 Dec 2026, GH-2961)

🤖 Generated with [Claude Code](https://claude.com/claude-code)
