# Player-sited fortification: wire, sandbags, berms and barriers (GH-2795, part of GH-73)

**Status:** design only (R0). No code, data, tuning or art change comes with this note. The build that follows is R4 (sim).
It needs sim-guard, the lead's `sim-guard:approved`, and `pnpm test:determinism`, with any golden move in the same commit and
its reason stated.

**Written against:** `dev` at 4e2af4fed. Line numbers are as of that commit.

**Builds on:**
- the field works as built (GH-277, `docs/superpowers/specs/2026-09-29-field-works-design.md`);
- the barrier design (GH-66, `docs/design/barriers.md`). The lead answered its ten questions on 28 Nov, accepting every
  recommendation, and its first slice S1 shipped as PR 1887;
- the lead's boundary of 24 Aug on GH-73: field fortification only, with no build radius, no power, no sell and no
  structure that produces anything.

**Domain skills read:**
- `vehicle-movement`, for who a berm or a Jersey barrier stops (§2.4);
- `infantry-movement`, for crossing wire and climbing a berm (§2.4);
- `levant-terrain`, for where each barrier belongs and its colour (§6).

**This is not a second system.** Every piece below extends something that ships:
- the `construct` command;
- the site table;
- staking and `stepConstruction`;
- the dock's arm-and-click flow;
- the `barrier` block;
- the `barrierWheel` column;
- the collapse splice.

Three concepts are new:
- a **run**: one site row that lays a straight line of per-tile works;
- an **anchor seal rule** for player works;
- the per-tile foot cost, already designed by GH-66 as S4.

---

## 0. Where GH-73 stands today

GH-73's acceptance list was written in August, before the field works and before GH-66 S1. Re-read against `dev`:

**Per-tile movement cost in `FlowField`, with a test that a wired approach is slower and reroutes.**
- **Holds today?** No.
- **Today:** the only cost term in the field is the climb: `COST_ORTH`/`COST_DIAG`, plus `UPHILL_PER_LEVEL` per level climbed
  (`flowfield.ts:154`, `:193`, `:355`).
- **The ditch and the marsh are not costs.** `d` and `~` ride the vehicle wall mask (`blocked | boulder`). A foot unit crosses
  them at full speed, and a field work on them is refused `no_footing`.
- **Plan:** GH-66 §2.2 designs the cost and the matched slowdown, which the lead approved as GH-66 S4. It is build slice B5
  below.

**A `build` command through the command queue, carrying type and placement.**
- **Holds today?** Yes, for one footprint.
- **Today:** `construct {ids, structType, x, y}` (`sim.ts:1344`), and the priced `raiseWorks {side, works, x, y, ids}`
  (`sim.ts:1355`), which the runtime turns into `requestConstruct` (`mission.ts:2155`, `:2447`). `cleanCommand` rebuilds
  `raiseWorks` field by field and refuses a raw `construct` on the wire (`packages/net/src/protocol.ts:318-330`).
- **Missing:** a run, which needs a direction and a length.

**Line placement UI with a ghost preview and invalid-tile feedback, reusing the arming flow.**
- **Holds today?** Half.
- **Today:** arming ships (`pressWorks` → `setArmed` → `onArm`, `ui/production.ts:615`, `:705`, `:713`). So does a
  one-footprint ghost pad, coloured valid or invalid, with a refusal tooltip:
  - `updateWorks` (`main.ts:5474-5520`);
  - `worksPreview` (`ui/works-model.ts:65-72`);
  - `PlacementPreview` (`render/src/api.ts:266`).
- **Missing:** the drag. Left-drag is box select only (`main.ts:5415-5423`).

**Engineers construct on site; the build is interruptible and partial work is destructible.**
- **Holds today?** Yes, for one footprint.
- **Today:** `tryStake` (`sim.ts:4223`) blocks the footprint at stake, as a structure at 10% HP (`STAKE_HP_FRAC`).
  `stepConstruction` (`sim.ts:4275`) adds progress only from builders that are alive, on the surface, within 2 tiles, not
  moving and not pinned, at most `MAX_BUILDERS` (2) of them. A half-built work is a structure and can be shot down.
- **Missing:** the per-tile progression a line needs.

**At least five types, priced against the §3 anchors.**
- **Holds today?** No. It is met at B4 (§7).
- **Today:** no barrier type carries a `buildable` block. Three of GH-73's five exist as types with art (`sandbag_wall`,
  `hesco`, `t_wall`). Wire and the berm have no art (GH-66 S2), and the Jersey barrier is staged.
- **Plan:** prices are in §5.

**Placement validation: not on structures, not sealing the map, not inside a no-fire zone.**
- **Holds today?** Partly, for buildings.
- **Today:** `footprintRefusal` (`sim.ts:3895`) refuses `off_map`, `blocked`, `no_footing`, `not_level`, `overlap` and
  `seals_passage`. The seal check is `footprintSeals` (`sim.ts:3951`): foot mask only, local.
- **Missing:** a local seal rule is wrong for lines (§2.3), and no rule reads a protected zone (§4).

**The mission schema declares permitted types; a mission can offer none.**
- **Holds today?** Yes, for works.
- **Today:** `field_works` (`mission.schema.json:308-312`) maps a type id to a count, with a schema maximum of 2. Absent
  means none. 13 of 49 missions use it.
- **Missing:** a tile count for a run type (§4).

**`pnpm balance` stays within the cost-curve band.**
- **Holds today?** n/a.
- It holds by construction until a mission opts in (§7). `pnpm balance` cannot see works, so the playtest is the instrument.

**`pnpm test:determinism` passes; the hash moves in the same commit, with the reason.**
- **Holds today?** n/a: it is a build rule.
- §3 says where the hash moves and where it must not.

So four of GH-73's nine lines hold for 2x2 works. What is left is:
- the run;
- the seal rule;
- the tile allowance;
- the drag;
- the prices;
- the protected-zone refusal;
- the foot cost, which GH-66 already owns.

