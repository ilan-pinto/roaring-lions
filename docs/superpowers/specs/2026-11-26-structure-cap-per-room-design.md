# `MAX_STRUCTURES` as a per-room option: a design note (GH-1792, E2)

**Status:** design note only. No code this week (the lead's default D5). Written against `dev` at `cf8c5e497`. Nothing
below was run except the reads and greps it cites; every figure that is measured says where it was measured, and every
figure that is an estimate says so.

**The ask.** `MAX_STRUCTURES` is 256 today and `addStructure` throws at load when a map needs more. Can it become a
per-room option, and what does that cost in determinism and in snapshot size?

**Short answer.** Yes, and it is cheap, because the sim already does exactly this for entity `capacity`
(GH-913 L3). The recommended shape (option B below) is a `structure_cap` field in the map's versus rules file,
default 256 so no existing hash moves, read by both peers from the same shipped data, carried into the sim as a
config field, and spelled in the snapshot schema as a new length rule. A structure slot costs 68 bytes of snapshot
(about 14% of a unit slot's 469), so even 1024 slots add about 52 KB raw, 5% of the 1 MiB raw cap. It does **not**
fix the field-works churn (GH-1798, PR 1801), and it must not be sold as doing so. It does fix the flag set-up
squeeze on dense maps, if the cap is sized from a stated formula and the formula is checked by `validate:data`.

---

## 1. Today

All line numbers are `packages/sim/src/sim.ts` at `cf8c5e497` unless said otherwise.

- `const MAX_STRUCTURES = 256;` (1664), not exported. `addStructure` throws `too many structures` when the count
  reaches it (3197). `fortifyReason` returns `no_structure_slot` instead (3664).
- A structure id is never reused. `addStructure` only increments `structureCount_` (3205), and removing or destroying
  a structure does not give the id back. This is rule R0.10 of the capture-the-flag set-up plan and the reason
  `SETUP_PLACEMENTS_PER_SIDE` exists (`tuning.ts:649`).
- The structure columns are allocated once at full length in the constructor: 22 typed arrays sized `sc` (2769 to
  2806, the 16 `st*` columns and the six bounding-box ones), plus `stKit` (2643), plus `stKnown` at `2 * sc` (included in the 22,
  as the 24 schema rows below count it) (a per-side latch indexed `side * MAX_STRUCTURES + s`, read at
  3506, 7922 and 8388).
- Every loop over structures runs to `structureCount_`, not to the cap (for example 3350, 4261, 7813, 7917, 8378), so
  the tick does not cost more because the table is bigger.
- `hash()` folds `structureCount_` and then **whole arrays**: `hashArray(h, stAlive)`, `stHp`, `stOccupants`, and, behind
  deferred folds, the three gate arrays when `gateLive` (around 14308 to 14319), `stOwner`, `stKnown` and `stProgress` when
  `fwLive` (14341-14343), `stChargeTicks` and `stChargeBy` when `placedLive` (14363-14364), and `stKit` when `setupLive`
  (14530). The array **length** is therefore inside the hash, and the two motivating rooms (field works and flag set-up)
  are exactly the ones that fold the stride-laid `stKnown` and `stKit`.
- The snapshot schema (`packages/sim/src/snapshot-schema.ts`) declares the structure columns with a literal length:
  24 rows, `{ fixed: 256 }` and, for `stKnown`, `{ fixed: 512 }`. Their bytes per slot sum to **68.0**
  (1+4+4+2+1+2+2+1+4+4+1+2+4+2+4+4+4+4+4+4+1+1+4+4 over `stAlive`, `stHp`, `stMaxHp`, `stTypeIdx`, `stProducesFor`,
  `stExitX`, `stExitY`, `stOccupants`, `stChargeTicks`, `stChargeBy`, `stOwner`, `stKnown`, `stProgress`,
  `stRouteMask`, `stCx`, `stCy`, `stMinX`, `stMinY`, `stMaxX`, `stMaxY`, `stKit`, `stGateState`, `stGateTimer`,
  `stGateHold`). A script over the table gives the same 68.0. The per-structure tile lists `stTiles` are an `aux` row
  in the JSON tail, bounded by the receiver's own column length (`snapshot.ts:543`, `maxStructures: stAlive.length`
  at 834).
- `Reader.column` requires the length word to equal the receiver's own array length before it reads anything
  (`snapshot.ts:260`): `column stAlive: length 256, this world has 512` is how two worlds with different caps would
  meet. It is a loud refusal, not a silent mix.
- `snapshotSchemaDigest` folds `kindString(row.kind)`, and `kindString` spells the length rule (`fixed256`,
  `capacityTimes2`, ...). A new rule, or changing those rows, moves the schema digest, and a snapshot written by an
  old build is refused (`snapshot.ts:713`). Rooms do not span builds (a mismatched build is refused at hello), so the
  practical cost is a pinned digest literal and the snapshot witness census, not a live-room break.
- **The precedent.** Entity capacity is a per-room option already: `data/versus/<map>.json` has `capacity` (256 to 1024,
  default 256; `VERSUS_CAPACITY_*` in `packages/data/src/versus.ts:46-50`, read by `versusCapacityOf`), the app's
  `roomCapacity(mapId)` (`packages/app/src/net/match-world.ts:254`) reads it, `buildMatchWorld` hands it to
  `new Sim({ capacity })`, and the snapshot schema spells the dependent columns `capacity` and `{ capacityTimes: k }`.
  A snapshot restore builds from the same config, so it follows. Both peers read the rules file from the shipped data,
  and the content digest folds `versusRules` (`packages/app/src/net/content-digest.ts`), so two clients with
  different rules files are told apart at hello.

## 2. Why a per-room cap

The pressure is real and measured (M0 headroom audit, GH-1791, report on GH-920):

| Map | Structures from the grid | Rooms |
|---|---|---|
| `rujm_sawda` (80x80) | 156 (144 are per-tile walls) | 158 in an economy room |
| `wadi_tarfan_l` (96x96) | 44 | 46 |
| `milh_flats_l` (96x96) | 32 | 34 |
| the lead's cap for the new 96x96 maps (D5) | up to 200 | |
| the largest shipped campaign map, `khan_rafid_3` | 219 | (a mission, not a versus room) |

Per-tile types (`wall`, `fence`, `hesco`, `t_wall`, `sandbag_wall`, `sandbag_post`) cost one slot per tile, so a map
that draws long walls spends its table fast. Two room kinds add structures during play: the flag set-up kit and field
works (sections 5 and 6). At N = 200 every room kind loads, with 54 to 56 slots spare; the squeeze is the in-play
additions, not the load.

## 3. Options

**A. Raise the one constant (256 to 512).** Simple, and it changes every room: every column length changes, every
`hashArray` over the structure arrays folds a longer array, so **every golden, versus, net, economy and witness pin
moves**, and every old replay fails to verify. It also pays 17.4 KB of snapshot in rooms that never need it. Rejected.

**B. A per-room cap from the map's rules file (recommended).** Mirrors `capacity`. Default stays 256, so a room with no
`structure_cap` is byte-for-byte today's (the hash folds arrays of length 256, as now), and no pin moves. Only a room on
a map that asks for more has a different hash, and that is by agreement: both peers derive the same number from the same
shipped file.

**C. Reuse freed ids (a free list).** Would end the churn problem at its root, but it changes what an id means: a
command in flight, a `stKnown` latch, a `siteStructure` link or a recorded replay could name an id that now means a
different building. It reopens R0.10 and every hash that folds ids. Out of scope for a cap option; named so nobody
reaches for it by accident.

**D. Do nothing; rely on budgets and refusals.** The status quo plus PR 1801. Works for maps up to about N = 184 if
flag set-up must stay whole under full `unfortify` churn (section 5). Fine today, a ceiling on the dense maps.

## 4. Design of option B

**Data.** `structure_cap` in `data/schemas/versus_rules.schema.json`, beside `capacity`: an integer, default 256,
minimum 256, maximum 1024 (the same bounds as `capacity`, so the two follow one convention and a single reader
function, `versusStructureCapOf`, throws outside them as `versusCapacityOf` does). `validate:data` refuses a value
outside the range. The cap is **never** read from a client, a room option or the create body: it enters the hash, so a
client-chosen value would be a way to make two peers disagree. It comes from the map id, from shipped data both peers
carry, and a mismatch is caught by the content digest before the first frame.

**Sim.** `SimConfig` gains `maxStructures?: number` (default 256, validated as an integer in range). `SimConfig.capacity`
is required and not defaulted, so an optional field with a default is a new convention here; say so in the slice. The constant
becomes an instance field. The sites that read it, all in `sim.ts` at `cf8c5e497`: the constructor allocations (2643,
2768 `sc`, 2783 `2 * sc`), `addStructure` (3197), `fortifyReason` (3664), the id bound check (3626), and the three
`side * MAX_STRUCTURES + s` strides (3506, 7922, 8388). The strides are the dangerous ones: a stride left on the
constant would index the wrong half of `stKnown` in a room with a larger cap and produce a state that **looks fine and
hashes consistently on both peers**, so only a test that fills the table in a cap-512 room sees it. PR 1801's
`structureSlotsFree()` is one more reader and must use the instance field when this lands.

**Snapshot.** A new length rule for the 24 rows. A string rule such as `'structures'` is already spelled correctly by
`kindString`'s `typeof len === 'string'` branch (`snapshot.ts:97`), and `{ structuresTimes: 2 }` for `stKnown` is an object
rule that `kindString`'s `fixed${len.fixed}` fallthrough would not narrow (TypeScript refuses it, so `pnpm typecheck`
catches an object rule left out). The resolvers that must learn the rule are `kindString`, `lengthOf` in
`snapshot-schema.test.ts:49-55`, `runtime-snapshot-schema.test-helper.ts:45` and `expectedLength` in
`runtime-snapshot.ts:455-468` (`RuntimeLength` includes `LengthRule`). The receiver's `maxStructures` for the `stTiles`
bound is already derived from `stAlive.length`, so nothing else in the reader changes. Encoder and reader both take
the column length from the live array, so a cap-512 world round-trips without a format change.

