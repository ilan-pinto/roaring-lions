# Iron Dome battery: intercepting rockets and mortars, and the saturation that beats it (GH-2793)

Part of GH-17. **Design only (R0).** This document changes no code, data, tuning or art. It names every sim, data, app and
render change the build needs, and the slices that carry them. The sim slice is R4: it needs sim-guard's review, the lead's
sim-guard label, and `pnpm test:determinism`.

Sources: GDD §4 (phase 2, "Foothold ... Iron Dome battery") and §5.6; ART_PIPELINE §5 ("interceptor arcs, the game's
signature silhouette against the sky"); the `explosion-physics` and `rts-art-direction` skills. Every number marked
**provisional** is a starting value for the build's own probes, not a tuning decision.

---

## 1. What ships today, and what the battery takes from it

| Shipped piece | Where | What the battery reuses | What is new |
|---|---|---|---|
| Trophy APS (GDD §5.6) | `sim.ts` `resolveProjectile`, `tuning.ts` `APS_*` | The roll's shape: `P = pk x class factor`, compared with `rng.nextU32(defender) >>> 16`, on the **defender's** stream. A magazine, a reload and a reserve (`apsAmmo`, `apsReloadTicks`, `apsReserve`, GH-884). Engaging a round **hit or miss**, because the defender cannot tell which. One event per engagement (`kind: 'aps'`) and one overlay line per roll. | The APS engages a round on arrival at one hull. The battery engages a round **in flight**, by its predicted impact point, over an area. |
| `APS_INTERCEPTABLE_MASK` | `tuning.ts` | The idea of a class mask. The battery gets its own list in data (`engages`), never the APS mask: heat, atgm and rpg stay the APS's, and mortar and rocket become the battery's. | A per-type list in structure data, validated. |
| The `interceptor` weapon class (index 10) | `tuning.ts` (`PROJ_SPEED` 0), `structures.ts` (`STRUCT_DAMAGE` 0), every schema enum | Its name, as the label of the battery's interceptor in events, the overlay and VFX (`weaponId`). | Nothing fires an `interceptor` projectile in the sim. The interceptor is a decision plus a timed removal (§3), not a round in `PROJ_CAP`, so the class stays at speed 0. |
| E6 Remetz beam (GH-274) | `sim.ts` `stepBeam`, `units/beam-batch.ts` | Integer-only timing on the sim clock, with state applied lazily from the last tick it ran (`beamAt`). A lockout as the visible limit of a defensive system. A **fixed** draw-call budget with its own debug layers and a readback (`__lions.beamDrawn`). | The beam kills drones, rolls nothing except an armour roll, and needs line of sight. The battery engages ballistic rounds, rolls Pk, and needs no line of sight (radar). |
| Projectiles | `sim.ts` `fireAt`, `fireAtStructure` / `stepProjectiles` | Every mortar and rocket round is already a slot with a known launch point, a predicted impact point (`prAimX/Y`) and a whole number of flight ticks (`prTicksLeft`). That is the radar track the battery needs, deterministic and already there. | Two per-slot columns, `prLaunchTick` and `prDoomTick` (§3.4). |
| Field works (GH-277) | `structures.json` `owner` / `buildable` / `aura`, mission `field_works` | The battery is a field work: owner 0, raised by the player where the mission allows, paid in logistics, and a target once it stands. | An `intercept` block on a structure type (§2). |
| Off-map fire support (`stepStrikes`, `FIRE_SUPPORT`) | `sim.ts`, `tuning.ts` | Nothing. A called strike is the KDF's own, off-map, and dropped in every versus room, so the battery never sees one. | n/a |

---

## 2. The battery as structure data

A new structure type in `data/structures.json`, owner 0 and buildable, with a new optional `intercept` block in
`structure.schema.json`. A type without the block is every shipped structure, byte for byte.

```json
{
  "id": "kdf_dome_battery",
  "name": "Iron Dome Battery",
  "symbol": "D",
  "hp_per_tile": 250,
  "garrison_slots": 0,
  "rubble_cover": 1,
  "height_px": 16,
  "color": "olive.1",
  "roe_penalty": 0,
  "owner": 0,
  "buildable": { "cost": { "logistics": 450 }, "build_time_s": 45, "footprint": [2, 2] },
  "intercept": {
    "engages": ["rocket", "mortar"],
    "pk": { "rocket": 0.85, "mortar": 0.7 },
    "radius_tiles": 8,
    "magazine": 6,
    "stock": 6,
    "reload_s": 6,
    "channels": 2,
    "channel_window_s": 1.0,
    "reaction_s": 0.75,
    "flyout_s": 0.5,
    "restock_cost": { "logistics": 20 }
  }
}
```

| Field | Meaning | Provisional value and why |
|---|---|---|
| `engages` | Weapon classes it engages. Only `rocket` and `mortar` are legal (validator). | Both. The KDF's 155 mm guns are class `mortar` too, but both are held out of every versus room (`VERSUS_HELD_UNITS`), so a battery only ever meets them if a mission arms side 1 with one, and none does. |
| `pk` | P(intercept) per engagement, by class. | Rocket 0.85 is GDD §5.6. Mortar 0.70: a smaller, shorter-flying target. |
| `radius_tiles` | The protected disc. A round is engaged only when its predicted impact point lies inside it. | 8 tiles (24 m): an FOB cluster of three 2x2 works with room around them. Rounds aimed outside are ignored and cost nothing, which is the real system's defining economy: "the player chooses what to protect". |
| `magazine` | Ready interceptors. | 6 |
| `stock` | Interceptors held beyond the magazine, as `apsReserve` is. | 6, so 12 in all before a restock. |
| `reload_s` | One interceptor moves from stock to magazine every `reload_s`, while the magazine is short and stock remains. | 6 s: a sustained 10 per minute. |
| `channels`, `channel_window_s` | At most `channels` engagements in any `channel_window_s`. This is the fire-control limit, and **the saturation rule** (§4). | 2 per 1.0 s. The validator caps `channels` at 4, the width `stDomeChan` is sized for. |
| `reaction_s` | Track and launch time. A round is engaged at exactly `reaction_s` after its launch. | 0.75 s (15 ticks). |
| `flyout_s` | Interceptor flight. The round dies `flyout_s` after the engagement, so the round must still have more than that much flight left when it is engaged (§3.2). | 0.5 s (10 ticks). With `reaction_s`, a round needs at least 26 ticks of flight to be engageable: a mortar bomb (4 tiles/s) aimed more than 5.0 tiles away, a rocket (5 tiles/s) more than 6.25. |
| `restock_cost` | Logistics per interceptor bought back into `stock`. GDD §5.6: "Interceptors cost Logistics". | 20 each. |

**Validation** (a new `tools/validate_intercept.mjs`, run by `validate:data`):
- `engages` must be a non-empty subset of `mortar` and `rocket`;
- `pk` must have a key for every class in `engages`, each in (0, 1];
- the type must have `owner: 0` and `buildable` (no neutral battery);
- integers must be at least 1, `channels` at most 4, and `radius_tiles` at most 12;
- `reaction_s + flyout_s` must leave every shipped indirect weapon an engageable band. The check takes each weapon's own
  firing band, `min_range_tiles` to `range_tiles`, finds the share of it from which a round flies long enough to be engaged,
  and refuses a share under 50%. With the values above:

| Weapon | Firing band | Engageable from | Share |
|---|---|---|---|
| `mortar_82` (Sarim) | 4-16 tiles | 5.0 | 11 of 12 (92%) |
| `grad_122` (Sarim) | 4-20 | 6.25 | 13.75 of 16 (86%) |
| `mortar_60` (KDF) | 4-18 | 5.0 | 13 of 14 (93%) |
| `howitzer_155` (KDF) | 6-28 | 5.0 | 22 of 22 (100%) |
| `dpicm_155` (KDF) | 6-24 | 5.0 | 18 of 18 (100%) |

---

## 3. The sim model (R4)

Every quantity is Q16.16 or an integer tick count. There is no float, no `Math.*` and no global stream. Data is converted to
fixed point once, at `addStructureType`, as `apsPk` is.

### 3.1 The battery's own stream (invariant 3)

The interception roll is the defender's, as the APS's is. A structure has no stream today, because `Rng` is sized to unit
entity slots. The build adds a second `Rng` keyed by structure index (`stRng`, capacity `MAX_STRUCTURES` 256), seeded from
the world seed with a fixed salt, through the same `mix` finalizer.
- Structure indices are stable: a structure is never removed from its arrays, only marked dead (`stAlive`).
- So a battery's rolls depend on that battery's history alone. A unit spawned or killed mid-mission moves none of them, and
  neither does a second battery raised later.
- `stRng` is constructed in every world and drawn on only by a battery.

The alternative, drawing on the shooter's stream, is rejected. An intercept already moves the shooter's stream a little,
because the round never reaches `resolveHit`'s penetration and component draws or `burstSubmunitions`' draws. But the
interception roll itself would then shift every later draw of that crew by one per engagement, hit or miss, so the crew's
whole later history would hang on the battery's existence. On the battery's stream, the roll is the battery's own business,
as the APS roll is the defender's.

### 3.2 When a round is engaged

The tick runs `stepCombat()` then `stepProjectiles()` (sim.ts, the step order), and a round is spawned by either of the two
spawn sites, `fireAt` (at a unit) and `fireAtStructure` (at a building, the battery included). **Both** write
`prLaunchTick[pr] = tick` and `prDoomTick[pr] = -1`, or a reused slot keeps a stale value. `stepProjectiles` decrements a round
on its launch tick, so a round of `T` flight ticks fired at tick `L` resolves at tick `L + T - 1`.

A new `stepInterceptors()` runs once a tick, **after `stepCombat()` and immediately before `stepProjectiles()`**. For each
active projectile slot, in slot order (the deterministic linear scan `fireAt` already uses), a round is considered **once**:
on the tick when `tick - prLaunchTick == reactionTicks`, or, for a round that would land sooner, on its last tick
(`prTicksLeft == 1`), where it can only be logged `too_close`. On that tick:

1. **Eligible?** The round's class must be in some battery's `engages`. The battery must be alive and complete (not staked
   or under construction), and its side must be hostile to the shooter's side. The predicted impact point (`prAimX/Y`, the
   scattered aim on a miss, the target's position at launch on a hit) must lie inside `radius_tiles`, compared as
   squared Q16.16 distances. The radar predicts from launch data: a hit
   resolves on its target wherever the target has moved to, so a round aimed at a unit inside the disc is engaged even if
   the unit walks out, and one aimed at a unit outside is ignored even if it walks in. That keeps the rule a pure function
   of the round's own columns.
   - If no battery covers the point: nothing happens, no event, no draw.
   - If several cover it, they are asked in structure-index order, deterministically, and the first that is not saturated
     and not dry takes it. A round is passed on, never dropped, while a covering battery can still engage it; the event
     names the battery that engaged, or, if none could, the lowest-index one and why it could not.
2. **Too close?** If `prTicksLeft <= flyoutTicks`, the round would land on or before the meeting tick. Event `too_close`, no
   roll, no interceptor spent.
3. **Saturated?** If the battery has already engaged `channels` rounds in the last `channel_window_s`: event `saturated`,
   no roll, no interceptor.
4. **Dry?** If the magazine is 0: event `dry`, no roll.
5. **Roll.**
   - `p = pk[cls]`, then `roll = stRng.nextU32(battery) >>> 16`, and the round is intercepted iff `roll < p`.
   - One interceptor leaves the magazine and the channel ring records the tick.
   - Event `intercept` or `leaker`, carrying `meetTick = tick + flyoutTicks` and the meeting point: the round's ground track
     at `meetTick`, linear between `prOrigin` and `prAim`, fixed point.
6. On an intercept, `prDoomTick[pr] = meetTick`. In `stepProjectiles`, a slot whose doom tick has come is deactivated
   **before** its decrement, without `resolveProjectile`: no impact, splash, suppression or structure damage. It clears
   `prStructure[pr]` as `resolveProjectile` does.
   - At engagement `prTicksLeft = T - R`, and the round would resolve at `L + T - 1`. Step 2 guarantees `T - R > F`, so
     `meetTick = L + R + F <= L + T - 1`: a doomed round never lands first. B1 pins that boundary both ways
     (`prTicksLeft == F` is `too_close`, `F + 1` is engaged and doomed on its last tick).
   - A leaker resolves exactly as today.

A round is engaged at most once: there is no shoot-look-shoot (§9, Q12). The cluster carrier (`dpicm_155`) is class
`mortar`; an intercepted carrier never opens, which is checked before `burstSubmunitions` because the doom deactivates it
before `resolveProjectile` runs.

### 3.3 Magazine, reload and restock

- Per battery: `stDomeMag`, `stDomeStock`, `stDomeReloadAt` (the tick the next interceptor arrives), and a ring of the last
  `channels` engagement ticks.
- The reload is applied lazily, as the beam's heat is, but **only by the sim itself**: in `stepInterceptors` before a
  battery engages, and in the restock. There whole `reloadTicks` periods since `stDomeReloadAt` move from stock to magazine,
  up to `magazine`. The app's card reads a pure accessor, `domeState(s)`, that computes the same numbers without writing
  them. A read that wrote would make the hash depend on whether a card was open (invariant 4).
- **Restock is a runtime command**, because logistics live in the mission runtime (`mission.ts`), not in the `Sim`:
  - `{ kind: 'restockDome', structure, count, side }`, added to the `RuntimeCommand` union, so `queueCommand` sets it aside
    for `takeRuntimeCommands` exactly as it does `raiseWorks`.
  - The runtime checks that `side` owns the battery and that it stands, takes `accepted = min(count, stock room)` from the
    sim's pure accessor less what it has already accepted for that battery in the same batch (two restocks handled
    together must not both count the same room), debits only `accepted x restock_cost` (refusing what the purse cannot
    pay), then queues a sim
    command that adds `accepted` to `stDomeStock`, as `raiseWorks` queues `construct`. No call reaches into the sim between
    ticks.
  - It travels as a `Command`, so a replay carries it. `cleanCommand` must carry it before any versus room may field a
    battery (§6).

