# Ground life: wear and grime that grow in play (GH-2056, Visual A8)

Status: built, with the numbers below. Lane B, risk R2. Presentation only: no sim change, nothing read back.

## What exists, and what A8 adds

Already shipped, all through `stampGroundDecal` and the decal pools (`decal-pool.ts`, `decal-maths.ts`):

- `tread` / `tyre` prints every 0.5 tiles of translation, FADING pool, linear 180 s fade.
- `churn` (pivot and launch earth, 120 s) and `scuff` (pivot disc, 180 s), FADING pool.
- Rain: `WET_DECAL_PALETTE_KEYS` turns tread and tyre to `mud.3`; churn, scuff and now wear take tread's colour, so they follow.

Everything a vehicle leaves today FADES within 3 minutes, and infantry leave nothing. So a fought-over map ends a
mission as clean as it began, apart from craters. A8's delta is the one thing that does not fade and that GROWS:

**`wear`**, a persistent soft patch laid on a tile as traffic over it accumulates, in up to three stacked layers, so
a route used again and again becomes a worn path, and the place hulls park and idle gathers grime.

## What grows

Per tile, a traffic weight (Uint16, saturating), added once per sim TICK (`units/ground-wear.ts`, `ThreeRenderer.stepGroundWear`):

| Entity on the tile | Weight per tick |
|---|---|
| tracked hull moving | 3 |
| wheeled hull moving | 2 |
| motorbike, or infantry moving | 1 |
| any hull standing (the parking / idling grime) | 1 |
| infantry standing | 0 |

A tile earns layer 1, 2, 3 at weight 400, 1,200 and 3,000. At the game's own speeds (a tank crosses a tile in about 18
ticks, a squad in about 22) that is about 8, 22 and 55 tank passes, or 18, 55 and 135 infantry passes; a hull parked in
a tile earns its first layer in 20 s and its third in 150 s. Each layer is one `wear` stamp of `WEAR_ALPHA` 0.09 toward
tread's tone (dust.5 on a dry map, mud.3 in rain), a soft wobbled ellipse 1.5 x 1.1 tiles along the hull's heading
at the moment it crossed, so neighbouring tiles join into a path. Three layers stack to about 0.25 of the wear colour's tone.

Not counted: air units, the buried, the garrisoned, a tile that is a terrace, a unit the versus fog hides from the viewer
(the prints' own rule), a jump over `MAX_PLAUSIBLE_TRACK_STEP_TILES` in a tick.

## The clock

The weight moves on sim ticks (`snapshot()`, once per tick for a living entity that was already seeded), a stamp is dated
`stampSimMs(tickCount)` and the kind never ages, so a frozen frame never grows and a gate capture at a pinned tick repeats.
No wall clock anywhere.

## The caps

- `WEAR_MAX_STAMPS` 384 stamps a mission, total. The PERSISTENT pool (1,024 slots, ring, oldest evicted) therefore keeps at
  least 640 for craters, scorch, oil and rubble. Past the cap the weights still saturate and nothing more is stamped.
  One honest consequence: a mission with more than ~640 blasts after wear fills in can evict the oldest marks sooner than
  before (wear and blasts share the ring); no shipped mission is near it.
- The sag lift stays `DECAL_LIFT_CAP` 0.08 wu: wear is laid by the same `writeDecalGrid`, nothing new touches it.
- Map memory: 3 bytes a tile.

## Cost

- Draw calls: +0 (the persistent pool is already one draw). Triangles: +0 (fixed pool buffers).
- CPU: one array write and a few compares a living ground entity a tick; one 4x4 grid write on a layer (at most 384 a mission).
- Shader: one more `else if` in the legacy decal fragment (+263 characters) and the shared `decalAlphaOps` for the node twin
  (`decal-pool.node.ts` takes the new kind through it, no node file edited, no `PORTED_FILES` change).

## Colour

Palette keys only: wear takes `COLOUR_TREAD` (`dust.5`, `mud.3` under `weather === 'rain'`), the same index as churn
and scuff. No new palette entry, no hex. The wet path is the existing rain-only one; nothing keys on a map or theme id.

## The debug layer and the showcase

- New debug layer `ground-wear`: `DecalPool.setKindHidden('wear', hidden)` rewrites the kind of the live wear stamps to
  `HIDDEN_KIND_INDEX` (15, outside the table, read as opacity 0 and discarded by both programs) and back. A one-shot write on the
  vertex attribute; nothing re-asserts it per frame.
- `&decals` (the showcase, the `aftermath` scenario) gains six wear stamps a site: a column one tile east of the lattice
  with one, two and three stacked layers. Appended last, so no earlier seed moved.

## References

The skills carry nothing fitting for track marks or worn paths on Levant ground: no photographs, only a palette row
(`levant-terrain/references/materials-and-palette.md`: "Dirt track ... paler than the ground beside it: compacted, dusty",
limestone.4) and the art-direction gap list (`rts-art-direction/references/game-mapping.md` item 5: "no vehicle tracks or ruts
on the ground"; `webgpu-and-blender.md`: decals "already has a decal pool"). **No reference photographs have been sourced**,
so the TONE of wear is a placeholder: it reuses tread's dust.5 (a darkening on most ground), when the Levant reference
says a heavily used dirt track reads PALER than its surroundings. Which way it should go, and by how much, wants the lead's
photographs; a one-line change (a ninth palette colour for wear, or a different key) once there is a reference. Links only,
never an image in the repository.

## Gate and falsification

Frames expected to move: `aftermath` (the showcase gains wear stamps). Every other scenario stamps no wear (frozen at a
pinned tick before traffic accumulates in the gated ones; see the PR for the per-scenario reading). Blessed from CI only.
