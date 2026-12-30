# GH-3404: more than 256 buildings on a map (note, nothing built)

Part of GH-3348. Read on `dev` 6f887fff4, 30 December 2026. `packages/sim` is unchanged.

## Conclusion

**Not built: raising the limit changes the save format.** No golden hash would move, and no existing save's bytes would
change, but the length rule of 24 save rows would. That is the manager's stop condition.

**The sim's 256 is not the first limit anyway.** `validate:data` already refuses content well below it:

| limit | value | where |
|---|---|---|
| buildings a map authors | 200 (`khan_rafid_3` exempt at 219) | `tools/validate_works.mjs`, `MAP_STRUCTURE_CEILING`; the lead's ruling, GH-66 Q9 |
| map + mission buildings + field-works allowance | 240 | same file, `MISSION_STRUCTURE_BUDGET` |
| versus set-up: map buildings + 72 placements | 256 | `tools/src/validate_versus_modes.test.ts` (five maps) |
| the sim's table | 256 | `packages/sim/src/sim.ts`, `MAX_STRUCTURES`; `addStructure` throws `too many structures` |

So the issue's "if not raised, `validate:data` refuses it" already holds. Seen: a scratch map with 576 buildings failed
with `over the ceiling of 200 (GH-66 Q9)`.

## What more buildings would need

The densest shipped maps: `khan_rafid_3` 219, `beit_sahwan_2` 177, `rujm_sawda` (80x80) 156, `deir_amun_2` 136. At
their own density on 124x124, **34 of the 55 small maps pass 256, and the densest reaches about 1,460.** A raised table
should hold 2,048. All 34 also pass the 200 ceiling, so **the lead's ceiling must be ruled again first.**

## What assumes 256

- `snapshot-schema.ts`: 23 `st*` rows declared `fixed: 256`, and `stKnown` `fixed: 512` (two sides).
- `hash()` folds those whole arrays. `stKnown` is indexed `side * MAX_STRUCTURES + s`.
- `sim.structures`, the public view, holds the array references, so the arrays may only be replaced while a world is
  being built.
- Refusals: `addStructure` (throws), field works (`no_structure_slot`, the free-slot count, construction).
- Tests that hold the number: `market_town`, `long_crest`, `rujm_sawda_redo`, `wadi_tarfan_l_redo`,
  `validate_versus_modes`, and in the sim `runs.test.ts` and `construct.test.ts`.
- I found no column that holds a building's number in fewer than 16 bits.

## Cost

Measured with the constant raised locally to 2,048 and then put back (a throwaway probe, not committed): an empty
124x124 map, 300 units on scattered moves, median of 3 runs of 200 ticks, cloud Xeon 2.60 GHz, Node 22.23.5.

| buildings | tick ms at 256 | tick ms at 2,048 |
|---|---|---|
| 0 | 5.21 | 5.21 |
| 200 | 4.98 | 5.13 |
| 256 | 4.99 | 5.51 |
| 1,024 | refused | 6.13 |
| 1,462 | refused | 6.81 |

- The wider table itself costs little in the tick (the differences up to 256 buildings are within noise). The rise at
  1,462 also includes paths around far more obstacles.
- `hash()` 0.67-0.76 ms in every case.
- 68 bytes a slot. A table of 2,048 for every world would add 122 KB to each save (500 KB to 622 KB on this map). An
  online room accepts 1 MiB raw (`SNAPSHOT_MAX_RAW_BYTES`); the compressed size was not measured.

## The save-format question

A design that keeps every existing world as it is: size the columns per world in blocks of 256, grown only while the map
is being built. A world with 256 buildings or fewer then has the same hashes and the same save bytes. A larger world writes
longer rows, and the schema has to say so.

| way | old saves open | what changes | verdict |
|---|---|---|---|
| A. A new length rule in the schema, and `restoreSim` also accepts the previous schema digest | yes | the digest; one compatibility entry in the reader | what I would build |
| B. Keep the `fixed256` label and let the rows run longer | yes | nothing visible, but the digest no longer describes the format | no |
| C. A new length rule, nothing else | **no**, every earlier save is refused | the digest | no |

No epoch bump in A: no existing mission would play differently.

## For the manager

1. Does the lead want more than 200 buildings a map? Without that ruling a raised table is never used.
2. If yes, is way A acceptable as a format change?
