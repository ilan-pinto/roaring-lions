**GH-3162: what a forward fall would cost the Mortar Team. Measured on scratch copies, no file changed.**

**Answer.** Alone, the forward fall puts the carbines 94 to 141 mm deeper than today, as the plan expected. With GH-1572's resting step on top, nothing is more than 2 mm under the ground and the ammunition bag stays on the bearer's back. What it costs is the way down: the men pass through each other more than in GH-1572. GH-1572 does not answer this by itself, because its mortar men still fall backwards.

**Lowest point, in mm (minus is under the ground).** Gunner / assistant gunner / bearer.

| | backwards, in the game today | backwards, GH-1572 | forwards, nothing else | forwards, with the resting step |
|---|---|---|---|---|
| Carbine, at rest | -256 / -286 / -276 | 0 / 0 / 0 | -397 / -401 / -370 | 0 / 0 / 0 |
| Carbine, during the fall | -257 / -286 / -276 | 0 / 0 / 0 | -397 / -401 / -370 | 0 / 0 / 0 |
| Body, at rest | -2 / -2 / -2 | 0 / 0 / 1 | -19 / -30 / 1 | 0 / 0 / 0 |
| Body, during the fall | -57 / -56 / -58 | -3 / -2 / -3 | -19 / -30 / -43 | -2 / -1 / -2 |
| Trunk, at rest | -2 / -2 / -2 | 0 / 0 / 1 | 104 / 88 / 132 | 6 / 4 / 5 |
| Ammunition bag, at rest | -241 (-256 in the fall) | 0, beside him | 475 | 427, on his back |
| Open chest seen on the dead (pixels, GH-3105) | 350 / 390 / 333 | 312 / 343 / 290 | 48 / 23 / 24 | 60 / 49 / 54 |

The GH-1572 column is `f6581d4f0`, with GH-3115 and GH-3112's magazines in it.

**The Rifle Squad beside it (GH-2883, f0 / f1 / f2, at rest).** Rifle: -287 / -272 / -259 backwards, -402 / -402 / -362 forwards. With the suppressor: -403 / -388 / -365, then -542 / -544 / -493. The Mortar Team would make the same trade. The Rifle Squad's body readings include its kit, so they are not comparable.

**What passes through what on the way down** (most triangles at once, from 0.3 s on; at rest nobody in either column)

| | GH-1572 | forwards, with the resting step |
|---|---|---|
| Assistant gunner and bearer | none | 155, last at 2.30 s of 2.38 |
| Gunner and assistant gunner | none | 61, until 0.40 s |
| Assistant gunner and the mortar | 154, until 0.80 s | 70, until 1.49 s |
| A carbine and the mortar | 180, until 0.98 s | none |
| A carbine and another man | 77 and 69 | 251, 211 and 43 |

GH-1572 and GH-3115 have had their timing worked out. The forward trial has had none, so its numbers can come down.

**The options of GH-2680, on the forward fall**
- **Let go of the carbine:** the last column. This is what the lead ruled for GH-1572.
- **Tilt it up in the hand:** 47 / 51 / 47 degrees, against 32 / 35 / 34 on today's fall. This is geometry about the fist only; no pose was made.
- **Hide it:** nothing under the ground, but the carbine vanishes. Not tried.

**Does a back item need the forward fall?** Forwards, a back item stays clear, as the bag does. Backwards, it could be set down beside the man, as GH-1572 does with the bag; that needs a bone of its own, and I tried it with no other item.

**What a build would take**
- New poses for the lead to look at, in place of the mortar men on GH-1572's sheet.
- Moving the men up to about 0.5 m to lie clear (0.67 m in GH-1572), then timing the three falls. The fall is shorter, 2.38 s against 2.83.
- Leaving the living clips alone. Today's motion pass moves them even with nothing changed: arms by up to 82 mm, and one slung carbine by up to 980 mm at one point. So replace the death clips only, or use the November passes, as GH-2883 did.
- One pose for all three men, and the same one as the Rifle Squad's.

It would not close the chest on the living men (94 pixels, limit 35). And it shows only where the fall clip plays: on `low`, and on `high` and `medium` once 16 or 8 figures are ragdolls.

**How it was measured.** The method of `inf_squad_forward_fall.py` on a scratch copy of `art/src/units/mortar_team.blend`, with the same Sarim capture, then the motion pass. The resting step used the Rifle Squad's lying shape; the engineers' did not fit (the right boot did not reach the ground). A control copy with the fall unchanged agrees with the shipped one within 3 mm on trunk, legs and head, 16 mm on the hands and 33 mm on the carbines, because the passes are newer than the file. Against that control the carbines are 87 to 115 mm deeper.

**Picture:** `docs/notes/gh3162/forward-fall.jpg` on `claude/gh1572-today`. Not a game run.

**Recommendation:** land GH-1572 as it is on the lead's sheet, and do not hold it for this. The forward fall is worth asking for if the lead wants the open chest hidden on the dead, or gear that stays on these men's backs.