**A cap mismatch is refused late.** The refusal is the column length word, at the first structure column, after earlier
columns were written. `snapshot.ts:678-690` documents that a refusal after the header leaves the target half-written and
the caller must discard it. Entity `capacity` is different: it sits in the header and is checked before any write
(`snapshot.ts:726`). Two options for the slice: (a) a structure-cap header word for parity with `capacity`, which moves
`SNAPSHOT_FORMAT` and the format pin, or (b) keep the column refusal and state that the target is discarded. (b) is
enough while a cap is a function of the map id and a build never meets another build's room.

**Net and room.** No wire change. The room does not carry the cap: like `capacity`, it is a pure function of the map id
and the shipped data, which `buildMatchWorld` evaluates on both peers, on the Worker's side the room never builds a sim.
The frames file and the replay verifier work from the config's map id (GH-1398), so they should derive the same number from the same shipped data; the slice confirms it with a replay of a cap-512 room.
Caveat shared with `capacity`: changing a shipped map's `structure_cap` after recordings exist changes the hash of
those recordings' worlds, so a cap is set when a map opens and not edited after.

## 5. Cost

All estimates unless marked measured. Typed bytes are the schema's, so they are exact for the raw snapshot.

| Cap | Structure slots added | Raw snapshot added | Share of the 1 MiB raw cap | Memory added |
|---|---|---|---|---|
| 256 (today) | 0 | 0 | 0 | 0 |
| 512 | 256 | 17,408 B | 1.7% | 17 KB |
| 1024 | 768 | 52,224 B | 5.0% | 52 KB |

