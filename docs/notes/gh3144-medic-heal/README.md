# GH-3144: the medic team healing a damaged squad, a mock

Pictures only, 24 Dec 2026. Nothing here is in the game. 0 Meshy credits.

- `sheet.jpg`: today, A and B in the game at zoom 1 and 2.5, the loops close up, and each pose from four sides.
- `loops-close.gif`, `loops-zoom1.gif`: the loops side by side, close and at real play size.
- `close-a.png`, `close-home.png`, `close-b.png`: Blender close-ups. In A the kneeling man is a stand-in from `inf_squad`.

## Recommendation: A, with one rule about distance

**A** is the only one that shows who is being treated: at play zoom a man has visibly gone over to the hurt squad. Hands are too small to read there (a circle of 0.1 m is about one pixel at zoom 1), so the place of the man has to tell it.

The rule: he goes over only when the squad is close (1.5 tiles or less) and nothing is in the way. Otherwise he works at the open bag at his own place while the other man still guards ("A at his own place" on the sheet). The heal reaches 2.5 tiles (7.5 m); a man drawn that far from his team would cross walls, stand far from where he can be selected and hit, and need a walk there and back.

**What A asks of the lead.** Even at 1.5 tiles the man is drawn about 3 m, one tile, from his team's real place. The infantry-movement skill says a figure must never leave its tile's footprint, or selecting, picking and the burial checks break. So the part where he goes over needs a yes to an exception, and step 2 has to test clicks and hits on him. Without that yes, build only "A at his own place": it keeps the guard and the bag, stays inside the ring, and loses the sign of who is treated. The third way is to turn on the job that walks the whole team over; that is a balance decision, not part of this mock.

**B** is the simpler one to build and works at any distance. It does not show who is healed, leaves nobody on guard, and the two men bunch into one shape from two of the four sides. Its bag is the clearest medical object in either version, which is why A borrows it.

| | Today | A | B |
|---|---|---|---|
| What the player sees at zoom 1 | two kneeling riflemen, like any halted squad | one man at the hurt squad, one standing guard | two men crouched together |
| Shows who is healed | no | yes, when close | no |
| From four sides | - | reads from all four | clear from two |
| Cost in step 2 | - | two clips, a choice by distance, the walk over and back | one clip |

## Can the heal be read from the simulation?

Yes, without a new column and without writing anything back.

- The heal is the medic's aura (`stepUnitAuras`): 2.5 tiles, foot only, while the medic stands still. The patient carries the result in `sim.state.auraHealRate`; the medic carries nothing, so the renderer has to pair them: medic with `moving` 0, a friendly foot squad within the radius with `auraHealRate` above the field rate and `hp` below its ceiling.
- **One gap:** healing waits 10 s after a hit (`REGEN_DELAY_TICKS`), and `lastDamagedTick` is private. Either draw the clip only while the squad's `hp` is really rising, or expose that column read-only. Without it the medics bandage while nothing heals.
- `medState` does not help today. `MED_TENDING` belongs to the job that walks a medic to a damaged squad, and that job is off: no shipped unit has `rescue.tend_radius_tiles`. If the lead ever turns it on, the team stops 1.5 tiles from the squad by itself, which is exactly where A works best.
- **A correction to the issue:** the men do not stand in `idle` while they heal. Every squad that halts goes down on one knee with the rifle raised (`stepBrace`), so today both medics and the squad kneel. That is why the guard in A stands: it is what sets the picture apart from today.

## Does anything besides the motion have to tell the player?

Nothing in the world: no cross, ring or pulse (the standing rule). The health bar already fills. The gap is on the unit cards, and it is cheap:

- **The medic's own card says nothing about healing.** Its line exists (`medicCardLine`) but needs `tend_radius_tiles`. Proposal: "Heals damaged squads within 2.5 tiles", and "Healing: Rifle Squad" while it works.
- **The squad's card says "Medic: healing" too early.** The chip shows as soon as the squad is in reach and hurt (`auraChipKey`), also during the 10 s after a hit when nothing heals. Proposal: show it while health rises, and "Medic: waits, under fire" before that.

## Photographs looked at

All are training or exercises, links only.

- [Medic renders aid while the squad guards](https://www.dvidshub.net/image/9703070/2-108th-infantry-medic-renders-aid-during-training-jb-mdl): one works, one covers beside him. The base of A. Departure: their guard kneels with the rifle at the shoulder; ours stands.
- [Squads tested in casualty care](https://www.dvidshub.net/image/9638855/lifesaving-skills-squads-tested-combat-casualty-care): two kneel on opposite sides, a third guards. The spacing and inward turn of B.
- [Combat medic field exercise](https://www.dvidshub.net/image/8309356/combat-medic-field-training-exercise): heads low over the work, kit spread open within arm's reach. The bag's place.
- [Combat lifesaver course, Korea](https://www.dvidshub.net/image/9014016/soldiers-participate-combat-lifesaver-course): kneeling, both hands low, eyes on the hands.
- [Combat lifesaver training, New Jersey](https://www.dvidshub.net/image/9729450/us-army-soldiers-conduct-combat-life-saver-training): a wrap round the upper arm, one hand holds and the other winds. The hands in A.

## Known weak points, for step 2

- The stretcher roll is the tallest thing on the working man and swings when he leans. Laying it on the ground beside him would change his outline from marching to working.
- In A his back hides much of the bandage, and the hands fit one man of one squad type. Other squads need a plain "kneel beside him".
- Several hurt squads in reach are healed at once, but he can be at only one: the worst hurt, held for some seconds, no hopping.
- The clip needs its own name. The mock was played through the `treat` slot of a scratch file.
- The guard standing or kneeling is the lead's choice. Kneeling is truer to the photographs, standing reads better at play zoom.

## How it was made

The poses are code on the shipped men, no hand-posing. The bag (2,908 triangles) is modelled in Blender by script, with no cross or symbol. The medic figures are Meshy-generated art that already ships (GH-707); the mock was made with AI help. The pictures are from the running game (Metal, 1280 x 720, sandbox `beit_sahwan_outskirts`) with the mock file swapped in by the test browser; the medics' state and facing were set by the script, and the health bar was held at 45%. The sheet was reviewed once and changed after it: more room between the men, the pose at his own place, the four sides, and the films. It was not reviewed a second time. Not shown: two hurt squads in reach at once, and the far case at zoom 1.
