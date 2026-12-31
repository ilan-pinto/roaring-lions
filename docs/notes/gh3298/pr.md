# render(GH-3298): missiles and RPGs throw the same masonry off a wall

Part of GH-1197 and GH-3088. Closes GH-3298. **Stacked on `claude/gh3297-missed-round-hole`**. Risk: R2.

## The fault

A wall hit sized its pieces by the weapon's `splash_tiles`: the Hellfire threw 8 and the motorcycle's RPG 10, against
the 20 of the same step's other missiles and RPGs. Reach was already equal (it follows the step, not the splash).

## The change

`spawnBuildingHitFx`: a `direct_he` or `missile_he` round throws its class row at the reference size times the step's
scale. The drawn ring, ground bursts and the light step (30 mm, 40 mm) are unchanged. No data change.

## The tank round

`gun_120` keeps **22**, its class's own `breach` row from GH-3088 (the factory manager's ruling on the issue).

## The swarm's bomblet moves to `light_he` (its own commit)

`bomblet_dive` is a 0.5-tile grenade and was listed on the warhead step. One line in `data/vfx/munitions.json`. It changes
only what a building hit looks like:

| On a building hit | before (`warhead`) | after (`light_he`) |
|---|---|---|
| Fireball and flash on the wall | a `missile_he` wall burst: 0.5-tile ball, light 2.6 over 3.5 tiles | none |
| Dust at the face | full size (1), a missile's drift | 0.285 |
| Hole | pitted, 0.06 x 0.06 tile, soot 0.15, no cracks | ragged, 0.07 x 0.07, spall 0.2, soot 0.25, 2 cracks |
| Masonry | 1 piece | 2 pieces |
| Bursts at one building | at most one every 4 ticks | one every 10; a held-back hit puffs |
| Crater | none | none |
| Sound | unchanged (no sound reads the step) | unchanged |

Unchanged: the diver's own arrival burst and its drawn ring (the `grenade` row at its 0.5 splash), every hit on a unit or
the ground, and the sim. The hole is slightly larger and now cracked, because `light_he` rounds draw the `direct_he`
hole (as the 40 mm already does).

**Join with GH-3292** (builder-j, smaller fireballs): the diver's arrival burst is `missile_impact` at 0.6 of its
size, not the `grenade` class, so GH-3292's smaller grenade ball does not apply to it. Both branches edit `data/vfx/munitions.json`, in different keys.

## Checks

- `ThreeRenderer.building-hit.test.ts`: every shipped weapon on the warhead step, read from the unit JSON. Red first
  (Hellfire 8, RPG 10, the attack drone's warhead 17). Counts and each piece's velocity are compared.
- Mutations, each red: missiles keep their splash (2 tests); RPGs keep their splash (2); the light step not scaled (5);
  every class at reference size (1); ground bursts at reference size (1); a wrong weapon on a sheet row (1).
- The bomblet: its step is pinned, and its building record (no wall burst, small dust, 10 ticks). Back on `warhead`,
  both are red.
- `packages/render`: 8,112 tests with the release-note and sheet specs. Typecheck, lint, `validate:data` pass.

## The picture (for RL Old Mac; not taken)

`pnpm hit-sheet:capture` now has rows for the Hellfire and both RPGs. Map `beit_sahwan_outskirts`; the script picks the
house and the shooter's spot; camera zoom 1 and 2.5; pictures 150, 600 and 2,500 ms after the round's tick (the first
tick of each row's window, printed to `sheet.json`). The new rows have **not been run**.

1. In a checkout of `origin/dev`, copy `tools/src/perf/hit-sheet-captures.ts` from this branch, then
   `pnpm hit-sheet:capture -- --label=before --port=5197`.
2. In this branch: `pnpm hit-sheet:capture -- --label=after --port=5198`.
3. `pnpm hit-sheet:capture -- --compose --before=<dir> --after=<dir> --out=<dir>` (needs every row, so no `--only`).

The physics-reviewer reads the sheet.
