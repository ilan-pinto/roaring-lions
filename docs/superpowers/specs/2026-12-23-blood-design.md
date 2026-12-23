# GH-3103: blood on fallen and wounded soldiers (design note)

The lead's rulings are in GH-3103: blood on fallen and wounded soldiers of BOTH sides, never on civilians, no missing limbs, a "Blood" setting that is on at first, ONE strength (the mock's left column, "strength 1"), help text word for word: "Shows blood on fallen and wounded soldiers and on the ground where they fall. Civilians never bleed. Applies when the next mission starts." The trial that fixed the look was the mock (branch `mock/gh3103-blood`, never merged; its notes are copied in "From the mock" below).

Everything here is presentation (invariant 4). The sim is not touched: the renderer reads only the events and arrays it already reads, and nothing it computes goes back.

## What draws

| Part | Where | Rule |
|---|---|---|
| The gate | `units/blood-gate.ts` `bloodAllowed(enabled, faction, side)` | Default-deny. The setting on, not side 2, and the catalogue's faction `kdf` or `enemy`. Every effect asks it. `tools/src/blood_gate.test.ts` walks the whole catalogue. |
| Body | `units/blood.ts` | A stain BY PART, not by height: the mask is baked per vertex from the skin (a vertex whose heaviest bone is a spine, pelvis, hip or thigh bone of figure k), so weapons, arms, hands, heads and shins never take blood. One wound spot per figure, on the torso (2 in 3) or a thigh (1 in 3) by the man's seed. One clone of the material per man, only of meshes that carry the mask. |
| Ground | `decal-maths.ts`, `decal-pool.ts` kind `blood` | A pool under the body AS IT LIES: stamped when the body is down (a ragdoll at rest, or the fall clip's end), at the torso bone's place at that moment, dated then, so it grows only once he is down. A body that never settles in 10 s, or is cleared first, or whose torso is more than 0.6 tile above the ground, leaves none. |
| Fog | `units/blood-marks.ts` | Stamped only when the tile is IN SIGHT at that moment (`isVisible`, which is fog level 2 and `viewAll`), already aged by its date. Otherwise it waits in a list of at most 128 (the oldest dropped) and is stamped, aged, the first frame the tile is seen; after that it stays on explored ground like any mark. "Explored" is not enough, since ground seen once and dark now would show where an unseen enemy just died. |
| Wounded | `ThreeRenderer.bleedWounded` | The stain at once and one pool at his place, kept by his id. Death later adds no second pool and throws NO fresh drops. A rescue (the evac branch) hands the pool to the fade: it dries three times as fast and is gone `BLOOD_RESCUE_FADE_SEC` (60 s) after the rescue, so it stays sooner-gone than a dead man's (which never fades). |
| Hit | `BloodSpatter` | At most 256 drops, one instanced draw, frame clock. Thrown only where the hit is in sight. A landing leaves a small mark one time in four (one in two for a big drop). The small marks are capped at `min(100, 6 + 3 per body pool)`, each is gone 75 s after it fell, and at the cap the OLDEST is hurried out (8 s) instead of a new one being added, so in a long firefight the bodies stay the larger mark. |
| Wet ground | `bloodBodyTonesNow` | On a rain map the body's red is scaled by 0.7 (a lit stain beside a dull pool glared); the pool's colour is a ratio over the lit ground. |
| Dusk | `data/palette.json` | The dry tone is warm, `#4A2012` (the trial's `#30160F` read blue-black at dusk). Under dusk light the three tones are also lifted in sRGB, fresh x1.4, drying x1.7, dry x2.3 (`BLOOD_DUSK_LIFT`, `units/blood-maths.ts`): the grade's blue lift wins on near-black, so the palette tones read blue-black on screen. Chosen from Metal readings so the lifted red falls fresh, drying, dry (a pool never brightens as it ages). Day, dawn and rain take the palette as it is. `tools/blood-palette-probe.ts` with `BLOOD=` measures the lifted tones: fresh at x1.4 is 7.0 from the default hostile ring (19.5 at x1.0; 9.9 at x1.3), a figure no lift can bring to the 25 floor. |
| Surface | the body fragment | A stained pixel loses metalness and takes roughness 0.72, so red never shows as a pink point on red metal. |
| Pool lift | `BLOOD_EXTRA_LIFT` 0.012 | The pool rides above the scatter's flat marks (`MARK_EPSILON` 0.01) so light ground chips do not show through it as holes. NEEDS Old Mac's picture to confirm. |

The palette ramp `blood` (`theme_only`, 3 tones): `#8E1210`, `#6A1511`, `#4A2012`; `total_colors` 93 to 96.

## Known, written down

- `moto_rpg` riders and `ugv_recon_dog` do not bleed: their rigs have no spine or pelvis bone, so there is no figure to mark (`tools/src/blood_parts.test.ts` pins both as `NO_FIGURE`). A dead rider's pool is not drawn either (no rig, no lie).
- Fresh blood against the default hostile ring (`#D93A2B`) is 24.5 plain and 19.5 under deuteranopia (CIE76, `tools/src/blood-palette-probe.ts`), under the team test's floor of 25. Kept, not hidden: they are separated by lightness (L* about 27 against 51) and by shape (a patch under a man and a stain on a body, never a ring at his place). Old Mac's CVD pictures decide it; the ramp is one hex away from a darker fresh tone (every step toward `#760E0D` buys about 6 points).
- WebGPU (node) path: the decal pool has the blood arm, the spatter (a plain instanced mesh) draws, and the BODY stain has a node term of its own (`units/blood.node.ts`, segment `rl-blood`, in `UNIT_TERM_ORDER` between the team mark and the rain rim). Both backends run ONE rule: `units/blood-maths.ts` (`bloodStainOps`, written once against `Ops<T>`), which the legacy GLSL transcribes and `blood-maths.test.ts` checks against a literal transcription at 600 seeded points. Per man, the twin reads the legacy material's `userData.rlBloodRecord` per drawn object (seed, birth, lie, 8 wounds, 3 tones); the part mask is the geometry's own attribute. Sixty men of one template draw ONE node twin (`recordLegacyBase`). The stain also writes the new roughness/metalness slots of the unit twin (metalness times 1-k, roughness mixed to 0.72). Not yet checked on a real WebGPU device (none here); the Old Mac pictures are the witness.
- `low` (`fxDetail` 0) throws no spatter; the pool and the body stain stay (a decal and a per-man clone).
- Golden baselines with deaths (`aftermath`, `combat`) can move now that blood is on by default in them; the CI bless is the manager's call.
- `docs/legal/terms-of-use-draft.md` line 147 says "without blood or gore": it is wrong once this ships (the age-rating draft's rows 1.6 to 1.9 already carry the change).

## What was checked here (SwiftShader, one browser, my own port; Metal is Old Mac's)

`tools/blood-capture.mjs` (`GROUP=kdf|sar|civ`, `PORT`, `TIMES`, `NOSEE=1`, `BLOODOFF=1`, `RAGDOLL=1`): a Rifle Squad killed by clip falls and bleeds, the pools appear under the bodies after the fall, small marks trail a few steps, the wounded man has a stain and a pool; with `NOSEE=1` (no one of ours sees the place) the probe reads `pools 0, pending 4, smalls 0`, and with a watcher it reads `pools 4, pending 0`. A role-merged unit material (the live one) has no metalness chunk, so the first browser run threw: the stain rule now also goes after its declaration (`blood.test.ts` has the case, falsified). Rapier does not load in this container (403), so there is NO ragdoll picture from here, and no pictures at dusk, rain or the closest zoom either: those are Old Mac's. Cost per preset is not measured here.

## The list for Old Mac (Metal)

Same as the mock's list, one strength only: Rifle Squad and Sarim Rifles by clip and by ragdoll (`&ragdoll`), a wounded man alone and then rescued, the three weather and time cases (arid day, rain with `ein_qasab`, dusk), zoom 1 and 2.5, the CVD sets, a long firefight at 10 s and 40 s, 60 bodies on `high`, `medium` and `low` for cost, and the controls (setting off: byte-identical to dev).

## From the mock

The mock's measured notes are kept as written in the branch `mock/gh3103-blood` (`docs/superpowers/specs/2026-12-23-blood-mock.md`). Its references (links only, not fetched): moulage, stage blood and blood-stain ageing on Wikipedia, and the ESRB and PEGI descriptor pages.