### 3.4 New state, and the hash (invariants 2 and 3)

| Column | Type | Indexed by |
|---|---|---|
| `stDomeMag`, `stDomeStock` | `Int16Array` | structure |
| `stDomeReloadAt` | `Int32Array` | structure |
| `stDomeChan` (ring of `channels` ticks) | `Int32Array` | structure x max channels (4) |
| `prLaunchTick` | `Int32Array` | projectile slot |
| `prDoomTick` | `Int32Array` (-1 none) | projectile slot |
| `stRng.state` | `Uint32Array` | structure |

All of it folds into `hash()` **only while `domeLive` is set**. That flag is set by `addStructure` placing (or staking) a type
with `intercept`, the deferred fold `woundLive`, `fmLive` and `airLive` already use.
- A world without a battery writes `prLaunchTick` and `prDoomTick` at both spawn sites but never folds them, so **no golden
  hash moves**.
- If the build cannot keep the main golden hash still, it moves in the same commit with the reason stated. That is the issue's
  own condition, and the design's aim is that it does not need to.
- A new replay pin, `DOME_WORLD_PIN`, sees the battery's state: a placed battery under a mortar and rocket barrage that
  produces every outcome at least once.
- `snapshot-schema.ts` gains the columns, as `apsAmmo` is there.
- `pnpm snapshot:witness` gets a battery world that moves every new column. A column that world does not move reads as unmoved,
  the same trap the formation census names.

