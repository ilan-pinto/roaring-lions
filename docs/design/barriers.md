# Barriers as a structure variant: design note (GH-66)

**Status:** design only. Nothing here is built. Held for the lead.
**Ruling it builds on:** the lead, 27 Nov 2026 (GH-66): *barriers are a structure variant, not a separate
layer. Fences, walls, wire and berms are structures with a barrier flag, and they reuse health, breach,
the collapse splice and the map grid.*
**Unblocks:** GH-73, player-built field fortification (§3).
**Build risk class later:** R4 (sim), reviewed by sim-guard.
**Skills consulted:** `explosion-physics` (breach and collapse, §5) and `levant-terrain` (materials and
palette keys, §5).

All code facts below were read on `dev` at 6216814. Line numbers are as of that commit.

---

## 0. What already exists, and what that changes

GH-66 was written in August against a much smaller engine. Most of what it asked for has since landed
as ordinary structures, so this note is an extension, not a new system.

**Six barrier-like structure types already ship**, all `per_tile` (one structure per tile, so a breach
opens a gap and does not delete the whole line). Source: `data/structures.json`.

| id | symbol | hp/tile | `low_profile` | `standing_cover` | rubble | Blocks sight | Maps using it |
|---|---|---|---|---|---|---|---|
| `wall` "Compound Wall" | `=` | 200 | yes | 2 | 1 | no | widespread |
| `fence` | `f` | 60 | yes | 1 | 0 | no | bir_tarsha 1-5, jurf_nadi_4, wadi_halam_5 |
| `hesco` | `H` | 600 | yes | 3 | 2 | no | bir_tarsha_4, mina_sahil, mina_sahil_3, qasr_liwan_2/3 |
| `t_wall` | `T` | 900 | **no** | (n/a) | 2 | **yes** | bir_tarsha_4, mina_sahil_4 (34 tiles), qasr_liwan_2/3 |
| `sandbag_wall` | `g` | 160 | yes | 2 | 1 | no | several |
| `sandbag_post` | `q` | 120 | yes | 2 | 1 | no | garrison 1, `garrison_cover` 1 |

Gates (`compound_gate` `G`, `compound_gate_ns` `N`, 600 hp) are also structures, with a `gate` block that
opens for one side.

**The machinery a barrier needs is mostly there already:**

- **Transparent but impassable.** GH-66's first gap is closed by `low_profile`. In `losRay`
  (`packages/sim/src/sim.ts:7245-7255`) a blocked tile adds `BLOCK_RISE` (2 levels) and occludes,
  except when it belongs to a `low_profile` structure, which instead adds one step of concealment
  (`coverCount++`). A fence already stops movement and hides nothing.
- **Directional cover.** `parapetCover` (`sim.ts:10835-10862`) gives a target the best
  `standing_cover` of a live `low_profile` structure on the shooter's side (two orthogonal neighbours
  and one diagonal). Fighting from behind a wall already works.
- **Health, damage and collapse.** `damageStructure` (`sim.ts:12656`) and `destroyStructure`
  (`sim.ts:12675`). On collapse each tile is unblocked, `cover[t]` becomes `rubble_cover`, the garrison
  dies, and `COLLAPSE_SHOCK` 0.7 suppression lands within 3 tiles.
- **The splice.** `beginFlips`/`noteFlip` (`sim.ts:3111/3138`) record each tile that flips, for the foot
  mask and the vehicle mask separately. `recomputeFields('opened'|'closed')` (`sim.ts:3063`) then
  repairs every field a living unit follows with the exact incremental `FlowField.repair` (GH-913 L2),
  drops the rest, and falls back to a full `compute` only when two flip windows clash. Gates
  (`flipGate`, `sim.ts:3449`) and cancelled stakes (`removeStructure`, `sim.ts:3304`) use the same path.
