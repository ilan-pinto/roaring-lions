# render(GH-3298): missiles and RPGs throw the same masonry off a wall

Part of GH-1197 and GH-3088. Closes GH-3298. **Stacked on `claude/gh3297-missed-round-hole`**. Risk: R2.

## The fault

A wall hit sized its pieces by the weapon's `splash_tiles`: the Hellfire threw 8 and the motorcycle's RPG 10, against
the 20 of the same step's other missiles and RPGs. Reach was already equal (it follows the step, not the splash).

## The change

`spawnBuildingHitFx`: a `direct_he` or `missile_he` round throws its class row at the reference size times the step's
scale. The drawn ring, ground bursts and the light step (30 mm, 40 mm) are unchanged. No data change.

## One point to confirm

The acceptance says weapons of one step throw the same number. Two warhead-step rounds are left different on purpose:

- `gun_120` throws **22**, its class's own `breach` row, set and reviewed in GH-3088. Making it 20 is one number
  (`tank_gun.breach.back`) and its pinned tests.
- `bomblet_dive` (the drone swarm's diver, a 0.5-tile grenade) throws **1**. It is listed on the warhead step, which looks
  wrong for its size; moving it to `light_he` would be a data change, not made here.

## Checks

- `ThreeRenderer.building-hit.test.ts`: every shipped weapon on the warhead step, read from the unit JSON. Red first
  (Hellfire 8, RPG 10, the attack drone's warhead 17). Counts and each piece's velocity are compared.
- Mutations, each red: missiles keep their splash (2 tests); RPGs keep their splash (2); the light step not scaled (5);
  every class at reference size (1); ground bursts at reference size (1); a wrong weapon on a sheet row (1).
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
