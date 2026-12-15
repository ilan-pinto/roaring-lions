# Formation seat order: seat a rank by where its members stand (GH-2228)

Status: **design, for the lead's ruling.** Nothing here is built. Refs GH-2228, GH-2226 (the lead's "B2", 14 Dec), GH-859.

## 1. The defect, in one paragraph

`assignTemplate` (`packages/sim/src/formation-template.ts`) fills each element's slots in a fixed order: for a rank, lateral 0, +s, -s, +2s, -2s and so on. `sortMembers` hands members to that order by element, class position, then **entity id**. Nothing reads where a member stands. The frame's lateral axis turns with the approach, but a force's id order does not. On Tel Marum's south seat, the id order of the KDF hulls matches their left-to-right order. On the north seat it is exactly reversed, so every hull drives across the rank to its slot. They jam (separation-waiting rises from 16% to 49%), bunch to under 2 tiles, and the six ZU-23 trucks pin them (Lavi pinned rises from 4% to 28%). A player on that seat sees the tanks criss-cross on an Attack order. The full measurements are in GH-2228.

**Doctrine agrees that seats are positional.** The tank-platoon manual (`vehicle-movement` skill, `references/tactics.md` §2) says individual tanks "should always occupy the same relative position within a formation". The fire-team wedge keeps its men's positions through a move (`infantry-movement` skill). Nobody in a real platoon crosses the line to reach a seat that a neighbour is closer to.

## 2. Facts any fix must respect

1. **Three callers, two kinds.** `sim.ts:5903` and `sim.ts:5931` call `assignTemplate` at ORDER time, once per checkpoint leg and once for the final slots. `start-layout.ts:228` calls it at tick 0, for the starting force of every mission whose `start_layout` is `assembly` (46 of the 49 shipped missions; the other 3 are `authored`). Nothing calls it per tick.
2. **`StartBody` extends `TemplateUnit` and already has `x`/`y`** (Q16.16, the authored position). The throwaway prototype added optional `x`/`y` to `TemplateUnit`. That would silently switch the start layout to position seating and move every assembled mission's opening (46 missions). A fix must use a separately named, explicit opt-in.
3. **Legs.** `column.json` marches on checkpoints (`legs: true`). Each leg's `assignTemplate` uses the previous checkpoint as `from`. A member starts leg k+1 at its leg-k slot, not where it stands now. `attack.json` and `ambush.json` are `legs: false`, one assignment.
4. **Shapes.**
   - `rank` is the Attack, plus the Column's and Ambush's aircraft and medic rows.
   - `files` is the Column.
   - `ring` is the Ambush's foot element, seated by van der Corput `spreadOrder`.
   - `point` is the Column's recon, one or two members.
5. **Domains.** A slot was judged usable for a member's DOMAIN (foot or vehicle reach) and TRACK. Swapping two members of the same element, domain and track keeps every taken tile usable. Swapping across domains does not.
6. **Who else issues formation orders.** No shipped mission authors one: `data/missions` has no `formation`. The versus computer commander may order a formation where the room allows it (GH-1097, `packages/app/src/net/computer/view.ts`). So skirmish and versus computer play moves with any fix. Campaign play does not, beyond the start layout, which stays untouched (fact 2).
7. **The HUD schematic** (`templateOffsets`) has no positions. It keeps today's id order and stays byte-identical.

## 3. Options

### A. Seat by position along the approach (recommended)

After `fill` has chosen the set of tiles, re-pair members and slots within each `(element, domain, track)` group of a `rank` or `files` element. No tile changes; only who stands on which.

- **Rank:** sort members by their lateral key, `across = -dy·x + dx·y`. Here `(dx, dy)` is the TRUE approach, click minus from, in integer tiles, and `(x, y)` is the member's position in Q16.16. Sort slots by the same key on their tile centres. Pair the k-th member with the k-th slot.
  - The true approach, not the axis the frame snaps to: the prototype's first version keyed on the snapped axis and made milh_flats_l and rujm_sawda WORSE, 14 and 21 crossings, because a diagonal approach reorders under the snap.
  - Within a multi-row rank, key slots by `across` first, then front row first.