- **Breach, three ways.**
  - **Charge.** `demolish` ability: `stepDemolition` (`sim.ts:12275`), 5 s by default (`DEMO_SECONDS`)
    within 2 tiles. Also the `demo_tzav` placed charge (`setPlacedCharge`, `sim.ts:12428`): an 8 s fuse,
    then `destroyStructure` and `splashDirect`.
  - **Blade.** `dozer_d9` has `demolition_time_s` 2.0 and `blade`, so it bites `maxHp/40` a tick for
    40 ticks.
  - **Fire.** Only rounds aimed at a structure hurt it, scaled by `STRUCT_DAMAGE[class]`
    (`packages/sim/src/structures.ts:485`): demolition 8.0, he 1.5, rocket 1.5, mortar 1.4, rpg 0.7,
    atgm 0.6, heat 0.5, apfsds 0.25, autocannon 0.12, hmg 0.03, small_arms 0.01. Called strikes hurt
    every structure in splash at ×2 (`sim.ts:9445`). Ordinary weapon splash never touches structures
    (`splashDirect`, `sim.ts:9799`).
  - **AI breach** (`selectBreachTarget`, `sim.ts:8473`): an AI unit fires at the nearest empty,
    non-garrisonable structure tile with `roe_penalty` below `PROTECTED_ROE` (20), within 2.5 tiles,
    when its detour is more than `BREACH_DETOUR_SLACK` (10 tiles) or it stands still. Auto-demolition
    skips `low_profile` types: walls and fences come down only on an order.
  - **The `breach` ability tag does nothing in the sim.** It is a dock label only
    (`packages/app/src/ui/dock-model.ts:176`). `breach_team` has no breach ability at all.

**So what is still missing is narrow.** It is four things, and §1 to §3 cover each:

1. **Passable by foot, not by wheels.** Every structure tile today writes `blocked`, which stops
   everyone (`addStructure`, `sim.ts:3197`). A berm, a Jersey barrier or a rubble barricade, which a
   squad climbs and a truck cannot, has no way to say so.
2. **Crossable, but slowly.** There is no per-tile movement cost. The only cost term in the flow field
   is the climb: `UPHILL_PER_LEVEL` 10 per level climbed (`packages/sim/src/flowfield.ts:355`,
   `tuning.ts:329`). Concertina wire that slows men and does not stop them cannot be expressed. GH-73
   needs the same thing.
3. **Per-type resistance to fire.** `STRUCT_DAMAGE` is per weapon class and the same for every
   structure. An earth berm and a chain-link fence take the same fraction of an HE round.
4. **New types and their art:** concertina wire, a perimeter fence variant, a Jersey barrier (today a
   prop, not a structure), an earth berm, and a rubble barricade.

---

## 1. Schema

### 1.1 One optional block on the structure type

A structure becomes a barrier by carrying an optional `barrier` block in `data/schemas/structure.schema.json`.
Its absence means today's behaviour, byte for byte. Every field has a default that reproduces a shipped
`low_profile` per-tile type.

```jsonc
"barrier": {
  "blocks":     "all",      // "all" (default): writes `blocked`, as every structure does today.
                            // "wheeled": writes the new vehicle-only column (§2.1); foot passes.
  "foot_cost":  0,          // extra flow-field cost to ENTER the tile on foot, integer 0..60,
                            // in the field's units (COST_ORTH = 10). Needs §2.2. Default 0.
  "resist": {               // per-class multiplier ON TOP OF STRUCT_DAMAGE, Q16.16 at load.
    "small_arms": 0, "hmg": 0.5, "he": 0.5 // classes left out keep 1.
  },
  "seals_ok":   true        // opts out of `seals_passage` when built (field-works Q5: barriers opt out).
}
```

