# Staged officers (GH-298, build plan GH-2796 slice S1)

The four field commanders, "Officers" on screen, at the numbers the lead accepted (G-NUM, `../numbers.md`, N-1 to
N-12) and the names ruled in `../names.md`. They are **staged here, not in `data/units`**, because a priced KDF unit in
`data/units` shows at once in the Stores, for credits and Roar coins, long before anything can field it.

- `cost.logistics` fits each hull to the cost curve and is never charged (N-8).
- Dalia's work and build multipliers are exact ratios (`[10, 7]`, `[4, 3]`), so the sim's integer division stores
  93622 and 87381 (N-12).
- No `hull.wounds` and no `figures` yet: wounds on the officer teams is decision D2 of the build plan.
- `tools/src/officers_staged.test.ts` is the only place the officer rules (`tools/validate_officers.mjs`) meet an
  officer until they land, and it fits them on the cost curve beside every staged special-units set.

They move to `data/units/kdf` in plan slice S9, after the sim slices (S3 to S7) and the price re-walk (D8), in the
same commit that registers them, holds them out of versus and keeps them off the coin shelf.
