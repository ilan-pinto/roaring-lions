## Summary

The picture for GH-3158: a medic team pulls a fallen man to cover, kneels to treat him, then carries him off.

- **The clip.** The medic team gets `drag`: both men face the way they go and lean into the pull, each with his near hand on the
  casualty's shoulder; the casualty comes behind on his back, head first, heels on the ground. A planted foot moves at
  1.425 m/s, the team's dragging speed. Followed from two training cards (links only):
  https://tccc.org.ua/files/downloads/cls-skill-card-3-7-two-person-drags-carries-en.pdf and
  https://learning-media.allogy.com/api/v1/pdf/ebab1344-ad3c-4ec6-8be4-6e73c2588876/contents
- **The casualty's own bones.** He hung on the stretcher's bone, so nothing could show him without it. He now has four: trunk,
  legs and two forearms. No vertex moves and no triangle is added.
- **The take-hold.** The lead's choice, "Yes, walk up": the rules bring the medics to within 0.35 tile before they take him. On
  that walk each goes to his own shoulder, at a pace that gets him there when the rules do. They kneel there while he lies still, for the 0.4 s the rules stand still, rise in the
  frame the rules set off, swing his shoulders round to the way they go, and drag him on. Nothing slides him to them.
- **The carbines stay on their backs.** The short step from the drag to his side went through the armed walk, and two medics
  pointed their carbines at each other over the casualty. Each man's bones are now eased over 0.35 s from the drag to his knee,
  and from his knee into the drag. Their chests no longer follow the team's aim while they go to, drag or carry a casualty.
- **No boot in the ground.** Between two poses a medic's boot went up to 17 cm under. He is drawn as much higher as it would
  sink, only while his poses change. Other squads blend as before.
- **Corners.** A team that drags comes round at 2.6 rad/s. At a single man's rate the outer medic swung at 6 m/s.
- **A thin glint instead of a white flash** (`cf7920181`, a commit of its own). The stretcher poles and the slung carbines lit
  up a medic's whole back for about four frames. They now catch the sun like a vehicle's gun barrel, for this team only.

Presentation only: the renderer reads the sim and writes nothing to it.

**Beyond the brief, in a commit of its own (`b82040dcc`) that can be taken back alone.** The first in-game frames showed both
medics kneeling on top of the casualty, facing the way they had come: the rules leave him on the team's own position. Each now
steps to his own side, level with the casualty's shoulders, and turns to him. This holds for any treatment within half a tile of
the team, not only after a drag; a team treating from further off is drawn as before. And a carried man no longer stands in a
faint team ring of his own under his carrier's.

**Please expect.**
- **For the first two seconds the team is drawn a little off its real place:** at most 1.2 m, under 0.5 m after 1.8 s, exact
  after 2.4 s. The rules take him from up to 0.35 tile (1 m) and put him on the medics' position; he is drawn where he lies
  instead. Rings and shots use the real place.
- **An order given during the hold cuts it short:** he is on the stretcher at once.
- **A medic who already stood beside him** has 0.4 s for the far man to get round: that one takes hold from where he has got to.
- **Taken from more than half a tile off, he is in their hands at once,** with no take-hold: a wall between them, a man who fell
  inside a building, or one the rules hand over after 5 s. They wait out the 0.4 s in the first pose of the drag.
- **He turns from his front to his back in one frame,** when they rise. A roll needs another casualty figure, not in this PR.
- **He changes uniform** while he is dragged: a wounded Sarim man is drawn as the casualty the medic team's model carries.
- The lift onto the stretcher is a cut, as it already was.

**The other clips do not move.** The medic team's 12 existing clips compare at 0.0000 mm against the shipped file (16,488
vertices, 25 moments a clip), the texture is byte-identical, and the comparison was watched failing on a 0.5 mm nudge.

**No picture is re-shot.** The plate and the two portraits are posed from `idle`, whose 117 tracks are identical to the shipped
file's, so they are re-pinned in `art-freshness-adopted.json`.

**Departures from the brief, on purpose.** The casualty has four bones, not two, so that his arms trail instead of standing up
beside his head. The men walk 0.96 m apart, not 0.6 m: closer, a leg goes through him. His shoulders are held about 0.55 m up,
not 0.45 m, which is as low as these two bodies reach without folding.

**Not run.** The Meshy importer now calls the same bone step, but its source model is in no checkout, so that path has not been
run end to end. The shipped file was made by running the step on the saved `.blend`.

Part of GH-3158

**Risk class:** R2 render, R6 art

## Gates run locally

`factory:verify` stops at its second step, `sim-epoch`. That red is expected: the rules commits move `WOUNDED_WORLD_PIN` and leave
the save epoch to the epoch 11 landing. Its other steps were run one by one.

On `06350830a`:

| Step | Result |
|---|---|
| validate:data | pass |
| sim-epoch | **red, expected** (1 of 7) |
| lint, typecheck | pass |
| colocated tests | 1,836 passed |
| tests that read a changed file | 3,621 passed, 2 failed: `sim_epoch` again, and `art-freshness`, fixed since |
| sim tests | 3,354 passed |
| test:determinism | 195 passed |
| validate:meshes | pass |
| balance | pass, all targets met |

On the final head `436b2fca5` (the re-pinned pictures and the wait in the first pose): the 146 test files that use the renderer or
the picture ledger, 2,140 passed, 2 skipped, 0 failed; typecheck pass; eslint pass on the changed files.

**Still to do:** the infantry review, the art inspector, the physics-reviewer pass `factory:verify` advises, and the epoch.

## Domain skills consulted

infantry-movement: it covers load, gait and rifle carry but not a casualty drag, so the pose follows the two cards above.

## Falsification

Each new check was run on an input built to fail:
- the foot speed at the carrying speed, and walked the other way; the casualty 0.2 m behind the hands; the stretcher pose
  ("not on his back"); one man 0.2 m closer in (his leg goes through him); the casualty 5 cm down; the picture 0.4 m forward;
- the bone step with a wrong scale, a wrong place, one stretcher vertex 1 cm out, and run twice: all four refused;
- the take-hold, by 25 one-line mutations: a 0.2 s kneel, not rising with the rules, no catching up, waiting for the swing,
  corners at a single man's rate, following late, walking slowly to him, the clip at a fixed pace, the kneeling clip while
  running, running on ahead, no easing, easing from the wrong place, the eased pose not taken off again, the walk before the
  kneel, the chest turned in the drag, the chest ahead of the legs, seven of the lift that keeps
  the boots out of the ground, and two of the wait in the first pose. All red. The first version of the lift passed its tests and
  threw in the game, because it read vertices the game lets go after the first upload; the tests now let them go too.

- the kneeling places: 15 cm closer, a foot is in the casualty; half a metre out, the hands are not over him. Measured over whole
  triangles: a check on corners alone read clean while a toe was in him. 12 one-line mutations of the wiring: 11 red; the one
  that stays green drops the "is treating" test, which "on the ground at their feet" covers.

The tree-wide facing sweep caught the first version of this clip: the medics looked 26 and 54 degrees off their way, over the
25 degree limit. The clip was changed; the limit was not.

## Release notes

`data/release-notes/next.d/GH-3158.json`, already on the rules branch. No new line.

## Art and AI disclosure

No new generated art and no credits spent. The two medics are the existing Meshy-origin team (already in `art/ATTRIBUTION.md`);
the clip and the bones are authored in code. The training cards are references only and nothing from them is in the repository.

## Test plan

- [ ] CI
- [ ] the lead sees the sheet and the film

🤖 Generated with [Claude Code](https://claude.com/claude-code)
