# Field commanders ("Officers"): the build, sliced against today's dev (GH-2796, part of GH-298)

**Status: PLAN ONLY.** Nothing here is built. No code, data, schema, art or test changes with this document (risk
R0). Written 20 Dec 2026 against `origin/dev` `4207babaa` (release v0.139.0). It slices the approved design into
ordered builds of one to five days each, after re-reading every code claim of the design against that tree.

**Sources, all approved.** The design, `docs/superpowers/specs/2026-09-30-field-commanders-design.md` ("the
spec", read in full); the numbers, `docs/campaign/heroes/numbers.md` (G-NUM; the lead accepted all twelve
defaults N-1 to N-12 on 3 Oct, PR 356); the mock, `docs/superpowers/specs/2026-10-04-field-commanders-mock.html`
(G-MOCK; the lead ruled M-1 = B and accepted every other default on 4 Oct, PR 364, with M-8 still marked open);
`docs/campaign/heroes/concepts.md`; `docs/campaign/heroes/names.md` (PR 309). Officers: **Maya Pereg** (infantry,
`officer_infantry`), **Sagi Sharav** (fires, `officer_fires`), **Ronen Heled** (armour, `officer_armour`),
**Dalia Charsit** (engineer, `officer_engineer`).

**Name note.** The spec text was never amended: it still says "Yoav" throughout (title rulings, §2.2, §5.2, §6).
G-NUM's N-11 (accepted 3 Oct) confirmed Sagi. In this plan every "Yoav" of the spec means Sagi. The ids are by
function, so no slice depends on the name except the `name` field (spec R10).

**Labels.** Every number is tagged **measured** (and from what), **proposal**, or **estimate**. Every code claim
cites `path:line` at `4207babaa` and was read for this plan. Day counts are estimates.

**Domain skills consulted:** `infantry-movement` (Maya's command influence, the pinned and rally reading, officer
teams and their clips, every armed walker ships `moveFire`); `vehicle-movement` (Ronen's command tank: it moves as
`mbt_lavi`, smoke-and-bound as bounding overwatch with the bound inside the overwatch's gun range).

---

## 0. In short

- **Most of the design still stands.** The ability set, the numbers and the "one ratio step" rule need no
  change. What changed is the ground under it: the unit-sourced aura **already exists** (GH-709 E1), the sim has
  a **save epoch and a content fingerprint** (GH-1393, GH-2208) that the spec did not know, the roster is now
  written by the sim's `checkEnd`, the Stores sell priced units **for Roar coins**, three of the spec's four
  hotkeys are **taken**, the campaign has **48 missions plus the tutorial** (not 27), and the officers' **art
  already exists, held**.
- **Thirteen slices**, in order (section 3). Six are sim (R4, S2 to S7), each needing `sim-guard` and the lead's
  own `sim-guard:approved` label. One is art (R6), blocked on the lead's numbers. The last (mission adoption and
  the enemy leaders) waits for GH-2176 step 3.
- **The golden hash pins in `determinism.test.ts` never move**, if every officer read and hash fold is gated behind
  one new `officerLive` flag (the `fmLive` / `woundLive` pattern). A new `OFFICER_WORLD_PIN` is added instead.
  **Two other pins do move, once, in S3:** the snapshot format pin (`packages/sim/src/snapshot-witness.test.ts:481`,
  2028762725 today), which hashes every encoded byte and runs under `pnpm test:determinism`, because state rows are
  encoded even when empty; and `SCHEMA_DIGEST` (`packages/sim/src/snapshot.ts:134`), which folds every row's name,
  class and kind, scratch rows included (`:105-120`). Both move with a "Was N" line, proved by cutting the new rows
  (the house method, `snapshot-witness.test.ts:419-480`). **The sim epoch moves once**, in S3, for the same rows;
  that bump is the lead's (D1), and it retires the old-save fixtures (S3).
- **Versus stays closed to officers**, by the mechanism that already holds out eleven units (section 5).

---

## 1. What moved since 30 Sep

Each row is a spec claim, what `dev` holds now, and what it means for the build.

### 1.1 Sim

