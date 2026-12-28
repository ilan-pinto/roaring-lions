# EOD defuse and mission-declared IEDs: a design (GH-2791, part of GH-7)

Status: **BUILT.** The lead accepted D1 to D14 on 20 Dec 2026, and slices S1 to S6 are on `dev` (read at 1676c8bc8,
28 Dec). The text below is the design as proposed; the rules as built are in `docs/agent-notes/sim-and-orders.md`,
"Explosive devices". Where the build differs:
- **Stop on find** (4.3, D14) does not keep the unit's other orders: waypoints, attack-move, stance, garrison or board goal,
  ordered target, formation, and a medic's or repairer's job are dropped. A demolish or tunnel-charge order stays.
- A defuse team walks to the device's own tile or a neighbour (6.1).
- Garrisoning, boarding or going below ground **ends** the order; 6.2 had the clock reset.
- A Shift-appended move to a team still walking queues behind and does not cancel the defuse (6.1 says any later move does),
  and that leg is never walked today (open, GH-3289).
- Men the blast wounds survive that blast, and a soft trigger whose type has wounded men draws from its own unit stream.
- The validator also refuses a device on a garrisonable building's exit tile or near the officer's start, and a type a
  defuse team could set off on its stopping tick.
- Only the pilot has devices; the other missions of 7.1 have none.
Issue: GH-2791. Parent: GH-7 ("EOD: `defuse` and `breach` abilities").
Date: 2026-12-20. Author: a factory builder (Claude).
Read for it: GDD §2 (the Marj Strip), §4 (phases 5 and 6, and "carry-over is the system"), §5 (the `ambush` stance);
`docs/campaign/storyline.md` and `docs/campaign/the_long_ground/arc-outline.md` (the Ashwar Front's doctrine);
`docs/superpowers/specs/2026-08-18-tunnel-subsystem-design.md`; the `explosion-physics` and `infantry-movement` skills.

**Scope of this document.** It designs a game mechanic: a hidden hazard with a trigger radius, a contact ladder, a blast
and a clock. It names no real-world method for making, placing, triggering or neutralising an explosive device, and the
build must not add one to code comments, data or player text either. The words "device" and "defuse" mean the game's
abstractions and nothing more.

---

## 0. The answer in brief

- **Breach ships, as an AI rule, not as the ability.** The sim's breach is a wall-cutting rule for every ground unit of a
  side no person holds. The `breach` ability is declared by one unit and read only by the dock's tag. `defuse` is in the
  ability enum and read by nothing (section 1).
- **IEDs are a mission-declared hazard**, a new `devices` block beside `structures`. Each placement names a type from a
  new `data/devices.json` (section 3).
  - A device is not a unit. It lives in its own struct-of-arrays table, the way tunnels do, with its own per-device random
    stream. Every column folds into the hash only once a device exists, so no shipped world changes digest.
- **Spotting is deterministic.**
  - A per-side contact ladder, copied from the tunnel ladder, carries a device from unseen to suspected to identified (section 4).
    - A `defuse` carrier within 4 tiles with a clear line identifies at once, and a unit that finds a device on its way
      stops short of it (decision D14).
    - Other eyes accrue contact slowly; they help a watcher that is standing still, not a column on the march.
    - A device whose tag is in the ledger's `intel.marked_positions` starts identified. That is the recon carry-over GDD §4
      promises ("casualties from unmarked IEDs").
  - Detection uses no random draws.
- **A device fires once,** on the tick a ground unit of the opposing side stands inside its trigger radius. Soft targets
  take the existing in-place splash. The unit that set it off, if it is a hull, takes a penetration roll drawn from the
  DEVICE's stream (section 5).
- **Defuse is a timed, exposed action** (section 6). Its template is the tunnel charge.
  - A `defuse` carrier is ordered onto an identified device and kneels in the open beside it.
  - The clock runs only while the carrier is in range, stationary, unpinned, not displaced, not garrisoned and above ground.
  - It costs 15 s a device by default, the team's exposure to whoever covers the device, and the escort that exposure demands.
- **Build:** four R4 sim slices, one R3 presentation slice and one mission slice, each with its gates (section 9).
  **Fourteen decisions for the lead** close the document (section 11).

---

## 1. What ships on dev today

### 1.1 Breach

- **The rule.** `selectBreachTarget`, `packages/sim/src/sim.ts:8757`, is called from `stepCombat` at
  `packages/sim/src/sim.ts:9190`. A unit that wants a wall opened shoots the structure with every weapon whose `STRUCT_DAMAGE`
  class is not zero, until the structure is destroyed.
- **Its constants** (`packages/sim/src/structures.ts`):
  - `BREACH_RANGE_SQ = 409600`, 6.25 tile², so 2.5 tiles (`:585`);
  - `BREACH_TILES = 3`, the scan window (`:587`);
  - `BREACH_DETOUR_SLACK = 100`, ten orthogonal tiles of detour before cutting beats walking round (`:592`).
- **When it runs:**
  - only for a side no person holds (`sim.ts:8765`);
  - only for a unit with a goal: since GH-1907, an enemy nobody ordered cuts nothing, and a mission opts a placement in with
    `stance: { kind: "breach" }` (`packages/sim/src/mission.ts:4321`), an attack-move onto its own tile;
  - only when the unit is not distracted: a target it can shoot without the line crossing a low structure keeps it
    firing at that target instead (`sim.ts:9180-9190`);
  - never for an aircraft;
  - only for a unit on the move whose route costs more than the straight line plus the slack, or one under an attack-move.
- **The structures it opens:** a living structure tile inside the window and within 2.5 tiles that has:
  - `garrisonSlots === 0`, so walls and fences, never houses;
  - `roePenalty < PROTECTED_ROE` (20, `structures.ts:578`);
  - no occupants;
  - an owner other than the unit's own side.

  Among those it picks the panel nearest the goal, ties broken by tile index.
- **What it does not do.** It never makes a hole in a building: a garrisonable building is never a candidate. A player's
  side never breaches by this rule, and the player's way to open a structure is `demolish`, which levels it. GH-7's
  "open a wall without levelling the whole building" is met for walls on the AI's side only.

### 1.2 The `breach` and `defuse` abilities

- **`breach`.** It is in the unit schema's ability enum (`data/schemas/unit.schema.json:619`).
  - `demo_squad` declares it (`data/units/kdf/demo_squad.json:35`).
  - The only reader is the dock's ability tag table, `packages/app/src/ui/dock-model.ts:179` (`dock.tag.breach`). The sim's
    `abilities.includes(...)` list in `sim.ts` (lines 1093-1141) never reads `breach`; the breach rule above applies to
    every eligible unit whatever it declares.
  - `breach_team` (Tzinah) does not declare it.
- **`defuse`.** It is in the same enum (`unit.schema.json:620`). No unit declares it and no code reads it. Two documents
  already record it as inert: `docs/campaign/special_units/design.md:246` and the E6 design.

### 1.3 What stands in for IEDs today

- **The `charge_squad` proxy.** `charge_squad` (`data/units/enemy/charge_squad.json`) is a two-figure Ashwar unit with the
  `kamikaze` ability and a `demolition` weapon: damage 420, penetration 120, splash 1.6 tiles. The Jurf Nadi arc outline
  says "`charge_squad` placements are the IEDs".
- **Where it is placed:** 15 shipped missions, every one Ashwar.
- **Why it is not an IED:** it is a walking bomb. It is seen like any unit and runs at an identified target. It cannot be
  found, marked in an earlier mission, avoided or defused.

### 1.4 The shipped mechanics this design reuses

| Need | Shipped precedent | Where |
|---|---|---|
| A hidden thing found by a per-side contact ladder | the tunnel route ladder (`tnContact`, `tnContactState`) | `sim.ts` around 8110-8190; thresholds `SUSPECTED_AT`, `IDENTIFIED_AT`, `LOST_AT`, `K_DETECT` in `tuning.ts:8-13` |
| A timed, exposed action at a place | the tunnel charge (`stepTunnelCharge`, `chargeTicks`, `CHARGE_SECONDS = 8`, `CHARGE_RANGE_SQ`) | `sim.ts`, `tunnels.ts:48-53` |
| A blast with no shooter | `splashDirect(x, y, splash, dmg, supp, by, exclude, weaponId)`, `by = -1` allowed | `sim.ts:10101` |
| A one-shot charge against a hull | the kamikaze terminal strike: `penZ` against `armorSide`, one draw, `penetrationHpCost`, `rollComponent` | `sim.ts` around 12338-12376 |
| Optional columns that leave old worlds' digests alone | `woundLive`, `fmLive`, `tnOrderLive` | `sim.ts:2031`, `2149`, `2284` |
| A ledger key that pre-reveals across missions | `intel.marked_positions` (tags) | `packages/sim/src/mission.ts:203`, `:1411` |
| A mission-owned placement list | `structures` | `mission.schema.json` |

---

## 2. Design rules

1. **A device is not a unit.** A unit-shaped device would need a carve-out in every system that walks units:
   - target selection, kamikaze cueing, `destroy_all`, annihilation;
   - Conduct, `unitLost` alerts, formations, wounds, the snapshot.

   The swarm and the carrier each taught that lesson once. A device gets its own table, as a tunnel does.
2. **Its randomness is its own.** A device draws only from its own stream, a second `Rng` with `MAX_DEVICES` slots seeded
   from the world seed XOR a fixed salt (`DEVICE_RNG_SALT`). The salt is load-bearing: `Rng` seeds slot `i` from the seed
   and `i` alone (`packages/sim/src/rng.ts:31`), so without it device stream `k` would replay unit stream `k`. It draws nowhere else, and
   nothing else draws from it.
3. **A world without devices keeps its state hash.** Every new column folds into `hash()` only behind `devLive`, set when
   the first device is placed and never cleared. That includes the device `Rng`'s state. A world with no devices places
   none, so its `hash()` is unchanged, the golden one included. The snapshot schema digest is a different matter: its rows
   are encoded for every world, so it does move, and the sim epoch moves with it (section 8).
4. **Integers and Q16.16 only.**
   - Data is authored in seconds and tiles and converted at load: ticks by `fx.mul(fx.from(s), fx.fromInt(TICKS_PER_SECOND))`,
     the `demolition_time_s` precedent; radii as squared Q16.16.
   - No `Math.*` and no `Date.*`.
   - The detection term uses `fx.expNeg`, as the tunnel ladder does.
5. **Commands in, events out.** The player's only verb is a `defuse` command. The sim reports `deviceContact`,
   `deviceDetonated` and `deviceDefused` events, and the renderer, audio and HUD subscribe to them.
6. **Not in versus.** Devices are mission data and a versus room has no mission. `cleanCommand` learns the `defuse` kind so
   a later co-op room can carry it, and a versus room drops it the way it drops fire support.

---

## 3. Data and schema

### 3.1 Device types: `data/devices.json`, new

This file is validated by a new `data/schemas/device.schema.json` and registered in `@lions/data`, with an `index.test.ts`
pin like `vfxEmitters`. The fields:

| Field | Type | Meaning | Proposed first type `roadside_charge` |
|---|---|---|---|
| `trigger_radius_tiles` | number, 0.25-2 | A unit of the opposing side whose centroid comes this close sets it off | 0.75 |
| `splash_tiles` | number | The blast's radius for `splashDirect`, and the drawn ring | 1.6 (the `charge_squad` vest's) |
| `damage` | number | Soft-target damage at the centre, linear falloff (`splashDirect`) | 420 |
| `penetration` | number | Rolled against the triggering hull's armour (section 5) | 120 |
| `suppression` | number | Suppression dealt in the splash | 90 |
| `signature` | number, 0-1 | How easily eyes find it (section 4) | 0.15 |
| `munition` | key of `data/vfx/munitions.json` | What the renderer draws | `demolition` |