- **Files (the Column):** each file is a lane. Members are sorted by `across` and dealt to files left to right, then within a file by `along = dx·x + dy·y`, most forward first: whoever is ahead leads the file. Slots get the same keys.
- **Ties:** equal `across` (two members one behind the other) break on `along`, most forward first, then on entity id. Every key is integer; nothing reads `Math.*`. With `|dx|, |dy|` under 256 and Q16.16 coordinates under 2^24, `|across|` stays under 2^33. That is exact in a JS number, the same arithmetic the sim already does for integer tile maths, and needs no `fx.mul`.
- **Legs:** leg 0 keys members by their live positions (`posX`/`posY`). Leg k keys them by their slot in leg k-1, where they will actually stand. The final assignment keys from the last leg's slots. One small map per leg, built at order time (fact 1). The prototype keyed every leg on live positions, which is wrong for a Column that turns at a checkpoint.
- **Opt-in:** a new `TemplateInput.seatBy: 'id' | 'position'` field, plus `TemplateUnit.standX/standY` (Q16.16). Neither name collides with `StartBody`'s `x`/`y`. The two order-path calls in `sim.ts` pass `'position'`; `start-layout.ts` passes nothing (default `'id'`), so its output is byte-identical.
- **Ring:** left as it is in this slice. Seating a ring by angle needs an integer angular comparator (quadrant plus cross product, no trig). It is a second, smaller change, and the Ambush is a foot ring whose members walk in from the same side. It could follow as A-ring if a census shows crossings there.

**Sim cost.** Order time only, never per tick. Per leg, one sort of at most the group size (the order already caps it) per element group: O(n log n), n ≤ 24 in practice. It allocates one index array and one key array per group per order, the same kind of order-time allocation `assignTemplate` already makes (`Map`s, `Uint8Array`s). Nothing is added to the per-tick loop, the snapshot or the hash: the seat is derived from inputs and stored in the existing group slots.

**Guarantee.** For a single-row rank the 1D sorted pairing is crossing-free, and it minimises the total lateral travel. For files, no two members swap lanes, and no member overtakes another in its file. This is the "Done means" of GH-2228: no crossing from either seat on any approach.

### B. Mirror only

Keep id order, but per element group choose between today's slot order and its mirror (laterals negated). Pick the one with fewer crossings, with ties going to today's.

- **Cost:** two counts of at most n² pairs at order time.
- **What it fixes:** the full reversal, which is exactly Tel Marum's north seat, and nothing it does not need to touch: where id order already matches, no pin moves.
- **What it leaves:** partial scrambles. These are the beit census (8 to 10 crossings of 21) and the diagonal approaches. It fails "no crossing on any approach".
- Cheaper to review, but it leaves a known defect in place.

### C. Minimum-distance matching

Pair members and slots by a minimum total Euclidean distance (Hungarian, O(n³)). In the plane, a minimum-weight matching has no crossing straight paths, so it covers ranks, files and rings at once.

It needs a fixed-point square root and deterministic tie-breaking inside the Hungarian steps. Both are real review cost and a determinism risk, and it buys little: on a rank, A's sort is already optimal and crossing-free. Not recommended unless A-ring proves necessary and messy.

### D. Stable seats (later, optional)

Doctrine's "same relative position" taken literally: store each member's seat index in a new group column on the first formed order, and re-use it on later orders, mirrored when the approach turns more than 90°.

- **What it avoids:** reshuffling after a member is lost. Option A already reproduces the same seats when a formed group is re-ordered in roughly the same direction, so this matters less.
- **What it costs:** a new snapshot row, which moves the snapshot schema digest and with it the epoch, and a `fmForget` unwind.
- Worth it only if play shows reshuffles. Not in this slice.

## 4. What moves, per option

| | A (position seating) | B (mirror only) | C (matching) |
|---|---|---|---|
| `FORMATION_WORLD_PIN` (`determinism.test.ts`) | moves (the prototype moved it) | moves only if its world has a reversed group | moves |
| Formation literal pins | about 9 tests in 4 files moved for the prototype (rank only); files add the Column's | fewer | most |
| Snapshot schema digest | no (no new row) | no | no |
| `SIM_EPOCH_RECORD` | epoch bump with a history line (a golden pin moves: header rule). One bump per promotion: it takes the window's bump, shared with any other sim change landing for the same promotion | same | same |
| The sim content fingerprint | no data change | no | no |
| Start layout (46 assembled missions) | byte-identical (opt-in absent) | byte-identical if the opt-in is kept | byte-identical if kept |
| `pnpm playtest` ladder | unchanged (no mission issues a formation order): must be shown, not assumed | unchanged | unchanged |
| Versus computer (skirmish, versus) | changes where the commander orders a formation | same, less | same |
| S4, no-formation arm | byte-identical (the prototype: tel_marum, 576 games) | byte-identical | byte-identical |
| S4, formation arms | every placed and mirror cell must be re-read | fewer cells move | every cell |

## 5. How to falsify it (each red first)

1. **The mirrored-seat test, which fails today.** Five ground vehicles with ids ascending west to east stand in a line. Order an Attack due south, then the mirror world due north. Assert zero crossings on both: for every pair, the left-right order where they stand equals the left-right order of their slots.
   - Today the south-facing case reads 10 crossings of 10 pairs: red.
   - With A: 0 on both.
