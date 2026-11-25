# dense96: the M1 mock tools (GH-1791), kept as a starting point for M2 (GH-1802)

Rough tile rasters of the three dense 96x96 versus map notes in `docs/campaign/versus-dense-96/`, and the script that
measured them. NOT build scripts and not for merge: M2 copies what it needs into `tools/maps/<id>/build.mjs`.

- `gen.mts`: writes one mock map JSON per note to `$DENSE96_OUT` (default `<os tmpdir>/dense96-out`).
- `measure.mts <key...>`: reads those mocks and prints the `parseMap` structure count (each wall, fence and hesco
  tile one slot), the `measureVersus` readings against `VERSUS_CAPS`, the `map_triangles` bill against the
  `milh_flats` control, and `verifyLargeMap`.
- `sketch.py <key>`: a 2x2-downsampled ASCII sketch, as quoted in the notes.
- `leak.py <key>`: the census of wall tiles 4-adjacent to ground a vehicle can reach (the Namer wall pockets).

Run from `tools/`: `node_modules/.bin/tsx maps/dense96/gen.mts`, then
`node_modules/.bin/tsx maps/dense96/measure.mts <key...>`.