| spec claim (section) | dev at `4207babaa` | consequence |
|---|---|---|
| Suppression decay, pin and unpin: `tuning.ts:82-84`, `sim.ts:5092-5097` (§0) | Same values, moved: `SUPP_DECAY` 65046, `PIN_AT` 45875, `UNPIN_AT` 29491, `SUPP_CAP` 131072 at `packages/sim/src/tuning.ts:164-167`; the decay at `packages/sim/src/sim.ts:14560` in `stepUpkeep` (`:14556`) | Maths unchanged; line refs all stale. `sim.ts` is 15,045 lines now (measured, `wc -l`). |
| Rout on `pinnedTicks === ROUT_AFTER_TICKS` (200); `>=` is "byte-identical on every shipped path" because only FW's workshop clears `mobilityKilled` on a soft unit (§2.1, Q2) | Rout test at `sim.ts:14580`, still `===`; `ROUT_AFTER_TICKS` 200 at `tuning.ts:299`. **The crew field fix (GH-706) now clears `mobilityKilled` on any ground hull** (`stepFieldFix`, `sim.ts:14486`, the clear at `:14494-14495`), and the technical, jeep, gun truck and moto are `isSoft` (front armour 15, 14, 12, 0 mm, under `SOFT_ARMOR_LIMIT` 30 mm, `tuning.ts:106`; measured from `data/units/*/`) | **The byte-identity claim no longer holds by argument.** A soft hull pinned past 200 ticks while immobile, then field-fixed while still pinned, would rout under `>=` and never under `===`. Fix in the build: one world-wide switch, `officerLive ? pinnedTicks >= threshold(i) : pinnedTicks === ROUT_AFTER_TICKS` (S3). Not a per-unit fallback: a unit whose aura lapses at `pinnedTicks` 250 would then test `=== 200` and never rout. Q2 goes back to the lead (D3). |
| Veterancy +6% accuracy, −8% incoming suppression (§0) | `VET_ACC_BONUS` / `VET_SUPP_BONUS` at `tuning.ts:229,231`, read at `sim.ts:9387` and `:11249` | Unchanged. |
| `call_strike` in the ability enum, read by nothing (§0) | Still in the enum (`data/schemas/unit.schema.json`, `abilities`); no `.ts` under `packages/` and no unit JSON names it (measured, `rg call_strike`) | Unchanged; Sagi makes it live (S6). |
| Strike caller is the first living surface player unit; 250 Intel; scatter `[0, 0.3]` from the caller's stream (§0, §2.2) | Fire support is a **menu of four** since F1 (GH-183): `smoke_screen` 100, `mortar_barrage` 120, `drone_sweep` 150, `air_strike` 250 (`SUPPORT_COST`, `packages/sim/src/mission.ts:898-903`); caller rule in `surfaceCaller` (`mission.ts:2049`); one entry `requestSupport` (`:2065`); `requestStrike` is a wrapper (`:2103`). In the sim, `callStrike` carries a `profile` (`sim.ts:1271`) and draws two values a ROUND, with the scatter from `FIRE_SUPPORT[profile].scatter` and `wideScatter` (`sim.ts:6852-6878`); `STRIKE_SCATTER` 19661 is at `tuning.ts:364` | The spec's `% (9830 + 1)` edit has no single place to go. The scatter is drawn at QUEUE time from the caller's stream (`sim.ts:6858-6875`), so the caller is the observer. **Proposal:** the priority call is a new `FIRE_SUPPORT` profile, appended (air strike with scatter 9830), sent as today's `callStrike` with Sagi as `caller`: no new field on the command or on `PendingStrike`. A new `tuning.ts` export moves the epoch fingerprint (S6). Which kinds a priority call covers is a lead question (D9). |
| Indirect miss lands `SCATTER_BASE + u` (§0, §2.2) | `fireAt` at `sim.ts:9432`; the miss draws angle and radius at `:9460-9461` for every class, not only indirect | Observed fire adds an `INDIRECT_MASK` and side-0 test in front of the radius line; the draw count stays two (S6). |
| Smoke: 3-tile radius, about 9-tile reach, 45 s cooldown (§0) | `SMOKE_RADIUS` 3, `SMOKE_BLOCKS_AT` 320, `SMOKE_COOLDOWN` 900 ticks, `SMOKE_RANGE_SQ` at `tuning.ts:340-350` | Unchanged. Smoke-and-bound stays app-side (S10). |
| `selectTarget` scans every entity; key `(hurts, distance)` (§0, §2.3) | `selectTarget` at `sim.ts:8586`: an ordered focus first (GH-420), then the scan with an anti-armour rank (GH-2750, 18 Dec) and a civilian fallback (GH-1438 E6) | Fire distribution's key becomes `(focus, hurts, armourPreferred, !taken, rank)` (the lead, 22 Dec): an ordered target always wins, as a player order must. S4. |
| Detection + `selectTarget` are 85–95% of tick cost; `stepCombat` 0.45 ms at 300 (§0, §2.3) | Detection reads targets from a bucket grid, byte-identical to the pair scan (GH-24, `packages/sim/src/detection-grid.ts:1-8`). `docs/PERFORMANCE.md:233`: `stepCombat` **1.32–1.41 ms** at 300 units on the C8 container (measured there) | The spec's "under 1% of 0.45 ms" estimate must be re-measured against today's figure (S4, `perf-analyst`). Prove-the-route's signature multiplier does not touch the grid's bound, which is a distance test only (`detection-grid.ts:3-6`). |
| FW `aura.area[]` filled by `stepAuras` every 10 ticks, MAX over sources; officers add "a second source loop over units" (§1.2) | **Shipped, by GH-709 E1:** `stepAuras` (`sim.ts:14383`) then `stepUnitAuras` (`:14437`), same MAX rule, the carrier never covers itself. Unit `aura` is inline in `unit.schema.json` (fields `radius`, `affects` incl. `passengers`, `stationary`, `heal_per_s`, `heal_cap`, `repair_per_s`, `accuracy_mult`); there is **no** `data/schemas/defs/` directory. Three shipped units carry an aura: `inf_medic_squad`, `veh_ambulance`, `air_medevac_heli` (measured, `rg '"aura"' data/units`). `inf_medic_squad` appears in 48 mission files (measured) | **Slice 2 of the brief shrinks to extending an existing loop.** Two traps: (1) the first aura carrier spawned sets `fwLive` and `unitAuraLive` (`sim.ts:4703-4705`), and `fwLive` folds the aura columns into `hash()` (`:14847-14862`). Nearly every campaign mission fields a medic, so new columns folded under `fwLive` would move every such replay. They need their own flag (`officerLive`). (2) The spec's "source off while pinned" is new; applied to every unit source it would change the medic. It must apply to officer sources only. |
| Aura columns named in §2.5 (`auraSuppDecay`, `auraRoutTicks`, ...) | None exist. FW shipped different columns: `auraHealRate`, `auraHealCap`, `auraCompAt`, `auraRepairTicks`, `auraAccMult` (`sim.ts:2383-2389`) | The §2.5 list is still the list to add (revised in S3). |
| Rally: commands at the head of the tick, combat before upkeep (§2.1) | `tick()` order at `sim.ts:5070-5135`: `applyCommands`, ..., `stepCombat`, `stepProjectiles`, ..., `stepAuras` (`:5122`), `stepDemolition`, `stepUpkeep` | Holds. Note `stepAuras` runs after combat in the same tick, so an aura refreshed on tick t is read by combat from t+1. |
| Prove the route: `detectionPair` signature (§1.2, §2.4) | `detectionPair` at `sim.ts:7468`; the signature is built in `detectionFrom`: ambush ×0.5 at `:7512`, firing at `:7514`, cover at `:7524` | `detectionFrom` (`:7499`) takes no observer and no side, and has three callers: `detectionPair` (`:7474`, the debug read and the grid's equivalence oracle), `observeTarget` (`:7962`, which has `oSide`) and `sensorObservations` (`:8448`, structure sensors). **Route:** a new `sigMult` argument, multiplied in after `:7524`; `observeTarget` passes `auraSigMult[tgt]` when `officerLive && oSide === 0`, else `ONE`; `detectionPair` passes the same, so the oracle stays equal to the scan; sensors pass `ONE` (proposal: prove-the-route is a unit observer's reading). |
| Dalia's rates: `stepDemolition`, `stepTunnelCharge`, FW construct (§2.4) | `stepDemolition` at `sim.ts:12738` (compare at `:12851`), `stepTunnelCharge` at `:12984` (compare at `:13037`); FW shipped `stepConstruction` (`:4275`) with a per-type `constructRate` (`:4296`, field `construct_rate`); E6's placed charge shipped (`placedLive`, columns `stChargeTicks`) | All three sites exist. Store 93622, not 93623 (G-NUM N-12, accepted). **No JSON decimal yields 93622:** `fx.from` rounds half away from zero (`packages/sim/src/fixed.ts:36-42`), so 1.4285714 stores 93623, and so does `fx.div(ONE, fx.from(0.7))` (`fx.from(0.7)` is 45875). **Proposal:** author the multiplier as a ratio, `[10, 7]`, and convert with `fx.div(fx.fromInt(10), fx.fromInt(7))`, which truncates (`fixed.ts:111-123`) to 65536 + trunc(196608 × 65536 / 458752) = 65536 + 28086 = **93622** (arithmetic). `build_rate_mult` `[4, 3]` gives 87381 the same way. A sim-guard check in S3. |
| Contact is per side (§0) | `contact[sSide * cap + t]` in `selectStructureTarget` and elsewhere | Unchanged. |
| Wounds: none (spec: "always wounded" is a ledger fact, **no RNG draw**) | **GH-707 shipped wounded and rescue.** Ruling 2 (22 Oct): every shipped foot unit with more than one figure carries `hull.wounds`; a falling man rolls `wound_chance` and becomes a `wounded_<faction>` entity (`docs/superpowers/specs/2026-10-22-wounded-rescue-design.md` §0). The medic squad has 2 figures and `wound_chance` 0.6 (measured, its JSON). `horsDeCombat` at `sim.ts:10309`; a down carrier projects no aura (`:14444-14445`) | The officer teams (two figures each in the held art) fall under ruling 2 unless the lead exempts them. With `hull.wounds`, a hit draws from the officer's own stream (invariant 3 holds), which the spec's "no RNG draw" line did not foresee. A falling man is a NEW entity (`fallMan` spawns `wounded_kdf`, `sim.ts:10271`), so every later spawn id shifts, in officer worlds only. He is not in `officerIds`, and the last man's `woundParent` is -1 (`:10273`), so his origin is lost unless the sim records it; a rescued man returns to `roster.surviving_units` (GH-1380). Lead question D2; S3 and S7 carry the fix. |
| Commands: a new kind is a sim edit (§1.3) | Three compile-time tables now: `COMMAND_KINDS` in `packages/net/src/protocol.ts:47-62` (a kind missing there fails to compile), `COMMAND_FIELDS` in `packages/sim/src/snapshot.ts:398` (same), and the event list `sim.ts:1627` | Every new order kind (`rally`, `assaultOrder`, `digIn`, and S6's runtime kind) touches `packages/net` and the snapshot encoder in the same slice. |
| Save and resume did not exist | **GH-1393:** `packages/sim/src/sim-epoch.ts` (record `{ epoch: 9, fingerprint: 3782599610 }`); the fingerprint folds every golden pin, every `tuning.ts` export and, since GH-2208, the shipped content in `SIM_CONTENT_DIRS` (`tools/src/sim_epoch.test.ts:63-66`: `data/units`, maps, missions, ...). A commit that appends sim snapshot rows bumps the epoch (`sim-epoch.ts` header; barriers at epoch 4 is the precedent). The sim snapshot schema has no conditional rows (`packages/sim/src/snapshot-schema.ts`, e.g. `fwLive`, `unitAuraLive` at `:240-241`); the runtime one has `when:` rows (`runtime-snapshot-schema.ts:356-423`) | Every slice states its fingerprint and epoch effect (section 3). One epoch bump for the officer columns, ideally one per promotion (the lead, 14 Dec, quoted in `sim-epoch.ts`). |
| Golden hash re-pinned once at "B1", order 4 after E6 (§8.1) | E6 and FW are closed (GH-274, GH-277). Pins live in `packages/sim/src/determinism.test.ts`; feature blocks are folded behind flags and get their own world pins (`WOUNDED_WORLD_PIN` `:1256`, `FORMATION_WORLD_PIN` `:1577`, `TURRET_WORLD_PIN` `:2032`, ...) | **Supersede B1's "re-pin once".** House practice now: no golden hash pin moves; the feature gets a new pin world, `OFFICER_WORLD_PIN` (S3). The snapshot format pin and `SCHEMA_DIGEST` are a different trigger (new rows) and do move in S3 (section 0). |
| Formations did not exist | GH-859 groups, `fmLive`, `fmForget` on every exit (CLAUDE.md; `sim.ts:14586` on rout) | A rallied unit that had routed already left its group. Nothing to add; S5 tests one rallied formation member. |

### 1.2 Mission runtime, ledger and account

| spec claim | dev | consequence |
|---|---|---|
| Trigger kinds `first_contact`, `casualties_pct`, `timer_s`, `zone_entered` (§0, §4) | Six now: `group_in_zone` (GH-912) and `group_fired` (GH-1438 E7) added (`data/schemas/mission.schema.json:735-741`); `stepTriggers` at `packages/sim/src/mission.ts:4886`; `tags` map at `:1037`, filled at `:4271-4273`; `casualties_pct` excludes `removed` at `:4905-4906` | `tag_killed` is a seventh branch, as specced. No `tag_killed` exists yet (measured). |
| Credits price the starting force via `startingIds` (§0) | `startingIds` at `mission.ts:1047`, snapshotted at `:3247` | Holds: spawn the officer after `:3247`. |
| Wipe and `lostByType` read `playerIds` (§1.6) | Wipe via `outOfTheFight` (`mission.ts:2685`, `:2743`, GH-1380), `isLost` (`:2729`), `lostByType` (`:2774`), and `campaign.mission_results.lost` counted in `checkEnd` (`:5563-5564`) | Five places to exclude `officerIds` (the wipe, `outOfTheFight`, `isLost`, `lostByType`, the `lost` count), not two; the roster is a sixth (next row). |
| The roster is filtered in the app, `roster-carryover.ts:86-166` (§1.6) | **The roster is produced by the sim's `checkEnd`** (`mission.ts:5488-5537`, written at `:5601`); `packages/app/src/roster-carryover.ts` (256 lines) post-processes it. GH-1380 added `roster.missing` (abductions, `isTaken` `:2759`) | Exclude the officer in `checkEnd` itself (one place), not in the app. Abduction cannot take him: captives are placement groups (`:2768`), and validator rule 3 keeps officers out of placements. |
| `CampaignLedger` at `ledger-store.ts:112-121` (§1.5) | `packages/app/src/ledger-store.ts:127-137` (adds `roster.reserve`, `roster.lost`, `roster.missing`). A defeat writes nothing (`packages/app/src/main-keys.ts:24-25`) | `roster.officers` goes beside them. Also `packages/economy/src/ledger-shape.ts` (the shape check every import passes through): unknown keys are kept as stored (its header), so a shape check for the new key is optional but advised. |
| The account: `brigade-account.ts:25-38`, `buyUnlock` `:169-180` (§0, §1.5) | **Moved to `@lions/economy`** (GH-1075 A0); `packages/app/src/brigade-account.ts` is 64 lines of re-exports and storage. `buyUnlock` at `packages/economy/src/brigade.ts:275`; the server prices a credit Buy from data (`packages/economy/src/credit-spend.ts` header) | "No new account field" still holds. Any edit there is R5 (server and economy). |
| Officers are never bought with Roar coins (lead, 30 Sep; spec §3.2) | **The Stores sell every priced KDF unit for coins too:** `storeUnits` keeps `faction === 'kdf' && role !== 'wounded'` (`packages/economy/src/store-input.ts:68-71`); `unitItem` gives any priced unit a coin price (`packages/economy/src/stores.ts:258-285`); `buyUnitWithCoins` at `packages/economy/src/wallet.ts:286` | **Landing an officer in `data/units` would put him on the coin shelf.** S9 must filter officers out of the coin path (R5). |
| Unlock fields ANDed, Conduct opens after mission 1 (§0, §3.2) | `unlockReason` at `packages/sim/src/unlock.ts:48`; all ten Conduct-gated units still open after mission 1 (`tools/src/backtest/playtest.ts:3769-3780`) | Ronen's AND is still load-bearing. |
| Ladder: `LADDER_CREDITS` 5,849 over 26 missions; gates 12/30/44 stars after 5/13/19 (G-NUM §8.1) | `LADDER_CREDITS` **11,171** (`playtest.ts:4226`); `GATES` still 12/30/44 after 5/13/19 (`:3701-3705`); 48 campaign missions plus the tutorial (`data/campaign/world.json`) | G-NUM's ladder walk is stale. The set's 6,900 is about 0.62 of today's ladder (arithmetic). Prices need a re-walk before content (S12, D8). |
| `upgrade-prepass.ts` patches types before boot (§1.5) | `packages/app/src/upgrade-prepass.ts` (96 lines) still the one pass; every unit in roster order is registered (`main.ts:2678-2681`) | The service patch goes there. Registration order matters (section 5). |

### 1.3 Content and campaign

| spec claim | dev | consequence |
|---|---|---|
| 27 missions; the default slot rule gives 16 (§3.1) | 49 missions (measured: 16 clearance, 12 recon, 10 foothold, 5 subterranean, 5 buildup, 1 breach). The rule (slot in foothold, buildup, clearance) gives **31** | Adoption is twice the content work. A staged rollout is proposed (D10). |
| Maya opens after `beit_sahwan_4_subterranean`; Ronen needs `tel_marum_1_recon` (§3.2) | Campaign order (`world.json`, tutorial = 0): Beit Sahwan IV is **mission 5**, `tel_marum_1_recon` is **mission 31** (Qasr Liwan, Khan Rafid, Deir Amun, Bir Tarsha, Jurf Nadi and Mina Sahil now sit before Tel Marum). After Maya's gate 29 slot-eligible missions remain, the first is mission 7; after Ronen's, **13** remain, 7 of them with `mbt_lavi` in `starting_force` (measured by a string match on the mission files) | Ronen arrives in the last third. N-2 (his tank replaces a Lavi) leaves him 7 missions (estimate, string match). |
| Shai is a Captain `until_mission deir_amun_3_subterranean` (`names.md` §1) | `data/campaign/commander.json:7`: Captain `until_mission` **`bir_tarsha_5_subterranean`** (mission 22) | Open item 2 is wider: Maya opens 17 missions before Shai's promotion, not 4 (D5). |
| "401st" shares a real brigade's number (`names.md` §5.5) | **Ruled 15 Nov (GH-1440, PR 1447):** real equipment and unit names are admitted; the number appears in 0 in-game strings (`docs/campaign/naming-retirement.md` §0, §3.1) | Open item 3 is answered already. Proposal: close it (D6). |
| Names screened under `names.md` §3 | The 15 Nov amendment narrowed ground (b) to "a real operation"; the ban on a real person stands (`naming-retirement.md` §0). The four quoted web searches (`heroes/names.md` §5.1) were never run | Still needed before `name` goes into data: the ban they test (a real person) is unchanged (D7). |
| GH-2176 did not exist | GH-2176 step 1 (the story, `docs/campaign/story/README.md`) approved 13 Dec, canon; step 2 (`mission-map.md`) ruled 14 Dec: **all 49 missions stay in place, nothing moves, merges or is cut**; step 3 (mission text) not started | Mission ids, order and phases are stable: slots can be planned on ids. The officers are absent from canon (measured: no "Maya", "Pereg", "Sagi", "Ronen", "Dalia" in `docs/campaign/story/`). See section 6. |

### 1.4 App, render and art

| spec claim | dev | consequence |
|---|---|---|
| Hotkeys `q`, `z`, `x` "all free today" (§5.2) | **Taken:** `z` smoke screen, `q` barrage (fire support, S-F Task 3), `x` the hidden advisor veto (N4a) (`packages/app/src/input/keymap.ts:101-111`). Free letters: `e`, `j`, `k`, `l` (measured from the table, `:49-111`) | New keys needed (D11). |
| HUD card beside the order row, `hud.ts:19-30` (§5.1) | `packages/app/src/ui/hud.ts:19` (3,184 lines): the bottom-centre cluster, now with a formation row above the order row (`:543`). A per-unit card line has a precedent: `packages/app/src/ui/medic-card.ts` (GH-1946) | Build the officer card as a `medic-card.ts`-style pure model plus a `hud.ts` print. |
| The radius draws as FW's dashed ring, `auraRingPreview` (§5.1) | `auraRingPreview` exists (`packages/render/src/api.ts:1017`, set from `main.ts:5467-5542`). **Superseded by G-MOCK M-1 = B (4 Oct):** recipients' own team rings brighten while the officer is selected, hovered, or an order is armed; no ring of his own | A render change to selection rings (R2, `tech-artist`), not a reuse of the dashed ring. |
| Pixi shows the card but no rings; billboards need sheets and `SPRITE_MAP` (§5, §7) | **Obsolete.** three.js is the only renderer since WP-A3.3 (CLAUDE.md); `SPRITE_MAP` survives only as a cautionary comment (`packages/app/src/mesh-catalogue.ts:13`) | Drop every Pixi, `&nomesh`, sheet and `SPRITE_MAP` item. |
| Art: 155 planned / 310 cap, to run "when the October credits allow" (§7) | **Spent and held:** PR 318 (merged 1 Oct) generated the three teams (Meshy ledger, `art/meshy/ledger.jsonl:73-82`) and re-exported Ronen's command Lavi from the shipped Lavi at 0 credits. All four GLBs sit in `HELD_MESH_FILES` (`mesh-catalogue.ts:610-615`). Ronen's hull has since been through rescale and the team mark (`MARK_REQUIRED`, `tools/validate_mesh_assets.py:1435`). The three teams are textured infantry (`packages/render/src/three/units/textured-infantry.ts:61-63`), two figures each, with **no `moveFire` clip**, and Sagi **kneels in `move`** under a named exemption (`tools/src/mesh_gait.test.ts:2748-2750`, `:2755`, `:2771-2774`). No selection-ring footprint exists for any officer (`packages/render/src/three/units/readability.ts:129`, `:251`); Ronen is in `VEHICLE_WEIGHT_HELD_UNIT_IDS` (`vehicle-weight-params.ts:186`) | No Meshy spend is needed for v1 (proposal). Blender rework is: `moveFire` on all three teams (every armed walker), Sagi standing in `move`, the hands, gait and elbow passes, portraits. It is still R6: **the lead approves the numbers before any render** (S8). |

---

## 2. The build's ground rules

1. **One flag gates everything officer in the sim:** `officerLive`, set at the spawn of a type with an `officer`
   block, never cleared, not hashed (the `unitAuraLive` comment's reasoning, `sim.ts:2395-2399`), and a snapshot
   `state` row of its own, as `fwLive` and `unitAuraLive` are (`snapshot-schema.ts:240-241`). It gates the hash
   fold of the officer block, every new read (decay, rout, pin threshold, incoming multiplier, signature, rates,
   tie-break, scatter) and the officer half of `stepUnitAuras`. With it false, every shipped world runs today's
   code path, so the golden hash, versus, net, economy and runtime-digest pins cannot move by construction.
   **Not covered by the flag:** the snapshot format pin and `SCHEMA_DIGEST` hash the row TABLE, not the state, so
   they move in S3 (section 0).
2. **Every own property of `Sim` needs a snapshot row** (the `snapshot-schema.ts` header), scratch included, and
   scratch rows are in the digest (`snapshot.ts:112-120`). So every new sim property of S3 to S7 is declared in
   S3's list, or is a method local; anything added after S3 moves the digest a second time and breaks D1's one bump.
3. **The R4 gate's "golden hash moved in the same commit with a reason"** (factory risk table) is met vacuously for
   the `determinism.test.ts` goldens, which move in no slice by design. The pins that do move (the format pin and
   `SCHEMA_DIGEST` in S3; `OFFICER_WORLD_PIN` when added and when S4 to S6 change its world) move in the commit that
   moves them, with a "Was N" line. The hash falsification of S3 (a) is run and put back, **never committed**.
4. **Oracles take literals.** Every expected number in a new test is a literal with its arithmetic beside it
   (`unit-aura.test.ts` header is the model), never read back from the code under test.
5. **Every new check arrives with its falsification** in the commit message: the one-line mutation named per slice
   in section 3, run, seen red, put back (CLAUDE.md). Where this plan predicts which test goes red, the builder
   confirms it by running it; a mutation that stays green is reported, not dropped.
6. **Every sim slice** (S2 to S7) needs `sim-guard` review and the lead's own `sim-guard:approved` label (the
   gatekeeper refuses a sim path without it, `tools/factory/gatekeeper.mjs:44`, `:168`). Each slice repeats this.
7. **The four invariants hold in every slice.** Nothing in the design needs to break one: all new values are Q16.16
   constants computed at load (`fx.expNeg` once per type), all draws stay on the caller's or shooter's stream with
   the same count (D2's wound roll is new, on the officer's own stream), and `canObserve` is a pure read. If a builder finds otherwise, it stops and raises it.

---

## 3. The slices, in order

Risk classes are the factory's (`.claude/skills/factory-manager/SKILL.md`, "Risk"): `risk:R0-docs`,
`risk:R1-app`, `risk:R2-render`, `risk:R3-content`, `risk:R4-sim`, `risk:R5-server`, `risk:R6-art`. Every slice
runs `pnpm factory:verify`, which picks gates from the changed paths (`tools/factory/gate-matrix.json`).
`ui:routes` and `golden-baseline` run in CI only (house rules).

### S1. Schema, validator and staged JSON (1–2 days, `risk:R3-content`)

- **Paths:** `data/schemas/unit.schema.json` (`officer: { branch }`; `orders`, one closed `$def` per kind; `service`
  with the narrow whitelist; the four ability kinds `rally`, `assault_order`, `dig_in`, `smoke_and_bound`; the
  unit `aura` gains `supp_recovery_mult`, `rout_delay_mult`, `fire_distribution`, `work_rate_mult`,
  `build_rate_mult`, plus `hostile_area` and `observer`). Extend the inline unit `aura` (it exists); no shared
  `defs/` file is needed now, since the structure and unit blocks already diverged (`passengers`, `stationary`).
  New `tools/validate_officers.mjs`, wired into `tools/validate_data.mjs` (the house shape: one validator per area),
  rules 1–3 of spec §1.4, written as exported rule functions over a list of unit objects. Four files in
  `docs/campaign/heroes/staged/` with G-NUM's accepted numbers (logistics 200 / 210 / 205 / 906; `cover_cap` 1;
  `work_rate_mult` as the ratio `[10, 7]`, so the loader stores 93622, section 1.1; names as ruled: staging them
  under `docs/` before D7's searches is consistent with D7, which gates `data/units` only).
  `tools/src/officers_staged.test.ts` (the `tools/src/e5_staged.test.ts` pattern: exactly four staged ids, none in
  `@lions/data`, each valid against the schema) **also calls rules 1–3 on the four staged files**. Until S9,
  `validate_officers.mjs` walks `data/units`, which holds no officer, so in `validate:data` the rules check nothing;
  this test is the only place they see an officer.
- **Why staged, not `data/units`:** a priced KDF unit in `data/units` appears at once in the Stores, for credits
  and coins (section 1.2), long before anything can field it.
- **Gates:** `validate:data`, lint, typecheck, colocated tests; `python3 tools/validate_balance.py --also
  docs/campaign/heroes/staged` (G-NUM §8.3 measured 38/38 at the 2 Oct roster; re-run, as the roster has grown).
- **Hash:** no (no sim code). **Epoch:** no (`docs/` and `data/schemas/` are outside `SIM_CONTENT_DIRS`).
- **Falsification:** in `officers_staged.test.ts`: delete `price` from the staged Maya, and its rule 1 case goes
  red; set her `faction` to `sarim`, and its rule 2 case goes red; delete one staged file, and the "exactly four"
  pin goes red. (`validate:data` stays green for all three, which is why the test, not the validator run, is
  named.)

### S2. The `tag_killed` trigger (1 day, `risk:R4-sim`)

- **Paths:** `data/schemas/mission.schema.json` (`on.kind` gains `tag_killed`, `on` gains `tag`);
  `packages/sim/src/mission.ts` `stepTriggers` (`:4886`), a seventh branch: fire when `tags.get(tag)` is non-empty
  and every id is `alive === 0 && removed !== 1`; validator rule 6 (a `tag_killed` whose tag no placement or wave
  declares); `mission.test.ts` cases.
- **Gates:** `pnpm test:determinism`, sim tests, `validate:data`, `pnpm playtest` (expected unchanged).
- **Hash:** no golden pin moves: mission runtime only, and the runtime digest already folds `firedTriggers`
  (`mission.ts:1739`), which no shipped mission's new kind can touch. **Epoch:** no (no snapshot row, no data use).
  **sim-guard** review and the lead's `sim-guard:approved` label (the path is `packages/sim`).
- **Falsification:** drop `&& removed !== 1`, and "a removed leader never fires it" goes red; swap `every` for
  `some`, and "fires only when all are dead" goes red.

### S3. Officer columns and the unit-sourced command aura (4–5 days, `risk:R4-sim`)

- **Paths:** `packages/sim/src/sim.ts` (type parse of `officer`, the new aura fields with `fx.expNeg` at load,
  the ratio fields through `fx.div(fromInt, fromInt)`; **every new sim property of S3 to S7 declared here, once**:
  the columns `auraSuppDecay`, `auraRoutTicks`, `auraDistribute`, `auraWorkRate`, `auraBuildRate`, `auraSigMult`,
  `ordCharges`, `ordCooldown`, `sigBoostUntil`, `assaultUntil`, `recoverUntil`, `digSettle`, `dugIn`,
  `bornOfOfficer` (a fallen man's origin, set in `fallMan` while `officerLive`, for S7 and D2); S4's
  `firstEngager` (an Int32Array over targets, a `scratch` row); and the `officerLive` scalar (a `state` row); the
  hash block behind `officerLive` with its own marker word; `stepUnitAuras` (`:14437`) gains the officer fields
  and the officer-only "source off while pinned"; the decay read at `:14560`; the rout read at `:14580` (the
  world-wide switch, section 1.1 and D3); crew drill for vehicles through the same decay; the `sigMult` argument
  of `detectionFrom` (section 1.1, all three callers); Dalia's rates at `:12851`, `:13037`, `:4296` and the
  placed charge). `packages/sim/src/snapshot-schema.ts` (append the rows), a new `OFFICER_WORLD_PIN` world in
  `determinism.test.ts`, the format pin in `snapshot-witness.test.ts:481` with its "Was 2028762725" line,
  `sim-epoch.ts` record and history line, and the old-save fixtures (below). Tests in a new `officer-aura.test.ts`.
- **Why all of them here:** they are new sim snapshot rows, the sim schema has no conditional rows, and
  `SCHEMA_DIGEST` folds every row including scratch (`snapshot.ts:105-134`). Declaring all of them once moves it
  once (the spec's B1 idea, kept for the epoch rather than for the golden pins). If S6 or S7 finds it needs a sim
  property not on this list, that is a second digest move and a sim-guard question before code.
- **Old saves.** The bump makes every epoch-9 save `older_version`, so
  `tools/src/runtime_digest_shipped.test.ts` refuses the s5b pair in `tools/src/fixtures/old-mission-saves/`. S3
  retires the pair, re-makes it on the new build (same two missions, a new build string) and adds a history
  paragraph to that folder's `README.txt`, as every earlier bump did.
- **Gates:** `pnpm test:determinism` three times (R4; it runs the format pin), sim tests, `npx vitest run
  tools/src/sim_epoch.test.ts tools/src/runtime_digest_shipped.test.ts`, `pnpm balance` and `pnpm playtest`
  (expected byte-identical: no shipped world fields an officer), `pnpm snapshot:witness`.
- **Hash:** **no `determinism.test.ts` golden moves** (every fold and read is behind `officerLive`);
  `OFFICER_WORLD_PIN` is **added**. **The format pin and `SCHEMA_DIGEST` move**, because state rows are encoded
  even when empty: "Was 2028762725", proved by cutting exactly the new rows from `snapshot-schema.ts` and reading
  2028762725 again (the method of `snapshot-witness.test.ts:419-480`). **Epoch: yes, one bump**, because the
  snapshot rows are appended (the barriers precedent, epoch 4). The lead owns the bump (D1). Fingerprint moves
  (new pin; new `tuning.ts` exports if any). **sim-guard** review and the lead's `sim-guard:approved` label.
- **Falsification:** (a) remove the `officerLive` gate from the hash fold, and every golden pin goes red, which
  proves the gate is what keeps them still (run and put back, never committed); (b) **first add** the missing
  case "a pinned medic still heals" to `unit-aura.test.ts` (it has none today) and see it green; then delete the
  pinned skip for officer sources, and "source off while pinned" goes red, and widen the skip to every source, and
  the new medic case goes red; (c) replace the MAX with a plain assignment, and "two officers do not stack,
  order-free" goes red; (d) change λtick 0.0075 to 0.0076, and the literal 64802 ±1 pin goes red; (e) convert
  with `fx.from(10 / 7)` (93623), and the "100 ticks land on 70" pin goes red (93623 gives 69, G-NUM N-12);
  (f) cut the new rows, and the format pin reads 2028762725, the proof the move is the rows alone.

### S4. Fire distribution, Ronen's passive (2–3 days, `risk:R4-sim`, with `perf-analyst`)

- **Paths:** `sim.ts` `stepCombat` (`:9024`): the O(N) pass, behind `officerLive`, that fills `firstEngager`
  (declared in S3, a scratch row, unhashed). Each tick it is filled with the **unset sentinel `0x7fffffff`**
  (above any entity id), then, for each flagged shooter `s` in id order with a living target `t`,
  `firstEngager[t] = min(firstEngager[t], s)`. In `selectTarget` (`:8586`), for flagged shooters only and after
  the focus test, a target is `taken` iff `firstEngager[t] < shooter` (a lower-id flagged shooter holds it; the
  sentinel is never less). `officer-distribution.test.ts`; numbers into `docs/PERFORMANCE.md` from
  `tools/src/perf/sim-scaling.ts` at 300 and 600 units.
- **Gates:** as S3, plus the perf run (report, on the Old Mac per the heavy-runs rule).
- **Hash:** golden no; `OFFICER_WORLD_PIN` moves only if its world holds a flagged vehicle (proposal: give it one
  in S3 so this slice moves it, with the reason). No snapshot row is added here (S3 declared `firstEngager`), so
  `SCHEMA_DIGEST` and the format pin stay. **Epoch:** no (no row; no shipped world fields an officer). The new
  pin value moves the fingerprint, with a `sim-epoch.ts` history line.
  **sim-guard** review and the lead's `sim-guard:approved` label.
- **Falsification:** replace `<` with `<=`, and "no target swapping over 200 ticks" goes red (each shooter then
  reads its own claim as taken and leaves its target at every re-select); replace `<` with `!==`, and "two
  flagged shooters split over two targets" goes red (every unclaimed target holds the sentinel, so it reads taken,
  the key ties and both take the nearer); let `taken` outrank an ordered focus, and "a focus order always wins"
  goes red. These are predictions: the builder runs each and reports one that stays green.

### S5. Maya's and Dalia's orders (3–4 days, `risk:R4-sim`)

- **Paths:** `sim.ts` command union and `applyCommands` (`:6695`): `rally`, `assaultOrder`, `digIn`; charges and
  cooldowns counted in `stepUpkeep`; the per-unit pin threshold and the `applySuppression` (`:11217`) multiplier
  after veterancy, before cover; dig-in in `hitFactors` (`:9375`) and the cover branch (`:11250`), cap 1;
  `orderRefused` event (`:1627` list). `packages/net/src/protocol.ts` (`COMMAND_KINDS`, `cleanCommand`) and
  `packages/net/src/ownership.ts` (`validateCommand` refuses the three kinds in a room); `snapshot.ts`
  `COMMAND_FIELDS`.
- **The shared prelude (the GH-420 rule).** For any command with `ids`, `applyCommands` runs a prelude before the
  branches (`sim.ts:6728-6815`): it filters buried and wounded ids, then takes a builder off its site (`fwLive`),
  parks a medic (`woundLive`), ends a tunnel raid (`tnOrderLive`), calls `fmForget` (`fmLive`) and clears a focus.
  Only `attack`, `rescue` and `tend` are exempt, and only in the medic, formation and focus blocks; the builder and
  tunnel blocks exempt nothing. A refused order must change nothing, so **proposal:** the three orders name the
  officer in their own field (`officer`, as `callStrike` names its `caller`), not in `ids`, so the prelude never
  sees them; the branch applies the buried and wounded test by hand, as `callStrike` does (`:6853-6857`), and
  applies the prelude's effects only to what it accepts. (The officer squad itself is never `woundState`-wounded:
  a fallen man is a separate entity, section 1.1; the hand test is `alive === 1 && tunnelIn < 0`.) If a builder puts them in `ids` instead, each of the five
  prelude blocks gains the three kinds in its exempt list, and each branch runs those effects for the ids it
  accepts.
- **Gates:** as S3; versus suites (`npx vitest run packages/net packages/app/src/net`, `pnpm versus:probe`
  report) because `packages/net` changes.
- **Hash:** golden no; `OFFICER_WORLD_PIN` moves (its world gives the orders). New command kinds are not snapshot
  rows; `COMMAND_FIELDS` is the encoder's field table. **Epoch:** no (no row; no shipped world fields an
  officer); the fingerprint moves with the pin, with a history line. **sim-guard** review and the lead's `sim-guard:approved` label.