### 3.5 The event, and the overlay line for every decision

```ts
| { kind: 'dome'; tick: number; battery: number; shooter: number; weaponId: string; launchTick: number;
    result: 'intercept' | 'leaker' | 'saturated' | 'dry' | 'too_close';
    pIntercept: Fx; roll: Fx;          // 0 and 0 when no roll was made
    meetTick: number; x: Fx; y: Fx;    // the meeting point (ground track); -1 meetTick when no interceptor flew
    mag: number; stock: number; chanUsed: number }
```

`overlay.ts` prints one line per event, in `--intercept` like the APS line:

```
t412 Iron Dome Battery vs unit 57 rocket_battery (grad_122): P=85% roll=41% INTERCEPT · mag 5/6 · stock 6 · ch 1/2 · meet t422
t414 Iron Dome Battery vs unit 58 rocket_battery (grad_122): P=85% roll=93% LEAKER · mag 4/6 · stock 6 · ch 2/2
t415 Iron Dome Battery vs unit 59 mortar_crew (mortar_82): SATURATED (2/2 channels in 1.0 s), no roll
t430 Iron Dome Battery vs unit 57 rocket_battery (grad_122): DRY (0/6, stock 0), no roll
t431 Iron Dome Battery vs unit 61 mortar_crew (mortar_82): TOO CLOSE (0.45 s of flight left, needs more than 0.5 s), no roll
```

