# GH-1416 C0: the cosmetics shelf MOCK (not for merge)

A picture for the lead, nothing that ships. `PURCHASES_OPEN` stays closed, no price is live, no code under `packages/` changes.
Names and prices are placeholders. Insignia are fictional Kedem only.

- `frames/` one frame per kind on the real Stores card DOM and `theme.css`: `1-crest`, `2-frame`, `3-badge`, `4-tape`, `5-banner`, each at `@1x` and `@2x`.
- `crests/*.svg` (6) and `badges/*.svg` (9): the new art, drawn to the design doc section 1.1 list. Crests follow `crest_geometry.mjs` (256-unit roundel, `assertLegible`); badges are 24-unit viewBox `currentColor`.
- `banners/*.json` two `menu_diorama` variants, valid against `data/schemas/diorama.schema.json`, units and tiles checked against the shipped data. Their `plate` files do not exist: `pnpm plate:host` photographs them on a Mac.
- `src/` the generators (`art.mjs`, `pages.mjs`, `shoot.cjs`). They take a worktree path in `WT` and write absolute `file://` pages, so they are a record, not a build step.

The banner pictures are SKETCHES: today's plate re-graded with CSS. They show a mood, not the staged scene.