**Kept as they are** (already on the type, and already doing the barrier's job):

- `per_tile: true` is required with `barrier`, so a breach opens one tile. `validate:data` refuses a
  `barrier` without it.
- `low_profile` still decides **sight**. True: sight and fire pass over, the ray gains one concealment
  step, and `standing_cover` applies directionally. False: the tile occludes like a building (T-wall).
- `hp_per_tile`, `rubble_cover` and `roe_penalty` (charged per tile when `per_tile`).
- `buildable` (GH-73, §3), `owner`, and `gate` (a gate can be a barrier).

**Why not one `passable: none|infantry|all` field, as GH-66 first proposed?** The sim already has the
two masks. `blocks: all|wheeled` names the mask a barrier writes. "Passable by all" is not a barrier, it
is decor. "Infantry, slowed" is `blocks: "all"` plus a cost, or `"wheeled"` plus a cost, and §4 explains
why those two are not the same thing.

### 1.2 How a map places one

Unchanged. A map is a character grid, and `STRUCTURE_SYMBOLS` in `packages/data/src/map.ts:275` is
derived from the catalogue, so a new barrier type needs no engine edit to be authored. `parseMap`
flood-fills same-symbol runs (`map.ts:511-547`), and a `per_tile` symbol gives one structure per tile.
Structures reach the sim through `standMapStructures` (`packages/app/src/map-sim.ts:24`) calling
`sim.addStructure(type, tiles)`, not through `applyTerrain`.

**Proposed new symbols**, checked free against both the structure catalogue and the terrain legend
(`. 1 2 3 r o n ^ b d ~`):

| Type | Symbol | Why that letter |
|---|---|---|
| Concertina wire | `x` | the coil |
| Jersey barrier | `j` | |
| Earth berm | `B` | `b` is the boulder field; capital for the dug-up version |
| Rubble barricade | `u` | |

Two placement rules for `validate:data`, both new:

- A `blocks: "wheeled"` barrier may not sit on `^` (pointless) and may sit on `b`/`d`/`~` (also
  pointless, but harmless). It warns, it does not refuse.
- **The structure cap.** `MAX_STRUCTURES` is 256 (`sim.ts:1665`), ids are never reused, and every
  `per_tile` tile uses one slot. A map's authored structures plus the largest field-works allowance a
  mission gives must fit. The set-up kit is 12 HESCO + 4 posts + 2 T-walls
  (`docs/superpowers/specs/2026-11-26-structure-cap-per-room-design.md`). `validate:data` should
  print each map's authored structure count and refuse one over 200, leaving 56 for works. Count tiles
  before authoring a long perimeter: a 48-tile fence line is 48 slots.

---

## 2. Engine changes, per mechanic

### 2.1 Foot versus wheels: a third per-tile column

Today:

- `blocked` stops everyone and is folded into the hash.
- `boulder` stops wheels (`b`, `d`, `~`) and is **authored**. It is left out of the hash on purpose
  ("derived, not state", `sim.ts:14225-14230`).
- `blockedVehicleMask = blocked | boulder` (`syncVehicleTile`, `sim.ts:3046`). It is the same array as
  `blocked` until the first boulder is set (`setBoulder`, `sim.ts:3018`), and `fieldFor` collapses the
  vehicle domain onto the foot domain while `!hasBoulders` (`sim.ts:4982-5005`).

**The proposal is a new per-tile `Uint8Array` column, `barrierWheel`.** It is set while a live
`blocks: "wheeled"` structure stands on the tile and cleared when that structure collapses or is
removed. The vehicle mask becomes `blocked | boulder | barrierWheel`.

Why not write `boulder` itself: `boulder` is authored and unhashed. Making it change in play would turn
it into state, and every map with a `b` would then have to fold it. A separate column keeps `boulder`
exactly what it is.

What the build must also change:

- **`hasBoulders` becomes "has a vehicle wall".** It must also turn true the first time a
  `barrierWheel` tile is set, and the vehicle mask must then be split off from `blocked` as
  `setBoulder` does today. When that happens mid-mission (the first berm staked through GH-73), every
  living vehicle that follows a foot-domain field must be moved onto a vehicle field. Do it with one
  `recomputeFields('all')` at that moment: it is the first and only time, so its cost is paid once.
- **`addStructure` / `destroyStructure` / `removeStructure`** write or clear `barrierWheel` instead of
  `blocked` for a wheeled barrier, call `syncVehicleTile`, and record a vehicle-mask flip only. The
  foot mask does not move, so foot fields are untouched. This is the existing splice, with one mask.
- **`structureOfTile`** is still set, so the AI breach scan, `parapetCover` and the HUD find the
  barrier. Note that `destroyStructure` does not clear `structureOfTile` today, and `removeStructure`
  does. A wheeled barrier's rubble must not count as "a structure here" to anything that tests liveness
  through `structureOfTile` alone. Audit every reader in the build slice.
- **Sight and cover need no change.** `losRay` reads only `blocked`, so a wheeled barrier never
  occludes. If `low_profile` is true, it adds concealment and directional cover, as a sandbag wall does.
  A wheeled barrier that should occlude (a tall berm) is not proposed; see Q3.
- **Footing.** `footprintRefusal` (`sim.ts:3792-3813`) refuses works on `boulder` tiles as
  `no_footing`. It must refuse on `barrierWheel` tiles as `overlap`, because that is a live structure.

### 2.2 Slowed, not stopped: a per-tile foot cost

This is the change GH-73 asks for, and wire needs it.

- **The column.** `footCost: Uint8Array`, one per tile: 0 everywhere, and `barrier.foot_cost` while a
  live barrier with a cost stands on the tile.
- **The flow field.** In `FlowField`'s relaxation (`flowfield.ts:355`) the step cost becomes
  `base + climbCost + footCost[next]` for foot fields only. Vehicle and air fields ignore it. It is
  integer, so it is safe for invariant 2.
- **Movement speed** is a separate question from routing. A cost makes units route around wire, or
  accept it when the detour is longer. It does not slow a unit that is standing in wire. A real
  slowdown is a per-unit speed term read from the tile under the unit, alongside `speedMul`
  (`sim.ts:6079-6085`). **Propose both, and keep the cost and the slowdown as one number:** the slowdown
  is `COST_ORTH / (COST_ORTH + foot_cost)` of speed, computed once per type at load as Q16.16, so the
  route a unit plans matches the time it takes.
- **The incremental repair.** `FlowField.repair` assumes a tile is either open or blocked. A cost that
  changes (wire cut, wire laid) is a third kind of flip. Either repair learns "cost changed" (the
  better option: the frontier logic is the same as "opened" when cost falls and "closed" when it
  rises), or a cost flip forces `compute` for the fields that cross it. **This is the single largest
  piece of new sim work in the whole design.** It needs its own slice, its own perf reading against
  `docs/PERFORMANCE.md:643` (structure recompute with a full field pool), and sim-guard.
- **Mirror test.** As with `UPHILL_PER_LEVEL`, a cost that is the wrong sign or never read routes
  nothing differently. The build must pin a pair of routes, one across wire and one around it, that
  swap when the cost crosses the detour length.

### 2.3 Per-type resistance

`damageStructure` multiplies by `STRUCT_DAMAGE[class]` today. It would then also multiply by the type's
`resist[class]` (Q16.16, default `ONE`), precomputed per type at `addStructureType`, so the hot path
costs one extra multiply. An earth berm shrugs off small arms and HMG and takes HE, the blade and
charges. Wire is cut by charges and the blade, barely by HE, and not at all by small arms.

### 2.4 Breach, by type

The verbs stay the existing three. Only the numbers are per type.

- **Charge** (`demolish`, `demo_tzav`): already works on any structure.
- **Blade** (D9): already works on any structure. `demolition_time_s` is per unit, so a berm that the
  dozer pushes through in 2 s and a T-wall that takes it as long are the same today. Propose an
  optional `barrier.blade_s` per type that overrides the unit's time when set.
- **Fire**: through `resist` (§2.3).
- **The `breach` ability tag:** it stays a label until GH-7. This note does not turn it into a verb.
  Q6 asks whether the player's breach order should be `demolish` re-labelled, or something new.

### 2.5 Per type

Tile = 3 m. "Foot" and "wheels": what each can do with the tile while the barrier stands. HP and costs
are first proposals for `pnpm balance` and the lead, not measurements.

| Type | Symbol | `blocks` | Foot | Wheels | Sight (`low_profile`) | Standing cover | HP/tile | Rubble cover | Breach: charge / blade / fire | `resist` (proposed) | Reads on the grid as |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Perimeter fence (existing `fence`) | `f` | all | stopped | stopped | passes (yes) | 1 | 60 | 0 | yes / yes / HE, autocannon | none | a line of single tiles |
| Concertina wire (new) | `x` | **all in v1**; wheeled + `foot_cost` once §2.2 lands (Q1) | v1: stopped. Later: crossed at `foot_cost` 30 (about 1/4 speed) | stopped | passes (yes) | 0 | 40 | 0 | yes / yes / barely | small_arms 0, hmg 0, he 0.3 | a line, often doubled |
| Compound wall (existing `wall`) | `=` | all | stopped | stopped | passes (yes) | 2 | 200 | 1 | yes / yes / HE | none | courtyard outlines |
| Concrete T-wall (existing `t_wall`) | `T` | all | stopped | stopped | **blocked (no)** | (n/a) | 900 | 2 | yes / slow / heavy HE only | small_arms 0, hmg 0 | a solid line |
| HESCO (existing `hesco`) | `H` | all | stopped | stopped | passes (yes) | 3 | 600 | 2 | yes / yes / heavy HE | small_arms 0, hmg 0, he 0.5 | short runs around positions |
| Sandbag wall (existing) | `g` | all | stopped | stopped | passes (yes) | 2 | 160 | 1 | yes / yes / HE | small_arms 0 | short runs |
| Jersey barrier (new structure; today a prop) | `j` | **wheeled** | climbs over | stopped | passes (yes) | 2 | 300 | 1 | yes / yes / HE | small_arms 0, hmg 0.2 | across roads |
| Earth berm (new) | `B` | **wheeled** | climbs over (`foot_cost` 10 once §2.2 lands) | stopped | passes (yes) | 2 | 800 | 1 | yes / **fast (`blade_s` 1)** / almost none | small_arms 0, hmg 0, he 0.3, heat 0.2, apfsds 0.1 | a thick line, with the ditch `d` often beside it |
| Rubble barricade (new) | `u` | **wheeled** | climbs (`foot_cost` 20 once §2.2 lands) | stopped | passes (yes); "partial" in GH-66 is not offered (Q3) | 2 | 250 | 1 | yes / yes / HE | small_arms 0 | across streets, Ashwar side |

Two existing terrain symbols stay terrain and are **not** made into structures: the anti-tank ditch `d`
(8 maps) and the boulder field `b` (about 47 maps). They cannot be breached or filled. Q4 asks whether
the D9 should be able to fill a ditch; that would need `d` to become a structure, and it is out of scope
here.

---

## 3. How this unblocks GH-73 (player-built fortification)

The field-works design (`docs/superpowers/specs/2026-09-29-field-works-design.md`, lines 67-71 and Q5)
already reduced GH-73 to *"give barrier types a `buildable` block, plus a line drag that issues one
`construct` per tile for a `per_tile` type"*, with barriers opting out of the chokepoint-seal rule. This
note supplies the remaining pieces:

1. **A barrier type is buildable by adding `buildable`** (`cost`, `build_time_s`, `footprint: [1,1]`).
   The `construct` command, `applyConstruct` (`sim.ts:3916`), sites (`MAX_SITES` 8), staking and
   `stepConstruction` all work unchanged for a 1×1 per-tile work.
2. **A line drag in the app** issues one `construct` per tile, as one command batch per tick. With
   `MAX_SITES` at 8, a line longer than 8 tiles queues: the app sends what fits and the rest as sites
   free. **8 is too few for wire.** Q7 asks the lead to raise it for 1×1 barrier works, or to let one
   site row carry a run.
3. **`seals_ok`** skips `footprintSeals` (`sim.ts:3840-3898`) for that type, as Q5 already ruled.
   `footprintSeals` checks only the foot mask, so a wheeled barrier never seals foot passage anyway.
   It could still seal the vehicle map. Q8 asks whether that should be refused.
4. **The cost and slowdown (§2.2)** are what GH-73 means by "slows the enemy". Without §2.2, built wire
   is a cheap wall. With it, wire is a choice the enemy's pathing has to weigh.
5. **Blocking happens at stake, not at completion** (`tryStake` calls `addStructure` with progress 0;
   `sim.ts:4120-4158`). This is right for walls, and also right for a wheeled barrier: a half-built
   berm already turns a truck.
6. **Per mission:** which barrier types a mission permits is the existing field-works allowance list.
   A mission can offer none.

So GH-73's order of work is: §2.1 (wheeled), then buildable entries for the existing types plus wire and
the berm, then the line drag, then §2.2 (cost). Each step ships something a player can use.

---

## 4. Determinism and the hash

`Sim.hash()` (`sim.ts:14218-14558`) always folds `blocked`, `cover`, `elevation`, `structureCount_`,
`stAlive`, `stHp` and `stOccupants`, and leaves out `boulder` and the vehicle mask. Every later system
folds behind a "live" flag with its own marker word, so that a world which never uses it hashes as
before (`fwLive` 0x46570277, `gateLive`, `woundLive`, `fmLive`, and others; the reason is at
`sim.ts:14350-14361`: `hashArray` folds XOR-then-multiply, so even an all-zero array moves the digest).

**Proposed folds:**

| Column | Kind | Folded? | Gate |
|---|---|---|---|
| `barrierWheel` (per tile) | state: it flips on collapse and on stake | yes | `barrierLive`, marker `0x4252_0066`, set when the first `blocks: "wheeled"` structure is added |
| `footCost` (per tile) | state: it flips on cut and on lay | yes | the same `barrierLive`, set also by the first type with `foot_cost > 0` |
| vehicle mask | derived from `blocked`, `boulder` and `barrierWheel` | no | (as today) |
| `resist`, `blade_s` | type data, fixed at load | no | (as `STRUCT_DAMAGE` is) |
| `stTypeIdx` etc. | unchanged | (as today) | |

Each new column also needs a row in `packages/sim/src/snapshot-schema.ts`, so the snapshot witnesses
(`pnpm test:determinism` runs `snapshot-witness.test.ts` and `snapshot-witness-runtime.test.ts`) see it.

**When the golden hash moves:**

- **It must not move** for any shipped world that uses none of this. A world with no wheeled barrier and
  no cost never sets `barrierLive`, folds nothing new, and takes no new branch in `FlowField`. The
  build proves this with an unchanged `determinism.test.ts` golden (today 1258746094, 1483138559 and
  2559269335) and an unchanged snapshot census.
- **It must also not move from `resist`.** The default is `ONE`, and `x · ONE` is the identity. Per the
  falsification casebook that makes it an identity check, so the test that proves `resist` works must
  use a type with a non-default `resist` and show a damage number changing.
- **It moves deliberately** when a golden world first authors a new barrier, or when an existing type
  (`fence`, `wall`) changes `blocks`, gains a cost, or gains a `resist`. That commit updates the golden
  pins and says why, and sim-guard reviews it.
- **Falsification the build must show** (red, then restored):
  - wheeled: write `barrierWheel` into `blocked` instead, and a foot unit must fail to cross a berm;
  - cost: flip the cost's sign, or skip it, and the wire/around route pair must swap;
  - hash: drop `barrierWheel` from the fold, and a seeded stake-and-collapse replay must diverge on the
    snapshot witness;
  - gate: set `barrierLive` on a world with no barrier, and the golden must move. That proves the gate
    is what keeps it still.

**Invariants.** Everything is integer or Q16.16, and there is no new randomness. No column is written
outside the sim: the app only sends `construct` commands (invariant 4). The 20 Hz tick is unaffected.

---

## 5. Art needed, per type: numbers for the lead (before any render)

None of these barriers burns (GH-3002, the lead, 23 Dec). How each looks when hit or broken is data:
`data/structure-looks.json`, per structure type.

Scale: 1 tile = 3 m = 3 GLB units; 1 m is about 15 px at zoom 1. Colours are palette keys only, applied
at load from the role ramp unless the type is in `TEXTURED_BUILDING_EXEMPT`. Every per-tile type needs a
`PER_TILE_FACING` entry (`packages/render/src/three/units/run-direction.ts`), an `idle` and `wreck` GLB,
its `.blend` source, an entry in `mesh-catalogue.ts`, and a pass of `pnpm validate:meshes`. Per-tile
types draw instanced in 16-tile chunks (`units/structure-instances.ts`), which needs every part at the
root frame, or the type falls back to clones (172 wall clones cost 744 draw calls and about 2.9 ms,
PR 996).

| Type | Status | Real size (source / estimate) | Proposed mesh (m, per tile) | Triangles (idle / wreck) | Textures | Palette keys (`levant-terrain`) | Collapse and breach read (`explosion-physics`) |
|---|---|---|---|---|---|---|---|
| Perimeter fence `f` | **ships** (19,616 tris, 729 KB, 1 texture) | chain-link on posts, 2.4-3 m (est.) | as shipped | 19,616 / shipped. **Propose a LOD1 at ≤ 2,000**: it is 6× a wall tile | 1 (exempt) | as shipped | cut, not blown: post snaps, panel folds flat, no chunks or dust; a hit draws nothing of the fence's (GH-3002) |
| Concertina wire `x` (new) | **reworked GH-2854, awaiting the lead's pictures** (984 / 536 tris, 0 textures) | triple coil about 1 m high, 1.5-2 m wide (est.) | 3.0 × 1.6 × 1.42 (3 coils of 0.80 m, 4 turns a coil a tile, a 90 × 45 mm ribbon, about 3.7× real tape for readability; pickets 80 × 60 mm × 1.50 m, two a tile; the lead's ruling of 22 Dec) | ≤ 1,500 / ≤ 600 (the cut tile: a gap with knotted ends) | 0 | `gunmetal.0` through `wall_tone` (galvanised steel; the T-wall already uses it as a tone) | cut, not blown: a 1.50 m bare gap, each cut end sprung back against its picket with a loose loop at the gap's edge (an estimate: no photo shows the ends), both pickets upright; no dust, and a hit draws nothing of the wire's (GH-3002) |
| Compound wall `=` | **ships** (3,087 tris, LOD1 310) | masonry or block 2-2.5 m (est.) | as shipped | as shipped | 3 (exempt) | Marj (Gaza coastal): grey block `karst.1` (ΔE 4.9); Sur hills: stone `limestone.*`; Rujm Sawda: basalt `karst.4` | wall fails **away** from the charge; whole blocks land a few to tens of metres off (sourced, §7.3); 6 chunks a tile already (`PER_TILE_WALL_CHUNKS`) |
| T-wall `T` | **ships** (840 tris, 0 textures) | about 3.6 m tall, 1.5 m wide panels (est.) | as shipped | as shipped | 0 | `gunmetal.0` tone (shipped) | slab does not shatter: it is mostly whole in the broken mesh, which stands at once (no falling motion is animated); 8-15 lumps come from the break with one short puff at the foot; a heavy hit knocks 6-10 lumps off, mostly the far face (GH-3002, estimates) |
| HESCO `H` | **ships** (4,352 tris, 3 textures) | as shipped | as shipped | as shipped | 3 (exempt) | as shipped | burst bags spill soil (`dust.*`): a soil fan and 4-8 stones when it falls, a soil spurt when hit; no lumps of bag (GH-3002, estimates) |
| Sandbags `g` `q` | **ships** | as shipped | as shipped | as shipped | 0 | as shipped | bags slump: a sand puff and a few bag scraps, no lumps (GH-3002, estimates) |
| Jersey barrier `j` | **ships as a prop** (101 tris, prop cap 120) | about 0.8 m tall, 3 m long concrete (est.) | 3.0 × 0.6 × 0.8, reuse the prop | 101 / ≤ 200 (cracked, shifted) | 0 | concrete new `karst.1`, weathered `karst.2` | cracks and shifts; blade pushes it aside; 4-6 lumps from a heavy hit, 6-8 when it breaks (GH-3002, estimates) |
| Earth berm `B` (new) | **new** | 1.5-2 m high, 3-4 m base, pushed soil (est.) | 3.0 × 3.0 × 1.6, a trapezoid run | ≤ 400 / ≤ 200 (pushed flat) | 0 | soil by theme: terra rossa `terracotta.1` (Sur hills), loess or `dust.*` (Marj, Negev), basalt soil `mud.1` (Golan; theme-only) | a blade cut is a notch, not an explosion; a charge throws soil, and dust stays thinner than smoke (rule 6); 8-12 small clods close by when it breaks (GH-3002, estimates) |
| Rubble barricade `u` (new) | **new** | 1-1.5 m of broken concrete, cars, drums (est.) | 3.0 × 2.0 × 1.2 | ≤ 1,200 / ≤ 400 | 0 | concrete `karst.1`/`karst.2`, rust `terracotta.2` (rebar) | scatters; reuse the collapse debris path |