- **Per unit slot for comparison:** about 469 B (M0, measured). A structure slot is 68 B, about 14.5% of that.
  Doubling unit capacity from 512 to 1024 added 240 KB raw in the same audit; the structure cap at its maximum adds
  about a fifth of that.
- **Gzip:** not measured. The extra slots hold their default until structures exist (zero for most columns, -1 for `stProducesFor`, `stExitX`,
  `stExitY`, `stChargeBy`, `stOwner` and `stKit`), which are long runs gzip handles at close to nothing, so
  the compressed cost should be well under the raw one. A number needs a run (section 8).
- **Tick time:** none from the loops, which run to `structureCount_`. `hash()` walks whole arrays: up to about 13 x cap element reads
  per hash tick when every deferred block is on (3,328 at 256, 13,312 at 1024; a few tens of microseconds, and only every
  `hashEveryTicks`). Not measured.
- **Flow-field and per-tile cost:** none. The cap does not change a tile array; `structureOfTile` is per tile.

## 6. The field-works slot churn (GH-1798, PR 1801)

A raised cap does **not** fix it. The M0 audit reproduced it: in a KDF v KDF field-works room, raising a
`kdf_aid_post`, waiting for the stake, cancelling and repeating burns one id per cycle for about 1 logistics, and at the
cap `addStructure` throws out of the tick (cycle 224 on `milh_flats_l`). A bigger table only moves the cliff:
about `cap - N` cycles, so about 56 at N = 200 with 256 slots and about 824 with 1024. One seat can still use up the
table, just more slowly. The fix is PR 1801: `applyConstruct` refuses a new site with `no_structure_slot` when
`structureSlotsFree()` (ids left, minus one held by each unstaked live site) is zero, the runtime refunds the charge,
and `tryStake` waits instead of throwing. That turns a crash into a refusal. With a per-room cap the same guard reads
the instance cap; nothing else about it changes.

