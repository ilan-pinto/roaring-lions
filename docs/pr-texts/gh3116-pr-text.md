Title: art(GH-3116): the Anti-Tank Team dies in two poses, both men on the ground

## Summary

The new Anti-Tank Team (GH-2955) died badly in two ways. Killed while carrying the launcher, both men fell in one pose, through each other, with their carbines standing on end. Killed at the launcher, the spotter stayed propped up on an elbow. Now two men lie in two poses, flat on the ground. 0 credits.

| At rest | GH-2955 as it stands | Now |
|---|---|---|
| Carrying: poses of the two men | the same one | gunner on his face, spotter on his back |
| Carrying: triangles of one man through the other | 128 | 0, at every instant |
| Carrying: top of the two carbines over the ground | 435 and 417 mm | 107 and 99 mm |
| Carrying: how deep the carbines go under the ground | 377 and 365 mm | not under it |
| At the launcher: spotter's head over the ground | 210 mm | 0.5 mm |
| At the launcher: spotter's left boot over the ground | 286 mm | 0.5 mm |

Pictures: `docs/art/sheets/gh3116/today-and-new.jpg` on the pictures branch `claude/gh1572-today`, same instants, same camera. They are drawn from the clips, not taken in the game.

Closes GH-3116

**Risk class:** R6 art

This must land after GH-2955's PR (the model), GH-2961, GH-1572 and GH-3115.

### How

- **Carrying (`fallAlt`, `wreckAlt`):** the gunner keeps his fall and is laid flat. The spotter is lent the Mortar Team's backward fall from 0.3 s on (`motion/falls-like.ts`, same skeleton). Both let go of their carbines, at 1.48 and 1.35 s.
- **At the launcher (`fall`, `wreck`):** the spotter goes on over, onto his chest. The gunner is not touched, to the byte. The launcher does not move.
- The first 0.3 s are kept. The ragdoll takes over at 0.2 s.
- The other six resting teams rebuild byte for byte.

### Please expect

- Nothing on this branch chooses between the two deaths yet: the file says which is which (`rl_death_by_posture`), and no renderer code reads it here.
- **The digest for `at_team` in `mesh-geometry-hold.test.ts` is re-taken here** (a ragdoll body starts with a spin at most 0.0022 rad/s different). GH-2955's own PR re-takes it too, after GH-3095 and GH-3097, so it must be taken once more when the two meet.
- **Two gates of GH-2955 change.** `at_team_refit.test.ts`: the spotter's carbine speed is now read against the ground as well as against his chest and hand, because it lies still while he rolls on beside it; the limit stays 1.5 m/s. `mesh_gait.test.ts`: the entries that excused the standing carbines are gone, the test on them now asks that they lie low, and `SLUMP_DRIFT_MAX_M` is replaced by two entries in `GOES_ON_M`.

### Known limits

- **On the way down some things still pass through each other**, all before the men lie. GH-2955's own figures in brackets:
  - carrying: the spotter's carbine through the gunner, 0.32 to 0.43 s, 47 triangles (0.33 to 0.38 s, 27); the gunner through the launcher as he drops it, 0.39 to 0.51 s, 77 (0.42 to 0.50 s, 69); the two carbines at one instant, 3 (none)
  - carrying: each man's own carbine through him while he still holds it, spotter until 1.01 s, 88 (until rest, 79), gunner until 0.68 s, 64 to 79 (28 to 39)
  - at the launcher: the spotter's own carbine through him until 0.48 s, 45 (0.54 s, 48)
- **The gunner killed at the launcher is as GH-2955 has him:** head 134 mm over the ground, carbine on his chest. His hands were on the launcher, so it hangs on its sling (the factory manager's ruling, 24 Dec 2026).
- The spotter's knee is up to 21 mm under the ground in the first 0.3 s at the launcher, as before, and is out by 0.4 s.
- The carbines slide in the hand while carried, by up to 281 mm, as GH-2955 has it.
- Six small triangles of the spotter's skin stretch to at most 106 mm as he lies on his back.

## Gates run locally

- [x] `pnpm factory:verify` on da1e62424, 24 Dec 2026: all passed (validate:data, lint, tests:colocated, tests:readers, typecheck, validate:meshes, release-notes, falsification), 1,012 s
- [x] the 204 test files that read the changed files or the models, on da1e62424: 8,577 passed, 0 failed, 65 skipped

## Domain skills consulted

`infantry-movement` (how a man falls and comes to rest).

## Falsification

Red on GH-2955's file: two men in one pose, men through each other, the rest heights, the carbines let go and lying flat.

Green on that file, so each was seen red on a mutated build of this one:

- **The speed limit:** carried aside by 0.6 s instead of 1.0 s, 1.40 m/s against a limit of 1.
- **The gunner through the launcher once he has dropped it:** not moved aside, 36 triangles.
- **The gunner's carbine through the spotter:** the spotter laid down by 1.1 s instead of 0.95 s, 3 triangles.
- **The boots:** 0.6 m of lift put into the launcher fall, 0.53 m over the knee; the lent fall without `boots-down`, 0.77 m against 0.225.
- **The gunner at the launcher is untouched:** his fall keyed again, the digest changes.

## Release notes

Release-notes: none (never-shipped regression)

The rebuilt Anti-Tank Team has not been released, so players have not seen these deaths. If the maintainers would rather have a line, this PR can carry one.

## Art and AI disclosure

No new AI-generated art and no Meshy credits. The model is GH-2955's; only its four death clips change. Its plate and portrait are posed from `idle`, which does not change, so they are re-pinned, not rendered again.

## Test plan

- [ ] CI
- [ ] The `at_team` digest re-taken after GH-2955's PR
- [ ] The lead has seen the sheet

🤖 Generated with [Claude Code](https://claude.com/claude-code)
