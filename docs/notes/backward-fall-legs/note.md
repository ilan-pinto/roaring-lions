# The backward fall: legs in the air (Mortar Team and Grenadiers)

24 Dec 2026. Measurements and references for the slice after GH-1572. Nothing is built.

## What is wrong

Between 1.15 and 1.6 s of `fall` all three men lie on their backs with both legs up, nearly at the same moment. It is in the
shipped clip: both teams play the KDF soldier's captured backward fall (`art/mocap/meshy_soldier.json`, `mocap.CAPTURED`).
Its three performances run 0.08 s apart.

Height of the ankles while both are up, once the hips are below 55% of standing (m). A standing man's knee is at 0.50 to 0.58.

| Team, clip | dev a4dc6e879 | GH-1572 ca9e9c1b6 | both over knee height, dev / GH-1572 |
|---|---|---|---|
| mortar_team fall | 1.06 to 1.10 | 0.98 to 1.02 | 0.50 to 0.52 s / 0.35 to 0.37 s |
| inf_grenadier fall | 0.87 to 0.90 | 0.81 to 0.87 | 0.58 to 0.63 s / 0.33 to 0.40 s |
| sarim_rifles fall (on his back) | 0.53 to 0.54 | 0.54 | 0.19 to 0.25 s / 0.25 to 0.27 s |
| sarim_rifles fallAlt, inf_squad, yahalom_squad, demo_squad (forward) | 0.34 to 0.43 | 0.33 to 0.39 | 0 / 0 |

The highest single ankle: 1.18 m (mortar_team) and 1.00 (inf_grenadier) on dev, 1.16 and 1.12 on GH-1572. The other 14 infantry
teams have no `fall` clip.

**When a player sees it.** The ragdoll takes over 0.2 s into the fall (`HANDOFF_MS`), while he stands. So the clip's legs show on
`low` (no ragdolls), and on `medium` and `high` for a man who gets none: more than 8 or 16 at once, or out of view. Read in the
code, not watched in the game.

## What works on paper

**Each boot stays on the ground and slides out to where it rests, and the knee folds.** Hip from the clip, ankle along the
ground from the last moment it is down (0.87 to 1.17 s) to its resting place, reached at 1.8 s:

| | ankle at most | knee at most | slides at | leg short by |
|---|---|---|---|---|
| left legs (0.21 to 0.28 m to go) | 0.16 to 0.18 m | 0.33 to 0.38 m | 0.4 to 0.6 m/s | 8 to 14 cm |
| right legs (0.68 to 0.80 m to go) | 0.14 to 0.15 m | 0.53 to 0.57 m | 1.1 to 1.5 m/s | 0 to 2 cm |

An ankle at 0.14 to 0.18 m is a boot on the ground. "Short": the hip rolls back faster than the boot goes, so for that part of
the way the leg is straight and the boot must slide along with the hip. Only hip, knee and ankle were read: not the mesh, not
the other men, not the look.

**What does not work:** turning thigh, shin and foot straight from the seated pose to the resting one. The ankles still reach
0.59 to 1.00 m, and a leg goes 30 to 200 mm into the ground on the way.

## The slice

1. The test first, red on both files: once a man is going down, no ankle higher than his own knee when he stands.
2. The legs, in the resting pass, for these two teams.
3. The second and third man later: about 0.15 and 0.35 s after the first (0.08 and 0.17 now); the clip gets about 0.2 s longer.
   That changes who passes whom, so `goesOn`, `goesOnS`, `letsGoS` and the bag's `setDown` have to be found again.
4. Every death test of both teams, living clips unmoved, both sheets again, one factory:verify. 0 credits.

Keep: the resting pose, the pack on the back, nobody through anybody, under 1 m/s along the ground.

## References (links only; training and stunt work, no casualties)

Titles and texts were checked on 24 Dec. **The videos were not watched yet**; that comes first when the slice starts.

- Stunt: "How to fall down part 2 - The Back Fall", T. Ryan Mooney, a stuntman. <https://www.youtube.com/watch?v=mkDYWvgnOF8>
- Stunt: Gui DaSilva on falling for film (article with video). The upper back and the feet take the fall.
  <https://nofilmschool.com/jump-learning-how-fall-correctly-stunts>
- Stage: BYU theatre lesson, "Sit Fall" (text). Knees bent as far as they go, then he sits, one leg bent and one stretched out;
  head and hands land last. The nearest to what we want: our right leg folds and the left is almost straight. <https://tedb.byu.edu/page-id-1613>
- Training: MovNat, back breakfall (article with video). Seat down to the heel, then he rocks onto his back; one knee stays up.
  <https://movnat.com/?p=44220>
- Training: "Science of Falling: Backwards Falling Tutorial". <https://www.youtube.com/watch?v=ynwhZZ9S9gQ>

All five teach a fall that protects the man. A man who is hit does not slap the ground or tuck his chin: take the legs and the
order (knees, seat, back, head), not the arms.

The two scripts beside this note made the tables. Run them from the repository root with `tools/node_modules/.bin/tsx`.