What the cap does change for field works: the number of works a room can raise before the refusal. On a dense map
that is the difference between a room that refuses after about 56 stake-and-cancel cycles and one that refuses after
hundreds. That is a tuning choice, not a safety property. If the lead wants the churn **bounded** rather than merely
refused, the existing pattern is a per-side count of accepted placements, as `SETUP_PLACEMENTS_PER_SIDE` is for
`fortify`; it is a separate slice and is not specified here.

## 7. The flag set-up allowance (36 a side over a match)

The kit (`SETUP_KIT`, `packages/data/src/versus.ts:329`) is 12 hesco + 4 sandbag posts + 2 t_wall = 18 live pieces a
side. `unfortify` refunds the allowance but **not the id**, so a side can place up to
`SETUP_PLACEMENTS_PER_SIDE = 36` pieces over a match (`tuning.ts:649`), and both sides 72. The id cost, from the M0
audit's table:

| Cap | N authored | Free ids (cap - N) | Both sides, full kit, no churn | Both sides, full churn | Fits? |
|---|---|---|---|---|---|
| 256 | 200 | 56 | 36 (20 spare) | 72 | no: 16 short under full churn |
| 256 | 184 | 72 | 36 | 72 | yes, exactly: the design ceiling M0 named |
| 320 | 200 | 120 | 36 | 72 | yes (48 spare) |
| 512 | 200 | 312 | 36 | 72 | yes (240 spare) |

A flag room is a mirror-class room and stands no camps, so none is counted (an economy or camp-mode room adds 2, and
does not take the kit).

The sizing rule that falls out, for any map whose rules file turns flag set-up on:

`structure_cap >= structures_from_grid + 2 * SETUP_PLACEMENTS_PER_SIDE`

which at N = 200 is 272, so 320 or 512 is the honest choice.

This rule **already exists in part**, as a vitest: `tools/src/validate_versus_modes.test.ts:935` asserts
`structureCount + 2 * SETUP_PLACEMENTS_PER_SIDE <= 256` for a hand list of the five flag maps (`FIVE`, line 902),
measured through `buildMatchWorld`, which is more faithful than a `parseMap` count. The slice should generalise that
check, not invent a second one: replace the literal with the room's cap, and drive it from the maps that have a
`flag_setup` block. Two facts to design around: `flag_setup` lives in the **mode** file (`data/versus/modes/<map>.json`),
not in the rules file, and `milh_flats` has a flag-setup mode file and **no** rules file, so the check must cover a
defaulted cap (256) as well as an explicit `structure_cap`. The check needs an input that makes it fail, run and named
in the commit message: a cap one below the sum. (This week flag mode stays closed on new maps under D6, so the check
protects the day it opens; it is not urgent.)