So GH-17's "every intercept roll visible in the debug overlay" holds, and so does every decision **not** to roll, which is
where saturation shows. A covered round that lands before its reaction tick is logged `too_close` on its last tick (§3.2), so
no covered round passes without a line. Shipped indirect weapons have a minimum range of at least 4 tiles, so at least 16 ticks of
flight (a Grad at its 4-tile minimum), more than the 15-tick reaction: in shipped data that case does not arise yet.

### 3.6 Cost per tick

- `stepInterceptors` walks the active projectile slots and does work only on a slot's reaction tick, against the living
  batteries: O(active rounds x batteries), a handful of each.
- It allocates nothing per tick: the event object is the same per-event allocation every `fire` makes.
- A world without a battery returns at the top of the step (`domeLive` false), after the two column writes at each spawn
  site (`fireAt` and `fireAtStructure`).

---

## 4. Saturation: the counterplay

The battery fails in three legible ways, and each is a doctrine for the attacker:

1. **Channels.** More rounds reaching their reaction tick inside one second than the battery has channels: the excess leaks
   with no roll. *Counter: fire together.*
2. **Magazine.** Every engagement spends an interceptor, and stock comes back at one every 6 s. *Counter: sustained fire,
   then a salvo once the magazine is low.*
3. **The near band.** Rounds with 1.25 s of flight or less (under 26 ticks) are never engaged. *Counter: come close.* That costs the
   attacker exposure, the real system's weakness against short-range fire.

The APS's soft penalty (`APS_SAT_PENALTY` per recent engagement) is **not** proposed. Three hard limits are easier to read
than a fourth soft one, and the overlay shows each by name (§9, Q3).

Expected leakers from a volley of N rounds reaching their reaction tick within one second, with a full magazine (`channels` 2):

| N | Rockets (pk 0.85) | Mortars (pk 0.70) |
|---|---|---|
| 1 | 0.15 | 0.30 |
| 2 | 0.30 | 0.60 |
| 3 | 1.30 | 1.60 |
| 4 | 2.30 | 2.60 |
| 6 | 4.30 | 4.60 |

From the table:
- Leakers = max(0, N - 2) + min(N, 2) x (1 - pk).
- A single Grad (2 a minute) or 82 mm crew (3 a minute) firing alone is beaten 85% or 70% of the time, round after round.
- Three firing together put 1.3 rockets (43%) or 1.6 mortar bombs (53%) through; four put more than half through. The
  volley is the answer, and against single launchers the battery still earns its price.