**New-art total:** 3 new idle meshes and 3 wrecks (wire, berm, rubble barricade); one promotion from
prop to structure with a new wreck (Jersey); one optional fence LOD1. No new textures, no Meshy call
proposed, and no new palette key. The lead approves these numbers before any render (house rule).

**Cost to watch:**
- `pnpm perf:census` gates draw calls. Each new per-tile type adds one instanced set per chunk, per
  damage state, in the colour, shadow and AO passes, so the empty-scene call count will move and need
  re-pinning in `CENSUS_BUDGET`.
- Triangles are measured with `tools/src/map_triangles.ts` against the +0.5 ms bar on 48×48 `milh_flats`
  (`docs/agent-notes/maps-and-terrain-design.md:611`). A 48-tile fence line at 19,616 a tile is 940k
  triangles: that is the reason for the LOD1.
- Thin geometry (wire) aliases at play zoom. The look-dev should be judged at zoom 1, 1280×720, before
  the mesh ships (`rts-art-direction`).

---

## 6. Open questions for the lead

| # | Question | Proposed answer |
|---|---|---|
| Q1 | Concertina wire before the cost (§2.2) lands: ship it as a **cheap wall** that infantry cannot cross until it is cut, or wait for the cost? | Ship it as a cheap wall now (`blocks: all`, 40 hp, cut fast by charge or blade), and switch it to `wheeled` plus `foot_cost` 30 when §2.2 lands. That switch moves the golden on any map that authors wire, and is said so then. |
| Q2 | Should `barrier.resist` exist at all, or should damage stay per weapon class only? | Yes: without it a berm dies to the same HE round as a fence. |
| Q3 | GH-66's "partial sight" for a rubble barricade: is it wanted? | No. Sight stays binary per type (`low_profile`), and a rubble barricade passes sight with concealment. A third sight state would touch `losRay`, which every fight reads. |
| Q4 | Should the D9 be able to fill the anti-tank ditch `d`? | Not in this work. It would turn `d` from terrain into a structure on 8 maps and move their hashes. |
| Q5 | Do the existing types change behaviour? (`wall` is "Compound Wall", `blocks: all`.) | No. Existing types keep `blocks: all` and no cost, so no shipped map moves. |
| Q6 | The player's breach order: `demolish` relabelled as "breach" in the dock, or a separate verb (GH-7)? | Relabel `demolish` for barriers, and leave GH-7 for a true breach verb with an entry. |
| Q7 | `MAX_SITES` is 8. Raise it for 1×1 barrier works, or let one site row carry a run? | One site row per run, so a 20-tile wire line is one site. It is a larger change, but it does not grow the hash's site block. |
| Q8 | Should a wheeled barrier be refused when it would seal the **vehicle** map? | Yes, for player works (it is cheap to check with the existing flood on the vehicle mask). No, for authored maps. |
| Q9 | Structure-cap pressure: refuse maps over 200 authored structures, as proposed in §1.2? | Yes. The alternative, raising `MAX_STRUCTURES`, grows every structure column. |
| Q10 | Art: approve the triangle and size numbers in §5, including a fence LOD1? | (the lead's call) |

---

## 7. Proposed slices, once the lead rules

1. **S1, R4.** `barrier` schema block with `blocks` and `resist`; the `barrierWheel` column, its fold
   behind `barrierLive`, its snapshot row, and the vehicle-domain switch. The Jersey barrier is promoted
   to a structure. The golden does not move (shown); falsifications as in §4.
2. **S2, R6 then R2.** Art for wire, the berm and the rubble barricade, plus the fence LOD1, from the
   numbers the lead approves in §5. Each ships with its map symbol and catalogue entry.
3. **S3, R4 + R1.** GH-73 first half: `buildable` entries, the line drag, and `seals_ok`.
4. **S4, R4.** Per-tile foot cost: the column, `FlowField` cost and repair, the matched slowdown, and
   the mirror route test. sim-guard review, plus a perf reading.
5. **S5, R3.** Maps and missions that use them (the Marj perimeter for GH-65 first).