## 8. What the code slice would have to prove (not done, no code this week)

A determinism review (a sim-guard pass) should check, in order:

1. **Default room, byte for byte.** A 256-cap world hashes and encodes exactly as today: `pnpm test:determinism`, the
   golden hash unchanged, and `pnpm snapshot:witness` unchanged **except** for the schema digest, which moves once
   because the length rule is spelled differently. The snapshot format pin (`snapshot-witness.test.ts:406`) hashes every
   encoded byte, header digest included, so it moves even for a 256 world: expect a "Was <n>" line there, not only a
   digest literal, in the same commit with the reason.
2. **No float, no `Math.*`, no `Date.*`, no RNG** is introduced: the cap is an integer from data. No per-entity RNG
   stream is indexed by structure today (to be confirmed by a grep for structure-indexed `rng`).
3. **Invariant 4.** The cap flows data -> `buildMatchWorld` -> `SimConfig`. It is never a command field and never
   written from outside the sim after construction.
4. **A cap-512 world fills.** A test that fills a cap-512 room past 256 structures with **`fwLive` and `setupLive` both
   on**, so that `stKnown`'s layout and `stKit`'s length enter `hash()` (without those flags the length-sensitive folds
   are off and the test proves less). It latches a side-0 id above 255 while side 1 has one latched, so a stride left on
   the constant makes the two halves collide; calls `structureKnownTo` (3506, which has no bound check today) with
   `s >= structureCount_`; round-trips a snapshot; and adds the missing test of the `too many structures` throw at a
   non-default cap (nothing tests that throw today).
5. **Refusal on mismatch.** A restore into a world of another cap fails with the length-word message, and the test
   states that the target is then discarded (section 4).
6. **The readers of the literal 256.** `tools/src/rujm_sawda_redo.test.ts:431` and `tools/src/wadi_tarfan_l_redo.test.ts:628`
   read `const MAX_STRUCTURES = (\d+);` out of `sim.ts` source and break the moment the constant moves.
   `tools/src/validate_versus_modes.test.ts:935-939` hard-codes `toBeLessThanOrEqual(256)` with a comment, and
   `setup-kit.test.ts:231-237` fills exactly 256 (`toBe(256)`). The slice exports a default and updates all four (or
   uses `versusStructureCapOf`). Also fix the literal in the doc comments (`sim.ts` 2292, 2558 `[side * 256 + s]`, 7902;
   `tuning.ts:648`): no code outside the sim indexes `known` today.
7. **Falsification.** Each new check gets the input that makes it fail, run: the stride (a stride on the constant), the
   `validate:data` sizing rule (a cap one below), the length-word refusal (a cap-256 reader on a cap-512 writer's
   bytes), and the schema (a row left on `fixed256`).

**Not measured, and why.** Gzip of the extra columns at each cap; `hash()` time at 1024; whether any structure-indexed
RNG exists; the witness pins' dependence on the digest. All are cheap to run once there is a branch, and none is
needed to choose between the options.

## 9. Recommendation and sequencing

1. Land PR 1801 first (the refusal), as it stands.
2. If the lead wants the dense 96x96 maps to carry flag set-up, do option B with `structure_cap` 320 for N up to 248
   (320 - 72; a flag room stands no camps) and 512 beyond, as one R4 slice with a sim-guard review, **after** the maps' real N is known (M1, GH-1791).
3. Otherwise do nothing: option D plus 1801 is enough for every shipped room and for any new map at or below N = 184.
   The staged redos already exceed that ceiling (222 structures for the Rujm Sawda redo and 188 for the Wadi Tarfan large
   redo, per their tests), so if either is to carry flag set-up it needs option B.
4. Do not raise the constant globally (option A) and do not add id reuse (option C) as a way to solve a cap problem.

**Decisions for the lead:** whether the maximum is 1024 (the `capacity` bound) or lower; whether `structure_cap` lives
in the rules file (recommended, the precedent) or in the room config (explicit in recordings, but then client-reachable
and needing its own validation); and whether the `validate:data` sizing rule ships with the first cap or waits for
flag mode to open on a large map.