**The forward camp** (`kdf_forward_camp`, a production work) is a later ruling of the lead (4 Nov) about field works. It is
outside GH-73 and untouched here. Its appended production lines matter to this design only as seal anchors (§2.3).

## 1. GH-66's types: which the player may site

GH-66 is open:
- **S1 shipped:** the `barrier` block, `barrierWheel` and `resist`.
- **S2 is approved and unbuilt:** art for wire, the berm and the rubble barricade, the Jersey barrier's promotion, and the
  fence LOD1.

| Type | Ships? | Player may site? | Needs first |
|---|---|---|---|
| `sandbag_wall` `g` (160 hp, low, cover 2) | yes, with art | **yes, as a run** | `buildable` |
| `hesco` `H` (600 hp, low, cover 3) | yes, with art | **yes, as a run** | `buildable` |
| `t_wall` `T` (900 hp, blocks sight) | yes, with art | **yes, as a run, Foothold only, expensive** (Q1) | `buildable` |
| `sandbag_post` `q` (garrison 1) | yes, with art | **yes, as a single 1x1 work** | `buildable` without `run` (§2.1) |
| Concertina wire `x` | **no** | **yes, as a run** | GH-66 S2 art. It ships as a cheap wall (`blocks: all`) until GH-66 S4 (the lead's GH-66 Q1), then becomes `wheeled` plus `foot_cost` 30. |
| Earth berm `B` | **no** | **yes, as a run, D9 only** (Q6) | GH-66 S2 art. `blocks: wheeled`. |
| Jersey barrier `j` | **staged** (`docs/design/barriers-staged/jersey_barrier.json`) | **yes, as a run** | GH-66 S2: its structure GLB, wreck and `.blend`. `blocks: wheeled`. |
| Rubble barricade `u` | **no** | **no**: militia only, authored | GH-66 S2. The enemy never builds (field works §0, GDD §1 pillar 3), so it is map content. |
| `fence` `f` (perimeter fence) | yes | **no** | nothing: it is authored content, the GH-65 border line. Wire does the player's job. |
| `wall` `=` (compound masonry) | yes | **no** | nothing: a courtyard wall belongs to a building, not to field works. |
| Anti-tank ditch `d`, marsh `~` | terrain, not structures | **no** | The lead's GH-66 Q4: `d` stays terrain. GH-73's "berm or ditch" is one work: a dozer digs the ditch and its spoil is the berm, so the berm stands for both. |

So the first release lets the player lay **sandbag walls, HESCO and T-walls** (the art exists), plus the **sandbag post** as a
single work. Wire, the berm and the Jersey barrier follow as GH-66 S2 lands each one: the type gains `buildable` and missions
list it. No engine work is needed per type.

**One rule is relaxed, rather than twinning the types.** Today `buildable` requires `owner` 0
(`tools/validate_works.mjs:9-14`), which is how a `kdf_*` work stays KDF's when authored. A buildable `hesco` with `owner` 0
would turn every authored HESCO into a KDF structure: five maps carry one, and `g` and `T` are as exposed. That changes
their targeting latch (`stKnown`) and the breach rule's skip of its own side (`sim.ts:8825`).

The ownership a built work needs is already per instance: `tryStake` passes `{ owner: side }` to `addStructure`
(`sim.ts:4245`). So the proposal is:
- rule 1 becomes *"a buildable type is `owner` 0, or `per_tile`"*;
- an authored tile keeps its map owner, usually -1;
- a built tile is owned by its builder.

Twin types (`kdf_hesco` and so on) would each need a new legend symbol, a catalogue entry, a locale string and a mesh
entry pointing at the same GLB, four times over, for no difference in behaviour (Q10).

## 2. The sim: a run, built tile by tile

### 2.1 One site row per run (the lead's GH-66 Q7)

**A run type** carries `buildable.run: true`. That needs `per_tile` and a footprint of [1,1]. `sandbag_post` is `per_tile`
but has no `run`: it stays a single work, priced and counted as one.

**The site table** (`MAX_SITES` 8, `tuning.ts:531`) gains three columns:

| Column | Type | Meaning |
|---|---|---|
| `siteDir` | `Int8Array` | 0 east, 1 south, 2 west, 3 north. Orthogonal only (Q2). |
| `siteLen` | `Uint8Array` | tiles in the run, 1 to `MAX_RUN_TILES` (a new `tuning.ts` constant, proposed 12). Every footprint work is 1. |
| `siteCursor` | `Uint8Array` | the tile being worked now, 0 to `siteLen` - 1 |

**The command.** `construct` and `raiseWorks` gain two optional fields, `dir` and `len`, both absent on a footprint work. A
2x2 order is the order it is today. `cleanCommand` must carry both fields, as CLAUDE.md requires of any new command field,
or a versus room drops them.

**Validation at `applyConstruct`**, in order:
1. `len > 1` needs a run type.
2. Every tile, in run order, passes `footprintRefusal`'s rules at 1x1: off map, blocked, footing, level and overlap. The
   local seal is left out; §2.3 replaces it for a run.
3. The run as a whole passes the anchor seal (§2.3).
4. The ids fit: `structureSlotsFree() >= len - cursor` (§2.5).

**Tile by tile.** Engineers lay wire, fill bags and push a berm along a line; they do not raise it whole. So:
- `tryStake` stakes **the cursor tile only**, as one `addStructure(type, [t], {owner, progress: 0})`, once a builder is
  within `BUILD_RANGE_SQ` of it.
- `stepConstruction` adds progress to that tile's structure, as it does to a 2x2 today.
- At ONE the tile is complete, the cursor advances, and the builders walk on to the next tile.
- At the end of the run, the row is freed.

A finished tile is an ordinary per-tile structure from then on:
- a breach opens one gap;
- the collapse splice handles it;
- `parapetCover` gives cover from behind it;
- the AI's breach rule may cut it (§2.6).

**Why tile by tile, and not the whole run staked at once:**
1. **It reads right.** A half-laid line has a gap at its unfinished end and a squad working at its head.
2. **It keeps each stake to one tile's splice.** A stake is one flip through the existing splice
   (`beginFlips`/`noteFlip`, then `recomputeFields('closed')`), which repairs only the fields a living unit follows.
   Measured (`docs/PERFORMANCE.md`, "L1 and L2"):
   - a 2x2 add in a corner of a 48x48 map, 128 followed fields: 0.26 ms CPU;
   - 307 real collapses on eight shipped 48x48 maps, 60 followed fields each: median 0.57 ms, p95 3.5 to 3.8 ms,
     maximum 14 to 16 ms. That maximum is unexplained there, and B1 re-reads it for a 1x1 stake.

   A 12-tile run is 12 stakes spread over its build time, never 12 in one tick.
3. **It keeps the cancel and the loss exact** (§2.2).

**Unchanged from 2x2 works:**
- Friendlies on the next tile are put out beside it, and an enemy or a civilian on it holds the stake.
- `MAX_BUILDERS` stays 2 a site, so two squads at most double a run's speed. A third squad builds a second run.

**Every site helper becomes run-aware.** Each reads `siteX`/`siteY` plus the type's footprint today, and each must read the
run's tiles instead. B1 lists and tests each one:

| Helper | Today | With runs |
|---|---|---|
| `pendingSiteAt` (`sim.ts:3925-3937`) | skips a site once it has a structure | must still count the run's **unstaked** tiles, or the rest of the run vanishes from the overlap check and the 2x2 seal after the first stake |
| join | `applyConstruct` (`sim.ts:4039-4045`) and the runtime's `liveSiteAt` match type, origin and side | must also match `dir` and `len`; otherwise a second run from the same origin silently joins the first, uncharged |
| `siteDistSq`, `onPad`, `siteApproachTile` | the footprint | the cursor tile |
| `stepWorks` (`mission.ts`), the `structureComplete` branch | settles the charge on the first `structureComplete` | must settle only at run end |
| `stepWorks`, the `structureDestroyed` branch | deletes an unfinished work's charge (`if (!w.done) this.sitesOf(side).delete(w.site)`) | must keep a run's charge until `runEnded`, or the wreck branch deletes it first and the unstaked tiles are never refunded |
| the runtime's `unstakedWorksAt`, `worksAt` (`mission.ts:2466-2505`) | the footprint and one structure a site | the run's unstaked tiles, and a run's tiles mapped back to its site |

New events carry the run's state:
- `constructTileComplete {site, structure, cursor}` replaces `structureComplete` for a run tile;
- `runEnded {site, cursor, len, reason: 'complete' | 'cancelled' | 'wrecked' | 'sealed'}` is what the runtime refunds on.

**`MAX_SITES` stays 8.** A run holds one row however long it is, which is why the lead chose a row per run (GH-66 Q7). That
choice was argued as "does not grow the hash's site block"; this design does add three columns to it, folded only while a
run is live (§3). The schema text's "8 sites = 4 types × 2" no longer holds once runs share the rows. `no_site_slot`, a
refusal already in the code, becomes reachable and needs its tooltip (B2).

### 2.2 The lifecycle, per tile

| State | Trigger | Sim effect |
|---|---|---|
| run queued | `construct` accepted | a site row with `dir`, `len` and cursor 0. Nothing is blocked; the pad shows the whole run. |
| tile staked | a builder within 2 tiles of the cursor tile | `addStructure` at progress 0 and 10% HP: one flip, one splice |
| tile building | each tick a builder is in range, alive, still, not pinned and on the surface | `stProgress += buildStep × constructRate`, today's step |
| tile complete | `stProgress === ONE` | `constructTileComplete`; the cursor advances; the builders' goal moves to the next tile's approach |
| run complete | the cursor reaches `len` | `runEnded complete`; the row is freed |
| tile wrecked mid-build | the cursor tile's `stHp <= 0` | `destroyStructure` as today. **The run ends there** (`runEnded wrecked`): the row is freed, and the runtime refunds every tile not yet staked (Q4). |
| run cancelled | `cancelConstruct` | The staked, unfinished cursor tile is removed with `removeStructure`, and its unbuilt fraction is refunded, as today. Unstaked tiles refund in full. Finished tiles stand: no sell (24 Aug). `runEnded cancelled`. |

### 2.3 The seal: anchors, not neighbours

`footprintSeals` asks a local question: does this footprint split the open ground beside it? That is right for a 2x2
building (field works Q5) and wrong for a line. A wire run from one house wall to the next splits the street, and refusing
it refuses the point of wire.

Earlier decisions on this:
- **The field works design**, §1 rule 4, said barriers "opt out per type".
- **GH-66 §1.1** proposed `seals_ok` (approved as part of GH-66 S3).
- **The lead's GH-66 Q8:** a player work that seals the **vehicle** map is refused.
- **This issue** asks for "refusal to seal the map".

A pure opt-out on foot is not safe. A ring of T-walls has `resist` small_arms 0 (§5), so an enemy rifle squad stuck at it can
never cut it, and the mission stalls. **This design therefore replaces `seals_ok` with the anchor seal, on both masks
(Q5).** It is an amendment to an approved GH-66 S3 item, and it supersedes GH-66 S3's seal line.

**The anchor seal.** A player run is refused if it would disconnect two anchors that are connected now. The check runs:
- on the foot mask, for a `blocks: all` type;
- on the vehicle mask, for every barrier, since every barrier stops vehicles.

**The anchors** are, from the mission:
- `player_start`;
- every `waves[].from` marker;
- `supply_entry`;
- each objective zone's centre tile;
- each production line's exit.

In a versus room they are both camps, and the flags where there are any.

**How the sim learns them.**
- **At load:** the runtime registers them once with `Sim.setSealAnchors(tiles)`.
- **Mid-mission:** the production lines and `appendedAnchors` are `MissionRuntime` state (`mission.ts:1221`, `:1230`), not the
  sim's. So when a forward camp appends a line (`appendLine`), the runtime also calls a new `Sim.addSealAnchor(tile)`. On
  restore it replays the same calls from its restored lines.
- **Snapping:** an anchor on a tile that is blocked in a mask (an objective zone centred on a building) is snapped once, at
  registration, to the nearest open tile of that mask by the existing `snapOpenTile` rule. One with no open tile is skipped
  and counted.
- **The hash:** the sim folds the anchor list into `hash()` as one digest word behind `runLive`. A harness or peer that
  registers different anchors then diverges loudly instead of silently.

**The test.**
1. Label the anchors' components on the current mask: one flood per component still unlabelled, at most a few floods.
2. Label them again with the candidate run and every live run's unstaked tiles counted as blocked.
3. Refuse (`seals_passage`) if two anchors that shared a component no longer do.

| | |
|---|---|
| **Cost** | Two labellings per mask of at most 2,304 tiles (48x48) or 6,400 (80x80), on the preallocated `sealQueue` and `sealStamp`; no allocation. They run at `applyConstruct` and again at each stake, because a second run can close the last road after the first was accepted. A stake refused this way ends the run (`runEnded sealed`) and refunds its unstaked tiles. B1 measures the cost at 80x80. |
| **Allows** | Closing a street, walling a compound, a sandbag ring round a mortar pit: anything that leaves every anchor joined. |
| **Refuses** | The last route between anchors. A closed ring round `player_start`, a camp exit or an objective zone is refused. **A laager needs a gap**, as a real laager or FOB has its entrance. |
| **Authored maps** | Not checked (the lead's GH-66 Q8). |
| **2x2 works** | Keep the local foot rule. Once a run is live (`runLive`) they also take the vehicle anchor check, so a 2x2 dropped into the last gap of a berm line cannot close the vehicle map (GH-66 Q8). Before any run, nothing changes for them. |
| **Protected zones** | Any player work, run, post or 2x2, with a tile inside a `roe.flagged_zones` zone (a clinic, a hall, a school), is refused `protected_zone` by the runtime's `worksReason`, from mission data both peers hold. This is GH-73's "not inside a no-fire zone". It applies to 2x2 works only from the build that lands it (B3), and no shipped playtest plan places a work in a flagged zone. B3 checks that claim. |

**Wire after GH-66 S4** becomes `wheeled` plus `foot_cost`. It then never seals foot ground and is checked on the vehicle
mask alone, like the berm.

### 2.4 What each type stops, and the realism behind it

**Sandbag wall**
- Foot: stopped. Wheels and tracks: stopped.
- Sight: passes, with a concealment step; cover 2.
- Built by engineers or the D9.
- Real infantry climb a 1 m bag wall. The game keeps the shipped `blocks: all` (GH-66 Q5: existing types unchanged).

**HESCO**
- Foot: stopped. Wheels and tracks: stopped.
- Sight: passes; cover 3.
- Built by engineers or the D9, which works at rate 1.5.
- Real HESCO is filled by a loader; the D9's `construct_rate` 1.5 stands for that.

**T-wall**
- Foot: stopped. Wheels and tracks: stopped.
- Sight: **blocked**.
- Built by engineers or the D9.
- A 3.6 m slab needs a crane. The game prices the crane into time and cost (§5).

**Wire (v1)**
- Foot: stopped (a cheap wall). Wheels and tracks: stopped.
- Sight: passes, with a concealment step; cover 0.
- Built by engineers.
- `infantry-movement`: real men cross concertina slowly, under fire, or cut it. v1 cannot slow anyone, so it stops them
  (GH-66 Q1).
- After S4 it costs `foot_cost` 30, about a quarter of walking speed, matched in both the route and the speed.

**Berm**
- Foot: climbs (after S4, at `foot_cost` 10). Wheels and tracks: stopped.
- Sight: passes; cover 2.
- Built by the D9 only (Q6).
- `vehicle-movement`: a real MBT can cross a low berm slowly, belly exposed, and a wheeled vehicle cannot. In the game the
  `wheeled` mask means wheels and tracks alike (`mobility.wheeled`), a simplification ruled in GH-66 §2.1 and not reopened
  here.

**Jersey barrier**
- Foot: climbs. Wheels and tracks: stopped.
- Sight: passes; cover 2.
- Built by engineers or the D9.
- A real tank can shove one aside; in the game the blade or a charge removes it (GH-66 §2.4).

### 2.5 Structure ids: the budget a line spends

Ids are never reused (R0.10), and `MAX_STRUCTURES` is 256 (`sim.ts:1690`). Every tile of a run spends one id, and so does
every staked-then-cancelled tile. The Foothold maps already spend many.

These counts are map structures from `parseMap` plus the mission's own `structures`, taken with a throwaway script on dev at
4e2af4fed:

| Mission | Map structures | Mission structures | Ids left for works |
|---|---|---|---|
| `beit_sahwan_2_foothold` | 177 | 1 | 78 |
| `deir_amun_2_foothold` | 136 | 1 | 119 |
| `khan_rafid_2_foothold` | 106 | 2 | 148 |
| `umm_zeitoun_2_buildup` | 104 | 1 | 151 |
| `mina_sahil_1_buildup` | 76 | 9 | 171 |
| `wadi_halam_2_laager` | 62 | 1 | 193 |
| `jurf_nadi_2_foothold` | 51 | 3 | 202 |
| `ein_qasab_2_foothold` | 22 | 0 | 234 |
| `tel_marum_2_foothold` | 11 | 1 | 244 |
| `qarn_hadid_2_foothold` | 8 | 4 | 244 |

**The guarantee is the refusal, not a margin.** A cancel gives the count back (`returnWorks(…, true)`, `mission.ts:2526-2535`),
so a player who stakes and cancels can burn ids without limit, and no fixed margin bounds that. What holds is GH-1798's
`no_structure_slot` refusal (`applyConstruct`, `sim.ts:4054`). With runs, `structureSlotsFree` holds an id for every
**unstaked tile** of every live run (`siteLen - siteCursor`), not one per site. A run that no longer fits is refused and
refunded, and nothing throws.

**`validate:data` (B3) sizes the offer.** It refuses a mission whose map structures, plus mission structures, plus every run
allowance, plus every footprint allowance, exceed 240. That way a player who spends the whole allowance never meets the
refusal. The lead's per-map ceiling of 200 authored structures (GH-66 Q9) is not built yet, and lands in B3 with this check.

### 2.6 How the enemy answers a line

The AI's breach rule (`selectBreachTarget`, `sim.ts:8757`; `BREACH_*` in `structures.ts`) already cuts a structure that is:
- within 2.5 tiles;
- not garrisonable;
- below `PROTECTED_ROE`;
- not of the unit's own side.

It cuts when the flow field says going round costs more than `BREACH_DETOUR_SLACK` (10 tiles), or when the unit is stuck. So
a player sandbag line that forces a long walk is cut, and a short one is walked round. That is the real choice an attacker
faces at an obstacle.

Three barrier gaps become reachable here. B1 or B6 closes each (`sim-and-orders.md`, "Barriers (GH-66 S1)", known gaps):

1. **Fire choice ignores `resist`.** The breach fire loop and the two structure-target filters test
   `STRUCT_DAMAGE[w.cls] === 0`, not the type's `resist`. Once HESCO's `resist` is authored (small_arms 0), a rifle squad
   stuck at it would fire zero-damage rounds for ever. B1 tests the product of the two.
2. **A mid-mission stake can make a snapshot unrestorable.** The first wheeled barrier staked mid-mission does it on a fresh
   target (`hasBoulders` differs), and a berm or a Jersey barrier is exactly such a stake.
   - B1's fix: the restore path splits the vehicle mask itself when the snapshot says split.
   - It must not call `splitVehicleMask` as it is. Mid-mission that function also moves living vehicles onto vehicle
     fields, and on restore the fields come from the snapshot, so it needs a split without that step.
3. **The AI breach scan cannot see a wheeled barrier** (it reads `blocked`). The anchor seal guarantees a vehicle route, so no
   AI vehicle is stranded, but a long berm can impose a detour the AI never cuts. B6 makes the scan read `barrierWheel` for
   vehicle-domain units only.

Owned barriers become fire targets once seen (`stKnown`, field works §1), as a fallback when no unit target is in reach.

## 3. Determinism and the hash

Everything below is integer or Q16.16, and no randomness is added. The only writers are the `construct` and
`cancelConstruct` commands (invariant 4), and the 20 Hz tick is untouched.

| State | Folded? | Gate |
|---|---|---|
| `siteDir`, `siteLen`, `siteCursor` | yes, inside the site-table fold | `runLive`, a new flag set by the first accepted `construct` of a run type, at any length. A berm laid as twelve one-tile runs must turn on the 2x2 vehicle check and the anchor fold as surely as one twelve-tile run. It needs its own snapshot row. The site fold is nested inside the field-works fold (`fwLive`, around `sim.ts:14847`), so the gate is only observable in a world with `fwLive` set. |
| the anchor digest | one word | `runLive` |
| `barrierWheel`, `barrierLive` | as shipped (S1) | as shipped |
| `footCost` (GH-66 S4, slice B5) | yes | `barrierLive`, as GH-66 §4 says |

**What B1 must keep still.** No mission lists a run type until B3, and every test that builds a run authors its own mission.
So these do not move:
- the golden HASHES in `determinism.test.ts`;
- `pnpm balance`;
- `pnpm playtest`, which prints the same as the dev base.

**What B1 moves, and says so:**
- **The snapshot schema digest.** New rows (the three site columns and `runLive`) move the snapshot witness's byte pin, as
  S1's two rows did. B1 records the pin read with the rows cut, as S1 did.
- **The runtime snapshot schema**, for the charge's `len` and `cursor`.
- **`MAX_RUN_TILES`**, a new `tuning.ts` export, which moves the sim-epoch fingerprint.
- **The epoch.** If dev's epoch was already raised in this promotion cycle it stays; otherwise it is bumped. Either way the
  old-mission-save fixtures are re-made and must read the same `hashAtSave` and `after`, as at epoch 4.
- **The `exitTile` gap fix** (S1 gap 4: a vehicle put out of a camp onto a tile vehicles cannot use). It would move a vehicle's
  exit on shipped maps with boulders or ditches. It is gated behind `barrierLive`, so B1 changes no shipped world, and the
  boulder case stays a separate decision.

**What moves deliberately later:**
- **B3**, where `resist` is authored on `hesco`, `sandbag_wall` and `t_wall`. Any golden or versus world that fires at those
  types moves (§5).
- **B5** (the foot cost), for worlds that author a costed barrier.

Each of those commits names the worlds it moves.

**The falsifications** the build must show, each red then restored, recorded in the commit messages:
- Stake all tiles at once instead of the cursor tile: a test that a half-built run has a gap at its unfinished end goes red.
- Skip the anchor check: a run that closes the last road between two anchors is accepted.
- Drop the vehicle mask from the anchor check: a berm that seals the vehicle map is accepted.
- Leave 2x2 works out of the vehicle check under `runLive`: an outpost in a berm line's last gap is accepted.
- Count 1 instead of `len - cursor` in `structureSlotsFree`: a run that cannot fit is accepted, and its tail waits unstaked
  for ever. The `sim.ts:4232` backstop returns -1 and does not throw. The test asserts the run is refused.
- Keep `pendingSiteAt` skipping staked runs: a second run across the first run's unstaked tiles is accepted.
- Drop `siteCursor` from the fold: two worlds that differ only in a run's cursor hash the same. This is a hash test, not a
  snapshot round trip, which encodes the schema rows whatever the hash folds.
- Set `runLive` in the forward-camp world (`FORWARD_LINE_PIN`, `determinism.test.ts:1743`), which has `fwLive` and no run:
  that pin moves. This proves the gate is what
  keeps it still.

## 4. Mission data: the tile allowance

**The field.** `field_works` stays the one per-mission allow list, and a barrier is listed there like any work. Its value
means:
- for a **run type** (`buildable.run`): a number of **tiles**, at most 48;
- for every other buildable type, the 1x1 sandbag post included: a **count** of works, at most 2, as today.

The schema maximum goes from 2 to 48. The per-kind limit moves to `tools/validate_works.mjs`, which already reads the
catalogue. Absent means none, and a mission can offer none. Clearance missions should not offer barriers at all (GH-73's own
scope note).

```jsonc
"field_works": { "kdf_outpost": 1, "sandbag_wall": 24, "hesco": 12 }
```

**Who offers barriers (Q8).** GDD §4 describes Foothold as "establish the FOB under harassment. Engineering…". There are nine
Foothold missions:
- **Seven field `demo_squad` and already list `field_works`, and opt in:**
  - `beit_sahwan_2_foothold`
  - `deir_amun_2_foothold`
  - `ein_qasab_2_foothold`
  - `jurf_nadi_2_foothold`
  - `khan_rafid_2_foothold`
  - `qarn_hadid_2_foothold`
  - `tel_marum_2_foothold`
- **`bir_tarsha_2_foothold` and `qasr_liwan_2_foothold`** have no `field_works` and no `construct` carrier. They stay out
  unless the lead also wants a carrier loaned there (Q8).
- **`wadi_halam_2_laager`**, a defensive laager, opts in too.

**No Foothold force fields a D9.** A berm can only be offered where the force has one. `validate_works` gains that rule: a
`blade_only` type needs a unit with `demolition_method: "blade"` in the force. As with today's carrier rule, it is a warning
rather than a failure in a mission with `resources`, where production could field a D9 later.

**The runtime.** `MissionRuntime` charges a run at request (`len × price`), as `requestConstruct` charges a work today, and
takes `len` from the offer's `left`. It refunds on `constructRefused` (the whole run) and on `runEnded`:
- **cancelled:** the unstaked tiles in full, plus the staked tile's unbuilt fraction;
- **wrecked or sealed:** the unstaked tiles.

Each charge also returns its unrefunded count to `left`.

## 5. Prices and times, against the §3 anchors

**The anchors** (GDD §3):
- Foothold income is about 120 a minute with the corridor intact.
- A Foothold grants 400 to 600 at the start, about 1,240 over 7 minutes (field works §9).
- An `inf_squad` costs 292, a 2x2 work 200 to 400, a Lavi 906.

A line must be a choice against a squad or a work, never a build order.

**Time is compressed for play,** as it is for field works: a real outpost takes days, the game's 30 s. GH-73 asks for
"seconds to a minute".

**All figures are estimates (E),** for the build to measure (§7):
- prices are per tile (3 m);
- times are per tile for one engineer squad (`constructRate` 1);
- the D9 works at 1.5.

| Type | Logistics per tile | Seconds per tile | 12 tiles (36 m) cost | 12 tiles, one builder | 12 tiles, two builders | Read |
|---|---|---|---|---|---|---|
| Wire | 10 | 4 | 120 | 48 s | 24 s | the cheap, fast one: 0.4 of a squad |
| Sandbag wall | 15 | 6 | 180 | 72 s | 36 s | 16 tiles cost about a medic station (250) |
| Jersey barrier | 20 | 5 | 240 | 60 s | 30 s | cheap and fast; roads only by sense, not by rule |
| Earth berm | 25 | 8 (5.3 with a D9) | 300 | 64 s (one D9) | 32 s (two D9s) | D9 only; an outpost's price |
| HESCO | 30 | 10 | 360 | 120 s | 60 s | an outpost (350), or 1.2 squads |
| T-wall | 60 | 15 | 720 | 180 s | 90 s | the expensive, slow one: most of a Foothold's income |
| Sandbag post (one work) | 60 | 15 | (n/a) | (n/a) | (n/a) | one fighting position |

**The sanity check.** GDD §3's rule is that banking more than 30% unspent at a win means income is too high. A Foothold player
who spends 360 on 12 tiles of HESCO, or 480 on 24 tiles of sandbags and 12 of wire, has put about a third of the mission's
logistics into ground and not men. The tile allowance and the price both cap it.

**B3 measures the prices** with a playtest plan that builds a line in each opted-in Foothold, and with the passive and
sensible ladder's time-in-band. `pnpm balance` cannot see works.

**HP per tile.** Existing types keep theirs. Wire is 40, the berm 800 and the Jersey barrier 300, as GH-66 §2.5 approved.

**`resist` for the existing types** is authored in B3, from GH-66 §2.5:
- HESCO: small_arms 0, hmg 0, he 0.5;
- sandbags: small_arms 0;
- T-wall: small_arms 0, hmg 0.

Those three types are also the versus flag set-up kit (`SETUP_KIT`: hesco, sandbag_post, t_wall) and stand on 11 authored
maps, so B3 moves flag rooms and those maps. It runs `pnpm versus:probe` and `pnpm s4:gate` on unseen seeds, and says what
moved.

## 6. App and renderer

**The line drag, inside the existing arming flow.** A barrier is armed from the dock (`pressWorks`, unchanged). While a run
type is armed:
- **Left press and drag** draws the run from the pressed tile along the dominant axis, snapped orthogonal and clamped to
  `MAX_RUN_TILES` and to the type's `left`. Box select is suspended while armed, as a click is today.
- **Release** sends one `raiseWorks` with `dir` and `len`. A plain click is a run of 1.
- **Shift** keeps the work armed for the next run, and right-click disarms, both as today.
- **An invalid tile** clips the run to its longest valid prefix from the pressed tile. The clipped tail draws red, with its
  refusal in the tooltip (`works.refuse.<why>`).
- **A seal refusal** marks the whole run red and names the kind of anchor it would cut off ("would close the last route to
  the supply road"). It never names an enemy marker the player cannot see.
- **New refusals** need tooltip strings: `protected_zone`, and the now-reachable `no_site_slot`.

**The ghost.** `PlacementPreview` gains an optional `tiles?: { x; y; valid }[]`. The renderer already draws the pad grid tile
by tile (`padGridLines`, `ThreeRenderer.ts:17217-17229`), so a run is a 1xN pad coloured per tile. The tooltip shows tiles,
total price, and build time with the selected builders.

**Under construction, without a construction mesh.** A per-tile type that has a construction GLB stops drawing instanced
(`drawsInstanced`, `ThreeRenderer.ts:10392`). The 172 wall tiles of one measurement drew 744 calls as clones. Instancing them (GH-974) cut a scene's
calls from 1,106 to 386, but recovered only about 0.3 ms, because the walls' cost is triangles
(`maps-and-terrain-design.md:490-495`). The reason to stay instanced is the draw-call census (`pnpm perf:census`), not
frame time. So run types get **no** construction mesh:
- an unfinished tile draws its finished mesh through the instanced path, its instance matrix scaled in height by `stProgress`
  (a presentation read, invariant 4);
- the unstaked rest of the run shows as the pad;
- there is no new draw call and no material clone.

**The run yaw.** It is computed once, when a tile's mesh is created (`ThreeRenderer.ts:12700-12710`). Built tile by tile, the
first tile of a north-south run has no neighbour yet and would face east-west for good. B2 re-yaws a per-tile structure's
orthogonal neighbours when a tile is added. That is a presentation read of `structureOfTile`.

**Already there:**
- the builders' `work` clip;
- the works card (`worksCardModel`), which gains "tiles built / tiles" and the refund;
- `PER_TILE_FACING`, which already has `sandbag_wall`, `hesco` and `t_wall` as `run`.

On a barrier, the `demolish` button reads "Breach" (the lead's GH-66 Q6).

**Look (`levant-terrain`).** Colours come from the GH-66 §5 approved keys, with no new key:
- the berm's soil by theme: terra rossa `terracotta.1` on the Sur hills, loess `dust.*` on the Marj and Negev maps, `mud.1`
  on basalt maps;
- wire: `gunmetal.0`;
- the Jersey barrier: concrete `karst.1` new, `karst.2` weathered.

A berm is a pushed-soil ridge beside a road or across a wadi floor, not a stone wall, and a Jersey barrier belongs on a road.
The game enforces neither; the mission's allowance and briefing do.

## 7. Build slices (R4 where they touch the sim)

**B0 = GH-66 S2** (R6, then R2)
- **What:** art for wire, the berm and the rubble barricade; the Jersey barrier promoted to a structure; the fence LOD1. The
  lead approved the numbers on 28 Nov.
- **Gates:** `validate:meshes`, the art-inspector, Blender.

**B1** (R4)
- **What:**
  - the run columns, `runLive` and its row;
  - `buildable.run`;
  - the cursor stake;
  - the run-aware helpers of §2.1 and the two new events;
  - `structureSlotsFree` per unstaked tile;
  - the anchor seal on both masks, with `setSealAnchors` and `addSealAnchor` (from `appendLine` and on restore), the anchor snap, the anchor digest, and 2x2 works under
    `runLive`;
  - S1 gaps 1, 2 and 4, gap 4 gated;
  - `cleanCommand` carrying `dir` and `len`;
  - `validate_works` rule 1 relaxed for per-tile types;
  - the runtime's run charge and refunds.
- **Gates:**
  - sim-guard and `sim-guard:approved`;
  - `pnpm test:determinism`, with the golden hashes unchanged and shown;
  - the snapshot witness census, with the byte pin's move recorded;
  - the old-save fixtures re-made;
  - the §3 falsifications;
  - perf re-reads of a 1x1 stake (`pnpm perf:recompute`) and of the anchor labelling at 80x80.

**B2** (R1)
- **What:** the line drag, the per-tile ghost, the run card, the height-scaled build, the neighbour re-yaw, the "Breach"
  label, and the locale keys.
- **Gates:** `validate:ui`; one Metal check on an own port.

**B3** (R2 + R3)
- **What:**
  - `buildable` on `sandbag_wall`, `hesco` and `t_wall` (as runs) and on `sandbag_post`, plus their `resist`;
  - the `field_works` maximum of 48 and the per-kind validator;
  - the id sizing check and the 200 ceiling;
  - the protected-zone refusal;
  - **`versusFieldWorks()` leaves per-tile types out**, or the moment these types gain `buildable` every field-works room
    offers `floor(1000 / cost)` of them (66 sandbag tiles a seat), and side 1's offer is in the hash (`mission.ts:1682`);
  - the Foothold missions opt in.
- **Gates:**
  - `validate:data`;
  - `pnpm playtest`, with a plan that builds;
  - `pnpm versus:probe` and `pnpm s4:gate` for `resist`;
  - goldens moved only where `resist` reaches them, and said so.

**B4** (R2)
- **What:** wire, the berm and the Jersey barrier gain `buildable` as B0 lands each one. GH-73's "five types" is met here.
- **Gates:** as B3.

**B5 = GH-66 S4** (R4)
- **What:**
  - `footCost`;
  - the `FlowField` cost, and a repair for "cost changed" flips;
  - the matched slowdown;
  - the mirror route pair;
  - wire switches to `wheeled` plus `foot_cost` 30.
- **Gates:** sim-guard; a perf reading against `PERFORMANCE.md`; the golden moved for worlds that author a costed barrier.

**B6** (R4)
- **What:** the AI breach scan reads `barrierWheel` for vehicle-domain units (§2.6, gap 3).
- **Gates:** sim-guard. It lands before any map authors `j` or `B`.

**B7** (R4)
- **What:** barriers in versus field-works rooms, only if the lead rules yes (Q9).
- **Gates:** `pnpm versus:probe` and `pnpm s4:gate` on unseen seeds.

B1 ships nothing a player sees. B1 + B2 + B3 is the first playable release: sandbags, HESCO and T-walls in the Foothold
missions.

## 8. Inside the 24 Aug boundary

| Refused on GH-73 | In this design |
|---|---|
| A build radius | None. A run goes anywhere a builder can walk, as field works do ("build anywhere", 29 Sep). |
| A power prerequisite or a tech tree | None. A type is offered by the mission's `field_works`, or not at all. |
| Sell | None. A cancel refunds only unbuilt work, and a finished tile stays. |
| A structure that produces anything | None. A barrier produces nothing and has no aura. The forward camp is a separate, later ruling and is not touched here. |
| Mirrored building | The enemy never builds. The rubble barricade is authored militia content. |

## 9. Versus

Barriers are a question only for **field-works rooms**: KDF v KDF annihilation, 1,000 logistics a seat, no income
(`MatchConfig.fieldWorks`, `packages/net/src/config.ts:276-286`; the works-only runtime, `ctx.worksOnly`).

Flag rooms keep their own instant set-up kit (`fortify`; `SETUP_KIT` is 12 HESCO, 4 posts and 2 T-walls). Their placement
path is untouched. B3's `resist` still reaches them (§5).

Three facts decide it:
1. **The offer has no cap.** `versusFieldWorks()` (`packages/app/src/net/match-world.ts:341`) offers each buildable type
   `floor(1000 / cost)`. B3 leaves per-tile types out (§7). If they are let in, a cap of 24 tiles a type a seat is proposed.
2. **The id budget.** Both seats' tiles plus the map's structures must fit 256, or the room's `structure_cap` once GH-1792
   builds it.
3. **Nobody breaches on their own.** Both seats are human-held, so neither side's units breach unprompted (`sim.ts:8764`). A
   T-wall line therefore stalls an annihilation room into a siege unless a player orders the breach. The anchors (both
   camps) stop a seal, not a turtle. Q9.

## 10. Decisions for the lead, one at a time

Each question has a recommendation and a default. The default holds if the lead says nothing.

**Q1. Which types may the player site in the first release?**
- **Recommendation:** sandbag wall and HESCO as runs, and the sandbag post as a single work, now. The T-wall as a run in
  Foothold missions only, priced as the expensive one. Wire, the berm and the Jersey barrier as their GH-66 S2 art lands.
- **Default:** as recommended.

**Q2. What shape is a run?**
- **Recommendation:** straight and orthogonal, up to 12 tiles (36 m); a corner is two runs. A diagonal draws as a staircase of
  per-tile meshes and reads badly at play zoom.
- **Default:** as recommended.

**Q3. Is a run built tile by tile, or staked whole?**
- **Recommendation:** tile by tile. It reads as engineers laying a line, and each stake costs one tile's splice.
- **Default:** tile by tile.

**Q4. What is lost when a line is hit mid-build?** GH-73 says "losing them mid-build should lose the work".
- **Recommendation:** keep the shipped rule.
  - Builders killed or pinned stop the work; the half-built tile keeps its progress for the next squad.
  - Destroying the half-built tile loses that tile's work and ends the run. Finished tiles stand, and unstaked tiles are
    refunded.
- **Default:** as recommended.

**Q5. Which seal rule applies?**
- **Recommendation:** the anchor seal on both the foot and vehicle masks, for every run. 2x2 works also take the vehicle check
  once a run is live.
  - It allows closing streets and walling compounds, and refuses the last route between mission anchors, so a laager needs a
    gap.
  - This amends GH-66's approved `seals_ok` (a foot opt-out). An opt-out lets a T-wall ring that rifles cannot cut stall a
    mission.
- **Default:** as recommended.

**Q6. Who builds a berm?**
- **Recommendation:** the D9 only. Pushing a berm is blade work, and it gives the dozer a job beyond demolition.
  - It needs `buildable.blade_only`, read against the existing `demolition_method: "blade"` (`bladeDemolition`).
  - The berm is offered only where the force fields a D9. No Foothold does today.
- **Default:** D9 only.

**Q7. What are the starting prices and times (§5)?**
- **Recommendation:** adopt the table as B3's starting point, to be measured there:

  | Type | Logistics per tile | Seconds per tile |
  |---|---|---|
  | Wire | 10 | 4 |
  | Sandbags | 15 | 6 |
  | Jersey barrier | 20 | 5 |
  | Berm | 25 | 8 |
  | HESCO | 30 | 10 |
  | T-wall | 60 | 15 |
  | Sandbag post (one work) | 60 | 15 |

- **Default:** the table.

**Q8. Which field and which missions?**
- **Recommendation:** `field_works` stays the single list, with a tile count up to 48 for run types.
  - The seven Foothold missions that already list field works, plus `wadi_halam_2_laager`, opt in with about 24 tiles of
    sandbags and 12 of HESCO each.
  - `bir_tarsha_2_foothold` and `qasr_liwan_2_foothold` stay out: they have no engineers.
  - Build-up later, Clearance never.
- **Default:** as recommended.

**Q9. Barriers in versus field-works rooms?**
- **Recommendation:** not in the first release. B3 keeps per-tile types out of the room's offer. Open them later behind a probe
  (B7), capped at 24 tiles a type a seat.
- **Default:** closed.

**Q10. Built barriers: one type with a per-instance owner, or KDF twin types?**
- **Recommendation:** one type. Relax `validate_works` rule 1 for per-tile types: a built tile is owned by its builder, and an
  authored one keeps its map owner.
- **Default:** one type.

The summary of this note is posted on GH-73 when the PR opens.