- **Falsification:** the rally's write is `suppression[i] = min(suppression[i], 29490)` before `stepUpkeep`
  decays it (`sim.ts:14560`) and tests `< UNPIN_AT` (`:14564`). Against a literal-tick test ("a pinned unit
  rallied on tick t reads unpinned at the end of tick t"): swap `min` for `max`, and it stays pinned, red; or write
  29714 instead of 29490, which `fx.mul`'s truncation (`fixed.ts:103-109`) decays to exactly 29491 = `UNPIN_AT`
  (29714 × 65046 >> 16 = 29491, arithmetic), not under it, red. (29491 itself decays to 29270 and stays green, so
  it is not a falsification.) Apply ×0.8 before veterancy, and the literal incoming pin goes red; dig-in with
  `c < 2`, and "cover 1 stays 1" goes red; remove the room refusal, and the net test "a room drops `rally`" goes
  red; delete the hand-applied `tunnelIn` test, and "a `rally` naming an officer below ground changes no column"
  (hash before equals hash after) goes red.

### S6. Sagi: observed fire and the priority call (2–3 days, `risk:R4-sim`; lands AFTER S7)

- **Order:** S6's runtime rows need the `when: 'officer'` kind and `ctx.officer`, which S7 creates, so S7 lands
  first (section 4).
- **Paths, sim:** `sim.ts` `fireAt` miss branch (`:9460-9461`) for observed indirect fire (an `INDIRECT_MASK` and
  side-0 test, draw count unchanged); a public read-only `canObserve(id, x, y)`; `tuning.ts`: a priority profile
  **appended** to `FIRE_SUPPORT` (the air strike with scatter 9830), and the 60 s cooldown as its own export,
  `PRIORITY_CALL_COOLDOWN_TICKS` 1200, because `FireSupportProfile` (`tuning.ts:370-392`) has no cooldown field.
  **No new field on `callStrike` or `PendingStrike`:** the scatter is drawn at queue time from the caller's stream
  (`sim.ts:6858-6875`), so the runtime sends today's `callStrike` with Sagi as `caller` and the new `profile`.
  `cleanCommand` already rebuilds `profile` and accepts any index below `FIRE_SUPPORT.length`
  (`packages/net/src/protocol.ts:273-275`), so the appended profile passes; `STRIKE_SNAPSHOT_KEYS` (`sim.ts:1652`)
  is unchanged, so `restoreSim` still reads a save holding a pending strike (the key check, `snapshot.ts:525`).
  (Had the design kept an `observer` on the strike, `STRIKE_SNAPSHOT_KEYS` would gain it and every save with a
  strike in the air from before would refuse; this shape avoids both.)
- **Paths, the command route (invariant 4).** Player fire support travels as a `support` command into the runtime;
  the priority call gets its own runtime kind, `priorityCall { side, x, y }`, in the three places that route one:
  the `RuntimeCommand` union (`sim.ts:1393`), `queueCommand`'s runtime list (`:4785-4790`) and the runtime's switch
  (`mission.ts:2140-2160`, whose `never` default makes a missing case a compile error). Plus `COMMAND_KINDS` and a
  `cleanCommand` case (`protocol.ts`), `validateCommand` (refused in every room, as fire support is), and
  `snapshot.ts` `COMMAND_FIELDS`. `callStrike` itself needs no new room rule: versus already refuses it in every
  room (`packages/net/src/ownership.ts:123`).
- **Paths, runtime:** `mission.ts` `requestPriorityCall(x, y)` beside `requestSupport` (`:2065`): Sagi (from
  S7's `officerIds`) alive and on the surface, `canObserve`, cooldown ready; it queues the `callStrike`. The free
  first call and the cooldown's ready tick are runtime rows `when: 'officer'`, folded into `digest()` under S7's
  gate. **Proposal (replaces the spec's refund):** a call whose rounds the sim never queues (Sagi dead by the next
  tick's apply) is spent, as an air strike's Intel is today. A raw `callStrike` naming the new profile skips the
  runtime's price, exactly as one naming the air strike does today.
- **Gates:** as S5.
- **Hash:** golden no; `OFFICER_WORLD_PIN` moves. No sim snapshot row (`canObserve` is pure; the rest are
  constants), so `SCHEMA_DIGEST` and the format pin stay. **Epoch:** no (no sim row; the runtime rows are
  `ctx.officer`-gated, so no shipped runtime's schema digest moves); the new `tuning.ts` exports and the pin move
  the fingerprint, with a history line. **sim-guard** review and the lead's `sim-guard:approved` label.
- **Falsification:** draw a third value in the observed branch, and "RNG state after N shots equals the
  unobserved arm's" goes red; write `suppression[t]` (a hashed column) inside `canObserve`, and "hash before
  equals hash after" goes red; drop `priorityCall` from `queueCommand`'s runtime list, and "a priority call queues
  the profile's rounds" goes red (it falls to `applyCommands`, which ignores it); spend the free call twice, and
  "the second call waits 1200 ticks" goes red.

### S7. The mission slot and the officer outcome (3–4 days, `risk:R4-sim`; lands BEFORE S6)

- **Paths:** `mission.schema.json` (`officer_slots` 0–1, absent = 0; `officer_at`); `mission.ts`: `ctx.officer`,
  `officerIds`; validator rules 4 and 5; a runtime test world with an officer.
- **Spawn order.** The officer spawns after the `startingIds` snapshot (`mission.ts:3247`), so credits never price
  him, and **before** `noteSpawnRises()` (`:3250`), in `playerIds` and `officerIds`, so the intel rise rule (D4,
  6 Oct) records the rise he starts on like any starting unit. (After it would end the same, since
  `stepHighGround` calls it again before any scoring, `:4687`, but before keeps it explicit.) Ronen's N-2 rule:
  his tank takes the place of the first `mbt_lavi` starting placement, which stays in the pool (D12).
- **Exclusions.** `officerIds` are excluded from the wipe (`:2685`), `outOfTheFight` (`:2743`), `isLost`
  (`:2729`), `lostByType` (`:2774`), the `lost` count (`:5563-5564`) and the `checkEnd` roster (`:5488-5537`).
  **So are officer-born wounded** (D2): a fallen man of an officer team is a new `wounded_kdf` entity, not in
  `officerIds`, and under GH-1380 a rescued man returns to `roster.surviving_units`. S7 reads S3's
  `bornOfOfficer` column (the last man's `woundParent` is -1, `sim.ts:10273`, so the parent link alone is not
  enough) and keeps such men off the roster, `lost` and `lostByType`. A read `officerOutcome()` (`fielded`,
  `alive`).
- **The `when: 'officer'` kind** (the runtime snapshot's own conditional rows): add `'officer'` to the
  `RuntimeWhen` union (`runtime-snapshot-schema.ts:165`), a predicate beside `abductRuntime` and a third case in
  `rowIsOn` (`runtime-snapshot.ts:85-97`), and a third bit in `runtimeSchemaDigest`'s cache slot (`:170-180`: the
  cache becomes eight slots). **The predicate keys on a fielded officer, `ctx.officer !== null`, never on
  `officer_slots`:** keyed on the mission, S13's first slot would turn that mission's 65675699 pin in
  `tools/src/runtime_digest_shipped.test.ts` red. `ctx` is config that the restore target rebuilds
  (`runtime-snapshot-schema.ts:220`, `:674`), so the deploy choice must ride the save: the suspended mission's
  input (`packages/app/src/mission-save.ts`, `cut.input`) carries `officer`, and resume builds `ctx` from it
  (a small `risk:R1-app` part).
- **The digest.** `MissionRuntime.digest()` (`mission.ts:1728`) is a separate fold from the schema digest. Any
  officer state it folds is gated on `ctx.officer`, as `abductPace` is gated on an abduct trigger (`:1743`), with
  its own gate test: `RUNTIME_DIGEST_PIN` (`determinism.test.ts:954`) and the shipped 65675699 pins unmoved, a new
  officer-runtime digest pin added.
- **Gates:** `pnpm test:determinism`, sim tests, `npx vitest run tools/src/runtime_digest_shipped.test.ts`,
  `validate:data`, `pnpm playtest` (byte-identical: the harness passes no officer).
- **Hash:** no Sim change and no sim snapshot row. `RUNTIME_DIGEST_PIN` and the per-mission runtime pins unmoved
  (the rows and the fold are `ctx.officer`-gated). Officer worlds only: every spawn id after a fallen officer-team
  man shifts (`fallMan` spawns, `sim.ts:10271`). **Epoch:** no. **sim-guard** review and the lead's
  `sim-guard:approved` label (the path is `packages/sim`).
- **Falsification:** spawn before `:3247`, and "credits never see him" goes red; drop the `lostByType`
  exclusion, and its test goes red; let the officer into the roster, and "`roster.surviving_units` holds no
  officer" goes red; drop the `bornOfOfficer` read, and "a rescued man of Maya's team is not on the roster" goes
  red; key the predicate on `officer_slots` and give one shipped mission a slot in a scratch run, and that
  mission's 65675699 pin goes red (run and put back); drop the gate on the digest fold, and `RUNTIME_DIGEST_PIN`
  goes red.

### S8. Art rework of the held officers (2–4 days, `risk:R6-art`; blocked on the lead's numbers)

- **Paths:** `art/meshes/officer_*.glb`, `assets/meshes/officer_*.glb`, `tools/units/import_meshy_officers.py`,
  the hands, motion, gait and elbow passes in the CLAUDE.md order; `moveFire` for all three teams; Sagi stood up
  in `move` (delete the `KNEELING_IN_MOTION` exemption, which the test then demands); portraits through
  `tools/render_unit_portraits.py`; `docs/ASSET_PROVENANCE.md`.
- **Numbers the lead approves first (proposal):** 0 Meshy credits; heights and the signaller's whip antenna as
  already built; one Metal check. If the lead wants a third man for Dalia (her hull says crew 3, the art has 2),
  that is a Meshy question with its own estimate.
- **Gates:** `pnpm validate:meshes` (Mac), `tools/src/mesh_gait.test.ts`, `art-inspector` register check,
  `physics-reviewer` advisory.
- **Hash / epoch:** no.
- **Falsification:** the gait test's demotion assertion: once Sagi stands, the exemption itself goes red until
  deleted.

### S9. Land the types, dark (2–3 days, as three PRs by default: `risk:R3-content`, `risk:R5-server`, `risk:R2-render`)

- **Why three PRs (the default):** the reviewers differ. The economy filter is R5 and needs an Opus security
  review; the footprints and vehicle weight are R2 and go to the bless station; the content is R3. Order: the R5
  filter first (it is inert until an officer is priced in `data/units`), then the R3 content PR with the versus
  hold, then R2. One PR only if the manager prefers it, carrying all three reviews.
- **Prices are final before this slice:** `balance-analyst` re-walks them on the staged files (S1's `--also`)
  BEFORE S9 (D8), so the content fingerprint moves once here and not again in S12.
- **Paths:** `data/units/kdf/officer_*.json` (from staged), `packages/data/src/index.ts` (**appended after
  `demo_tzav`**, so no earlier type index moves, `:592-597`), `packages/app/src/net/versus-roster.ts`
  (`VERSUS_HELD_UNITS`, the set at `:49-61`), `packages/app/src/mesh-catalogue.ts` (out of `HELD_MESH_FILES`,
  `:610-615`), `readability.ts` footprints regenerated by `tools/src/perf/unit-footprints.ts`,
  `vehicle-weight-params.ts`; `packages/economy/src/store-input.ts` (`storeUnits` drops `officer` types from the
  coin path, R5); an `OFFICERS_OPEN = false` switch that keeps them off the Stores, garage and deploy screens
  until S11.
- **New pins (literal oracles):** in `versus-roster.test.ts`, "`versusRoster()` holds none of `officer_infantry`,
  `officer_fires`, `officer_armour`, `officer_engineer`" (the existing test recomputes the filter,
  `versus-roster.test.ts:34-38`, so it cannot fail on a missing id); in `packages/data/src/index.test.ts`, "the
  last four keys of `units` are the four officer ids, in that order" (the existing directory test sorts the keys,
  `:372-378`, so it pins no order).
- **Gates:** `validate:data`, `validate_balance.py`, `tools/src/mesh_roster.test.ts`, sim-epoch test, versus
  suites, economy tests, `pnpm playtest` (unchanged).
- **Hash:** golden no (no world spawns one); versus pins no (held). **Epoch:** fingerprint moves (`data/units`
  is in the content pin), **epoch stays** (no shipped world plays differently), with a history line.
- **Falsification:** remove one id from `VERSUS_HELD_UNITS`, and the new "holds none of the four" pin goes red;
  remove the economy filter, and "no officer on the coin shelf" goes red; insert the four before `demo_tzav`, and
  the new "last four keys" pin goes red.

### S10. HUD card, hotkeys, world effect and smoke-and-bound (3–5 days, `risk:R1-app` with a `risk:R2-render` part)

- **Paths:** a new `packages/app/src/ui/officer-card.ts` (pure model, `medic-card.ts` pattern) printed by
  `hud.ts`; `input/keymap.ts` three new actions (D11); chips "Under command: Maya", "Dug in"; the
  `orderRefused` reason in the feed; the smoke-and-bound fan-out (app only: one `smoke` per hull plus one `move`,
  in one tick); `sandbox-help.ts` `&officers`; render: recipient team rings brighten (M-1 = B) and Sagi's amber
  no-sight tint (M-9); `en.json` keys.
- **Gates:** `validate:ui`, i18n missing keys, colocated tests, `ui:routes` in CI, a moved frame goes to the bless
  station and `tech-artist`.
- **Hash / epoch:** no (app and render only; the fan-out uses existing commands).
- **Falsification:** delete one new `en.json` key, and `missingKeys()` / the i18n test goes red; in
  `officer-card.ts`, make the model read the wrong charge count (`ordCharges[id] - 1`), and its own literal test
  ("a fresh Maya shows 2 of 2 rallies") goes red. (No lint fence keeps app code off sim columns: the app already
  reads `sim.state` (`main.ts:2714`), and `medic-card.ts` reads `medState`. Invariant 4 forbids writing, not
  reading, so the card is checked by its own test.)

### S11. Garage, deploy row, debrief, the ledger write and service (3–4 days, `risk:R1-app`, small `risk:R5-server` part)

- **Paths:** `ledger-store.ts` (`roster.officers` type), the victory write beside `roster-carryover.ts` (fielded
  and alive: `missions + 1`; destroyed: `out = 1`, `wounded_in`; not fielded while out: `out = 0`; defeat writes
  nothing), `upgrade-prepass.ts` service patch, `ui/deploy-select.ts` officer row (its own field, not a pool
  permutation), garage "Officers" section with `unlockReason` and `buyUnlock` (M-10: Buy refused while earned),
  debrief lines; optional `ledger-shape.ts` check (R5). Flip `OFFICERS_OPEN` only when S12 is green.
- **Gates:** colocated tests, `validate:ui`, `ui:routes` in CI; save-slot test (`profile.test.ts`).
- **Hash / epoch:** no.
- **Falsification:** write on defeat, and "a lost retry does not heal him" goes red; increment `missions` while
  `out`, and the service test goes red.

### S12. The balance gate and the probes (2–3 days, `risk:R3-content` path `tools/src/backtest/`, `balance-analyst`)

- **Why R3:** the factory's risk table names no class for `tools/src/backtest/`
  (`.claude/skills/factory-manager/SKILL.md:180-189`). The slice changes no sim or tuning file, and what its gate
  guards is unit content (prices and gates), so R3, with `balance-analyst` as reviewer, is the proposal. It
  touches no `packages/sim` path, so the gatekeeper asks no `sim-guard:approved` label.
- **Paths:** `tools/src/backtest/targets.ts` beside `urbanSmokeStep` (Maya's pinned case, the officer spawned
  last), `tools/src/backtest/officer-probes.ts` (Sagi, Ronen, Dalia). The price and gate re-walk is no longer
  here: it runs before S9 (D8), so S12 checks prices that already landed and moves no content.
- **Gates:** `pnpm balance` (enforced: `1:1 + Maya + smoke ≤ 0.25`, `1:1 + Maya ≤ 0.25`; recorded: the 2:1 rows).
  If a price fails here, the fix is a content change with its own fingerprint move, said in that PR.
- **Hash / epoch:** no (tools only).
- **Falsification:** give the officer arm two extra `inf_squad`, and the 1:1 clause goes red; spawn the officer
  first, and the paired-seed check ("the no-officer arm reproduces `urbanSmokeStep` seed for seed") goes red.

### S13. Mission adoption and the enemy leaders (3–5 days a wave, `risk:R3-content`; waits for GH-2176 step 3)

- **Paths:** `data/missions/*.json` `officer_slots` and `officer_at`, wave by wave (D10); the Sarim observer and
  Rif raid-leader `tag_killed` rows with the labels from `names.md` §4 (≤ 48 characters, `HOLD FOR LEAD: copy`);
  `(officer:<id>)` playtest lines; each mission's passive control with each officer, expected DEFEAT.
- **Where she starts:** behind the men, not beside the first group in (GH-2849's measurement). The rule and a checked tile
  for each of the 31 missions are in `tools/src/officer_starts.test.ts`. For a mission given its slot, copy its `PLANNED`
  tile onto the map as a marker, name that in `officer_at`, and delete the row; `DEFAULT` rows need no marker. If the
  mission's force, front or layout has changed since, the test says so and the tile is chosen again.
- **Gates:** `validate:data`, `pnpm playtest`, sim-epoch test.
- **Hash:** golden no. **Epoch:** fingerprint moves (missions are content); the epoch stays unless the lead reads
  a slot as a play change for mid-mission saves (no older build could field one, so no older save differs).
- **Falsification:** put `officer_slots: 1` on a recon mission, and validator rule 4 goes red; give the passive
  control a fourth squad, and "passive with Maya still loses" goes red.

---

## 4. Order and dependencies

S1 ∥ S2 → S3 → S4, S5 (either order) → S7 → S6 → the price re-walk (D8) → S8 (whenever the lead's numbers come;
blocks S9) → S9 → S10 and S11 (parallel) → S12 → S13. S7 lands before S6 because S6's runtime rows need S7's
`when: 'officer'` kind and `ctx.officer`. Only S3 moves the epoch (D1): S4 to S7 add no sim snapshot row and
change no shipped world's play, since no shipped world fields an officer before S13. The
sim stream is one `sim-guard` stream, as the spec wanted. The total is about 31–46 builder-days (estimate, the
sum of the ranges, counting ONE S13 wave; each further wave adds 3–5).

---

## 5. Versus: officers stay out

The design keeps officers single-player (spec §1.4 rule 2, "a non-`kdf` officer" refused; §5.4 sandbox and slots
the only paths). Today's enforcement, reused unchanged:

1. **The room roster.** A versus room registers `versusRoster()`: the shipped `units` minus `VERSUS_HELD_UNITS`
   (`packages/app/src/net/versus-roster.ts:49-72`, the set at `:49-61`). S9 adds the four ids there, the same way `demo_tzav`,
   `aa_remetz` and nine others are held. Registering a type no side can field would move the roster-count and
   hash pins for nothing (that file's own reasoning). S9 adds a literal pin that the room roster holds none of
   the four, since the existing test recomputes the filter.
2. **The camp menus.** No officer goes on `data/doctrines/kdf.json`.
3. **The order kinds.** S5 and S6 make `validateCommand` (`packages/net/src/ownership.ts:57`) refuse `rally`,
   `assaultOrder`, `digIn` and the runtime kind `priorityCall` in a room. The priority call's `callStrike` needs
   no new rule: `callStrike` is refused in every versus room today (`ownership.ts:123`).
4. **Order of registration.** Appending the four ids last in `@lions/data`'s `units` keeps every earlier type
   index (`packages/data/src/index.ts:590-597` comments).

---

## 6. Overlap with GH-2176 (the campaign story)

- **What can proceed now:** S1 to S12. They name no mission, write no player-facing mission text and use the
  functional ids. Mission ids are stable: step 2 ruled on 14 Dec that all 49 missions stay where they are.
- **What must wait:** S13. It edits the same `data/missions/*.json` files as step 3 (trigger labels, which step 3
  rewrites) and needs the officers placed in canon. The approved story names none of them (measured). Proposal:
  after step 3 merges, the `narrative-designer` writes an officers addendum to `docs/campaign/story/` (who Maya,
  Sagi, Ronen and Dalia are in *The Count*, where each first appears), the lead approves it, and only then do the
  slot waves and the enemy-leader labels land.
- **Bios and lines** (spec §5.4) wait for the same addendum. Briefings stay the two-hander the story keeps.

---

## 7. Spec claims not re-checked here

Not read for this plan, so not confirmed: the line refs into `docs/campaign/economy/prices.md`, the E5 spec, the
FW spec and `storyline.md:145` (the code they describe was read instead); `docs/art/meshy-prompts-units.md` rates;
GDD §5.8. The G-NUM measurements (M) were taken at `2b539784` on 2 Oct and are quoted, not re-run.

---

## Decisions for the lead

One question at a time. Each has a recommendation and the default the build takes if the lead does not rule.

**D1. The epoch.** S3 appends every new sim snapshot row of the officer work at once (S4's scratch array and
`officerLive` included), so the save epoch moves once, in S3, and every save from before it is refused as
`older_version` (the old-save fixtures are re-made in S3). S4 to S7 add no sim row and move no epoch. Accept one
bump, in S3, inside the one-bump-per-promotion rule (14 Dec)?
*Recommendation:* yes. *Default:* yes.

**D2. Wounds on the officer teams.** GH-707's ruling 2 put `hull.wounds` on every multi-figure foot unit. The
officers' teams are two men each. Carry it?
*Recommendation:* yes for Maya, Sagi and Dalia: a man who falls goes down and can be rescued, like every other
team. The ledger still records "wounded, sits out a won mission" when the team is destroyed. This adds a wound
roll from the officer's own stream, which the spec's "no RNG draw" did not foresee; invariant 3 holds. Two
consequences come with it. The fallen man is a new `wounded_kdf` entity, so later spawn ids shift (officer worlds
only). And he is not the officer: S7 keeps officer-born wounded (S3's `bornOfOfficer`) out of
`roster.surviving_units`, `lost` and `lostByType`, so a rescued man does not join the roster as a plain unit
(GH-1380 would otherwise return him there). *Default:* yes, with that exclusion.

**D3. The rout rule (spec Q2).** `>=` is no longer byte-identical on shipped paths, since the crew field fix
(`stepFieldFix`, `sim.ts:14494-14495`) can clear an immobile soft hull while pinned. Use one world-wide switch:
`officerLive ? pinnedTicks >= threshold(i) : pinnedTicks === ROUT_AFTER_TICKS`?
*Recommendation:* yes; every shipped world (no officer) is identical by construction. Not a per-unit switch: a
unit whose aura lapses at `pinnedTicks` 250 would fall back to `=== 200` and never rout. *Default:* yes.

**D4. Coins.** The Stores sell every priced KDF unit for Roar coins. Your 30 Sep ruling says never for officers.
Filter officers out of the coin path?
*Recommendation:* yes; credits only. *Default:* yes.

**D5. Maya's gate against Shai's promotion (open since 30 Sep).** Her gate (Beit Sahwan IV, mission 5) now opens
17 missions before Shai makes Major (Bir Tarsha V, mission 22), so she cannot be taking his company.
*Recommendation:* keep the gate; change her bio so she commands another company of the battalion, written into the
GH-2176 addendum. Moving the gate to mission 22 would leave her 19 slot missions instead of 29.
*Default:* keep the gate, change the bio.

**D6. The "401st" (open since 30 Sep).** Your 15 Nov ruling (GH-1440) admits real unit names, and the number is in
no in-game string. Close the item as ruled?
*Recommendation:* close it. *Default:* close.

**D7. The four name searches (open since 30 Sep).** The ban they test (a real person) still stands. Who runs the
four quoted searches, and when?
*Recommendation:* a human runs them before S9 writes `name` into `data/units`; the build uses functional ids until
then. *Default:* the manager asks for them when S9 is queued.

**D8. Prices and gates on today's ladder.** G-NUM walked a 26-mission, 5,849-credit ladder; today it is 48
missions and 11,171. Re-walk before content?
*Recommendation:* `balance-analyst` re-walks on the staged files BEFORE S9 lands the prices in `data/units`, and
keeps 1,200 / 1,500 / 1,800 / 2,400 unless a gate or a band breaks. Re-walking in S12 instead would move the
content fingerprint a second time. *Default:* re-walk before S9, keep the prices if they hold.

**D9. What the priority call covers.** Fire support is now four kinds. Does Sagi's free, tighter call apply to the
air strike only?
*Recommendation:* the air strike only in v1, as specced. *Default:* air strike only.

**D10. How many missions get a slot.** The phase rule now gives 31 missions, not 16. Adopt in waves?
*Recommendation:* wave 1 is the first slot mission after each officer's gate (four missions), measured with the
passive control; the rest follow if wave 1 holds. *Default:* waves.

**D11. Hotkeys.** `q`, `z` and `x` are taken. Use `e` to select the officer, `j` for order 1 and `k` for order 2?
*Recommendation:* yes, all rebindable. *Default:* `e`, `j`, `k`.

**D12. Ronen replacing a Lavi (N-2, accepted 3 Oct).** The mechanism: his tank takes the place of the first
`mbt_lavi` starting placement, and that Lavi stays in the pool, unfielded. Credits are computed over the starting
force without it.
*Recommendation:* as written. *Default:* as written.

**D13. The mock's open row (M-8).** Dalia's prove-the-route, re-expressed in B (an observed ambusher's hostile ring
lifts within 3 tiles), is still marked open in G-MOCK. Accept it as drafted?
*Recommendation:* accept. *Default:* accept.