- The magazine is the second clock. Unsynchronised fire from three launchers into the disc is about 7 rounds a minute.
  The reload keeps the magazine topped up from stock at that rate, but stock is finite: 12 interceptors in all, so the
  battery is dry in under two minutes unless the player restocks. Holding it at that rate costs about 140 logistics a
  minute (7 x 20), more than a foothold's base income. That is the economy GDD §5.6 asks for ("the player chooses what to
  protect"), and the reason Q7 asks the lead to judge the restock price.

**What makes the AI saturate.** Today each Sarim indirect unit fires on its own cooldown, so a battery would rarely see a volley
from the AI. The build that fields the battery against the AI needs a way to synchronise fire. The proposal is a declarative
`salvo: true` on a mission's enemy group: its indirect members hold fire until every member is ready, with a cap on the wait.
That is a mission schema field plus sim behaviour, its own slice (B7), and a lead question (Q9).

---

## 5. The interceptor arc and the intercept (R2 render, sketch only)

There is no render and no Meshy call here. The numbers are for the lead to approve before any capture.

### 5.1 Physics against the drawn effect (`explosion-physics`)

| Quantity | Physics | Proposed | Verdict |
|---|---|---|---|
| Interceptor warhead | About 11 kg warhead mass (public figure; explosive share unknown), so W about 3-5 kg TNT, **estimate** | Not a parameter. It sets the burst below | n/a |
| Burst fireball (free air) | `3.3 x (W/1.8)^(1/3)` = 2.7 x W^(1/3): 3.9-4.6 m (1.3-1.5 tiles), **derived** | 1.5 tiles across at the meeting point (about 67 px at zoom 1) | Realistic |
| A rocket warhead going off with it (Grad, W about 6.4) | Combined W about 10: 5.8 m (1.9 tiles), **derived** | Not drawn separately. One burst size for every intercept | Understated, by choice: one read |
| Flash | Under 1 ms | 3 frames, white-hot core at 0.4 of the fireball | Craft (skill rule) |
| Fireball | Visible 0.1-0.25 s | 0.2 s, ease-out over 4 frames | Realistic |
| Burst cloud | The dark-grey "puff" hangs for minutes | 6 s, drifting, then gone | Compressed (lead's readability rule) |
| Debris | Fragments fall for tens of seconds over a wide footprint | A few sparks falling for 0.6-1.0 s. **No ground ring, no crater, no scorch** | Rule 1: the sim deals no damage, so nothing drawn may look dangerous |
| Intercept altitude | 1-10 km | On the threatened round's own drawn arc (at most 150 px lift for a mortar, 55 for a rocket), at `meetTick` | Compressed by about 100-1000x, stated: the sky above a 48-tile map is the arc |
| Interceptor speed | About Mach 2, **estimate** | Whatever covers launch to meeting point in `flyout_s` (0.5 s) | Compressed, as the `bolt` is (`shells.ts`): the read needs travel |

### 5.2 What is drawn, on which clock

- **Launch** (`dome` event, result `intercept` or `leaker`): a short white-hot flash and dust at the launcher, from a new
  emitter `dome_launch` on the existing `interceptor_launch` trigger. The renderer spawns emitters by id (the
  `*_EMITTER_ID` constants and the library's lookup by name), not by trigger, so it can share the trigger with `aps_launch`
  as `missile_trail` and `rocket_trail` share `projectile_trail`. The emitter schema needs no change.
- **The arc**, the signature silhouette:
  - The interceptor flies a steep climb, then curves onto the meeting point, as a new `ShellKind` `interceptor` in the
    **existing** indirect `ShellBatch`. So it is instances, not a batch, and adds no draw call.
  - The head is `vfx.interceptor`, the palette's reserved interceptor colour (ART_PIPELINE §5 names it for interceptor
    trails). It already draws the APS intercept flash, the tunnel x-ray rim and one order-sight mark, so the battery's arc
    shares a colour the player already reads as "interception". Its gain is a new entry `interceptorHead: 3.5` in
    `units/hdr-gains.ts`, the `arc` value, so it blooms like a tracer.
  - The trail is a pale contrail, `limestone.0` to `gunmetal.0`, lasting 3.5 s, from a `dome_trail` emitter shaped like
    `missile_trail`. Its curl is what reads at play zoom.
- **The meeting** (`interceptor_hit`, a trigger in the schema that nothing dispatches today):
  - Indirect shells fly on the FRAME clock (`shells.ts`, `shellHasLanded`), so the meeting is latched the way
    `claimStrikeBolt` latches a direct-fire outcome onto its bolt. On the `dome` event the renderer finds the threatened
    round's drawn shell by `shooter` + `weaponId` + `launchTick` (a two-slot shooter can fire two rounds in one tick), reads
    where that shell will be `flyout_s` of frame time later on its own path, spawns the interceptor to arrive there in the
    same time, and cuts the shell short at that point. The sim's meeting point (`x`, `y`) is the fallback when the shell
    is not drawn (off screen, culled or past its budget).
  - No gated scenario contains a battery, so no golden baseline moves. B4's report-only capture is the instrument.
  - Then it plays `dome_intercept`: flash, fireball and falling sparks in the saturated band, and the burst cloud in
    `gunmetal.2` to `gunmetal.0`, shaped like `cluster_airburst` but with no ground puff.
- **A leaker** draws as today, with the arc of a missed interceptor ending at the meeting point in a smaller burst: the player
  sees that it was engaged and missed.
- **`saturated`, `dry`, `too_close`:** nothing is drawn. These are visible in the overlay and on the battery's card (§7),
  never as a world mark (the lead's "no status marks in the world").
- **The coverage disc** is drawn only while the battery is selected or being placed, as the selection ring is, in the
  overlay band (`OVERLAY_RENDER_ORDER`). It is never a standing world ring.

### 5.3 Emitter JSON sketches (palette keys only)

```json
{ "id": "dome_intercept", "trigger": "interceptor_hit", "layer": "above_units", "budget_priority": 6,
  "light": { "color": "vfx.white_hot", "intensity": 2.0, "radius_tiles": 2.5, "decay_ms": 160 },
  "particles": [
    { "sprite": "hard_dot", "count": [1, 1], "lifetime_ms": [40, 50], "size_px": [10, 12],
      "color_over_life": ["vfx.white_hot"], "alpha_over_life": [1.0, 0.0], "additive": true },
    { "sprite": "soft_dot", "count": [3, 4], "lifetime_ms": [150, 220], "speed_tiles_s": [0.8, 1.6],
      "size_px": [8, 12], "color_over_life": ["vfx.white_hot", "vfx.fire", "vfx.ember"],
      "alpha_over_life": [1.0, 0.7, 0.0], "additive": true },
    { "sprite": "spark", "count": [6, 10], "lifetime_ms": [600, 1000], "speed_tiles_s": [0.6, 1.4],
      "drag": 0.3, "gravity_tiles_s2": 2.0, "size_px": [2, 3],
      "color_over_life": ["vfx.white_hot", "vfx.ember"], "alpha_over_life": [1.0, 0.0], "additive": true },
    { "sprite": "smoke_puff", "count": [3, 4], "lifetime_ms": [5000, 6000], "speed_tiles_s": [0.1, 0.3],
      "size_px": [14, 20], "color_over_life": ["gunmetal.2", "gunmetal.0"], "alpha_over_life": [0.7, 0.0] }
  ] }
```

```json
{ "id": "dome_trail", "trigger": "projectile_trail", "layer": "above_units", "budget_priority": 6,
  "particles": [
    { "sprite": "soft_dot", "count": [1, 1], "lifetime_ms": [16, 16], "size_px": [3, 3],
      "color_over_life": ["vfx.interceptor"], "additive": true },
    { "sprite": "smoke_puff", "count": [1, 1], "lifetime_ms": [3500, 3500], "size_px": [3, 4],
      "color_over_life": ["limestone.0", "limestone.0", "gunmetal.0"], "alpha_over_life": [0.8, 0.0] }
  ] }
```

For the build:
- Every field above is in today's `particle_layer` (`gravity_tiles_s2` and `drag` included), and both triggers exist. The
  emitter schema does not change.
- `dome_intercept`'s light (intensity 2.0) takes a place on the effects ladder (`fx-ladder.test.ts`): above the mortar
  muzzle's 0.9 and below `shell_impact`'s 4.2. An interception must not outshine a round that lands.
- A trail emitter is chosen by id in code, as `missile-fx.ts` picks `missile_trail` and `rocket_trail`, so `dome_trail` needs
  a `DOME_TRAIL_EMITTER_ID` beside them.
- Every new emitter must be registered in `@lions/data`'s `vfxEmitters`, or it is silently inert. `index.test.ts` pins the
  array to the directory.

### 5.4 Frame cost

| Piece | Draw calls | Note |
|---|---|---|
| Interceptor arcs | +0 | Instances in the existing indirect `ShellBatch` |
| Contrail, burst and launch | +0 | The existing particle pools, under the existing budget priority 6 (effects cost is capped, not proportional: principle 11) |
| Burst light | +0 | The existing blast-light pool; a light past its cap is dropped by the pool's rule |
| Coverage disc | +0 | `OverlayBatch.dashedEllipseRing`, the primitive the field-works aura ring already draws with, in the overlay band |
| The battery mesh | +2-3 | A 2x2 structure GLB (B5), like any field work |

The budget is **+0** for effects, plus the mesh. Two debug layers, `dome-arc` and `dome-burst`, and one readback,
`__lions.domeDrawn` (arcs and bursts drawn this frame), as E6's `swarm` and `beam` layers do. `pnpm perf:census` is unaffected:
its scenario has no battery.

---

## 6. Where it may be fielded, its price, and versus

**Campaign.** The battery joins `field_works` (count 1) in the missions that have both field works and Sarim indirect fire.
GDD §4 puts it in phase 2, Foothold. The rocket missions come first, because GDD §5.6 names rocket fire:

| Mission | Enemy indirect | Proposed |
|---|---|---|
| `qarn_hadid_2_foothold` (500 logistics, 130 a minute) | `rocket_battery` | First |
| `tel_marum_2_foothold` (400, 120) | `rocket_battery` | First |
| `umm_zeitoun_2_buildup` (500, 150) | `rocket_battery` | First |
| `umm_zeitoun_4_clearance` (600, 100) | `rocket_battery` | First |
| `deir_amun_2_foothold`, `jurf_nadi_2_foothold`, `khan_rafid_2_foothold`, `mina_sahil_1_buildup`, `mina_sahil_3_clearance` | `mortar_crew` | After the first four have played (Q8) |

`pnpm playtest` must still win every changed mission inside its margins. The battery is a choice the plans may ignore, so the
existing plans should hold. B6 adds one plan per first mission that builds the battery, to measure what it changes.

**Price.**
- Build 450 logistics, against 350 for the outpost or forward camp. Sarim pays 198 for a mortar crew and 201 for a Grad.
- 20 logistics per restocked interceptor.
- The four first missions start with 400 to 600 logistics and earn 100 to 150 a minute plus their zones. At 450 the battery
  is affordable at the start in three of them (in Tel Marum II after about half a minute of income). Bought at once, it
  takes most of the opening purse and competes with the outpost, which is the intended choice. Restocking a battery under
  steady fire costs about as much as the base income (§4).
- Provisional: `pnpm balance` cannot see a structure, so B6 measures the price with the playtest plans above.

**Versus.**
- Fire support is dropped in every room, so the battery would only ever meet unit-fired rounds.
- Field works exist only in an annihilation KDF v KDF room the host opened with `fieldWorks` (the lead's ruling of 18 Nov 2026).

The proposal:
- **KDF v KDF `fieldWorks` rooms:** the only indirect weapon a mirror room fields is the KDF `mortar_60`, since both 155 mm
  guns are held (`VERSUS_HELD_UNITS`). The battery joins the works list only after `pnpm versus:probe` reads it. The probe gains
  a cell option `--works=dome` that raises a battery at each seat's camp at tick 0. Every opened cell must stay inside 40-60
  with it, as without. The room is a mirror, so both seats may build it, and fairness is by construction except for map
  geometry, which the probe reads.
- **KDF v Sarim rooms:** **closed.** Sarim has no battery and no field works, and the Grad (`rocket_battery`) is its only
  indirect weapon in versus (the Sarim versus menu has no mortar crew) and one of its few answers to armour behind cover. A KDF-only battery would take them away. Opening it needs a Sarim counterpart or a probe
  reading that says otherwise.
- The `restockDome` command must be carried by `cleanCommand` before either kind of room opens, or a room drops it.

---

## 7. App (R1)

- **The battery's card:** magazine and stock pips, the reload clock, the channels in use, and a "Restock" button, all read
  through the pure `domeState` accessor (§3.3). The button
  spends logistics and is greyed while the purse cannot pay. All strings go through `t()` and `en.json`, with no colour
  literal (`validate:ui`).
- **Placement:** the field-works ghost shows the coverage disc, the same disc §5.2 draws on selection.
- **Overlay:** the five line shapes in §3.5.
- **Player-facing wording:** "intercepted", "leaked", "overwhelmed" (for `saturated`), "out of interceptors", "too close to
  stop". The internal result ids never reach the player, as `withdrawn` never does.

---

## 8. Build slices

| Slice | Risk | What | Gates |
|---|---|---|---|
| **B1 sim** | R4 | `intercept` parse into Q16.16 at `addStructureType`. `stRng`. `stepInterceptors` between `stepCombat` and `stepProjectiles`; `prLaunchTick` and `prDoomTick` written at both spawn sites (`fireAt`, `fireAtStructure`); magazine, reload and channels; the pure `domeState` accessor; the `dome` event; the `restockDome` runtime command; `domeLive` deferred fold; snapshot columns; `DOME_WORLD_PIN`. Tests, each shown red once: no battery means no stream move and no hash move; a point outside the disc gets no roll; each of the no-roll outcomes; the doom boundary both ways (`prTicksLeft` F and F + 1); a round fired at the battery itself (`fireAtStructure`) engaged on its own reaction tick in a reused slot; a saturated battery passing a round to the next; an unrelated unit spawned mid-flight moves no battery roll; reading `domeState` moves no hash. | sim-guard review and the lead's sim-guard label; `pnpm test:determinism` (the golden hash unmoved, or moved in the same commit with the reason) |
| **B2 data** | R3 | `kdf_dome_battery` in `structures.json`; the `intercept` block in `structure.schema.json`; `tools/validate_intercept.mjs`; the four rocket missions' `field_works`; `en.json` names | `validate:data`, `pnpm playtest` |
| **B3 app** | R1 | The card, the restock button, the placement disc, the overlay lines, the `cleanCommand` carry | `validate:ui`, colocated tests |
| **B4 render** | R2 | `ShellKind` `interceptor`; `dome_launch`, `dome_trail` and `dome_intercept` emitters, their `*_EMITTER_ID` constants and registration; `interceptorHead` in `hdr-gains.ts`; `shooter`, `weaponId` and `launchTick` added to every indirect `ShellModel` (today only a hitting direct-fire round or a cluster carrier carries `shooter`), so the meeting can be latched onto the drawn shell (frame clock, sim point as fallback); the ladder entry; the debug layers and readback; a report-only capture | `pnpm golden-baseline` in CI (no gated scenario moves: none has a battery); one Metal check, own port, music off |
| **B5 art** | R6 | The battery GLB and `.blend`: launcher boxes on a trailer plus a radar mast, 2x2 footprint. The lead approves the numbers before any render or Meshy call. | `validate:meshes`, art-inspector |
| **B6 tools** | R7 | `versus:probe --works=dome`; playtest plans that build the battery on the first four missions; the measured price | report-only readings to the lead |
| **B7 salvo** | R4 + R3 | The mission enemy group `salvo` flag and the hold-until-ready fire rule | sim-guard, `test:determinism`, `validate:data` |

Order: B1, then B2, then B3 and B4 in parallel, then B5, then B6. B7 comes after B6 only if Q9 says yes.

---

## 9. Decisions for the lead

One at a time. Each has a recommendation and the default the build takes if the question is not answered.

**Q1. A structure or a unit?** A unit would get a stream, selection and production for free. A structure matches GDD §5.6
("Iron Dome (structure)"), field works and logistics.
*Recommendation: a structure, with its own stream (§3.1).* Default: structure.

**Q2. Its name in the game.** GDD §5.6 and ART_PIPELINE §5 call it "Iron Dome". The roster already names real equipment
(Trophy).
*Recommendation: "Iron Dome Battery".* Default: that name.

**Q3. The saturation model.** Channels plus magazine plus the near band (§4), or add the APS's soft per-engagement penalty on
top.
*Recommendation: the three hard limits only.* Default: no soft penalty.

**Q4. Pk.** Rocket 0.85 (GDD), mortar 0.70.
*Recommendation: as stated.* Default: as stated.

**Q5. The near band.** `reaction_s` 0.75 plus `flyout_s` 0.5 means a round needs 26 ticks of flight to be engaged: a mortar
bomb aimed more than 5.0 tiles away, a rocket more than 6.25. That leaves 86-100% of every shipped indirect weapon's firing
band engageable (§2).
*Recommendation: as stated, and the validator keeps at least half of every indirect weapon's firing band engageable.*
Default: as stated.

**Q6. Does the class rule cover the KDF's 155 mm rounds, including the cluster carrier, should they ever face a battery?**
Both guns are held out of versus today and no mission arms side 1 with one, so this decides only the rule, not a current
fight. The carrier is class `mortar`, and an intercepted carrier never opens.
*Recommendation: yes. One rule for every round of a listed class, with no exception by weapon.* Default: yes.

**Q7. Price.** Build 450, restock 20 per interceptor, 12 interceptors with the build. Under steady fire from three
launchers the restock alone costs about 140 logistics a minute, more than a foothold's base income (§4): the battery
protects what the player pays to keep it fed.
*Recommendation: as stated, re-measured by B6, with the restock price the number most likely to move.* Default: as stated.

**Q8. Which missions.** The four rocket missions first, the five mortar missions after they have played.
*Recommendation: as stated.* Default: rocket missions only.

**Q9. An AI salvo.** Without it the campaign AI rarely saturates the battery.
*Recommendation: yes, as its own slice B7 after B6, as declarative mission data.* Default: no salvo until asked.

**Q10. Versus.** KDF v KDF `fieldWorks` rooms only, after a `versus:probe --works=dome` reading inside 40-60. KDF v Sarim
closed.
*Recommendation: as stated.* Default: closed in every room until the probe reading reaches you.

**Q11. The coverage shape.** GDD §5.6 says it intercepts "in an arc". A full disc, or a sector facing a chosen bearing?
*Recommendation: a disc of 8 tiles. A sector adds a facing order and a second thing to read for little play.* Default: disc.

**Q12. Two interceptors per threat ("shoot-shoot").** Real doctrine sometimes fires two.
*Recommendation: no. One interceptor, one roll, one overlay line per round.* Default: no.

The summary of these twelve questions is posted on GH-17 when this document merges.
