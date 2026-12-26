## Summary

The man the medics pull, treat and carry is now the wounded Rifle Squad man himself, and they turn him onto his back.

- **One man for the whole rescue.** The medics' file carries a light copy of him: 2,056 triangles, on 15 bones, with no picture. He
  wears the very material `wounded_kdf` draws with, so that picture is on the graphics card once. The two medics go from 7,688 to
  8,748 triangles, stretcher and casualty included.
- **The roll.** Two men on their knees, both with their hands on his far side, bring him over: 0.9 s where he is treated without a
  pull, 0.28 s within the 0.4 s the rules stand still before one. No rule changes. Followed from training cards (links only):
  https://armymedical.tpub.com/backup/MD0533/MD05330039.htm , https://armymedical.tpub.com/backup/MD0533/MD05330040.htm and
  https://armymedical.tpub.com/backup/MD0001/MD00010084.htm
- **They turn him when they have him, not on a timer.** He starts to turn once both men have come down to him, their hands within 3 cm
  of him; they get there 0.18 s before the rules take hold and each bends as he arrives. Coming from his left, or from two steps
  away, one man starts the turn and the other joins in. A man who falls right beside the medics and is taken in the same instant is
  turned before their hands can get there: the rules give 0.4 s.
- **Each pulls by the shoulder on his own side.** Their inner arms crossed over his neck, a fault that came with his new pose. They are
  22 cm apart now, each hand 18 cm to its own side.
- **They can be seen to work.** In the treatment each man's back goes down on the one hand and up on the other; it looked almost still.
  Their helmets travel 10.6 and 7.6 cm, which is still small at play zoom, and stay 10 cm apart.
- **They keep clear of each other on the way to him.** Their straight ways to his two sides often cross, and they went through each other.
  The one with the longer way goes straight; the other keeps in step with him, 0.65 m off, until they are past each other. In 1,200
  walk-ups, the wounded man lying five ways, the hips are 44 cm apart at the closest; without the rule 1 cm, and 292 of them under half a
  metre. (240 more, lying a sixth way: 45 cm.) Ordered to pull him in the middle of the treatment (576 scenes), 13 still pass closer than 40 cm, 3 cm at the worst; without the
  rule 62. Nobody walking up is down to him later than before by more than 0.09 s, and all before the pull.
- **No jump when the drawing changes over.** On the ground and into the pull his hips and neck stay within 5 cm.
- **His chest rig keeps its shape.** It has a bone of its own, which goes in while he lies on it and comes out as he turns.
- **Their hands are on him.** In the treatment each hand presses on a place of its own on his body and lifts under 5 cm in between; it
  worked 8 to 27 cm over him in the air.
- **Nothing goes through his head on the stretcher.** The front man's pack, folded stretcher and carbine went 14 to 19 cm into it. The
  two bearers stand 1.34 m from the middle (was 1.30, limit 1.35), he lies 13 cm further down the bed, and the carbines hang upright
  beside the folded stretcher in this clip.
- **They go round him.** A medic on the wrong side, already on his knee, slid through him. He gets up first and jogs round by the head
  or the feet. The walk up before a pull is as in GH-3158, but for that.
- **His front is whole and his hands rest on him.** The Rifle Squad figure holds a rifle to his chest, so its model has no surface
  there: 29% of the front was open once he lay on his back. The back of his own vest is mirrored to the front, on the same picture:
  0.02% is open now. One arm pose serves the pull, the treatment and the stretcher; a hand is 1 to 2 cm over him on average.
- **Three faults of the medics, found on the way.** They went from a walk to their knees in one frame; one went down 0.7 m short of
  the man and got up again; and a short pull started from a pose that was not the one on the screen.
- **Four faults a code review found** (`cfe8fcfe5`). After a pull the player broke off, the man was drawn where the pull had stopped and
  slid up to 8 m once put down. After a lost graphics context his body was built from arrays that were gone. Medics who aimed at an
  enemy got up and walked off him. A wounded civilian at their feet was not worked on.
- **No white rod on a kneeling medic's back.** The flat side of the slung carbine mirrored the sun as one face for as long as he
  knelt. A stretcher team's metal takes no sun glint now and is rougher (0.62, was 0.42): at the worst moment 145 bright pixels went
  to 3. This team only; every other weapon glints as before. This replaces GH-3158's gentler glint for the medics.
- **Sent by the player, the medics walk up to his shoulders too** (`d91c291b9`, a fix to GH-3158 in a commit of its own, which can be
  taken back alone). The walk-up pose started only when they went by themselves, so one medic was still walking when the pull began.
- **Their places moved.** He is full size now. They walk 1.14 m apart in the pull (was 0.96 m). Kneeling, the man on his right is
  0.30 m along and 0.82 m out, the man on his left 0.64 m and 0.76 m (both were 0.50 m and 0.75 m): a boot pressed up to 4 cm into
  his side when he lay on his front, and the two helmets touched over him.

Presentation only: the renderer reads the sim and writes nothing to it.

**Please expect.**
- **`wounded_kdf`, the full man, has the same open chest.** Nobody sees it, because he always lies on it. Not changed here.
- **Anyone else is still drawn as the KDF man in the medics' hands,** as before this change: GH-3184, built on top of this branch.
- **Treated from further than half a tile he stays on his front, and the medics stay on one knee, carbines ready.** Nobody has a hand
  on him. They played the clip that presses on him, at nothing. With an enemy they face the enemy; with nobody to shoot at each
  watches his own side, where both used to aim at the wounded man.
