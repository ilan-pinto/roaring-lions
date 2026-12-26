On top of GH-3152 (`claude/gh3152-casualty`), as commits of its own.

## Summary

Whoever the medics pull, treat and carry is now drawn as that person. A wounded civilian stayed on their feet, and once two medics
took hold a KDF soldier appeared in their hands while the civilian walked along in the middle of them. A wounded Sarim fighter turned
into the KDF soldier.

- **A civilian lies down when he is wounded.** He falls onto his back in 0.45 s, arms at his sides. He has no lying clip, so his own
  standing pose is laid flat; the child's head is turned for the ponytail, the farm worker's is lifted for the hat.
- **In the medics' hands each is his own figure.** His nape goes where the soldier's is in the medics' clip, so their hands are on his
  shoulders: at most 5.1 cm from hand to body in the pull. His heels stay on the ground in the pull, and on the stretcher he lies at
  the height of its bed. The KDF soldier in the medics' file is put away for as long.
- **The Sarim fighter keeps his own lying clip, face down,** and is pulled and carried that way.
- **The hands that treat are on the body.** The medics' clip was made on the soldier in his vest, and over the others the hands
  stopped 5 to 21 cm in the air. Each arm now bends until the hand lies on that person: at most 7 cm between the drawn surfaces. The two
  medics also keep their sides; swapped, one of them worked past the top of a civilian's head.
- **A civilian who is hit gets to cover on their feet and falls there.** The rules move them up to 2 tiles at walking pace; laid down
  at once they slid there on their back. One who already lies and is moved on gets up for it.
- **The farm worker's hoe stays where he fell.** In the model it is fixed to his hand and to his toe, and it broke in the pull. When the
  medics take him it drops flat onto the ground and stays there, also after he is delivered. If they leave him and he walks on, he has it again. The outline
  he gets behind a wall lets go of it too, and in the fog, or in the picture of the ground for the small map, it is not there.
- **He who dies of a wound on his back fades there.** He fell a second time from his feet before.

No new model, clip, picture or credits, and no sim change; the hoe on the ground is a copy of his own, which is hidden meanwhile. The renderer reads the sim and writes nothing to it.

**Please expect.**
- **A child is short, so on the stretcher the bed is long.** Nobody is stretched or shrunk. In the treatment one of the four hands
  stays 9 cm over the child: that arm is at its full stretch.
- **Getting up to walk on takes 0.3 s,** and the rules move a civilian on by about 0.8 m meanwhile, less than 0.6 m of it still on the
  ground (tested).
- **Each farm worker costs one more draw call for his outline,** all the time, because his hoe has an outline of its own. `perf:census` (CI)
  has not run on it.
- **Reading the four civilians' shapes adds about 21 ms, once,** when their models load (measured under Node on an M3 Pro).
- **Taken in the same instant he is hit, he falls into their hands:** for a tenth of a second his heels are 2.5 cm in the ground.
- **Lifting onto the stretcher and off it is a cut,** as it is for the KDF soldier.
- **Nobody is turned over but the KDF soldier.** The civilians lie on their backs already; the Sarim fighter stays on his front.
- **A player sees a Sarim fighter carried only after ordering medics to him.** They never go to him by themselves.

Closes GH-3184

**Risk class:** R2 render

## Gates run locally

At `6204bf284`, one after the other (Apple M3 Pro).

| Gate | Result |
|---|---|
| validate:data, lint, typecheck | pass |
| tests beside the changed files | 2,952 passed, 1 skipped |
| tests that read the changed files | 3,812 passed, 1 failed: the sim-epoch pin |
| sim tests, determinism | 3,385 and 195 passed |
| validate:meshes, balance | pass |
| sim-epoch | red, as expected: it comes from the sim commits of GH-3158 underneath, not from this change |

Not run: `perf:memory`, `perf:census`, `ui:routes`, the golden baseline (CI).

**Pictures:** all five, before and after, zoom 1 and 2.5, from the real game.
**Review:** a code review found seven points in the first commit. Six are fixed in the second (`61a80e973`), each with a test that was
red without the fix; the seventh, a blink for one tick when the carriers are killed, is fixed for these figures and left as it was for
the KDF soldier.
A second look, at the pictures and at the third commit, approved with notes. Its two code faults (a civilian killed while getting up
faded standing; the medics' hands started from the old place after a delivery) and the broken hoe are fixed in the fourth commit; the hoe is left behind since the fifth.
An outside read of the fifth (`b481b2abe`) found one fault, the hoe still in the outline of his hand. That, the fog and the ground picture are
fixed in the sixth (`0e6cd3582`), with tests for the way he faces, a model loaded again and the teardown. It was read again and accepted. The second look's third point stays as it is: medics who start on somebody in the 0.45 s of the fall reach for him a little early. Left,
seen only at zoom 7: the farm worker's boot overlaps the rear bearer's hand, and the tunic's hem stands stiff in the pull. He falls
stiffly backwards. Not filmed: getting up for a second cover, and the falls of the other three (both are tested).
The lead approved the look, the hoe and the release line on 26 December, for `b481b2abe`.

## Domain skills consulted

infantry-movement: it does not cover carrying a casualty; the pull follows the cards linked in GH-3158.

## Falsification

18 one-line mutations of the first commit and 12 each of the second and the third, 4 of the fourth, 10 of the fifth, 13 of the sixth, each red once; the commit messages list them. Controls in the tests: with nobody
told apart everyone turns into the soldier; with the soldier not put away the man is drawn twice; a figure whose row is missing is
named. Two findings came from running it: the game lets a model's
vertices go once they are on the graphics card, which the tests did not do until a film crashed on it; and the soldier's mesh decides from its joints whether it is drawn, in every
pass, so hiding it with `visible` lasted until the next one.

## Release notes

`data/release-notes/next.d/GH-3184.json`: "Wounded civilians and Sarim fighters keep their own look while medics treat, drag and carry
them. Civilians now lie down when they are wounded."

## Art and AI disclosure

No new art. The figures are the shipped ones, already in `art/ATTRIBUTION.md` where they need to be.

## Test plan

- [ ] CI
- [x] the lead sees the pictures (26 December, at `b481b2abe`)
- [x] the commit after it is reviewed

🤖 Generated with [Claude Code](https://claude.com/claude-code)
