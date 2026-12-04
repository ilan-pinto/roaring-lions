# mock/gh2049-2051 — THROWAWAY visual mock (never a PR, never merged)

Runtime approximations for the A2a and A3 sheets (`docs/superpowers/specs/2026-12-04-visual-track-mock-numbers.md`, 1.2 and 2.2). Flags are read from the page URL; with none set the frame is today's, to the byte (checked: `look=0`, `mark=today` install nothing).

| Flag | Values | What it does |
|---|---|---|
| `&look=` | `0` / `1` / `2` | `0` Today. `1` Meshy-fresh: props, trees, rocks, bushes get a procedural object-space triplanar detail layer (grain, speckle, cracks), standing in for a 1024 px role texture. `2` = `1` plus Meshy + Blender-finished on the textured heroes (vehicles, buildings, infantry): albedo de-lit by `mix(luma, 0.3, 0.7)` keeping hue (dark pixels below luma 0.03, windows and tracks, are left alone) (the gradient-map step approximated; no per-role ramp), roughness 0.78 matte paint / 0.92 on the dark bake (rubber, tracks), metalness 0 (sourced table, rts-art-direction materials §3). Hero classes are detected as standard material + map + environment. |
| `&mark=` | `today` / `stencil` / `cloth` | A3. `stencil`: inverted double chevron on the roof box, chevron stroke and a two-digit block ("31") on the turret flank band, edge wear, dirt, strength 0.8. `cloth`: recognition panel on the rear 52% of the roof box with stitched border, two straps, fold shading, dulled, strength below 1. Both reuse the existing mark boxes as anchors, so no GLB change. **Cloth is a shader approximation of the spec's draped plane (no geometry)**, the edge-transparency of the stencil is its wear mask. |
| `&meshy=` | `<id>:<url>,<id>:<url>` | Loads local Meshy pilot models. `mbt_lavi:/@fs/<abs path>/lavi.glb` replaces the vehicle GLB (it must carry the project's `idle`/`wreck` clips and `rl_role` extras or it draws the proxy box with a `console.error`). A prop kind id (e.g. `jersey_barrier:/@fs/...`) replaces that prop's geometry (geometry only: the prop batch is vertex-coloured, so the Meshy texture is not drawn; role defaults to `concrete`). Serve the file from outside the repo with Vite's `/@fs/` or copy it into an untracked, gitignored folder. **Never commit Meshy output.** |

Examples (own port, music off, 5177 is the lead's):

    pnpm --filter @lions/app exec vite --port=5191
    http://localhost:5191/?sandbox=beit_sahwan_outskirts&look=2
    http://localhost:5191/?sandbox=umm_zeitoun_4&mark=stencil
    http://localhost:5191/?sandbox=wadi_halam_basin&look=1&meshy=mbt_lavi:/@fs/Users/me/meshy/lavi.glb

Maps for the A2a sheet: `beit_sahwan_outskirts`, `umm_zeitoun_4`, `wadi_halam_basin`. Start the browser with `musicOffInitScript()` (`tools/src/ui-review/music-off.ts`). Metal (ANGLE) and the GPU string are the shooter's to confirm.

Known limits: look 1/2 are shader stand-ins, not real textures; look 2 does not rebuild geometry; the node (WebGPU) backend does not run these GLSL patches, so shoot the default WebGL2 path.

## Register mock M0 to M3 (GH-1998, PR 2000 section 3)

Same flags file, two more switches (`&look=1` or `2` must be on; `&look=2` also finishes the heroes, so for the register sheets shoot `look=1`):

| Frame set | Flags | What it draws |
|---|---|---|
| **M0** | `&look=0` (or no flag) | today |
| **M1** | `&look=1&decor=0&props=role` | per-role prop stand-ins, decor as today. Roles are read off the prop's baked vertex colour (the five role tones are far apart): concrete = speckle, rain stains, pores; metal = brushed streaks, paint chips; rust = orange/dark blotches, pitting; rubber = fine grain, dust on upward faces; cloth = weave, folds, stains. Without `&props=role` the props take the single generic layer from A2a. |
| **M2** | `&look=1&decor=2&props=role` | M1 plus the decor extras on trees, rocks, scrub and sand: the generic detail layer, edge wear (curvature proxy from the normal's screen derivative), a dirt band at the foot (lowest 16% of the role's tallest part), per-instance tint jitter (hash of the instance's translation). No texture. |
| **M3 (upper bound)** | `&look=1&decor=3&props=role` | M2 plus textured density on **whole roles**: foliage (leaf clusters, veins), trunk (bark ridges, fissures, lichen) and rock (strata, cracks, lichen) at about 4 times the generic layer's frequency (stand-in for 1024 px). **This is the whole-role approximation, not one tree family and one rock family:** decor batches merge families per role, with no family id per vertex or instance, so every tree and every rock on the map gets it. Judge it as an upper bound on surface density. |

`&decor=0|1|2|3` is the decor level (default 1 at `look>=1`); `&props=role` switches the prop layer. All of it is shader stand-in detail in object space (so it needs no UVs and nothing bakes), not the texture the real route would ship. Smoke check on SwiftShader: `look=1&decor=0`, `look=1&props=role&decor=2`, `look=1&decor=3` boot with no console or shader errors; at play zoom the difference between frames is subtle, so the zoom 3 crops carry the reading.