- **A man who dies, or crawls off, is on his front again at once.**
- **Lifting him onto the stretcher and setting him down is a cut,** as it was.
- **A medic can still fire with his carbine on his back.** The rules let a medic team fire while it kneels over, treats or carries a
  man, so now and then a shot comes out of the slung carbine. Stopping that is a rule change, not in this PR.

**Left as it is, from the reviews.**
- They bend down quickly, in 0.3 s, also where nothing hurries them.
- His far elbow stands up over his chest on the stretcher.
- Older than this change: the stretcher swings round fast when the carry starts, boots glide on the rise into the pull, a boot comes
  down by his arm on the walk up, the litter has no straps.

**The medics themselves do not change.** Every idle track, every triangle corner of the two of them and their texture are identical
to the file before; only the old casualty's corners are gone. Their plate and portraits are re-pinned, not re-shot.

Budgets: the infantry triangle ceiling and the texture budget are not raised. The file goes from 1.34 to 1.71 MiB.
Graphics memory on the heaviest mission, `umm_zeitoun_4_clearance`: 969.9 MiB, 970.1 MiB on the base (`pnpm perf:memory`, 60 s of
play, Apple Metal, 1400x900; built at `2bac36f73` and at the base `82608ea9e`). The art commits after it change the man's shape
and the clips, one triangle more and no texture.

Closes GH-3152

**Risk class:** R2 render, R6 art

## Gates run locally

At `9354d2555`, with GH-3158's settled rule (`62f07ccf8`) merged in. `factory:verify` stops at the epoch, so each gate was run by itself.

| Gate | Result |
|---|---|
| validate:data | pass |
| sim-epoch | red, as expected: the record is moved with GH-3158's rules commits, not here |
| lint | pass |
| tests beside changed files | 2,850 passed, 1 skipped |
| tests that read changed files | 3,812 passed, 1 failed: the same epoch test |
| typecheck | pass |
| sim tests | 3,385 passed |
| determinism | 195 passed |
| validate:meshes | pass |
| balance | pass |

Not run here: `golden-baseline` and `ui:routes` (CI), and `perf:census`; the man's own mesh may add about one draw call a pass for each
man being pulled or carried.

**Reviews:** the tech-artist approved with notes; its three real faults and the code review's four are fixed here. The art inspector
approved with notes; the one fault that was new, the crossed arms, is fixed. The infantry reading asked for two changes and two
improvements; at its second look it approved with notes. The notes are listed under "Left as it is".
The lead approved the look, the 8,748 triangles and the release line on 26 December, for `f37c2a6be`. The commits after it
change the walk up and the size of the movement in the treatment. An outside read accepted the first (`95027e2e8`) and found a fault in
the second (`17fe40422`): a medic could go undrawn for good. `9354d2555` fixes it. The outside read accepted both on 27 December. **Still to do:**
the lead's look at the walk up.

## Domain skills consulted

infantry-movement: it does not cover turning a casualty, so the roll follows the cards above.

## Falsification

- The renderer: 11 one-line mutations, each red once: no ease into the roll; an interrupted ease starting from the wrong pose; his
  scale tracks dropped; turning with no hands on him; no roll at all; the material not shared; the light body kept at his death;
  taken up with a cut; put down with a cut; the full man left showing under the light one; the old kneeling place.
- His body: the build refuses him without the new front (29% open, limit 0.5%); on the file before the repair the checks for his front
  (36% open by the test's own count), his hands (15 cm up) and his elbow (7.2 cm over his chest, limit 4) are red.
- The ordered walk-up: the new test is red without the one-line fix.
- The clip: the pass refuses a roll with a hand more than 6 cm off its hold, seen at 6.5 and 7.2 cm. With the chest rig fixed he lay
  8 cm higher than the full man, and "starts as the full wounded man lies" was red.
- Hands, head and the way round: on the file before, the nearest hand was 7.7 cm off him and the kit 0.05 cm from his head, both red;
  nine one-line mutations of the way round and the distant pose, each red once.
- The review's four faults: each test red before its fix, and six one-line mutations, each red once.
- Turning him by hand: nine one-line mutations, each red once. The arms check is red on the file before it, the working backs check
  with the backs held still.
- Keeping clear: eight one-line mutations of the rule, each red once; the tests are red on the version before it, which pushed him aside
  in every frame. The helmets' travel is red on the clip before, and their distance with the two men 10 cm nearer along him.
- The undrawn medic: seven one-line mutations of the fix and of the last resort behind it, each red once; its test is red on `17fe40422`.
- Three lines an outside read found untested, now each red when broken: a man who crawls off turns over by himself; the outline and the
  far shadow of the man on the ground; medics already on the screen are dressed when his file comes in second.
- The metal: back to the gentler glint, no extra roughness, the dull tier given a gain, the merged team on the bright tier. All four red.
- The first run of "treated where he lies" was red on the shipped code: that is how the medic who knelt short was found.

## Release notes

`data/release-notes/next.d/GH-3152.json`: "Medics now turn a wounded KDF soldier onto their back, and the soldier keeps the same
uniform from the ground to the stretcher."

## Art and AI disclosure

No new generated art and no credits. The man is made by script from the shipped Rifle Squad figure, which is Meshy-origin and already
in `art/ATTRIBUTION.md`. The cards are references only; nothing from them is in the repository.

## Test plan

- [ ] CI
- [x] the lead sees the sheet and the film (26 December, at `f37c2a6be`)
- [x] the outside read of `17fe40422` and `9354d2555`
- [ ] the lead sees the walk up

🤖 Generated with [Claude Code](https://claude.com/claude-code)