2. **An approach sweep.** All 8 eighth-turn approaches, plus two diagonals off the axis (for example 3:1). The ids are dealt in every permutation of 4 (24 deals) on a fixed set of positions. Zero crossings in every case. This catches a key built on the snapped axis, as the prototype's first version was.
3. **The Column's legs.** A route with one 90° bend and `legs: true`. There must be no lane swap or overtaking between consecutive checkpoints.
   - Mutation: key every leg on live positions, as the prototype did. The test must go red.
4. **One-line mutations of the implementation** (the CLAUDE.md habit):
   - seat key back to id: tests 1 and 2 red;
   - `across` sign flipped: test 1 red on both worlds;
   - tie-break `along` removed: a constructed tie, two hulls one behind the other, red.
5. **Invariance.**
   - `startLayout` output for every shipped assembled mission is byte-identical to dev. A digest over the 46 openings, pinned in the slice.
   - `templateOffsets` is unchanged.
   - The no-formation probe arm is byte-identical.

Gates for the build slice:
- `pnpm factory:verify`;
- `pnpm test:determinism` ×3;
- sim-guard review (R4);
- the epoch history line;
- `pnpm playtest` read for an unchanged ladder;
- the computer tests (`tools/src/computer_group_march.test.ts`, `packages/app/src/net/computer/*.test.ts`);
- `pnpm s4:gate` per §6.

## 6. Tel Marum, and the S4 it must pass

**The honest expectation: the fix alone does not reopen Tel Marum.** The prototype (option A, rank only, live positions) on dev f7df96a1e, set A 31000–31191:

Each figure is the gate's own reading: the reported end's win share, base (no formation) → Attack.

| cell | dev | prototype |
|---|---|---|
| tel_marum Sarim friendly, placed (friendly end) | 43.2 → 87.5 TRIP | 43.2 → 68.8 TRIP |
| tel_marum KDF friendly, placed (friendly end) | 52.1 → 66.4 TRIP (sets A+B pooled) | 55.2 → 68.2 TRIP (set A) |
| wadi_tarfan KDF friendly, placed (hostile end; open today) | 46.4 → 52.6 PASS | 46.4 → 56.8 RERUN |
| beit_sahwan_outskirts Sarim friendly (probe-only; the friendly end's share) | 84.4 → 68.2 PASS (base outside) | 84.4 → 6.8 TRIP (the gate printed the hostile end: 15.6 → 93.2) |
| milh_flats_l KDF friendly (probe-only; hostile end) | 60.4 → 69.3 PASS (base outside) | 60.4 → 74.0 TRIP |

- **What the crossing is worth.** About 19 of the 44 points of Tel Marum's Sarim-friendly trip.
- **The lever also cuts the other way.** An uncrossed armour rank is a strong weapon: beit moves by 77 points. So the fix can trip a cell that is open today (wadi_tarfan). S4 is read before the fix merges, not after.

The sequence that could reopen B2's rooms:
1. **Build A** as its own R4 slice, and read S4 (b) on FRESH seeds over every offered cell plus the closed Tel Marum cells:
   - **set A** 34000–34191;
   - **set B** 34192–34383, for every RERUN.

   34000–34383 appears nowhere in the repository or the factory notes. The seed sets used so far are 0–383, 6000.., 29000–29383, 31000–31383 and 32000–32047. The builder confirms the block is still unused on the day.
2. **Tel Marum's ECONOMY cells.** The lead closed economy rooms on 5 Nov and placed rooms on 14 Dec. Read them with the probe's economy start, both arms in ONE invocation, because the per-seed files do not record `--start` (M-6 in `sim-and-orders.md`), so the gate cannot pair them otherwise.
3. **If Tel Marum still trips**, which the prototype says it will:
   - diagnose the remainder with the same instruments as GH-2226: one-end arms and class ablations on the fixed build, on seeds 35000–35383;
   - then propose a second lever, as its own design. Candidates: the Attack's armour `spacing` against area fire, or the rank's dress at contact.

   Reopening stays the lead's call. It needs both Tel Marum placed cells and both economy cells to PASS, then `formations_closed_in` back to `[]` in `data/versus/tel_marum.json`, with its own release note.
4. **beit_sahwan_outskirts and milh_flats_l** stay mirror-only (the 14 Dec condition on `FACTION_MATCHUP_MAPS`). The fix's S4 reading of their faction cells is a report, not a gate, until one is proposed for faction rooms.

## 7. The question for the lead

**Recommendation: A.** Seat rank and files members by where they stand across the true approach, chained through the Column's legs, as an explicit opt-in so the start layout of every mission stays byte-identical. Build it as one R4 slice after this promotion, with the falsifications in §5. Read S4 on fresh seeds 34000–34383 before it merges. Tel Marum's rooms stay closed until both its placed and economy cells pass, which will very likely need a second lever after this one.

**Alternative: B (mirror only).** It moves fewer pins and fixes exactly Tel Marum's north seat, but leaves partial crossings on diagonal approaches and on maps like beit.

The decision asked: build A for every formation at once, or B?