The first type borrows the `charge_squad` vest's numbers on purpose: it reuses a blast the backtest and the campaign have
already lived with. No real-world charge size is claimed. The drawn ring equals `splash_tiles` (rule 1 of the
explosion-physics skill).

### 3.2 Placements: `devices` in `mission.schema.json`, new, optional

```json
"devices": [
  { "type": "roadside_charge", "at": [21, 30], "tag": "jn_belt_1" }
]
```

- **`type`** is a `data/devices.json` key.
- **`at`** is a tile.
- **`tag`** is optional, unique within the mission, and the key the ledger reveals by (section 4.3).
- **Owner and limits.** Every device belongs to the mission's enemy side (side 1) in v1. A mission may declare at most
  `MAX_DEVICES` (16, `MAX_TUNNELS`' size).

The block belongs on the mission, not the map, for the reason `structures` does. A map's grid is shared by every mission
that names it, and Jurf Nadi's map alone hosts three.

### 3.3 Unit data

- **`defuse_time_s`**, new, on `unit.schema.json`: a number, at least 0.5, defaulting to 15. It is seconds of held work per
  device, the `demolition_time_s` and `tunnel_charge_time_s` shape.
- **The `defuse` ability** goes on one KDF engineer unit (decision D1).

### 3.4 `validate:data` rules, new, in `tools/validate_devices.mjs`

1. The type exists, and the tag is unique.
2. `at` is inside the map and on an open tile:
   - no building, `^` or `#`;
   - not inside a structure footprint the mission raises.
3. No device lies within 4 tiles of a `starting_force` placement or of the player's start. A device is never a spawn trap.
4. A mission with any device fields a `defuse` carrier: in `starting_force`, on loan, or by a `reinforce` trigger. Otherwise
   its devices can only be walked round or set off.
5. The count is at most `MAX_DEVICES`.
6. A device's `tag` is not also a unit placement tag in the same mission (4.4).

Each rule arrives with a fixture that turns it red (house rule).

---

## 4. Spotting: the device contact ladder

### 4.1 State

| Column | Type | Size | Meaning |
|---|---|---|---|
| `dvContact` | Int32 (Q16.16) | 2 × `MAX_DEVICES` | Confidence, per side and device, in [0, ONE] |
| `dvContactState` | Uint8 | 2 × `MAX_DEVICES` | 0 unseen, 1 suspected, 2 identified |

The device's owner holds state 2 on its own devices from placement.

### 4.2 Each tick, in `stepDetection`, after the tunnel ladder

For each side `s` (0 and 1), and each living device `d` that `s` does not own and has not identified:

1. **Search.** A living, surface, unpinned unit of `s` that carries `defuse` and holds a clear line (`losRay`) to `d`'s tile
   within `DEVICE_SEARCH_RANGE_SQ` (16 tile², so 4 tiles) identifies `d` at once.
2. **Eyes.** Otherwise, every living surface unit of `s` within `DEVICE_EYE_RANGE_SQ` (9 tile², so 3 tiles) with a clear line
   adds strength `optics × signature × falloff`, where `falloff = ONE - dist / 3 tiles`. The contact then rises by
   `c += (1 - c) × (1 - expNeg(K_DEVICE × strength × DT))`.
3. **Thresholds.** `SUSPECTED_AT` and `IDENTIFIED_AT`, the tunnel ladder's own, move the state up and push a `deviceContact`
   event.
4. **No accrual.** Unidentified contact decays by `CONTACT_DECAY`. An **identified device stays identified** (decision D4):
   - A found device is a marked spot on the ground, unlike a route sensed only while a detector holds it.
   - Latching removes the "handover lapsed mid-charge" class of failure that the tunnel ladder still carries (GH-2452).

`K_DEVICE` is a new `tuning.ts` constant. It is fixed by a test that pins timings as literals, not by a formula read back:
- an `inf_squad` at 2 tiles with clear sight reaches suspected in 40-80 ticks (2-4 s) and identified in
  160-260 ticks (8-13 s);
- the same eyes at 3 tiles never identify inside 600 ticks.

The ladder makes no random draws: it is arithmetic over positions, as the tunnel ladder is.

**What eyes can and cannot do.** A column on the march crosses from 3 tiles to a 0.75-tile trigger radius in about 22
ticks at 1.9 tiles a second, far inside the eyes' 160-260-tick window. So eyes alone never save a moving column. They find a
device for a watcher that stands still: an overwatch, a held position, a sniper team. A moving force is protected by the
ledger (4.4) or by a `defuse` carrier at its head (4.3).

### 4.3 Stop on find (decision D14)

At 4 tiles the carrier's search gives a walker about 34 ticks (3.25 tiles at 1.9 a second) before it would be inside the
trigger radius, which is not enough for a player to react. So the tick a side's state for a device becomes identified, every
unit of that side that is moving, on the surface and within `DEVICE_HALT_RANGE_SQ` (25 tile², 5 tiles) of the device halts.
The range is wider than the 4-tile search on purpose, so the finder itself is inside it.
- The halt is `moving = 0` and `fieldRef = -1`, the halt a `halt` order makes. The unit keeps its other orders.
- A unit under a `defuse` order on that device is exempt: it is walking to it on purpose.

This is the "freeze on find" every escort drill teaches, written as a rule of the sim. It runs inside `stepDetection`,
before `stepMovement`, so no unit takes the step that would carry it in. A player who then orders a unit through anyway
has chosen to. A later order is not halted again by the same device.

### 4.4 The ledger marks and reveals devices

This is the clause GDD §4 has had since the start: thorough recon pre-marks, rushed recon finds them the hard way. It uses
the existing key, `intel.marked_positions`, and its existing set; no new ledger key is added. Two pieces of
`MissionRuntime` code are new, because today's marking runs through unit ids and a device has none.

- **Producing a mark.** Today a tag joins `markedThisMission` when any unit of a tagged placement is identified
  (`mission.ts:3300-3306`, through `this.tags`). The new hook sits beside the `tunnelContact` handler that follows it: a
  `deviceContact` event at `identified` for side 0 adds the device's `tag`. A recon mission therefore marks a device by
  finding it, with no objective needed.
- **Reading a mark.** The set is read in the `MissionRuntime` constructor (`mission.ts:1411`, `this.marked`). When `start()`
  places the devices, a device whose `tag` is in it starts at state 2 for side 0.
- **Tags.** Device tags and unit placement tags share the one set, so `validate:data` refuses a device tag equal to a
  placement tag in the same mission (rule 6 of 3.4).
- **Objectives.** A `locate` objective counts tagged units only. It does not count devices unless it is extended, and v1
  does not extend it.

---

## 5. Detonation

`stepDevices` runs once a tick, directly after `stepMovement` (today's tick order is `stepDetection` and `stepCombat` first,
movement later, then `stepTunnelCharge`), so a device answers the position a unit moved to this tick. For each living device in index order:

1. **The trigger.** It is the lowest-id living unit with:
   - a side other than the owner's, and not civilian (decision D5);
   - not airborne, not below ground (`tunnelIn < 0`), not garrisoned, not carried;
   - a centroid within `trigger_radius_tiles`.

   A carried unit's carrier is the one that counts. A wounded man down on the spot (GH-707) does not trigger anything.
   With no trigger, nothing happens.
2. **The direct effect** on the triggering unit:
   - **A soft unit** takes `damage` through `applyDamage(..., by = -1, 'splash', '')`, the `by = -1` path `debugKill` already
     uses. A hull the device kills dies with cause `'direct'`. No new `DeathCause` is added (`sim.ts:1420`); a separate cause
     for the debrief is optional, later.
   - **A hard hull** takes `penZ(penetration, lowest arc)`. Decision D6: the lowest of front, side and rear, the honest stand-in
     for a belly the game has no arc for. Then:
     - one draw from the **device's** stream decides penetration;
     - a penetration costs `penetrationHpCost`;
     - the component roll is given the device's stream too.

       `rollComponent(target, shooter, z)` draws from the shooter's stream today (`sim.ts:9926`). It gains a
       draw-source parameter. Its three callers (`sim.ts:9591`, `9923`, `12364`) pass the shooter, and are byte-identical. **This is the sim-guard review
       point:** no device path may index the unit `Rng` with `-1`.
     - A non-penetration that could have come through restarts the regen delay and suppresses, as the kamikaze branch does.
3. **The splash.** `splashDirect(x, y, splash, damage, suppression, by = -1, exclude = trigger, '')`.
   - `splashDirect` has no side filter (`sim.ts:10101-10120`). It damages every soft unit in the radius, the owner's own
     included, and it suppresses every unit in the radius, hulls included. That is kept, and a test pins it.
   - No damage to structures in v1.
4. **The device is spent.** `dvAlive = 0`, and the formation contact hook is called for the trigger (`fmPend(trigger, x, y)`,
   `sim.ts:6340`), so its formation's drill reacts as it does to fire.
5. **The event.** It is a `deviceDetonated` event, never an `impact` with `shooter` -1. Two readers index
   `e.shooter` on an `impact`: the renderer's jolt (`ThreeRenderer.ts:7181`) and `kill-cause.ts:112` (`isKamikaze`). The
   convention that every roll is on an event (`sim.ts:1431`) is kept, because the event carries the hull roll in full:
   device, tile, trigger unit, and for a hull `effectiveArmor`, `penetration`, `pPen`, `roll` and `penetrated`, as `impact`
   does. The readers to teach are the renderer (the blast and decal), audio, `kill-cause.ts` (a device cause in the loss
   feed) and the debug roll overlay.
6. **Kill credit.** `by = -1` credits nobody:
   - no veterancy, no Conduct cost to the player, and the `unitLost` alert fires (it is not gated on `by`);
   - a civilian killed by an enemy device is not a player's Conduct loss.

One device fires at most once. A unit inside two radii sets both off in index order, each with its own stream.

---

## 6. Defuse

### 6.1 The order

`{ kind: 'defuse'; ids: number[]; device: number }` is new in `Command`. It:
- is added to `SETUP_REFUSED_KINDS`, like `chargeTunnel`;
- is cleaned by `cleanCommand` and dropped in versus rooms.

`applyCommands` filters `ids` to `canDefuse` units, as `chargeTunnel` filters on `canTunnelCharge`. For each, it:
- leaves any structure;
- sets `defuseOrder[id] = device` and `defuseTicks[id] = 0`, clearing `chargeOrder` and `demolishOrder`;
- walks the unit to the nearest open tile beside the device (`nearestOpenTile`, the carrier's own mask).

The app offers the order only on a device side 0 has identified. The sim enforces the same gate, as it does for tunnels.

**Cancelling.** `defuseOrder` and `defuseTicks` are cleared at every site outside the charge step itself that clears
`chargeOrder` today: `sim.ts:4102`, `4438`, `6133`, `7093`, `7835` and `10764`, which cover death, the other orders and
leaving the surface. They are also
cleared by any later `halt`, `move`, `attackMove`, `attack`, `demolish`, `chargeTunnel` or `garrison` order for the unit. A
test pins that a `move` cancels a defuse.

**The net and app surface.** These are the places that switch on a command's kind:
- `cleanCommand` (`packages/net/src/protocol.ts:213`);
- the seat ownership check (`packages/net/src/ownership.ts:87`), which gains a `defuse` case with a `deviceExists` read, as
  `chargeTunnel` has `tunnelExists`;
- the app's readers of `chargeTunnel`: `packages/app/src/ui/advisor.ts`, `input/cursor.ts`, `input/intents.ts`,
  `voice/director.ts` and `telemetry/events.ts`.

Each gets the new kind in S3.

### 6.2 `stepDefuse`, after `stepTunnelCharge`

This is `stepTunnelCharge`'s shape, and it keeps its load-bearing order: the in-range stop comes before the displaced gate.

1. **The order ends** if the device is gone (spent or defused by someone else): the order clears and the clock goes to 0.
2. **The clock holds at 0** unless the side has identified the device.
3. **Arrival.** Moving and within `DEFUSE_RANGE_SQ` (1 tile², so 1 tile) means stop: `moving = 0`, `fieldRef = -1`.
4. **The clock resets to 0** if the unit is displaced, pinned, garrisoned, in a tunnel, or outside `DEFUSE_RANGE_SQ`.
5. **Done.** When `++defuseTicks >= type.defuseTicks`, the device is cleared:
   - `dvAlive = 0`, no blast;
   - a `deviceDefused` event goes out;
   - the order clears.

**The cost** is time, 15 s a device by default (300 ticks), against `demolish` at 5 and a tunnel charge at 8. The work
happens in the open. A team kneeling at a covered device is the target of whoever covers it, and a reset on pin means
one burst of suppression costs the whole clock. **That exposure is the risk** in v1.
- The clock reset on interruption follows the demolition and tunnel-charge precedent. Holding progress instead is decision D7.
- A random mishap on completion is decision D8. It is recommended against: it would kill the GDD's escorted team by dice.

### 6.3 Other ways a device is cleared, deliberately not in v1

- **Shooting an identified device until it detonates** (decision D9). That needs a new kind of target in `selectTarget`, and
  it brings in collateral and Conduct.
- **An armoured dozer driving through** (decision D10).

---

## 7. How the Ashwar doctrine places them

The enemy does not place devices at run time: a mission is declarative data, and the AI has no build verb (GDD §5, "never
script the mission"). The doctrine is a set of authoring rules for `level-scripter` and `mission-author`, added to
`docs/campaign/README.md` with the build:

These are rules about encounter design: where a player meets a device and what makes that a decision, not a toll.

1. **On the player's route.** A device belongs where the mission's objectives send the player: the streets before an
   objective, a shaft or a bunker, or the escort's route. A device nobody's route crosses is decoration.
2. **Part of an encounter.** A device sits inside the sight of an authored `ambush` team (GDD §5). Clearing it is then a fight
   the escort has to win, which is the phase. A device with no fight around it is only a delay.
3. **Findable.** Every device on a primary route has a fair chance of being found:
   - in the town's recon mission, by finding it (4.4), so `intel.marked_positions` reveals it in the later mission;
   - by a `defuse` carrier at the head of the advance (4.2 and 4.3);
   - or by an overwatch that stands within 3 tiles with a clear line. A moving column does not spot a device by eye (4.2).
4. **Few.** 2 to 6 a mission in v1. More than that, and the mission becomes a minesweeper, not a battle.
5. **Never a spawn trap, never on the civilians' flight route** (`civilians`), and never the only way to reach a primary
   without a defuse carrier in the force. Rules 3 and 4 of section 3.4 enforce the mechanical half.
6. **Doctrine, never a people.** Names, tags and text follow the campaign's naming rule.

### 7.1 Missions that would use it

| Arc | Missions | Role of the devices |
|---|---|---|
| Phase 6, every Ashwar town | `beit_sahwan_4_subterranean`, `bir_tarsha_5_subterranean`, `deir_amun_3_subterranean`, `jurf_nadi_4_subterranean`, `qasr_liwan_5_subterranean` | The approach to the shafts: GDD §4's "escort the EOD squad" made mechanical |
| Jurf Nadi (the arc outline's "IED belts, rigged houses") | `jurf_nadi_1_recon` marks them (a carrying `locate`); `jurf_nadi_2_foothold` and `jurf_nadi_3_clearance` meet them | Replace the `charge_squad`-as-IED placements the outline names |
| Clearance, Ashwar | `beit_sahwan_3_clearance`, `khan_rafid_3_clearance`, `mina_sahil_2_clearance` | A belt on one street of the block, covered by the ambush already authored there |

**The pilot** (decision D11) is `beit_sahwan_4_subterranean`. Its recon mission (`beit_sahwan_1_recon`) already produces
`intel.marked_positions`, so the carry-over is testable end to end on one town. `charge_squad` keeps its own job, the
walking bomb.

---

## 8. Determinism and the hash

| Item | Rule |
|---|---|
| New state | Device table (`dvAlive`, `dvX`, `dvY`, `dvTypeIdx`, `dvOwner`, `dvContact`, `dvContactState`); unit columns `defuseOrder`, `defuseTicks`; the device `Rng` |
| Hash | All of it folded behind `devLive` (never cleared), the `tnOrderLive` shape. A world that places no device keeps its digest |
| Golden hash | **Expected not to move.** `packages/sim/src/determinism.test.ts`'s golden world places no device. If the slice moves it, that is a defect to find, not a re-pin: the one deliberate exception is the `rollComponent` signature change, which must be byte-identical for every existing caller, and the golden hash is the proof |
| New pin | `DEVICE_WORLD_PIN`: a replay that places three devices, sets one off on a soft unit and one on a hull, and defuses the third; its hash is pinned in the same commit that adds it, with the reason, as `WOUNDED_WORLD_PIN` was |
| Streams | Device draws from the device `Rng` only (rule 2). A test asserts that the unit `Rng.state` is byte-identical across a detonation on a soft target, and a hull detonation moves only the device stream |
| Order of systems | Today's `step()` runs `stepDetection` and `stepCombat` before `stepMovement`, and `stepTunnelCharge` near the end. The device ladder joins `stepDetection` (after the tunnel ladder); `stepDevices` goes directly after `stepMovement`; `stepDefuse` directly after `stepTunnelCharge`. A test pins that a unit that walks into the radius this tick is the one that sets it off this tick |
| Snapshot | The sim's own table, `packages/sim/src/snapshot-schema.ts`, which is append-only (`tnOrderLive`, `tnAlive` and `tnContact` are rows there, lines 203, 277 and 291). New rows: `devLive` (a resumed world must keep it, or it hashes differently), every device column, the device `Rng` (a second `rng`-kind row) and the two unit columns. The schema has no conditional rows ("encoded even when empty"), so the rows move the schema digest for every world. A device world joins `snapshot-witness-worlds.test-helper.ts`, whose two witness specs run inside `pnpm test:determinism`. If `MissionRuntime` keeps any device state (the device-to-tag map is load-time data and needs none), it gets rows in `runtime-snapshot-schema.ts` too |
| Sim epoch | `packages/sim/src/sim-epoch.ts` and `tools/src/sim_epoch.test.ts`. Every slice that adds a `tuning.ts` export, a snapshot row or sim content edits `SIM_EPOCH_RECORD` and writes a history line. **S1 bumps the epoch**: its snapshot rows move the schema digest for every world, which is the file's own rule. S2 and S3 move the fingerprint (`K_DEVICE` and the range constants); the epoch stays, since no shipped mission places a device yet. S4 adds `data/devices.json` to `SIM_CONTENT_DIRS` (`sim_epoch.test.ts:63`), or a device-tuning edit could change play with the gate green. The `yahalom_squad` edit and S6's mission edits **bump the epoch**: they change play, so saves made before them are refused |
| `pnpm balance` | Blind to devices (no mission data). It is not a gate for this work |
| `pnpm playtest` | It is the gate for the pilot mission. Its plans must be able to issue `defuse`, or route round identified devices; a plan that walks into one has found a real fault of the mission |

### 8.1 Sim tests that would cover it

New `packages/sim/src/devices.test.ts`, every oracle a literal:

1. **Trigger eligibility:** an opposing ground unit sets it off; the owner, an aircraft, a unit in a tunnel, a garrisoned
   unit and a carried unit do not, and the carrier does.
2. **Lowest id wins;** one detonation per device; two radii set off two devices in index order.
3. **Soft path:** damage at the centre and at the edge (linear falloff), and no draw from any stream.
4. **Hull path:**
   - penetration against the lowest arc;
   - exactly one draw from the device stream, plus the component draw;
   - the unit streams untouched.
5. **The splash:** the owner's own soft units in the radius are hurt, and a hull in the radius is suppressed but not
   damaged. The `deviceDetonated` event carries the hull roll in full, and no `impact` event has `shooter` -1.
6. **`rollComponent`:** byte-identical for its three existing callers. This is the existing suite, plus one test that
   compares the old and new outputs on a fixed seed.
7. **Ladder:**
   - eyes accrue to suspected and identified within the pinned windows;
   - the 3-tile cut-off;
   - a defuse carrier identifies at 4 tiles with a clear line, and never through a wall;
   - identified latches;
   - unidentified decays.
8. **Stop on find:** on identification, the moving units of that side within 5 tiles halt and keep their other orders, the
   finder among them; a unit under a `defuse` order on that device does not halt; a later order is not halted again.
9. **Ledger:** a `deviceContact` at identified for side 0 adds the device's tag to `markedThisMission`, and a tag in
   `intel.marked_positions` starts its device identified for side 0 only.
10. **Defuse:**
    - completes at exactly `defuseTicks`;
    - resets on pin, displaced, garrison, tunnel and out-of-range;
    - holds at 0 before identification;
    - a non-carrier is filtered out;
    - a spent device ends the order;
    - a later `move` cancels it, and so does death.
11. **Set-up:** `defuse` is refused before the bell.
12. **Hash gate:** a world with no devices has today's `hash()`; a world with one folds the columns.
13. **Snapshot:** a mid-defuse world round-trips, and the device witness world passes both witness specs.

Each test's falsification is a one-line mutation of the code under test, named in the commit (house rule).

---

## 9. Build slices and their gates

| Slice | Risk | Content | Gates |
|---|---|---|---|
| **S1** Device core | R4 | The device table, the device `Rng`, `addDevice` (sim API, test-only caller first), `stepDevices` (trigger and blast), the `rollComponent` draw-source parameter, the `deviceDetonated` event and its readers' guards, the hash gate, snapshot rows and the device witness world, the epoch bump, tests 1-6, 12 and 13 | sim-guard review and the lead's sim-guard label; `pnpm test:determinism` (golden unchanged; `DEVICE_WORLD_PIN` added with its reason; both witness specs); `SIM_EPOCH_RECORD` and its history line; `pnpm lint` (no `Math.*`); full `pnpm test` |
| **S2** Spotting | R4 | The device ladder in `stepDetection`, stop on find, `K_DEVICE` and the four range constants in `tuning.ts`, the two `MissionRuntime` ledger hooks (mark on identified, reveal at placement), tests 7-9 | as S1; the fingerprint moves, the epoch stays |
| **S3** Defuse | R4 | The `defuse` command, `SETUP_REFUSED_KINDS`, `cleanCommand`, the `ownership.ts` case and the versus drop, the app's kind readers, `canDefuse`, `defuse_time_s` in the unit schema, `stepDefuse`, the cancel sites, tests 10-11 | as S1, plus the net protocol and ownership tests |
| **S4** Data and validation | R4 (it moves mission data into the sim) | `device.schema.json`, `data/devices.json` with `roadside_charge`, the `devices` block in `mission.schema.json`, `MissionRuntime.start()` placing them, `tools/validate_devices.mjs` with a red fixture per rule, `data/devices.json` in `SIM_CONTENT_DIRS`, the `defuse` ability on the decided unit | `pnpm validate:data`; `pnpm test`; `pnpm test:determinism`; the epoch bumps with the unit edit |
| **S5** Presentation | R3 | Contact markers for suspected and identified (side 0's ladder only), the defuse button, cursor and progress ring, the detonation drawn with the `demolition` munition class and its emitter, a ground decal by `stampGroundDecal`, the dock tag, `en.json` strings | `pnpm validate:ui`; `pnpm ui:routes` and the golden baseline in CI; `render-vfx` builds, `tech-artist` reviews |
| **S6** The pilot mission | R2 | `beit_sahwan_4_subterranean` gains its devices, tagged so that `beit_sahwan_1_recon`'s ground can show them first where the town's story allows, by `level-scripter` then `mission-author` | `pnpm validate:data`; the epoch bump and history line; `pnpm playtest` (the pilot wins on its ladder within its time limit); the playtest agent's report |

S1, S2 and S3 are one sim surface and land in that order. S4 can be built beside S2. S5 waits for S1's events and S3's
order. S6 waits for all of them.

---

## 10. Art, VFX, audio and strings

- **Art.** None is required for v1. An unidentified device draws nothing. A suspected one draws the HUD's suspicion marker.
  An identified one draws a marker icon and its trigger ring, in DOM and overlay, like a tunnel line. A small ground prop for
  an identified device is a later, optional asset: a GLB with its `.blend`, through `validate:meshes`, after the art
  inspector's intake.
- **VFX.** The detonation uses `demolition_blast.json` through the `demolition` class in `data/vfx/munitions.json`, so the
  drawn ring equals `splash_tiles` (explosion-physics rule 1). The dust stays thinner than a smoke screen (its rule 6), and
  the scorch decal goes through `stampGroundDecal` (`DECAL_PERSISTENT_RENDER_ORDER`). Nothing new is authored.
- **Audio.** It reuses an existing blast cue in `data/audio.json`. No new recording.
- **Posture.** The defusing team plays the existing `work` clip (`packages/render/src/three/units/mesh-anim.ts:33`, a clip
  name the runtime already knows), or kneels (`BRACE_KNEELING`) where the carrier's GLB has no `work` clip. No new clip is
  authored. The infantry-movement skill's gap G2 (no prone for the living) stays a lead ruling.
- **Strings.** New keys in `packages/app/src/i18n/en.json`, all through `t()`, and every locale file gains the key:

  | Key | English (proposed) |
  |---|---|
  | `dock.tag.defuses` | `defuses devices` |
  | `order.defuse` | `Defuse` |
  | `order.defuse.hint` | `Work the device until it is safe. The team must stay still and unpinned` |
  | `order.defuse.refused` | `Find it first` |
  | `device.suspected` | `Suspected device` |
  | `device.identified` | `Explosive device` |
  | `alert.deviceDetonated` | `Device went off` |
  | `alert.deviceDefused` | `Device cleared` |

  The acronym "IED" never reaches the screen (decision D12), the way "ROE" became "Conduct".

---

## 11. Decisions for the lead

One question at a time. Each has a recommendation and the default the build takes if no ruling comes.

**D1. Which unit carries `defuse`?**
- Recommendation: `yahalom_squad`. Phase 6's escorted team is already the Yahalom engineers (`tunnel_charge`,
  `mark_tunnel`), so "escort the EOD squad to the shafts" becomes one unit's job.
- Alternative: `demo_squad`, the Combat Engineers.
- Default: `yahalom_squad`.

**D2. Map or mission?**
- Recommendation: mission (`devices` beside `structures`). A map's grid is shared by every mission on it.
- Default: mission.

**D3. Default defuse time?**
- Recommendation: 15 s, against demolish 5 and tunnel charge 8. It is long enough to need an escort, and short enough that
  a belt of four is a minute, not a mission.
- Default: 15 s.

**D4. Does an identified device stay identified?**
- Recommendation: yes, it latches, unlike a tunnel route. A found device is a fixed, marked spot, and latching removes the
  lapse-mid-work failure the tunnel ladder still carries.
- Default: latch.

**D5. Do civilians set devices off?**
- Recommendation: no, in v1. It keeps Conduct attribution out of a blast nobody fired, and it avoids a civilian-flight
  route that could empty a belt.
- Default: no.

**D6. Which armour does a device roll against?**
- Recommendation: the lowest of the hull's three arcs, a stand-in for the belly the game does not model.
- Alternative: `armorSide`, the kamikaze precedent.
- Default: lowest arc.

**D7. Does an interrupted defuse lose its progress?**
- Recommendation: yes, it resets, as demolition and the tunnel charge do. That reset is the exposure risk.
- Default: reset.

**D8. A random mishap when a defuse completes?**
- Recommendation: no. The risk is the fire the team stands in, and a dice roll that kills the escorted team undoes the
  phase.
- Default: no mishap, and no data field for one.

**D9. May the player blow an identified device in place by fire?**
- Recommendation: not in v1. It needs a new kind of target and its own Conduct rules. Revisit after the pilot is played.
- Default: no.

**D10. Does the D9 dozer clear devices by driving through?**
- Recommendation: not in v1. It would make the dozer the answer to every belt.
- Default: no. The dozer sets one off like any hull.

**D11. Which mission is the pilot?**
- Recommendation: `beit_sahwan_4_subterranean`, with `beit_sahwan_1_recon` marking its devices.
- Default: that pair.

**D12. The on-screen word.**
- Recommendation: "Explosive device" and "Suspected device", with the verb "Defuse". Never "IED".
- Default: as recommended.

**D13. Does the `breach` ability get a sim meaning?**
- Background (section 1): today it is a dock tag only, and the player can only level a structure.
- Recommendation: a separate issue, not this build. A player's breach that opens a wall without levelling a building is a
  structures change (holes, partial footprints), not part of EOD.
- Default: out of scope here; GH-7's breach box stays as section 1 records it.

**D14. Does a unit stop when its side finds a device near it?**
- Background (4.2 and 4.3): eyes cannot identify a device in time to save a moving column, and a 4-tile find leaves a
  walker under two seconds before the trigger radius.
- Recommendation: yes. On identification, every moving unit of that side within 5 tiles halts and keeps its other orders.
  It is the one sim behaviour that makes a find matter to a column.
- Alternative: no halt, and a column is protected only by the ledger and by a player who watches for the marker.
- Default: halt.
